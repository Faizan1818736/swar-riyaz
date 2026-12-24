/**
 * Native YIN autocorrelation pitch detector tuned for Hindustani vocals (70 Hz - 1100 Hz).
 * Includes an RMS noise gate and toggleable median + EMA smoothing to suppress octave
 * jumps and jitter while staying responsive for vocal glides (meend).
 */

export const MIN_VOCAL_HZ = 70;
export const MAX_VOCAL_HZ = 1100;

export interface RawPitchResult {
  frequency: number | null;
  rawFrequency: number | null;
  rms: number;
  clarity: number; // 0..1 confidence
}

/**
 * Maps UI sensitivity (0..100) to an RMS noise gate threshold.
 * Higher sensitivity => lower threshold (picks up quieter singing).
 */
export function sensitivityToRmsThreshold(sensitivity: number): number {
  const clamped = Math.max(0, Math.min(100, sensitivity));
  // 0 -> 0.065 (very strict), 50 -> 0.018 (balanced), 100 -> 0.003 (very sensitive)
  const normalized = clamped / 100;
  return 0.065 * Math.pow(0.046, normalized);
}

export class YinPitchDetector {
  private yinBuffer: Float32Array;
  private medianWindow: number[] = [];
  private readonly medianSize = 5;
  private smoothedFreq: number | null = null;
  private lastVoicedAt = 0;

  constructor(maxBufferSize = 2048) {
    this.yinBuffer = new Float32Array(maxBufferSize);
  }

  public reset(): void {
    this.medianWindow = [];
    this.smoothedFreq = null;
    this.lastVoicedAt = 0;
  }

  public detect(
    timeDomain: Float32Array<ArrayBufferLike>,
    sampleRate: number,
    rmsThreshold: number,
    smoothingEnabled: boolean,
    nowMs: number
  ): RawPitchResult {
    const bufferSize = timeDomain.length;

    // 1. Compute RMS energy for noise gate
    let sumSq = 0;
    for (let i = 0; i < bufferSize; i++) {
      const s = timeDomain[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / bufferSize);

    if (rms < rmsThreshold) {
      this.handleSilence(nowMs);
      return { frequency: null, rawFrequency: null, rms, clarity: 0 };
    }

    // 2. Run YIN difference function over valid lag range for 70..1100 Hz
    const halfBuffer = Math.floor(bufferSize / 2);
    const minLag = Math.max(2, Math.floor(sampleRate / MAX_VOCAL_HZ));
    const maxLag = Math.min(halfBuffer - 1, Math.ceil(sampleRate / MIN_VOCAL_HZ));

    if (maxLag <= minLag) {
      return { frequency: null, rawFrequency: null, rms, clarity: 0 };
    }

    if (this.yinBuffer.length < maxLag + 2) {
      this.yinBuffer = new Float32Array(maxLag + 2);
    }
    const yin = this.yinBuffer;
    yin[0] = 1;

    // Step 2a: Difference function d(tau)
    // Use an analysis window up to 1024 samples for fast 60fps mobile performance
    const windowSize = Math.min(halfBuffer, 1024);
    for (let tau = 1; tau <= maxLag + 1; tau++) {
      let diff = 0;
      for (let i = 0; i < windowSize; i++) {
        const delta = timeDomain[i] - timeDomain[i + tau];
        diff += delta * delta;
      }
      yin[tau] = diff;
    }

    // Step 2b: Cumulative mean normalized difference d'(tau)
    let runningSum = 0;
    for (let tau = 1; tau <= maxLag + 1; tau++) {
      runningSum += yin[tau];
      yin[tau] = runningSum > 0 ? (yin[tau] * tau) / runningSum : 1;
    }

    // Step 2c: Absolute threshold (first local minimum below threshold)
    const threshold = 0.16;
    let tauEstimate = -1;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (yin[tau] < threshold) {
        while (tau + 1 <= maxLag && yin[tau + 1] < yin[tau]) {
          tau++;
        }
        tauEstimate = tau;
        break;
      }
    }

    // Fallback: pick global minimum if reasonably periodic
    if (tauEstimate === -1) {
      let bestTau = -1;
      let bestVal = 0.32;
      for (let tau = minLag; tau <= maxLag; tau++) {
        if (yin[tau] < bestVal) {
          bestVal = yin[tau];
          bestTau = tau;
        }
      }
      tauEstimate = bestTau;
    }

    if (tauEstimate === -1) {
      this.handleSilence(nowMs);
      return { frequency: null, rawFrequency: null, rms, clarity: 0 };
    }

    const clarity = Math.max(0, Math.min(1, 1 - yin[tauEstimate]));
    if (clarity < 0.65) {
      this.handleSilence(nowMs);
      return { frequency: null, rawFrequency: null, rms, clarity };
    }

    // Step 2d: Parabolic interpolation around tauEstimate for sub-sample accuracy
    let betterTau = tauEstimate;
    if (tauEstimate > 0 && tauEstimate + 1 <= maxLag + 1) {
      const s0 = yin[tauEstimate - 1];
      const s1 = yin[tauEstimate];
      const s2 = yin[tauEstimate + 1];
      const denom = 2 * (2 * s1 - s2 - s0);
      if (Math.abs(denom) > 1e-6) {
        betterTau = tauEstimate + (s2 - s0) / denom;
      }
    }

    const rawFreq = sampleRate / betterTau;
    if (!Number.isFinite(rawFreq) || rawFreq < MIN_VOCAL_HZ || rawFreq > MAX_VOCAL_HZ) {
      this.handleSilence(nowMs);
      return { frequency: null, rawFrequency: null, rms, clarity: 0 };
    }

    this.lastVoicedAt = nowMs;

    if (!smoothingEnabled) {
      this.smoothedFreq = rawFreq;
      this.medianWindow = [rawFreq];
      return { frequency: rawFreq, rawFrequency: rawFreq, rms, clarity };
    }

    // 3. Median filter (rejects sudden octave spikes / glottal fry glitches)
    this.medianWindow.push(rawFreq);
    if (this.medianWindow.length > this.medianSize) {
      this.medianWindow.shift();
    }
    const sorted = [...this.medianWindow].sort((a, b) => a - b);
    const medianFreq = sorted[Math.floor(sorted.length / 2)];

    // 4. Adaptive EMA smoothing in log-frequency space for natural pitch/meend response
    if (this.smoothedFreq === null) {
      this.smoothedFreq = medianFreq;
    } else {
      const semitoneJump = Math.abs(12 * Math.log2(medianFreq / this.smoothedFreq));
      // Large intentional leap / meend => respond faster; subtle steady vibrato => smoother
      const alpha = semitoneJump > 1.2 ? 0.52 : semitoneJump > 0.35 ? 0.32 : 0.2;
      const logPrev = Math.log2(this.smoothedFreq);
      const logNext = Math.log2(medianFreq);
      this.smoothedFreq = Math.pow(2, logPrev + alpha * (logNext - logPrev));
    }

    return {
      frequency: this.smoothedFreq,
      rawFrequency: rawFreq,
      rms,
      clarity,
    };
  }

  private handleSilence(nowMs: number): void {
    // Reset smoothing memory after a brief pause so the next note starts crisp
    if (nowMs - this.lastVoicedAt > 140) {
      this.medianWindow = [];
      this.smoothedFreq = null;
    }
  }
}
