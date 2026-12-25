import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EyeOff, Compass } from 'lucide-react';
import type { PitchSample, ReferencePitchPoint, ScaleMode, TuningSystem } from '../types';
import {
  formatOctaveLabel,
  getPitchZone,
  getSwaraForMidi,
  getSwaraFrequency,
  loadNoteLabelMode,
  localizeClassicalText,
  midiToNoteName,
  saveNoteLabelMode,
  semitoneOffsetToWesternNote,
  type NoteLabelMode,
} from '../music/swaras';
import { getReferencePitchAtTime } from '../audio/pitchExtractor';
import { useApp } from '../context/AppContext';

export interface TargetNoteBlock {
  startMs: number; // Relative to lesson timeline or performance.now()
  endMs: number;
  semitone: number;
  octave: number;
  short: string;
  label?: string;
}

interface PitchGraphProps {
  /** Override active scale mode (e.g., lesson forces shuddha or all12) */
  scaleModeOverride?: ScaleMode;
  /** Optional target blocks for Guided Lessons */
  targetBlocks?: TargetNoteBlock[];
  /** Current timeline timestamp in ms when playing a lesson */
  lessonTimeMs?: number | null;
  /** Whether to lock target block rendering to lesson timeline */
  isLessonPlaying?: boolean;
  /** Optional extracted reference singer pitch curve (Song Practice) */
  referenceCurve?: ReferencePitchPoint[] | null;
  /** Live mutable ref holding current song playback time in ms for 60fps sync */
  referenceTimeMsRef?: React.MutableRefObject<number>;
  /** Hide live pitch trace and readout for ear-only practice (Blind Mode) */
  blindMode?: boolean;
  /** Height class for responsive canvas container */
  heightClassName?: string;
  /** Show zoom/range toolbar (kept backwards-compatible) */
  showZoomControls?: boolean;
  /** Show live HUD strip above graph */
  showHud?: boolean;
  /** Optional default vertical zoom in semitones (kept for backwards compatibility) */
  defaultZoomSemitones?: number;
  /** Optional target swara position (semitones from Sa) to draw a subtle guide line (Ear Trainer) */
  highlightTargetSemi?: number | null;
  highlightTargetLabel?: string | null;
}

interface TargetCapsule {
  startMs: number;
  endMs: number;
  midi: number;
  westernNote: string;
  swaraShort: string;
  octave: number;
  isAnchor: boolean;
}

type RangePreset = 'fit' | '2oct' | '3oct' | 'full';

const MIN_GRAPH_MIDI = 36; // C2
const MAX_GRAPH_MIDI = 84; // C6
const FULL_SPAN = MAX_GRAPH_MIDI - MIN_GRAPH_MIDI; // 48 semitones
const MIN_SPAN = 12;
const MAX_SPAN = 48;

const TIME_WINDOW_MS = 6500;
const PLAYHEAD_SONG = 0.32; // 32% from left -> 68% upcoming lookahead!
const PLAYHEAD_LESSON = 0.34;
const PLAYHEAD_RIYAZ = 0.78; // 78% from left -> wide recent pitch history!

const MAX_TIME_GAP_MS = 120;
const MAX_PITCH_VELOCITY_ST_PER_SEC = 220; // Breaks octave glitches while preserving fast meend/gamak
const CAPSULE_TOLERANCE_ST = 0.45;
const CAPSULE_MIN_DURATION_MS = 90;
const IN_SUR_CENTS = 20;

const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

const LABEL_MODE_OPTIONS: Array<{ id: NoteLabelMode; label: string }> = [
  { id: 'abc', label: 'ABC' },
  { id: 'both', label: 'Both' },
  { id: 'swara', label: 'Swara' },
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

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 60;
  const idx = Math.floor(clamp(p, 0, 1) * (sorted.length - 1));
  return sorted[idx];
}

/**
 * Segments consecutive voiced reference frames within ±0.45 semitones of the same
 * quantized MIDI note (minimum 90 ms) into Padhanisa-style horizontal Target Note Capsules.
 */
function segmentReferenceCapsules(
  curve: ReferencePitchPoint[] | null | undefined,
  rootSaMidi: number
): { capsules: TargetCapsule[]; p05Midi: number | null; p95Midi: number | null } {
  if (!curve || curve.length === 0) {
    return { capsules: [], p05Midi: null, p95Midi: null };
  }

  const voicedMidis: number[] = [];
  const capsules: TargetCapsule[] = [];

  let activeMidi: number | null = null;
  let runStartMs = 0;
  let runEndMs = 0;

  const flushRun = () => {
    if (activeMidi !== null && runEndMs - runStartMs >= CAPSULE_MIN_DURATION_MS) {
      const clampedMidi = clamp(activeMidi, MIN_GRAPH_MIDI, MAX_GRAPH_MIDI);
      const sw = getSwaraForMidi(clampedMidi, rootSaMidi);
      capsules.push({
        startMs: runStartMs,
        endMs: runEndMs,
        midi: clampedMidi,
        westernNote: sw.westernNote,
        swaraShort: sw.short,
        octave: sw.octave,
        isAnchor: sw.isAnchor,
      });
    }
    activeMidi = null;
  };

  for (let i = 0; i < curve.length; i++) {
    const pt = curve[i];
    if (pt.frequency === null || !Number.isFinite(pt.frequency) || pt.frequency <= 0) {
      flushRun();
      continue;
    }

    const contMidi = freqToContinuousMidi(pt.frequency);
    voicedMidis.push(contMidi);
    const qMidi = Math.round(contMidi);

    if (Math.abs(contMidi - qMidi) > CAPSULE_TOLERANCE_ST) {
      flushRun();
      continue;
    }

    if (activeMidi === qMidi && pt.timeMs - runEndMs <= MAX_TIME_GAP_MS) {
      runEndMs = pt.timeMs;
    } else {
      flushRun();
      activeMidi = qMidi;
      runStartMs = pt.timeMs;
      runEndMs = pt.timeMs;
    }
  }
  flushRun();

  if (voicedMidis.length === 0) {
    return { capsules, p05Midi: null, p95Midi: null };
  }

  voicedMidis.sort((a, b) => a - b);
  return {
    capsules,
    p05Midi: percentile(voicedMidis, 0.05),
    p95Midi: percentile(voicedMidis, 0.95),
  };
}

function getRiyazDefaultViewport(rootSaMidi: number): { center: number; span: number } {
  // Biased upward around Sa: [Sa - 6, Sa + 24] (~G2 to C#5 when Sa = C#3)
  return clampViewport(rootSaMidi + 9, 30);
}

export const PitchGraph: React.FC<PitchGraphProps> = ({
  scaleModeOverride,
  targetBlocks,
  lessonTimeMs = null,
  isLessonPlaying = false,
  referenceCurve = null,
  referenceTimeMsRef,
  blindMode = false,
  heightClassName = 'h-[320px] sm:h-[380px] lg:h-[440px]',
  showZoomControls = true,
  showHud = true,
  highlightTargetSemi = null,
  highlightTargetLabel = null,
}) => {
  const { settings, saFreq, pitchHistoryRef, micStatus } = useApp();
  const [labelMode, setLabelMode] = useState<NoteLabelMode>(() => loadNoteLabelMode());
  const [activePreset, setActivePreset] = useState<RangePreset>(
    referenceCurve && referenceCurve.length > 0 ? 'fit' : '3oct'
  );
  const [autoFollow, setAutoFollow] = useState(true);

  const hasSongCurve = Boolean(referenceCurve && referenceCurve.length > 0 && referenceTimeMsRef);

  // Precompute Padhanisa target capsules & 5th-95th percentile range whenever song curve or Sa changes
  const { capsules, p05Midi, p95Midi } = useMemo(
    () => segmentReferenceCapsules(referenceCurve, settings.rootSaMidi),
    [referenceCurve, settings.rootSaMidi]
  );

  // Mutable viewport state in MIDI space (never triggers React re-renders per frame!)
  const initialVp = getRiyazDefaultViewport(settings.rootSaMidi);
  const viewCenterMidiRef = useRef(initialVp.center);
  const viewSpanSemiRef = useRef(initialVp.span);
  const targetCenterMidiRef = useRef(initialVp.center);
  const targetSpanSemiRef = useRef(initialVp.span);

  // Gesture state for 1-finger vertical pan & 2-finger pinch zoom
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureStartRef = useRef<{
    center: number;
    span: number;
    midY: number;
    pinchDist: number | null;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Refs for HUD direct DOM updates (~20 Hz, zero React state per audio frame)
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
        if (p05Midi !== null && p95Midi !== null) {
          const low = p05Midi - 3;
          const high = p95Midi + 4;
          const span = Math.max(18, high - low);
          nextCenter = (low + high) / 2;
          nextSpan = span;
        } else {
          // Fit active vocal history if available, else default Riyaz range
          const hist = pitchHistoryRef.current;
          const voiced = hist
            .filter((s) => s.frequency !== null && s.frequency > 0)
            .map((s) => freqToContinuousMidi(s.frequency!));
          if (voiced.length >= 8) {
            voiced.sort((a, b) => a - b);
            const low = percentile(voiced, 0.05) - 3;
            const high = percentile(voiced, 0.95) + 4;
            nextSpan = Math.max(18, high - low);
            nextCenter = (low + high) / 2;
          } else {
            const def = getRiyazDefaultViewport(settings.rootSaMidi);
            nextCenter = def.center;
            nextSpan = def.span;
          }
        }
      } else if (preset === '2oct') {
        nextSpan = 24;
        nextCenter = settings.rootSaMidi + 8;
      } else if (preset === '3oct') {
        nextSpan = 36;
        nextCenter = settings.rootSaMidi + 12;
      } else {
        // Full C2–C6 (48 semitones)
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
      if (preset === 'fit') {
        setAutoFollow(true);
      }
    },
    [p05Midi, p95Midi, pitchHistoryRef, settings.rootSaMidi]
  );

  // Auto-frame when a new song reference curve is loaded
  const lastCurveRef = useRef<ReferencePitchPoint[] | null>(null);
  useEffect(() => {
    if (referenceCurve === lastCurveRef.current) return;
    lastCurveRef.current = referenceCurve;

    if (referenceCurve && referenceCurve.length > 0 && p05Midi !== null && p95Midi !== null) {
      const low = p05Midi - 3;
      const high = p95Midi + 4;
      const clamped = clampViewport((low + high) / 2, Math.max(18, high - low));
      viewCenterMidiRef.current = clamped.center;
      viewSpanSemiRef.current = clamped.span;
      targetCenterMidiRef.current = clamped.center;
      targetSpanSemiRef.current = clamped.span;
      setActivePreset('fit');
      setAutoFollow(true);
    } else if (!referenceCurve) {
      const def = getRiyazDefaultViewport(settings.rootSaMidi);
      targetCenterMidiRef.current = def.center;
      targetSpanSemiRef.current = def.span;
      setActivePreset('3oct');
    }
  }, [referenceCurve, p05Midi, p95Midi, settings.rootSaMidi]);

  // Gently recenter when Sa changes in Riyaz mode while autoFollow is on
  useEffect(() => {
    if (hasSongCurve || !autoFollow) return;
    const def = getRiyazDefaultViewport(settings.rootSaMidi);
    targetCenterMidiRef.current = def.center;
    targetSpanSemiRef.current = def.span;
  }, [settings.rootSaMidi, hasSongCurve, autoFollow]);

  // Latest props captured in refs so rAF loop runs smoothly with zero restarts
  const propsRef = useRef({
    saFreq,
    rootSaMidi: settings.rootSaMidi,
    showClassicalTerms: settings.showClassicalTerms,
    labelMode,
    tuningSystem: settings.tuningSystem as TuningSystem,
    scaleMode: (scaleModeOverride ?? settings.scaleMode) as ScaleMode,
    targetBlocks,
    lessonTimeMs,
    isLessonPlaying,
    referenceCurve,
    referenceTimeMsRef,
    capsules,
    blindMode,
    micStatus,
    autoFollow,
    highlightTargetSemi,
    highlightTargetLabel,
  });

  propsRef.current = {
    saFreq,
    rootSaMidi: settings.rootSaMidi,
    showClassicalTerms: settings.showClassicalTerms,
    labelMode,
    tuningSystem: settings.tuningSystem,
    scaleMode: scaleModeOverride ?? settings.scaleMode,
    targetBlocks,
    lessonTimeMs,
    isLessonPlaying,
    referenceCurve,
    referenceTimeMsRef,
    capsules,
    blindMode,
    micStatus,
    autoFollow,
    highlightTargetSemi,
    highlightTargetLabel,
  };

  // Pointer handlers for 1-finger vertical pan & 2-finger pinch zoom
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
        midY: pts[0].y,
        pinchDist: null,
      };
    } else if (pts.length >= 2) {
      gestureStartRef.current = {
        center: targetCenterMidiRef.current,
        span: targetSpanSemiRef.current,
        midY: (pts[0].y + pts[1].y) / 2,
        pinchDist: Math.max(10, Math.abs(pts[0].y - pts[1].y)),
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
      const dy = pts[0].y - start.midY;
      if (Math.abs(dy) > 3) {
        setAutoFollow(false);
        const deltaMidi = (dy / height) * start.span;
        const clamped = clampViewport(start.center + deltaMidi, start.span);
        targetCenterMidiRef.current = clamped.center;
        viewCenterMidiRef.current = clamped.center;
      }
    } else if (pts.length >= 2 && start.pinchDist !== null) {
      const curDist = Math.max(10, Math.abs(pts[0].y - pts[1].y));
      const curMidY = (pts[0].y + pts[1].y) / 2;
      const zoomRatio = start.pinchDist / curDist;
      const nextSpan = clamp(start.span * zoomRatio, MIN_SPAN, MAX_SPAN);
      const dy = curMidY - start.midY;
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
        midY: pts[0].y,
        pinchDist: null,
      };
    } else if (pts.length === 0) {
      gestureStartRef.current = null;
    }
  };

  // Desktop mouse wheel pan/zoom support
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
      width = container.clientWidth;
      height = container.clientHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let rafId = 0;
    let lastHudUpdate = 0;

    const draw = (now: number) => {
      const p = propsRef.current;
      const history = pitchHistoryRef.current;
      const isLessonMode = Boolean(
        p.targetBlocks && p.targetBlocks.length > 0 && p.lessonTimeMs !== null
      );
      const isSongMode = Boolean(
        p.referenceCurve && p.referenceCurve.length > 0 && p.referenceTimeMsRef
      );
      const refTimeMs = isSongMode && p.referenceTimeMsRef ? p.referenceTimeMsRef.current : 0;

      // Dynamic left piano-roll gutter width by label mode
      const labelGutter = p.labelMode === 'both' ? 62 : p.labelMode === 'abc' ? 40 : 30;
      const scrollbarReserve = 6;
      const plotW = Math.max(80, width - labelGutter - scrollbarReserve);
      const playheadRatio = isSongMode
        ? PLAYHEAD_SONG
        : isLessonMode
        ? PLAYHEAD_LESSON
        : PLAYHEAD_RIYAZ;
      const playheadX = labelGutter + plotW * playheadRatio;
      const pixelsPerMs = plotW / TIME_WINDOW_MS;

      const latest: PitchSample | undefined = history[history.length - 1];

      // Auto-follow viewport vertically when enabled
      if (p.autoFollow) {
        const curSpan = targetSpanSemiRef.current;
        const margin = curSpan * 0.2;
        let focusMidi: number | null = null;

        if (isLessonMode && p.targetBlocks && p.lessonTimeMs !== null) {
          const activeBlock = p.targetBlocks.find(
            (b) => p.lessonTimeMs! >= b.startMs - 700 && p.lessonTimeMs! <= b.endMs + 400
          );
          if (activeBlock) {
            focusMidi = p.rootSaMidi + activeBlock.octave * 12 + activeBlock.semitone;
          }
        } else if (isSongMode && p.referenceCurve) {
          const activeRef = getReferencePitchAtTime(p.referenceCurve, refTimeMs);
          if (activeRef && activeRef.frequency !== null) {
            focusMidi = freqToContinuousMidi(activeRef.frequency);
          }
        } else if (latest && latest.frequency !== null && now - latest.time < 600) {
          focusMidi = freqToContinuousMidi(latest.frequency);
        }

        if (focusMidi !== null) {
          let desiredCenter = targetCenterMidiRef.current;
          if (focusMidi > desiredCenter + curSpan / 2 - margin) {
            desiredCenter = focusMidi - (curSpan / 2 - margin);
          } else if (focusMidi < desiredCenter - curSpan / 2 + margin) {
            desiredCenter = focusMidi + (curSpan / 2 - margin);
          }
          targetCenterMidiRef.current = clampViewport(desiredCenter, curSpan).center;
        }
      }

      // Smooth ease toward target viewport
      viewSpanSemiRef.current += (targetSpanSemiRef.current - viewSpanSemiRef.current) * 0.16;
      viewCenterMidiRef.current += (targetCenterMidiRef.current - viewCenterMidiRef.current) * 0.12;

      const clampedVp = clampViewport(viewCenterMidiRef.current, viewSpanSemiRef.current);
      const spanSemi = clampedVp.span;
      const centerMidi = clampedVp.center;
      const minMidi = centerMidi - spanSemi / 2;
      const maxMidi = centerMidi + spanSemi / 2;
      const pxPerSemitone = height / spanSemi;

      const midiToY = (midi: number) => {
        const ratio = (midi - minMidi) / (maxMidi - minMidi);
        return height - ratio * height;
      };

      const freqToY = (freq: number) => midiToY(freqToContinuousMidi(freq));

      // ─── 1. Clear full canvas ───
      ctx.fillStyle = '#05080F';
      ctx.fillRect(0, 0, width, height);

      // ─── 2. Piano-Roll Plot Region (STRICTLY clipped right of gutter) ───
      ctx.save();
      ctx.beginPath();
      ctx.rect(labelGutter, 0, width - labelGutter, height);
      ctx.clip();

      const firstMidi = Math.max(MIN_GRAPH_MIDI, Math.floor(minMidi) - 1);
      const lastMidi = Math.min(MAX_GRAPH_MIDI, Math.ceil(maxMidi) + 1);

      for (let midi = firstMidi; midi <= lastMidi; midi++) {
        const yCenter = midiToY(midi);
        const yTop = yCenter - pxPerSemitone * 0.5;
        const black = isBlackPitchClass(midi);
        const pc = ((midi % 12) + 12) % 12;
        const relSemi = midi - p.rootSaMidi;
        const swaraSemi = ((relSemi % 12) + 12) % 12;
        const isSa = swaraSemi === 0;
        const isPa = swaraSemi === 7;
        const isC = pc === 0;

        // Alternating piano-roll lane band
        ctx.fillStyle = isSa
          ? 'rgba(56, 189, 248, 0.13)'
          : black
          ? '#05080F'
          : '#0D1524';
        ctx.fillRect(labelGutter, yTop, width - labelGutter, pxPerSemitone + 0.5);

        // Lane separator line
        ctx.beginPath();
        ctx.moveTo(labelGutter, yCenter);
        ctx.lineTo(width, yCenter);
        if (isSa) {
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.58)';
          ctx.lineWidth = 1.3;
        } else if (isPa) {
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.24)';
          ctx.lineWidth = 1;
        } else if (isC) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
          ctx.lineWidth = 1;
        } else {
          ctx.strokeStyle = 'rgba(28, 43, 69, 0.55)';
          ctx.lineWidth = 0.7;
        }
        ctx.stroke();

        // Thin octave divider on bottom edge of C lane
        if (isC) {
          ctx.beginPath();
          ctx.moveTo(labelGutter, yTop + pxPerSemitone);
          ctx.lineTo(width, yTop + pxPerSemitone);
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.14)';
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }
      }

      // Highlighted target note guide line (Ear Trainer / Lessons)
      if (p.highlightTargetSemi !== null) {
        const targetMidi = p.rootSaMidi + p.highlightTargetSemi;
        const ty = midiToY(targetMidi);
        ctx.save();
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.65)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(labelGutter, ty);
        ctx.lineTo(width, ty);
        ctx.stroke();
        ctx.setLineDash([]);
        if (p.highlightTargetLabel) {
          ctx.fillStyle = 'rgba(52, 211, 153, 0.95)';
          ctx.font = '600 10.5px "Inter", sans-serif';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`Target: ${p.highlightTargetLabel}`, width - 12, ty - 5);
        }
        ctx.restore();
      }

      // Guided Lesson scrolling target blocks
      if (isLessonMode && p.targetBlocks && p.lessonTimeMs !== null) {
        const blockH = clamp(pxPerSemitone * 0.78, 16, 30);
        for (const block of p.targetBlocks) {
          const xStart = playheadX + (block.startMs - p.lessonTimeMs) * pixelsPerMs;
          const xEnd = playheadX + (block.endMs - p.lessonTimeMs) * pixelsPerMs;
          if (xEnd < labelGutter - 10 || xStart > width + 10) continue;

          const freq = getSwaraFrequency(block.semitone, block.octave, p.saFreq, p.tuningSystem);
          const cy = freqToY(freq);
          const bw = Math.max(8, xEnd - xStart - 2);
          const by = cy - blockH / 2;

          const isActive = p.lessonTimeMs >= block.startMs && p.lessonTimeMs <= block.endMs;
          const isPast = p.lessonTimeMs > block.endMs;

          ctx.beginPath();
          ctx.roundRect(xStart + 1, by, bw, blockH, blockH / 2);
          if (isActive) {
            ctx.fillStyle = 'rgba(56, 189, 248, 0.36)';
            ctx.strokeStyle = '#7DD3FC';
            ctx.lineWidth = 1.8;
          } else if (isPast) {
            ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
            ctx.lineWidth = 1;
          } else {
            ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.65)';
            ctx.lineWidth = 1.25;
          }
          ctx.fill();
          ctx.stroke();

          if (bw >= 30) {
            const western = semitoneOffsetToWesternNote(
              p.rootSaMidi,
              block.octave * 12 + block.semitone
            );
            const label =
              p.labelMode === 'abc'
                ? western
                : p.labelMode === 'both' && bw >= 50
                ? `${block.short} ${western}`
                : block.short;
            ctx.fillStyle = isActive ? '#E0F2FE' : isPast ? 'rgba(203,213,225,0.5)' : '#e0f2fe';
            ctx.font = '600 10px "Inter", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, xStart + 1 + bw / 2, cy + 0.5);
          }
        }
      }

      // ─── 3. Padhanisa Target Note Capsules (Song Mode) ───
      if (isSongMode && p.capsules.length > 0) {
        const capsuleH = clamp(pxPerSemitone * 0.78, 12, 16);
        const radius = capsuleH / 2;
        const leftTime = refTimeMs - (playheadX - labelGutter) / pixelsPerMs - 250;
        const rightTime = refTimeMs + (width - playheadX) / pixelsPerMs + 250;
        const liveMidi =
          latest && latest.frequency !== null && now - latest.time < 200
            ? freqToContinuousMidi(latest.frequency)
            : null;

        // First pass: thin diagonal glide connectors for transitions
        ctx.save();
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.42)';
        for (let i = 1; i < p.capsules.length; i++) {
          const prev = p.capsules[i - 1];
          const curr = p.capsules[i];
          if (curr.startMs < leftTime) continue;
          if (prev.endMs > rightTime) break;
          if (curr.startMs - prev.endMs > 260) continue;

          const x1 = playheadX + (prev.endMs - refTimeMs) * pixelsPerMs;
          const x2 = playheadX + (curr.startMs - refTimeMs) * pixelsPerMs;
          const y1 = midiToY(prev.midi);
          const y2 = midiToY(curr.midi);
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
        ctx.restore();

        // Second pass: rounded horizontal capsule pill bars
        for (let i = 0; i < p.capsules.length; i++) {
          const cap = p.capsules[i];
          if (cap.endMs < leftTime) continue;
          if (cap.startMs > rightTime) break;

          const xStart = playheadX + (cap.startMs - refTimeMs) * pixelsPerMs;
          const xEnd = playheadX + (cap.endMs - refTimeMs) * pixelsPerMs;
          const bw = Math.max(capsuleH * 0.9, xEnd - xStart);
          const cy = midiToY(cap.midi);
          const by = cy - capsuleH / 2;

          const isActive = refTimeMs >= cap.startMs && refTimeMs <= cap.endMs;
          const isPast = refTimeMs > cap.endMs;
          const isInSur =
            !p.blindMode &&
            isActive &&
            liveMidi !== null &&
            Math.abs((liveMidi - cap.midi) * 100) <= IN_SUR_CENTS;

          ctx.save();
          ctx.beginPath();
          ctx.roundRect(xStart, by, bw, capsuleH, radius);

          if (isInSur) {
            ctx.fillStyle = 'rgba(52, 211, 153, 0.42)';
            ctx.strokeStyle = '#34D399';
            ctx.lineWidth = 1.8;
            ctx.shadowColor = 'rgba(52, 211, 153, 0.72)';
            ctx.shadowBlur = 14;
          } else if (isActive) {
            ctx.fillStyle = 'rgba(56, 189, 248, 0.34)';
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.95)';
            ctx.lineWidth = 1.5;
            ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
            ctx.shadowBlur = 10;
          } else if (isPast) {
            ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.32)';
            ctx.lineWidth = 1;
          } else {
            ctx.fillStyle = 'rgba(56, 189, 248, 0.24)';
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.78)';
            ctx.lineWidth = 1.25;
          }
          ctx.fill();
          ctx.stroke();
          ctx.restore();

          // Small centered label inside wider capsules (>= 44px)
          if (bw >= 44) {
            const label =
              p.labelMode === 'abc'
                ? cap.westernNote
                : p.labelMode === 'swara'
                ? cap.swaraShort
                : `${cap.swaraShort} ${cap.westernNote}`;
            ctx.save();
            ctx.font = '600 9.5px "Inter", system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = isInSur
              ? '#ecfdf5'
              : isPast
              ? 'rgba(224, 242, 254, 0.6)'
              : '#f0f9ff';
            ctx.fillText(label, xStart + bw / 2, cy + 0.5);
            ctx.restore();
          }
        }
      }

      // ─── 4. Vertical "Now" Playhead Line ───
      ctx.beginPath();
      ctx.moveTo(playheadX, 0);
      ctx.lineTo(playheadX, height);
      ctx.strokeStyle =
        isLessonMode || isSongMode
          ? 'rgba(125, 211, 252, 0.72)'
          : 'rgba(125, 211, 252, 0.36)';
      ctx.lineWidth = isLessonMode || isSongMode ? 1.5 : 1.1;
      ctx.setLineDash(isLessonMode || isSongMode ? [] : [4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      // ─── 5. Live Glowing Pitch Trace (Velocity-based spike breaking) ───
      if (!p.blindMode) {
        const timeRef = now;
        for (let i = 1; i < history.length; i++) {
          const prev = history[i - 1];
          const curr = history[i];
          if (
            prev.semitonesFromSa === null ||
            curr.semitonesFromSa === null ||
            prev.frequency === null ||
            curr.frequency === null
          ) {
            continue;
          }

          const dtMs = curr.time - prev.time;
          if (dtMs <= 0 || dtMs > MAX_TIME_GAP_MS) continue;

          const deltaSt = Math.abs(curr.semitonesFromSa - prev.semitonesFromSa);
          const velocityStPerSec = deltaSt / (dtMs / 1000);
          if (velocityStPerSec > MAX_PITCH_VELOCITY_ST_PER_SEC) continue;

          const x1 = playheadX - (timeRef - prev.time) * pixelsPerMs;
          const x2 = playheadX - (timeRef - curr.time) * pixelsPerMs;
          if (x2 < labelGutter - 12 || x1 > width + 12) continue;

          const y1 = freqToY(prev.frequency);
          const y2 = freqToY(curr.frequency);

          let evalAbsCents = curr.centsOffset !== null ? Math.abs(curr.centsOffset) : 100;
          if (isLessonMode && p.targetBlocks && p.lessonTimeMs !== null) {
            const sampleLessonTime = p.lessonTimeMs - (timeRef - curr.time);
            const block = p.targetBlocks.find(
              (b) => sampleLessonTime >= b.startMs && sampleLessonTime <= b.endMs
            );
            if (block) {
              const targetFreq = getSwaraFrequency(
                block.semitone,
                block.octave,
                p.saFreq,
                p.tuningSystem
              );
              evalAbsCents = Math.abs(1200 * Math.log2(curr.frequency / targetFreq));
            }
          } else if (isSongMode && p.referenceCurve) {
            const sampleSongTime = refTimeMs - (timeRef - curr.time);
            const refPt = getReferencePitchAtTime(p.referenceCurve, sampleSongTime);
            if (refPt && refPt.frequency !== null) {
              evalAbsCents = Math.abs(1200 * Math.log2(curr.frequency / refPt.frequency));
            }
          }

          const zone = getPitchZone(evalAbsCents);
          const ageRatio = clamp((x2 - labelGutter) / (plotW * 0.22), 0, 1);

          ctx.save();
          ctx.globalAlpha = 0.28 + 0.72 * ageRatio;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.strokeStyle = zone.color;
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
          ctx.shadowColor = zone.glow;
          ctx.shadowBlur = 9;
          ctx.stroke();
          ctx.restore();
        }

        // Live glowing head dot + horizontal dashed laser line left to Y-axis gutter
        if (latest && latest.frequency !== null && now - latest.time < 180) {
          const yHead = freqToY(latest.frequency);
          const zone = getPitchZone(Math.abs(latest.centsOffset ?? 100));

          // Dashed horizontal laser straight left to Y-axis
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(labelGutter, yHead);
          ctx.lineTo(playheadX, yHead);
          ctx.strokeStyle = zone.color;
          ctx.globalAlpha = 0.45;
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();

          // Glowing head dot
          ctx.save();
          ctx.shadowColor = zone.glow;
          ctx.shadowBlur = 16;
          ctx.fillStyle = zone.color;
          ctx.beginPath();
          ctx.arc(playheadX, yHead, 6, 0, Math.PI * 2);
          ctx.fill();

          ctx.shadowBlur = 0;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(playheadX, yHead, 2.3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Thin 3px vertical viewport scrollbar on far right edge showing position in C2-C6
      const trackX = width - 4;
      const trackPad = 6;
      const trackH = Math.max(20, height - trackPad * 2);
      const thumbRatio = spanSemi / FULL_SPAN;
      const thumbH = Math.max(18, trackH * thumbRatio);
      const maxTopMidi = MAX_GRAPH_MIDI - spanSemi;
      const scrollFrac =
        maxTopMidi > MIN_GRAPH_MIDI
          ? (MAX_GRAPH_MIDI - maxMidi) / (MAX_GRAPH_MIDI - MIN_GRAPH_MIDI - spanSemi)
          : 0;
      const thumbY = trackPad + clamp(scrollFrac, 0, 1) * (trackH - thumbH);

      ctx.fillStyle = 'rgba(125, 211, 252, 0.14)';
      ctx.beginPath();
      ctx.roundRect(trackX, trackPad, 3, trackH, 1.5);
      ctx.fill();

      ctx.fillStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.beginPath();
      ctx.roundRect(trackX, thumbY, 3, thumbH, 1.5);
      ctx.fill();

      ctx.restore(); // End right-side plot clip

      // ─── 6. Clipped Left Piano-Roll Gutter (Nothing may overlap it) ───
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, labelGutter, height);
      ctx.clip();

      ctx.fillStyle = '#05080F';
      ctx.fillRect(0, 0, labelGutter, height);

      // Tiny white/black key edge ticks on every semitone
      for (let midi = firstMidi; midi <= lastMidi; midi++) {
        const y = midiToY(midi);
        const tickTop = y - pxPerSemitone * 0.5;
        const black = isBlackPitchClass(midi);
        ctx.fillStyle = black ? '#0D1524' : 'rgba(125, 211, 252, 0.18)';
        ctx.fillRect(labelGutter - 5, tickTop + 0.5, 5, Math.max(1, pxPerSemitone - 1));
      }

      // Gutter right divider
      ctx.beginPath();
      ctx.moveTo(labelGutter - 0.5, 0);
      ctx.lineTo(labelGutter - 0.5, height);
      ctx.strokeStyle = '#1C2B45';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Active Y-axis pointer highlight tick when voicing
      if (
        !p.blindMode &&
        latest &&
        latest.frequency !== null &&
        now - latest.time < 200
      ) {
        const yActive = freqToY(latest.frequency);
        const zone = getPitchZone(Math.abs(latest.centsOffset ?? 100));
        ctx.fillStyle = zone.color;
        ctx.fillRect(labelGutter - 4, yActive - 1.5, 4, 3);
      }

      // Zero-overlap label culling by pxPerSemitone
      const labelTier =
        pxPerSemitone >= 16 ? 'all12' : pxPerSemitone >= 9 ? 'shuddha' : 'anchors';
      const drawnLabelYs: number[] = [];
      const canDrawAtY = (y: number, force = false) => {
        if (y < 9 || y > height - 9) return false;
        if (force) return true;
        return drawnLabelYs.every((prevY) => Math.abs(y - prevY) >= 11);
      };

      ctx.textBaseline = 'middle';

      // Draw Root/5th and C anchors first so culling prioritizes them
      for (let pass = 0; pass < 2; pass++) {
        for (let midi = firstMidi; midi <= lastMidi; midi++) {
          const y = midiToY(midi);
          const sw = getSwaraForMidi(midi, p.rootSaMidi);
          const pc = ((midi % 12) + 12) % 12;
          const isC = pc === 0;
          const isPriority = sw.isAnchor || (labelTier === 'anchors' && isC);

          if (pass === 0 && !isPriority) continue;
          if (pass === 1 && isPriority) continue;

          let allowed = false;
          if (labelTier === 'all12') {
            allowed = p.scaleMode === 'shuddha' ? sw.isShuddha || isC : true;
          } else if (labelTier === 'shuddha') {
            allowed = sw.isShuddha || !isBlackPitchClass(midi);
          } else {
            allowed = sw.semitone === 0 || isC;
          }
          if (!allowed) continue;
          if (!canDrawAtY(y, pass === 0 && sw.semitone === 0)) continue;
          drawnLabelYs.push(y);

          const primaryFill =
            sw.semitone === 0
              ? '#7DD3FC'
              : sw.semitone === 7
              ? 'rgba(125, 211, 252, 0.82)'
              : sw.isShuddha
              ? 'rgba(226, 232, 240, 0.9)'
              : 'rgba(148, 163, 184, 0.6)';
          const secondaryFill =
            sw.semitone === 0
              ? 'rgba(125, 211, 252, 0.9)'
              : sw.semitone === 7
              ? 'rgba(125, 211, 252, 0.72)'
              : 'rgba(148, 163, 184, 0.75)';

          if (p.labelMode === 'both') {
            const swaraX = 11;
            ctx.fillStyle = primaryFill;
            ctx.textAlign = 'center';
            ctx.font = sw.isAnchor
              ? '700 10.5px "Plus Jakarta Sans", "Inter", sans-serif'
              : '600 10px "Inter", sans-serif';
            ctx.fillText(sw.short, swaraX, y);

            if (sw.octave >= 1) {
              ctx.beginPath();
              ctx.arc(swaraX, y - 7, 1.2, 0, Math.PI * 2);
              ctx.fill();
            } else if (sw.octave <= -1) {
              ctx.beginPath();
              ctx.arc(swaraX, y + 7, 1.2, 0, Math.PI * 2);
              ctx.fill();
            }

            ctx.fillStyle = secondaryFill;
            ctx.textAlign = 'right';
            ctx.font = sw.isAnchor
              ? '600 9.5px "JetBrains Mono", ui-monospace, monospace'
              : '500 9px "JetBrains Mono", ui-monospace, monospace';
            ctx.fillText(sw.westernNote, labelGutter - 8, y + 0.25);
          } else if (p.labelMode === 'abc') {
            ctx.fillStyle = primaryFill;
            ctx.textAlign = 'center';
            ctx.font = sw.isAnchor || isC
              ? '700 10px "JetBrains Mono", ui-monospace, monospace'
              : '500 9.5px "JetBrains Mono", ui-monospace, monospace';
            ctx.fillText(sw.westernNote, (labelGutter - 5) * 0.5, y);
          } else {
            const lx = (labelGutter - 5) * 0.5;
            ctx.fillStyle = primaryFill;
            ctx.textAlign = 'center';
            ctx.font = sw.isAnchor
              ? '700 10.5px "Plus Jakarta Sans", "Inter", sans-serif'
              : '500 10px "Inter", sans-serif';
            ctx.fillText(sw.short, lx, y);
            if (sw.octave >= 1) {
              ctx.beginPath();
              ctx.arc(lx, y - 7.5, 1.2, 0, Math.PI * 2);
              ctx.fill();
            } else if (sw.octave <= -1) {
              ctx.beginPath();
              ctx.arc(lx, y + 7.5, 1.2, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }

      ctx.restore(); // End left gutter clip

      // ─── 7. Throttled live HUD DOM update (~20 Hz, zero React re-renders) ───
      if (showHud && now - lastHudUpdate > 50) {
        lastHudUpdate = now;
        const isActiveSample =
          latest &&
          latest.frequency !== null &&
          latest.nearestSwara !== null &&
          now - latest.time < 220;

        if (p.blindMode) {
          if (hudSwaraRef.current) {
            hudSwaraRef.current.textContent = '•';
            hudSwaraRef.current.style.fontSize = '1.5rem';
            hudSwaraRef.current.style.fontFamily = '';
            hudSwaraRef.current.style.color = '#94a3b8';
          }
          if (hudOctaveDotTopRef.current) hudOctaveDotTopRef.current.style.opacity = '0';
          if (hudOctaveDotBottomRef.current) hudOctaveDotBottomRef.current.style.opacity = '0';
          if (hudNameRef.current) hudNameRef.current.textContent = 'Blind Mode active';
          if (hudFreqRef.current) hudFreqRef.current.textContent = 'Hidden';
          if (hudCentsRef.current) {
            hudCentsRef.current.textContent = '—';
            hudCentsRef.current.style.color = '#64748b';
          }
          if (hudZoneRef.current) {
            hudZoneRef.current.textContent = 'Sing by ear';
            hudZoneRef.current.style.color = '#7DD3FC';
          }
          if (hudNeedleRef.current) {
            hudNeedleRef.current.style.left = '50%';
            hudNeedleRef.current.style.backgroundColor = '#475569';
            hudNeedleRef.current.style.opacity = '0.35';
          }
        } else if (isActiveSample && latest.nearestSwara && latest.frequency !== null) {
          const sw = latest.nearestSwara;
          const westernNote = semitoneOffsetToWesternNote(p.rootSaMidi, sw.absoluteSemitone);
          const octaveText = formatOctaveLabel(sw.octave, p.showClassicalTerms);
          const noteTitle = localizeClassicalText(sw.name, p.showClassicalTerms);
          const cents = Math.round(sw.centsOffset);
          const zone = getPitchZone(Math.abs(cents));

          if (hudSwaraRef.current) {
            if (p.labelMode === 'abc') {
              hudSwaraRef.current.textContent = westernNote;
              hudSwaraRef.current.style.fontSize = '1.05rem';
              hudSwaraRef.current.style.fontFamily = '"JetBrains Mono", ui-monospace, monospace';
            } else {
              hudSwaraRef.current.textContent = sw.short;
              hudSwaraRef.current.style.fontSize = '1.5rem';
              hudSwaraRef.current.style.fontFamily = '';
            }
            hudSwaraRef.current.style.color = zone.color;
          }
          if (hudOctaveDotTopRef.current) {
            hudOctaveDotTopRef.current.style.opacity =
              p.labelMode !== 'abc' && sw.octave >= 1 ? '1' : '0';
            hudOctaveDotTopRef.current.style.backgroundColor = zone.color;
          }
          if (hudOctaveDotBottomRef.current) {
            hudOctaveDotBottomRef.current.style.opacity =
              p.labelMode !== 'abc' && sw.octave <= -1 ? '1' : '0';
            hudOctaveDotBottomRef.current.style.backgroundColor = zone.color;
          }
          if (hudNameRef.current) {
            if (p.labelMode === 'both') {
              hudNameRef.current.textContent = `${westernNote} · ${noteTitle} · ${octaveText}`;
            } else if (p.labelMode === 'abc') {
              hudNameRef.current.textContent = `${westernNote} · ${octaveText}`;
            } else {
              hudNameRef.current.textContent = `${noteTitle} · ${octaveText}`;
            }
          }
          if (hudFreqRef.current) {
            hudFreqRef.current.textContent = `${latest.frequency.toFixed(1)} Hz`;
          }
          if (hudCentsRef.current) {
            hudCentsRef.current.textContent = `${cents >= 0 ? '+' : ''}${cents}¢`;
            hudCentsRef.current.style.color = zone.color;
          }
          if (hudZoneRef.current) {
            hudZoneRef.current.textContent = zone.label;
            hudZoneRef.current.style.color = zone.color;
          }
          if (hudNeedleRef.current) {
            const clamped = clamp(sw.centsOffset, -50, 50);
            const pct = 50 + (clamped / 50) * 46;
            hudNeedleRef.current.style.left = `${pct}%`;
            hudNeedleRef.current.style.backgroundColor = zone.color;
            hudNeedleRef.current.style.opacity = '1';
          }
        } else {
          if (hudSwaraRef.current) {
            hudSwaraRef.current.textContent = '—';
            hudSwaraRef.current.style.fontSize = '1.5rem';
            hudSwaraRef.current.style.fontFamily = '';
            hudSwaraRef.current.style.color = '#64748b';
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
            hudCentsRef.current.style.color = '#64748b';
          }
          if (hudZoneRef.current) {
            hudZoneRef.current.textContent = 'Ready';
            hudZoneRef.current.style.color = '#64748b';
          }
          if (hudNeedleRef.current) {
            hudNeedleRef.current.style.left = '50%';
            hudNeedleRef.current.style.backgroundColor = '#475569';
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

  const gutterCssPx = labelMode === 'both' ? 62 : labelMode === 'abc' ? 40 : 30;

  return (
    <div className="studio-card relative overflow-hidden rounded-2xl">
      {/* Live Pitch Readout HUD */}
      {showHud && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1C2B45] bg-[#0D1524] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#05080F] ring-1 ring-[#1C2B45]">
              <span
                ref={hudOctaveDotTopRef}
                className="absolute top-1.5 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full opacity-0 transition-opacity"
              />
              <span
                ref={hudSwaraRef}
                className="font-display text-2xl font-bold leading-none text-slate-500"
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
                  className="truncate text-sm font-semibold text-slate-200"
                >
                  {micStatus === 'active' ? 'Listening for voice…' : 'Mic paused'}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-2 font-mono text-xs text-slate-400">
                <span ref={hudFreqRef}>— Hz</span>
                <span className="text-slate-600">•</span>
                <span ref={hudZoneRef} className="font-sans font-medium text-slate-500">
                  Ready
                </span>
              </div>
            </div>
          </div>

          {/* Cents Deviation Meter (Flat ← 0 → Sharp) */}
          <div className="flex w-full items-center gap-2 sm:w-48">
            <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
              Flat
            </span>
            <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-[#05080F] ring-1 ring-[#1C2B45]">
              <div className="absolute inset-y-0 left-[36.2%] right-[36.2%] bg-[#34D399]/20" />
              <div className="absolute inset-y-0 left-1/2 w-[1.5px] -translate-x-1/2 bg-white/40" />
              <div
                ref={hudNeedleRef}
                className="absolute top-1/2 h-3.5 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-slate-500 opacity-45 shadow transition-[left] duration-75"
                style={{ left: '50%' }}
              />
            </div>
            <span
              ref={hudCentsRef}
              className="w-10 text-right font-mono text-xs font-semibold text-slate-500"
            >
              0¢
            </span>
          </div>
        </div>
      )}

      {/* Slim Toolbar ABOVE Canvas (outside drawing area) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1C2B45] bg-[#05080F] px-3 py-1.5">
        {/* Label Mode: ABC | Both | Swara */}
        <div
          className="inline-flex shrink-0 rounded-lg bg-[#0D1524] p-0.5 ring-1 ring-[#1C2B45]"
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
                  ? 'bg-[#38BDF8] text-[#05080F]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Range Presets + Auto-Follow */}
        {showZoomControls && (
          <div className="flex flex-wrap items-center gap-1.5">
            <div
              className="inline-flex rounded-lg bg-[#0D1524] p-0.5 ring-1 ring-[#1C2B45]"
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
                      ? 'bg-[#38BDF8] text-[#05080F]'
                      : 'text-slate-400 hover:text-slate-200'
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
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-semibold transition ring-1 ${
                autoFollow
                  ? 'bg-[#34D399]/15 text-[#34D399] ring-[#34D399]/40'
                  : 'bg-[#0D1524] text-slate-400 ring-[#1C2B45] hover:text-slate-200'
              }`}
              title="Automatically follow vocal or melody pitch vertically"
            >
              <Compass className="h-3 w-3" />
              Auto
            </button>
          </div>
        )}
      </div>

      {/* Canvas Viewport */}
      <div ref={containerRef} className={`relative w-full ${heightClassName}`}>
        <canvas
          ref={canvasRef}
          className="block h-full w-full cursor-grab touch-none active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
        />

        {/* Blind Mode veil overlay (strictly right of gutter) */}
        {blindMode && micStatus === 'active' && (
          <div
            className="pointer-events-none absolute inset-y-0 right-0 flex items-center justify-center px-3"
            style={{ left: `${gutterCssPx}px` }}
          >
            <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-[#38BDF8]/30 bg-[#05080F]/88 px-4 py-3 text-center backdrop-blur-md">
              <EyeOff className="h-4.5 w-4.5 text-[#7DD3FC]" />
              <p className="text-xs font-semibold text-[#BAE6FD]">Blind Mode — Sing by Ear</p>
              <p className="text-[11px] text-slate-400">
                Your pitch is still recording. Unhide to check your trace!
              </p>
            </div>
          </div>
        )}

        {/* Small translucent pill centered strictly inside right-side plot area */}
        {micStatus === 'idle' && !blindMode && (
          <div
            className="pointer-events-none absolute inset-y-0 right-0 flex items-center justify-center px-3"
            style={{ left: `${gutterCssPx}px` }}
          >
            <div className="rounded-full border border-[#1C2B45] bg-[#0D1524]/85 px-3.5 py-1.5 text-[11px] font-medium text-[#BAE6FD] shadow-lg backdrop-blur-sm">
              Tap Start Mic to begin
            </div>
          </div>
        )}
      </div>

      {/* Compact Horizontal Legend Bar BELOW Canvas */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1C2B45] bg-[#05080F] px-3.5 py-1.5 text-[10.5px] font-medium text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          {hasSongCurve && (
            <span className="inline-flex items-center gap-1.5 text-[#7DD3FC]">
              <span className="h-2 w-3.5 rounded-full bg-[#38BDF8]/45 ring-1 ring-[#7DD3FC]/80" />
              Target
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#34D399]" /> ±15¢
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#FBBF24]" /> ±35¢
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#F87171]" /> &gt;35¢
          </span>
        </div>
        <span className="font-mono text-[10px] text-slate-500">
          {midiToNoteName(MIN_GRAPH_MIDI)}–{midiToNoteName(MAX_GRAPH_MIDI)} · Drag/Pinch
        </span>
      </div>
    </div>
  );
};
