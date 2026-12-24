import type { TanpuraPattern } from '../types';

/**
 * Warm, looping Web Audio API Tanpura drone synthesizer.
 * Cycles smoothly across 4 plucked strings:
 * - Sa-Pa-Sa: Mandra Pa (or Ni), Madhya Sa, Madhya Sa (subtle chorus), Mandra Sa
 * - Sa-Ma-Sa: Mandra Ma, Madhya Sa, Madhya Sa (subtle chorus), Mandra Sa
 * Includes gentle jawari-inspired harmonic warmth via waveshaping and sweeping lowpass filters.
 */
export class TanpuraSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private waveshaper: WaveShaperNode | null = null;
  private timerId: number | null = null;
  private active = false;
  private stepIndex = 0;
  private saFreq = 138.59; // default C#3
  private pattern: TanpuraPattern = 'sa-pa-sa';
  private volume = 0.45;
  private activeNodes: Set<AudioNode> = new Set();

  private createJawariCurve(): Float32Array<ArrayBuffer> {
    const samples = 512;
    const buffer = new ArrayBuffer(samples * 4);
    const curve = new Float32Array(buffer);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      // Subtle asymmetric warmth reminiscent of a silk thread (jawari) on a curved bridge
      curve[i] = Math.tanh(x * 1.45) + 0.04 * x * x;
    }
    return curve;
  }

  private ensureGraph(ctx: AudioContext): void {
    if (this.ctx === ctx && this.masterGain && this.waveshaper) return;

    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.setValueAtTime(this.volume * 0.55, ctx.currentTime);

    // Subtle warm body EQ
    const bodyLow = ctx.createBiquadFilter();
    bodyLow.type = 'lowshelf';
    bodyLow.frequency.value = 180;
    bodyLow.gain.value = 3.5;

    const airSoft = ctx.createBiquadFilter();
    airSoft.type = 'lowpass';
    airSoft.frequency.value = 2600;
    airSoft.Q.value = 0.6;

    const shaper = ctx.createWaveShaper();
    shaper.curve = this.createJawariCurve();
    shaper.oversample = '2x';

    shaper.connect(bodyLow);
    bodyLow.connect(airSoft);
    airSoft.connect(master);
    master.connect(ctx.destination);

    this.waveshaper = shaper;
    this.masterGain = master;
  }

  public start(ctx: AudioContext, saFreq: number, pattern: TanpuraPattern, volume: number): void {
    this.saFreq = saFreq;
    this.pattern = pattern;
    this.volume = volume;
    this.ensureGraph(ctx);

    if (this.active) {
      this.setVolume(volume);
      return;
    }

    this.active = true;
    this.stepIndex = 0;

    if (this.masterGain && this.ctx) {
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.setValueAtTime(0.0001, this.ctx.currentTime);
      this.masterGain.gain.exponentialRampToValueAtTime(
        Math.max(0.0001, this.volume * 0.55),
        this.ctx.currentTime + 0.18
      );
    }

    // Pluck immediately and then every ~1.25s for a meditative 4-string (~5s) cycle
    this.pluckNext();
    this.timerId = window.setInterval(() => {
      if (this.active) this.pluckNext();
    }, 1250);
  }

  public stop(): void {
    this.active = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }

    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(Math.max(0.0001, this.masterGain.gain.value), now);
      this.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
    }
  }

  public isRunning(): boolean {
    return this.active;
  }

  public updateConfig(saFreq: number, pattern: TanpuraPattern): void {
    this.saFreq = saFreq;
    this.pattern = pattern;
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.ctx && this.masterGain && this.active) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(Math.max(0.0001, this.volume * 0.55), now, 0.06);
    }
  }

  private getStringSequence(): Array<{ freq: number; gain: number; duration: number }> {
    const sa = this.saFreq;
    const firstRatio = this.pattern === 'sa-pa-sa' ? 0.75 : 2 / 3; // Mandra Pa or Mandra Ma
    return [
      { freq: sa * firstRatio, gain: 0.34, duration: 4.8 }, // String 1: Pa / Ma
      { freq: sa, gain: 0.42, duration: 5.0 }, // String 2: Madhya Sa
      { freq: sa * 1.0012, gain: 0.38, duration: 5.0 }, // String 3: Madhya Sa (shimmer)
      { freq: sa * 0.5, gain: 0.5, duration: 5.6 }, // String 4: Kharaj Mandra Sa
    ];
  }

  private pluckNext(): void {
    if (!this.ctx || !this.waveshaper || !this.active) return;

    const seq = this.getStringSequence();
    const note = seq[this.stepIndex % seq.length];
    this.stepIndex++;

    const now = this.ctx.currentTime + 0.02;
    const duration = note.duration;

    // Harmonic sawtooth (string overtones) + triangle (warm fundamental)
    const oscSaw = this.ctx.createOscillator();
    oscSaw.type = 'sawtooth';
    oscSaw.frequency.setValueAtTime(note.freq, now);

    const oscTri = this.ctx.createOscillator();
    oscTri.type = 'triangle';
    oscTri.frequency.setValueAtTime(note.freq, now);

    // Subtle fifth/octave overtone bloom for classic tanpura sheen
    const oscHarm = this.ctx.createOscillator();
    oscHarm.type = 'sine';
    oscHarm.frequency.setValueAtTime(note.freq * 2, now);

    const sawGain = this.ctx.createGain();
    sawGain.gain.setValueAtTime(0.28, now);

    const triGain = this.ctx.createGain();
    triGain.gain.setValueAtTime(0.62, now);

    const harmGain = this.ctx.createGain();
    harmGain.gain.setValueAtTime(0.001, now);
    harmGain.gain.linearRampToValueAtTime(0.14, now + 0.7);
    harmGain.gain.exponentialRampToValueAtTime(0.001, now + duration * 0.9);

    // Sweeping resonant filter mimics opening jawari overtone bloom
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const baseCut = Math.min(2400, Math.max(420, note.freq * 3.8));
    filter.frequency.setValueAtTime(baseCut * 0.85, now);
    filter.frequency.exponentialRampToValueAtTime(baseCut * 2.1, now + 0.45);
    filter.frequency.exponentialRampToValueAtTime(baseCut * 0.7, now + duration);
    filter.Q.value = 1.6;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(note.gain, now + 0.14);
    env.gain.exponentialRampToValueAtTime(note.gain * 0.55, now + 1.4);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    oscSaw.connect(sawGain);
    oscTri.connect(triGain);
    oscHarm.connect(harmGain);

    sawGain.connect(filter);
    triGain.connect(filter);
    harmGain.connect(filter);
    filter.connect(env);
    env.connect(this.waveshaper);

    oscSaw.start(now);
    oscTri.start(now);
    oscHarm.start(now);

    const stopAt = now + duration + 0.08;
    oscSaw.stop(stopAt);
    oscTri.stop(stopAt);
    oscHarm.stop(stopAt);

    this.activeNodes.add(env);
    oscSaw.onended = () => {
      this.activeNodes.delete(env);
      oscSaw.disconnect();
      oscTri.disconnect();
      oscHarm.disconnect();
      sawGain.disconnect();
      triGain.disconnect();
      harmGain.disconnect();
      filter.disconnect();
      env.disconnect();
    };
  }
}
