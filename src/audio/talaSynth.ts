import type { TalaId } from '../types';

export interface TalaDefinition {
  id: TalaId;
  name: string;
  beats: number;
  defaultBpm: number;
  samBeat: number; // 1-indexed
  khaliBeats: number[]; // 1-indexed
  taliBeats: number[]; // 1-indexed (other claps besides Sam)
  bols: string[];
}

export const TALAS: Record<TalaId, TalaDefinition> = {
  keherwa: {
    id: 'keherwa',
    name: 'Keherwa',
    beats: 8,
    defaultBpm: 92,
    samBeat: 1,
    khaliBeats: [5],
    taliBeats: [],
    bols: ['Dha', 'Ge', 'Na', 'Ti', 'Na', 'Ka', 'Dhi', 'Na'],
  },
  teentaal: {
    id: 'teentaal',
    name: 'Teen Taal',
    beats: 16,
    defaultBpm: 108,
    samBeat: 1,
    khaliBeats: [9],
    taliBeats: [5, 13],
    bols: [
      'Dha', 'Dhin', 'Dhin', 'Dha',
      'Dha', 'Dhin', 'Dhin', 'Dha',
      'Dha', 'Tin', 'Tin', 'Ta',
      'Ta', 'Dhin', 'Dhin', 'Dha',
    ],
  },
  dadra: {
    id: 'dadra',
    name: 'Dadra',
    beats: 6,
    defaultBpm: 96,
    samBeat: 1,
    khaliBeats: [4],
    taliBeats: [],
    bols: ['Dha', 'Dhi', 'Na', 'Dha', 'Tu', 'Na'],
  },
};

export const TALA_LIST: TalaDefinition[] = [
  TALAS.keherwa,
  TALAS.teentaal,
  TALAS.dadra,
];

/**
 * Lightweight Web Audio synthesized tabla-inspired Tala rhythm loop.
 * Uses zero external audio samples for instant offline PWA reliability.
 */
export class TalaSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private timerId: number | null = null;
  private active = false;
  private currentBeat = 0; // 0-indexed
  private talaId: TalaId = 'keherwa';
  private bpm = 92;
  private volume = 0.5;
  private noiseBuffer: AudioBuffer | null = null;
  private onBeatCallback: ((beatOneIndexed: number, bol: string) => void) | null = null;

  private ensureGraph(ctx: AudioContext): void {
    if (this.ctx === ctx && this.masterGain) return;
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.setValueAtTime(this.volume * 0.55, ctx.currentTime);
    master.connect(ctx.destination);
    this.masterGain = master;

    // Precompute short noise burst for dayan/clap transient
    const len = Math.floor(ctx.sampleRate * 0.08);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.015));
    }
    this.noiseBuffer = buf;
  }

  public start(
    ctx: AudioContext,
    talaId: TalaId,
    bpm: number,
    volume: number,
    onBeat?: (beatOneIndexed: number, bol: string) => void
  ): void {
    this.talaId = talaId;
    this.bpm = Math.max(40, Math.min(200, bpm));
    this.volume = Math.max(0, Math.min(1, volume));
    this.onBeatCallback = onBeat ?? null;
    this.ensureGraph(ctx);

    if (this.active) {
      this.restartTimer();
      return;
    }

    this.active = true;
    this.currentBeat = 0;
    this.tick();
    this.restartTimer();
  }

  public stop(): void {
    this.active = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  public updateConfig(talaId: TalaId, bpm: number, volume?: number): void {
    const tempoChanged = Math.abs(bpm - this.bpm) > 0.1;
    const talaChanged = talaId !== this.talaId;
    this.talaId = talaId;
    this.bpm = Math.max(40, Math.min(200, bpm));
    if (volume !== undefined) this.setVolume(volume);
    if (talaChanged) this.currentBeat = 0;
    if (this.active && (tempoChanged || talaChanged)) {
      this.restartTimer();
    }
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.volume * 0.55, this.ctx.currentTime, 0.04);
    }
  }

  public setOnBeat(cb: ((beatOneIndexed: number, bol: string) => void) | null): void {
    this.onBeatCallback = cb;
  }

  public isRunning(): boolean {
    return this.active;
  }

  private restartTimer(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
    }
    const intervalMs = (60 / this.bpm) * 1000;
    this.timerId = window.setInterval(() => {
      if (this.active) this.tick();
    }, intervalMs);
  }

  private tick(): void {
    if (!this.ctx || !this.masterGain || !this.active) return;

    const tala = TALAS[this.talaId];
    const beatIdx = this.currentBeat % tala.beats;
    const beatNum = beatIdx + 1;
    const bol = tala.bols[beatIdx] ?? '';
    this.currentBeat = (beatIdx + 1) % tala.beats;

    const isSam = beatNum === tala.samBeat;
    const isKhali = tala.khaliBeats.includes(beatNum);
    const isTali = tala.taliBeats.includes(beatNum);

    const now = this.ctx.currentTime + 0.01;
    if (isSam) {
      this.playDha(now, 1.0);
    } else if (isKhali) {
      this.playKhali(now);
    } else if (isTali) {
      this.playDha(now, 0.72);
    } else if (bol === 'Dhi' || bol === 'Dhin' || bol === 'Ge' || bol === 'Dha') {
      this.playBayan(now, 0.42);
      this.playDayan(now, 0.34, 320);
    } else {
      this.playDayan(now, isKhali ? 0.3 : 0.42, bol === 'Tin' || bol === 'Tu' ? 430 : 350);
    }

    this.onBeatCallback?.(beatNum, bol);
  }

  private playDha(time: number, intensity: number): void {
    this.playBayan(time, 0.85 * intensity);
    this.playDayan(time, 0.65 * intensity, 340);
  }

  private playKhali(time: number): void {
    // Crisp open hollow tap for Khali (no bass bayan)
    this.playDayan(time, 0.46, 520);
    this.playTransient(time, 0.25, 1900);
  }

  private playBayan(time: number, gainPeak: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(118, time);
    osc.frequency.exponentialRampToValueAtTime(68, time + 0.14);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(gainPeak, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.26);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.28);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  private playDayan(time: number, gainPeak: number, baseFreq: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq, time);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.82, time + 0.09);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(gainPeak, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.14);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };

    this.playTransient(time, gainPeak * 0.35, 1450);
  }

  private playTransient(time: number, gainPeak: number, centerFreq: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(centerFreq, time);
    filter.Q.value = 1.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainPeak, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(time);
    src.stop(time + 0.065);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }
}
