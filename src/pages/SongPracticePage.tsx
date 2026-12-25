import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Upload,
  Play,
  Pause,
  Repeat,
  X,
  Volume2,
  VolumeX,
  Sparkles,
  Filter,
  Loader2,
  Music,
  Mic,
  Check,
  ExternalLink,
  Cpu,
  Zap,
  Maximize2,
  FileText,
  Award,
} from 'lucide-react';
import type { PitchSample, ReferencePitchPoint } from '../types';
import { audioEngine } from '../audio/audioEngine';
import {
  detectRootSaFromCurve,
  extractPitchCurve,
  getReferencePitchAtTime,
  type DetectedSaResult,
} from '../audio/pitchExtractor';
import { extractPitchWithSwiftF0 } from '../services/swiftF0Extractor';
import { getCentsDifference, midiToNoteName } from '../music/swaras';
import {
  BRICK_TOLERANCE_CENTS,
  BrickAccuracyBuffer,
  VocalTakeAccumulator,
  segmentCurveToBricks,
  type VocalTakeScore,
} from '../services/vocalScoring';
import { useApp } from '../context/AppContext';
import { PitchGraph } from '../components/PitchGraph';
import { MelodyMinimap } from '../components/MelodyMinimap';
import { CinemaFullscreen } from '../components/CinemaFullscreen';
import { Scorecard } from '../components/Scorecard';
import { MicStatusBanner } from '../components/MicStatusBanner';
import { RecorderControl } from '../components/RecorderControl';

interface LyricLine {
  timeMs: number;
  text: string;
}

const LYRICS_STORAGE_PREFIX = 'vocalab_lyrics_v1_';

function parseLrcLyrics(raw: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const rows = raw.split(/\r?\n/);
  for (const row of rows) {
    const match = row.match(/^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/);
    if (!match) continue;
    const min = Number(match[1]);
    const sec = Number(match[2]);
    const frac = match[3] ? Number(match[3].padEnd(3, '0')) : 0;
    const text = match[4].trim();
    if (!text) continue;
    lines.push({ timeMs: (min * 60 + sec) * 1000 + frac, text });
  }
  lines.sort((a, b) => a.timeMs - b.timeMs);
  return lines;
}

function loadSongLyricsRaw(fileName: string | null): string {
  if (!fileName) return '';
  try {
    return window.localStorage.getItem(`${LYRICS_STORAGE_PREFIX}${fileName}`) ?? '';
  } catch {
    return '';
  }
}

function saveSongLyricsRaw(fileName: string | null, raw: string): void {
  if (!fileName) return;
  try {
    if (!raw.trim()) {
      window.localStorage.removeItem(`${LYRICS_STORAGE_PREFIX}${fileName}`);
    } else {
      window.localStorage.setItem(`${LYRICS_STORAGE_PREFIX}${fileName}`, raw);
    }
  } catch {
    // Ignore quota/access errors
  }
}

type PitchEngineMode = 'swiftf0' | 'yin';
type VocalRangeId = 'low' | 'high';
const VOCAL_RANGES: Record<VocalRangeId, { label: string; fmin: number; fmax: number }> = {
  low: { label: 'Low / Male (65–800 Hz)', fmin: 65, fmax: 800 },
  high: { label: 'High / Female (120–1200 Hz)', fmin: 120, fmax: 1200 },
};
type SpeedOption = 0.6 | 0.75 | 0.9 | 1.0;
const SPEED_OPTIONS: SpeedOption[] = [0.6, 0.75, 0.9, 1.0];

type EngineStatus =
  | { kind: 'idle' }
  | { kind: 'swiftf0' }
  | { kind: 'yin' }
  | { kind: 'fallback'; reason: string };

function formatShortErrorReason(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : 'ONNX unavailable';
  const compact = raw.replace(/\s+/g, ' ').trim();
  if (!compact) return 'ONNX unavailable';
  return compact.length > 36 ? `${compact.slice(0, 35)}…` : compact;
}

type PreservesPitchAudio = HTMLAudioElement & {
  preservesPitch?: boolean;
  webkitPreservesPitch?: boolean;
  mozPreservesPitch?: boolean;
};

function enablePitchPreservation(el: HTMLAudioElement): void {
  const audio = el as PreservesPitchAudio;
  audio.preservesPitch = true;
  audio.webkitPreservesPitch = true;
  audio.mozPreservesPitch = true;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const SongPracticePage: React.FC = () => {
  const { settings, updateSettings, micStatus, startMic, subscribePitch } = useApp();

  // Uploaded files & object URLs
  const [vocalFileName, setVocalFileName] = useState<string | null>(null);
  const [vocalUrl, setVocalUrl] = useState<string | null>(null);
  const [bgFileName, setBgFileName] = useState<string | null>(null);
  const [bgUrl, setBgUrl] = useState<string | null>(null);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [speed, setSpeed] = useState<SpeedOption>(1.0);

  // Mixer state
  const [vocalOn, setVocalOn] = useState(true);
  const [vocalVol, setVocalVol] = useState(0.85);
  const [bgOn, setBgOn] = useState(true);
  const [bgVol, setBgVol] = useState(0.65);
  const [vocalFilterOn, setVocalFilterOn] = useState(false);

  // A–B Loop state
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);

  // Offline pitch extraction state
  const [pitchEngine, setPitchEngine] = useState<PitchEngineMode>('swiftf0');
  const [vocalRange, setVocalRange] = useState<VocalRangeId>('low');
  const [activeEngineLabel, setActiveEngineLabel] = useState<string>('SwiftF0 AI');
  const [engineStatus, setEngineStatus] = useState<EngineStatus>({ kind: 'idle' });
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanError, setScanError] = useState<string | null>(null);
  const [referenceCurve, setReferenceCurve] = useState<ReferencePitchPoint[] | null>(null);
  const [detectedSa, setDetectedSa] = useState<DetectedSaResult | null>(null);
  const [saApplied, setSaApplied] = useState(false);

  // Live Match Accuracy (%) within ±28 cents
  const [matchAccuracy, setMatchAccuracy] = useState<number | null>(null);
  const [inRangeNow, setInRangeNow] = useState<boolean | null>(null);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [scorecard, setScorecard] = useState<VocalTakeScore | null>(null);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [lyricsRaw, setLyricsRaw] = useState('');
  const [cueOverlay, setCueOverlay] = useState<{
    primary: string | null;
    progress: number | undefined;
    secondary: string | null;
  }>({ primary: null, progress: undefined, secondary: null });

  // Audio elements & Web Audio graph refs
  const vocalAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgAudioRef = useRef<HTMLAudioElement | null>(null);
  const vocalSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const bgSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const vocalGainRef = useRef<GainNode | null>(null);
  const bgGainRef = useRef<GainNode | null>(null);
  const vocalHpRef = useRef<BiquadFilterNode | null>(null);
  const vocalLpRef = useRef<BiquadFilterNode | null>(null);
  const rawVocalBufferRef = useRef<AudioBuffer | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  const vocalUrlRef = useRef<string | null>(null);
  vocalUrlRef.current = vocalUrl;
  const bgUrlRef = useRef<string | null>(null);
  bgUrlRef.current = bgUrl;

  const referenceTimeMsRef = useRef(0);
  const referenceCurveRef = useRef<ReferencePitchPoint[] | null>(null);
  referenceCurveRef.current = referenceCurve;
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  const loopARef = useRef<number | null>(null);
  loopARef.current = loopA;
  const loopBRef = useRef<number | null>(null);
  loopBRef.current = loopB;

  const matchStatsRef = useRef({ hits: 0, total: 0 });
  const accuracyBufferRef = useRef(new BrickAccuracyBuffer(60000));
  const accumulatorRef = useRef(new VocalTakeAccumulator());
  const lastCueKeyRef = useRef('');

  // Load saved lyrics whenever a new song file is loaded
  useEffect(() => {
    setLyricsRaw(loadSongLyricsRaw(vocalFileName));
  }, [vocalFileName]);

  const parsedLyrics = React.useMemo(() => parseLrcLyrics(lyricsRaw), [lyricsRaw]);
  const parsedLyricsRef = useRef(parsedLyrics);
  parsedLyricsRef.current = parsedLyrics;

  const songBricks = React.useMemo(
    () => segmentCurveToBricks(referenceCurve, settings.rootSaMidi).bricks,
    [referenceCurve, settings.rootSaMidi]
  );
  const songBricksRef = useRef(songBricks);
  songBricksRef.current = songBricks;

  useEffect(() => {
    const durMs = Math.max(
      durationSec * 1000,
      songBricks.length > 0 ? songBricks[songBricks.length - 1].endMs + 1000 : 1000
    );
    accuracyBufferRef.current.reset(durMs);
    accumulatorRef.current.reset();
    matchStatsRef.current = { hits: 0, total: 0 };
    setMatchAccuracy(null);
    setScorecard(null);
  }, [referenceCurve, durationSec, songBricks]);

  // Clean up scan jobs, audio playback, Web Audio graph nodes, and object URLs on unmount
  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();

      if (vocalAudioRef.current) {
        vocalAudioRef.current.pause();
      }
      if (bgAudioRef.current) {
        bgAudioRef.current.pause();
      }

      if (vocalUrlRef.current) {
        URL.revokeObjectURL(vocalUrlRef.current);
        vocalUrlRef.current = null;
      }
      if (bgUrlRef.current) {
        URL.revokeObjectURL(bgUrlRef.current);
        bgUrlRef.current = null;
      }

      try {
        vocalSourceRef.current?.disconnect();
        vocalHpRef.current?.disconnect();
        vocalLpRef.current?.disconnect();
        vocalGainRef.current?.disconnect();
        bgSourceRef.current?.disconnect();
        bgGainRef.current?.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      vocalSourceRef.current = null;
      vocalHpRef.current = null;
      vocalLpRef.current = null;
      vocalGainRef.current = null;
      bgSourceRef.current = null;
      bgGainRef.current = null;
    };
  }, []);

  // Wire Web Audio graph once per <audio> element
  const ensureWebAudioRouting = useCallback(async () => {
    const ctx = await audioEngine.ensureContext();
    const vocalEl = vocalAudioRef.current;
    const bgEl = bgAudioRef.current;

    if (vocalEl && !vocalSourceRef.current) {
      enablePitchPreservation(vocalEl);
      const src = ctx.createMediaElementSource(vocalEl);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = vocalFilterOn ? 300 : 10;
      hp.Q.value = 0.707;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = vocalFilterOn ? 3400 : 20000;
      lp.Q.value = 0.707;

      const gain = ctx.createGain();
      gain.gain.value = vocalOn ? vocalVol : 0;

      src.connect(hp);
      hp.connect(lp);
      lp.connect(gain);
      gain.connect(ctx.destination);

      vocalSourceRef.current = src;
      vocalHpRef.current = hp;
      vocalLpRef.current = lp;
      vocalGainRef.current = gain;
    }

    if (bgEl && !bgSourceRef.current) {
      enablePitchPreservation(bgEl);
      const src = ctx.createMediaElementSource(bgEl);
      const gain = ctx.createGain();
      gain.gain.value = bgOn ? bgVol : 0;
      src.connect(gain);
      gain.connect(ctx.destination);

      bgSourceRef.current = src;
      bgGainRef.current = gain;
    }
  }, [vocalFilterOn, vocalOn, vocalVol, bgOn, bgVol]);

  // Keep gains, bandpass filter, and playbackRate updated live
  useEffect(() => {
    const ctx = audioEngine.ctx;
    if (vocalGainRef.current && ctx) {
      vocalGainRef.current.gain.setTargetAtTime(vocalOn ? vocalVol : 0, ctx.currentTime, 0.02);
    }
    if (bgGainRef.current && ctx) {
      bgGainRef.current.gain.setTargetAtTime(bgOn ? bgVol : 0, ctx.currentTime, 0.02);
    }
    if (vocalHpRef.current && vocalLpRef.current && ctx) {
      vocalHpRef.current.frequency.setTargetAtTime(vocalFilterOn ? 300 : 10, ctx.currentTime, 0.03);
      vocalLpRef.current.frequency.setTargetAtTime(
        vocalFilterOn ? 3400 : 20000,
        ctx.currentTime,
        0.03
      );
    }
  }, [vocalOn, vocalVol, bgOn, bgVol, vocalFilterOn]);

  useEffect(() => {
    if (vocalAudioRef.current) {
      enablePitchPreservation(vocalAudioRef.current);
      vocalAudioRef.current.playbackRate = speed;
    }
    if (bgAudioRef.current) {
      enablePitchPreservation(bgAudioRef.current);
      bgAudioRef.current.playbackRate = speed;
    }
  }, [speed, vocalUrl, bgUrl]);

  // Offline pitch curve scan helper (SwiftF0 AI default with visible fallback status to Fast YIN)
  const runExtraction = useCallback(
    async (
      buffer: AudioBuffer,
      useVocalFilter: boolean,
      engine: PitchEngineMode = pitchEngine,
      rangeId: VocalRangeId = vocalRange
    ) => {
      scanAbortRef.current?.abort();
      const controller = new AbortController();
      scanAbortRef.current = controller;

      const range = VOCAL_RANGES[rangeId];
      setIsScanning(true);
      setScanProgress(0);
      setScanError(null);
      setSaApplied(false);

      const runYin = async (label: string) => {
        setActiveEngineLabel(label);
        const rawCurve = await extractPitchCurve(buffer, {
          vocalFilter: useVocalFilter,
          hopMs: 25,
          signal: controller.signal,
          onProgress: (p) => setScanProgress(p),
        });
        if (controller.signal.aborted) return null;

        // Discard low-confidence frames, enforce vocal bounds, and apply 5-point median filter
        const filteredCurve: ReferencePitchPoint[] = rawCurve.map((pt) =>
          pt.frequency !== null &&
          pt.clarity >= 0.72 &&
          pt.frequency >= range.fmin &&
          pt.frequency <= range.fmax
            ? pt
            : { ...pt, frequency: null }
        );
        return filteredCurve.map((pt, idx) => {
          if (pt.frequency === null) return pt;
          const win: number[] = [];
          for (let k = Math.max(0, idx - 2); k <= Math.min(filteredCurve.length - 1, idx + 2); k++) {
            const f = filteredCurve[k].frequency;
            if (f !== null) win.push(f);
          }
          if (win.length === 0) return { ...pt, frequency: null };
          win.sort((a, b) => a - b);
          return { ...pt, frequency: win[Math.floor(win.length / 2)] };
        });
      };

      try {
        let finalCurve: ReferencePitchPoint[] | null = null;

        if (engine === 'swiftf0') {
          try {
            setActiveEngineLabel('SwiftF0 AI');
            finalCurve = await extractPitchWithSwiftF0(buffer, {
              fmin: range.fmin,
              fmax: range.fmax,
              signal: controller.signal,
              onProgress: (p) => setScanProgress(p),
            });
            if (!controller.signal.aborted) {
              setEngineStatus({ kind: 'swiftf0' });
            }
          } catch (err) {
            // Visible fallback to existing YIN extractor if WASM/ONNX fails to initialize or run
            if (controller.signal.aborted) return;
            const reason = formatShortErrorReason(err);
            console.warn('[SwiftF0] Falling back to YIN:', err);
            setEngineStatus({ kind: 'fallback', reason });
            setScanProgress(0);
            finalCurve = await runYin(`Fallback: YIN (${reason})`);
          }
        } else {
          setEngineStatus({ kind: 'yin' });
          finalCurve = await runYin(useVocalFilter ? 'Fast YIN (300–3400 Hz)' : 'Fast YIN');
        }

        if (controller.signal.aborted || !finalCurve) return;

        setReferenceCurve(finalCurve);
        const detected = detectRootSaFromCurve(finalCurve);
        setDetectedSa(detected);
        matchStatsRef.current = { hits: 0, total: 0 };
        setMatchAccuracy(null);
      } catch {
        if (!controller.signal.aborted) {
          setScanError('Could not extract pitch from this audio file.');
        }
      } finally {
        if (!controller.signal.aborted) setIsScanning(false);
      }
    },
    [pitchEngine, vocalRange]
  );

  const handleEngineChange = (nextEngine: PitchEngineMode) => {
    setPitchEngine(nextEngine);
    if (rawVocalBufferRef.current) {
      void runExtraction(rawVocalBufferRef.current, vocalFilterOn, nextEngine, vocalRange);
    }
  };

  const handleVocalRangeChange = (nextRange: VocalRangeId) => {
    setVocalRange(nextRange);
    if (rawVocalBufferRef.current) {
      void runExtraction(rawVocalBufferRef.current, vocalFilterOn, pitchEngine, nextRange);
    }
  };

  const handleVocalUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    scanAbortRef.current?.abort();
    setIsPlaying(false);
    vocalAudioRef.current?.pause();
    bgAudioRef.current?.pause();
    setLoopA(null);
    setLoopB(null);
    setCurrentTimeSec(0);
    setDurationSec(0);
    referenceTimeMsRef.current = 0;

    // Clear previous track analysis so a failed upload never leaves stale curves behind
    rawVocalBufferRef.current = null;
    setReferenceCurve(null);
    setDetectedSa(null);
    setSaApplied(false);
    setEngineStatus({ kind: 'idle' });
    matchStatsRef.current = { hits: 0, total: 0 };
    setMatchAccuracy(null);
    setInRangeNow(null);

    if (vocalUrl) URL.revokeObjectURL(vocalUrl);
    const nextUrl = URL.createObjectURL(file);
    setVocalUrl(nextUrl);
    setVocalFileName(file.name);
    setScanError(null);
    setIsScanning(true);
    setScanProgress(0.05);

    try {
      const ctx = await audioEngine.ensureContext();
      const arrayBuf = await file.arrayBuffer();
      const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
      rawVocalBufferRef.current = audioBuf;
      setDurationSec(Number.isFinite(audioBuf.duration) ? audioBuf.duration : 0);
      await runExtraction(audioBuf, vocalFilterOn);
    } catch {
      setIsScanning(false);
      setScanError('Could not decode audio. Try an MP3 or WAV file.');
    }
  };

  const handleBgUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (bgUrl) URL.revokeObjectURL(bgUrl);
    const nextUrl = URL.createObjectURL(file);
    setBgUrl(nextUrl);
    setBgFileName(file.name);
    setBgOn(true);

    // Sync immediately if vocal audio exists
    if (bgAudioRef.current && vocalAudioRef.current) {
      bgAudioRef.current.currentTime = vocalAudioRef.current.currentTime;
    }
  };

  const toggleVocalFilter = () => {
    const next = !vocalFilterOn;
    setVocalFilterOn(next);
    if (rawVocalBufferRef.current) {
      void runExtraction(rawVocalBufferRef.current, next);
    }
  };

  const seekTo = useCallback((sec: number) => {
    const clamped = Math.max(0, Math.min(durationSec || 0, sec));
    if (vocalAudioRef.current) vocalAudioRef.current.currentTime = clamped;
    if (bgAudioRef.current && bgUrl) bgAudioRef.current.currentTime = clamped;
    referenceTimeMsRef.current = clamped * 1000;
    setCurrentTimeSec(clamped);
  }, [durationSec, bgUrl]);

  const togglePlay = async () => {
    const vocalEl = vocalAudioRef.current;
    if (!vocalEl || !vocalUrl) return;

    try {
      await ensureWebAudioRouting();
    } catch {
      setScanError('Audio playback could not start. Tap Play again.');
      return;
    }

    if (isPlaying) {
      vocalEl.pause();
      bgAudioRef.current?.pause();
      setIsPlaying(false);
    } else {
      if (durationSec > 0 && vocalEl.currentTime >= durationSec - 0.05) {
        const restartAt = loopA !== null && loopB !== null && loopB > loopA ? loopA : 0;
        vocalEl.currentTime = restartAt;
        referenceTimeMsRef.current = restartAt * 1000;
      }

      enablePitchPreservation(vocalEl);
      vocalEl.playbackRate = speed;

      const bgEl = bgAudioRef.current;
      if (bgEl && bgUrl) {
        enablePitchPreservation(bgEl);
        bgEl.playbackRate = speed;
        bgEl.currentTime = vocalEl.currentTime;
      }

      try {
        await vocalEl.play();
        if (bgEl && bgUrl) {
          await bgEl.play().catch(() => undefined);
        }
        setIsPlaying(true);
      } catch {
        setScanError('Playback blocked — tap Play again.');
      }
    }
  };

  // High-frequency sync loop for pitch graph timeline, A–B loop, and dual-stem drift resync (>30ms)
  useEffect(() => {
    let rafId = 0;
    let lastUi = 0;

    const tick = (now: number) => {
      const vocalEl = vocalAudioRef.current;
      const bgEl = bgAudioRef.current;

      if (vocalEl) {
        let t = vocalEl.currentTime;

        // A–B Loop check
        const a = loopARef.current;
        const b = loopBRef.current;
        if (isPlayingRef.current && a !== null && b !== null && b > a + 0.15 && t >= b) {
          t = a;
          vocalEl.currentTime = a;
          if (bgEl && bgUrl) bgEl.currentTime = a;
        }

        // Auto-resync background instrumental if drift exceeds 30ms
        if (isPlayingRef.current && bgEl && bgUrl && !bgEl.paused) {
          const drift = Math.abs(bgEl.currentTime - vocalEl.currentTime);
          if (drift > 0.03) {
            bgEl.currentTime = vocalEl.currentTime;
          }
        }

        referenceTimeMsRef.current = t * 1000;

        if (now - lastUi > 80) {
          lastUi = now;
          setCurrentTimeSec(t);

          // Update lower-center lyric / note cue overlay
          const tMs = t * 1000;
          const lyrics = parsedLyricsRef.current;
          let primary: string | null = null;
          let progress: number | undefined;
          let secondary: string | null = null;

          if (lyrics.length > 0) {
            let idx = -1;
            for (let i = 0; i < lyrics.length; i++) {
              if (lyrics[i].timeMs <= tMs) idx = i;
              else break;
            }
            if (idx >= 0) {
              const curr = lyrics[idx];
              const next = lyrics[idx + 1] ?? null;
              primary = curr.text;
              secondary = next ? next.text : null;
              const lineEnd = next ? next.timeMs : curr.timeMs + 4000;
              progress = Math.max(0, Math.min(1, (tMs - curr.timeMs) / Math.max(400, lineEnd - curr.timeMs)));
            } else {
              primary = lyrics[0].text;
              progress = 0;
              secondary = lyrics[1]?.text ?? null;
            }
          } else if (songBricksRef.current.length > 0) {
            const bricks = songBricksRef.current;
            let bIdx = bricks.findIndex((b) => tMs >= b.startMs && tMs <= b.endMs);
            if (bIdx === -1) bIdx = bricks.findIndex((b) => b.startMs > tMs);
            if (bIdx >= 0) {
              const currB = bricks[bIdx];
              const nextB = bricks[bIdx + 1];
              primary = tMs < currB.startMs ? `Next: ${currB.westernNote}` : currB.westernNote;
              secondary = nextB ? `Then: ${nextB.westernNote}` : null;
            }
          }

          const key = `${primary ?? ''}|${progress !== undefined ? Math.round(progress * 20) : ''}|${secondary ?? ''}`;
          if (key !== lastCueKeyRef.current) {
            lastCueKeyRef.current = key;
            setCueOverlay({ primary, progress, secondary });
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [bgUrl]);

  // Live Match Accuracy (%) comparing user mic pitch to original singer within ±28 cents
  useEffect(() => {
    let lastUi = 0;
    let lastAccSlice = -1;
    return subscribePitch((sample: PitchSample) => {
      if (!isPlayingRef.current || !referenceCurveRef.current) return;
      const tMs = referenceTimeMsRef.current;
      const refPt = getReferencePitchAtTime(referenceCurveRef.current, tMs);

      if (!refPt || refPt.frequency === null) {
        if (sample.time - lastUi > 120) {
          lastUi = sample.time;
          setInRangeNow(null);
        }
        return;
      }

      const targetMidi = Math.round(69 + 12 * Math.log2(refPt.frequency / 440));
      const signedCents =
        sample.frequency !== null && sample.frequency > 0
          ? getCentsDifference(sample.frequency, refPt.frequency)
          : null;
      const isHit = signedCents !== null && Math.abs(signedCents) <= BRICK_TOLERANCE_CENTS;

      accuracyBufferRef.current.record(tMs, isHit);

      const sliceBucket = Math.floor(tMs / 40);
      if (sliceBucket !== lastAccSlice) {
        lastAccSlice = sliceBucket;
        accumulatorRef.current.addSample(targetMidi, signedCents);
        matchStatsRef.current.total++;
        if (isHit) matchStatsRef.current.hits++;
      }

      if (sample.time - lastUi > 120) {
        lastUi = sample.time;
        setInRangeNow(signedCents !== null ? isHit : null);
        if (matchStatsRef.current.total > 0) {
          setMatchAccuracy(
            Math.round((matchStatsRef.current.hits / matchStatsRef.current.total) * 100)
          );
        }
      }
    });
  }, [subscribePitch]);

  const handleFinalizeSongScore = useCallback(() => {
    if (accumulatorRef.current.getSampleCount() < 4) return;
    const sc = accumulatorRef.current.finalize({
      sourceId: `song-${vocalFileName ?? 'track'}`,
      sourceType: 'song',
      title: vocalFileName ? vocalFileName.replace(/\.[^/.]+$/, '') : 'Song Practice Take',
      rootSaMidi: settings.rootSaMidi,
    });
    setScorecard(sc);
  }, [vocalFileName, settings.rootSaMidi]);

  const handleLrcFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setLyricsRaw(text);
      saveSongLyricsRaw(vocalFileName, text);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const applyDetectedSa = () => {
    if (!detectedSa) return;
    updateSettings({ rootSaMidi: detectedSa.recommendedMidi });
    setSaApplied(true);
  };

  const handleSetA = () => {
    setLoopA(currentTimeSec);
    if (loopB !== null && loopB <= currentTimeSec + 0.15) setLoopB(null);
  };

  const handleSetB = () => {
    if (loopA === null) {
      setLoopA(0);
      setLoopB(Math.max(0.5, currentTimeSec));
    } else if (currentTimeSec > loopA + 0.15) {
      setLoopB(currentTimeSec);
    }
  };

  const clearLoop = () => {
    setLoopA(null);
    setLoopB(null);
  };

  const loopStartPct = durationSec > 0 && loopA !== null ? (loopA / durationSec) * 100 : null;
  const loopEndPct = durationSec > 0 && loopB !== null ? (loopB / durationSec) * 100 : null;

  return (
    <div className="flex flex-col gap-3.5">
      {/* Hidden <audio> elements routed into Web Audio Gain/Filter nodes */}
      {vocalUrl && (
        <audio
          ref={vocalAudioRef}
          src={vocalUrl}
          preload="auto"
          onLoadedMetadata={(e) => {
            enablePitchPreservation(e.currentTarget);
            if (!durationSec) setDurationSec(e.currentTarget.duration || 0);
          }}
          onEnded={() => {
            setIsPlaying(false);
            bgAudioRef.current?.pause();
            handleFinalizeSongScore();
          }}
        />
      )}
      {bgUrl && (
        <audio
          ref={bgAudioRef}
          src={bgUrl}
          preload="auto"
          onLoadedMetadata={(e) => {
            enablePitchPreservation(e.currentTarget);
          }}
        />
      )}

      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
            Song Practice
          </h1>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Upload vocals or a song, isolate pitch, slow down without changing key, and match the
            singer live.
          </p>
        </div>

        {/* Live Match Accuracy Pill */}
        <div
          className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
            inRangeNow === true
              ? 'border-[var(--brick-hit)]/45 bg-[var(--brick-hit)]/15 text-[var(--brick-hit)]'
              : inRangeNow === false
              ? 'border-[var(--pitch-close)]/40 bg-[var(--pitch-close)]/10 text-[var(--pitch-close)]'
              : 'glass-pill text-[var(--text-secondary)]'
          }`}
        >
          <span className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
            Match
          </span>
          <span className="tabular-nums font-mono text-sm font-bold">
            {matchAccuracy !== null ? `${matchAccuracy}%` : '—'}
          </span>
        </div>
      </div>

      <MicStatusBanner compact />

      {/* Pitch Engine Toggle, Vocal Range Selector & Stem Splitter Link */}
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Pitch Engine
            </span>
            <div className="glass-pill inline-flex rounded-xl p-1">
              <button
                type="button"
                id="btn-engine-swiftf0"
                onClick={() => handleEngineChange('swiftf0')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  pitchEngine === 'swiftf0'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Cpu className="h-3.5 w-3.5" />
                SwiftF0 AI
              </button>
              <button
                type="button"
                id="btn-engine-yin"
                onClick={() => handleEngineChange('yin')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  pitchEngine === 'yin'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Zap className="h-3.5 w-3.5" />
                Fast YIN
              </button>
            </div>
          </div>

          <a
            href="https://vocalremover.org"
            target="_blank"
            rel="noopener noreferrer"
            className="glass-pill inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[var(--accent-secondary)] transition hover:border-[var(--accent-primary)]/50"
          >
            Split Vocals / Music
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Vocal Range
            </span>
            <div className="glass-pill inline-flex rounded-xl p-1">
              {(['low', 'high'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  id={`btn-range-${id}`}
                  onClick={() => handleVocalRangeChange(id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    vocalRange === id
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {VOCAL_RANGES[id].label}
                </button>
              ))}
            </div>
          </div>

          {engineStatus.kind !== 'idle' && !isScanning && (
            <span
              id="badge-pitch-engine-status"
              className={`inline-flex max-w-full items-center gap-1.5 truncate rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${
                engineStatus.kind === 'swiftf0'
                  ? 'bg-[var(--brick-hit)]/15 text-[var(--brick-hit)] ring-[var(--brick-hit)]/35'
                  : engineStatus.kind === 'fallback'
                  ? 'bg-[var(--pitch-close)]/15 text-[var(--pitch-close)] ring-[var(--pitch-close)]/40'
                  : 'glass-pill text-[var(--text-secondary)] ring-[var(--border-subtle)]'
              }`}
              title={
                engineStatus.kind === 'fallback'
                  ? `Fallback: YIN (${engineStatus.reason})`
                  : engineStatus.kind === 'swiftf0'
                  ? 'SwiftF0 AI'
                  : 'Fast YIN'
              }
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  engineStatus.kind === 'swiftf0'
                    ? 'bg-[var(--brick-hit)]'
                    : engineStatus.kind === 'fallback'
                    ? 'bg-[var(--pitch-close)]'
                    : 'bg-[var(--text-muted)]'
                }`}
              />
              <span className="truncate">
                {engineStatus.kind === 'swiftf0'
                  ? 'SwiftF0 AI'
                  : engineStatus.kind === 'fallback'
                  ? `Fallback: YIN (${engineStatus.reason})`
                  : 'Fast YIN'}
              </span>
            </span>
          )}
        </div>
      </div>

      {/* Upload Cards (Vocals + Optional Background Music) */}
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="glass-card flex cursor-pointer items-center gap-3 rounded-2xl p-3.5 transition hover:border-[var(--accent-primary)]/50">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-primary-soft)] text-[var(--accent-secondary)] ring-1 ring-[var(--accent-primary)]/30">
            <Mic className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              {vocalFileName ? 'Vocals / Song Loaded' : 'Upload Vocals or Song'}
            </p>
            <p className="truncate text-[11px] text-[var(--text-secondary)]">
              {vocalFileName || 'MP3 or WAV (required for pitch guide)'}
            </p>
          </div>
          <Upload className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
          <input
            type="file"
            accept="audio/*,.mp3,.wav,.m4a"
            onChange={(e) => void handleVocalUpload(e)}
            className="hidden"
          />
        </label>

        <label className="glass-card flex cursor-pointer items-center gap-3 rounded-2xl p-3.5 transition hover:border-[var(--accent-primary)]/50">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-[var(--accent-secondary)] ring-1 ring-[var(--border-strong)]">
            <Music className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              {bgFileName ? 'Instrumental Loaded' : 'Upload Background Music'}
            </p>
            <p className="truncate text-[11px] text-[var(--text-secondary)]">
              {bgFileName || 'Optional instrumental stem (MP3/WAV)'}
            </p>
          </div>
          <Upload className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
          <input
            type="file"
            accept="audio/*,.mp3,.wav,.m4a"
            onChange={handleBgUpload}
            className="hidden"
          />
        </label>
      </div>

      {/* Extraction progress / Auto-Detect Key banner */}
      {(isScanning || scanError || detectedSa) && (
        <div className="glass-card rounded-2xl px-4 py-3">
          {isScanning ? (
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-2 font-medium text-[var(--accent-secondary)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Scanning pitch with {activeEngineLabel}…
                </span>
                <span className="tabular-nums font-mono text-[var(--text-secondary)]">
                  {Math.round(scanProgress * 100)}%
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/50">
                <div
                  className="h-full rounded-full bg-[var(--accent-primary)] transition-[width] duration-150"
                  style={{ width: `${Math.round(scanProgress * 100)}%` }}
                />
              </div>
            </div>
          ) : scanError ? (
            <p className="text-xs text-[var(--brick-miss)]">{scanError}</p>
          ) : detectedSa ? (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <Sparkles className="h-4 w-4 text-[var(--accent-secondary)]" />
                <span>
                  Detected song key:{' '}
                  <strong className="font-mono text-[var(--accent-secondary)]">
                    {detectedSa.noteLabel}
                  </strong>{' '}
                  <span className="tabular-nums text-[var(--text-muted)]">
                    ({detectedSa.confidence}% confidence · Current{' '}
                    {settings.showClassicalTerms ? 'Sa' : 'Key'}:{' '}
                    {midiToNoteName(settings.rootSaMidi)})
                  </span>
                </span>
              </div>
              <button
                type="button"
                onClick={applyDetectedSa}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                  saApplied
                    ? 'bg-[var(--brick-hit)]/20 text-[var(--brick-hit)] ring-1 ring-[var(--brick-hit)]/35'
                    : 'btn-studio-primary'
                }`}
              >
                {saApplied ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    Applied {detectedSa.noteLabel}
                  </>
                ) : (
                  `Set ${settings.showClassicalTerms ? 'Sa' : 'Key'} to ${detectedSa.noteLabel}`
                )}
              </button>
            </div>
          ) : null}
        </div>
      )}

      {/* Minimalist Cinema Brick Runway + Bottom Full-Track Melody Minimap */}
      <div className="glass-card overflow-hidden rounded-2xl !bg-black shadow-2xl">
        <PitchGraph
          targetBricks={songBricks}
          referenceCurve={referenceCurve}
          referenceTimeMsRef={referenceTimeMsRef}
          accuracyBufferRef={accuracyBufferRef}
          windowMs={5200}
          heightClassName="h-[260px] sm:h-[320px]"
          cuePrimary={cueOverlay.primary}
          cueProgress={cueOverlay.progress}
          cueSecondary={cueOverlay.secondary}
          showHud={false}
          showZoomControls={false}
        />
        {songBricks.length > 0 && durationSec > 0 && (
          <MelodyMinimap
            bricks={songBricks}
            durationMs={durationSec * 1000}
            currentTimeMsRef={referenceTimeMsRef}
            accuracyBufferRef={accuracyBufferRef}
            visibleWindowMs={5200}
            playheadRatio={0.25}
            onSeek={(ms) => seekTo(ms / 1000)}
          />
        )}
      </div>

      {/* Quick Runway Action Strip: Fullscreen, Lyrics (.lrc), Scorecard */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            id="btn-song-fullscreen"
            onClick={() => setFullscreenOpen(true)}
            disabled={!vocalUrl}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--accent-primary)]/40 bg-[var(--accent-primary-soft)] px-3 text-xs font-semibold text-[var(--accent-secondary)] transition hover:border-[var(--accent-primary)]/65 disabled:opacity-45"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Fullscreen
          </button>

          <button
            type="button"
            id="btn-song-lyrics"
            onClick={() => setLyricsOpen((v) => !v)}
            className={`glass-pill inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
              lyricsOpen || parsedLyrics.length > 0
                ? 'border-[var(--accent-primary)]/45 text-[var(--accent-secondary)]'
                : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)]/40'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            {parsedLyrics.length > 0 ? `Lyrics (${parsedLyrics.length})` : 'Add Lyrics (.lrc)'}
          </button>
        </div>

        <button
          type="button"
          id="btn-song-scorecard"
          disabled={accumulatorRef.current.getSampleCount() < 4 && !scorecard}
          onClick={() => {
            if (scorecard) setScorecard(null);
            else handleFinalizeSongScore();
          }}
          className="glass-pill inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--brick-hit)]/50 hover:text-[var(--brick-hit)] disabled:opacity-40"
        >
          <Award className="h-3.5 w-3.5 text-[var(--brick-hit)]" />
          {scorecard ? 'Hide Scorecard' : 'Scorecard'}
        </button>
      </div>

      {/* Optional Lightweight .lrc / Paste Lyrics Panel (stored per song in localStorage) */}
      {lyricsOpen && (
        <div className="glass-card rounded-2xl p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[var(--text-primary)]">Synced Lyrics (.lrc)</p>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Paste timestamped lines like{' '}
                <span className="font-mono text-[var(--accent-secondary)]">
                  [00:12.50] Hello world
                </span>{' '}
                or import a <span className="font-mono">.lrc</span> file.
              </p>
            </div>
            <label className="inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--accent-primary)]/40 bg-[var(--accent-primary-soft)] px-2.5 text-[11px] font-semibold text-[var(--accent-secondary)] hover:border-[var(--accent-primary)]/65">
              Upload .lrc
              <input type="file" accept=".lrc,.txt" onChange={handleLrcFileUpload} className="hidden" />
            </label>
          </div>
          <textarea
            rows={4}
            value={lyricsRaw}
            onChange={(e) => {
              const next = e.target.value;
              setLyricsRaw(next);
              saveSongLyricsRaw(vocalFileName, next);
            }}
            placeholder="[00:04.00] First lyric line&#10;[00:08.50] Second lyric line"
            className="mt-2.5 w-full rounded-xl border border-[var(--border-subtle)] bg-black/45 p-2.5 font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)]"
          />
          <div className="mt-2 flex items-center justify-between text-[11px]">
            <span className="text-[var(--text-secondary)]">
              {parsedLyrics.length > 0
                ? `Parsed ${parsedLyrics.length} synced line(s) · saved locally`
                : 'No timestamped lines yet — runway shows target notes instead.'}
            </span>
            {lyricsRaw && (
              <button
                type="button"
                onClick={() => {
                  setLyricsRaw('');
                  saveSongLyricsRaw(vocalFileName, '');
                }}
                className="font-semibold text-[var(--brick-miss)] hover:underline"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {/* Post-Take Vocal Scorecard */}
      {scorecard && (
        <Scorecard
          score={scorecard}
          onReplay={() => {
            accuracyBufferRef.current.reset(Math.max(1000, durationSec * 1000));
            accumulatorRef.current.reset();
            matchStatsRef.current = { hits: 0, total: 0 };
            setMatchAccuracy(null);
            setScorecard(null);
            seekTo(0);
            void togglePlay();
          }}
          onClose={() => setScorecard(null)}
        />
      )}

      {/* Fullscreen Horizontal (Landscape) Cinema Mode */}
      <CinemaFullscreen
        open={fullscreenOpen}
        title={vocalFileName ? vocalFileName.replace(/\.[^/.]+$/, '') : 'Song Practice'}
        onExit={() => setFullscreenOpen(false)}
        controls={
          <>
            <span className="tabular-nums rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[11px] font-semibold text-[var(--brick-hit)]">
              {matchAccuracy !== null ? `${matchAccuracy}% On Pitch` : '—'}
            </span>
            <button
              type="button"
              onClick={() => void togglePlay()}
              className="btn-studio-primary inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current" />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
              {SPEED_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setSpeed(opt)}
                  className={`tabular-nums rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                    speed === opt
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.toFixed(opt === 0.75 ? 2 : 1)}x
                </button>
              ))}
            </div>
          </>
        }
      >
        {({ rotated }) => (
          <>
            <div className="min-h-0 flex-1">
              <PitchGraph
                targetBricks={songBricks}
                referenceCurve={referenceCurve}
                referenceTimeMsRef={referenceTimeMsRef}
                accuracyBufferRef={accuracyBufferRef}
                windowMs={5200}
                cinemaMode
                rotated={rotated}
                cuePrimary={cueOverlay.primary}
                cueProgress={cueOverlay.progress}
                cueSecondary={cueOverlay.secondary}
              />
            </div>
            {songBricks.length > 0 && durationSec > 0 && (
              <MelodyMinimap
                bricks={songBricks}
                durationMs={durationSec * 1000}
                currentTimeMsRef={referenceTimeMsRef}
                accuracyBufferRef={accuracyBufferRef}
                visibleWindowMs={5200}
                playheadRatio={0.25}
                onSeek={(ms) => seekTo(ms / 1000)}
                rotated={rotated}
              />
            )}
          </>
        )}
      </CinemaFullscreen>

      {/* Playback, Speed & A-B Loop Deck */}
      <div className="glass-card rounded-2xl p-4">
        {/* Seek Bar with A-B highlight */}
        <div className="flex items-center gap-3">
          <span className="tabular-nums w-10 font-mono text-xs text-[var(--text-secondary)]">
            {formatTime(currentTimeSec)}
          </span>
          <div className="relative flex flex-1 items-center">
            {loopStartPct !== null && loopEndPct !== null && loopEndPct > loopStartPct && (
              <div
                className="pointer-events-none absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full bg-[var(--accent-primary-soft)] ring-1 ring-[var(--accent-secondary)]/60"
                style={{
                  left: `${loopStartPct}%`,
                  width: `${loopEndPct - loopStartPct}%`,
                }}
              />
            )}
            <input
              type="range"
              min={0}
              max={durationSec || 1}
              step={0.05}
              disabled={!vocalUrl}
              value={Math.min(currentTimeSec, durationSec || 1)}
              onChange={(e) => seekTo(parseFloat(e.target.value))}
              aria-label="Song seek bar"
              className="studio-slider relative z-10 w-full"
            />
          </div>
          <span className="tabular-nums w-10 text-right font-mono text-xs text-[var(--text-secondary)]">
            {formatTime(durationSec)}
          </span>
        </div>

        {/* Transport + Speed + A-B Loop */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void togglePlay()}
              disabled={!vocalUrl}
              className="btn-studio-primary inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-4 w-4 fill-current" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" />
                  Play
                </>
              )}
            </button>

            {micStatus !== 'active' && (
              <button
                type="button"
                onClick={() => void startMic()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--brick-hit)]/35 bg-[var(--brick-hit)]/10 px-3 text-xs font-semibold text-[var(--brick-hit)] transition hover:bg-[var(--brick-hit)]/20"
              >
                <Mic className="h-3.5 w-3.5" />
                Mic
              </button>
            )}
          </div>

          {/* Pitch-Preserving Speed Selector */}
          <div className="glass-pill flex items-center gap-1 rounded-xl p-1">
            {SPEED_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setSpeed(opt)}
                className={`tabular-nums rounded-lg px-2.5 py-1.5 font-mono text-xs font-semibold transition ${
                  speed === opt
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.toFixed(opt === 0.75 ? 2 : 1)}x
              </button>
            ))}
          </div>

          {/* A-B Loop Controls */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!vocalUrl}
              onClick={handleSetA}
              className={`tabular-nums inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition disabled:opacity-40 ${
                loopA !== null
                  ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-secondary)] ring-1 ring-[var(--accent-primary)]/50'
                  : 'glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Repeat className="h-3 w-3" />
              {loopA !== null ? `A ${formatTime(loopA)}` : 'Set A'}
            </button>
            <button
              type="button"
              disabled={!vocalUrl}
              onClick={handleSetB}
              className={`tabular-nums inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition disabled:opacity-40 ${
                loopB !== null
                  ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-secondary)] ring-1 ring-[var(--accent-primary)]/50'
                  : 'glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {loopB !== null ? `B ${formatTime(loopB)}` : 'Set B'}
            </button>
            {(loopA !== null || loopB !== null) && (
              <button
                type="button"
                onClick={clearLoop}
                title="Clear A-B loop"
                aria-label="Clear loop"
                className="glass-pill inline-flex h-[36px] w-[36px] items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--brick-miss)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Live Stem Mixer + 300-3400Hz Vocal Filter */}
        <div className="mt-4 grid gap-3 border-t border-[var(--border-subtle)] pt-3.5 sm:grid-cols-2">
          {/* Original Vocals stem */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setVocalOn((v) => !v)}
                className={`inline-flex items-center gap-1.5 text-xs font-semibold transition ${
                  vocalOn ? 'text-[var(--accent-secondary)]' : 'text-[var(--text-muted)]'
                }`}
              >
                {vocalOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                Original Vocals: {vocalOn ? 'ON' : 'OFF'}
              </button>
              <span className="tabular-nums font-mono text-xs text-[var(--text-secondary)]">
                {vocalOn ? `${Math.round(vocalVol * 100)}%` : '0%'}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={!vocalOn}
              value={vocalVol}
              onChange={(e) => setVocalVol(parseFloat(e.target.value))}
              aria-label="Original vocals volume"
              className="studio-slider w-full"
            />
          </div>

          {/* Background Music stem */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setBgOn((v) => !v)}
                disabled={!bgUrl}
                className={`inline-flex items-center gap-1.5 text-xs font-semibold transition disabled:opacity-45 ${
                  bgOn && bgUrl ? 'text-[var(--accent-secondary)]' : 'text-[var(--text-muted)]'
                }`}
              >
                {bgOn && bgUrl ? (
                  <Volume2 className="h-3.5 w-3.5" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
                Background Music: {bgUrl ? (bgOn ? 'ON' : 'OFF') : 'None'}
              </button>
              <span className="tabular-nums font-mono text-xs text-[var(--text-secondary)]">
                {bgUrl && bgOn ? `${Math.round(bgVol * 100)}%` : '0%'}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={!bgUrl || !bgOn}
              value={bgVol}
              onChange={(e) => setBgVol(parseFloat(e.target.value))}
              aria-label="Background music volume"
              className="studio-slider w-full"
            />
            {!bgUrl && (
              <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                Upload a separate Instrumental track (e.g., from vocalremover.org) to mute/control
                background music.
              </p>
            )}
          </div>
        </div>

        {/* Vocal Filter toggle (300Hz-3400Hz bandpass for single mixed MP3s) */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <Filter className="h-3.5 w-3.5 text-[var(--accent-secondary)]" />
            <span>
              <strong className="text-[var(--text-primary)]">Vocal Filter (300–3400 Hz)</strong> — trims
              bass &amp; drums for mixed MP3s
            </span>
          </div>
          <button
            type="button"
            onClick={toggleVocalFilter}
            className={`inline-flex min-h-[34px] items-center rounded-lg px-3 text-xs font-semibold transition ${
              vocalFilterOn
                ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                : 'glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {vocalFilterOn ? 'Filter ON' : 'Filter OFF'}
          </button>
        </div>
      </div>

      {/* Record & Instant Playback */}
      <RecorderControl filePrefix="vocalab-song-take" compact />
    </div>
  );
};
