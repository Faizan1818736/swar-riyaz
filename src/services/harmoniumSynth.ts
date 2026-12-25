import { audioEngine } from '../audio/audioEngine';

interface ReedVoice {
  ctx: AudioContext;
  oscillators: OscillatorNode[];
  envGain: GainNode;
  cleanupNodes: AudioNode[];
  releaseTimer: number | null;
  stopping: boolean;
}

/**
 * Offline-ready Web Audio API Harmonium / reed synthesizer.
 * Uses 2 lightly detuned sawtooth oscillators + 1 warm triangle oscillator routed
 * through a gentle lowpass filter (~1800-2200 Hz) with smooth click-free ADSR envelopes.
 * Supports polyphonic/rapid notes, Hold mode, and clean global teardown.
 */
class HarmoniumSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private volume = 0.45;
  private activeVoices = new Map<number, ReedVoice>();
  private cleanupListenersBound = false;

  private bindGlobalSafetyListeners(): void {
    if (this.cleanupListenersBound || typeof window === 'undefined') return;
    this.cleanupListenersBound = true;

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        this.stopAll();
      }
    };
    const handleBlur = () => {
      this.stopAll();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('pagehide', handleBlur);
  }

  private async ensureMaster(): Promise<{ ctx: AudioContext; master: GainNode }> {
    this.bindGlobalSafetyListeners();
    const ctx = await audioEngine.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }

    if (this.ctx !== ctx || !this.masterGain) {
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.setValueAtTime(this.computeMasterGain(), ctx.currentTime);
      master.connect(ctx.destination);
      this.masterGain = master;
    }

    return { ctx: this.ctx, master: this.masterGain };
  }

  private computeMasterGain(): number {
    // Balanced headroom so simultaneous keys never clip alongside the tanpura drone
    return Math.max(0, Math.min(1, this.volume)) * 0.34;
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.computeMasterGain(),
        this.ctx.currentTime,
        0.03
      );
    }
  }

  public async noteOn(keyId: number, frequency: number): Promise<void> {
    if (!Number.isFinite(frequency) || frequency <= 0) return;

    // Retrigger cleanly if same key is already sounding
    if (this.activeVoices.has(keyId)) {
      this.noteOff(keyId);
    }

    const { ctx, master } = await this.ensureMaster();
    // Bail out if another stopAll cancelled before resume settled? Safe: just create fresh voice
    const now = ctx.currentTime + 0.005;

    // 2 lightly detuned sawtooth reeds + 1 warm triangle body
    const reedA = ctx.createOscillator();
    reedA.type = 'sawtooth';
    reedA.frequency.setValueAtTime(frequency, now);
    reedA.detune.setValueAtTime(-4.5, now);

    const reedB = ctx.createOscillator();
    reedB.type = 'sawtooth';
    reedB.frequency.setValueAtTime(frequency, now);
    reedB.detune.setValueAtTime(4.5, now);

    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(frequency, now);

    const gA = ctx.createGain();
    gA.gain.value = 0.22;
    const gB = ctx.createGain();
    gB.gain.value = 0.22;
    const gBody = ctx.createGain();
    gBody.gain.value = 0.56;

    // Gentle lowpass filter around ~1800-2200 Hz (scales softly with pitch)
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const cutoff = Math.min(2200, Math.max(1750, frequency * 4.6));
    filter.frequency.setValueAtTime(cutoff, now);
    filter.Q.value = 0.85;

    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0.0001, now);
    envGain.gain.linearRampToValueAtTime(1.0, now + 0.028);

    reedA.connect(gA);
    reedB.connect(gB);
    body.connect(gBody);
    gA.connect(filter);
    gB.connect(filter);
    gBody.connect(filter);
    filter.connect(envGain);
    envGain.connect(master);

    reedA.start(now);
    reedB.start(now);
    body.start(now);

    const voice: ReedVoice = {
      ctx,
      oscillators: [reedA, reedB, body],
      envGain,
      cleanupNodes: [reedA, reedB, body, gA, gB, gBody, filter, envGain],
      releaseTimer: null,
      stopping: false,
    };

    this.activeVoices.set(keyId, voice);
  }

  public noteOff(keyId: number, releaseSec = 0.14): void {
    const voice = this.activeVoices.get(keyId);
    if (!voice || voice.stopping) return;
    voice.stopping = true;
    this.activeVoices.delete(keyId);

    if (voice.releaseTimer !== null) {
      window.clearTimeout(voice.releaseTimer);
      voice.releaseTimer = null;
    }

    try {
      const now = voice.ctx.currentTime;
      const safeRelease = Math.max(0.03, releaseSec);
      voice.envGain.gain.cancelScheduledValues(now);
      voice.envGain.gain.setValueAtTime(Math.max(0.0001, voice.envGain.gain.value), now);
      voice.envGain.gain.exponentialRampToValueAtTime(0.0001, now + safeRelease);

      const stopAt = now + safeRelease + 0.025;
      voice.oscillators.forEach((osc) => {
        try {
          osc.stop(stopAt);
        } catch {
          // Already stopped
        }
      });

      voice.releaseTimer = window.setTimeout(() => {
        voice.cleanupNodes.forEach((node) => {
          try {
            node.disconnect();
          } catch {
            // Already disconnected
          }
        });
      }, Math.ceil((safeRelease + 0.06) * 1000));
    } catch {
      voice.cleanupNodes.forEach((node) => {
        try {
          node.disconnect();
        } catch {
          // Ignore
        }
      });
    }
  }

  public stopAll(releaseSec = 0.06): void {
    const keys = Array.from(this.activeVoices.keys());
    for (const keyId of keys) {
      this.noteOff(keyId, releaseSec);
    }
  }
}

export const harmoniumSynth = new HarmoniumSynth();
