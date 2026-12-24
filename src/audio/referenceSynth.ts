/**
 * Soft harmonium / reed-like Web Audio API synthesizer for playing target swaras
 * in guided lessons and ear training, plus a subtle wooden metronome click.
 */
export class ReferenceSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private volume = 0.6;
  private muted = false;

  private ensureGraph(ctx: AudioContext): void {
    if (this.ctx === ctx && this.masterGain) return;
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.setValueAtTime(this.muted ? 0 : this.volume * 0.4, ctx.currentTime);
    master.connect(ctx.destination);
    this.masterGain = master;
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.ctx && this.masterGain) {
      const target = this.muted ? 0 : this.volume * 0.4;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.025);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      const target = this.muted ? 0 : this.volume * 0.4;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.025);
    }
  }

  public playNote(
    ctx: AudioContext,
    frequency: number,
    durationSec: number,
    options?: { ignoreMute?: boolean; gainScale?: number }
  ): void {
    this.ensureGraph(ctx);
    if (!this.masterGain) return;

    const useDirect = options?.ignoreMute === true;
    if (!useDirect && (this.muted || this.volume <= 0.001)) return;

    const now = ctx.currentTime + 0.01;
    const attack = Math.min(0.055, durationSec * 0.16);
    const release = Math.min(0.14, durationSec * 0.25);
    const sustainEnd = Math.max(now + attack + 0.02, now + durationSec - release);
    const peakGain = (options?.gainScale ?? 1) * (useDirect ? Math.max(0.28, this.volume * 0.4) : 1);

    // Dual slightly detuned sawtooth oscillators (classic harmonium double-reed shimmer)
    const reedA = ctx.createOscillator();
    reedA.type = 'sawtooth';
    reedA.frequency.setValueAtTime(frequency, now);
    reedA.detune.setValueAtTime(-3.5, now);

    const reedB = ctx.createOscillator();
    reedB.type = 'sawtooth';
    reedB.frequency.setValueAtTime(frequency, now);
    reedB.detune.setValueAtTime(3.5, now);

    // Warm triangle fundamental
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(frequency, now);

    const gA = ctx.createGain();
    gA.gain.value = 0.2;
    const gB = ctx.createGain();
    gB.gain.value = 0.2;
    const gBody = ctx.createGain();
    gBody.gain.value = 0.55;

    // Gentle bellows/reed formant filter
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const cutoff = Math.min(2600, Math.max(900, frequency * 4.2));
    filter.frequency.setValueAtTime(cutoff * 0.9, now);
    filter.frequency.linearRampToValueAtTime(cutoff * 1.12, now + attack + 0.06);
    filter.frequency.linearRampToValueAtTime(cutoff * 0.85, sustainEnd + release);
    filter.Q.value = 0.9;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peakGain, now + attack);
    env.gain.setValueAtTime(peakGain * 0.9, sustainEnd);
    env.gain.exponentialRampToValueAtTime(0.0001, sustainEnd + release);

    reedA.connect(gA);
    reedB.connect(gB);
    body.connect(gBody);
    gA.connect(filter);
    gB.connect(filter);
    gBody.connect(filter);
    filter.connect(env);

    env.connect(useDirect ? ctx.destination : this.masterGain);

    reedA.start(now);
    reedB.start(now);
    body.start(now);

    const stopAt = sustainEnd + release + 0.04;
    reedA.stop(stopAt);
    reedB.stop(stopAt);
    body.stop(stopAt);

    reedA.onended = () => {
      reedA.disconnect();
      reedB.disconnect();
      body.disconnect();
      gA.disconnect();
      gB.disconnect();
      gBody.disconnect();
      filter.disconnect();
      env.disconnect();
    };
  }

  public playMetronomeClick(ctx: AudioContext, isAccent = false): void {
    const now = ctx.currentTime + 0.005;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isAccent ? 1120 : 840, now);
    osc.frequency.exponentialRampToValueAtTime(isAccent ? 420 : 340, now + 0.032);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(isAccent ? 0.24 : 0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  public playSuccessChime(ctx: AudioContext): void {
    const now = ctx.currentTime + 0.01;
    const freqs = [523.25, 659.25, 783.99];
    freqs.forEach((f, idx) => {
      const start = now + idx * 0.065;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, start);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.36);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.4);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
    });
  }
}
