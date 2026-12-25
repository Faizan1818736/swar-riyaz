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
  Square,
} from 'lucide-react';
import type { OctaveIndex, PitchSample } from '../types';
import {
  SWARAS,
  getCentsDifference,
  getSemitonesFromSa,
  getSwaraFrequency,
  midiToNoteName,
} from '../music/swaras';
import { audioEngine } from '../audio/audioEngine';
import { useApp } from '../context/AppContext';
import { PitchGraph } from './PitchGraph';
import { MicStatusBanner } from './MicStatusBanner';
import { SwaraGlyph } from './SwaraGlyph';

interface TargetNote {
  semitone: number;
  octave: OctaveIndex;
}

interface ActiveVoice {
  ctx: AudioContext;
  oscillators: OscillatorNode[];
  gain: GainNode;
  cleanupNodes: AudioNode[];
  stopTimer: number;
}

const HOLD_TARGET_MS = 800; // 0.8 seconds
const TOLERANCE_CENTS = 20; // ±20 cents
const NOTE_DURATION_SEC = 1.5; // Fixed 1.5s playback with smooth fade-out

export const EarTrainer: React.FC = () => {
  const {
    settings,
    saFreq,
    micStatus,
    startMic,
    tanpuraPlaying,
    toggleTanpura,
    startTanpura,
    stopTanpura,
    playSuccessChime,
    earStats,
    recordEarHit,
    resetEarStreak,
    subscribePitch,
  } = useApp();

  const [target, setTarget] = useState<TargetNote>({ semitone: 0, octave: 0 });
  const [holdProgress, setHoldProgress] = useState(0); // 0..1
  const [statusText, setStatusText] = useState('Tap "Play First Note" to start your ear drill');
  const [revealed, setRevealed] = useState(false);
  const [blindMode, setBlindMode] = useState(false);
  const [justScored, setJustScored] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [liveCentsToTarget, setLiveCentsToTarget] = useState<number | null>(null);

  const holdAccumRef = useRef(0);
  const lastFrameTimeRef = useRef<number | null>(null);
  const scoredLockRef = useRef(false);
  const nextRoundTimerRef = useRef<number | null>(null);
  const activeVoiceRef = useRef<ActiveVoice | null>(null);
  const isMountedRef = useRef(true);
  const targetRef = useRef(target);
  targetRef.current = target;
  const saFreqRef = useRef(saFreq);
  saFreqRef.current = saFreq;
  const tuningRef = useRef(settings.tuningSystem);
  tuningRef.current = settings.tuningSystem;
  const hasStartedRef = useRef(hasStarted);
  hasStartedRef.current = hasStarted;
  const refVolumeRef = useRef(settings.referenceVolume);
  refVolumeRef.current = settings.referenceVolume;

  const stopActiveNote = useCallback(() => {
    const voice = activeVoiceRef.current;
    if (!voice) return;
    activeVoiceRef.current = null;

    window.clearTimeout(voice.stopTimer);
    try {
      const now = voice.ctx.currentTime;
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
      voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
      const stopAt = now + 0.05;
      voice.oscillators.forEach((osc) => {
        try {
          osc.stop(stopAt);
        } catch {
          // Already stopped
        }
      });
      window.setTimeout(() => {
        voice.cleanupNodes.forEach((n) => {
          try {
            n.disconnect();
          } catch {
            // Already disconnected
          }
        });
      }, 80);
    } catch {
      // Ignore closed/suspended AudioContext
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopActiveNote();
      if (nextRoundTimerRef.current !== null) {
        window.clearTimeout(nextRoundTimerRef.current);
        nextRoundTimerRef.current = null;
      }
    };
  }, [stopActiveNote]);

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
      // Always cancel any currently playing note before starting a new one
      stopActiveNote();

      try {
        const ctx = await audioEngine.ensureContext();
        if (!isMountedRef.current) return;

        const freq = getSwaraFrequency(
          note.semitone,
          note.octave,
          saFreqRef.current,
          tuningRef.current
        );

        const now = ctx.currentTime + 0.01;
        const attack = 0.045;
        const release = 0.24;
        const sustainEnd = now + NOTE_DURATION_SEC - release;
        const peakGain = Math.max(0.28, refVolumeRef.current * 0.42);

        const reedA = ctx.createOscillator();
        reedA.type = 'sawtooth';
        reedA.frequency.setValueAtTime(freq, now);
        reedA.detune.setValueAtTime(-3.5, now);

        const reedB = ctx.createOscillator();
        reedB.type = 'sawtooth';
        reedB.frequency.setValueAtTime(freq, now);
        reedB.detune.setValueAtTime(3.5, now);

        const body = ctx.createOscillator();
        body.type = 'triangle';
        body.frequency.setValueAtTime(freq, now);

        const gA = ctx.createGain();
        gA.gain.value = 0.2;
        const gB = ctx.createGain();
        gB.gain.value = 0.2;
        const gBody = ctx.createGain();
        gBody.gain.value = 0.55;

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        const cutoff = Math.min(2600, Math.max(900, freq * 4.2));
        filter.frequency.setValueAtTime(cutoff * 0.9, now);
        filter.frequency.linearRampToValueAtTime(cutoff * 1.12, now + attack + 0.06);
        filter.frequency.linearRampToValueAtTime(cutoff * 0.82, now + NOTE_DURATION_SEC);
        filter.Q.value = 0.9;

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(peakGain, now + attack);
        env.gain.setValueAtTime(peakGain * 0.9, sustainEnd);
        env.gain.exponentialRampToValueAtTime(0.0001, now + NOTE_DURATION_SEC);

        reedA.connect(gA);
        reedB.connect(gB);
        body.connect(gBody);
        gA.connect(filter);
        gB.connect(filter);
        gBody.connect(filter);
        filter.connect(env);
        env.connect(ctx.destination);

        const stopAt = now + NOTE_DURATION_SEC + 0.04;
        reedA.start(now);
        reedB.start(now);
        body.start(now);
        reedA.stop(stopAt);
        reedB.stop(stopAt);
        body.stop(stopAt);

        const cleanupNodes: AudioNode[] = [reedA, reedB, body, gA, gB, gBody, filter, env];
        const stopTimer = window.setTimeout(() => {
          if (activeVoiceRef.current?.stopTimer === stopTimer) {
            activeVoiceRef.current = null;
          }
          cleanupNodes.forEach((n) => {
            try {
              n.disconnect();
            } catch {
              // Already disconnected
            }
          });
        }, Math.ceil((NOTE_DURATION_SEC + 0.12) * 1000));

        activeVoiceRef.current = {
          ctx,
          oscillators: [reedA, reedB, body],
          gain: env,
          cleanupNodes,
          stopTimer,
        };
      } catch {
        // Ignore blocked audio context errors
      }
    },
    [stopActiveNote]
  );

  const stopSession = useCallback(() => {
    stopActiveNote();
    if (nextRoundTimerRef.current !== null) {
      window.clearTimeout(nextRoundTimerRef.current);
      nextRoundTimerRef.current = null;
    }
    if (tanpuraPlaying) {
      stopTanpura();
    }
    holdAccumRef.current = 0;
    lastFrameTimeRef.current = null;
    scoredLockRef.current = false;
    setHasStarted(false);
    setJustScored(false);
    setHoldProgress(0);
    setLiveCentsToTarget(null);
    setStatusText('Session stopped. Tap "Play First Note" to begin again.');
  }, [stopActiveNote, tanpuraPlaying, stopTanpura]);

  const startNextRound = useCallback(
    async (countAsSkip = false) => {
      stopActiveNote();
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
    [stopActiveNote, pickRandomNote, playTarget, resetEarStreak, tanpuraPlaying, startTanpura, micStatus, startMic]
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

  const classical = settings.showClassicalTerms;
  const targetSwaraDef = SWARAS[target.semitone];
  const targetFreq = getSwaraFrequency(
    target.semitone,
    target.octave,
    saFreq,
    settings.tuningSystem
  );
  const targetSemiPos = getSemitonesFromSa(targetFreq, saFreq);
  const targetWestern = midiToNoteName(settings.rootSaMidi + target.octave * 12 + target.semitone);

  const ringRadius = 54;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - holdProgress);

  return (
    <div className="flex flex-col gap-3.5">
      {/* Top Stats Strip */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="glass-card flex items-center gap-2.5 rounded-2xl px-3.5 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]">
            <Flame className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
              Streak
            </p>
            <p className="tabular-nums font-display text-lg font-bold leading-tight text-[var(--text-primary)]">
              {earStats.currentStreak}
            </p>
          </div>
        </div>

        <div className="glass-card flex items-center gap-2.5 rounded-2xl px-3.5 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--brick-hit-soft)] text-[var(--brick-hit)]">
            <Trophy className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
              Best
            </p>
            <p className="tabular-nums font-display text-lg font-bold leading-tight text-[var(--text-primary)]">
              {earStats.bestStreak}
            </p>
          </div>
        </div>

        <div className="glass-card flex flex-col justify-center rounded-2xl px-3.5 py-2.5">
          <p className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">Key</p>
          <p className="tabular-nums truncate font-mono text-sm font-semibold text-[var(--accent-secondary)]">
            {midiToNoteName(settings.rootSaMidi)} ·{' '}
            {settings.scaleMode === 'shuddha' ? '7' : '12'}
          </p>
        </div>
      </div>

      <MicStatusBanner compact />

      {/* Center Hold-Progress Ring Card */}
      <div className="glass-card flex flex-col items-center gap-4 rounded-2xl px-5 py-6 text-center">
        <div className="relative flex h-36 w-36 items-center justify-center">
          <svg className="h-full w-full -rotate-90" viewBox="0 0 128 128">
            <circle
              cx="64"
              cy="64"
              r={ringRadius}
              fill="none"
              stroke="rgba(255,255,255,0.1)"
              strokeWidth="8"
            />
            <circle
              cx="64"
              cy="64"
              r={ringRadius}
              fill="none"
              stroke={justScored ? 'var(--brick-hit)' : 'var(--accent-primary)'}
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
                <CheckCircle2 className="h-8 w-8 text-[var(--brick-hit)]" />
                <span className="mt-1 font-mono text-sm font-bold text-[var(--brick-hit)]">
                  {classical ? targetSwaraDef.short : targetWestern}
                </span>
              </>
            ) : revealed && hasStarted ? (
              classical ? (
                <>
                  <SwaraGlyph
                    short={targetSwaraDef.short}
                    octave={target.octave}
                    className="font-display text-3xl font-bold text-[var(--accent-secondary)]"
                  />
                  <span className="mt-1 text-[10px] text-[var(--text-secondary)]">
                    {targetSwaraDef.name}
                  </span>
                </>
              ) : (
                <>
                  <span className="font-mono text-2xl font-bold text-[var(--accent-secondary)]">
                    {targetWestern}
                  </span>
                  <span className="mt-1 text-[10px] text-[var(--text-muted)]">
                    {targetSwaraDef.short}
                  </span>
                </>
              )
            ) : (
              <>
                <span className="font-display text-3xl font-bold text-[var(--text-primary)]">
                  ?
                </span>
                <span className="tabular-nums mt-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                  {hasStarted ? `${Math.round(holdProgress * 100)}%` : 'Ready'}
                </span>
              </>
            )}
          </div>
        </div>

        <div>
          <p className="text-sm font-medium text-[var(--text-primary)]">{statusText}</p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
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
              className="btn-studio-primary inline-flex min-h-[44px] items-center gap-2 rounded-xl px-6 text-sm font-semibold"
            >
              <Play className="h-4 w-4 fill-current" />
              Play First Note
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void playTarget(target)}
                className="btn-studio-primary inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-sm font-semibold"
              >
                <Volume2 className="h-4 w-4" />
                Replay Note
              </button>
              <button
                type="button"
                onClick={() => void startNextRound(true)}
                className="btn-studio-secondary inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-4 text-sm font-medium"
              >
                <SkipForward className="h-4 w-4" />
                Skip
              </button>
              <button
                type="button"
                id="btn-ear-stop"
                onClick={stopSession}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--brick-miss)]/40 bg-[var(--brick-miss-soft)] px-4 text-sm font-semibold text-[var(--brick-miss)] transition hover:opacity-90 active:scale-[0.98]"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setRevealed((r) => !r)}
            className="glass-pill inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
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
                ? 'btn-studio-primary'
                : 'glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-secondary)] ring-1 ring-[var(--accent-primary)]/50'
                : 'glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {classical
              ? tanpuraPlaying
                ? 'Tanpura On'
                : 'Tanpura Off'
              : tanpuraPlaying
              ? 'Drone On'
              : 'Drone Off'}
          </button>
        </div>
      </div>

      {/* Compact Live Pitch Graph for visual feedback */}
      <PitchGraph
        heightClassName="h-[220px] sm:h-[250px]"
        showZoomControls={false}
        blindMode={blindMode && !justScored}
        highlightTargetSemi={revealed && hasStarted ? targetSemiPos : null}
        highlightTargetLabel={
          revealed && hasStarted ? (classical ? targetSwaraDef.name : targetWestern) : null
        }
      />
    </div>
  );
};
