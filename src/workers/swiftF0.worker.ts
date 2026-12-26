/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web/wasm';
import type { ReferencePitchPoint } from '../types';

const TARGET_SAMPLE_RATE = 16000;
const FRAME_HOP_SAMPLES = 256; // 16 ms hop at 16 kHz
const FRAME_HOP_MS = (FRAME_HOP_SAMPLES / TARGET_SAMPLE_RATE) * 1000; // 16 ms
const SILENCE_RMS_THRESHOLD = 0.0012;
const MIN_FMAX_RATIO = 1.04125;

// Bounded short chunk windows (~3.0s) so progress updates smoothly & mobile RAM stays flat.
// Exact multiple of FRAME_HOP_SAMPLES (188 * 256 = 48,128 samples).
const SHORT_CHUNK_FRAMES = 188;
const SHORT_CHUNK_SAMPLES = SHORT_CHUNK_FRAMES * FRAME_HOP_SAMPLES;
const OVERLAP_FRAMES = 8; // 128ms overlap context trimmed at seams
const OVERLAP_SAMPLES = OVERLAP_FRAMES * FRAME_HOP_SAMPLES;

// Fallback fixed 30s chunk if a specific ONNX export rejects variable input length
const FALLBACK_CHUNK_SAMPLES = TARGET_SAMPLE_RATE * 30;

// Cap threads to 1 for Capacitor / Android WebView stability (no COOP/COEP needed)
ort.env.wasm.numThreads = 1;

interface RunMessage {
  type: 'run';
  jobId: number;
  wasmPaths: string;
  modelUrl: string;
  monoBuffer: ArrayBuffer;
  sampleRate: number;
  fmin: number;
  fmax: number;
  minConfidence: number;
}

interface CancelMessage {
  type: 'cancel';
  jobId: number;
}

type WorkerInMessage = RunMessage | CancelMessage;

let activeJobId = 0;
let cancelledJobId = 0;
let cachedModelUrl = '';
let sessionPromise: Promise<ort.InferenceSession> | null = null;
let preferFixed30s = false;

function getSession(modelUrl: string, wasmPaths: string): Promise<ort.InferenceSession> {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = wasmPaths;

  if (!sessionPromise || cachedModelUrl !== modelUrl) {
    cachedModelUrl = modelUrl;
    sessionPromise = ort.InferenceSession.create(modelUrl, {
      executionProviders: ['wasm'],
    }).catch((err: unknown) => {
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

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

function getMedian(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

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

function normalizeQuietAudio(mono: Float32Array): void {
  let globalPeak = 0;
  for (let i = 0; i < mono.length; i++) {
    const abs = Math.abs(mono[i]);
    if (abs > globalPeak) globalPeak = abs;
  }
  if (globalPeak > 1e-6 && globalPeak < 0.02) {
    const scale = 0.5 / globalPeak;
    for (let i = 0; i < mono.length; i++) {
      mono[i] *= scale;
    }
  }
}

async function runInferenceOnChunked(
  session: ort.InferenceSession,
  mono: Float32Array,
  opts: {
    jobId: number;
    fmin: number;
    fmax: number;
    minConfidence: number;
    useFixed30s: boolean;
    onProgress: (p: number) => void;
  }
): Promise<ReferencePitchPoint[]> {
  const { jobId, fmin, fmax, minConfidence, useFixed30s, onProgress } = opts;
  const totalSamples = mono.length;
  const realDurationMs = (totalSamples / TARGET_SAMPLE_RATE) * 1000;

  const inputNames = session.inputNames;
  const fminInputName = inputNames.find((n) => /^f_?min$/i.test(n)) ?? null;
  const fmaxInputName = inputNames.find((n) => /^f_?max$/i.test(n)) ?? null;
  const audioInputName =
    inputNames.find(
      (n) => n !== fminInputName && n !== fmaxInputName && /audio|wav|signal|input/i.test(n)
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

  const coreChunkSamples = useFixed30s ? FALLBACK_CHUNK_SAMPLES : SHORT_CHUNK_SAMPLES;
  const overlapSamples = useFixed30s ? 0 : OVERLAP_SAMPLES;
  const totalChunks = Math.max(1, Math.ceil(totalSamples / coreChunkSamples));
  const rawPoints: ReferencePitchPoint[] = [];

  for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
    if (cancelledJobId === jobId || activeJobId !== jobId) {
      return [];
    }

    const coreStart = chunkIdx * coreChunkSamples;
    const coreEnd = Math.min(totalSamples, coreStart + coreChunkSamples);
    const padStart = Math.max(0, coreStart - overlapSamples);
    const padEnd = Math.min(totalSamples, coreEnd + overlapSamples);
    const leftPadSamples = coreStart - padStart;
    const leftPadFrames = Math.floor(leftPadSamples / FRAME_HOP_SAMPLES);
    const validCoreSamples = coreEnd - coreStart;
    const paddedInputLen = useFixed30s
      ? FALLBACK_CHUNK_SAMPLES
      : Math.max(FRAME_HOP_SAMPLES, Math.ceil((padEnd - padStart) / FRAME_HOP_SAMPLES) * FRAME_HOP_SAMPLES);

    const chunk = new Float32Array(paddedInputLen);
    chunk.set(mono.subarray(padStart, padEnd), 0);

    const feeds: Record<string, ort.Tensor> = {};
    const audioTensor = new ort.Tensor('float32', chunk, [1, paddedInputLen]);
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
      if (cancelledJobId === jobId || activeJobId !== jobId) {
        return [];
      }

      const pitchTensor = results[pitchOutputName];
      const confTensor = confOutputName ? results[confOutputName] : undefined;
      if (!pitchTensor) {
        throw new Error(`Missing output tensor: ${pitchOutputName}`);
      }

      const pitchOut = readNumericTensorData(pitchTensor);
      const confOut = confTensor ? readNumericTensorData(confTensor) : null;

      const numFrames = confOut
        ? Math.min(pitchOut.values.length, confOut.values.length)
        : pitchOut.values.length;

      const coreOffsetMs = (coreStart / TARGET_SAMPLE_RATE) * 1000;
      const coreFramesLimit = Math.ceil(validCoreSamples / FRAME_HOP_SAMPLES);

      for (let localCoreFrame = 0; localCoreFrame < coreFramesLimit; localCoreFrame++) {
        const f = leftPadFrames + localCoreFrame;
        if (f >= numFrames) break;

        const timeMs = coreOffsetMs + localCoreFrame * FRAME_HOP_MS;
        if (timeMs > realDurationMs) break;

        const frameStart = f * FRAME_HOP_SAMPLES;
        const frameEnd = Math.min(chunk.length, frameStart + FRAME_HOP_SAMPLES);
        let sumSq = 0;
        const frameLen = Math.max(1, frameEnd - frameStart);
        for (let s = frameStart; s < frameEnd; s++) {
          const sample = chunk[s];
          sumSq += sample * sample;
        }
        const frameRms = Math.sqrt(sumSq / frameLen);

        const pitchHz = pitchOut.values[f];
        const confidence = confOut ? confOut.values[f] : 1;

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

    onProgress(0.08 + ((chunkIdx + 1) / totalChunks) * 0.88);
    // Yield between chunks so incoming cancel messages process immediately
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  return rawPoints;
}

self.onmessage = async (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'cancel') {
    cancelledJobId = msg.jobId;
    return;
  }

  if (msg.type !== 'run') return;

  const { jobId, wasmPaths, modelUrl, monoBuffer, minConfidence } = msg;
  const fmin = Math.max(40, msg.fmin);
  const fmax = Math.max(msg.fmax, fmin * MIN_FMAX_RATIO);
  activeJobId = jobId;

  // Throttle progress messages (>= 3% delta OR >= 250ms)
  let lastProgressVal = -1;
  let lastProgressAt = 0;
  const emitProgress = (p: number) => {
    const clamped = Math.max(0, Math.min(1, p));
    const now = Date.now();
    if (clamped >= 0.999 || Math.abs(clamped - lastProgressVal) >= 0.03 || now - lastProgressAt >= 250) {
      lastProgressVal = clamped;
      lastProgressAt = now;
      self.postMessage({ type: 'progress', jobId, progress: clamped });
    }
  };

  try {
    emitProgress(0.04);
    const session = await getSession(modelUrl, wasmPaths);
    if (cancelledJobId === jobId || activeJobId !== jobId) {
      self.postMessage({ type: 'cancelled', jobId });
      return;
    }

    const mono = new Float32Array(monoBuffer);
    normalizeQuietAudio(mono);
    emitProgress(0.08);

    let rawPoints: ReferencePitchPoint[];
    try {
      rawPoints = await runInferenceOnChunked(session, mono, {
        jobId,
        fmin,
        fmax,
        minConfidence,
        useFixed30s: preferFixed30s,
        onProgress: emitProgress,
      });
    } catch (firstErr) {
      if (preferFixed30s || cancelledJobId === jobId || activeJobId !== jobId) {
        throw firstErr;
      }
      // If a specific SwiftF0 export rejects 3s dynamic chunks, retry once with fixed 30s shape
      preferFixed30s = true;
      rawPoints = await runInferenceOnChunked(session, mono, {
        jobId,
        fmin,
        fmax,
        minConfidence,
        useFixed30s: true,
        onProgress: emitProgress,
      });
    }

    if (cancelledJobId === jobId || activeJobId !== jobId) {
      self.postMessage({ type: 'cancelled', jobId });
      return;
    }

    const deSpiked = suppressOctaveUpSpikes(rawPoints, fmin, fmax);
    const smoothed = medianFilter3(deSpiked);
    emitProgress(1);
    self.postMessage({
      type: 'done',
      jobId,
      points: smoothed,
    });
  } catch (err) {
    if (cancelledJobId === jobId || activeJobId !== jobId) {
      self.postMessage({ type: 'cancelled', jobId });
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ type: 'error', jobId, error: message });
  }
};
