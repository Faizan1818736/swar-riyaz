import * as ort from 'onnxruntime-web/wasm';
import type { ReferencePitchPoint } from '../types';

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SECONDS = 30;
const CHUNK_SAMPLES = TARGET_SAMPLE_RATE * CHUNK_SECONDS; // 480,000 samples
const MIN_CHUNK_SAMPLES = 256; // 16 ms at 16 kHz
const FRAME_HOP_SAMPLES = 256; // 16 ms frame hop
const FRAME_HOP_MS = (FRAME_HOP_SAMPLES / TARGET_SAMPLE_RATE) * 1000; // 16 ms
const SILENCE_PEAK_THRESHOLD = 0.001;
const MIN_CONFIDENCE = 0.65;
const MIN_SINGING_HZ = 65;
const MAX_SINGING_HZ = 1100;
const MODEL_URL = '/models/swiftf0.onnx';

// Configure lean single-threaded WASM runtime before any InferenceSession is created
// so Vercel does not require SharedArrayBuffer / COOP-COEP headers.
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = '/ort/';

let sessionPromise: Promise<ort.InferenceSession> | null = null;

function getSession(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = ort.InferenceSession.create(MODEL_URL, {
      executionProviders: ['wasm'],
    }).catch((err: unknown) => {
      // Clear cached promise so subsequent retries can succeed
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

/**
 * Resamples any uploaded AudioBuffer to mono 16,000 Hz Float32Array via OfflineAudioContext.
 */
async function resampleToMono16k(buffer: AudioBuffer): Promise<Float32Array> {
  const targetLength = Math.max(
    MIN_CHUNK_SAMPLES,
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
    win.sort((a, b) => a - b);
    return { ...pt, frequency: win[Math.floor(win.length / 2)] };
  });
}

export interface SwiftF0Options {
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

  onProgress?.(0.03);
  const [session, mono] = await Promise.all([getSession(), resampleToMono16k(buffer)]);
  if (signal?.aborted) return [];

  // Normalize very quiet recordings (peak < 0.02 -> 0.5) for SwiftF0 [-1, 1] input expectation
  let peak = 0;
  for (let i = 0; i < mono.length; i++) {
    const abs = Math.abs(mono[i]);
    if (abs > peak) peak = abs;
  }
  if (peak > 1e-6 && peak < 0.02) {
    const scale = 0.5 / peak;
    for (let i = 0; i < mono.length; i++) {
      mono[i] *= scale;
    }
  }

  // Dynamically inspect model input & output tensor names
  const inputName = session.inputNames[0];
  if (!inputName) {
    throw new Error('SwiftF0 model has no input tensor');
  }
  const outputNames = session.outputNames;
  const pitchOutputName =
    outputNames.find((n) => /pitch|hz|f0/i.test(n)) ?? outputNames[0];
  const confOutputName =
    outputNames.find((n) => /conf|prob|voic/i.test(n)) ??
    outputNames.find((n) => n !== pitchOutputName) ??
    null;

  if (!pitchOutputName) {
    throw new Error('SwiftF0 model has no pitch output tensor');
  }

  const totalSamples = mono.length;
  const totalChunks = Math.max(1, Math.ceil(totalSamples / CHUNK_SAMPLES));
  const rawPoints: ReferencePitchPoint[] = [];

  for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
    if (signal?.aborted) return [];

    const start = chunkIdx * CHUNK_SAMPLES;
    const end = Math.min(totalSamples, start + CHUNK_SAMPLES);
    const sliceLen = end - start;

    let chunk: Float32Array;
    if (sliceLen < MIN_CHUNK_SAMPLES) {
      chunk = new Float32Array(MIN_CHUNK_SAMPLES);
      chunk.set(mono.subarray(start, end), 0);
    } else {
      chunk = mono.slice(start, end);
    }

    const inputTensor = new ort.Tensor('float32', chunk, [1, chunk.length]);
    let results: ort.InferenceSession.OnnxValueMapType | null = null;

    try {
      results = await session.run({ [inputName]: inputTensor });
      if (signal?.aborted) return [];

      const pitchTensor = results[pitchOutputName];
      const confTensor = confOutputName ? results[confOutputName] : undefined;
      if (!pitchTensor) {
        throw new Error(`Missing output tensor: ${pitchOutputName}`);
      }

      const pitchData = pitchTensor.data as Float32Array;
      const confData = confTensor ? (confTensor.data as Float32Array) : null;
      const numFrames = confData ? Math.min(pitchData.length, confData.length) : pitchData.length;
      const chunkOffsetMs = (start / TARGET_SAMPLE_RATE) * 1000;

      for (let f = 0; f < numFrames; f++) {
        const frameStart = f * FRAME_HOP_SAMPLES;
        const frameEnd = Math.min(chunk.length, frameStart + FRAME_HOP_SAMPLES);

        // Local 16 ms frame peak silence gate
        let framePeak = 0;
        for (let s = frameStart; s < frameEnd; s++) {
          const abs = Math.abs(chunk[s]);
          if (abs > framePeak) framePeak = abs;
        }

        const timeMs = chunkOffsetMs + f * FRAME_HOP_MS;
        const pitchHz = Number(pitchData[f]);
        const confidence = confData ? Number(confData[f]) : 1;

        const isVoiced =
          framePeak >= SILENCE_PEAK_THRESHOLD &&
          confidence >= MIN_CONFIDENCE &&
          Number.isFinite(pitchHz) &&
          pitchHz >= MIN_SINGING_HZ &&
          pitchHz <= MAX_SINGING_HZ;

        rawPoints.push({
          timeMs,
          frequency: isVoiced ? pitchHz : null,
          clarity: isVoiced ? Math.max(0, Math.min(1, confidence)) : 0,
        });
      }
    } finally {
      inputTensor.dispose?.();
      if (results) {
        Object.values(results).forEach((t) => t?.dispose?.());
      }
    }

    onProgress?.(0.08 + ((chunkIdx + 1) / totalChunks) * 0.9);
    // Yield to browser paint loop between chunks so mobile UI stays responsive
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  const smoothed = medianFilter3(rawPoints);
  onProgress?.(1);
  return smoothed;
}
