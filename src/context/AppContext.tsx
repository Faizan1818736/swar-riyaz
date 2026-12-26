import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AppSettings,
  EarStats,
  MicStatus,
  PitchSample,
} from '../types';
import {
  DEFAULT_SA_MIDI,
  findNearestSwara,
  getSemitonesFromSa,
  midiToFrequency,
} from '../music/swaras';
import { audioEngine } from '../audio/audioEngine';

const SETTINGS_KEY = 'swarriyaz_settings_v1';
const EAR_STATS_KEY = 'swarriyaz_ear_stats_v1';
const LESSON_SCORES_KEY = 'swarriyaz_lesson_scores_v1';
const BREATH_BEST_KEY = 'swarriyaz_best_breath_sec_v1';

const DEFAULT_SETTINGS: AppSettings = {
  rootSaMidi: DEFAULT_SA_MIDI, // C#3 (Male default)
  tuningSystem: 'just',
  scaleMode: 'all12',
  micSensitivity: 55,
  smoothingEnabled: true,
  tanpuraPattern: 'sa-pa-sa',
  tanpuraVolume: 0.45,
  referenceVolume: 0.65,
  referenceMuted: false,
  metronomeEnabled: true,
  zoomSemitones: 18,
  talaId: 'keherwa',
  talaBpm: 92,
  talaVolume: 0.5,
  showClassicalTerms: false,
};

const DEFAULT_EAR_STATS: EarStats = {
  currentStreak: 0,
  bestStreak: 0,
  totalHits: 0,
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    return fallback;
  }
}

function loadScores(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(LESSON_SCORES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function loadBestBreath(): number {
  try {
    const raw = window.localStorage.getItem(BREATH_BEST_KEY);
    const val = raw ? parseFloat(raw) : 0;
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

export type PitchFrameListener = (sample: PitchSample) => void;

interface AppContextValue {
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  saFreq: number;
  micStatus: MicStatus;
  micError: string | null;
  startMic: () => Promise<boolean>;
  stopMic: () => void;
  toggleMic: () => Promise<void>;
  tanpuraPlaying: boolean;
  toggleTanpura: () => Promise<void>;
  startTanpura: () => Promise<void>;
  stopTanpura: () => void;
  talaPlaying: boolean;
  talaBeat: number; // 1-indexed active beat (0 when stopped)
  talaBol: string;
  toggleTala: () => Promise<void>;
  stopTala: () => void;
  playReferenceNote: (
    frequency: number,
    durationSec?: number,
    options?: { ignoreMute?: boolean; gainScale?: number }
  ) => Promise<void>;
  playMetronomeClick: (isAccent?: boolean) => Promise<void>;
  playSuccessChime: () => Promise<void>;
  earStats: EarStats;
  recordEarHit: () => void;
  resetEarStreak: () => void;
  bestBreathHoldSec: number;
  updateBestBreathHold: (seconds: number) => void;
  lessonBestScores: Record<string, number>;
  saveLessonScore: (lessonId: string, score: number) => void;
  pitchHistoryRef: React.MutableRefObject<PitchSample[]>;
  latestPitchRef: React.MutableRefObject<PitchSample>;
  subscribePitch: (listener: PitchFrameListener) => () => void;
  clearPitchHistory: () => void;
  cinemaFullscreen: boolean;
  setCinemaFullscreen: (open: boolean) => void;
}

const EMPTY_SAMPLE: PitchSample = {
  time: 0,
  frequency: null,
  rawFrequency: null,
  rms: 0,
  clarity: 0,
  semitonesFromSa: null,
  centsOffset: null,
  nearestSwara: null,
};

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<AppSettings>(() =>
    loadJson<AppSettings>(SETTINGS_KEY, DEFAULT_SETTINGS)
  );
  const [earStats, setEarStats] = useState<EarStats>(() =>
    loadJson<EarStats>(EAR_STATS_KEY, DEFAULT_EAR_STATS)
  );
  const [lessonBestScores, setLessonBestScores] = useState<Record<string, number>>(loadScores);
  const [bestBreathHoldSec, setBestBreathHoldSec] = useState<number>(loadBestBreath);
  const [micStatus, setMicStatus] = useState<MicStatus>(audioEngine.getMicStatus());
  const [micError, setMicError] = useState<string | null>(null);
  const [tanpuraPlaying, setTanpuraPlaying] = useState(false);
  const [talaPlaying, setTalaPlaying] = useState(false);
  const [talaBeat, setTalaBeat] = useState(0);
  const [talaBol, setTalaBol] = useState('');
  const [cinemaFullscreen, setCinemaFullscreen] = useState(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const pitchHistoryRef = useRef<PitchSample[]>([]);
  const latestPitchRef = useRef<PitchSample>(EMPTY_SAMPLE);
  const pitchListenersRef = useRef<Set<PitchFrameListener>>(new Set());

  const saFreq = useMemo(() => midiToFrequency(settings.rootSaMidi), [settings.rootSaMidi]);
  const saFreqRef = useRef(saFreq);
  saFreqRef.current = saFreq;

  // Persist settings and keep synths updated
  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
    audioEngine.tanpura.updateConfig(saFreq, settings.tanpuraPattern);
    audioEngine.tanpura.setVolume(settings.tanpuraVolume);
    audioEngine.reference.setVolume(settings.referenceVolume);
    audioEngine.reference.setMuted(settings.referenceMuted);
    audioEngine.tala.updateConfig(settings.talaId, settings.talaBpm, settings.talaVolume);
  }, [settings, saFreq]);

  useEffect(() => {
    try {
      window.localStorage.setItem(EAR_STATS_KEY, JSON.stringify(earStats));
    } catch {
      // Ignore
    }
  }, [earStats]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LESSON_SCORES_KEY, JSON.stringify(lessonBestScores));
    } catch {
      // Ignore
    }
  }, [lessonBestScores]);

  useEffect(() => {
    try {
      window.localStorage.setItem(BREATH_BEST_KEY, bestBreathHoldSec.toFixed(1));
    } catch {
      // Ignore
    }
  }, [bestBreathHoldSec]);

  // Subscribe to AudioEngine mic status changes
  useEffect(() => {
    return audioEngine.subscribe((status, error) => {
      setMicStatus(status);
      setMicError(error);
    });
  }, []);

  // Global 60fps pitch sampling loop when microphone is active
  useEffect(() => {
    if (micStatus !== 'active') {
      latestPitchRef.current = { ...EMPTY_SAMPLE, time: performance.now() };
      return;
    }

    let rafId = 0;
    const MAX_HISTORY_MS = 14000;

    const tick = (now: number) => {
      const s = settingsRef.current;
      const frame = audioEngine.readPitchFrame(s.micSensitivity, s.smoothingEnabled, now);

      if (frame) {
        let semitonesFromSa: number | null = null;
        let centsOffset: number | null = null;
        let nearestSwara = null;

        if (frame.frequency !== null) {
          semitonesFromSa = getSemitonesFromSa(frame.frequency, saFreqRef.current);
          nearestSwara = findNearestSwara(
            frame.frequency,
            saFreqRef.current,
            s.tuningSystem,
            'all12'
          );
          centsOffset = nearestSwara.centsOffset;
        }

        const sample: PitchSample = {
          time: now,
          frequency: frame.frequency,
          rawFrequency: frame.rawFrequency,
          rms: frame.rms,
          clarity: frame.clarity,
          semitonesFromSa,
          centsOffset,
          nearestSwara,
        };

        latestPitchRef.current = sample;

        const history = pitchHistoryRef.current;
        history.push(sample);
        const cutoff = now - MAX_HISTORY_MS;
        while (history.length > 0 && history[0].time < cutoff) {
          history.shift();
        }

        pitchListenersRef.current.forEach((fn) => fn(sample));
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [micStatus]);

  // Clean up audio on unmount
  useEffect(() => {
    return () => {
      audioEngine.tanpura.stop();
      audioEngine.tala.stop();
    };
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const startMic = useCallback(async () => {
    return audioEngine.startMicrophone();
  }, []);

  const stopMic = useCallback(() => {
    audioEngine.stopMicrophone();
  }, []);

  const toggleMic = useCallback(async () => {
    if (audioEngine.getMicStatus() === 'active') {
      audioEngine.stopMicrophone();
    } else {
      await audioEngine.startMicrophone();
    }
  }, []);

  const startTanpura = useCallback(async () => {
    const ctx = await audioEngine.ensureContext();
    const s = settingsRef.current;
    audioEngine.tanpura.start(ctx, saFreqRef.current, s.tanpuraPattern, s.tanpuraVolume);
    setTanpuraPlaying(true);
  }, []);

  const stopTanpura = useCallback(() => {
    audioEngine.tanpura.stop();
    setTanpuraPlaying(false);
  }, []);

  const toggleTanpura = useCallback(async () => {
    if (audioEngine.tanpura.isRunning()) {
      audioEngine.tanpura.stop();
      setTanpuraPlaying(false);
    } else {
      await startTanpura();
    }
  }, [startTanpura]);

  const stopTala = useCallback(() => {
    audioEngine.tala.stop();
    setTalaPlaying(false);
    setTalaBeat(0);
    setTalaBol('');
  }, []);

  const toggleTala = useCallback(async () => {
    if (audioEngine.tala.isRunning()) {
      stopTala();
    } else {
      const ctx = await audioEngine.ensureContext();
      const s = settingsRef.current;
      audioEngine.tala.start(ctx, s.talaId, s.talaBpm, s.talaVolume, (beat, bol) => {
        setTalaBeat(beat);
        setTalaBol(bol);
      });
      setTalaPlaying(true);
    }
  }, [stopTala]);

  const playReferenceNote = useCallback(
    async (
      frequency: number,
      durationSec = 0.9,
      options?: { ignoreMute?: boolean; gainScale?: number }
    ) => {
      const ctx = await audioEngine.ensureContext();
      audioEngine.reference.playNote(ctx, frequency, durationSec, options);
    },
    []
  );

  const playMetronomeClick = useCallback(async (isAccent = false) => {
    const ctx = await audioEngine.ensureContext();
    audioEngine.reference.playMetronomeClick(ctx, isAccent);
  }, []);

  const playSuccessChime = useCallback(async () => {
    const ctx = await audioEngine.ensureContext();
    audioEngine.reference.playSuccessChime(ctx);
  }, []);

  const recordEarHit = useCallback(() => {
    setEarStats((prev) => {
      const nextStreak = prev.currentStreak + 1;
      return {
        currentStreak: nextStreak,
        bestStreak: Math.max(prev.bestStreak, nextStreak),
        totalHits: prev.totalHits + 1,
      };
    });
  }, []);

  const resetEarStreak = useCallback(() => {
    setEarStats((prev) => ({
      ...prev,
      currentStreak: 0,
    }));
  }, []);

  const updateBestBreathHold = useCallback((seconds: number) => {
    setBestBreathHoldSec((prev) => (seconds > prev ? seconds : prev));
  }, []);

  const saveLessonScore = useCallback((lessonId: string, score: number) => {
    setLessonBestScores((prev) => {
      const existing = prev[lessonId] ?? 0;
      if (score <= existing) return prev;
      return { ...prev, [lessonId]: score };
    });
  }, []);

  const subscribePitch = useCallback((listener: PitchFrameListener) => {
    pitchListenersRef.current.add(listener);
    return () => {
      pitchListenersRef.current.delete(listener);
    };
  }, []);

  const clearPitchHistory = useCallback(() => {
    pitchHistoryRef.current = [];
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      settings,
      updateSettings,
      saFreq,
      micStatus,
      micError,
      startMic,
      stopMic,
      toggleMic,
      tanpuraPlaying,
      toggleTanpura,
      startTanpura,
      stopTanpura,
      talaPlaying,
      talaBeat,
      talaBol,
      toggleTala,
      stopTala,
      playReferenceNote,
      playMetronomeClick,
      playSuccessChime,
      earStats,
      recordEarHit,
      resetEarStreak,
      bestBreathHoldSec,
      updateBestBreathHold,
      lessonBestScores,
      saveLessonScore,
      pitchHistoryRef,
      latestPitchRef,
      subscribePitch,
      clearPitchHistory,
      cinemaFullscreen,
      setCinemaFullscreen,
    }),
    [
      settings,
      updateSettings,
      saFreq,
      micStatus,
      micError,
      startMic,
      stopMic,
      toggleMic,
      tanpuraPlaying,
      toggleTanpura,
      startTanpura,
      stopTanpura,
      talaPlaying,
      talaBeat,
      talaBol,
      toggleTala,
      stopTala,
      playReferenceNote,
      playMetronomeClick,
      playSuccessChime,
      earStats,
      recordEarHit,
      resetEarStreak,
      bestBreathHoldSec,
      updateBestBreathHold,
      lessonBestScores,
      saveLessonScore,
      subscribePitch,
      clearPitchHistory,
      cinemaFullscreen,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
