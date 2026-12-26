import type { ReferencePitchPoint } from '../types';
import { YinPitchDetector } from './pitchDetector';
import { MAX_SA_MIDI, MIN_SA_MIDI, frequencyToMidi, midiToNoteName } from '../music/swaras';

export interface ExtractPitchOptions {
  /** Apply 300Hz-3400Hz bandpass vocal filter before pitch detection (ideal for mixed tracks) */
  vocalFilter?: boolean;
  /** Hop step in ms (default 25ms) */
  hopMs?: number;
  /** Progress callback (0..1) */
  onProgress?: (progress: number) => void;
  /** AbortSignal to cancel long scans cleanly */
  signal?: AbortSignal;
}

/**
 * Applies a 300Hz-3400Hz bandpass filter (highpass + lowpass cascade) to an AudioBuffer
 * using OfflineAudioContext to isolate vocal fundamentals/formants from bass & cymbals.
 */
async function applyVocalBandpass(source: AudioBuffer): Promise<AudioBuffer> {
  const offline = new OfflineAudioContext(1, source.length, source.sampleRate);
  const src = offline.createBufferSource();
  src.buffer = source;

  const hp = offline.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 300;
  hp.Q.value = 0.707;

  const lp = offline.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 3400;
  lp.Q.value = 0.707;

  // Gentle presence boost around human vocal fundamental-mid range
  const mid = offline.createBiquadFilter();
  mid.type = 'peaking';
  mid.frequency.value = 850;
  mid.gain.value = 2;
  mid.Q.value = 0.9;

  src.connect(hp);
  hp.connect(lp);
  lp.connect(mid);
  mid.connect(offline.destination);
  src.start(0);

  return offline.startRendering();
}

/**
 * Downmixes an AudioBuffer to a single mono Float32Array.
 */
function toMonoSamples(buffer: AudioBuffer): Float32Array {
  const length = buffer.length;
  const numChannels = buffer.numberOfChannels;
  if (numChannels === 1) {
    return buffer.getChannelData(0);
  }
  const mono = new Float32Array(length);
  const scale = 1 / numChannels;
  for (let ch = 0; ch < numChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += data[i] * scale;
    }
  }
  return mono;
}

/**
 * Offline-scans a mono Float32Array every `hopMs` (default 25ms) using our native
 * YinPitchDetector with short event-loop yields and throttled progress updates.
 */
export async function extractPitchCurveFromMono(
  mono: Float32Array,
  sampleRate: number,
  options: ExtractPitchOptions = {}
): Promise<ReferencePitchPoint[]> {
  const hopMs = options.hopMs ?? 25;
  const onProgress = options.onProgress;
  const signal = options.signal;

  const frameSize = sampleRate <= 22050 ? 1024 : 2048;
  const hopSamples = Math.max(1, Math.round((hopMs / 1000) * sampleRate));
  const totalFrames = Math.max(1, Math.floor((mono.length - frameSize) / hopSamples));

  // Estimate global RMS so noise gate adapts to quiet/loud masters automatically
  let energySum = 0;
  const stride = Math.max(1, Math.floor(mono.length / 40000));
  let energyCount = 0;
  for (let i = 0; i < mono.length; i += stride) {
    energySum += mono[i] * mono[i];
    energyCount++;
  }
  const globalRms = energyCount > 0 ? Math.sqrt(energySum / energyCount) : 0.02;
  const rmsThreshold = Math.max(0.008, Math.min(0.05, globalRms * 0.28));

  const detector = new YinPitchDetector(frameSize);
  const points: ReferencePitchPoint[] = [];
  const sliceBuf = new Float32Array(frameSize);

  const CHUNK_FRAMES = 90;
  let lastProgressVal = -1;
  let lastProgressAt = 0;
  const emitProgress = (p: number) => {
    if (!onProgress) return;
    const now = performance.now();
    if (p >= 0.999 || Math.abs(p - lastProgressVal) >= 0.04 || now - lastProgressAt >= 200) {
      lastProgressVal = p;
      lastProgressAt = now;
      onProgress(p);
    }
  };

  for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
    if (signal?.aborted) return [];

    const start = frameIdx * hopSamples;
    sliceBuf.set(mono.subarray(start, start + frameSize));
    const timeMs = ((start + frameSize * 0.5) / sampleRate) * 1000;

    const result = detector.detect(sliceBuf, sampleRate, rmsThreshold, true, timeMs);
    points.push({
      timeMs,
      frequency: result.frequency,
      clarity: result.clarity,
    });

    if (frameIdx > 0 && frameIdx % CHUNK_FRAMES === 0) {
      emitProgress(frameIdx / totalFrames);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  emitProgress(1);
  return points;
}

/**
 * Offline-scans an AudioBuffer every 25ms using our native YinPitchDetector
 * and yields back to the event loop in chunks so mobile UI stays responsive.
 */
export async function extractPitchCurve(
  rawBuffer: AudioBuffer,
  options: ExtractPitchOptions = {}
): Promise<ReferencePitchPoint[]> {
  const vocalFilter = options.vocalFilter ?? false;
  const workingBuffer = vocalFilter ? await applyVocalBandpass(rawBuffer) : rawBuffer;
  if (options.signal?.aborted) return [];
  const mono = toMonoSamples(workingBuffer);
  return extractPitchCurveFromMono(mono, workingBuffer.sampleRate, options);
}

/**
 * Binary-search lookup of the reference singer's pitch at any song playback timestamp.
 */
export function getReferencePitchAtTime(
  curve: ReferencePitchPoint[],
  timeMs: number
): ReferencePitchPoint | null {
  if (curve.length === 0) return null;
  let lo = 0;
  let hi = curve.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (curve[mid].timeMs < timeMs) lo = mid + 1;
    else hi = mid;
  }
  const candidate = curve[lo];
  const prev = lo > 0 ? curve[lo - 1] : null;
  const closest =
    prev && Math.abs(prev.timeMs - timeMs) < Math.abs(candidate.timeMs - timeMs)
      ? prev
      : candidate;

  if (Math.abs(closest.timeMs - timeMs) > 65) return null;
  return closest;
}

export interface DetectedSaResult {
  recommendedMidi: number;
  noteLabel: string;
  confidence: number; // 0..100
}

/**
 * Estimates the most likely root Sa (tonic) from an extracted vocal pitch curve.
 * Scores each pitch class (0..11) by duration weighting plus classical tonic-fifth-fourth
 * harmonic prominence (Sa, Pa, Ma, and resting/cadence notes), then selects the best octave (C2-B4).
 */
export function detectRootSaFromCurve(curve: ReferencePitchPoint[]): DetectedSaResult | null {
  const voiced = curve.filter(
    (p): p is { timeMs: number; frequency: number; clarity: number } =>
      p.frequency !== null && p.clarity >= 0.72
  );
  if (voiced.length < 12) return null;

  // Pitch class histogram (weighted by clarity)
  const hist = new Float64Array(12);
  const midiWeights = new Map<number, number>();
  let totalWeight = 0;

  for (let i = 0; i < voiced.length; i++) {
    const pt = voiced[i];
    const midi = frequencyToMidi(pt.frequency);
    const roundedMidi = Math.round(midi);
    const pc = ((roundedMidi % 12) + 12) % 12;

    // Slight boost for phrase endings / held steady notes
    const next = voiced[i + 1];
    const isSteady =
      next &&
      next.timeMs - pt.timeMs <= 45 &&
      Math.abs(12 * Math.log2(next.frequency / pt.frequency)) < 0.25;
    const weight = pt.clarity * (isSteady ? 1.5 : 1.0);

    hist[pc] += weight;
    midiWeights.set(roundedMidi, (midiWeights.get(roundedMidi) ?? 0) + weight);
    totalWeight += weight;
  }

  // Score each candidate tonic using classical tonal weight profile
  // Sa (0) strong + Pa (7) strong + Ma (5) medium + Re (2) / Ga (4) / Dha (9) light
  const tonicScores = new Float64Array(12);
  let maxScore = -1;
  let bestPc = 0;

  for (let pc = 0; pc < 12; pc++) {
    const score =
      hist[pc] * 1.45 +
      hist[(pc + 7) % 12] * 0.95 + // Pa
      hist[(pc + 5) % 12] * 0.55 + // Ma
      hist[(pc + 2) % 12] * 0.25 + // Re
      hist[(pc + 4) % 12] * 0.22 + // Ga
      hist[(pc + 3) % 12] * 0.22 + // komal ga
      hist[(pc + 9) % 12] * 0.18 + // Dha
      hist[(pc + 8) % 12] * 0.18 - // komal dha
      hist[(pc + 6) % 12] * 0.25; // tritone penalty (unless Raag has M, mild)

    tonicScores[pc] = score;
    if (score > maxScore) {
      maxScore = score;
      bestPc = pc;
    }
  }

  // Give extra nudge to the pitch class of the very last stable voiced phrase (songs often resolve on Sa)
  const tail = voiced.slice(-16);
  const tailHist = new Float64Array(12);
  for (const pt of tail) {
    const pc = ((Math.round(frequencyToMidi(pt.frequency)) % 12) + 12) % 12;
    tailHist[pc] += pt.clarity;
  }
  let bestFinalScore = -1;
  for (let pc = 0; pc < 12; pc++) {
    const s = tonicScores[pc] + tailHist[pc] * (totalWeight * 0.015);
    if (s > bestFinalScore) {
      bestFinalScore = s;
      bestPc = pc;
    }
  }

  // Choose the best octave for that pitch class near the lower-middle of the singer's range
  const allMidis = Array.from(midiWeights.keys()).sort((a, b) => a - b);
  const targetAnchor = allMidis[Math.floor(allMidis.length * 0.28)] ?? 55;
  let bestMidi = 49;
  let bestDist = Infinity;
  for (let midi = MIN_SA_MIDI; midi <= MAX_SA_MIDI; midi++) {
    if (((midi % 12) + 12) % 12 !== bestPc) continue;
    const dist = Math.abs(midi - targetAnchor);
    if (dist < bestDist) {
      bestDist = dist;
      bestMidi = midi;
    }
  }

  const avgScore =
    Array.from(tonicScores).reduce((sum, v) => sum + Math.max(0, v), 0) / 12;
  const confidence = Math.round(
    Math.max(35, Math.min(98, avgScore > 0 ? (maxScore / (avgScore * 1.9)) * 75 : 50))
  );

  return {
    recommendedMidi: bestMidi,
    noteLabel: midiToNoteName(bestMidi),
    confidence,
  };
}
