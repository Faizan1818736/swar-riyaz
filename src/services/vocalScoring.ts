import type { ReferencePitchPoint } from '../types';
import { getSwaraForMidi, midiToNoteName } from '../music/swaras';

export const BRICK_TOLERANCE_CENTS = 28;
export const SLICE_MS = 25;
const SCORE_HISTORY_KEY = 'vocalab_score_history';
const MAX_HISTORY_ITEMS = 30;

export interface TargetBrick {
  id: string;
  startMs: number;
  endMs: number;
  midi: number;
  semitoneOffset: number;
  westernNote: string;
  swaraShort: string;
  octave: number;
  hint?: string;
}

export interface WeakNoteEntry {
  midi: number;
  semitoneOffset: number;
  westernNote: string;
  swaraShort: string;
  octave: number;
  accuracyPct: number;
  avgCentsBias: number;
  samples: number;
}

export interface VocalTakeScore {
  id: string;
  sourceId: string;
  sourceType: 'lesson' | 'song';
  title: string;
  completedAt: number;
  overallScore: number; // 0..100
  onPitchPercent: number; // 0..100 (±28¢)
  stabilityScore: number; // 0..100
  tuningBiasCents: number; // negative = flat, positive = sharp
  tuningBiasLabel: string;
  weakestNotes: WeakNoteEntry[];
  trendDelta: number | null; // vs previous take for same sourceId
  totalSamples: number;
}

/**
 * High-speed ref-safe typed array tracking per-25ms slice accuracy across a song or lesson.
 * Values: 0 = unvisited/upcoming, 1 = on pitch (±28¢), -1 = missed/off-pitch/unvoiced.
 */
export class BrickAccuracyBuffer {
  public slices: Int8Array;
  public durationMs: number;

  constructor(durationMs = 1000) {
    this.durationMs = Math.max(250, durationMs);
    this.slices = new Int8Array(Math.ceil(this.durationMs / SLICE_MS) + 2);
  }

  public reset(durationMs?: number): void {
    if (durationMs !== undefined && Math.abs(durationMs - this.durationMs) > SLICE_MS) {
      this.durationMs = Math.max(250, durationMs);
      this.slices = new Int8Array(Math.ceil(this.durationMs / SLICE_MS) + 2);
    } else {
      this.slices.fill(0);
    }
  }

  public record(timeMs: number, hit: boolean): void {
    const idx = Math.floor(timeMs / SLICE_MS);
    if (idx >= 0 && idx < this.slices.length) {
      this.slices[idx] = hit ? 1 : -1;
    }
  }

  public getSlice(timeMs: number): number {
    const idx = Math.floor(timeMs / SLICE_MS);
    if (idx < 0 || idx >= this.slices.length) return 0;
    return this.slices[idx];
  }
}

function freqToContinuousMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

/**
 * Segments a continuous vocal pitch curve into crisp flat rectangular TargetBricks
 * suitable for the cinema runway and bottom melody minimap.
 */
export function segmentCurveToBricks(
  curve: ReferencePitchPoint[] | null | undefined,
  rootSaMidi: number,
  options?: { toleranceSt?: number; minDurationMs?: number; maxGapMs?: number }
): { bricks: TargetBrick[]; minMidi: number; maxMidi: number } {
  if (!curve || curve.length === 0) {
    return { bricks: [], minMidi: rootSaMidi - 5, maxMidi: rootSaMidi + 12 };
  }

  const toleranceSt = options?.toleranceSt ?? 0.45;
  const minDurationMs = options?.minDurationMs ?? 90;
  const maxGapMs = options?.maxGapMs ?? 120;

  const bricks: TargetBrick[] = [];
  const voicedMidis: number[] = [];

  let activeMidi: number | null = null;
  let runStartMs = 0;
  let runEndMs = 0;
  let idx = 0;

  const flush = () => {
    if (activeMidi !== null && runEndMs - runStartMs >= minDurationMs) {
      const clampedMidi = Math.max(36, Math.min(84, activeMidi));
      const sw = getSwaraForMidi(clampedMidi, rootSaMidi);
      bricks.push({
        id: `b-${idx++}`,
        startMs: runStartMs,
        endMs: runEndMs,
        midi: clampedMidi,
        semitoneOffset: clampedMidi - rootSaMidi,
        westernNote: sw.westernNote,
        swaraShort: sw.short,
        octave: sw.octave,
      });
    }
    activeMidi = null;
  };

  for (let i = 0; i < curve.length; i++) {
    const pt = curve[i];
    if (pt.frequency === null || !Number.isFinite(pt.frequency) || pt.frequency <= 0) {
      flush();
      continue;
    }

    const contMidi = freqToContinuousMidi(pt.frequency);
    voicedMidis.push(contMidi);
    const qMidi = Math.round(contMidi);

    if (Math.abs(contMidi - qMidi) > toleranceSt) {
      flush();
      continue;
    }

    if (activeMidi === qMidi && pt.timeMs - runEndMs <= maxGapMs) {
      runEndMs = pt.timeMs;
    } else {
      flush();
      activeMidi = qMidi;
      runStartMs = pt.timeMs;
      runEndMs = pt.timeMs;
    }
  }
  flush();

  if (voicedMidis.length === 0) {
    return { bricks, minMidi: rootSaMidi - 5, maxMidi: rootSaMidi + 12 };
  }

  voicedMidis.sort((a, b) => a - b);
  const p05 = voicedMidis[Math.floor(voicedMidis.length * 0.05)];
  const p95 = voicedMidis[Math.floor(voicedMidis.length * 0.95)];
  return { bricks, minMidi: p05, maxMidi: p95 };
}

interface NoteBucket {
  midi: number;
  samples: number;
  hits: number;
  centsSum: number;
}

/**
 * Lightweight ref-based accumulator for post-take vocal scoring (zero React state churn).
 */
export class VocalTakeAccumulator {
  private totalSamples = 0;
  private hitSamples = 0;
  private centsSum = 0;
  private centsSqDiffSum = 0;
  private voicedSamples = 0;
  private meanCents = 0;
  private buckets = new Map<number, NoteBucket>();

  public reset(): void {
    this.totalSamples = 0;
    this.hitSamples = 0;
    this.centsSum = 0;
    this.centsSqDiffSum = 0;
    this.voicedSamples = 0;
    this.meanCents = 0;
    this.buckets.clear();
  }

  public addSample(targetMidi: number, sungCentsError: number | null): void {
    this.totalSamples++;
    const isHit = sungCentsError !== null && Math.abs(sungCentsError) <= BRICK_TOLERANCE_CENTS;
    if (isHit) this.hitSamples++;

    let bucket = this.buckets.get(targetMidi);
    if (!bucket) {
      bucket = { midi: targetMidi, samples: 0, hits: 0, centsSum: 0 };
      this.buckets.set(targetMidi, bucket);
    }
    bucket.samples++;
    if (isHit) bucket.hits++;

    if (sungCentsError !== null && Number.isFinite(sungCentsError)) {
      const clampedErr = Math.max(-120, Math.min(120, sungCentsError));
      this.voicedSamples++;
      this.centsSum += clampedErr;
      bucket.centsSum += clampedErr;
      // Welford online variance for stability
      const delta = clampedErr - this.meanCents;
      this.meanCents += delta / this.voicedSamples;
      const delta2 = clampedErr - this.meanCents;
      this.centsSqDiffSum += delta * delta2;
    }
  }

  public getLiveOnPitchPercent(): number | null {
    if (this.totalSamples < 4) return null;
    return Math.round((this.hitSamples / this.totalSamples) * 100);
  }

  public getSampleCount(): number {
    return this.totalSamples;
  }

  public finalize(params: {
    sourceId: string;
    sourceType: 'lesson' | 'song';
    title: string;
    rootSaMidi: number;
  }): VocalTakeScore {
    const onPitchPercent =
      this.totalSamples > 0 ? Math.round((this.hitSamples / this.totalSamples) * 100) : 0;

    const variance =
      this.voicedSamples > 1 ? this.centsSqDiffSum / (this.voicedSamples - 1) : 0;
    const stdDev = Math.sqrt(Math.max(0, variance));
    const stabilityScore =
      this.voicedSamples > 2
        ? Math.round(Math.max(0, Math.min(100, 100 - stdDev * 1.65)))
        : 0;

    const tuningBiasCents =
      this.voicedSamples > 0 ? Math.round(this.centsSum / this.voicedSamples) : 0;

    let tuningBiasLabel = 'No voiced samples';
    if (this.voicedSamples > 0) {
      if (Math.abs(tuningBiasCents) <= 2) {
        tuningBiasLabel = 'Centered (within ±2¢)';
      } else if (tuningBiasCents < 0) {
        tuningBiasLabel = `Averaged ${Math.abs(tuningBiasCents)}¢ flat`;
      } else {
        tuningBiasLabel = `Averaged ${tuningBiasCents}¢ sharp`;
      }
    }

    const overallScore = Math.round(
      Math.max(0, Math.min(100, onPitchPercent * 0.72 + stabilityScore * 0.28))
    );

    const weakestNotes: WeakNoteEntry[] = Array.from(this.buckets.values())
      .filter((b) => b.samples >= 2)
      .map((b) => {
        const sw = getSwaraForMidi(b.midi, params.rootSaMidi);
        return {
          midi: b.midi,
          semitoneOffset: b.midi - params.rootSaMidi,
          westernNote: midiToNoteName(b.midi),
          swaraShort: sw.short,
          octave: sw.octave,
          accuracyPct: Math.round((b.hits / b.samples) * 100),
          avgCentsBias: Math.round(b.centsSum / Math.max(1, b.samples)),
          samples: b.samples,
        };
      })
      .sort((a, b) => a.accuracyPct - b.accuracyPct)
      .slice(0, 3);

    const history = loadScoreHistory();
    const prevTake = history.find((item) => item.sourceId === params.sourceId);
    const trendDelta = prevTake ? overallScore - prevTake.overallScore : null;

    const score: VocalTakeScore = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      sourceId: params.sourceId,
      sourceType: params.sourceType,
      title: params.title,
      completedAt: Date.now(),
      overallScore,
      onPitchPercent,
      stabilityScore,
      tuningBiasCents,
      tuningBiasLabel,
      weakestNotes,
      trendDelta,
      totalSamples: this.totalSamples,
    };

    saveScoreHistory([score, ...history].slice(0, MAX_HISTORY_ITEMS));
    return score;
  }
}

export function loadScoreHistory(): VocalTakeScore[] {
  try {
    const raw = window.localStorage.getItem(SCORE_HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as VocalTakeScore[]) : [];
  } catch {
    return [];
  }
}

export function saveScoreHistory(history: VocalTakeScore[]): void {
  try {
    window.localStorage.setItem(
      SCORE_HISTORY_KEY,
      JSON.stringify(history.slice(0, MAX_HISTORY_ITEMS))
    );
  } catch {
    // Ignore storage quota/access errors
  }
}
