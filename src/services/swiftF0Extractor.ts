import type { ReferencePitchPoint } from '../types';

export const SWIFTF0_SAMPLE_RATE = 16000;
const FRAME_HOP_SAMPLES = 256; // 16 ms frame hop at 16 kHz
const FRAME_HOP_MS = (FRAME_HOP_SAMPLES / SWIFTF0_SAMPLE_RATE) * 1000;
const SILENCE_RMS_THRESHOLD = 0.0012;
const DEFAULT_MIN_CONFIDENCE = 0.5;
const MIN_FMAX_RATIO = 1.04125;
const MAIN_THREAD_CHUNK_SAMPLES = FRAME_HOP_SAMPLES * 188; // ~3.0 s bounded chunk fallback

export interface SwiftF0Options {
  /** Minimum vocal frequency in Hz (default 65) */
  fmin?: number;
  /** Maximum vocal frequency in Hz (default 800; clamped >= 1.04125 * fmin) */
  fmax?: number;
  /** Minimum confidence threshold (default 0.50 for SwiftF0 v0.2+/v0.3) */
  minConfidence?: number;
  /** Progress callback in range 0..1 (throttled) */
  onProgress?: (progress: number) => void;
  /** Optional AbortSignal to cancel extraction cleanly */
  signal?: AbortSignal;
}

type WorkerOutMessage =
  | { type: 'progress'; jobId: number; progress: number }
  | { type: 'done'; jobId: number; points: ReferencePitchPoint[] }
  | { type: 'cancelled'; jobId: number }
  | { type: 'error'; jobId: number; error: string };

let sharedWorker: Worker | null = null;
let workerJobSeq = 0;

function getAssetUrls(): { wasmPaths: string; modelUrl: string } {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';
  return {
    wasmPaths: origin ? `${origin}/ort/` : '/ort/',
    modelUrl: origin ? `${origin}/models/swiftf0.onnx` : '/models/swiftf0.onnx',
  };
}

function getOrCreateWorker(): Worker {
  if (sharedWorker) return sharedWorker;
  sharedWorker = new Worker(new URL('../workers/swiftF0.worker.ts', import.meta.url), {
    type: 'module',
  });
  return sharedWorker;
}

function terminateSharedWorker(): void {
  if (sharedWorker) {
    try {
      sharedWorker.terminate();
    } catch {
      // Ignore termination errors
    }
    sharedWorker = null;
  }
}

/**
 * Resamples an uploaded AudioBuffer to mono 16,000 Hz Float32Array ONCE on upload
 * so subsequent range/engine switches never re-decode or hold large stereo buffers.
 */
export async function resampleToMono16k(buffer: AudioBuffer): Promise<Float32Array> {
  // Fast path if already mono 16 kHz
  if (buffer.numberOfChannels === 1 && Math.abs(buffer.sampleRate - SWIFTF0_SAMPLE_RATE) < 1) {
    return new Float32Array(buffer.getChannelData(0));
  }
  const targetLength = Math.max(
    FRAME_HOP_SAMPLES,
    Math.ceil(buffer.duration * SWIFTF0_SAMPLE_RATE)
  );
  const offline = new OfflineAudioContext(1, targetLength, SWIFTF0_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  return new Float32Array(rendered.getChannelData(0));
}

function createThrottledProgress(cb?: (p: number) => void): (p: number) => void {
  if (!cb) return () => undefined;
  let lastVal = -1;
  let lastTime = 0;
  return (raw: number) => {
    const p = Math.max(0, Math.min(1, raw));
    const now = performance.now();
    if (p >= 0.999 || p <= 0.04 || Math.abs(p - lastVal) >= 0.03 || now - lastTime >= 250) {
      lastVal = p;
      lastTime = now;
      cb(p);
    }
  };
}

/**
 * Safe main-thread fallback ONLY if Web Worker creation fails or is unsupported.
 * Still enforces numThreads = 1, bounded ~3s chunks, and event-loop yields.
 */
async function runMainThreadFallback(
  mono: Float32Array,
  options: Required<Pick<SwiftF0Options, 'fmin' | 'fmax' | 'minConfidence'>> &
    Pick<SwiftF0Options, 'signal'> & { emitProgress: (p: number) => void }
): Promise<ReferencePitchPoint[]> {
  const ort = await import('onnxruntime-web/wasm');
  const { wasmPaths, modelUrl } = getAssetUrls();
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = wasmPaths;

  const session = await ort.InferenceSession.create(modelUrl, {
    executionProviders: ['wasm'],
  });
  if (options.signal?.aborted) return [];

  const inputNames = session.inputNames;
  const fminName = inputNames.find((n) => /^f_?min$/i.test(n)) ?? null;
  const fmaxName = inputNames.find((n) => /^f_?max$/i.test(n)) ?? null;
  const audioName =
    inputNames.find((n) => n !== fminName && n !== fmaxName) ?? inputNames[0];
  const pitchOutName =
    session.outputNames.find((n) => /pitch|hz|f0/i.test(n)) ?? session.outputNames[0];
  const confOutName =
    session.outputNames.find((n) => /conf|prob|voic/i.test(n)) ??
    session.outputNames.find((n) => n !== pitchOutName) ??
    null;

  const totalSamples = mono.length;
  const totalChunks = Math.max(1, Math.ceil(totalSamples / MAIN_THREAD_CHUNK_SAMPLES));
  const realDurationMs = (totalSamples / SWIFTF0_SAMPLE_RATE) * 1000;
  const points: ReferencePitchPoint[] = [];

  // Global normalize if quiet
  let peak = 0;
  for (let i = 0; i < totalSamples; i++) {
    const a = Math.abs(mono[i]);
    if (a > peak) peak = a;
  }
  const working = new Float32Array(mono);
  if (peak > 1e-6 && peak < 0.02) {
    const scale = 0.5 / peak;
    for (let i = 0; i < totalSamples; i++) working[i] *= scale;
  }

  for (let c = 0; c < totalChunks; c++) {
    if (options.signal?.aborted) return [];
    const start = c * MAIN_THREAD_CHUNK_SAMPLES;
    const end = Math.min(totalSamples, start + MAIN_THREAD_CHUNK_SAMPLES);
    const len = Math.max(
      FRAME_HOP_SAMPLES,
      Math.ceil((end - start) / FRAME_HOP_SAMPLES) * FRAME_HOP_SAMPLES
    );
    const chunk = new Float32Array(len);
    chunk.set(working.subarray(start, end), 0);

    const audioTensor = new ort.Tensor('float32', chunk, [1, len]);
    const feeds: Record<string, import('onnxruntime-web/wasm').Tensor> = {
      [audioName]: audioTensor,
    };
    const results = await session.run(feeds);
    audioTensor.dispose?.();

    const pData = results[pitchOutName]?.data as Float32Array | Float64Array | undefined;
    const cData = confOutName
      ? (results[confOutName]?.data as Float32Array | Float64Array | undefined)
      : undefined;

    if (pData) {
      const count = cData ? Math.min(pData.length, cData.length) : pData.length;
      const offsetMs = (start / SWIFTF0_SAMPLE_RATE) * 1000;
      for (let f = 0; f < count; f++) {
        const timeMs = offsetMs + f * FRAME_HOP_MS;
        if (f * FRAME_HOP_SAMPLES >= end - start || timeMs > realDurationMs) break;
        const fStart = f * FRAME_HOP_SAMPLES;
        const fEnd = Math.min(end - start, fStart + FRAME_HOP_SAMPLES);
        let sq = 0;
        for (let s = fStart; s < fEnd; s++) sq += chunk[s] * chunk[s];
        const rms = Math.sqrt(sq / Math.max(1, fEnd - fStart));
        const hz = Number(pData[f]);
        const conf = cData ? Number(cData[f]) : 1;
        const voiced =
          rms >= SILENCE_RMS_THRESHOLD &&
          conf >= options.minConfidence &&
          Number.isFinite(hz) &&
          hz >= options.fmin &&
          hz <= options.fmax;
        points.push({ timeMs, frequency: voiced ? hz : null, clarity: voiced ? conf : 0 });
      }
    }
    Object.values(results).forEach((t) => t?.dispose?.());

    options.emitProgress(0.08 + ((c + 1) / totalChunks) * 0.9);
    await new Promise<void>((r) => setTimeout(r, 0));
  }

  options.emitProgress(1);
  return points;
}

/**
 * Extracts vocal pitch directly from a pre-resampled mono 16 kHz Float32Array
 * inside a dedicated Web Worker (zero UI thread freeze).
 */
export async function extractPitchWithSwiftF0FromMono(
  mono: Float32Array,
  options: SwiftF0Options = {}
): Promise<ReferencePitchPoint[]> {
  const { signal } = options;
  const emitProgress = createThrottledProgress(options.onProgress);
  const fmin = Math.max(40, options.fmin ?? 65);
  const fmax = Math.max(options.fmax ?? 800, fmin * MIN_FMAX_RATIO);
  const minConfidence = options.minConfidence ?? DEFAULT_MIN_CONFIDENCE;

  if (signal?.aborted) return [];
  emitProgress(0.03);

  // Try dedicated Web Worker first
  if (typeof Worker !== 'undefined') {
    let worker: Worker;
    try {
      worker = getOrCreateWorker();
    } catch (workerErr) {
      console.warn('[SwiftF0] Worker unavailable, using main-thread chunked fallback:', workerErr);
      return runMainThreadFallback(mono, { fmin, fmax, minConfidence, signal, emitProgress });
    }

    const jobId = ++workerJobSeq;
    const { wasmPaths, modelUrl } = getAssetUrls();
    // Copy into transferable buffer so the caller's cached 16 kHz mono buffer stays intact
    const transferCopy = mono.slice().buffer;

    return await new Promise<ReferencePitchPoint[]>((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        signal?.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          worker.postMessage({ type: 'cancel', jobId });
        } catch {
          // Ignore
        }
        // Terminate immediately to stop mid-chunk WASM CPU usage right away on mobile
        terminateSharedWorker();
        resolve([]);
      };

      const onMessage = (ev: MessageEvent<WorkerOutMessage>) => {
        const msg = ev.data;
        if (!msg || msg.jobId !== jobId) return;

        if (msg.type === 'progress') {
          emitProgress(msg.progress);
          return;
        }
        if (msg.type === 'done') {
          if (settled) return;
          settled = true;
          cleanup();
          emitProgress(1);
          resolve(msg.points);
          return;
        }
        if (msg.type === 'cancelled') {
          if (settled) return;
          settled = true;
          cleanup();
          resolve([]);
          return;
        }
        if (msg.type === 'error') {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error(msg.error || 'SwiftF0 worker error'));
        }
      };

      const onError = (ev: ErrorEvent) => {
        if (settled) return;
        settled = true;
        cleanup();
        terminateSharedWorker();
        reject(new Error(ev.message || 'SwiftF0 worker failed'));
      };

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      signal?.addEventListener('abort', onAbort, { once: true });

      worker.postMessage(
        {
          type: 'run',
          jobId,
          wasmPaths,
          modelUrl,
          monoBuffer: transferCopy,
          sampleRate: SWIFTF0_SAMPLE_RATE,
          fmin,
          fmax,
          minConfidence,
        },
        [transferCopy]
      );
    });
  }

  return runMainThreadFallback(mono, { fmin, fmax, minConfidence, signal, emitProgress });
}

/**
 * Convenience wrapper accepting an AudioBuffer (resamples once to mono 16 kHz, then runs Worker).
 */
export async function extractPitchWithSwiftF0(
  buffer: AudioBuffer,
  options: SwiftF0Options = {}
): Promise<ReferencePitchPoint[]> {
  if (options.signal?.aborted) return [];
  const mono = await resampleToMono16k(buffer);
  if (options.signal?.aborted) return [];
  return extractPitchWithSwiftF0FromMono(mono, options);
}
