import React, { useEffect, useRef } from 'react';
import { ZoomIn, ZoomOut, EyeOff } from 'lucide-react';
import type { PitchSample, ReferencePitchPoint, ScaleMode, TuningSystem } from '../types';
import {
  getGridSwaraLines,
  getPitchZone,
  getSemitonesFromSa,
  getSwaraFrequency,
  loadNoteLabelMode,
  saveNoteLabelMode,
  semitoneOffsetToWesternNote,
  type NoteLabelMode,
} from '../music/swaras';
import { getReferencePitchAtTime } from '../audio/pitchExtractor';
import { useApp } from '../context/AppContext';
import { SwaraGlyph } from './SwaraGlyph';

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
  /** Show top zoom buttons */
  showZoomControls?: boolean;
  /** Show live HUD strip above graph */
  showHud?: boolean;
  /** Optional default vertical zoom in semitones (defaults to 14) */
  defaultZoomSemitones?: number;
  /** Optional target swara position (semitones from Sa) to draw a subtle amber guide line (Ear Trainer) */
  highlightTargetSemi?: number | null;
  highlightTargetLabel?: string | null;
}

const TIME_WINDOW_MS = 6500; // Visible horizontal window scrolling right -> left
const PLAYHEAD_RATIO = 0.72; // In free riyaz, live cursor sits at 72% across width; in lessons/songs at 34%
const MAX_TIME_GAP_MS = 120;
const MAX_SEMITONE_JUMP = 3.5;

const LABEL_MODE_OPTIONS: Array<{ id: NoteLabelMode; label: string }> = [
  { id: 'both', label: 'Both' },
  { id: 'abc', label: 'ABC' },
  { id: 'swara', label: 'Swara' },
];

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
  defaultZoomSemitones = 14,
  highlightTargetSemi = null,
  highlightTargetLabel = null,
}) => {
  const { settings, saFreq, pitchHistoryRef, micStatus } = useApp();
  const [zoomSemitones, setZoomSemitones] = React.useState(defaultZoomSemitones);
  const [labelMode, setLabelMode] = React.useState<NoteLabelMode>(() => loadNoteLabelMode());

  const handleLabelModeChange = (mode: NoteLabelMode) => {
    setLabelMode(mode);
    saveNoteLabelMode(mode);
  };

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Refs for HUD direct updates without causing 60fps React re-renders
  const hudSwaraRef = useRef<HTMLSpanElement | null>(null);
  const hudOctaveDotTopRef = useRef<HTMLSpanElement | null>(null);
  const hudOctaveDotBottomRef = useRef<HTMLSpanElement | null>(null);
  const hudNameRef = useRef<HTMLSpanElement | null>(null);
  const hudFreqRef = useRef<HTMLSpanElement | null>(null);
  const hudCentsRef = useRef<HTMLSpanElement | null>(null);
  const hudZoneRef = useRef<HTMLSpanElement | null>(null);
  const hudNeedleRef = useRef<HTMLDivElement | null>(null);

  // Latest props captured in refs so rAF loop never restarts unnecessarily
  const propsRef = useRef({
    saFreq,
    rootSaMidi: settings.rootSaMidi,
    labelMode,
    tuningSystem: settings.tuningSystem as TuningSystem,
    scaleMode: (scaleModeOverride ?? settings.scaleMode) as ScaleMode,
    zoomSemitones,
    targetBlocks,
    lessonTimeMs,
    isLessonPlaying,
    referenceCurve,
    referenceTimeMsRef,
    blindMode,
    micStatus,
    highlightTargetSemi,
    highlightTargetLabel,
  });

  propsRef.current = {
    saFreq,
    rootSaMidi: settings.rootSaMidi,
    labelMode,
    tuningSystem: settings.tuningSystem,
    scaleMode: scaleModeOverride ?? settings.scaleMode,
    zoomSemitones,
    targetBlocks,
    lessonTimeMs,
    isLessonPlaying,
    referenceCurve,
    referenceTimeMsRef,
    blindMode,
    micStatus,
    highlightTargetSemi,
    highlightTargetLabel,
  };

  // Smooth auto-centered vertical viewport center (in semitones from Sa, 0 = user's Sa)
  const viewCenterRef = useRef(0);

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
      const spanSemi = Math.max(8, Math.min(30, p.zoomSemitones));
      const pxPerSemitone = height / spanSemi;
      const labelGutter =
        p.labelMode === 'both' ? 60 : p.labelMode === 'abc' ? 42 : 32;
      const plotW = Math.max(100, width - labelGutter);
      const isLessonMode = Boolean(p.targetBlocks && p.targetBlocks.length > 0 && p.lessonTimeMs !== null);
      const isSongMode = Boolean(p.referenceCurve && p.referenceCurve.length > 0 && p.referenceTimeMsRef);
      const refTimeMs = isSongMode && p.referenceTimeMsRef ? p.referenceTimeMsRef.current : 0;
      const playheadX = labelGutter + plotW * (isLessonMode || isSongMode ? 0.34 : PLAYHEAD_RATIO);
      const pixelsPerMs = plotW / TIME_WINDOW_MS;

      // Auto-center Y-axis softly around singer's active pitch, active target block, or reference song line
      let desiredCenter = viewCenterRef.current;
      const latest: PitchSample | undefined = history[history.length - 1];
      if (isLessonMode && p.targetBlocks && p.lessonTimeMs !== null) {
        const activeBlock = p.targetBlocks.find(
          (b) => p.lessonTimeMs! >= b.startMs - 800 && p.lessonTimeMs! <= b.endMs + 400
        );
        if (activeBlock) {
          desiredCenter = activeBlock.octave * 12 + activeBlock.semitone;
          desiredCenter = Math.max(-2, Math.min(14, desiredCenter));
        }
      } else if (isSongMode && p.referenceCurve) {
        const activeRef = getReferencePitchAtTime(p.referenceCurve, refTimeMs);
        if (activeRef && activeRef.frequency !== null) {
          const refSemi = getSemitonesFromSa(activeRef.frequency, p.saFreq);
          const margin = spanSemi * 0.25;
          if (refSemi > viewCenterRef.current + spanSemi / 2 - margin) {
            desiredCenter = refSemi - (spanSemi / 2 - margin);
          } else if (refSemi < viewCenterRef.current - spanSemi / 2 + margin) {
            desiredCenter = refSemi + (spanSemi / 2 - margin);
          }
        }
      } else if (latest && latest.semitonesFromSa !== null && now - latest.time < 600) {
        const sVal = latest.semitonesFromSa;
        const margin = spanSemi * 0.25;
        if (sVal > viewCenterRef.current + spanSemi / 2 - margin) {
          desiredCenter = sVal - (spanSemi / 2 - margin);
        } else if (sVal < viewCenterRef.current - spanSemi / 2 + margin) {
          desiredCenter = sVal + (spanSemi / 2 - margin);
        }
      }
      viewCenterRef.current += (desiredCenter - viewCenterRef.current) * 0.06;

      const minSemi = viewCenterRef.current - spanSemi / 2;
      const maxSemi = viewCenterRef.current + spanSemi / 2;

      const semiToY = (semi: number) => {
        const ratio = (semi - minSemi) / (maxSemi - minSemi);
        return height - ratio * height;
      };

      // Clear background with subtle vertical depth gradient
      const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
      bgGrad.addColorStop(0, '#0a0e14');
      bgGrad.addColorStop(0.5, '#0d121a');
      bgGrad.addColorStop(1, '#090d12');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      // Draw horizontal grid lines and adaptive non-overlapping swara / Western note labels
      const gridLines = getGridSwaraLines(minSemi, maxSemi, p.saFreq, p.tuningSystem, p.scaleMode);
      const labelDensity =
        pxPerSemitone >= 18 ? 'all12' : pxPerSemitone >= 11 ? 'shuddha' : 'anchors';

      ctx.textBaseline = 'middle';

      for (const line of gridLines) {
        const y = semiToY(line.positionSemitones);
        if (y < -12 || y > height + 12) continue;

        // Subtle horizontal band around Sa
        if (line.semitone === 0) {
          const bandH = Math.max(8, pxPerSemitone * 0.34);
          ctx.fillStyle = 'rgba(245, 158, 11, 0.055)';
          ctx.fillRect(labelGutter, y - bandH / 2, plotW, bandH);
        }

        ctx.beginPath();
        ctx.moveTo(labelGutter, y);
        ctx.lineTo(width, y);
        if (line.semitone === 0) {
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
          ctx.lineWidth = 1.4;
        } else if (line.semitone === 7) {
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.28)';
          ctx.lineWidth = 1.1;
        } else if (line.isShuddha) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
          ctx.lineWidth = 1;
        } else {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
          ctx.lineWidth = 0.8;
          ctx.setLineDash([4, 6]);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Draw label only if vertical spacing prevents overlap
        const shouldDrawLabel =
          labelDensity === 'all12'
            ? true
            : labelDensity === 'shuddha'
            ? line.isShuddha
            : line.isAnchor;

        if (!shouldDrawLabel) continue;
        if (y < 10 || y > height - 10) continue;

        const westernNote = semitoneOffsetToWesternNote(p.rootSaMidi, line.absoluteSemitone);
        const primaryFill = line.isAnchor
          ? '#fbbf24'
          : line.isShuddha
          ? 'rgba(226, 232, 240, 0.88)'
          : 'rgba(148, 163, 184, 0.56)';
        const secondaryFill = line.isAnchor
          ? 'rgba(251, 191, 36, 0.78)'
          : line.isShuddha
          ? 'rgba(148, 163, 184, 0.74)'
          : 'rgba(100, 116, 139, 0.58)';

        if (p.labelMode === 'both') {
          // Swara + crisp octave dot on left, sharp Western note right-aligned beside it
          const swaraX = 12;
          ctx.fillStyle = primaryFill;
          ctx.textAlign = 'center';
          ctx.font = line.isAnchor
            ? '700 11px "Plus Jakarta Sans", "Inter", sans-serif'
            : '600 10.5px "Inter", sans-serif';
          ctx.fillText(line.short, swaraX, y);

          if (line.octave >= 1) {
            ctx.beginPath();
            ctx.arc(swaraX, y - 7.5, 1.25, 0, Math.PI * 2);
            ctx.fill();
          } else if (line.octave <= -1) {
            ctx.beginPath();
            ctx.arc(swaraX, y + 7.5, 1.25, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.fillStyle = secondaryFill;
          ctx.textAlign = 'right';
          ctx.font = line.isAnchor
            ? '600 9.5px "JetBrains Mono", ui-monospace, monospace'
            : '500 9px "JetBrains Mono", ui-monospace, monospace';
          ctx.fillText(westernNote, labelGutter - 5, y + 0.25);
        } else if (p.labelMode === 'abc') {
          ctx.fillStyle = primaryFill;
          ctx.textAlign = 'center';
          ctx.font = line.isAnchor
            ? '700 10.5px "JetBrains Mono", ui-monospace, monospace'
            : '500 10px "JetBrains Mono", ui-monospace, monospace';
          ctx.fillText(westernNote, labelGutter * 0.5, y);
        } else {
          const labelX = labelGutter * 0.5;
          ctx.fillStyle = primaryFill;
          ctx.textAlign = 'center';
          ctx.font = line.isAnchor
            ? '700 11px "Plus Jakarta Sans", "Inter", sans-serif'
            : '500 11px "Inter", sans-serif';
          ctx.fillText(line.short, labelX, y);

          if (line.octave >= 1) {
            ctx.beginPath();
            ctx.arc(labelX, y - 8, 1.3, 0, Math.PI * 2);
            ctx.fill();
          } else if (line.octave <= -1) {
            ctx.beginPath();
            ctx.arc(labelX, y + 8, 1.3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Highlighted target note line for Ear Trainer (if active)
      if (p.highlightTargetSemi !== null) {
        const ty = semiToY(p.highlightTargetSemi);
        ctx.save();
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.55)';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(labelGutter, ty);
        ctx.lineTo(width, ty);
        ctx.stroke();
        ctx.setLineDash([]);
        if (p.highlightTargetLabel) {
          ctx.fillStyle = 'rgba(16, 185, 129, 0.9)';
          ctx.font = '600 11px "Inter", sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(`Target: ${p.highlightTargetLabel}`, width - 10, ty - 11);
        }
        ctx.restore();
      }

      // Draw scrolling target note blocks in Guided Lesson mode
      if (isLessonMode && p.targetBlocks && p.lessonTimeMs !== null) {
        const blockHeight = Math.max(20, Math.min(34, (height / spanSemi) * 0.78));
        ctx.save();
        ctx.beginPath();
        ctx.rect(labelGutter, 0, plotW, height);
        ctx.clip();

        for (const block of p.targetBlocks) {
          const xStart = playheadX + (block.startMs - p.lessonTimeMs) * pixelsPerMs;
          const xEnd = playheadX + (block.endMs - p.lessonTimeMs) * pixelsPerMs;
          if (xEnd < labelGutter - 10 || xStart > width + 10) continue;

          const freq = getSwaraFrequency(block.semitone, block.octave, p.saFreq, p.tuningSystem);
          const posSemi = getSemitonesFromSa(freq, p.saFreq);
          const cy = semiToY(posSemi);
          const bw = Math.max(8, xEnd - xStart - 2);
          const by = cy - blockHeight / 2;

          const isActive =
            p.lessonTimeMs >= block.startMs && p.lessonTimeMs <= block.endMs;
          const isPast = p.lessonTimeMs > block.endMs;

          // Rounded target bar
          ctx.beginPath();
          ctx.roundRect(xStart + 1, by, bw, blockHeight, 7);
          if (isActive) {
            ctx.fillStyle = 'rgba(245, 158, 11, 0.28)';
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
            ctx.lineWidth = 2;
          } else if (isPast) {
            ctx.fillStyle = 'rgba(148, 163, 184, 0.1)';
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
            ctx.lineWidth = 1;
          } else {
            ctx.fillStyle = 'rgba(245, 158, 11, 0.13)';
            ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
            ctx.lineWidth = 1.25;
          }
          ctx.fill();
          ctx.stroke();

          // Block label inside
          if (bw > 24) {
            ctx.fillStyle = isActive ? '#fef3c7' : isPast ? 'rgba(203,213,225,0.45)' : '#fde68a';
            ctx.font = '700 12px "Plus Jakarta Sans", "Inter", sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(block.short, xStart + 9, cy + 0.5);
            if (block.octave >= 1) {
              ctx.beginPath();
              ctx.arc(xStart + 13, cy - 8.5, 1.4, 0, Math.PI * 2);
              ctx.fill();
            } else if (block.octave <= -1) {
              ctx.beginPath();
              ctx.arc(xStart + 13, cy + 8.5, 1.4, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
        ctx.restore();
      }

      // Draw extracted reference singer pitch curve (Song Practice cyan guide line)
      if (isSongMode && p.referenceCurve && p.referenceCurve.length > 1) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(labelGutter, 0, plotW, height);
        ctx.clip();

        const curve = p.referenceCurve;
        const leftTime = refTimeMs - (playheadX - labelGutter) / pixelsPerMs - 100;
        const rightTime = refTimeMs + (width - playheadX) / pixelsPerMs + 100;

        // Binary search start index
        let lo = 0;
        let hi = curve.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (curve[mid].timeMs < leftTime) lo = mid + 1;
          else hi = mid;
        }
        const startIdx = Math.max(1, lo);

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = startIdx; i < curve.length; i++) {
          const prev = curve[i - 1];
          const curr = curve[i];
          if (prev.timeMs > rightTime) break;
          if (
            prev.frequency === null ||
            curr.frequency === null ||
            curr.timeMs - prev.timeMs > MAX_TIME_GAP_MS
          ) {
            continue;
          }

          const prevSemi = getSemitonesFromSa(prev.frequency, p.saFreq);
          const currSemi = getSemitonesFromSa(curr.frequency, p.saFreq);
          if (Math.abs(currSemi - prevSemi) > MAX_SEMITONE_JUMP) {
            continue;
          }

          const x1 = playheadX + (prev.timeMs - refTimeMs) * pixelsPerMs;
          const x2 = playheadX + (curr.timeMs - refTimeMs) * pixelsPerMs;
          const y1 = semiToY(prevSemi);
          const y2 = semiToY(currSemi);

          const isPast = curr.timeMs < refTimeMs;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.strokeStyle = isPast
            ? 'rgba(56, 189, 248, 0.36)' // faded sky-cyan for sung portion
            : 'rgba(56, 189, 248, 0.8)'; // bright cyan upcoming guide line
          ctx.lineWidth = isPast ? 3.5 : 4.2;
          ctx.shadowColor = isPast ? 'transparent' : 'rgba(56, 189, 248, 0.45)';
          ctx.shadowBlur = isPast ? 0 : 8;
          ctx.stroke();
        }
        ctx.restore();
      }

      // Gutter divider line
      ctx.beginPath();
      ctx.moveTo(labelGutter, 0);
      ctx.lineTo(labelGutter, height);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Vertical playhead line
      ctx.beginPath();
      ctx.moveTo(playheadX, 0);
      ctx.lineTo(playheadX, height);
      ctx.strokeStyle = isLessonMode || isSongMode
        ? 'rgba(251, 191, 36, 0.55)'
        : 'rgba(245, 158, 11, 0.25)';
      ctx.lineWidth = isLessonMode || isSongMode ? 1.5 : 1;
      ctx.setLineDash(isLessonMode || isSongMode ? [] : [4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw glowing pitch trace clipped to plot region (hidden while Blind Mode is active)
      if (!p.blindMode) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(labelGutter, 0, plotW, height);
        ctx.clip();

        const timeRef = now;
        for (let i = 1; i < history.length; i++) {
          const prev = history[i - 1];
          const curr = history[i];
          if (
            prev.semitonesFromSa === null ||
            curr.semitonesFromSa === null ||
            curr.time - prev.time > MAX_TIME_GAP_MS ||
            Math.abs(curr.semitonesFromSa - prev.semitonesFromSa) > MAX_SEMITONE_JUMP
          ) {
            continue;
          }

          const x1 = playheadX - (timeRef - prev.time) * pixelsPerMs;
          const x2 = playheadX - (timeRef - curr.time) * pixelsPerMs;
          if (x2 < labelGutter - 20 || x1 > width + 20) continue;

          const y1 = semiToY(prev.semitonesFromSa);
          const y2 = semiToY(curr.semitonesFromSa);

          let evalAbsCents = curr.centsOffset !== null ? Math.abs(curr.centsOffset) : 100;
          if (isLessonMode && p.targetBlocks && p.lessonTimeMs !== null && curr.frequency) {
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
          } else if (isSongMode && p.referenceCurve && curr.frequency) {
            const sampleSongTime = refTimeMs - (timeRef - curr.time);
            const refPt = getReferencePitchAtTime(p.referenceCurve, sampleSongTime);
            if (refPt && refPt.frequency !== null) {
              evalAbsCents = Math.abs(1200 * Math.log2(curr.frequency / refPt.frequency));
            }
          }

          const zone = getPitchZone(evalAbsCents);

          const ageRatio = Math.max(0, Math.min(1, (x2 - labelGutter) / (plotW * 0.25)));
          ctx.globalAlpha = 0.28 + 0.72 * ageRatio;

          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.strokeStyle = zone.color;
          ctx.lineWidth = 3.2;
          ctx.lineCap = 'round';
          ctx.shadowColor = zone.glow;
          ctx.shadowBlur = 10;
          ctx.stroke();
        }

        // Draw live glowing head dot at playhead
        if (latest && latest.semitonesFromSa !== null && now - latest.time < 180) {
          const yHead = semiToY(latest.semitonesFromSa);
          const zone = getPitchZone(Math.abs(latest.centsOffset ?? 100));
          ctx.globalAlpha = 1;
          ctx.shadowColor = zone.glow;
          ctx.shadowBlur = 18;
          ctx.fillStyle = zone.color;
          ctx.beginPath();
          ctx.arc(playheadX, yHead, 6.5, 0, Math.PI * 2);
          ctx.fill();

          ctx.shadowBlur = 0;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(playheadX, yHead, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }

      // Throttled live HUD DOM update (~20 Hz) for ultra-smooth zero-re-render performance
      if (showHud && now - lastHudUpdate > 50) {
        lastHudUpdate = now;
        const isActiveSample =
          latest && latest.frequency !== null && latest.nearestSwara !== null && now - latest.time < 220;

        if (p.blindMode) {
          if (hudSwaraRef.current) {
            hudSwaraRef.current.textContent = '•';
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
            hudZoneRef.current.style.color = '#fbbf24';
          }
          if (hudNeedleRef.current) {
            hudNeedleRef.current.style.left = '50%';
            hudNeedleRef.current.style.backgroundColor = '#475569';
            hudNeedleRef.current.style.opacity = '0.35';
          }
        } else if (isActiveSample && latest.nearestSwara && latest.frequency !== null) {
          const sw = latest.nearestSwara;
          const westernNote = semitoneOffsetToWesternNote(p.rootSaMidi, sw.absoluteSemitone);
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
              hudNameRef.current.textContent = `${westernNote} · ${sw.name} · ${sw.octaveLabel}`;
            } else if (p.labelMode === 'abc') {
              hudNameRef.current.textContent = `${westernNote} · ${sw.octaveLabel}`;
            } else {
              hudNameRef.current.textContent = `${sw.name} · ${sw.octaveLabel}`;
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
            const clamped = Math.max(-50, Math.min(50, sw.centsOffset));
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

  const handleZoomIn = () =>
    setZoomSemitones((z) => Math.max(8, z - 3));
  const handleZoomOut = () =>
    setZoomSemitones((z) => Math.min(28, z + 3));

  return (
    <div className="studio-card relative overflow-hidden rounded-2xl">
      {showHud && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.06] bg-[#0e131b]/90 px-4 py-2.5">
          {/* Active Swara / Western Note + Octave Indicator */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-900/90 ring-1 ring-white/[0.07]">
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

          {/* Right side: Label Mode Toggle + Cents Deviation Meter */}
          <div className="flex w-full flex-wrap items-center justify-between gap-2.5 sm:w-auto sm:justify-end">
            <div
              className="inline-flex shrink-0 rounded-lg bg-slate-900/90 p-0.5 ring-1 ring-white/[0.08]"
              role="group"
              aria-label="Note label format"
            >
              {LABEL_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  id={`btn-label-mode-${opt.id}`}
                  onClick={() => handleLabelModeChange(opt.id)}
                  className={`rounded-md px-2 py-1 text-[10.5px] font-semibold transition ${
                    labelMode === opt.id
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Cents Deviation Meter (Flat ← 0 → Sharp) */}
            <div className="flex min-w-[160px] flex-1 items-center gap-2 sm:w-44 sm:flex-none">
              <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                Flat
              </span>
              <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-slate-800/90 ring-1 ring-white/[0.06]">
                {/* Sweet spot ±15¢ band */}
                <div className="absolute inset-y-0 left-[36.2%] right-[36.2%] bg-emerald-500/20" />
                {/* Center zero tick */}
                <div className="absolute inset-y-0 left-1/2 w-[1.5px] -translate-x-1/2 bg-white/40" />
                {/* Live indicator needle */}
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
        </div>
      )}

      {/* Canvas Viewport */}
      <div ref={containerRef} className={`relative w-full ${heightClassName}`}>
        <canvas ref={canvasRef} className="block h-full w-full" />

        {/* Subtle Zoom Controls */}
        {showZoomControls && (
          <div className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0b0f15]/80 p-1 backdrop-blur-sm">
            <button
              type="button"
              onClick={handleZoomIn}
              title="Zoom in vertically"
              aria-label="Zoom in vertically"
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-300 transition hover:bg-white/10 hover:text-amber-300"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleZoomOut}
              title="Zoom out vertically"
              aria-label="Zoom out vertically"
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-300 transition hover:bg-white/10 hover:text-amber-300"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Tiny color legend */}
        <div className="pointer-events-none absolute bottom-2 right-2.5 flex items-center gap-2.5 rounded-full border border-white/[0.06] bg-[#0b0f15]/75 px-2.5 py-1 text-[10px] font-medium text-slate-400 backdrop-blur-sm">
          {referenceCurve && referenceCurve.length > 0 && (
            <span className="inline-flex items-center gap-1 text-sky-300">
              <span className="h-1.5 w-2.5 rounded-full bg-sky-400/80" /> Original
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> ±15¢
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> ±35¢
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-400" /> &gt;35¢
          </span>
        </div>

        {/* Blind Mode veil overlay */}
        {blindMode && micStatus === 'active' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center pl-10">
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-amber-500/25 bg-[#0b0f15]/85 px-5 py-3.5 text-center backdrop-blur-md">
              <EyeOff className="h-5 w-5 text-amber-400" />
              <p className="text-xs font-semibold text-amber-200">Blind Mode — Sing by Ear</p>
              <p className="text-[11px] text-slate-400">
                Your pitch is still recording. Unhide to check your trace!
              </p>
            </div>
          </div>
        )}

        {/* Floating helper when mic isn't started yet */}
        {micStatus === 'idle' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center pl-10">
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/[0.07] bg-[#0b0f15]/75 px-5 py-3.5 text-center backdrop-blur-sm">
              <div className="flex items-center gap-2 text-amber-400">
                <SwaraGlyph short="S" octave={0} className="font-display text-xl font-bold" />
                <span className="text-slate-600">·</span>
                <SwaraGlyph short="P" octave={0} className="font-display text-xl font-bold" />
                <span className="text-slate-600">·</span>
                <SwaraGlyph short="S" octave={1} className="font-display text-xl font-bold" />
              </div>
              <p className="text-xs text-slate-300">Tap Enable Mic to see your live pitch trace</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
