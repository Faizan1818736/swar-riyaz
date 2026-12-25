import { audioEngine } from '../audio/audioEngine';

export type SongAudioMode = 'full' | 'low' | 'karaoke' | 'muted';

const MIC_SYNC_OFFSET_KEY = 'vocalab_mic_sync_offset_ms';

// Strict per-element WeakMap cache so createMediaElementSource is NEVER called twice
// on the same HTMLMediaElement (avoids InvalidStateError on re-render or song switch).
const mediaSourceCache = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
const roomImpulseCache = new WeakMap<AudioContext, AudioBuffer>();

export function getOrCreateMediaElementSource(
  ctx: AudioContext,
  el: HTMLMediaElement
): MediaElementAudioSourceNode {
  const existing = mediaSourceCache.get(el);
  if (existing && existing.context === ctx) {
    return existing;
  }
  const src = ctx.createMediaElementSource(el);
  mediaSourceCache.set(el, src);
  return src;
}

export function loadMicSyncOffsetMs(): number {
  try {
    const raw = window.localStorage.getItem(MIC_SYNC_OFFSET_KEY);
    if (raw === null) return 0;
    const val = parseInt(raw, 10);
    if (Number.isFinite(val)) {
      return Math.max(-200, Math.min(200, val));
    }
  } catch {
    // Ignore storage errors
  }
  return 0;
}

export function saveMicSyncOffsetMs(ms: number): void {
  try {
    const clamped = Math.max(-200, Math.min(200, Math.round(ms)));
    window.localStorage.setItem(MIC_SYNC_OFFSET_KEY, String(clamped));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Deterministic lightweight procedural room impulse response (~0.48s) cached per AudioContext.
 */
function getWarmRoomImpulse(ctx: AudioContext): AudioBuffer {
  const cached = roomImpulseCache.get(ctx);
  if (cached) return cached;

  const sampleRate = ctx.sampleRate;
  const durationSec = 0.48;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let seed = 2477 + ch * 6131;
    let lpState = 0;
    for (let i = 0; i < length; i++) {
      seed = (seed * 16807) % 2147483647;
      const white = (seed / 2147483647) * 2 - 1;
      const t = i / length;
      const env = Math.pow(1 - t, 3.0) * (1 - Math.exp(-i / (sampleRate * 0.006)));
      lpState += 0.25 * (white - lpState);
      data[i] = lpState * env * 0.6;
    }
  }

  roomImpulseCache.set(ctx, buffer);
  return buffer;
}

/**
 * Routes a song <audio> element through parallel clean (direct) and stereo Karaoke
 * vocal-reduction paths so switching between Full / Low / Karaoke / Muted is instant,
 * click-free, and keeps bass intact.
 */
export class SongAudioGraph {
  private source: MediaElementAudioSourceNode;
  private directHp: BiquadFilterNode;
  private directLp: BiquadFilterNode;
  private directGain: GainNode;

  private splitter: ChannelSplitterNode;
  private leftGain: GainNode;
  private rightInvert: GainNode;
  private sideSum: GainNode;
  private karaokeHp: BiquadFilterNode;
  private karaokeBass: BiquadFilterNode;
  private bassLp: BiquadFilterNode;
  private bassKeepGain: GainNode;
  private karaokeGain: GainNode;

  private outGain: GainNode;
  private ctx: AudioContext;

  constructor(ctx: AudioContext, el: HTMLMediaElement) {
    this.ctx = ctx;
    this.source = getOrCreateMediaElementSource(ctx, el);

    // Output bus
    this.outGain = ctx.createGain();
    this.outGain.gain.value = 1;
    this.outGain.connect(ctx.destination);

    // 1. Clean Direct path (Full / Low) with optional 300-3400Hz bandpass vocal filter
    this.directHp = ctx.createBiquadFilter();
    this.directHp.type = 'highpass';
    this.directHp.frequency.value = 10;
    this.directHp.Q.value = 0.707;

    this.directLp = ctx.createBiquadFilter();
    this.directLp.type = 'lowpass';
    this.directLp.frequency.value = 20000;
    this.directLp.Q.value = 0.707;

    this.directGain = ctx.createGain();
    this.directGain.gain.value = 1;

    this.source.connect(this.directHp);
    this.directHp.connect(this.directLp);
    this.directLp.connect(this.directGain);
    this.directGain.connect(this.outGain);

    // 2. Stereo center-channel Karaoke vocal-reduction path:
    //    L - R removes center-panned lead vocals while preserving wide instruments,
    //    plus a soft low-passed bass bypass (< 140 Hz) and gentle low-shelf boost so bass stays warm.
    this.splitter = ctx.createChannelSplitter(2);
    this.leftGain = ctx.createGain();
    this.leftGain.gain.value = 1;
    this.rightInvert = ctx.createGain();
    this.rightInvert.gain.value = -1;
    this.sideSum = ctx.createGain();
    this.sideSum.gain.value = 0.92;

    this.karaokeHp = ctx.createBiquadFilter();
    this.karaokeHp.type = 'highpass';
    this.karaokeHp.frequency.value = 120;
    this.karaokeHp.Q.value = 0.7;

    this.karaokeBass = ctx.createBiquadFilter();
    this.karaokeBass.type = 'lowshelf';
    this.karaokeBass.frequency.value = 190;
    this.karaokeBass.gain.value = 4.0;

    this.bassLp = ctx.createBiquadFilter();
    this.bassLp.type = 'lowpass';
    this.bassLp.frequency.value = 140;
    this.bassLp.Q.value = 0.7;
    this.bassKeepGain = ctx.createGain();
    this.bassKeepGain.gain.value = 0.55;

    this.karaokeGain = ctx.createGain();
    this.karaokeGain.gain.value = 0;

    this.source.connect(this.splitter);
    this.splitter.connect(this.leftGain, 0);
    this.splitter.connect(this.rightInvert, 1);
    this.leftGain.connect(this.sideSum);
    this.rightInvert.connect(this.sideSum);
    this.sideSum.connect(this.karaokeHp);
    this.karaokeHp.connect(this.karaokeBass);
    this.karaokeBass.connect(this.karaokeGain);

    this.source.connect(this.bassLp);
    this.bassLp.connect(this.bassKeepGain);
    this.bassKeepGain.connect(this.karaokeGain);

    this.karaokeGain.connect(this.outGain);
  }

  public applySettings(opts: {
    mode: SongAudioMode;
    volume: number;
    vocalFilterOn: boolean;
    /** Force clean direct path (e.g., when playing a dedicated instrumental stem) */
    bypassKaraokeCut?: boolean;
  }): void {
    const now = this.ctx.currentTime;
    const vol = Math.max(0, Math.min(1.5, opts.volume));
    this.outGain.gain.setTargetAtTime(vol, now, 0.02);

    const useKaraoke = opts.mode === 'karaoke' && !opts.bypassKaraokeCut;
    let directTarget = 0;
    let karaokeTarget = 0;

    if (opts.mode === 'full') directTarget = 1;
    else if (opts.mode === 'low') directTarget = 0.25;
    else if (opts.mode === 'karaoke') {
      if (useKaraoke) karaokeTarget = 1;
      else directTarget = 1;
    } else {
      // 'muted' keeps audio element playing silently so bricks/lyrics/scoring stay synced
      directTarget = 0;
      karaokeTarget = 0;
    }

    this.directGain.gain.setTargetAtTime(directTarget, now, 0.025);
    this.karaokeGain.gain.setTargetAtTime(karaokeTarget, now, 0.025);

    this.directHp.frequency.setTargetAtTime(opts.vocalFilterOn && !useKaraoke ? 300 : 10, now, 0.03);
    this.directLp.frequency.setTargetAtTime(opts.vocalFilterOn && !useKaraoke ? 3400 : 20000, now, 0.03);
  }

  public disconnect(): void {
    // Disconnect downstream nodes without throwing; source remains cached in WeakMap
    const nodes: AudioNode[] = [
      this.directHp,
      this.directLp,
      this.directGain,
      this.splitter,
      this.leftGain,
      this.rightInvert,
      this.sideSum,
      this.karaokeHp,
      this.karaokeBass,
      this.bassLp,
      this.bassKeepGain,
      this.karaokeGain,
      this.outGain,
    ];
    try {
      this.source.disconnect(this.directHp);
    } catch {
      // Ignore
    }
    try {
      this.source.disconnect(this.splitter);
    } catch {
      // Ignore
    }
    try {
      this.source.disconnect(this.bassLp);
    } catch {
      // Ignore
    }
    for (const n of nodes) {
      try {
        n.disconnect();
      } catch {
        // Ignore
      }
    }
  }
}

/**
 * Ultra-gentle, soft muted sine+triangle pitch guide following the active target brick
 * so singers can hold pitch even while the song is muted.
 */
export class BrickGuideSynth {
  private ctx: AudioContext | null = null;
  private sineOsc: OscillatorNode | null = null;
  private triOsc: OscillatorNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private envGain: GainNode | null = null;
  private activeFreq: number | null = null;
  private targetLevel = 0.09;

  private ensureNodes(): AudioContext | null {
    const ctx = audioEngine.ctx;
    if (!ctx || ctx.state !== 'running') return null;

    if (this.ctx === ctx && this.envGain && this.sineOsc && this.triOsc) {
      return ctx;
    }

    this.dispose();
    this.ctx = ctx;

    const sine = ctx.createOscillator();
    sine.type = 'sine';
    sine.frequency.value = 220;

    const tri = ctx.createOscillator();
    tri.type = 'triangle';
    tri.frequency.value = 220;

    const triMix = ctx.createGain();
    triMix.gain.value = 0.28;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 880;
    filter.Q.value = 0.6;

    const env = ctx.createGain();
    env.gain.value = 0;

    sine.connect(filter);
    tri.connect(triMix);
    triMix.connect(filter);
    filter.connect(env);
    env.connect(ctx.destination);

    sine.start();
    tri.start();

    this.sineOsc = sine;
    this.triOsc = tri;
    this.filter = filter;
    this.envGain = env;
    this.activeFreq = null;
    return ctx;
  }

  public setFrequency(freq: number | null): void {
    if (freq === null || !Number.isFinite(freq) || freq < 50) {
      if (this.activeFreq !== null && this.ctx && this.envGain) {
        this.activeFreq = null;
        this.envGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      }
      return;
    }

    const ctx = this.ensureNodes();
    if (!ctx || !this.sineOsc || !this.triOsc || !this.envGain) return;

    const now = ctx.currentTime;
    const isFresh = this.activeFreq === null;
    this.activeFreq = freq;

    if (isFresh) {
      this.sineOsc.frequency.setValueAtTime(freq, now);
      this.triOsc.frequency.setValueAtTime(freq, now);
    } else {
      this.sineOsc.frequency.setTargetAtTime(freq, now, 0.018);
      this.triOsc.frequency.setTargetAtTime(freq, now, 0.018);
    }

    this.envGain.gain.setTargetAtTime(this.targetLevel, now, 0.03);
  }

  public silence(): void {
    this.setFrequency(null);
  }

  public dispose(): void {
    if (this.sineOsc) {
      try {
        this.sineOsc.stop();
        this.sineOsc.disconnect();
      } catch {
        // Ignore
      }
      this.sineOsc = null;
    }
    if (this.triOsc) {
      try {
        this.triOsc.stop();
        this.triOsc.disconnect();
      } catch {
        // Ignore
      }
      this.triOsc = null;
    }
    if (this.filter) {
      try {
        this.filter.disconnect();
      } catch {
        // Ignore
      }
      this.filter = null;
    }
    if (this.envGain) {
      try {
        this.envGain.disconnect();
      } catch {
        // Ignore
      }
      this.envGain = null;
    }
    this.activeFreq = null;
    this.ctx = null;
  }
}

/**
 * Studio Polish playback chain for recorded voice takes:
 * 85 Hz gentle highpass + mild DynamicsCompressor + ~16% warm procedural room reverb.
 */
export class VoicePolishChain {
  private ctx: AudioContext;
  private source: MediaElementAudioSourceNode;
  private dryBypassGain: GainNode;

  private hp: BiquadFilterNode;
  private comp: DynamicsCompressorNode;
  private polishDry: GainNode;
  private polishWet: GainNode;
  private convolver: ConvolverNode;

  private outGain: GainNode;

  constructor(ctx: AudioContext, el: HTMLMediaElement) {
    this.ctx = ctx;
    this.source = getOrCreateMediaElementSource(ctx, el);

    this.outGain = ctx.createGain();
    this.outGain.gain.value = 1;
    this.outGain.connect(ctx.destination);

    // Raw bypass path
    this.dryBypassGain = ctx.createGain();
    this.dryBypassGain.gain.value = 0;
    this.source.connect(this.dryBypassGain);
    this.dryBypassGain.connect(this.outGain);

    // Polished path: 85Hz HPF -> gentle compressor -> 84% dry / 16% room reverb
    this.hp = ctx.createBiquadFilter();
    this.hp.type = 'highpass';
    this.hp.frequency.value = 85;
    this.hp.Q.value = 0.707;

    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -20;
    this.comp.knee.value = 12;
    this.comp.ratio.value = 3;
    this.comp.attack.value = 0.01;
    this.comp.release.value = 0.16;

    this.polishDry = ctx.createGain();
    this.polishDry.gain.value = 0.84;

    this.convolver = ctx.createConvolver();
    this.convolver.buffer = getWarmRoomImpulse(ctx);

    this.polishWet = ctx.createGain();
    this.polishWet.gain.value = 0.16;

    this.source.connect(this.hp);
    this.hp.connect(this.comp);
    this.comp.connect(this.polishDry);
    this.comp.connect(this.convolver);
    this.convolver.connect(this.polishWet);
    this.polishDry.connect(this.outGain);
    this.polishWet.connect(this.outGain);
  }

  public applySettings(opts: { polishEnabled: boolean; volume: number }): void {
    const now = this.ctx.currentTime;
    const vol = Math.max(0, Math.min(1.5, opts.volume));
    this.outGain.gain.setTargetAtTime(vol, now, 0.02);

    if (opts.polishEnabled) {
      this.dryBypassGain.gain.setTargetAtTime(0, now, 0.025);
      this.polishDry.gain.setTargetAtTime(0.84, now, 0.025);
      this.polishWet.gain.setTargetAtTime(0.16, now, 0.025);
    } else {
      this.dryBypassGain.gain.setTargetAtTime(1, now, 0.025);
      this.polishDry.gain.setTargetAtTime(0, now, 0.025);
      this.polishWet.gain.setTargetAtTime(0, now, 0.025);
    }
  }

  public disconnect(): void {
    try {
      this.source.disconnect(this.dryBypassGain);
    } catch {
      // Ignore
    }
    try {
      this.source.disconnect(this.hp);
    } catch {
      // Ignore
    }
    const nodes: AudioNode[] = [
      this.dryBypassGain,
      this.hp,
      this.comp,
      this.polishDry,
      this.convolver,
      this.polishWet,
      this.outGain,
    ];
    for (const n of nodes) {
      try {
        n.disconnect();
      } catch {
        // Ignore
      }
    }
  }
}

/**
 * Plays a crisp, subtle count-in woodblock click (higher pitch on "1").
 */
export async function playCountInClick(isFinalBeat: boolean): Promise<void> {
  try {
    const ctx = await audioEngine.ensureContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isFinalBeat ? 980 : 660, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(isFinalBeat ? 0.22 : 0.14, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  } catch {
    // Ignore audio context failures
  }
}
