import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EyeOff, Compass } from 'lucide-react';
import type { PitchSample, ReferencePitchPoint, ScaleMode, TuningSystem } from '../types';
import {
  formatOctaveLabel,
  getPitchZone,
  getSwaraForMidi,
  loadNoteLabelMode,
  localizeClassicalText,
  midiToNoteName,
  saveNoteLabelMode,
  semitoneOffsetToWesternNote,
  type NoteLabelMode,
} from '../music/swaras';
import {
  SLICE_MS,
  segmentCurveToBricks,
  type BrickAccuracyBuffer,
  type TargetBrick,
} from '../services/vocalScoring';
import {
  readThemeCanvasPalette,
  subscribeTheme,
  type ThemeCanvasPalette,
} from '../services/theme';
import { useApp } from '../context/AppContext';

export type { TargetBrick };

export interface TargetNoteBlock {
  startMs: number;
  endMs: number;
  semitone: number;
  octave: number;
  short: string;
  label?: string;
}

interface PitchGraphProps {
  /** Override active scale mode (e.g., lesson forces shuddha or all12) */
  scaleModeOverride?: ScaleMode;
  /** Optional explicit flat rectangular bricks for Lesson or Song runway mode */
  targetBricks?: TargetBrick[] | null;
  /** Legacy target blocks prop kept for backwards compatibility */
  targetBlocks?: TargetNoteBlock[];
  /** Current timeline timestamp in ms when playing a lesson */
  lessonTimeMs?: number | null;
  /** Live mutable ref for song/lesson runway playback clock (60 FPS, zero React churn) */
  runwayTimeMsRef?: React.MutableRefObject<number>;
  /** Shared accuracy buffer painting passed brick portions mint (#34D399) vs coral (#E05252) */
  accuracyBufferRef?: React.MutableRefObject<BrickAccuracyBuffer>;
  /** Whether to lock target block rendering to lesson timeline */
  isLessonPlaying?: boolean;
  /** Optional extracted reference singer pitch curve (Song Practice) */
  referenceCurve?: ReferencePitchPoint[] | null;
  /** Live mutable ref holding current song playback time in ms for 60fps sync */
  referenceTimeMsRef?: React.MutableRefObject<number>;
  /** Visible time window across the runway in ms (default 5200ms in runway, 6500ms in practice) */
  windowMs?: number;
  /** Hide live pitch trace and readout for ear-only practice (Blind Mode) */
  blindMode?: boolean;
  /** Height class for responsive canvas container */
  heightClassName?: string;
  /** Show zoom/range toolbar */
  showZoomControls?: boolean;
  /** Show live HUD strip above graph */
  showHud?: boolean;
  /** Strip outer card chrome, HUD, toolbar & legend for full-bleed cinema fullscreen */
  cinemaMode?: boolean;
  /** Set true when rendered inside CSS 90deg-rotated landscape fallback */
  rotated?: boolean;
  /** Lower-center cue overlay primary line (e.g., lyric or "Hold C#3") */
  cuePrimary?: string | null;
  /** Optional 0..1 progress highlighting prefix of primary cue in var(--accent-primary) */
  cueProgress?: number;
  /** Lower-center cue overlay secondary line (upcoming note or next lyric) */
  cueSecondary?: string | null;
  /** Optional default vertical zoom in semitones (backwards compatible) */
  defaultZoomSemitones?: number;
  /** Optional target note position (semitones from Sa) to draw a subtle guide line */
  highlightTargetSemi?: number | null;
  highlightTargetLabel?: string | null;
  /** Optional beat interval in ms for subtle vertical grid lines in runway mode */
  beatIntervalMs?: number;
}

type RangePreset = 'fit' | '2oct' | '3oct' | 'full';

const MIN_GRAPH_MIDI = 36; // C2
const MAX_GRAPH_MIDI = 84; // C6
const FULL_SPAN = MAX_GRAPH_MIDI - MIN_GRAPH_MIDI;
const MIN_SPAN = 12;
const MAX_SPAN = 48;

const DEFAULT_RUNWAY_WINDOW_MS = 5200;
const DEFAULT_PRACTICE_WINDOW_MS = 6500;
const PLAYHEAD_RUNWAY = 0.25; // ~25% from left in Song/Lesson cinema runway mode
const PLAYHEAD_PRACTICE = 0.78; // Wide recent pitch history in free Practice mode

const MAX_TIME_GAP_MS = 120;
const MAX_PITCH_VELOCITY_ST_PER_SEC = 220;
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

const LABEL_MODE_OPTIONS: Array<{ id: NoteLabelMode; label: string }> = [
  { id: 'abc', label: 'ABC' },
  { id: 'both', label: 'Both' },
  { id: 'swara', label: 'Swara' },
  { id: 'minimal', label: 'Minimal' },
];

const RANGE_PRESETS: Array<{ id: RangePreset; label: string }> = [
  { id: 'fit', label: 'Fit' },
  { id: '2oct', label: '2 Oct' },
  { id: '3oct', label: '3 Oct' },
  { id: 'full', label: 'Full' },
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function isBlackPitchClass(midi: number): boolean {
  return BLACK_PITCH_CLASSES.has(((midi % 12) + 12) % 12);
}

function freqToContinuousMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

function clampViewport(centerMidi: number, spanSemi: number): { center: number; span: number } {
  const span = clamp(spanSemi, MIN_SPAN, MAX_SPAN);
  const half = span / 2;
  const center = clamp(centerMidi, MIN_GRAPH_MIDI + half, MAX_GRAPH_MIDI - half);
  return { center, span };
}

function getPracticeDefaultViewport(rootSaMidi: number): { center: number; span: number } {
  return clampViewport(rootSaMidi + 9, 30);
}

/** Fast allocation-free 5-value median helper for pitch jitter suppression */
function median5(a: number, b: number, c: number, d: number, e: number): number {
  const arr = [a, b, c, d, e];
  for (let i = 1; i < 5; i++) {
    const key = arr[i];
    let j = i - 1;
    while (j >= 0 && arr[j] > key) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = key;
  }
  return arr[2];
}

/** Computes 5-frame median MIDI at index `i` of a PitchSample history buffer */
function getSmoothedMidiAt(history: PitchSample[], idx: number): number | null {
  const curr = history[idx];
  if (!curr || curr.frequency === null || curr.frequency <= 0) return null;

  const vals: number[] = [];
  for (let k = Math.max(0, idx - 2); k <= Math.min(history.length - 1, idx + 2); k++) {
    const s = history[k];
    if (s && s.frequency !== null && s.frequency > 0) {
      const m = freqToContinuousMidi(s.frequency);
      if (Number.isFinite(m)) vals.push(m);
    }
  }
  if (vals.length === 0) return null;
  if (vals.length === 5) return median5(vals[0], vals[1], vals[2], vals[3], vals[4]);
  vals.sort((x, y) => x - y);
  return vals[Math.floor(vals.length / 2)];
}

export const PitchGraph: React.FC<PitchGraphProps> = ({
  scaleModeOverride,
  targetBricks = null,
  targetBlocks,
  lessonTimeMs = null,
  runwayTimeMsRef,
  accuracyBufferRef,
  referenceCurve = null,
  referenceTimeMsRef,
  windowMs,
  blindMode = false,
  heightClassName = 'h-[320px] sm:h-[380px] lg:h-[440px]',
  showZoomControls = true,
  showHud = true,
  cinemaMode = false,
  rotated = false,
  cuePrimary = null,
  cueProgress,
  cueSecondary = null,
  highlightTargetSemi = null,
  highlightTargetLabel = null,
  beatIntervalMs = 1000,
}) => {
  const { settings, pitchHistoryRef, micStatus } = useApp();
  const [labelMode, setLabelMode] = useState<NoteLabelMode>(() => loadNoteLabelMode());
  const [autoFollow, setAutoFollow] = useState(true);

  // Convert legacy targetBlocks or extracted referenceCurve into unified TargetBricks
  const { activeBricks, rangeMinMidi, rangeMaxMidi } = useMemo(() => {
    if (targetBricks && targetBricks.length > 0) {
      let minM = Infinity;
      let maxM = -Infinity;
      for (const b of targetBricks) {
        if (b.midi < minM) minM = b.midi;
        if (b.midi > maxM) maxM = b.midi;
      }
      return { activeBricks: targetBricks, rangeMinMidi: minM, rangeMaxMidi: maxM };
    }
    if (targetBlocks && targetBlocks.length > 0) {
      const converted: TargetBrick[] = targetBlocks.map((b, i) => {
        const midi = settings.rootSaMidi + b.octave * 12 + b.semitone;
        const sw = getSwaraForMidi(midi, settings.rootSaMidi);
        return {
          id: `tb-${i}`,
          startMs: b.startMs,
          endMs: b.endMs,
          midi,
          semitoneOffset: b.octave * 12 + b.semitone,
          westernNote: sw.westernNote,
          swaraShort: b.short || sw.short,
          octave: sw.octave,
          hint: b.label,
        };
      });
      let minM = Infinity;
      let maxM = -Infinity;
      for (const b of converted) {
        if (b.midi < minM) minM = b.midi;
        if (b.midi > maxM) maxM = b.midi;
      }
      return { activeBricks: converted, rangeMinMidi: minM, rangeMaxMidi: maxM };
    }
    if (referenceCurve && referenceCurve.length > 0) {
      const seg = segmentCurveToBricks(referenceCurve, settings.rootSaMidi);
      return { activeBricks: seg.bricks, rangeMinMidi: seg.minMidi, rangeMaxMidi: seg.maxMidi };
    }
    return { activeBricks: [] as TargetBrick[], rangeMinMidi: null as number | null, rangeMaxMidi: null as number | null };
  }, [targetBricks, targetBlocks, referenceCurve, settings.rootSaMidi]);

  const isRunwayMode = Boolean(
    activeBricks.length > 0 || runwayTimeMsRef || referenceTimeMsRef || cinemaMode
  );

  const [activePreset, setActivePreset] = useState<RangePreset>(isRunwayMode ? 'fit' : '3oct');

  // Mutable viewport state in MIDI space (zero React re-renders per frame)
  const initialVp = useMemo(() => {
    if (isRunwayMode && rangeMinMidi !== null && rangeMaxMidi !== null) {
      const low = rangeMinMidi - 3;
      const high = rangeMaxMidi + 4;
      return clampViewport((low + high) / 2, Math.max(14, high - low));
    }
    return getPracticeDefaultViewport(settings.rootSaMidi);
  }, [isRunwayMode, rangeMinMidi, rangeMaxMidi, settings.rootSaMidi]);

  const viewCenterMidiRef = useRef(initialVp.center);
  const viewSpanSemiRef = useRef(initialVp.span);
  const targetCenterMidiRef = useRef(initialVp.center);
  const targetSpanSemiRef = useRef(initialVp.span);

  // Gesture state for 1-finger vertical pan & 2-finger pinch zoom
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureStartRef = useRef<{
    center: number;
    span: number;
    midCoord: number;
    pinchDist: number | null;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const paletteRef = useRef<ThemeCanvasPalette>(readThemeCanvasPalette());

  useEffect(() => {
    paletteRef.current = readThemeCanvasPalette();
    return subscribeTheme(() => {
      requestAnimationFrame(() => {
        paletteRef.current = readThemeCanvasPalette();
      });
    });
  }, []);

  // Direct DOM refs for zero-re-render HUD updates (~20 Hz)
  const hudSwaraRef = useRef<HTMLSpanElement | null>(null);
  const hudOctaveDotTopRef = useRef<HTMLSpanElement | null>(null);
  const hudOctaveDotBottomRef = useRef<HTMLSpanElement | null>(null);
  const hudNameRef = useRef<HTMLSpanElement | null>(null);
  const hudFreqRef = useRef<HTMLSpanElement | null>(null);
  const hudCentsRef = useRef<HTMLSpanElement | null>(null);
  const hudZoneRef = useRef<HTMLSpanElement | null>(null);
  const hudNeedleRef = useRef<HTMLDivElement | null>(null);

  const handleLabelModeChange = (mode: NoteLabelMode) => {
    setLabelMode(mode);
    saveNoteLabelMode(mode);
  };

  const applyPreset = useCallback(
    (preset: RangePreset, snap = false) => {
      setActivePreset(preset);
      let nextCenter: number;
      let nextSpan: number;

      if (preset === 'fit') {
        if (rangeMinMidi !== null && rangeMaxMidi !== null) {
          const low = rangeMinMidi - 3;
          const high = rangeMaxMidi + 4;
          nextSpan = Math.max(14, high - low);
          nextCenter = (low + high) / 2;
        } else {
          const def = getPracticeDefaultViewport(settings.rootSaMidi);
          nextCenter = def.center;
          nextSpan = def.span;
        }
      } else if (preset === '2oct') {
        nextSpan = 24;
        nextCenter = settings.rootSaMidi + 8;
      } else if (preset === '3oct') {
        nextSpan = 36;
        nextCenter = settings.rootSaMidi + 12;
      } else {
        nextSpan = FULL_SPAN;
        nextCenter = (MIN_GRAPH_MIDI + MAX_GRAPH_MIDI) / 2;
      }

      const clamped = clampViewport(nextCenter, nextSpan);
      targetCenterMidiRef.current = clamped.center;
      targetSpanSemiRef.current = clamped.span;
      if (snap) {
        viewCenterMidiRef.current = clamped.center;
        viewSpanSemiRef.current = clamped.span;
      }
      if (preset === 'fit') setAutoFollow(true);
    },
    [rangeMinMidi, rangeMaxMidi, settings.rootSaMidi]
  );

  // Tightly auto-frame whenever a song or lesson brick set changes
  const brickSignature =
    activeBricks.length > 0
      ? `${activeBricks.length}:${activeBricks[0].midi}:${activeBricks[activeBricks.length - 1].midi}:${Math.round(rangeMinMidi ?? 0)}:${Math.round(rangeMaxMidi ?? 0)}`
      : '';

  useEffect(() => {
    if (isRunwayMode && rangeMinMidi !== null && rangeMaxMidi !== null) {
      const low = rangeMinMidi - 3;
      const high = rangeMaxMidi + 4;
      const clamped = clampViewport((low + high) / 2, Math.max(14, high - low));
      viewCenterMidiRef.current = clamped.center;
      viewSpanSemiRef.current = clamped.span;
      targetCenterMidiRef.current = clamped.center;
      targetSpanSemiRef.current = clamped.span;
      setActivePreset('fit');
      setAutoFollow(true);
    } else if (!isRunwayMode && autoFollow) {
      const def = getPracticeDefaultViewport(settings.rootSaMidi);
      targetCenterMidiRef.current = def.center;
      targetSpanSemiRef.current = def.span;
    }
  }, [brickSignature, isRunwayMode, rangeMinMidi, rangeMaxMidi, settings.rootSaMidi, autoFollow]);

  // Capture latest props in ref so rAF loop stays locked at 60 FPS with zero restarts
  const propsRef = useRef({
    rootSaMidi: settings.rootSaMidi,
    showClassicalTerms: settings.showClassicalTerms,
    labelMode,
    tuningSystem: settings.tuningSystem as TuningSystem,
    scaleMode: (scaleModeOverride ?? settings.scaleMode) as ScaleMode,
    activeBricks,
    isRunwayMode,
    cinemaMode,
    lessonTimeMs,
    runwayTimeMsRef,
    referenceTimeMsRef,
    accuracyBufferRef,
    windowMs: windowMs ?? (isRunwayMode ? DEFAULT_RUNWAY_WINDOW_MS : DEFAULT_PRACTICE_WINDOW_MS),
    blindMode,
    micStatus,
    autoFollow,
    highlightTargetSemi,
    highlightTargetLabel,
    beatIntervalMs,
    rotated,
  });

  propsRef.current = {
    rootSaMidi: settings.rootSaMidi,
    showClassicalTerms: settings.showClassicalTerms,
    labelMode,
    tuningSystem: settings.tuningSystem,
    scaleMode: scaleModeOverride ?? settings.scaleMode,
    activeBricks,
    isRunwayMode,
    cinemaMode,
    lessonTimeMs,
    runwayTimeMsRef,
    referenceTimeMsRef,
    accuracyBufferRef,
    windowMs: windowMs ?? (isRunwayMode ? DEFAULT_RUNWAY_WINDOW_MS : DEFAULT_PRACTICE_WINDOW_MS),
    blindMode,
    micStatus,
    autoFollow,
    highlightTargetSemi,
    highlightTargetLabel,
    beatIntervalMs,
    rotated,
  };

  // Pointer vertical-axis helper honoring CSS 90deg rotation fallback
  const getVerticalCoord = (pt: { x: number; y: number }) => (propsRef.current.rotated ? -pt.x : pt.y);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture?.(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 1) {
      gestureStartRef.current = {
        center: targetCenterMidiRef.current,
        span: targetSpanSemiRef.current,
        midCoord: getVerticalCoord(pts[0]),
        pinchDist: null,
      };
    } else if (pts.length >= 2) {
      const c0 = getVerticalCoord(pts[0]);
      const c1 = getVerticalCoord(pts[1]);
      gestureStartRef.current = {
        center: targetCenterMidiRef.current,
        span: targetSpanSemiRef.current,
        midCoord: (c0 + c1) / 2,
        pinchDist: Math.max(10, Math.abs(c0 - c1)),
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.has(e.pointerId) || !gestureStartRef.current) return;
    const container = containerRef.current;
    if (!container) return;

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = Array.from(pointersRef.current.values());
    const height = Math.max(100, container.clientHeight);
    const start = gestureStartRef.current;

    if (pts.length === 1) {
      const dy = getVerticalCoord(pts[0]) - start.midCoord;
      if (Math.abs(dy) > 3) {
        setAutoFollow(false);
        const deltaMidi = (dy / height) * start.span;
        const clamped = clampViewport(start.center + deltaMidi, start.span);
        targetCenterMidiRef.current = clamped.center;
        viewCenterMidiRef.current = clamped.center;
      }
    } else if (pts.length >= 2 && start.pinchDist !== null) {
      const c0 = getVerticalCoord(pts[0]);
      const c1 = getVerticalCoord(pts[1]);
      const curDist = Math.max(10, Math.abs(c0 - c1));
      const curMid = (c0 + c1) / 2;
      const zoomRatio = start.pinchDist / curDist;
      const nextSpan = clamp(start.span * zoomRatio, MIN_SPAN, MAX_SPAN);
      const dy = curMid - start.midCoord;
      const deltaMidi = (dy / height) * nextSpan;
      const clamped = clampViewport(start.center + deltaMidi, nextSpan);
      targetSpanSemiRef.current = clamped.span;
      targetCenterMidiRef.current = clamped.center;
      viewSpanSemiRef.current = clamped.span;
      viewCenterMidiRef.current = clamped.center;
      setAutoFollow(false);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 1) {
      gestureStartRef.current = {
        center: targetCenterMidiRef.current,
        span: targetSpanSemiRef.current,
        midCoord: getVerticalCoord(pts[0]),
        pinchDist: null,
      };
    } else if (pts.length === 0) {
      gestureStartRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    setAutoFollow(false);
    if (e.ctrlKey || e.metaKey) {
      const deltaSpan = e.deltaY > 0 ? 3 : -3;
      const clamped = clampViewport(
        targetCenterMidiRef.current,
        targetSpanSemiRef.current + deltaSpan
      );
      targetSpanSemiRef.current = clamped.span;
      targetCenterMidiRef.current = clamped.center;
    } else {
      const deltaMidi = (e.deltaY / 180) * (targetSpanSemiRef.current / 6);
      const clamped = clampViewport(
        targetCenterMidiRef.current - deltaMidi,
        targetSpanSemiRef.current
      );
      targetCenterMidiRef.current = clamped.center;
    }
  };

  // Main 60 FPS Canvas Draw Loop (DPR capped at 2 for smooth Android WebView)
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = container.clientWidth;
    let height = container.clientHeight;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, container.clientWidth);
      height = Math.max(1, container.clientHeight);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let rafId = 0;
    let lastHudUpdate = 0;

    const draw = (now: number) => {
      const p = propsRef.current;
      const pal = paletteRef.current;
      const history = pitchHistoryRef.current;
      const runway = p.isRunwayMode;

      const labelGutter =
        p.labelMode === 'minimal'
          ? 0
          : p.labelMode === 'both'
          ? 56
          : p.labelMode === 'abc'
          ? 38
          : 28;
      const plotW = Math.max(80, width - labelGutter);
      const playheadRatio = runway ? PLAYHEAD_RUNWAY : PLAYHEAD_PRACTICE;
      const playheadX = labelGutter + plotW * playheadRatio;
      const pixelsPerMs = plotW / Math.max(1500, p.windowMs);

      const currentRunwayMs = p.runwayTimeMsRef
        ? p.runwayTimeMsRef.current
        : p.referenceTimeMsRef
        ? p.referenceTimeMsRef.current
        : p.lessonTimeMs ?? 0;

      const latestIdx = history.length - 1;
      const latest: PitchSample | undefined = latestIdx >= 0 ? history[latestIdx] : undefined;
      const smoothedLatestMidi =
        latestIdx >= 0 && latest && now - latest.time < 200
          ? getSmoothedMidiAt(history, latestIdx)
          : null;

      if (!runway && p.autoFollow && smoothedLatestMidi !== null) {
        const curSpan = targetSpanSemiRef.current;
        const margin = curSpan * 0.22;
        let desiredCenter = targetCenterMidiRef.current;
        if (smoothedLatestMidi > desiredCenter + curSpan / 2 - margin) {
          desiredCenter = smoothedLatestMidi - (curSpan / 2 - margin);
        } else if (smoothedLatestMidi < desiredCenter - curSpan / 2 + margin) {
          desiredCenter = smoothedLatestMidi + (curSpan / 2 - margin);
        }
        targetCenterMidiRef.current = clampViewport(desiredCenter, curSpan).center;
      }

      viewSpanSemiRef.current += (targetSpanSemiRef.current - viewSpanSemiRef.current) * 0.18;
      viewCenterMidiRef.current += (targetCenterMidiRef.current - viewCenterMidiRef.current) * 0.14;

      const clampedVp = clampViewport(viewCenterMidiRef.current, viewSpanSemiRef.current);
      const spanSemi = clampedVp.span;
      const centerMidi = clampedVp.center;
      const minMidi = centerMidi - spanSemi / 2;
      const maxMidi = centerMidi + spanSemi / 2;
      const pxPerSemitone = height / spanSemi;

      const midiToY = (midi: number) => height - ((midi - minMidi) / (maxMidi - minMidi)) * height;

      // ─── 1. Pure Deep Black Stage (cinema/runway) or Theme Base (practice) ───
      ctx.fillStyle = p.cinemaMode || runway ? '#000000' : pal.bgBase;
      ctx.fillRect(0, 0, width, height);

      // ─── 2. Right-side Plot Area (strictly clipped right of note strip) ───
      ctx.save();
      ctx.beginPath();
      ctx.rect(labelGutter, 0, width - labelGutter, height);
      ctx.clip();

      if (runway) {
        const interval = Math.max(400, p.beatIntervalMs);
        const startTimeMs = currentRunwayMs - (playheadX - labelGutter) / pixelsPerMs;
        const endTimeMs = currentRunwayMs + (width - playheadX) / pixelsPerMs;
        const firstLineMs = Math.floor(startTimeMs / interval) * interval;

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let t = firstLineMs; t <= endTimeMs; t += interval) {
          if (t < 0) continue;
          const x = playheadX + (t - currentRunwayMs) * pixelsPerMs;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, height);
        }
        ctx.stroke();
      } else {
        // Free Practice mode: neutral studio lanes with subtle --accent-secondary root highlight
        const firstMidi = Math.max(MIN_GRAPH_MIDI, Math.floor(minMidi) - 1);
        const lastMidi = Math.min(MAX_GRAPH_MIDI, Math.ceil(maxMidi) + 1);
        for (let midi = firstMidi; midi <= lastMidi; midi++) {
          const yCenter = midiToY(midi);
          const yTop = yCenter - pxPerSemitone * 0.5;
          const black = isBlackPitchClass(midi);
          const swaraSemi = (((midi - p.rootSaMidi) % 12) + 12) % 12;
          const isRoot = swaraSemi === 0;
          const isFifth = swaraSemi === 7;

          ctx.fillStyle = black ? pal.bgBase : pal.bgSurface;
          ctx.fillRect(labelGutter, yTop, width - labelGutter, pxPerSemitone + 0.5);

          if (isRoot) {
            ctx.save();
            ctx.globalAlpha = 0.09;
            ctx.fillStyle = pal.accentSecondary;
            ctx.fillRect(labelGutter, yTop, width - labelGutter, pxPerSemitone + 0.5);
            ctx.restore();

            ctx.save();
            ctx.globalAlpha = 0.42;
            ctx.beginPath();
            ctx.moveTo(labelGutter, yCenter);
            ctx.lineTo(width, yCenter);
            ctx.strokeStyle = pal.accentSecondary;
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.restore();
          } else if (isFifth) {
            ctx.save();
            ctx.globalAlpha = 0.2;
            ctx.beginPath();
            ctx.moveTo(labelGutter, yCenter);
            ctx.lineTo(width, yCenter);
            ctx.strokeStyle = pal.accentSecondary;
            ctx.lineWidth = 0.9;
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      // Optional single target guide line (Hold & Wait / Ear Trainer)
      if (p.highlightTargetSemi !== null) {
        const targetMidi = p.rootSaMidi + p.highlightTargetSemi;
        const ty = midiToY(targetMidi);
        ctx.save();
        ctx.strokeStyle = pal.brickHit;
        ctx.globalAlpha = 0.7;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(labelGutter, ty);
        ctx.lineTo(width, ty);
        ctx.stroke();
        ctx.setLineDash([]);
        if (p.highlightTargetLabel) {
          ctx.globalAlpha = 1;
          ctx.fillStyle = pal.brickHit;
          ctx.font = '600 10.5px "Inter", sans-serif';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`Target: ${p.highlightTargetLabel}`, width - 12, ty - 5);
        }
        ctx.restore();
      }

      // ─── 3. Flat Sleek Target Bricks (Runway Mode, synced to CSS variables) ───
      if (runway && p.activeBricks.length > 0) {
        const brickH = clamp(pxPerSemitone * 0.56, 10, 13);
        const radius = 2;
        const leftTime = currentRunwayMs - (playheadX - labelGutter) / pixelsPerMs - 200;
        const rightTime = currentRunwayMs + (width - playheadX) / pixelsPerMs + 200;
        const accBuf = p.accuracyBufferRef?.current;

        for (let i = 0; i < p.activeBricks.length; i++) {
          const brick = p.activeBricks[i];
          if (brick.endMs < leftTime) continue;
          if (brick.startMs > rightTime) break;

          const xStart = playheadX + (brick.startMs - currentRunwayMs) * pixelsPerMs;
          const xEnd = playheadX + (brick.endMs - currentRunwayMs) * pixelsPerMs;
          const bw = Math.max(4, xEnd - xStart);
          const cy = midiToY(brick.midi);
          const by = cy - brickH / 2;

          // Upcoming portion (right of playhead): --brick-upcoming
          if (xEnd > playheadX) {
            const upX = Math.max(xStart, playheadX);
            const upW = Math.max(0, xEnd - upX);
            if (upW > 0.5) {
              ctx.fillStyle = pal.brickUpcoming;
              ctx.beginPath();
              ctx.roundRect(upX, by, upW, brickH, radius);
              ctx.fill();
            }
          }

          // Passed portion (left of playhead): --brick-hit / --brick-miss
          if (xStart < playheadX) {
            const passEndMs = Math.min(brick.endMs, currentRunwayMs);
            if (accBuf) {
              ctx.save();
              ctx.beginPath();
              ctx.roundRect(xStart, by, Math.min(bw, playheadX - xStart), brickH, radius);
              ctx.clip();

              let runState: number | null = null;
              let runStartMs = brick.startMs;

              const flushRun = (endMs: number) => {
                if (runState === null) return;
                const rx1 = playheadX + (runStartMs - currentRunwayMs) * pixelsPerMs;
                const rx2 = playheadX + (endMs - currentRunwayMs) * pixelsPerMs;
                ctx.fillStyle = runState === 1 ? pal.brickHit : pal.brickMiss;
                ctx.fillRect(rx1, by, Math.max(1, rx2 - rx1 + 0.6), brickH);
              };

              const startSlice = Math.max(brick.startMs, leftTime);
              for (let ms = startSlice; ms < passEndMs; ms += SLICE_MS) {
                const state = accBuf.getSlice(ms) === 1 ? 1 : -1;
                if (runState === null) {
                  runState = state;
                  runStartMs = ms;
                } else if (state !== runState) {
                  flushRun(ms);
                  runState = state;
                  runStartMs = ms;
                }
              }
              flushRun(passEndMs);
              ctx.restore();
            } else {
              ctx.save();
              ctx.globalAlpha = 0.35;
              ctx.fillStyle = pal.brickUpcoming;
              ctx.beginPath();
              ctx.roundRect(xStart, by, Math.min(bw, playheadX - xStart), brickH, radius);
              ctx.fill();
              ctx.restore();
            }
          }
        }
      }

      // ─── 4. Glowing Left-Offset Playhead (3px silver-white + soft left glow) ───
      if (runway) {
        const glowW = Math.min(110, plotW * 0.16);
        const grad = ctx.createLinearGradient(playheadX - glowW, 0, playheadX, 0);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        grad.addColorStop(1, 'rgba(255, 255, 255, 0.14)');
        ctx.fillStyle = grad;
        ctx.fillRect(playheadX - glowW, 0, glowW, height);

        ctx.fillStyle = 'rgba(241, 245, 249, 0.92)';
        ctx.fillRect(playheadX - 1.5, 0, 3, height);
      } else {
        ctx.beginPath();
        ctx.moveTo(playheadX, 0);
        ctx.lineTo(playheadX, height);
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.36)';
        ctx.lineWidth = 1.1;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // ─── 5. Live Pitch Trail & White Cursor Dot (5-frame median smoothed) ───
      if (!p.blindMode) {
        const timeRef = now;

        if (runway) {
          // Delicate thin white trail (1.5–2px) curving left behind the playhead
          ctx.save();
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
          ctx.shadowColor = 'rgba(255, 255, 255, 0.45)';
          ctx.shadowBlur = 5;

          let pathOpen = false;
          let prevTime = 0;
          let prevMidi = 0;

          ctx.beginPath();
          for (let i = 0; i < history.length; i++) {
            const curr = history[i];
            const dtFromNow = timeRef - curr.time;
            if (dtFromNow > p.windowMs * PLAYHEAD_RUNWAY + 150) continue;

            const m = getSmoothedMidiAt(history, i);
            if (m === null) {
              pathOpen = false;
              continue;
            }

            const x = playheadX - dtFromNow * pixelsPerMs;
            if (x > playheadX) continue;
            const y = midiToY(m);

            if (!pathOpen) {
              ctx.moveTo(x, y);
              pathOpen = true;
            } else {
              const dtMs = curr.time - prevTime;
              const vel = dtMs > 0 ? Math.abs(m - prevMidi) / (dtMs / 1000) : Infinity;
              if (dtMs <= 0 || dtMs > MAX_TIME_GAP_MS || vel > MAX_PITCH_VELOCITY_ST_PER_SEC) {
                ctx.moveTo(x, y);
              } else {
                ctx.lineTo(x, y);
              }
            }
            prevTime = curr.time;
            prevMidi = m;
          }
          ctx.stroke();
          ctx.restore();

          // Bright glowing white circular dot gliding along vertical playhead line
          if (smoothedLatestMidi !== null) {
            const yHead = midiToY(smoothedLatestMidi);
            ctx.save();
            ctx.shadowColor = 'rgba(255, 255, 255, 0.85)';
            ctx.shadowBlur = 16;
            ctx.fillStyle = '#FFFFFF';
            ctx.beginPath();
            ctx.arc(playheadX, yHead, 6, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        } else {
          // Free Practice mode: color-coded feedback trace (mint / amber / coral)
          for (let i = 1; i < history.length; i++) {
            const prev = history[i - 1];
            const curr = history[i];
            if (prev.frequency === null || curr.frequency === null) continue;
            const dtMs = curr.time - prev.time;
            if (dtMs <= 0 || dtMs > MAX_TIME_GAP_MS) continue;
            const prevM = getSmoothedMidiAt(history, i - 1);
            const currM = getSmoothedMidiAt(history, i);
            if (prevM === null || currM === null) continue;
            const vel = Math.abs(currM - prevM) / (dtMs / 1000);
            if (vel > MAX_PITCH_VELOCITY_ST_PER_SEC) continue;

            const x1 = playheadX - (timeRef - prev.time) * pixelsPerMs;
            const x2 = playheadX - (timeRef - curr.time) * pixelsPerMs;
            if (x2 < labelGutter - 12 || x1 > width + 12) continue;

            const evalAbsCents = curr.centsOffset !== null ? Math.abs(curr.centsOffset) : 100;
            const zone = getPitchZone(evalAbsCents);
            const ageRatio = clamp((x2 - labelGutter) / (plotW * 0.22), 0, 1);

            ctx.save();
            ctx.globalAlpha = 0.28 + 0.72 * ageRatio;
            ctx.beginPath();
            ctx.moveTo(x1, midiToY(prevM));
            ctx.lineTo(x2, midiToY(currM));
            ctx.strokeStyle = zone.color;
            ctx.lineWidth = 3;
            ctx.lineCap = 'round';
            ctx.shadowColor = zone.glow;
            ctx.shadowBlur = 9;
            ctx.stroke();
            ctx.restore();
          }

          if (smoothedLatestMidi !== null && latest) {
            const yHead = midiToY(smoothedLatestMidi);
            const zone = getPitchZone(Math.abs(latest.centsOffset ?? 100));

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(labelGutter, yHead);
            ctx.lineTo(playheadX, yHead);
            ctx.strokeStyle = zone.color;
            ctx.globalAlpha = 0.42;
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();

            ctx.save();
            ctx.shadowColor = zone.glow;
            ctx.shadowBlur = 16;
            ctx.fillStyle = zone.color;
            ctx.beginPath();
            ctx.arc(playheadX, yHead, 6, 0, Math.PI * 2);
            ctx.fill();
            ctx.shadowBlur = 0;
            ctx.fillStyle = '#FFFFFF';
            ctx.beginPath();
            ctx.arc(playheadX, yHead, 2.3, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }
      }

      ctx.restore(); // End right-side plot clip

      // ─── 6. Ultra-Minimal Left Note Strip (hidden when Minimal) ───
      if (labelGutter > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, labelGutter, height);
        ctx.clip();

        ctx.fillStyle = runway ? 'rgba(0, 0, 0, 0.85)' : pal.bgBase;
        ctx.fillRect(0, 0, labelGutter, height);

        if (!runway) {
          ctx.beginPath();
          ctx.moveTo(labelGutter - 0.5, 0);
          ctx.lineTo(labelGutter - 0.5, height);
          ctx.strokeStyle = pal.borderSubtle;
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        const firstMidi = Math.max(MIN_GRAPH_MIDI, Math.floor(minMidi) - 1);
        const lastMidi = Math.min(MAX_GRAPH_MIDI, Math.ceil(maxMidi) + 1);
        const drawnYs: number[] = [];
        const canDrawAtY = (y: number, force = false) => {
          if (y < 10 || y > height - 10) return false;
          if (force) return true;
          return drawnYs.every((prevY) => Math.abs(y - prevY) >= 13);
        };

        ctx.textBaseline = 'middle';

        for (let pass = 0; pass < 2; pass++) {
          for (let midi = firstMidi; midi <= lastMidi; midi++) {
            const y = midiToY(midi);
            const sw = getSwaraForMidi(midi, p.rootSaMidi);
            const isC = ((midi % 12) + 12) % 12 === 0;
            const isPriority = sw.semitone === 0 || isC;
            if (pass === 0 && !isPriority) continue;
            if (pass === 1 && isPriority) continue;

            const allowed = runway
              ? sw.isAnchor || isC || (pxPerSemitone >= 22 && sw.isShuddha)
              : pxPerSemitone >= 16
              ? p.scaleMode === 'shuddha'
                ? sw.isShuddha || isC
                : true
              : sw.isShuddha || isC;
            if (!allowed) continue;
            if (!canDrawAtY(y, pass === 0 && sw.semitone === 0)) continue;
            drawnYs.push(y);

            ctx.save();
            if (sw.semitone === 0) {
              ctx.fillStyle = pal.accentSecondary;
              ctx.globalAlpha = 1;
            } else if (sw.semitone === 7) {
              ctx.fillStyle = pal.accentSecondary;
              ctx.globalAlpha = 0.68;
            } else {
              ctx.fillStyle = runway ? 'rgba(161, 161, 170, 0.48)' : 'rgba(212, 212, 216, 0.78)';
              ctx.globalAlpha = 1;
            }

            if (p.labelMode === 'both') {
              ctx.textAlign = 'left';
              ctx.font = '600 9.5px "Inter", sans-serif';
              ctx.fillText(sw.short, 6, y);
              ctx.textAlign = 'right';
              ctx.font = '500 9px "JetBrains Mono", ui-monospace, monospace';
              ctx.fillText(sw.westernNote, labelGutter - 6, y);
            } else if (p.labelMode === 'abc') {
              ctx.textAlign = 'center';
              ctx.font = sw.isAnchor
                ? '700 9.5px "JetBrains Mono", ui-monospace, monospace'
                : '500 9px "JetBrains Mono", ui-monospace, monospace';
              ctx.fillText(sw.westernNote, labelGutter * 0.5, y);
            } else {
              ctx.textAlign = 'center';
              ctx.font = '600 10px "Inter", sans-serif';
              ctx.fillText(sw.short, labelGutter * 0.5, y);
            }
            ctx.restore();
          }
        }
        ctx.restore();
      }

      // ─── 7. Throttled HUD DOM update (~20 Hz) ───
      if (showHud && !p.cinemaMode && now - lastHudUpdate > 50) {
        lastHudUpdate = now;
        const isActive =
          latest && latest.frequency !== null && latest.nearestSwara !== null && now - latest.time < 220;

        if (p.blindMode) {
          if (hudSwaraRef.current) {
            hudSwaraRef.current.textContent = '•';
            hudSwaraRef.current.style.color = '#A1A1AA';
          }
          if (hudNameRef.current) hudNameRef.current.textContent = 'Blind Mode active';
          if (hudFreqRef.current) hudFreqRef.current.textContent = 'Hidden';
          if (hudCentsRef.current) hudCentsRef.current.textContent = '—';
          if (hudZoneRef.current) {
            hudZoneRef.current.textContent = 'Sing by ear';
            hudZoneRef.current.style.color = pal.accentSecondary;
          }
        } else if (isActive && latest.nearestSwara && latest.frequency !== null) {
          const sw = latest.nearestSwara;
          const westernNote = semitoneOffsetToWesternNote(p.rootSaMidi, sw.absoluteSemitone);
          const octaveText = formatOctaveLabel(sw.octave, p.showClassicalTerms);
          const noteTitle = localizeClassicalText(sw.name, p.showClassicalTerms);
          const cents = Math.round(sw.centsOffset);
          const absCents = Math.abs(cents);
          const zone = getPitchZone(absCents);
          const liveColor =
            absCents <= 15 ? pal.brickHit : absCents <= 35 ? pal.pitchClose : pal.brickMiss;

          if (hudSwaraRef.current) {
            if (p.labelMode === 'abc' || p.labelMode === 'minimal') {
              hudSwaraRef.current.textContent = westernNote;
              hudSwaraRef.current.style.fontSize = '1.05rem';
              hudSwaraRef.current.style.fontFamily = '"JetBrains Mono", ui-monospace, monospace';
            } else {
              hudSwaraRef.current.textContent = sw.short;
              hudSwaraRef.current.style.fontSize = '1.5rem';
              hudSwaraRef.current.style.fontFamily = '';
            }
            hudSwaraRef.current.style.color = liveColor;
          }
          if (hudOctaveDotTopRef.current) {
            hudOctaveDotTopRef.current.style.opacity =
              (p.labelMode === 'both' || p.labelMode === 'swara') && sw.octave >= 1 ? '1' : '0';
            hudOctaveDotTopRef.current.style.backgroundColor = liveColor;
          }
          if (hudOctaveDotBottomRef.current) {
            hudOctaveDotBottomRef.current.style.opacity =
              (p.labelMode === 'both' || p.labelMode === 'swara') && sw.octave <= -1 ? '1' : '0';
            hudOctaveDotBottomRef.current.style.backgroundColor = liveColor;
          }
          if (hudNameRef.current) {
            hudNameRef.current.textContent =
              p.labelMode === 'both'
                ? `${westernNote} · ${noteTitle} · ${octaveText}`
                : p.labelMode === 'swara'
                ? `${noteTitle} · ${octaveText}`
                : `${westernNote} · ${octaveText}`;
          }
          if (hudFreqRef.current) hudFreqRef.current.textContent = `${latest.frequency.toFixed(1)} Hz`;
          if (hudCentsRef.current) {
            hudCentsRef.current.textContent = `${cents >= 0 ? '+' : ''}${cents}¢`;
            hudCentsRef.current.style.color = liveColor;
          }
          if (hudZoneRef.current) {
            hudZoneRef.current.textContent = zone.label;
            hudZoneRef.current.style.color = liveColor;
          }
          if (hudNeedleRef.current) {
            const pct = 50 + (clamp(sw.centsOffset, -50, 50) / 50) * 46;
            hudNeedleRef.current.style.left = `${pct}%`;
            hudNeedleRef.current.style.backgroundColor = liveColor;
            hudNeedleRef.current.style.opacity = '1';
          }
        } else {
          if (hudSwaraRef.current) {
            hudSwaraRef.current.textContent = '—';
            hudSwaraRef.current.style.fontSize = '1.5rem';
            hudSwaraRef.current.style.fontFamily = '';
            hudSwaraRef.current.style.color = '#71717A';
          }
          if (hudOctaveDotTopRef.current) hudOctaveDotTopRef.current.style.opacity = '0';
          if (hudOctaveDotBottomRef.current) hudOctaveDotBottomRef.current.style.opacity = '0';
          if (hudNameRef.current) {
            hudNameRef.current.textContent =
              p.micStatus === 'active' ? 'Listening for voice…' : 'Mic paused';
          }
          if (hudFreqRef.current) hudFreqRef.current.textContent = '— Hz';
          if (hudCentsRef.current) {
            hudCentsRef.current.textContent = '0¢';
            hudCentsRef.current.style.color = '#71717A';
          }
          if (hudZoneRef.current) {
            hudZoneRef.current.textContent = 'Ready';
            hudZoneRef.current.style.color = '#71717A';
          }
          if (hudNeedleRef.current) {
            hudNeedleRef.current.style.left = '50%';
            hudNeedleRef.current.style.backgroundColor = '#52525B';
            hudNeedleRef.current.style.opacity = '0.45';
          }
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [pitchHistoryRef, showHud]);

  const gutterCssPx =
    labelMode === 'minimal' ? 0 : labelMode === 'both' ? 56 : labelMode === 'abc' ? 38 : 28;

  // Render primary cue with optional word/progress highlight in --accent-primary
  const renderPrimaryCue = () => {
    if (!cuePrimary) return null;
    if (cueProgress === undefined || cueProgress <= 0) {
      return <span>{cuePrimary}</span>;
    }
    const splitIdx = Math.round(clamp(cueProgress, 0, 1) * cuePrimary.length);
    return (
      <>
        <span className="text-[var(--accent-primary)]">{cuePrimary.slice(0, splitIdx)}</span>
        <span className="text-white">{cuePrimary.slice(splitIdx)}</span>
      </>
    );
  };

  return (
    <div
      className={
        cinemaMode
          ? 'relative flex h-full w-full flex-col overflow-hidden bg-black'
          : 'studio-card relative overflow-hidden rounded-2xl'
      }
    >
      {/* Live Pitch Readout HUD */}
      {showHud && !cinemaMode && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-base)] ring-1 ring-[var(--border-subtle)]">
              <span
                ref={hudOctaveDotTopRef}
                className="absolute top-1.5 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full opacity-0 transition-opacity"
              />
              <span
                ref={hudSwaraRef}
                className="tabular-nums font-display text-2xl font-bold leading-none text-[var(--text-muted)]"
              >
                —
              </span>
              <span
                ref={hudOctaveDotBottomRef}
                className="absolute bottom-1.5 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full opacity-0 transition-opacity"
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                <span
                  ref={hudNameRef}
                  className="truncate text-sm font-semibold text-[var(--text-primary)]"
                >
                  {micStatus === 'active' ? 'Listening for voice…' : 'Mic paused'}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-2 font-mono text-xs text-[var(--text-secondary)]">
                <span ref={hudFreqRef} className="tabular-nums">— Hz</span>
                <span className="text-[var(--text-muted)]">•</span>
                <span
                  ref={hudZoneRef}
                  className="font-sans font-medium text-[var(--text-muted)]"
                >
                  Ready
                </span>
              </div>
            </div>
          </div>

          <div className="flex w-full items-center gap-2 sm:w-48">
            <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Flat
            </span>
            <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-base)] ring-1 ring-[var(--border-subtle)]">
              <div
                className="absolute inset-y-0 left-[36.2%] right-[36.2%]"
                style={{ backgroundColor: 'var(--brick-hit-soft)' }}
              />
              <div className="absolute inset-y-0 left-1/2 w-[1.5px] -translate-x-1/2 bg-white/40" />
              <div
                ref={hudNeedleRef}
                className="absolute top-1/2 h-3.5 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-500 opacity-45 shadow transition-[left] duration-75"
                style={{ left: '50%' }}
              />
            </div>
            <span
              ref={hudCentsRef}
              className="tabular-nums w-10 text-right font-mono text-xs font-semibold text-[var(--text-muted)]"
            >
              0¢
            </span>
          </div>
        </div>
      )}

      {/* Slim Toolbar ABOVE Canvas */}
      {!cinemaMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-base)] px-3 py-1.5">
          <div
            className="inline-flex shrink-0 rounded-lg bg-[var(--bg-surface)] p-0.5 ring-1 ring-[var(--border-subtle)]"
            role="group"
            aria-label="Note label format"
          >
            {LABEL_MODE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                id={`btn-label-mode-${opt.id}`}
                onClick={() => handleLabelModeChange(opt.id)}
                className={`rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition ${
                  labelMode === opt.id
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {showZoomControls && (
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                className="inline-flex rounded-lg bg-[var(--bg-surface)] p-0.5 ring-1 ring-[var(--border-subtle)]"
                role="group"
                aria-label="Vertical range presets"
              >
                {RANGE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    id={`btn-range-preset-${preset.id}`}
                    onClick={() => applyPreset(preset.id)}
                    className={`rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition ${
                      activePreset === preset.id
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                id="btn-auto-follow"
                onClick={() => setAutoFollow((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-semibold ring-1 transition ${
                  autoFollow
                    ? 'bg-[var(--brick-hit-soft)] text-[var(--brick-hit)] ring-[var(--brick-hit)]/40'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Compass className="h-3 w-3" />
                Auto
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Canvas Runway */}
      <div
        ref={containerRef}
        className={`relative w-full ${cinemaMode ? 'min-h-0 flex-1' : heightClassName}`}
      >
        <canvas
          ref={canvasRef}
          className="block h-full w-full cursor-grab touch-none active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
        />

        {/* Lower-Center Lyric / Note Cue Overlay */}
        {(cuePrimary || cueSecondary) && !blindMode && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex flex-col items-center px-4 text-center">
            <div className="max-w-[90%] rounded-xl bg-black/75 px-3.5 py-1.5">
              {cuePrimary && (
                <p className="font-display text-[20px] font-bold leading-tight text-white drop-shadow sm:text-[23px]">
                  {renderPrimaryCue()}
                </p>
              )}
              {cueSecondary && (
                <p className="mt-0.5 text-[14px] font-medium leading-snug text-[var(--accent-secondary)] sm:text-[15px]">
                  {cueSecondary}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Blind Mode veil overlay */}
        {blindMode && micStatus === 'active' && (
          <div
            className="pointer-events-none absolute inset-y-0 right-0 flex items-center justify-center px-3"
            style={{ left: `${gutterCssPx}px` }}
          >
            <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-[var(--border-strong)] bg-black/90 px-4 py-3 text-center">
              <EyeOff className="h-4.5 w-4.5 text-[var(--accent-primary)]" />
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                Blind Mode — Sing by Ear
              </p>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Your pitch is still recording. Unhide to check your trace!
              </p>
            </div>
          </div>
        )}

        {/* Subtle empty-state pill */}
        {micStatus === 'idle' && !blindMode && !isRunwayMode && (
          <div
            className="pointer-events-none absolute inset-y-0 right-0 flex items-center justify-center px-3"
            style={{ left: `${gutterCssPx}px` }}
          >
            <div className="rounded-full border border-[var(--border-subtle)] bg-[#121218]/92 px-3.5 py-1.5 text-[11px] font-medium text-[var(--accent-secondary)] shadow-lg">
              Tap Start Mic to begin
            </div>
          </div>
        )}
      </div>

      {/* Compact Legend Bar BELOW Canvas (non-cinema mode) */}
      {!cinemaMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-base)] px-3.5 py-1.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
          <div className="flex flex-wrap items-center gap-3">
            {isRunwayMode ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-[var(--brick-upcoming)]">
                  <span className="h-2 w-3.5 rounded-[2px] bg-[var(--brick-upcoming)]" />
                  Upcoming
                </span>
                <span className="inline-flex items-center gap-1.5 text-[var(--brick-hit)]">
                  <span className="h-2 w-3.5 rounded-[2px] bg-[var(--brick-hit)]" />
                  On Pitch (±28¢)
                </span>
                <span className="inline-flex items-center gap-1.5 text-[var(--brick-miss)]">
                  <span className="h-2 w-3.5 rounded-[2px] bg-[var(--brick-miss)]" />
                  Missed
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[var(--brick-hit)]" /> ±15¢
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[var(--pitch-close)]" /> ±35¢
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[var(--brick-miss)]" /> &gt;35¢
                </span>
              </>
            )}
          </div>
          <span className="font-mono text-[10px] text-[var(--text-muted)]">
            {midiToNoteName(MIN_GRAPH_MIDI)}–{midiToNoteName(MAX_GRAPH_MIDI)}
            {!isRunwayMode ? ' · Drag/Pinch' : ''}
          </span>
        </div>
      )}
    </div>
  );
};
