import { audioEngine } from '../audio/audioEngine';

export type HarmoniumTone = 'warm' | 'deep' | 'bright';

const HARMONIUM_TONE_KEY = 'vocalab_harmonium_tone_v1';

export function loadHarmoniumTone(): HarmoniumTone {
  try {
    const raw = window.localStorage.getItem(HARMONIUM_TONE_KEY);
    if (raw === 'warm' || raw === 'deep' || raw === 'bright') return raw;
  } catch {
    // Ignore storage access errors
  }
  return 'warm';
}

export function saveHarmoniumTone(tone: HarmoniumTone): void {
  try {
    window.localStorage.setItem(HARMONIUM_TONE_KEY, tone);
  } catch {
    // Ignore storage quota/access errors
  }
}

interface ToneProfile {
  lowShelfDb: number;
  midBodyDb: number;
  presenceDb: number;
  lowpassHz: number;
  subWeight: number;
  detuneCents: number;
}

const TONE_PROFILES: Record<HarmoniumTone, ToneProfile> = {
  warm: {
    lowShelfDb: 3.0,
    midBodyDb: 3.5,
    presenceDb: 1.5,
    lowpassHz: 2100,
    subWeight: 0.08,
    detuneCents: 3.5,
  },
  deep: {
    lowShelfDb: 5.5,
    midBodyDb: 4.5,
    presenceDb: -0.5,
    lowpassHz: 1450,
    subWeight: 0.22,
    detuneCents: 3.0,
  },
  bright: {
    lowShelfDb: 1.5,
    midBodyDb: 2.5,
    presenceDb: 3.2,
    lowpassHz: 2950,
    subWeight: 0.0,
    detuneCents: 4.0,
  },
};

interface ReedVoice {
  ctx: AudioContext;
  oscillators: OscillatorNode[];
  envGain: GainNode;
  cleanupNodes: AudioNode[];
  releaseTimer: number | null;
  stopping: boolean;
}

/**
 * Generates a warm 16-harmonic free-reed PeriodicWave with dispersed phases
 * and smooth high-end rolloff so sustained chords sound woody instead of buzzy.
 */
function buildFreeReedWave(ctx: AudioContext, tone: HarmoniumTone): PeriodicWave {
  const harmonics = 16;
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);

  const rolloffExp = tone === 'deep' ? 1.85 : tone === 'bright' ? 1.32 : 1.55;
  for (let n = 1; n <= harmonics; n++) {
    // Free-reed spectrum: strong fundamental & lower formants, smooth rolloff above 5th harmonic
    const baseAmp = 1 / Math.pow(n, rolloffExp);
    const evenTame = n % 2 === 0 ? 0.88 : 1.0;
    const bodyBoost = n === 2 ? 1.15 : n === 3 ? 1.08 : 1.0;
    const amp = baseAmp * evenTame * bodyBoost;
    // Deterministic dispersed phase to avoid spiky peak factor
    const phase = n * 1.17 + (n * n) * 0.23;
    real[n] = amp * Math.cos(phase);
    imag[n] = amp * Math.sin(phase);
  }

  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

/**
 * Synthesizes a compact, warm wooden-room impulse response (~0.55s) cached per AudioContext
 * for zero-download offline ambience.
 */
function createRoomImpulse(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const durationSec = 0.55;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let seed = 1337 + ch * 7919;
    let lpState = 0;
    for (let i = 0; i < length; i++) {
      // Deterministic PRNG for consistent warm tail
      seed = (seed * 16807) % 2147483647;
      const white = (seed / 2147483647) * 2 - 1;
      const t = i / length;
      const env = Math.pow(1 - t, 2.8) * (1 - Math.exp(-i / (sampleRate * 0.008)));
      // Simple one-pole lowpass so the room sounds soft and woody
      lpState += 0.22 * (white - lpState);
      data[i] = lpState * env * 0.65;
    }
  }

  return buffer;
}

/**
 * Offline-ready Web Audio API multi-stop free-reed Harmonium synthesizer.
 * Features custom 16-harmonic PeriodicWave reeds, ±3.5¢ twin beating, wooden-cabinet
 * formant EQ, soft bellows envelope + 0.35 Hz breathing LFO, cached procedural
 * room reverb (~15% wet), and a master DynamicsCompressorNode limiter.
 */
class HarmoniumSynth {
  private ctx: AudioContext | null = null;
  private busInput: GainNode | null = null;
  private lowShelf: BiquadFilterNode | null = null;
  private midBody: BiquadFilterNode | null = null;
  private presence: BiquadFilterNode | null = null;
  private lowpass: BiquadFilterNode | null = null;
  private masterGain: GainNode | null = null;
  private reverbBuffer: AudioBuffer | null = null;
  private waveCache = new Map<HarmoniumTone, PeriodicWave>();
  private tone: HarmoniumTone = loadHarmoniumTone();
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

  private getWave(ctx: AudioContext, tone: HarmoniumTone): PeriodicWave {
    const cached = this.waveCache.get(tone);
    if (cached) return cached;
    const wave = buildFreeReedWave(ctx, tone);
    this.waveCache.set(tone, wave);
    return wave;
  }

  private applyToneProfile(ctx: AudioContext, tone: HarmoniumTone): void {
    const profile = TONE_PROFILES[tone];
    const now = ctx.currentTime;
    this.lowShelf?.gain.setTargetAtTime(profile.lowShelfDb, now, 0.04);
    this.midBody?.gain.setTargetAtTime(profile.midBodyDb, now, 0.04);
    this.presence?.gain.setTargetAtTime(profile.presenceDb, now, 0.04);
    this.lowpass?.frequency.setTargetAtTime(profile.lowpassHz, now, 0.04);
  }

  private async ensureMaster(): Promise<{ ctx: AudioContext; input: GainNode }> {
    this.bindGlobalSafetyListeners();
    const ctx = await audioEngine.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }

    if (this.ctx !== ctx || !this.busInput || !this.masterGain) {
      this.ctx = ctx;
      this.waveCache.clear();
      this.reverbBuffer = null;

      const profile = TONE_PROFILES[this.tone];

      // Shared voice input -> wooden-cabinet formant EQ chain
      const busInput = ctx.createGain();
      busInput.gain.setValueAtTime(1.0, ctx.currentTime);

      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.setValueAtTime(75, ctx.currentTime);
      highpass.Q.setValueAtTime(0.7, ctx.currentTime);

      const lowShelf = ctx.createBiquadFilter();
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.setValueAtTime(200, ctx.currentTime);
      lowShelf.gain.setValueAtTime(profile.lowShelfDb, ctx.currentTime);

      const midBody = ctx.createBiquadFilter();
      midBody.type = 'peaking';
      midBody.frequency.setValueAtTime(460, ctx.currentTime);
      midBody.Q.setValueAtTime(1.4, ctx.currentTime);
      midBody.gain.setValueAtTime(profile.midBodyDb, ctx.currentTime);

      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.setValueAtTime(1150, ctx.currentTime);
      presence.Q.setValueAtTime(1.1, ctx.currentTime);
      presence.gain.setValueAtTime(profile.presenceDb, ctx.currentTime);

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.setValueAtTime(profile.lowpassHz, ctx.currentTime);
      lowpass.Q.setValueAtTime(0.65, ctx.currentTime);

      // Dry (~85%) + procedural room reverb (~15% wet)
      const dryGain = ctx.createGain();
      dryGain.gain.setValueAtTime(0.85, ctx.currentTime);

      const wetGain = ctx.createGain();
      wetGain.gain.setValueAtTime(0.15, ctx.currentTime);

      const convolver = ctx.createConvolver();
      this.reverbBuffer = createRoomImpulse(ctx);
      convolver.buffer = this.reverbBuffer;

      // Master compressor/limiter so chords never clip
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.setValueAtTime(-10, ctx.currentTime);
      limiter.knee.setValueAtTime(12, ctx.currentTime);
      limiter.ratio.setValueAtTime(6, ctx.currentTime);
      limiter.attack.setValueAtTime(0.008, ctx.currentTime);
      limiter.release.setValueAtTime(0.14, ctx.currentTime);

      const master = ctx.createGain();
      master.gain.setValueAtTime(this.computeMasterGain(), ctx.currentTime);

      busInput.connect(highpass);
      highpass.connect(lowShelf);
      lowShelf.connect(midBody);
      midBody.connect(presence);
      presence.connect(lowpass);

      lowpass.connect(dryGain);
      dryGain.connect(limiter);

      lowpass.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(limiter);

      limiter.connect(master);
      master.connect(ctx.destination);

      this.busInput = busInput;
      this.lowShelf = lowShelf;
      this.midBody = midBody;
      this.presence = presence;
      this.lowpass = lowpass;
      this.masterGain = master;
    }

    return { ctx: this.ctx, input: this.busInput };
  }

  private computeMasterGain(): number {
    // Balanced headroom so simultaneous keys never clip alongside the background drone
    return Math.max(0, Math.min(1, this.volume)) * 0.42;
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

  public setTone(tone: HarmoniumTone): void {
    this.tone = tone;
    saveHarmoniumTone(tone);
    if (this.ctx) {
      this.applyToneProfile(this.ctx, tone);
    }
  }

  public getTone(): HarmoniumTone {
    return this.tone;
  }

  public async noteOn(keyId: number, frequency: number): Promise<void> {
    if (!Number.isFinite(frequency) || frequency <= 0) return;

    // Retrigger cleanly if same key is already sounding
    if (this.activeVoices.has(keyId)) {
      this.noteOff(keyId, 0.05);
    }

    const { ctx, input } = await this.ensureMaster();
    const now = ctx.currentTime + 0.005;
    const profile = TONE_PROFILES[this.tone];
    const wave = this.getWave(ctx, this.tone);

    // Main 8' free reed + subtly detuned twin reed (±3.5 cents default)
    const reedA = ctx.createOscillator();
    reedA.setPeriodicWave(wave);
    reedA.frequency.setValueAtTime(frequency, now);
    reedA.detune.setValueAtTime(-profile.detuneCents, now);

    const reedB = ctx.createOscillator();
    reedB.setPeriodicWave(wave);
    reedB.frequency.setValueAtTime(frequency, now);
    reedB.detune.setValueAtTime(profile.detuneCents, now);

    const gA = ctx.createGain();
    gA.gain.value = 0.46;
    const gB = ctx.createGain();
    gB.gain.value = 0.46;

    const oscillators: OscillatorNode[] = [reedA, reedB];
    const cleanupNodes: AudioNode[] = [reedA, reedB, gA, gB];

    // Gentle bellows envelope (40ms attack)
    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0.0001, now);
    envGain.gain.linearRampToValueAtTime(0.95, now + 0.04);

    // Subtle dynamic voice lowpass scaling with pitch to soften upper notes
    const voiceLp = ctx.createBiquadFilter();
    voiceLp.type = 'lowpass';
    const dynamicCutoff = Math.min(profile.lowpassHz * 1.15, Math.max(900, frequency * 5.2));
    voiceLp.frequency.setValueAtTime(dynamicCutoff * 0.85, now);
    voiceLp.frequency.linearRampToValueAtTime(dynamicCutoff, now + 0.06);
    voiceLp.Q.setValueAtTime(0.6, now);

    // Subtle 0.35 Hz bellows breathing LFO gently modulating gain
    const breathLfo = ctx.createOscillator();
    breathLfo.type = 'sine';
    breathLfo.frequency.setValueAtTime(0.35, now);
    const breathDepth = ctx.createGain();
    breathDepth.gain.setValueAtTime(0.032, now);
    const breathBias = ctx.createGain();
    breathBias.gain.setValueAtTime(1.0, now);

    breathLfo.connect(breathDepth);
    breathDepth.connect(breathBias.gain);

    reedA.connect(gA);
    reedB.connect(gB);
    gA.connect(voiceLp);
    gB.connect(voiceLp);

    // Optional soft 16' sub-reed warmth for Warm / Deep presets
    if (profile.subWeight > 0) {
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(frequency * 0.5, now);
      const gSub = ctx.createGain();
      gSub.gain.value = profile.subWeight;
      sub.connect(gSub);
      gSub.connect(voiceLp);
      sub.start(now);
      oscillators.push(sub);
      cleanupNodes.push(sub, gSub);
    }

    voiceLp.connect(breathBias);
    breathBias.connect(envGain);
    envGain.connect(input);

    oscillators.push(breathLfo);
    cleanupNodes.push(voiceLp, breathLfo, breathDepth, breathBias, envGain);

    reedA.start(now);
    reedB.start(now);
    breathLfo.start(now);

    const voice: ReedVoice = {
      ctx,
      oscillators,
      envGain,
      cleanupNodes,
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

      const stopAt = now + safeRelease + 0.03;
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
      }, Math.ceil((safeRelease + 0.065) * 1000));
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

  public stopAll(releaseSec = 0.08): void {
    const keys = Array.from(this.activeVoices.keys());
    for (const keyId of keys) {
      this.noteOff(keyId, releaseSec);
    }
  }
}

export const harmoniumSynth = new HarmoniumSynth();
