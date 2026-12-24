import * as ort from 'onnxruntime-web/wasm';
import type { ReferencePitchPoint } from '../types';

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SECONDS = 30;
const CHUNK_SAMPLES = TARGET_SAMPLE_RATE * CHUNK_SECONDS; // 480,000 samples (fixed shape)
const FRAME_HOP_SAMPLES = 256; // 16 ms frame hop at 16 kHz
const FRAME_HOP_MS = (FRAME_HOP_SAMPLES / TARGET_SAMPLE_RATE) * 1000; // 16 ms
const SILENCE_RMS_THRESHOLD = 0.0012;
const DEFAULT_MIN_CONFIDENCE = 0.5;
const MIN_FMAX_RATIO = 1.04125;
const MODEL_URL = '/models/swiftf0.onnx';

// Configure lean single-threaded WASM runtime before any InferenceSession is created
// so Vercel does not require SharedArrayBuffer / COOP-COEP headers.
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = '/ort/';

let sessionPromise: Promise<ort.InferenceSession> | null = null;
let loggedSessionMeta = false;

function getSession(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = ort.InferenceSession.create(MODEL_URL, {
      executionProviders: ['wasm'],
    })
      .then((session) => {
        if (!loggedSessionMeta) {
          loggedSessionMeta = true;
          console.info('[SwiftF0] Session initialized', {
            inputNames: session.inputNames,
            outputNames: session.outputNames,
          });
        }
        return session;
      })
      .catch((err: unknown) => {
        // Clear cached promise so subsequent retries can succeed
        sessionPromise = null;
        throw err;
      });
  }
  return sessionPromise;
}

/**
 * Safely reads numeric values from Float64Array, Float32Array, or any typed array view.
 */
function readNumericTensorData(tensor: ort.Tensor): {
  values: Float64Array;
  constructorName: string;
} {
  const raw = tensor.data;
  const constructorName = raw?.constructor?.name ?? typeof raw;
  if (raw instanceof Float64Array) {
    return { values: raw, constructorName };
  }
  if (raw instanceof Float32Array) {
    return { values: Float64Array.from(raw), constructorName };
  }
  if (ArrayBuffer.isView(raw) && 'length' in raw) {
    const arr = raw as ArrayLike<number | bigint>;
    const values = new Float64Array(arr.length);
    for (let i = 0; i < arr.length; i++) {
      values[i] = Number(arr[i]);
    }
    return { values, constructorName };
  }
  return { values: new Float64Array(0), constructorName };
}

/**
 * Creates a scalar or 1-element fmin/fmax tensor matching the model's expected dtype & shape.
 */
function createBoundTensor(
  value: number,
  meta?: ort.InferenceSession.ValueMetadata
): ort.Tensor {
  const isTensor = meta?.isTensor === true;
  const isFloat64 = isTensor && meta.type === 'float64';
  const dims = isTensor && meta.shape.length === 0 ? [] : [1];
  if (isFloat64) {
    return new ort.Tensor('float64', new Float64Array([value]), dims);
  }
  return new ort.Tensor('float32', new Float32Array([value]), dims);
}

/**
 * Computes min / median / max statistics for confidence logging.
 */
function computeConfidenceStats(values: number[]): {
  min: number;
  median: number;
  max: number;
  count: number;
} {
  if (values.length === 0) {
    return { min: 0, median: 0, max: 0, count: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  return {
    min: Number(sorted[0].toFixed(3)),
    median: Number(sorted[Math.floor(sorted.length / 2)].toFixed(3)),
    max: Number(sorted[sorted.length - 1].toFixed(3)),
    count: sorted.length,
  };
}

/**
 * Resamples any uploaded AudioBuffer to mono 16,000 Hz Float32Array via OfflineAudioContext.
 */
async function resampleToMono16k(buffer: AudioBuffer): Promise<Float32Array> {
  const targetLength = Math.max(
    FRAME_HOP_SAMPLES,
    Math.ceil(buffer.duration * TARGET_SAMPLE_RATE)
  );
  const offline = new OfflineAudioContext(1, targetLength, TARGET_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  return new Float32Array(rendered.getChannelData(0));
}

function getMedian(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Suppresses isolated 1–8 frame +12 ± 1 semitone octave-up spikes (lars76/swift-f0#5)
 * by comparing each short voiced run against its neighboring voiced context.
 */
function suppressOctaveUpSpikes(
  points: ReferencePitchPoint[],
  fmin: number,
  fmax: number
): ReferencePitchPoint[] {
  const out = points.map((p) => ({ ...p }));
  const n = out.length;

  const findNeighborMedian = (start: number, step: -1 | 1, maxLookback: number): number | null => {
    const freqs: number[] = [];
    for (let i = start; i >= 0 && i < n && Math.abs(i - start) < maxLookback; i += step) {
      const f = out[i].frequency;
      if (f !== null) {
        freqs.push(f);
        if (freqs.length >= 4) break;
      }
    }
    return freqs.length >= 2 ? getMedian(freqs) : null;
  };

  let i = 0;
  while (i < n) {
    if (out[i].frequency === null) {
      i++;
      continue;
    }

    const runStart = i;
    const runFreqs: number[] = [];
    while (i < n && out[i].frequency !== null) {
      runFreqs.push(out[i].frequency!);
      i++;
    }
    const runEnd = i - 1;
    const runLen = runEnd - runStart + 1;

    // Only inspect isolated short runs of 1–8 frames
    if (runLen >= 1 && runLen <= 8) {
      const runMedian = getMedian(runFreqs);
      const prevMed = findNeighborMedian(runStart - 1, -1, 10);
      const nextMed = findNeighborMedian(runEnd + 1, 1, 10);

      const isOctaveAbove = (refFreq: number) => {
        const diffSemis = 12 * Math.log2(runMedian / refFreq);
        return diffSemis >= 11 && diffSemis <= 13;
      };

      const matchesPrev = prevMed !== null && isOctaveAbove(prevMed);
      const matchesNext = nextMed !== null && isOctaveAbove(nextMed);
      const isSpike =
        (prevMed !== null && nextMed !== null && matchesPrev && matchesNext) ||
        (prevMed !== null && nextMed === null && matchesPrev) ||
        (prevMed === null && nextMed !== null && matchesNext);

      if (isSpike) {
        for (let k = runStart; k <= runEnd; k++) {
          const folded = out[k].frequency! / 2;
          out[k].frequency = folded >= fmin && folded <= fmax ? folded : null;
        }
      }
    }
  }

  return out;
}

/**
 * Applies a 3-point median filter across voiced pitch frames to eliminate isolated glitches.
 */
function medianFilter3(points: ReferencePitchPoint[]): ReferencePitchPoint[] {
  if (points.length < 3) return points;
  return points.map((pt, idx) => {
    if (pt.frequency === null) return pt;
    const win: number[] = [];
    for (let k = Math.max(0, idx - 1); k <= Math.min(points.length - 1, idx + 1); k++) {
      const f = points[k].frequency;
      if (f !== null) win.push(f);
    }
    if (win.length === 0) return { ...pt, frequency: null };
    return { ...pt, frequency: getMedian(win) };
  });
}

export interface SwiftF0Options {
  /** Minimum vocal frequency in Hz (default 65) */
  fmin?: number;
  /** Maximum vocal frequency in Hz (default 800; clamped >= 1.04125 * fmin) */
  fmax?: number;
  /** Minimum confidence threshold (default 0.50 for SwiftF0 v0.2+/v0.3) */
  minConfidence?: number;
  /** Progress callback in range 0..1 */
  onProgress?: (progress: number) => void;
  /** Optional AbortSignal to cancel extraction cleanly on unmount or re-upload */
  signal?: AbortSignal;
}

/**
 * Extracts a vocal pitch curve from an AudioBuffer using the locally bundled
 * SwiftF0 ONNX neural pitch model (~389 KB) via onnxruntime-web/wasm.
 */
export async function extractPitchWithSwiftF0(
  buffer: AudioBuffer,
  options: SwiftF0Options = {}
): Promise<ReferencePitchPoint[]> {
  const { onProgress, signal } = options;
  const fmin = Math.max(40, options.fmin ?? 65);
  const fmax = Math.max(options.fmax ?? 800, fmin * MIN_FMAX_RATIO);
  const minConfidence = options.minConfidence ?? DEFAULT_MIN_CONFIDENCE;

  onProgress?.(0.03);
  const [session, mono] = await Promise.all([getSession(), resampleToMono16k(buffer)]);
  if (signal?.aborted) return [];

  const totalSamples = mono.length;
  const realDurationMs = (totalSamples / TARGET_SAMPLE_RATE) * 1000;

  // Normalize globally ONCE across the whole track if peak < 0.02 (~-34 dBFS)
  let globalPeak = 0;
  for (let i = 0; i < totalSamples; i++) {
    const abs = Math.abs(mono[i]);
    if (abs > globalPeak) globalPeak = abs;
  }
  if (globalPeak > 1e-6 && globalPeak < 0.02) {
    const scale = 0.5 / globalPeak;
    for (let i = 0; i < totalSamples; i++) {
      mono[i] *= scale;
    }
    console.info('[SwiftF0] Global normalization applied', {
      originalPeak: Number(globalPeak.toFixed(5)),
      targetPeak: 0.5,
    });
  }

  // Dynamically discover input & output tensor names across SwiftF0 releases
  const inputNames = session.inputNames;
  const fminInputName = inputNames.find((n) => /^f_?min$/i.test(n)) ?? null;
  const fmaxInputName = inputNames.find((n) => /^f_?max$/i.test(n)) ?? null;
  const audioInputName =
    inputNames.find(
      (n) =>
        n !== fminInputName &&
        n !== fmaxInputName &&
        /audio|wav|signal|input/i.test(n)
    ) ??
    inputNames.find((n) => n !== fminInputName && n !== fmaxInputName) ??
    inputNames[0];

  if (!audioInputName) {
    throw new Error('No audio input tensor found');
  }

  const outputNames = session.outputNames;
  const pitchOutputName =
    outputNames.find((n) => /pitch|hz|f0/i.test(n)) ?? outputNames[0];
  const confOutputName =
    outputNames.find((n) => /conf|prob|voic/i.test(n)) ??
    outputNames.find((n) => n !== pitchOutputName) ??
    null;

  if (!pitchOutputName) {
    throw new Error('No pitch output tensor found');
  }

  const findInputMeta = (name: string) =>
    session.inputMetadata?.find((m) => m.name === name);

  const totalChunks = Math.max(1, Math.ceil(totalSamples / CHUNK_SAMPLES));
  const rawPoints: ReferencePitchPoint[] = [];
  const allConfidences: number[] = [];
  let loggedTypes = false;

  for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
    if (signal?.aborted) return [];

    const start = chunkIdx * CHUNK_SAMPLES;
    const end = Math.min(totalSamples, start + CHUNK_SAMPLES);
    const sliceLen = end - start;

    // Always feed a fixed 30s chunk (480,000 samples) so ORT avoids a second cold warmup
    const chunk = new Float32Array(CHUNK_SAMPLES);
    chunk.set(mono.subarray(start, end), 0);

    const feeds: Record<string, ort.Tensor> = {};
    const audioTensor = new ort.Tensor('float32', chunk, [1, CHUNK_SAMPLES]);
    feeds[audioInputName] = audioTensor;

    let fminTensor: ort.Tensor | null = null;
    let fmaxTensor: ort.Tensor | null = null;
    if (fminInputName && fmaxInputName) {
      fminTensor = createBoundTensor(fmin, findInputMeta(fminInputName));
      fmaxTensor = createBoundTensor(fmax, findInputMeta(fmaxInputName));
      feeds[fminInputName] = fminTensor;
      feeds[fmaxInputName] = fmaxTensor;
    }

    let results: ort.InferenceSession.OnnxValueMapType | null = null;

    try {
      results = await session.run(feeds);
      if (signal?.aborted) return [];

      const pitchTensor = results[pitchOutputName];
      const confTensor = confOutputName ? results[confOutputName] : undefined;
      if (!pitchTensor) {
        throw new Error(`Missing output tensor: ${pitchOutputName}`);
      }

      const pitchOut = readNumericTensorData(pitchTensor);
      const confOut = confTensor ? readNumericTensorData(confTensor) : null;

      if (!loggedTypes) {
        loggedTypes = true;
        console.info('[SwiftF0] Output tensor types', {
          audioInputName,
          passedFminFmax: Boolean(fminInputName && fmaxInputName),
          outputs: outputNames.map((name) => ({
            name,
            typedArray: results?.[name]?.data?.constructor?.name ?? 'unknown',
            dims: results?.[name]?.dims ?? [],
          })),
          pitchTypedArray: pitchOut.constructorName,
          confTypedArray: confOut?.constructorName ?? 'none',
        });
      }

      const numFrames = confOut
        ? Math.min(pitchOut.values.length, confOut.values.length)
        : pitchOut.values.length;
      const chunkOffsetMs = (start / TARGET_SAMPLE_RATE) * 1000;
      const validSamplesInChunk = Math.min(CHUNK_SAMPLES, sliceLen);

      for (let f = 0; f < numFrames; f++) {
        const frameStart = f * FRAME_HOP_SAMPLES;
        const timeMs = chunkOffsetMs + f * FRAME_HOP_MS;

        // Trim padded frames beyond real track duration
        if (frameStart >= validSamplesInChunk || timeMs > realDurationMs) {
          break;
        }

        const frameEnd = Math.min(validSamplesInChunk, frameStart + FRAME_HOP_SAMPLES);
        let sumSq = 0;
        const frameLen = Math.max(1, frameEnd - frameStart);
        for (let s = frameStart; s < frameEnd; s++) {
          const sample = chunk[s];
          sumSq += sample * sample;
        }
        const frameRms = Math.sqrt(sumSq / frameLen);

        const pitchHz = pitchOut.values[f];
        const confidence = confOut ? confOut.values[f] : 1;
        if (Number.isFinite(confidence)) {
          allConfidences.push(confidence);
        }

        const isVoiced =
          frameRms >= SILENCE_RMS_THRESHOLD &&
          confidence >= minConfidence &&
          Number.isFinite(pitchHz) &&
          pitchHz >= fmin &&
          pitchHz <= fmax;

        rawPoints.push({
          timeMs,
          frequency: isVoiced ? pitchHz : null,
          clarity: isVoiced ? Math.max(0, Math.min(1, confidence)) : 0,
        });
      }
    } finally {
      audioTensor.dispose?.();
      fminTensor?.dispose?.();
      fmaxTensor?.dispose?.();
      if (results) {
        Object.values(results).forEach((t) => t?.dispose?.());
      }
    }

    onProgress?.(0.08 + ((chunkIdx + 1) / totalChunks) * 0.9);
    // Yield to browser paint loop between chunks so mobile UI stays responsive
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  console.info('[SwiftF0] Inference summary', {
    fmin: Number(fmin.toFixed(1)),
    fmax: Number(fmax.toFixed(1)),
    minConfidence,
    frames: rawPoints.length,
    voicedFrames: rawPoints.filter((p) => p.frequency !== null).length,
    confidenceStats: computeConfidenceStats(allConfidences),
  });

  const deSpiked = suppressOctaveUpSpikes(rawPoints, fmin, fmax);
  const smoothed = medianFilter3(deSpiked);
  onProgress?.(1);
  return smoothed;
}
