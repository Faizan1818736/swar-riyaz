import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Volume2,
  SkipForward,
  Flame,
  Trophy,
  Eye,
  EyeOff,
  CheckCircle2,
  Play,
} from 'lucide-react';
import type { OctaveIndex, PitchSample } from '../types';
import {
  SWARAS,
  getCentsDifference,
  getSemitonesFromSa,
  getSwaraFrequency,
  midiToNoteName,
} from '../music/swaras';
import { useApp } from '../context/AppContext';
import { PitchGraph } from './PitchGraph';
import { MicStatusBanner } from './MicStatusBanner';
import { SwaraGlyph } from './SwaraGlyph';

interface TargetNote {
  semitone: number;
  octave: OctaveIndex;
}

const HOLD_TARGET_MS = 800; // 0.8 seconds
const TOLERANCE_CENTS = 20; // ±20 cents

export const EarTrainer: React.FC = () => {
  const {
    settings,
    saFreq,
    micStatus,
    startMic,
    tanpuraPlaying,
    toggleTanpura,
    startTanpura,
    playReferenceNote,
    playSuccessChime,
    earStats,
    recordEarHit,
    resetEarStreak,
    subscribePitch,
  } = useApp();

  const [target, setTarget] = useState<TargetNote>({ semitone: 0, octave: 0 });
  const [holdProgress, setHoldProgress] = useState(0); // 0..1
  const [statusText, setStatusText] = useState('Tap "Play Note" to start your ear drill');
  const [revealed, setRevealed] = useState(false);
  const [blindMode, setBlindMode] = useState(false);
  const [justScored, setJustScored] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [liveCentsToTarget, setLiveCentsToTarget] = useState<number | null>(null);

  const holdAccumRef = useRef(0);
  const lastFrameTimeRef = useRef<number | null>(null);
  const scoredLockRef = useRef(false);
  const nextRoundTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const targetRef = useRef(target);
  targetRef.current = target;
  const saFreqRef = useRef(saFreq);
  saFreqRef.current = saFreq;
  const tuningRef = useRef(settings.tuningSystem);
  tuningRef.current = settings.tuningSystem;
  const hasStartedRef = useRef(hasStarted);
  hasStartedRef.current = hasStarted;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (nextRoundTimerRef.current !== null) {
        window.clearTimeout(nextRoundTimerRef.current);
        nextRoundTimerRef.current = null;
      }
    };
  }, []);

  const pickRandomNote = useCallback(
    (avoidCurrent = true): TargetNote => {
      const pool: TargetNote[] = SWARAS.filter((s) =>
        settings.scaleMode === 'shuddha' ? s.isShuddha : true
      ).map((s) => ({ semitone: s.semitone, octave: 0 }));

      // Also include Taar Sa for nice range variety
      pool.push({ semitone: 0, octave: 1 });

      const filtered = avoidCurrent
        ? pool.filter(
            (n) => !(n.semitone === targetRef.current.semitone && n.octave === targetRef.current.octave)
          )
        : pool;

      const list = filtered.length > 0 ? filtered : pool;
      return list[Math.floor(Math.random() * list.length)];
    },
    [settings.scaleMode]
  );

  const playTarget = useCallback(
    async (note: TargetNote) => {
      try {
        const freq = getSwaraFrequency(note.semitone, note.octave, saFreqRef.current, tuningRef.current);
        // Always audible even if user muted harmonium guide in Lessons
        await playReferenceNote(freq, 1.35, { ignoreMute: true, gainScale: 1.05 });
      } catch {
        // Ignore blocked audio context errors
      }
    },
    [playReferenceNote]
  );

  const startNextRound = useCallback(
    async (countAsSkip = false) => {
      if (nextRoundTimerRef.current !== null) {
        window.clearTimeout(nextRoundTimerRef.current);
        nextRoundTimerRef.current = null;
      }
      if (!isMountedRef.current) return;

      if (countAsSkip && hasStartedRef.current && !scoredLockRef.current) {
        resetEarStreak();
      }
      if (!tanpuraPlaying) {
        await startTanpura().catch(() => undefined);
      }
      if (!isMountedRef.current) return;
      if (micStatus !== 'active') {
        await startMic().catch(() => false);
      }
      if (!isMountedRef.current) return;

      const next = pickRandomNote(true);
      setTarget(next);
      setHasStarted(true);
      setJustScored(false);
      setHoldProgress(0);
      setLiveCentsToTarget(null);
      holdAccumRef.current = 0;
      lastFrameTimeRef.current = null;
      scoredLockRef.current = false;
      setStatusText('Listen closely, then sing and hold it steady');
      await playTarget(next);
    },
    [pickRandomNote, playTarget, resetEarStreak, tanpuraPlaying, startTanpura, micStatus, startMic]
  );

  // Evaluate live vocal pitch against hidden target swara
  useEffect(() => {
    let lastUiUpdate = 0;

    return subscribePitch((sample: PitchSample) => {
      if (!hasStartedRef.current || scoredLockRef.current) return;

      const now = sample.time;
      const dt = lastFrameTimeRef.current !== null ? Math.min(80, now - lastFrameTimeRef.current) : 16;
      lastFrameTimeRef.current = now;

      if (sample.frequency === null) {
        holdAccumRef.current = Math.max(0, holdAccumRef.current - dt * 0.7);
        if (now - lastUiUpdate > 50) {
          lastUiUpdate = now;
          setHoldProgress(holdAccumRef.current / HOLD_TARGET_MS);
          setLiveCentsToTarget(null);
        }
        return;
      }

      const t = targetRef.current;
      const targetFreq = getSwaraFrequency(t.semitone, t.octave, saFreqRef.current, tuningRef.current);
      const cents = getCentsDifference(sample.frequency, targetFreq);
      const absCents = Math.abs(cents);

      if (absCents <= TOLERANCE_CENTS) {
        holdAccumRef.current = Math.min(HOLD_TARGET_MS, holdAccumRef.current + dt);
      } else {
        holdAccumRef.current = Math.max(0, holdAccumRef.current - dt * 0.55);
      }

      if (holdAccumRef.current >= HOLD_TARGET_MS && !scoredLockRef.current) {
        scoredLockRef.current = true;
        setHoldProgress(1);
        setJustScored(true);
        setStatusText('Spot on! Moving to next swara…');
        recordEarHit();
        void playSuccessChime().catch(() => undefined);

        if (nextRoundTimerRef.current !== null) {
          window.clearTimeout(nextRoundTimerRef.current);
        }
        nextRoundTimerRef.current = window.setTimeout(() => {
          nextRoundTimerRef.current = null;
          if (isMountedRef.current) {
            void startNextRound(false);
          }
        }, 1250);
        return;
      }

      if (now - lastUiUpdate > 50) {
        lastUiUpdate = now;
        setHoldProgress(holdAccumRef.current / HOLD_TARGET_MS);
        setLiveCentsToTarget(Math.round(cents));
      }
    });
  }, [subscribePitch, recordEarHit, playSuccessChime, startNextRound]);

  const targetSwaraDef = SWARAS[target.semitone];
  const targetFreq = getSwaraFrequency(
    target.semitone,
    target.octave,
    saFreq,
    settings.tuningSystem
  );
  const targetSemiPos = getSemitonesFromSa(targetFreq, saFreq);

  const ringRadius = 54;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - holdProgress);

  return (
    <div className="flex flex-col gap-3.5">
      {/* Top Stats Strip */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="studio-card flex items-center gap-2.5 rounded-2xl px-3.5 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Flame className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-slate-400">Streak</p>
            <p className="font-display text-lg font-bold leading-tight text-slate-100">
              {earStats.currentStreak}
            </p>
          </div>
        </div>

        <div className="studio-card flex items-center gap-2.5 rounded-2xl px-3.5 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <Trophy className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-slate-400">Best</p>
            <p className="font-display text-lg font-bold leading-tight text-slate-100">
              {earStats.bestStreak}
            </p>
          </div>
        </div>

        <div className="studio-card flex flex-col justify-center rounded-2xl px-3.5 py-2.5">
          <p className="text-[10px] uppercase tracking-wider text-slate-400">Scale</p>
          <p className="truncate font-mono text-sm font-semibold text-amber-300">
            {midiToNoteName(settings.rootSaMidi)} ·{' '}
            {settings.scaleMode === 'shuddha' ? '7' : '12'}
          </p>
        </div>
      </div>

      <MicStatusBanner compact />

      {/* Center Hold-Progress Ring Card */}
      <div className="studio-card flex flex-col items-center gap-4 rounded-2xl px-5 py-6 text-center">
        <div className="relative flex h-36 w-36 items-center justify-center">
          <svg className="h-full w-full -rotate-90" viewBox="0 0 128 128">
            <circle
              cx="64"
              cy="64"
              r={ringRadius}
              fill="none"
              stroke="rgba(148,163,184,0.16)"
              strokeWidth="8"
            />
            <circle
              cx="64"
              cy="64"
              r={ringRadius}
              fill="none"
              stroke={justScored ? '#10b981' : '#f59e0b'}
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringOffset}
              className="transition-[stroke-dashoffset] duration-75"
            />
          </svg>

          <div className="absolute inset-0 flex flex-col items-center justify-center">
            {justScored ? (
              <>
                <CheckCircle2 className="h-8 w-8 text-emerald-400" />
                <span className="mt-1 font-display text-sm font-bold text-emerald-300">
                  {targetSwaraDef.short}
                </span>
              </>
            ) : revealed && hasStarted ? (
              <>
                <SwaraGlyph
                  short={targetSwaraDef.short}
                  octave={target.octave}
                  className="font-display text-3xl font-bold text-amber-300"
                />
                <span className="mt-1 text-[10px] text-slate-400">{targetSwaraDef.name}</span>
              </>
            ) : (
              <>
                <span className="font-display text-3xl font-bold text-slate-300">?</span>
                <span className="mt-0.5 font-mono text-[10px] text-slate-500">
                  {hasStarted ? `${Math.round(holdProgress * 100)}%` : 'Ready'}
                </span>
              </>
            )}
          </div>
        </div>

        <div>
          <p className="text-sm font-medium text-slate-200">{statusText}</p>
          <p className="mt-1 text-xs text-slate-400">
            {hasStarted && liveCentsToTarget !== null && !justScored
              ? Math.abs(liveCentsToTarget) <= TOLERANCE_CENTS
                ? 'Holding inside ±20¢… keep it steady!'
                : liveCentsToTarget > 0
                ? 'Too sharp — sing slightly lower'
                : 'Too flat — sing slightly higher'
              : 'Hold within ±20¢ for 0.8 s to score a point'}
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          {!hasStarted ? (
            <button
              type="button"
              id="btn-ear-start"
              onClick={() => void startNextRound(false)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-6 text-sm font-semibold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:bg-amber-400 active:scale-[0.98]"
            >
              <Play className="h-4 w-4 fill-current" />
              Play First Note
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void playTarget(target)}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 active:scale-[0.98]"
              >
                <Volume2 className="h-4 w-4" />
                Replay Note
              </button>
              <button
                type="button"
                onClick={() => void startNextRound(true)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/[0.1] bg-slate-800 px-4 text-sm font-medium text-slate-200 transition hover:bg-slate-700 active:scale-[0.98]"
              >
                <SkipForward className="h-4 w-4" />
                Skip
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setRevealed((r) => !r)}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-slate-900 px-3.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-800"
          >
            {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {revealed ? 'Hide Hint' : 'Peek Note'}
          </button>

          <button
            type="button"
            id="btn-blind-mode-ear"
            onClick={() => setBlindMode((b) => !b)}
            className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition ${
              blindMode
                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                : 'border border-white/[0.08] bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {blindMode ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {blindMode ? 'Reveal Graph' : 'Hide Graph'}
          </button>

          <button
            type="button"
            onClick={() => void toggleTanpura()}
            className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition ${
              tanpuraPlaying
                ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35'
                : 'bg-slate-900 text-slate-400 ring-1 ring-white/[0.08] hover:text-slate-200'
            }`}
          >
            {tanpuraPlaying ? 'Tanpura On' : 'Tanpura Off'}
          </button>
        </div>
      </div>

      {/* Compact Live Pitch Graph for visual feedback */}
      <PitchGraph
        heightClassName="h-[220px] sm:h-[250px]"
        showZoomControls={false}
        blindMode={blindMode && !justScored}
        highlightTargetSemi={revealed && hasStarted ? targetSemiPos : null}
        highlightTargetLabel={revealed && hasStarted ? targetSwaraDef.name : null}
      />
    </div>
  );
};
