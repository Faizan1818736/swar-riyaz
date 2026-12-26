import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Circle,
  Square,
  Bell,
  BellOff,
  Timer,
} from 'lucide-react';
import type { PitchSample, ReferencePitchPoint } from '../types';
import { audioEngine } from '../audio/audioEngine';
import {
  detectRootSaFromCurve,
  extractPitchCurveFromMono,
  getReferencePitchAtTime,
  type DetectedSaResult,
} from '../audio/pitchExtractor';
import {
  SWIFTF0_SAMPLE_RATE,
  extractPitchWithSwiftF0FromMono,
  resampleToMono16k,
} from '../services/swiftF0Extractor';
import { getCentsDifference, getSwaraForMidi, midiToNoteName } from '../music/swaras';
import {
  BRICK_TOLERANCE_CENTS,
  BrickAccuracyBuffer,
  VocalTakeAccumulator,
  segmentCurveToBricks,
  type VocalTakeScore,
} from '../services/vocalScoring';
import {
  deleteTake,
  getPreferredRecorderMimeType,
  listTakesForSong,
  saveTake,
  type StoredTake,
} from '../services/recordingStore';
import {
  BrickGuideSynth,
  SongAudioGraph,
  VoicePolishChain,
  loadMicSyncOffsetMs,
  playCountInClick,
  saveMicSyncOffsetMs,
  type SongAudioMode,
} from '../services/songStudioAudio';
import { useApp } from '../context/AppContext';
import { PitchGraph } from '../components/PitchGraph';
import { MelodyMinimap } from '../components/MelodyMinimap';
import { CinemaFullscreen } from '../components/CinemaFullscreen';
import { Scorecard } from '../components/Scorecard';
import { MicStatusBanner } from '../components/MicStatusBanner';
import { TakeReviewDrawer } from '../components/TakeReviewDrawer';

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
type OctaveShift = -1 | 0 | 1;
type ActiveAudioStem = 'original' | 'instrumental';

const VOCAL_RANGES: Record<VocalRangeId, { label: string; fmin: number; fmax: number }> = {
  low: { label: 'Low / Male (65–800 Hz)', fmin: 65, fmax: 800 },
  high: { label: 'High / Female (120–1200 Hz)', fmin: 120, fmax: 1200 },
};

type SpeedOption = 0.6 | 0.75 | 0.9 | 1.0;
const SPEED_OPTIONS: SpeedOption[] = [0.6, 0.75, 0.9, 1.0];

const SONG_AUDIO_MODES: { id: SongAudioMode; label: string; short: string }[] = [
  { id: 'full', label: 'Full', short: 'Full' },
  { id: 'low', label: 'Low', short: 'Low' },
  { id: 'karaoke', label: 'Karaoke', short: 'Cut' },
  { id: 'muted', label: 'Muted', short: 'Mute' },
];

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
  const [activeStem, setActiveStem] = useState<ActiveAudioStem>('original');

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [speed, setSpeed] = useState<SpeedOption>(1.0);

  // Song Audio Mode (Full / Low / Karaoke / Muted), Brick Guide, Octave Shift
  const [audioMode, setAudioMode] = useState<SongAudioMode>('full');
  const [songVolume, setSongVolume] = useState(0.95);
  const [vocalFilterOn, setVocalFilterOn] = useState(false);
  const [brickGuideOn, setBrickGuideOn] = useState(false);
  const [octaveShift, setOctaveShift] = useState<OctaveShift>(0);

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

  // Voice Recorder + 3-2-1 Count-In state
  const [countInEnabled, setCountInEnabled] = useState(true);
  const [countInValue, setCountInValue] = useState<number | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordElapsedSec, setRecordElapsedSec] = useState(0);
  const [recordError, setRecordError] = useState<string | null>(null);

  // Saved Takes & Studio Review Player state
  const [savedTakes, setSavedTakes] = useState<StoredTake[]>([]);
  const [activeTake, setActiveTake] = useState<StoredTake | null>(null);
  const [reviewUrl, setReviewUrl] = useState<string | null>(null);
  const [reviewPlaying, setReviewPlaying] = useState(false);
  const [reviewTimeSec, setReviewTimeSec] = useState(0);
  const [reviewMixWithSong, setReviewMixWithSong] = useState(true);
  const [reviewVoiceVol, setReviewVoiceVol] = useState(1.0);
  const [reviewSongVol, setReviewSongVol] = useState(0.75);
  const [studioPolish, setStudioPolish] = useState(true);
  const [micSyncOffsetMs, setMicSyncOffsetMs] = useState<number>(() => loadMicSyncOffsetMs());

  // Audio elements & Web Audio graph refs
  const vocalAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgAudioRef = useRef<HTMLAudioElement | null>(null);
  const reviewAudioRef = useRef<HTMLAudioElement | null>(null);

  const vocalGraphRef = useRef<SongAudioGraph | null>(null);
  const bgGraphRef = useRef<SongAudioGraph | null>(null);
  const voicePolishRef = useRef<VoicePolishChain | null>(null);
  const brickGuideRef = useRef<BrickGuideSynth>(new BrickGuideSynth());

  const cachedMono16kRef = useRef<Float32Array | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const lastProgressUiRef = useRef<{ val: number; at: number }>({ val: -1, at: 0 });

  const vocalUrlRef = useRef<string | null>(null);
  vocalUrlRef.current = vocalUrl;
  const bgUrlRef = useRef<string | null>(null);
  bgUrlRef.current = bgUrl;
  const reviewUrlRef = useRef<string | null>(null);
  reviewUrlRef.current = reviewUrl;

  const isMountedRef = useRef(true);
  const referenceTimeMsRef = useRef(0);
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  const loopARef = useRef<number | null>(null);
  loopARef.current = loopA;
  const loopBRef = useRef<number | null>(null);
  loopBRef.current = loopB;
  const brickGuideOnRef = useRef(brickGuideOn);
  brickGuideOnRef.current = brickGuideOn;
  const octaveShiftRef = useRef<OctaveShift>(octaveShift);
  octaveShiftRef.current = octaveShift;
  const activeStemRef = useRef<ActiveAudioStem>(activeStem);
  activeStemRef.current = activeStem;
  const bgUrlPresentRef = useRef(false);
  bgUrlPresentRef.current = Boolean(bgUrl);
  const audioModeRef = useRef<SongAudioMode>(audioMode);
  audioModeRef.current = audioMode;
  const songVolumeRef = useRef(songVolume);
  songVolumeRef.current = songVolume;
  const vocalFilterOnRef = useRef(vocalFilterOn);
  vocalFilterOnRef.current = vocalFilterOn;

  // Recorder & Count-in refs
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const recStartedAtRef = useRef(0);
  const recStartOffsetSecRef = useRef(0);
  const recSongNameRef = useRef<string>('');
  const recMimeTypeRef = useRef<string>('audio/webm');
  const countInTimersRef = useRef<number[]>([]);
  const isRecordingRef = useRef(false);
  isRecordingRef.current = isRecording;

  // Take review refs
  const activeTakeRef = useRef<StoredTake | null>(null);
  activeTakeRef.current = activeTake;
  const reviewPlayingRef = useRef(false);
  reviewPlayingRef.current = reviewPlaying;
  const reviewMixWithSongRef = useRef(true);
  reviewMixWithSongRef.current = reviewMixWithSong;
  const micSyncOffsetMsRef = useRef(micSyncOffsetMs);
  micSyncOffsetMsRef.current = micSyncOffsetMs;

  const matchStatsRef = useRef({ hits: 0, total: 0 });
  const accuracyBufferRef = useRef(new BrickAccuracyBuffer(60000));
  const accumulatorRef = useRef(new VocalTakeAccumulator());
  const lastCueKeyRef = useRef('');

  // Load saved lyrics & IndexedDB takes whenever song changes
  useEffect(() => {
    setLyricsRaw(loadSongLyricsRaw(vocalFileName));
    if (!vocalFileName) {
      setSavedTakes([]);
      return;
    }
    let cancelled = false;
    void listTakesForSong(vocalFileName).then((items) => {
      if (!cancelled) setSavedTakes(items);
    });
    return () => {
      cancelled = true;
    };
  }, [vocalFileName]);

  const parsedLyrics = useMemo(() => parseLrcLyrics(lyricsRaw), [lyricsRaw]);
  const parsedLyricsRef = useRef(parsedLyrics);
  parsedLyricsRef.current = parsedLyrics;

  // Base bricks segmented from extracted pitch curve
  const baseBricks = useMemo(
    () => segmentCurveToBricks(referenceCurve, settings.rootSaMidi).bricks,
    [referenceCurve, settings.rootSaMidi]
  );

  // Apply Octave Shift (-1 / 0 / +1 Oct = ±12 semitones) cleanly to bricks without altering audio speed
  const songBricks = useMemo(() => {
    if (octaveShift === 0) return baseBricks;
    const shiftSt = octaveShift * 12;
    return baseBricks.map((b) => {
      const shiftedMidi = Math.max(36, Math.min(84, b.midi + shiftSt));
      const sw = getSwaraForMidi(shiftedMidi, settings.rootSaMidi);
      return {
        ...b,
        midi: shiftedMidi,
        semitoneOffset: shiftedMidi - settings.rootSaMidi,
        westernNote: sw.westernNote,
        swaraShort: sw.short,
        octave: sw.octave,
      };
    });
  }, [baseBricks, octaveShift, settings.rootSaMidi]);

  const songBricksRef = useRef(songBricks);
  songBricksRef.current = songBricks;

  // Shifted reference curve ref for scoring match accuracy with octaveShift
  const referenceCurveRef = useRef<ReferencePitchPoint[] | null>(null);
  referenceCurveRef.current = referenceCurve;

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
  }, [referenceCurve, durationSec, octaveShift, settings.rootSaMidi]);

  // Helper: push current audio mode & volume state into SongAudioGraph nodes
  const syncSongGraphGains = useCallback(() => {
    const useInst = activeStemRef.current === 'instrumental' && bgUrlPresentRef.current;
    const isReviewing = Boolean(activeTakeRef.current) && reviewPlayingRef.current;

    if (isReviewing) {
      const mixGain = reviewMixWithSongRef.current ? reviewSongVol : 0;
      if (vocalGraphRef.current) {
        vocalGraphRef.current.applySettings({
          mode: useInst ? 'muted' : audioModeRef.current === 'muted' ? 'full' : audioModeRef.current,
          volume: useInst ? 0 : mixGain,
          vocalFilterOn: false,
        });
      }
      if (bgGraphRef.current) {
        bgGraphRef.current.applySettings({
          mode: useInst ? 'full' : 'muted',
          volume: useInst ? mixGain : 0,
          vocalFilterOn: false,
          bypassKaraokeCut: true,
        });
      }
      return;
    }

    if (vocalGraphRef.current) {
      vocalGraphRef.current.applySettings({
        mode: useInst ? 'muted' : audioModeRef.current,
        volume: useInst ? 0 : songVolumeRef.current,
        vocalFilterOn: vocalFilterOnRef.current,
      });
    }
    if (bgGraphRef.current) {
      bgGraphRef.current.applySettings({
        mode: useInst ? audioModeRef.current : 'muted',
        volume: useInst ? songVolumeRef.current : 0,
        vocalFilterOn: false,
        bypassKaraokeCut: true,
      });
    }
  }, [reviewSongVol]);

  // Ensure Web Audio graphs exist (safely cached via WeakMap — never calls createMediaElementSource twice!)
  const ensureSongAudioRouting = useCallback(async () => {
    const ctx = await audioEngine.ensureContext();
    if (vocalAudioRef.current && !vocalGraphRef.current) {
      enablePitchPreservation(vocalAudioRef.current);
      vocalGraphRef.current = new SongAudioGraph(ctx, vocalAudioRef.current);
    }
    if (bgAudioRef.current && !bgGraphRef.current) {
      enablePitchPreservation(bgAudioRef.current);
      bgGraphRef.current = new SongAudioGraph(ctx, bgAudioRef.current);
    }
    syncSongGraphGains();
  }, [syncSongGraphGains]);

  const ensureReviewVoiceRouting = useCallback(async () => {
    const ctx = await audioEngine.ensureContext();
    if (reviewAudioRef.current && !voicePolishRef.current) {
      voicePolishRef.current = new VoicePolishChain(ctx, reviewAudioRef.current);
    }
    voicePolishRef.current?.applySettings({
      polishEnabled: studioPolish,
      volume: reviewVoiceVol,
    });
  }, [studioPolish, reviewVoiceVol]);

  // Sync gains & filters reactively
  useEffect(() => {
    syncSongGraphGains();
  }, [audioMode, songVolume, vocalFilterOn, activeStem, bgUrl, reviewPlaying, reviewMixWithSong, reviewSongVol, syncSongGraphGains]);

  useEffect(() => {
    voicePolishRef.current?.applySettings({
      polishEnabled: studioPolish,
      volume: reviewVoiceVol,
    });
  }, [studioPolish, reviewVoiceVol]);

  // Sync playbackRate with pitch preservation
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

  // Silence brick guide whenever turned off or paused
  useEffect(() => {
    if (!brickGuideOn || !isPlaying || reviewPlaying) {
      brickGuideRef.current.silence();
    }
  }, [brickGuideOn, isPlaying, reviewPlaying]);

  const clearCountInTimers = useCallback(() => {
    for (const id of countInTimersRef.current) {
      window.clearTimeout(id);
    }
    countInTimersRef.current = [];
    setCountInValue(null);
  }, []);

  const stopRecordingTake = useCallback(() => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors
      }
    }
  }, []);

  // Full cleanup on unmount (save active partial recording safely, release URLs & audio nodes)
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      scanAbortRef.current?.abort();
      for (const id of countInTimersRef.current) {
        window.clearTimeout(id);
      }
      countInTimersRef.current = [];
      if (recTimerRef.current !== null) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      brickGuideRef.current.dispose();

      vocalAudioRef.current?.pause();
      bgAudioRef.current?.pause();
      reviewAudioRef.current?.pause();

      vocalGraphRef.current?.disconnect();
      bgGraphRef.current?.disconnect();
      voicePolishRef.current?.disconnect();
      vocalGraphRef.current = null;
      bgGraphRef.current = null;
      voicePolishRef.current = null;

      if (vocalUrlRef.current) {
        URL.revokeObjectURL(vocalUrlRef.current);
        vocalUrlRef.current = null;
      }
      if (bgUrlRef.current) {
        URL.revokeObjectURL(bgUrlRef.current);
        bgUrlRef.current = null;
      }
      if (reviewUrlRef.current) {
        URL.revokeObjectURL(reviewUrlRef.current);
        reviewUrlRef.current = null;
      }
      cachedMono16kRef.current = null;
    };
  }, []);

  const reportScanProgress = useCallback((p: number, force = false) => {
    const clamped = Math.max(0, Math.min(1, p));
    const now = performance.now();
    const prev = lastProgressUiRef.current;
    if (force || clamped >= 0.999 || Math.abs(clamped - prev.val) >= 0.03 || now - prev.at >= 250) {
      lastProgressUiRef.current = { val: clamped, at: now };
      setScanProgress(clamped);
    }
  }, []);

  const handleCancelScan = useCallback(() => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setIsScanning(false);
    setScanProgress(0);
    setScanError('Scan canceled. You can switch to Fast YIN or re-run SwiftF0 AI anytime.');
  }, []);

  // Offline pitch curve scan helper (SwiftF0 AI Web Worker default, Fast YIN on cached 16kHz PCM)
  const runExtraction = useCallback(
    async (
      mono16k: Float32Array,
      engine: PitchEngineMode = pitchEngine,
      rangeId: VocalRangeId = vocalRange
    ) => {
      scanAbortRef.current?.abort();
      const controller = new AbortController();
      scanAbortRef.current = controller;

      const range = VOCAL_RANGES[rangeId];
      lastProgressUiRef.current = { val: -1, at: 0 };
      setIsScanning(true);
      reportScanProgress(0, true);
      setScanError(null);
      setSaApplied(false);

      const runYin = async (label: string) => {
        setActiveEngineLabel(label);
        const rawCurve = await extractPitchCurveFromMono(mono16k, SWIFTF0_SAMPLE_RATE, {
          hopMs: 25,
          signal: controller.signal,
          onProgress: (p) => reportScanProgress(p),
        });
        if (controller.signal.aborted) return null;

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
            finalCurve = await extractPitchWithSwiftF0FromMono(mono16k, {
              fmin: range.fmin,
              fmax: range.fmax,
              signal: controller.signal,
              onProgress: (p) => reportScanProgress(p),
            });
            if (!controller.signal.aborted) {
              setEngineStatus({ kind: 'swiftf0' });
            }
          } catch (err) {
            if (controller.signal.aborted) return;
            const reason = formatShortErrorReason(err);
            console.warn('[SwiftF0] Falling back to YIN:', err);
            setEngineStatus({ kind: 'fallback', reason });
            reportScanProgress(0, true);
            finalCurve = await runYin(`Fallback: YIN (${reason})`);
          }
        } else {
          setEngineStatus({ kind: 'yin' });
          finalCurve = await runYin(vocalFilterOnRef.current ? 'Fast YIN (Filtered)' : 'Fast YIN');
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
    [pitchEngine, vocalRange, reportScanProgress]
  );

  const handleEngineChange = (nextEngine: PitchEngineMode) => {
    setPitchEngine(nextEngine);
    if (cachedMono16kRef.current) {
      void runExtraction(cachedMono16kRef.current, nextEngine, vocalRange);
    }
  };

  const handleVocalRangeChange = (nextRange: VocalRangeId) => {
    setVocalRange(nextRange);
    if (cachedMono16kRef.current) {
      void runExtraction(cachedMono16kRef.current, pitchEngine, nextRange);
    }
  };

  const closeActiveTake = useCallback(() => {
    if (reviewAudioRef.current) {
      reviewAudioRef.current.pause();
    }
    setReviewPlaying(false);
    setReviewTimeSec(0);
    setActiveTake(null);
    if (reviewUrlRef.current) {
      URL.revokeObjectURL(reviewUrlRef.current);
      reviewUrlRef.current = null;
    }
    setReviewUrl(null);
  }, []);

  const handleVocalUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    scanAbortRef.current?.abort();
    clearCountInTimers();
    stopRecordingTake();
    closeActiveTake();
    setIsPlaying(false);
    brickGuideRef.current.silence();
    vocalAudioRef.current?.pause();
    bgAudioRef.current?.pause();
    setLoopA(null);
    setLoopB(null);
    setCurrentTimeSec(0);
    setDurationSec(0);
    setActiveStem('original');
    referenceTimeMsRef.current = 0;

    cachedMono16kRef.current = null;
    setReferenceCurve(null);
    setDetectedSa(null);
    setSaApplied(false);
    setEngineStatus({ kind: 'idle' });
    matchStatsRef.current = { hits: 0, total: 0 };
    setMatchAccuracy(null);
    setInRangeNow(null);
    setRecordError(null);

    if (vocalUrlRef.current) URL.revokeObjectURL(vocalUrlRef.current);
    const nextUrl = URL.createObjectURL(file);
    setVocalUrl(nextUrl);
    setVocalFileName(file.name);
    setScanError(null);
    setIsScanning(true);
    reportScanProgress(0.02, true);

    try {
      // Reuse single AudioContext, decode once, resample to compact 16 kHz mono PCM,
      // and immediately release the heavy stereo AudioBuffer so mobile RAM stays flat.
      const ctx = await audioEngine.ensureContext();
      const arrayBuf = await file.arrayBuffer();
      const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
      setDurationSec(Number.isFinite(audioBuf.duration) ? audioBuf.duration : 0);
      const mono16k = await resampleToMono16k(audioBuf);
      cachedMono16kRef.current = mono16k;
      await runExtraction(mono16k, pitchEngine, vocalRange);
    } catch {
      setIsScanning(false);
      setScanError('Could not decode audio. Try an MP3 or WAV file.');
    }
  };

  const handleBgUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (bgUrlRef.current) URL.revokeObjectURL(bgUrlRef.current);
    const nextUrl = URL.createObjectURL(file);
    setBgUrl(nextUrl);
    setBgFileName(file.name);
    setActiveStem('instrumental');

    if (bgAudioRef.current && vocalAudioRef.current) {
      bgAudioRef.current.currentTime = vocalAudioRef.current.currentTime;
    }
  };

  const toggleVocalFilter = () => {
    const next = !vocalFilterOn;
    setVocalFilterOn(next);
    if (cachedMono16kRef.current && pitchEngine === 'yin') {
      void runExtraction(cachedMono16kRef.current, 'yin', vocalRange);
    }
  };

  const seekTo = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, Math.min(durationSec || 0, sec));
      if (vocalAudioRef.current) vocalAudioRef.current.currentTime = clamped;
      if (bgAudioRef.current && bgUrl) bgAudioRef.current.currentTime = clamped;
      referenceTimeMsRef.current = clamped * 1000;
      setCurrentTimeSec(clamped);
    },
    [durationSec, bgUrl]
  );

  const startPlaybackInternal = useCallback(async (): Promise<boolean> => {
    const vocalEl = vocalAudioRef.current;
    if (!vocalEl || !vocalUrl) return false;

    try {
      await ensureSongAudioRouting();
    } catch {
      setScanError('Audio playback could not start. Tap Play again.');
      return false;
    }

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
      syncSongGraphGains();
      return true;
    } catch {
      setScanError('Playback blocked — tap Play again.');
      return false;
    }
  }, [vocalUrl, bgUrl, durationSec, loopA, loopB, speed, ensureSongAudioRouting, syncSongGraphGains]);

  const pauseAll = useCallback(() => {
    clearCountInTimers();
    if (isRecordingRef.current) {
      stopRecordingTake();
    }
    vocalAudioRef.current?.pause();
    bgAudioRef.current?.pause();
    brickGuideRef.current.silence();
    setIsPlaying(false);
  }, [clearCountInTimers, stopRecordingTake]);

  const togglePlay = useCallback(async () => {
    if (!vocalUrl) return;
    if (activeTakeRef.current && reviewPlayingRef.current) {
      reviewAudioRef.current?.pause();
      setReviewPlaying(false);
    }
    if (isPlaying || countInValue !== null) {
      pauseAll();
      return;
    }
    await startPlaybackInternal();
  }, [vocalUrl, isPlaying, countInValue, pauseAll, startPlaybackInternal]);

  const startMediaRecorderOnCurrentOffset = useCallback(async () => {
    setRecordError(null);
    if (typeof MediaRecorder === 'undefined') {
      setRecordError('Voice recording is not supported on this device.');
      return false;
    }

    let stream = audioEngine.getMediaStream();
    if (!stream || stream.getAudioTracks().every((t) => t.readyState === 'ended')) {
      const ok = await startMic();
      if (!ok) {
        setRecordError('Enable microphone access to record.');
        return false;
      }
      stream = audioEngine.getMediaStream();
    }
    if (!stream) {
      setRecordError('Microphone stream unavailable.');
      return false;
    }

    // Reset live take accuracy accumulator for clean take score summary
    accumulatorRef.current.reset();
    matchStatsRef.current = { hits: 0, total: 0 };
    setMatchAccuracy(null);

    const mimeType = getPreferredRecorderMimeType();
    try {
      const rec = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recChunksRef.current = [];
      recMimeTypeRef.current = mimeType || rec.mimeType || 'audio/webm';
      recStartOffsetSecRef.current = vocalAudioRef.current?.currentTime ?? 0;
      recSongNameRef.current = vocalFileName ?? 'Untitled Song';
      recStartedAtRef.current = Date.now();

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recChunksRef.current.push(ev.data);
        }
      };

      rec.onstop = () => {
        const chunks = recChunksRef.current;
        recChunksRef.current = [];
        const duration = Math.max(0.2, (Date.now() - recStartedAtRef.current) / 1000);
        const finalMime = recMimeTypeRef.current || 'audio/webm';
        const songKey = recSongNameRef.current;
        const startOffset = recStartOffsetSecRef.current;

        if (recTimerRef.current !== null) {
          window.clearInterval(recTimerRef.current);
          recTimerRef.current = null;
        }

        if (isMountedRef.current) {
          setIsRecording(false);
          setRecordElapsedSec(0);
        }

        if (chunks.length === 0 || duration < 0.35) return;

        const blob = new Blob(chunks, { type: finalMime });
        let scoreSummary: StoredTake['scoreSummary'];
        if (accumulatorRef.current.getSampleCount() >= 4) {
          const sc = accumulatorRef.current.finalize({
            sourceId: `song-${songKey}`,
            sourceType: 'song',
            title: songKey.replace(/\.[^/.]+$/, ''),
            rootSaMidi: settings.rootSaMidi,
          });
          scoreSummary = {
            overallScore: sc.overallScore,
            onPitchPercent: sc.onPitchPercent,
            tuningBiasLabel: sc.tuningBiasLabel,
          };
          if (isMountedRef.current) {
            setScorecard(sc);
          }
        }

        const take: StoredTake = {
          id: `take-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          songName: songKey,
          createdAt: Date.now(),
          durationSec: duration,
          startOffsetSec: startOffset,
          mimeType: finalMime,
          blob,
          scoreSummary,
        };

        void saveTake(take).then((updated) => {
          if (isMountedRef.current && songKey === vocalFileName) {
            setSavedTakes(updated);
          }
        });
      };

      rec.start(250);
      recorderRef.current = rec;
      setIsRecording(true);
      setRecordElapsedSec(0);
      recTimerRef.current = window.setInterval(() => {
        if (isMountedRef.current) {
          setRecordElapsedSec((Date.now() - recStartedAtRef.current) / 1000);
        }
      }, 200);
      return true;
    } catch {
      setRecordError('Could not start voice recorder.');
      return false;
    }
  }, [startMic, vocalFileName, settings.rootSaMidi]);

  const handleToggleRecord = useCallback(async () => {
    if (!vocalUrl) return;

    // Cancel active count-in if tapped again
    if (countInValue !== null) {
      clearCountInTimers();
      return;
    }

    // Stop recording + pause playback cleanly
    if (isRecording) {
      stopRecordingTake();
      vocalAudioRef.current?.pause();
      bgAudioRef.current?.pause();
      brickGuideRef.current.silence();
      setIsPlaying(false);
      return;
    }

    // Close take review playback before recording a new take
    if (activeTakeRef.current) {
      closeActiveTake();
    }

    setRecordError(null);
    // Ensure mic is unlocked BEFORE count-in so playback & recording start simultaneously
    if (micStatus !== 'active') {
      const ok = await startMic();
      if (!ok) {
        setRecordError('Enable microphone access to record.');
        return;
      }
    }

    await ensureSongAudioRouting().catch(() => undefined);

    // If song is at the end, rewind to A or 0 before recording
    const vocalEl = vocalAudioRef.current;
    if (vocalEl && durationSec > 0 && vocalEl.currentTime >= durationSec - 0.1) {
      seekTo(loopA !== null && loopB !== null && loopB > loopA ? loopA : 0);
    }

    const beginNow = async () => {
      const recOk = await startMediaRecorderOnCurrentOffset();
      if (!recOk) return;
      await startPlaybackInternal();
    };

    if (!countInEnabled) {
      await beginNow();
      return;
    }

    // Crisp 3-2-1 count-in with subtle beat clicks
    clearCountInTimers();
    setCountInValue(3);
    void playCountInClick(false);

    const t1 = window.setTimeout(() => {
      if (!isMountedRef.current) return;
      setCountInValue(2);
      void playCountInClick(false);
    }, 650);
    const t2 = window.setTimeout(() => {
      if (!isMountedRef.current) return;
      setCountInValue(1);
      void playCountInClick(true);
    }, 1300);
    const t3 = window.setTimeout(() => {
      if (!isMountedRef.current) return;
      setCountInValue(null);
      countInTimersRef.current = [];
      void beginNow();
    }, 1950);

    countInTimersRef.current = [t1, t2, t3];
  }, [
    vocalUrl,
    countInValue,
    isRecording,
    micStatus,
    startMic,
    ensureSongAudioRouting,
    durationSec,
    loopA,
    loopB,
    seekTo,
    countInEnabled,
    clearCountInTimers,
    stopRecordingTake,
    closeActiveTake,
    startMediaRecorderOnCurrentOffset,
    startPlaybackInternal,
  ]);

  // ─── Take Review Playback Handlers ───
  const handleSelectTake = useCallback(
    (take: StoredTake | null) => {
      if (!take) {
        closeActiveTake();
        return;
      }
      pauseAll();
      if (reviewUrlRef.current) {
        URL.revokeObjectURL(reviewUrlRef.current);
      }
      const nextUrl = URL.createObjectURL(take.blob);
      reviewUrlRef.current = nextUrl;
      setActiveTake(take);
      setReviewUrl(nextUrl);
      setReviewTimeSec(0);
      setReviewPlaying(false);
      // Align song playhead & runway to where this take began
      seekTo(take.startOffsetSec);
    },
    [closeActiveTake, pauseAll, seekTo]
  );

  const handleDeleteTake = useCallback(
    async (id: string) => {
      if (activeTakeRef.current?.id === id) {
        closeActiveTake();
      }
      await deleteTake(id);
      if (vocalFileName) {
        const updated = await listTakesForSong(vocalFileName);
        if (isMountedRef.current) setSavedTakes(updated);
      }
    },
    [closeActiveTake, vocalFileName]
  );

  const syncReviewPositions = useCallback(
    (takeTimeSec: number) => {
      const take = activeTakeRef.current;
      if (!take) return;
      const clampedTakeTime = Math.max(0, Math.min(take.durationSec, takeTimeSec));
      if (reviewAudioRef.current) {
        reviewAudioRef.current.currentTime = clampedTakeTime;
      }
      setReviewTimeSec(clampedTakeTime);

      const songTargetSec = Math.max(
        0,
        Math.min(
          durationSec || take.startOffsetSec + take.durationSec,
          take.startOffsetSec + clampedTakeTime + micSyncOffsetMsRef.current / 1000
        )
      );
      if (vocalAudioRef.current) vocalAudioRef.current.currentTime = songTargetSec;
      if (bgAudioRef.current && bgUrl) bgAudioRef.current.currentTime = songTargetSec;
      referenceTimeMsRef.current = songTargetSec * 1000;
      setCurrentTimeSec(songTargetSec);
    },
    [durationSec, bgUrl]
  );

  const handleToggleReviewPlay = useCallback(async () => {
    const take = activeTakeRef.current;
    const revEl = reviewAudioRef.current;
    if (!take || !revEl || !reviewUrl) return;

    if (reviewPlaying) {
      revEl.pause();
      vocalAudioRef.current?.pause();
      bgAudioRef.current?.pause();
      setReviewPlaying(false);
      return;
    }

    if (isPlaying) {
      pauseAll();
    }

    await ensureReviewVoiceRouting().catch(() => undefined);
    await ensureSongAudioRouting().catch(() => undefined);

    if (revEl.currentTime >= Math.max(0.2, take.durationSec - 0.1)) {
      syncReviewPositions(0);
    } else {
      syncReviewPositions(revEl.currentTime);
    }

    try {
      await revEl.play();
      if (reviewMixWithSongRef.current && vocalUrl) {
        const vocalEl = vocalAudioRef.current;
        if (vocalEl) {
          enablePitchPreservation(vocalEl);
          vocalEl.playbackRate = 1.0;
          await vocalEl.play().catch(() => undefined);
        }
        if (bgAudioRef.current && bgUrl) {
          enablePitchPreservation(bgAudioRef.current);
          bgAudioRef.current.playbackRate = 1.0;
          await bgAudioRef.current.play().catch(() => undefined);
        }
      }
      setReviewPlaying(true);
      syncSongGraphGains();
    } catch {
      setReviewPlaying(false);
    }
  }, [
    reviewUrl,
    reviewPlaying,
    isPlaying,
    pauseAll,
    ensureReviewVoiceRouting,
    ensureSongAudioRouting,
    syncReviewPositions,
    vocalUrl,
    bgUrl,
    syncSongGraphGains,
  ]);

  const handleChangeMicSyncOffsetMs = (ms: number) => {
    const clamped = Math.max(-200, Math.min(200, Math.round(ms)));
    setMicSyncOffsetMs(clamped);
    saveMicSyncOffsetMs(clamped);
  };

  // High-frequency sync loop for brick runway playhead, A–B loop, dual-stem resync, Brick Guide, and Take Review sync
  useEffect(() => {
    let rafId = 0;
    let lastUi = 0;

    const tick = (now: number) => {
      const vocalEl = vocalAudioRef.current;
      const bgEl = bgAudioRef.current;
      const revEl = reviewAudioRef.current;

      // ─── Take Review Playback Mode ───
      if (reviewPlayingRef.current && revEl && activeTakeRef.current) {
        const take = activeTakeRef.current;
        const revT = revEl.currentTime;
        const desiredSongT = Math.max(
          0,
          take.startOffsetSec + revT + micSyncOffsetMsRef.current / 1000
        );

        if (reviewMixWithSongRef.current && vocalEl && !vocalEl.paused) {
          const drift = Math.abs(vocalEl.currentTime - desiredSongT);
          if (drift > 0.045) {
            vocalEl.currentTime = desiredSongT;
          }
          if (bgEl && bgUrl && !bgEl.paused && Math.abs(bgEl.currentTime - desiredSongT) > 0.045) {
            bgEl.currentTime = desiredSongT;
          }
        }

        referenceTimeMsRef.current = desiredSongT * 1000;
        brickGuideRef.current.silence();

        if (now - lastUi > 80) {
          lastUi = now;
          setReviewTimeSec(revT);
          setCurrentTimeSec(desiredSongT);
        }
        rafId = requestAnimationFrame(tick);
        return;
      }

      // ─── Live Song Practice Mode ───
      if (vocalEl) {
        let t = vocalEl.currentTime;

        // A–B Loop check (skip looping while actively recording so takes stay continuous)
        const a = loopARef.current;
        const b = loopBRef.current;
        if (
          isPlayingRef.current &&
          !isRecordingRef.current &&
          a !== null &&
          b !== null &&
          b > a + 0.15 &&
          t >= b
        ) {
          t = a;
          vocalEl.currentTime = a;
          if (bgEl && bgUrl) bgEl.currentTime = a;
        }

        // Auto-resync instrumental stem if drift exceeds 30ms
        if (isPlayingRef.current && bgEl && bgUrl && !bgEl.paused) {
          const drift = Math.abs(bgEl.currentTime - vocalEl.currentTime);
          if (drift > 0.03) {
            bgEl.currentTime = vocalEl.currentTime;
          }
        }

        const tMs = t * 1000;
        referenceTimeMsRef.current = tMs;

        // Soft Brick Guide cue (OFF by default)
        if (isPlayingRef.current && brickGuideOnRef.current) {
          const activeBrick = songBricksRef.current.find(
            (item) => tMs >= item.startMs && tMs <= item.endMs
          );
          if (activeBrick) {
            const freq = 440 * Math.pow(2, (activeBrick.midi - 69) / 12);
            brickGuideRef.current.setFrequency(freq);
          } else {
            brickGuideRef.current.silence();
          }
        }

        if (now - lastUi > 80) {
          lastUi = now;
          setCurrentTimeSec(t);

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
            let bIdx = bricks.findIndex((item) => tMs >= item.startMs && tMs <= item.endMs);
            if (bIdx === -1) bIdx = bricks.findIndex((item) => item.startMs > tMs);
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

  // Live Match Accuracy (%) comparing user mic pitch to target (respecting octaveShift!)
  useEffect(() => {
    let lastUi = 0;
    let lastAccSlice = -1;
    return subscribePitch((sample: PitchSample) => {
      if (!isPlayingRef.current || !referenceCurveRef.current || reviewPlayingRef.current) return;
      const tMs = referenceTimeMsRef.current;
      const refPt = getReferencePitchAtTime(referenceCurveRef.current, tMs);

      if (!refPt || refPt.frequency === null) {
        if (sample.time - lastUi > 120) {
          lastUi = sample.time;
          setInRangeNow(null);
        }
        return;
      }

      // Shift target pitch by ±12 semitones when user activates Octave Shift
      const shiftedTargetFreq = refPt.frequency * Math.pow(2, octaveShiftRef.current);
      const targetMidi = Math.max(
        36,
        Math.min(84, Math.round(69 + 12 * Math.log2(shiftedTargetFreq / 440)))
      );
      const signedCents =
        sample.frequency !== null && sample.frequency > 0
          ? getCentsDifference(sample.frequency, shiftedTargetFreq)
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
      {/* Hidden <audio> elements routed safely via WeakMap cache */}
      <audio
        ref={vocalAudioRef}
        src={vocalUrl ?? undefined}
        preload="auto"
        onLoadedMetadata={(e) => {
          enablePitchPreservation(e.currentTarget);
          if (!durationSec && Number.isFinite(e.currentTarget.duration)) {
            setDurationSec(e.currentTarget.duration || 0);
          }
        }}
        onEnded={() => {
          if (isRecordingRef.current) {
            stopRecordingTake();
          }
          brickGuideRef.current.silence();
          setIsPlaying(false);
          bgAudioRef.current?.pause();
          if (!reviewPlayingRef.current) {
            handleFinalizeSongScore();
          }
        }}
      />
      <audio
        ref={bgAudioRef}
        src={bgUrl ?? undefined}
        preload="auto"
        onLoadedMetadata={(e) => {
          enablePitchPreservation(e.currentTarget);
        }}
      />
      <audio
        ref={reviewAudioRef}
        src={reviewUrl ?? undefined}
        preload="auto"
        onEnded={() => {
          setReviewPlaying(false);
          vocalAudioRef.current?.pause();
          bgAudioRef.current?.pause();
          setReviewTimeSec(0);
        }}
      />

      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
            Song Studio
          </h1>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Upload a song, switch audio modes, record offline takes with count-in, and review with
            studio polish.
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

      {/* Upload Row: Primary Song + Lightweight Optional Instrumental Button */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
        <label className="glass-card flex flex-1 cursor-pointer items-center gap-3 rounded-2xl p-3.5 transition hover:border-[var(--accent-primary)]/50">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-primary-soft)] text-[var(--accent-secondary)] ring-1 ring-[var(--accent-primary)]/30">
            <Mic className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              {vocalFileName ? 'Song Loaded' : 'Upload Song or Vocals'}
            </p>
            <p className="truncate text-[11px] text-[var(--text-secondary)]">
              {vocalFileName || 'MP3 or WAV — extracts pitch bricks offline'}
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

        <div className="flex flex-col justify-center gap-1.5 sm:w-[235px]">
          <label className="glass-pill flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-xs font-semibold text-[var(--accent-secondary)] transition hover:border-[var(--accent-primary)]/50">
            <Music className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {bgFileName ? `Inst: ${bgFileName}` : '+ Load Instrumental (Optional)'}
            </span>
            <input
              type="file"
              accept="audio/*,.mp3,.wav,.m4a"
              onChange={handleBgUpload}
              className="hidden"
            />
          </label>

          {bgUrl && (
            <div className="glass-pill flex rounded-xl p-0.5">
              <button
                type="button"
                onClick={() => setActiveStem('original')}
                className={`flex-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                  activeStem === 'original'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Original
              </button>
              <button
                type="button"
                onClick={() => setActiveStem('instrumental')}
                className={`flex-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                  activeStem === 'instrumental'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Instrumental
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Pitch Engine Toggle, Vocal Range Selector & Stem Splitter Link */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="glass-pill inline-flex rounded-xl p-0.5">
            <button
              type="button"
              id="btn-engine-swiftf0"
              onClick={() => handleEngineChange('swiftf0')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                pitchEngine === 'swiftf0'
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Cpu className="h-3 w-3" />
              SwiftF0 AI
            </button>
            <button
              type="button"
              id="btn-engine-yin"
              onClick={() => handleEngineChange('yin')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                pitchEngine === 'yin'
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Zap className="h-3 w-3" />
              Fast YIN
            </button>
          </div>

          <div className="glass-pill inline-flex rounded-xl p-0.5">
            {(['low', 'high'] as const).map((id) => (
              <button
                key={id}
                type="button"
                id={`btn-range-${id}`}
                onClick={() => handleVocalRangeChange(id)}
                className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                  vocalRange === id
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {id === 'low' ? 'Low (65–800)' : 'High (120–1200)'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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

          <a
            href="https://vocalremover.org"
            target="_blank"
            rel="noopener noreferrer"
            className="glass-pill inline-flex min-h-[30px] items-center gap-1 rounded-xl px-2.5 text-[11px] font-medium text-[var(--accent-secondary)] transition hover:border-[var(--accent-primary)]/50"
          >
            Split Stems
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Extraction progress / Auto-Detect Key banner */}
      {(isScanning || scanError || detectedSa) && (
        <div className="glass-card rounded-2xl px-4 py-3">
          {isScanning ? (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-2 font-medium text-[var(--accent-secondary)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Scanning pitch with {activeEngineLabel}…
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="tabular-nums font-mono text-[var(--text-secondary)]">
                    {Math.round(scanProgress * 100)}%
                  </span>
                  {pitchEngine === 'swiftf0' && cachedMono16kRef.current && (
                    <button
                      type="button"
                      id="btn-switch-fast-yin"
                      onClick={() => handleEngineChange('yin')}
                      className="glass-pill inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold text-[var(--accent-secondary)] transition hover:border-[var(--accent-primary)]/55"
                    >
                      <Zap className="h-3 w-3" />
                      Fast YIN
                    </button>
                  )}
                  <button
                    type="button"
                    id="btn-cancel-scan"
                    onClick={handleCancelScan}
                    className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-[var(--brick-miss)]/40 bg-[var(--brick-miss-soft)] px-2.5 text-[11px] font-semibold text-[var(--brick-miss)] transition hover:border-[var(--brick-miss)]/70"
                  >
                    <X className="h-3 w-3" />
                    Cancel Scan
                  </button>
                </div>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/50">
                <div
                  className="h-full rounded-full bg-[var(--accent-primary)] transition-[width] duration-150"
                  style={{ width: `${Math.round(scanProgress * 100)}%` }}
                />
              </div>
              <p className="mt-1.5 text-[10.5px] text-[var(--text-muted)]">
                Running off the UI thread so playback and controls stay responsive.
              </p>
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

      {/* Minimalist Cinema Brick Runway + 3-2-1 Count-In Overlay + Bottom Melody Minimap */}
      <div className="glass-card relative overflow-hidden rounded-2xl !bg-black shadow-2xl">
        <PitchGraph
          targetBricks={songBricks}
          referenceCurve={null}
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

        {countInValue !== null && !fullscreenOpen && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/55">
            <span className="tabular-nums font-display text-7xl font-black tracking-tight text-[var(--accent-primary)] drop-shadow">
              {countInValue}
            </span>
            <span className="mt-1 text-xs font-semibold uppercase tracking-[0.2em] text-white/80">
              Get ready to sing
            </span>
          </div>
        )}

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

      {/* Synced Lyrics Drawer */}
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

      {/* Playback, Recording, Audio Modes, Brick Guide & Octave Shift Deck */}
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

        {/* Main Transport: Play/Pause, Record, 3-2-1 Count-In, Speed */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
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

            <button
              type="button"
              id="btn-song-record"
              onClick={() => void handleToggleRecord()}
              disabled={!vocalUrl}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-3.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                isRecording
                  ? 'bg-[var(--brick-miss-soft)] text-[var(--brick-miss)] ring-1 ring-[var(--brick-miss)]/55'
                  : countInValue !== null
                  ? 'bg-[var(--pitch-close)]/20 text-[var(--pitch-close)] ring-1 ring-[var(--pitch-close)]/50'
                  : 'border border-[var(--brick-miss)]/35 bg-[var(--brick-miss-soft)] text-[var(--brick-miss)] hover:border-[var(--brick-miss)]/60'
              }`}
            >
              {isRecording ? (
                <>
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--brick-miss)]" />
                  <Square className="h-3 w-3 fill-current" />
                  <span className="tabular-nums font-mono">{formatTime(recordElapsedSec)}</span>
                </>
              ) : countInValue !== null ? (
                <>
                  <Timer className="h-3.5 w-3.5" />
                  <span className="tabular-nums">Count {countInValue}…</span>
                </>
              ) : (
                <>
                  <Circle className="h-3 w-3 fill-current" />
                  Record
                </>
              )}
            </button>

            <button
              type="button"
              id="btn-count-in-toggle"
              onClick={() => setCountInEnabled((v) => !v)}
              className={`inline-flex min-h-[38px] items-center gap-1 rounded-xl px-2.5 text-[11px] font-semibold transition ${
                countInEnabled
                  ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-secondary)] ring-1 ring-[var(--accent-primary)]/45'
                  : 'glass-pill text-[var(--text-muted)]'
              }`}
              title="3-2-1 audio & visual count-in before recording"
            >
              <Timer className="h-3 w-3" />
              3-2-1 {countInEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          {/* Pitch-Preserving Speed Selector */}
          <div className="glass-pill flex items-center gap-1 rounded-xl p-1">
            {SPEED_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setSpeed(opt)}
                className={`tabular-nums rounded-lg px-2 py-1.5 font-mono text-xs font-semibold transition ${
                  speed === opt
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.toFixed(opt === 0.75 ? 2 : 1)}x
              </button>
            ))}
          </div>
        </div>

        {recordError && (
          <p className="mt-2 text-xs text-[var(--brick-miss)]">{recordError}</p>
        )}

        {/* 4-Mode Song Audio Selector (Full / Low / Karaoke / Muted) + Volume */}
        <div className="mt-4 flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Audio Mode
            </span>
            <div className="glass-pill inline-flex rounded-xl p-0.5">
              {SONG_AUDIO_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  id={`btn-audio-mode-${m.id}`}
                  onClick={() => setAudioMode(m.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    audioMode === m.id
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:w-52">
            {audioMode === 'muted' ? (
              <VolumeX className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent-secondary)]" />
            )}
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={audioMode === 'muted'}
              value={songVolume}
              onChange={(e) => setSongVolume(parseFloat(e.target.value))}
              aria-label="Song output volume"
              className="studio-slider flex-1"
            />
            <span className="tabular-nums w-8 text-right font-mono text-[11px] text-[var(--text-secondary)]">
              {audioMode === 'muted'
                ? '0%'
                : audioMode === 'low'
                ? `${Math.round(songVolume * 25)}%`
                : `${Math.round(songVolume * 100)}%`}
            </span>
          </div>
        </div>

        {/* Brick Guide, Octave Shift (-1 / 0 / +1), A-B Loop & Vocal Filter */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              id="btn-brick-guide"
              onClick={() => setBrickGuideOn((v) => !v)}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-3 text-[11px] font-semibold transition ${
                brickGuideOn
                  ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-secondary)] ring-1 ring-[var(--accent-primary)]/50'
                  : 'glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              title="Soft muted tone following the active target brick"
            >
              {brickGuideOn ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
              Brick Guide {brickGuideOn ? 'ON' : 'OFF'}
            </button>

            <div className="glass-pill inline-flex items-center gap-0.5 rounded-xl p-0.5">
              {([-1, 0, 1] as const).map((oct) => (
                <button
                  key={oct}
                  type="button"
                  id={`btn-octave-${oct}`}
                  onClick={() => setOctaveShift(oct)}
                  className={`tabular-nums rounded-lg px-2 py-1 font-mono text-[11px] font-semibold transition ${
                    octaveShift === oct
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {oct === 0 ? '0' : oct > 0 ? '+1 Oct' : '-1 Oct'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={!vocalUrl}
              onClick={handleSetA}
              className={`tabular-nums inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition disabled:opacity-40 ${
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
              className={`tabular-nums inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition disabled:opacity-40 ${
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
                className="glass-pill inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--brick-miss)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleVocalFilter}
              title="300–3400 Hz bandpass filter for mixed MP3s"
              className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition ${
                vocalFilterOn
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                  : 'glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Filter className="h-3 w-3" />
              Vocal Filter
            </button>
          </div>
        </div>
      </div>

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
            void startPlaybackInternal();
          }}
          onClose={() => setScorecard(null)}
        />
      )}

      {/* My Takes Studio Review & Playback Mixer */}
      <TakeReviewDrawer
        songName={vocalFileName}
        takes={savedTakes}
        activeTake={activeTake}
        onSelectTake={handleSelectTake}
        onDeleteTake={(id) => void handleDeleteTake(id)}
        hasSongLoaded={Boolean(vocalUrl)}
        reviewPlaying={reviewPlaying}
        reviewTimeSec={reviewTimeSec}
        reviewMixWithSong={reviewMixWithSong}
        onToggleMixWithSong={setReviewMixWithSong}
        reviewVoiceVol={reviewVoiceVol}
        onChangeVoiceVol={setReviewVoiceVol}
        reviewSongVol={reviewSongVol}
        onChangeSongVol={setReviewSongVol}
        studioPolish={studioPolish}
        onToggleStudioPolish={() => setStudioPolish((v) => !v)}
        micSyncOffsetMs={micSyncOffsetMs}
        onChangeMicSyncOffsetMs={handleChangeMicSyncOffsetMs}
        onToggleReviewPlay={() => void handleToggleReviewPlay()}
        onSeekReview={(sec) => syncReviewPositions(sec)}
      />

      {/* Fullscreen Horizontal (Landscape) Cinema Mode */}
      <CinemaFullscreen
        open={fullscreenOpen}
        title={vocalFileName ? vocalFileName.replace(/\.[^/.]+$/, '') : 'Song Studio'}
        onExit={() => setFullscreenOpen(false)}
        controls={
          <>
            <span className="tabular-nums rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[11px] font-semibold text-[var(--brick-hit)]">
              {matchAccuracy !== null ? `${matchAccuracy}%` : '—'}
            </span>
            <div className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
              {SONG_AUDIO_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setAudioMode(m.id)}
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition ${
                    audioMode === m.id
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {m.short}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleToggleRecord()}
              className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold ${
                isRecording
                  ? 'bg-[var(--brick-miss-soft)] text-[var(--brick-miss)] ring-1 ring-[var(--brick-miss)]/55'
                  : 'border border-[var(--brick-miss)]/40 bg-[var(--brick-miss-soft)] text-[var(--brick-miss)]'
              }`}
              title={isRecording ? 'Stop recording' : 'Record take'}
            >
              {isRecording ? (
                <>
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--brick-miss)]" />
                  <span className="tabular-nums font-mono">{formatTime(recordElapsedSec)}</span>
                </>
              ) : (
                <>
                  <Circle className="h-2.5 w-2.5 fill-current" />
                  Rec
                </>
              )}
            </button>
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
            <div className="relative min-h-0 flex-1">
              <PitchGraph
                targetBricks={songBricks}
                referenceCurve={null}
                referenceTimeMsRef={referenceTimeMsRef}
                accuracyBufferRef={accuracyBufferRef}
                windowMs={5200}
                cinemaMode
                rotated={rotated}
                cuePrimary={cueOverlay.primary}
                cueProgress={cueOverlay.progress}
                cueSecondary={cueOverlay.secondary}
              />
              {countInValue !== null && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/60">
                  <span className="tabular-nums font-display text-8xl font-black text-[var(--accent-primary)]">
                    {countInValue}
                  </span>
                </div>
              )}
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
    </div>
  );
};
