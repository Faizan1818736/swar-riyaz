import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Mic,
  MicOff,
  RotateCcw,
  Volume2,
  Award,
  Sparkles,
} from 'lucide-react';
import type { PitchSample } from '../types';
import { COURSE_CHAPTERS, type CourseLesson } from '../data/lessons';
import {
  getCentsDifference,
  getSwaraForMidi,
  getSwaraFrequency,
  loadNoteLabelMode,
  localizeClassicalText,
  midiToNoteName,
} from '../music/swaras';
import { harmoniumSynth } from '../services/harmoniumSynth';
import { useApp } from '../context/AppContext';
import { PitchGraph } from './PitchGraph';
import { MicStatusBanner } from './MicStatusBanner';
import { SwaraGlyph } from './SwaraGlyph';

interface LessonPlayerProps {
  lesson: CourseLesson;
  nextLesson: CourseLesson | null;
  isAlreadyCompleted: boolean;
  onComplete: (lessonId: string) => void;
  onSelectLesson: (lesson: CourseLesson) => void;
  onBack: () => void;
}

const REFERENCE_KEY_ID = 9999; // Dedicated harmonium voice ID for lesson cues
const REFERENCE_NOTE_MS = 1400; // ~1.4s gentle reference tone
const GRACE_PAUSE_MS = 240; // Brief grace pause so 1-frame glitches don't wipe hold progress
const ADVANCE_DELAY_MS = 380; // Crisp pause before advancing to next step

export const LessonPlayer: React.FC<LessonPlayerProps> = ({
  lesson,
  nextLesson,
  isAlreadyCompleted,
  onComplete,
  onSelectLesson,
  onBack,
}) => {
  const {
    settings,
    saFreq,
    micStatus,
    startMic,
    stopMic,
    tanpuraPlaying,
    toggleTanpura,
    playSuccessChime,
    subscribePitch,
    clearPitchHistory,
  } = useApp();
  const classical = settings.showClassicalTerms;

  const labelMode = useMemo(() => loadNoteLabelMode(), []);
  const chapterMeta = useMemo(
    () => COURSE_CHAPTERS.find((c) => c.id === lesson.chapter) ?? COURSE_CHAPTERS[0],
    [lesson.chapter]
  );

  const [stepIdx, setStepIdx] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(() => new Set());
  const [holdProgress, setHoldProgress] = useState(0); // 0..1
  const [holdElapsedSec, setHoldElapsedSec] = useState(0);
  const [liveCents, setLiveCents] = useState<number | null>(null);
  const [isLockedIn, setIsLockedIn] = useState(false);
  const [lessonFinished, setLessonFinished] = useState(false);

  const pillContainerRef = useRef<HTMLDivElement | null>(null);
  const activePillRef = useRef<HTMLButtonElement | null>(null);

  const holdAccumMsRef = useRef(0);
  const graceAccumMsRef = useRef(0);
  const lastFrameMsRef = useRef<number | null>(null);
  const stepDoneLockRef = useRef(false);
  const refNoteTimerRef = useRef<number | null>(null);
  const advanceTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  const stepIdxRef = useRef(stepIdx);
  stepIdxRef.current = stepIdx;
  const lessonRef = useRef(lesson);
  lessonRef.current = lesson;
  const saFreqRef = useRef(saFreq);
  saFreqRef.current = saFreq;
  const tuningRef = useRef(settings.tuningSystem);
  tuningRef.current = settings.tuningSystem;
  const finishedRef = useRef(lessonFinished);
  finishedRef.current = lessonFinished;

  // Keep harmonium volume gently balanced with the app reference volume slider
  useEffect(() => {
    harmoniumSynth.setVolume(Math.max(0.25, settings.referenceVolume));
  }, [settings.referenceVolume]);

  const stopRefNote = useCallback(() => {
    if (refNoteTimerRef.current !== null) {
      window.clearTimeout(refNoteTimerRef.current);
      refNoteTimerRef.current = null;
    }
    harmoniumSynth.noteOff(REFERENCE_KEY_ID, 0.14);
  }, []);

  const clearTimersAndAudio = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    stopRefNote();
  }, [stopRefNote]);

  const getStepFrequency = useCallback((semitoneOffset: number) => {
    const semitone = ((semitoneOffset % 12) + 12) % 12;
    const octave = Math.floor(semitoneOffset / 12);
    return getSwaraFrequency(semitone, octave, saFreqRef.current, tuningRef.current);
  }, []);

  const playHearNote = useCallback(
    async (semitoneOffset: number, durationMs = REFERENCE_NOTE_MS) => {
      stopRefNote();
      const freq = getStepFrequency(semitoneOffset);
      try {
        await harmoniumSynth.noteOn(REFERENCE_KEY_ID, freq);
      } catch {
        return;
      }
      refNoteTimerRef.current = window.setTimeout(() => {
        refNoteTimerRef.current = null;
        harmoniumSynth.noteOff(REFERENCE_KEY_ID, 0.24);
      }, durationMs);
    },
    [getStepFrequency, stopRefNote]
  );

  // Reset cleanly whenever lesson changes
  useEffect(() => {
    clearTimersAndAudio();
    clearPitchHistory();
    setStepIdx(0);
    setCompletedSteps(new Set());
    setHoldProgress(0);
    setHoldElapsedSec(0);
    setLiveCents(null);
    setIsLockedIn(false);
    setLessonFinished(false);
    holdAccumMsRef.current = 0;
    graceAccumMsRef.current = 0;
    lastFrameMsRef.current = null;
    stepDoneLockRef.current = false;
  }, [lesson.id, clearTimersAndAudio, clearPitchHistory]);

  // Clean up audio, timers, and mic stream on unmount or backgrounding
  useEffect(() => {
    isMountedRef.current = true;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        clearTimersAndAudio();
        stopMic();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      isMountedRef.current = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      clearTimersAndAudio();
      harmoniumSynth.stopAll();
      stopMic();
    };
  }, [clearTimersAndAudio, stopMic]);

  // Smoothly auto-scroll the active note pill into view
  useEffect(() => {
    const container = pillContainerRef.current;
    const pill = activePillRef.current;
    if (!container || !pill) return;
    const targetLeft = pill.offsetLeft - container.clientWidth / 2 + pill.offsetWidth / 2;
    container.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: 'smooth',
    });
  }, [stepIdx, lesson.id]);

  const jumpToStep = useCallback(
    (idx: number) => {
      if (advanceTimerRef.current !== null) {
        window.clearTimeout(advanceTimerRef.current);
        advanceTimerRef.current = null;
      }
      const clamped = Math.max(0, Math.min(lesson.steps.length - 1, idx));
      setStepIdx(clamped);
      setLessonFinished(false);
      setHoldProgress(0);
      setHoldElapsedSec(0);
      setLiveCents(null);
      setIsLockedIn(false);
      holdAccumMsRef.current = 0;
      graceAccumMsRef.current = 0;
      lastFrameMsRef.current = null;
      stepDoneLockRef.current = false;
    },
    [lesson.steps.length]
  );

  const handleRestart = useCallback(() => {
    clearTimersAndAudio();
    clearPitchHistory();
    setCompletedSteps(new Set());
    jumpToStep(0);
  }, [clearTimersAndAudio, clearPitchHistory, jumpToStep]);

  const handleStepComplete = useCallback(
    (finishedIdx: number) => {
      setCompletedSteps((prev) => {
        const next = new Set(prev);
        next.add(finishedIdx);
        return next;
      });
      setHoldProgress(1);
      setIsLockedIn(true);

      const currentLesson = lessonRef.current;
      const isLast = finishedIdx >= currentLesson.steps.length - 1;

      if (isLast) {
        setLessonFinished(true);
        stopRefNote();
        onComplete(currentLesson.id);
        void playSuccessChime().catch(() => undefined);
        return;
      }

      void playSuccessChime().catch(() => undefined);
      if (advanceTimerRef.current !== null) {
        window.clearTimeout(advanceTimerRef.current);
      }
      advanceTimerRef.current = window.setTimeout(() => {
        advanceTimerRef.current = null;
        if (!isMountedRef.current) return;
        const nextIdx = finishedIdx + 1;
        setStepIdx(nextIdx);
        setHoldProgress(0);
        setHoldElapsedSec(0);
        setLiveCents(null);
        setIsLockedIn(false);
        holdAccumMsRef.current = 0;
        graceAccumMsRef.current = 0;
        lastFrameMsRef.current = null;
        stepDoneLockRef.current = false;
        // Gently cue the next target note for 1.1s
        const nextStep = lessonRef.current.steps[nextIdx];
        if (nextStep) {
          void playHearNote(nextStep.semitoneOffset, 1100);
        }
      }, ADVANCE_DELAY_MS);
    },
    [onComplete, playSuccessChime, playHearNote, stopRefNote]
  );

  // Live pitch tracking loop with grace pause so 1-frame glitches don't wipe hold progress
  useEffect(() => {
    let lastUiUpdate = 0;

    return subscribePitch((sample: PitchSample) => {
      if (finishedRef.current || stepDoneLockRef.current) return;

      const currentStep = lessonRef.current.steps[stepIdxRef.current];
      if (!currentStep) return;

      const now = sample.time;
      const dt =
        lastFrameMsRef.current !== null ? Math.min(80, Math.max(0, now - lastFrameMsRef.current)) : 16;
      lastFrameMsRef.current = now;

      const targetMs = currentStep.holdSec * 1000;
      const tolerance = lessonRef.current.toleranceCents;

      if (sample.frequency === null) {
        graceAccumMsRef.current += dt;
        if (graceAccumMsRef.current > GRACE_PAUSE_MS) {
          // Gentle decay after grace period instead of instant wipe
          holdAccumMsRef.current = Math.max(0, holdAccumMsRef.current - dt * 0.6);
        }
        if (now - lastUiUpdate > 50) {
          lastUiUpdate = now;
          setHoldProgress(Math.min(1, holdAccumMsRef.current / targetMs));
          setHoldElapsedSec(holdAccumMsRef.current / 1000);
          setLiveCents(null);
          setIsLockedIn(false);
        }
        return;
      }

      const targetFreq = getStepFrequency(currentStep.semitoneOffset);
      const cents = getCentsDifference(sample.frequency, targetFreq);
      const inTune = Math.abs(cents) <= tolerance;

      if (inTune) {
        graceAccumMsRef.current = 0;
        holdAccumMsRef.current = Math.min(targetMs, holdAccumMsRef.current + dt);
      } else {
        graceAccumMsRef.current += dt;
        if (graceAccumMsRef.current > GRACE_PAUSE_MS) {
          holdAccumMsRef.current = Math.max(0, holdAccumMsRef.current - dt * 0.5);
        }
      }

      if (holdAccumMsRef.current >= targetMs && !stepDoneLockRef.current) {
        stepDoneLockRef.current = true;
        handleStepComplete(stepIdxRef.current);
        return;
      }

      if (now - lastUiUpdate > 50) {
        lastUiUpdate = now;
        setHoldProgress(Math.min(1, holdAccumMsRef.current / targetMs));
        setHoldElapsedSec(holdAccumMsRef.current / 1000);
        setLiveCents(Math.round(cents));
        setIsLockedIn(inTune);
      }
    });
  }, [subscribePitch, getStepFrequency, handleStepComplete]);

  const currentStep = lesson.steps[stepIdx] ?? lesson.steps[0];
  const currentMidi = settings.rootSaMidi + currentStep.semitoneOffset;
  const currentSwaraInfo = getSwaraForMidi(currentMidi, settings.rootSaMidi);
  const currentTargetFreq = getStepFrequency(currentStep.semitoneOffset);

  const ringRadius = 46;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - holdProgress);

  const formatTargetTitle = () => {
    const localizedName = localizeClassicalText(currentSwaraInfo.name, classical);
    if (labelMode === 'abc') return currentSwaraInfo.westernNote;
    if (labelMode === 'swara') return localizedName;
    return `${localizedName} · ${currentSwaraInfo.westernNote}`;
  };

  const centsGuidance = (() => {
    if (lessonFinished) return 'Lesson complete — great pitch control!';
    if (micStatus !== 'active') return 'Tap Start Mic, then sing and hold the note steady';
    if (liveCents === null) return `Hold within ±${lesson.toleranceCents}¢ for ${currentStep.holdSec.toFixed(1)}s`;
    if (isLockedIn) return 'On pitch! Keep your breath steady…';
    return liveCents > 0 ? 'Slightly sharp — ease lower ↓' : 'Slightly flat — lift higher ↑';
  })();

  const handleToggleMic = async () => {
    if (micStatus === 'active') {
      stopMic();
    } else {
      await startMic();
    }
  };

  const highlightLabel =
    labelMode === 'abc'
      ? currentSwaraInfo.westernNote
      : labelMode === 'swara'
      ? currentStep.swara
      : `${currentStep.swara} · ${currentSwaraInfo.westernNote}`;

  return (
    <div className="flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              clearTimersAndAudio();
              stopMic();
              onBack();
            }}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#1C2B45] bg-[#0D1524] text-slate-300 transition hover:border-[#38BDF8]/50 hover:text-white"
            aria-label="Back to chapters"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7DD3FC]">
                Ch {chapterMeta.id} · Lesson {lesson.number}
              </span>
              {(isAlreadyCompleted || lessonFinished) && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#34D399]/15 px-2 py-0.5 text-[10px] font-semibold text-[#34D399] ring-1 ring-[#34D399]/35">
                  <CheckCircle2 className="h-2.5 w-2.5" />
                  Done
                </span>
              )}
            </div>
            <h1 className="truncate font-display text-lg font-bold leading-tight text-slate-100">
              {localizeClassicalText(lesson.title, classical)}
            </h1>
            <p className="truncate text-[11px] text-slate-400">
              {classical ? 'Sa' : 'Key'} = {midiToNoteName(settings.rootSaMidi)} · Tolerance ±
              {lesson.toleranceCents}¢
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void toggleTanpura()}
          className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition ${
            tanpuraPlaying
              ? 'bg-[#38BDF8]/20 text-[#7DD3FC] ring-1 ring-[#38BDF8]/50'
              : 'bg-[#0D1524] text-slate-300 ring-1 ring-[#1C2B45] hover:border-[#38BDF8]/40'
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

      <MicStatusBanner compact />

      {/* Horizontal Scrollable Note Pills */}
      <div
        ref={pillContainerRef}
        className="flex items-center gap-1.5 overflow-x-auto pb-1.5 touch-pan-x"
      >
        {lesson.steps.map((s, idx) => {
          const midi = settings.rootSaMidi + s.semitoneOffset;
          const info = getSwaraForMidi(midi, settings.rootSaMidi);
          const isCurrent = idx === stepIdx && !lessonFinished;
          const isDone = completedSteps.has(idx);

          return (
            <React.Fragment key={`${lesson.id}-step-${idx}`}>
              <button
                ref={isCurrent ? activePillRef : undefined}
                type="button"
                onClick={() => jumpToStep(idx)}
                className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition ${
                  isCurrent
                    ? 'border-[#38BDF8] bg-[#38BDF8] text-[#05080F] shadow-md shadow-[#38BDF8]/25'
                    : isDone
                    ? 'border-[#34D399]/40 bg-[#34D399]/15 text-[#34D399]'
                    : 'border-[#1C2B45] bg-[#0D1524] text-slate-300 hover:border-[#38BDF8]/40'
                }`}
              >
                {labelMode !== 'abc' && (
                  <SwaraGlyph short={info.short} octave={info.octave} className="font-display" />
                )}
                {labelMode === 'both' && (
                  <span className={isCurrent ? 'text-[#05080F]/60' : 'text-slate-500'}>·</span>
                )}
                {labelMode !== 'swara' && (
                  <span className="font-mono text-[11px] opacity-90">{info.westernNote}</span>
                )}
                {isDone && <CheckCircle2 className="h-3.5 w-3.5 text-[#34D399]" />}
              </button>
              {idx < lesson.steps.length - 1 && (
                <span className="shrink-0 text-[10px] text-slate-600">→</span>
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Completed Banner */}
      {lessonFinished && (
        <div className="studio-card flex flex-col gap-3 rounded-2xl border-[#34D399]/35 bg-gradient-to-r from-[#34D399]/15 via-[#34D399]/8 to-transparent p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#34D399]/20 text-[#34D399] ring-1 ring-[#34D399]/40">
              <Award className="h-5.5 w-5.5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-emerald-200">
                Lesson Completed!
              </h2>
              <p className="text-xs text-emerald-100/80">
                Progress saved. Ready for the next step?
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRestart}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#1C2B45] bg-[#05080F] px-3.5 text-xs font-semibold text-slate-200 transition hover:border-[#38BDF8]/40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Replay
            </button>
            {nextLesson ? (
              <button
                type="button"
                id="btn-next-lesson"
                onClick={() => onSelectLesson(nextLesson)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#34D399] px-4 text-xs font-semibold text-[#05080F] shadow-lg shadow-[#34D399]/20 transition hover:bg-emerald-300"
              >
                Next Lesson
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  clearTimersAndAudio();
                  stopMic();
                  onBack();
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#38BDF8] px-4 text-xs font-semibold text-[#05080F] transition hover:bg-[#7DD3FC]"
              >
                All Chapters
              </button>
            )}
          </div>
        </div>
      )}

      {/* Big Active Target Card with Circular + Horizontal Hold Progress */}
      <div className="studio-card rounded-2xl p-4 sm:p-5">
        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            {/* Circular SVG Hold Ring */}
            <div className="relative flex h-28 w-28 shrink-0 items-center justify-center">
              <svg className="h-full w-full -rotate-90" viewBox="0 0 112 112">
                <circle
                  cx="56"
                  cy="56"
                  r={ringRadius}
                  fill="none"
                  stroke="rgba(125,211,252,0.12)"
                  strokeWidth="7"
                />
                <circle
                  cx="56"
                  cy="56"
                  r={ringRadius}
                  fill="none"
                  stroke={isLockedIn || lessonFinished ? '#34D399' : '#38BDF8'}
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  className="transition-[stroke-dashoffset] duration-75"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                {labelMode === 'abc' ? (
                  <span
                    className={`font-mono text-2xl font-bold ${
                      isLockedIn || lessonFinished ? 'text-[#34D399]' : 'text-[#7DD3FC]'
                    }`}
                  >
                    {currentSwaraInfo.westernNote}
                  </span>
                ) : (
                  <SwaraGlyph
                    short={currentSwaraInfo.short}
                    octave={currentSwaraInfo.octave}
                    className={`font-display text-4xl font-bold ${
                      isLockedIn || lessonFinished ? 'text-[#34D399]' : 'text-[#7DD3FC]'
                    }`}
                  />
                )}
                <span className="mt-1 font-mono text-[10px] text-slate-400">
                  {Math.round(holdProgress * 100)}%
                </span>
              </div>
            </div>

            <div className="min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Step {Math.min(stepIdx + 1, lesson.steps.length)} of {lesson.steps.length}
              </p>
              <h2 className="mt-0.5 font-display text-xl font-bold text-slate-100 sm:text-2xl">
                {formatTargetTitle()}
              </h2>
              <p className="mt-0.5 font-mono text-xs text-slate-400">
                {currentTargetFreq.toFixed(1)} Hz · Hold {currentStep.holdSec.toFixed(1)}s
              </p>
              {(currentStep.hint || chapterMeta.note) && (
                <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-[#BAE6FD]">
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7DD3FC]" />
                  <span>
                    {localizeClassicalText(currentStep.hint ?? chapterMeta.note ?? '', classical)}
                  </span>
                </p>
              )}
            </div>
          </div>

          <div className="flex w-full flex-col gap-1.5 sm:w-44 sm:text-right">
            <span
              className={`text-xs font-semibold ${
                isLockedIn || lessonFinished
                  ? 'text-[#34D399]'
                  : liveCents !== null
                  ? 'text-[#FBBF24]'
                  : 'text-slate-400'
              }`}
            >
              {centsGuidance}
            </span>
            {liveCents !== null && !lessonFinished && (
              <span className="font-mono text-xs text-slate-400">
                {liveCents >= 0 ? '+' : ''}
                {liveCents}¢ from target
              </span>
            )}
          </div>
        </div>

        {/* Horizontal Hold Progress Bar */}
        <div className="mt-4">
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#05080F] ring-1 ring-[#1C2B45]">
            <div
              className={`h-full rounded-full transition-[width] duration-75 ${
                isLockedIn || lessonFinished
                  ? 'bg-[#34D399] shadow-[0_0_12px_rgba(52,211,153,0.6)]'
                  : 'bg-gradient-to-r from-[#38BDF8] to-[#34D399]'
              }`}
              style={{ width: `${Math.round(holdProgress * 100)}%` }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-500">
            <span>{holdElapsedSec.toFixed(1)}s held</span>
            <span>{currentStep.holdSec.toFixed(1)}s goal</span>
          </div>
        </div>

        {/* Controls Row */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#1C2B45] pt-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              id="btn-lesson-mic"
              onClick={() => void handleToggleMic()}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-sm font-semibold transition active:scale-[0.98] ${
                micStatus === 'active'
                  ? 'bg-[#34D399]/15 text-[#34D399] ring-1 ring-[#34D399]/45 hover:bg-[#34D399]/20'
                  : 'bg-[#38BDF8] text-[#05080F] shadow-lg shadow-[#38BDF8]/25 hover:bg-[#7DD3FC]'
              }`}
            >
              {micStatus === 'active' ? (
                <>
                  <MicOff className="h-4 w-4" />
                  Stop Mic
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" />
                  Start Mic
                </>
              )}
            </button>

            <button
              type="button"
              id="btn-lesson-hear-note"
              onClick={() => void playHearNote(currentStep.semitoneOffset)}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/12 px-3.5 text-xs font-semibold text-[#7DD3FC] transition hover:bg-[#38BDF8]/20 active:scale-[0.98]"
            >
              <Volume2 className="h-4 w-4" />
              Hear Note
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={stepIdx === 0}
              onClick={() => jumpToStep(stepIdx - 1)}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#1C2B45] bg-[#05080F] px-3 text-xs font-semibold text-slate-200 transition hover:border-[#38BDF8]/40 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
              Prev
            </button>
            <button
              type="button"
              disabled={stepIdx >= lesson.steps.length - 1}
              onClick={() => jumpToStep(stepIdx + 1)}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#1C2B45] bg-[#05080F] px-3 text-xs font-semibold text-slate-200 transition hover:border-[#38BDF8]/40 disabled:opacity-40"
            >
              Skip
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleRestart}
              title="Restart Lesson"
              aria-label="Restart Lesson"
              className="inline-flex h-[40px] w-[40px] items-center justify-center rounded-xl border border-[#1C2B45] bg-[#05080F] text-slate-400 transition hover:border-[#38BDF8]/40 hover:text-[#7DD3FC]"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Live PitchGraph with Target Note Guide Line */}
      <PitchGraph
        scaleModeOverride={lesson.scaleMode}
        highlightTargetSemi={lessonFinished ? null : currentStep.semitoneOffset}
        highlightTargetLabel={lessonFinished ? null : highlightLabel}
        heightClassName="h-[250px] sm:h-[300px]"
      />
    </div>
  );
};
