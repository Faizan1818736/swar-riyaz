import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  Volume2,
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
import {
  BRICK_TOLERANCE_CENTS,
  BrickAccuracyBuffer,
  VocalTakeAccumulator,
  type TargetBrick,
  type VocalTakeScore,
  type WeakNoteEntry,
} from '../services/vocalScoring';
import { harmoniumSynth } from '../services/harmoniumSynth';
import { useApp } from '../context/AppContext';
import { PitchGraph } from './PitchGraph';
import { MelodyMinimap } from './MelodyMinimap';
import { CinemaFullscreen } from './CinemaFullscreen';
import { Scorecard } from './Scorecard';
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

type LessonMode = 'runway' | 'hold';

const REFERENCE_KEY_ID = 9999;
const REFERENCE_NOTE_MS = 1200;
const MIC_GATE_AFTER_AUDIO_MS = 180; // 180ms post-audio mic gate to prevent speaker feedback hits
const GRACE_PAUSE_MS = 200; // 200ms hold-decay grace pause
const ADVANCE_DELAY_MS = 320;
const LEAD_IN_MS = 1200;
const GAP_BETWEEN_BRICKS_MS = 220;
const SPEED_OPTIONS = [0.7, 1.0, 1.25] as const;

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

  // Drill mode: Brick Runway (default) vs Hold & Wait step runner
  const [mode, setMode] = useState<LessonMode>('runway');
  const [speed, setSpeed] = useState<number>(1.0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [liveOnPitchPct, setLiveOnPitchPct] = useState<number | null>(null);
  const [scorecard, setScorecard] = useState<VocalTakeScore | null>(null);
  const [weakDrillNote, setWeakDrillNote] = useState<WeakNoteEntry | null>(null);

  // Hold & Wait mode state
  const [stepIdx, setStepIdx] = useState(0);
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(() => new Set());
  const [holdProgress, setHoldProgress] = useState(0);
  const [holdElapsedSec, setHoldElapsedSec] = useState(0);
  const [liveCents, setLiveCents] = useState<number | null>(null);
  const [isLockedIn, setIsLockedIn] = useState(false);

  // Cue state updated gently (~10 Hz) when active brick changes
  const [cueState, setCueState] = useState<{ primary: string; secondary: string | null }>({
    primary: '',
    secondary: null,
  });

  // Build flat rectangular TargetBricks from the lesson (or a focused weak-note drill)
  const { bricks, totalDurationMs } = useMemo(() => {
    const stepsToUse = weakDrillNote
      ? [
          {
            semitoneOffset: weakDrillNote.semitoneOffset,
            holdSec: 3.5,
            swara: weakDrillNote.swaraShort,
            hint: `Focus drill: lock ${weakDrillNote.westernNote} steady within ±28¢`,
          },
          {
            semitoneOffset: weakDrillNote.semitoneOffset,
            holdSec: 3.5,
            swara: weakDrillNote.swaraShort,
            hint: 'Repeat once more with relaxed breath.',
          },
        ]
      : lesson.steps;

    const list: TargetBrick[] = [];
    let cursorMs = LEAD_IN_MS;

    stepsToUse.forEach((st, idx) => {
      const midi = Math.max(36, Math.min(84, settings.rootSaMidi + st.semitoneOffset));
      const sw = getSwaraForMidi(midi, settings.rootSaMidi);
      const durMs = Math.max(700, Math.round(st.holdSec * 1000));
      list.push({
        id: `${lesson.id}-b-${idx}`,
        startMs: cursorMs,
        endMs: cursorMs + durMs,
        midi,
        semitoneOffset: st.semitoneOffset,
        westernNote: sw.westernNote,
        swaraShort: st.swara || sw.short,
        octave: sw.octave,
        hint: st.hint,
      });
      cursorMs += durMs + GAP_BETWEEN_BRICKS_MS;
    });

    return {
      bricks: list,
      totalDurationMs: cursorMs + 600,
    };
  }, [lesson, settings.rootSaMidi, weakDrillNote]);

  // Ref-based mutable clocks & scoring buffers (zero per-frame React re-renders!)
  const runwayTimeMsRef = useRef(0);
  const accuracyBufferRef = useRef(new BrickAccuracyBuffer(totalDurationMs));
  const accumulatorRef = useRef(new VocalTakeAccumulator());
  const micGateUntilRef = useRef(0); // performance.now() timestamp until which speaker audio is gated
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const modeRef = useRef<LessonMode>(mode);
  modeRef.current = mode;
  const bricksRef = useRef(bricks);
  bricksRef.current = bricks;
  const totalDurationRef = useRef(totalDurationMs);
  totalDurationRef.current = totalDurationMs;
  const saFreqRef = useRef(saFreq);
  saFreqRef.current = saFreq;
  const tuningRef = useRef(settings.tuningSystem);
  tuningRef.current = settings.tuningSystem;
  const rootSaMidiRef = useRef(settings.rootSaMidi);
  rootSaMidiRef.current = settings.rootSaMidi;
  const lessonRef = useRef(lesson);
  lessonRef.current = lesson;
  const classicalRef = useRef(classical);
  classicalRef.current = classical;

  // Hold mode refs
  const stepIdxRef = useRef(stepIdx);
  stepIdxRef.current = stepIdx;
  const holdAccumMsRef = useRef(0);
  const graceAccumMsRef = useRef(0);
  const lastFrameMsRef = useRef<number | null>(null);
  const stepDoneLockRef = useRef(false);
  const refNoteTimerRef = useRef<number | null>(null);
  const advanceTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const pillContainerRef = useRef<HTMLDivElement | null>(null);
  const activePillRef = useRef<HTMLButtonElement | null>(null);
  const lastCueKeyRef = useRef('');

  useEffect(() => {
    harmoniumSynth.setVolume(Math.max(0.28, settings.referenceVolume));
  }, [settings.referenceVolume]);

  const stopRefNote = useCallback(() => {
    if (refNoteTimerRef.current !== null) {
      window.clearTimeout(refNoteTimerRef.current);
      refNoteTimerRef.current = null;
    }
    harmoniumSynth.noteOff(REFERENCE_KEY_ID, 0.1);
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
      // Activate 180ms post-audio mic gate so speaker tone never triggers false hits
      micGateUntilRef.current = performance.now() + durationMs + MIC_GATE_AFTER_AUDIO_MS;
      const freq = getStepFrequency(semitoneOffset);
      try {
        await harmoniumSynth.noteOn(REFERENCE_KEY_ID, freq);
      } catch {
        micGateUntilRef.current = 0;
        return;
      }
      refNoteTimerRef.current = window.setTimeout(() => {
        refNoteTimerRef.current = null;
        harmoniumSynth.noteOff(REFERENCE_KEY_ID, 0.18);
        micGateUntilRef.current = Math.max(
          micGateUntilRef.current,
          performance.now() + MIC_GATE_AFTER_AUDIO_MS
        );
      }, durationMs);
    },
    [getStepFrequency, stopRefNote]
  );

  const resetRunwayTake = useCallback(
    (autoPlay = false) => {
      clearTimersAndAudio();
      clearPitchHistory();
      runwayTimeMsRef.current = 0;
      accuracyBufferRef.current.reset(totalDurationRef.current);
      accumulatorRef.current.reset();
      lastCueKeyRef.current = '';
      setScorecard(null);
      setLiveOnPitchPct(null);
      setIsPlaying(autoPlay);
    },
    [clearTimersAndAudio, clearPitchHistory]
  );

  const finishRunwayTake = useCallback(() => {
    setIsPlaying(false);
    stopRefNote();
    const score = accumulatorRef.current.finalize({
      sourceId: weakDrillNote ? `weak-${weakDrillNote.westernNote}` : lessonRef.current.id,
      sourceType: 'lesson',
      title: weakDrillNote
        ? `Weak Note Drill: ${weakDrillNote.westernNote}`
        : localizeClassicalText(lessonRef.current.title, classicalRef.current),
      rootSaMidi: rootSaMidiRef.current,
    });
    setScorecard(score);
    if (!weakDrillNote) {
      onComplete(lessonRef.current.id);
    }
    void playSuccessChime().catch(() => undefined);
  }, [onComplete, playSuccessChime, stopRefNote, weakDrillNote]);

  // Strict cleanup & reset whenever lesson changes
  useEffect(() => {
    clearTimersAndAudio();
    clearPitchHistory();
    setWeakDrillNote(null);
    runwayTimeMsRef.current = 0;
    accuracyBufferRef.current.reset(totalDurationMs);
    accumulatorRef.current.reset();
    lastCueKeyRef.current = '';
    setIsPlaying(false);
    setScorecard(null);
    setLiveOnPitchPct(null);
    setStepIdx(0);
    setCompletedSteps(new Set());
    setHoldProgress(0);
    setHoldElapsedSec(0);
    setLiveCents(null);
    setIsLockedIn(false);
    holdAccumMsRef.current = 0;
    graceAccumMsRef.current = 0;
    lastFrameMsRef.current = null;
    stepDoneLockRef.current = false;
  }, [lesson.id, clearTimersAndAudio, clearPitchHistory, totalDurationMs]);

  // Unmount & background visibility cleanup
  useEffect(() => {
    isMountedRef.current = true;
    const onHidden = () => {
      if (document.visibilityState === 'hidden') {
        setIsPlaying(false);
        clearTimersAndAudio();
        stopMic();
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      isMountedRef.current = false;
      document.removeEventListener('visibilitychange', onHidden);
      clearTimersAndAudio();
      harmoniumSynth.stopAll();
      stopMic();
    };
  }, [clearTimersAndAudio, stopMic]);

  // Sync active brick cue text helper
  const updateCueForTime = useCallback((tMs: number) => {
    const list = bricksRef.current;
    if (list.length === 0) return;

    let activeIdx = list.findIndex((b) => tMs >= b.startMs && tMs <= b.endMs);
    if (activeIdx === -1) {
      activeIdx = list.findIndex((b) => b.startMs > tMs);
    }

    let primary = '';
    let secondary: string | null = null;
    if (activeIdx >= 0) {
      const curr = list[activeIdx];
      const isUpcoming = tMs < curr.startMs;
      const noteLabel = classicalRef.current
        ? `${curr.swaraShort} · ${curr.westernNote}`
        : curr.westernNote;
      primary = isUpcoming ? `Get ready: ${noteLabel}` : `Hold ${noteLabel}`;
      const next = list[activeIdx + 1];
      if (next) {
        const nextLabel = classicalRef.current
          ? `${next.swaraShort} · ${next.westernNote}`
          : next.westernNote;
        const arrow = next.midi > curr.midi ? '↑ Step Up' : next.midi < curr.midi ? '↓ Step Down' : '→ Repeat';
        secondary = `Next: ${nextLabel} · ${arrow}`;
      }
    } else {
      primary = 'Finish strong!';
      secondary = null;
    }

    const key = `${primary}|${secondary ?? ''}`;
    if (key !== lastCueKeyRef.current) {
      lastCueKeyRef.current = key;
      setCueState({ primary, secondary });
    }
  }, []);

  // Runway 60 FPS playback clock loop
  useEffect(() => {
    if (mode !== 'runway') return;

    let rafId = 0;
    let lastTick = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - lastTick));
      lastTick = now;

      if (playingRef.current) {
        const nextMs = runwayTimeMsRef.current + dt * speedRef.current;
        if (nextMs >= totalDurationRef.current) {
          runwayTimeMsRef.current = totalDurationRef.current;
          finishRunwayTake();
          return;
        }
        runwayTimeMsRef.current = nextMs;
      }

      updateCueForTime(runwayTimeMsRef.current);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [mode, finishRunwayTake, updateCueForTime]);

  // Subscribe to live mic pitch for BOTH Brick Runway accuracy and Hold & Wait progress
  useEffect(() => {
    let lastUiMs = 0;
    let lastRecordedSlice = -1;

    return subscribePitch((sample: PitchSample) => {
      const now = sample.time;
      // Enforce 180ms post-audio mic gate so speaker cues never trigger false hits
      const micGated = now < micGateUntilRef.current;

      if (modeRef.current === 'runway') {
        if (!playingRef.current || micGated) return;
        const tMs = runwayTimeMsRef.current;
        const activeBrick = bricksRef.current.find((b) => tMs >= b.startMs && tMs <= b.endMs);
        if (!activeBrick) return;

        const targetFreq = getStepFrequency(activeBrick.semitoneOffset);
        const centsErr =
          sample.frequency !== null && sample.frequency > 0
            ? getCentsDifference(sample.frequency, targetFreq)
            : null;
        const hit = centsErr !== null && Math.abs(centsErr) <= BRICK_TOLERANCE_CENTS;

        accuracyBufferRef.current.record(tMs, hit);

        // Sample accumulator roughly every 40ms to keep stats balanced
        const sliceBucket = Math.floor(tMs / 40);
        if (sliceBucket !== lastRecordedSlice) {
          lastRecordedSlice = sliceBucket;
          accumulatorRef.current.addSample(activeBrick.midi, centsErr);
          if (now - lastUiMs > 180) {
            lastUiMs = now;
            setLiveOnPitchPct(accumulatorRef.current.getLiveOnPitchPercent());
          }
        }
        return;
      }

      // ─── Hold & Wait Step Runner Mode ───
      if (scorecard || stepDoneLockRef.current || micGated) return;
      const activeStep = lessonRef.current.steps[stepIdxRef.current];
      if (!activeStep) return;

      const dt =
        lastFrameMsRef.current !== null ? Math.min(80, Math.max(0, now - lastFrameMsRef.current)) : 16;
      lastFrameMsRef.current = now;
      const targetMs = activeStep.holdSec * 1000;
      const tolerance = Math.max(BRICK_TOLERANCE_CENTS, lessonRef.current.toleranceCents);

      if (sample.frequency === null) {
        graceAccumMsRef.current += dt;
        if (graceAccumMsRef.current > GRACE_PAUSE_MS) {
          holdAccumMsRef.current = Math.max(0, holdAccumMsRef.current - dt * 0.55);
        }
        if (now - lastUiMs > 50) {
          lastUiMs = now;
          setHoldProgress(Math.min(1, holdAccumMsRef.current / targetMs));
          setHoldElapsedSec(holdAccumMsRef.current / 1000);
          setLiveCents(null);
          setIsLockedIn(false);
        }
        return;
      }

      const targetFreq = getStepFrequency(activeStep.semitoneOffset);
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

      accumulatorRef.current.addSample(
        rootSaMidiRef.current + activeStep.semitoneOffset,
        cents
      );

      if (holdAccumMsRef.current >= targetMs && !stepDoneLockRef.current) {
        stepDoneLockRef.current = true;
        const doneIdx = stepIdxRef.current;
        setCompletedSteps((prev) => new Set(prev).add(doneIdx));
        setHoldProgress(1);
        setIsLockedIn(true);

        if (doneIdx >= lessonRef.current.steps.length - 1) {
          onComplete(lessonRef.current.id);
          const sc = accumulatorRef.current.finalize({
            sourceId: lessonRef.current.id,
            sourceType: 'lesson',
            title: localizeClassicalText(lessonRef.current.title, classicalRef.current),
            rootSaMidi: rootSaMidiRef.current,
          });
          setScorecard(sc);
          void playSuccessChime().catch(() => undefined);
          return;
        }

        void playSuccessChime().catch(() => undefined);
        advanceTimerRef.current = window.setTimeout(() => {
          advanceTimerRef.current = null;
          if (!isMountedRef.current) return;
          const nextIdx = doneIdx + 1;
          setStepIdx(nextIdx);
          setHoldProgress(0);
          setHoldElapsedSec(0);
          setLiveCents(null);
          setIsLockedIn(false);
          holdAccumMsRef.current = 0;
          graceAccumMsRef.current = 0;
          lastFrameMsRef.current = null;
          stepDoneLockRef.current = false;
          const nextStep = lessonRef.current.steps[nextIdx];
          if (nextStep) {
            void playHearNote(nextStep.semitoneOffset, 950);
          }
        }, ADVANCE_DELAY_MS);
        return;
      }

      if (now - lastUiMs > 50) {
        lastUiMs = now;
        setHoldProgress(Math.min(1, holdAccumMsRef.current / targetMs));
        setHoldElapsedSec(holdAccumMsRef.current / 1000);
        setLiveCents(Math.round(cents));
        setIsLockedIn(inTune);
      }
    });
  }, [subscribePitch, getStepFrequency, onComplete, playSuccessChime, playHearNote, scorecard]);

  // Smoothly scroll active pill into view in Hold & Wait mode
  useEffect(() => {
    if (mode !== 'hold') return;
    const container = pillContainerRef.current;
    const pill = activePillRef.current;
    if (!container || !pill) return;
    const targetLeft = pill.offsetLeft - container.clientWidth / 2 + pill.offsetWidth / 2;
    container.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
  }, [stepIdx, mode]);

  const handleTogglePlay = async () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (micStatus !== 'active') {
      await startMic().catch(() => false);
    }
    if (runwayTimeMsRef.current >= totalDurationMs - 100) {
      resetRunwayTake(true);
      return;
    }
    setScorecard(null);
    setIsPlaying(true);
  };

  const handleSeek = (ms: number) => {
    const clamped = Math.max(0, Math.min(totalDurationMs, ms));
    runwayTimeMsRef.current = clamped;
    updateCueForTime(clamped);
    if (scorecard && clamped < totalDurationMs - 200) {
      setScorecard(null);
    }
  };

  const handleHearActiveNote = () => {
    if (mode === 'runway') {
      const tMs = runwayTimeMsRef.current;
      const b =
        bricks.find((item) => tMs >= item.startMs && tMs <= item.endMs) ??
        bricks.find((item) => item.startMs > tMs) ??
        bricks[0];
      if (b) void playHearNote(b.semitoneOffset);
    } else {
      const st = lesson.steps[stepIdx] ?? lesson.steps[0];
      void playHearNote(st.semitoneOffset);
    }
  };

  const handleFixWeakNote = (note: WeakNoteEntry) => {
    setWeakDrillNote(note);
    setMode('runway');
    setScorecard(null);
    window.setTimeout(() => {
      resetRunwayTake(false);
      void playHearNote(note.semitoneOffset, 1000);
    }, 30);
  };

  const jumpToStep = (idx: number) => {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    const clamped = Math.max(0, Math.min(lesson.steps.length - 1, idx));
    setStepIdx(clamped);
    setScorecard(null);
    setHoldProgress(0);
    setHoldElapsedSec(0);
    setLiveCents(null);
    setIsLockedIn(false);
    holdAccumMsRef.current = 0;
    graceAccumMsRef.current = 0;
    lastFrameMsRef.current = null;
    stepDoneLockRef.current = false;
  };

  const currentStep = lesson.steps[stepIdx] ?? lesson.steps[0];
  const currentMidi = settings.rootSaMidi + currentStep.semitoneOffset;
  const currentSwaraInfo = getSwaraForMidi(currentMidi, settings.rootSaMidi);
  const currentTargetFreq = getStepFrequency(currentStep.semitoneOffset);
  const titleText = weakDrillNote
    ? `Fix Weak Note: ${weakDrillNote.westernNote}`
    : localizeClassicalText(lesson.title, classical);

  const ringRadius = 44;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - holdProgress);

  const fullscreenControls = (
    <>
      <span className="rounded-lg bg-[#0D1524] px-2 py-1 font-mono text-[11px] font-semibold text-[#34D399] ring-1 ring-[#1C2B45]">
        {liveOnPitchPct !== null ? `${liveOnPitchPct}% On Pitch` : '—'}
      </span>
      <button
        type="button"
        onClick={handleHearActiveNote}
        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0D1524] px-2 text-[11px] font-semibold text-[#7DD3FC] ring-1 ring-[#1C2B45]"
      >
        <Volume2 className="h-3.5 w-3.5" />
        Cue
      </button>
      <button
        type="button"
        onClick={() => void handleTogglePlay()}
        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#38BDF8] px-2.5 text-[11px] font-semibold text-[#05080F]"
      >
        {isPlaying ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current" />}
        {isPlaying ? 'Pause' : 'Play'}
      </button>
      <div className="inline-flex rounded-lg bg-[#0D1524] p-0.5 ring-1 ring-[#1C2B45]">
        {SPEED_OPTIONS.map((sp) => (
          <button
            key={sp}
            type="button"
            onClick={() => setSpeed(sp)}
            className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
              speed === sp ? 'bg-[#38BDF8] text-[#05080F]' : 'text-slate-400'
            }`}
          >
            {sp}x
          </button>
        ))}
      </div>
    </>
  );

  return (
    <div className="flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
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
                Stage {chapterMeta.id} · Lesson {lesson.number}
              </span>
              {isAlreadyCompleted && !weakDrillNote && (
                <span className="rounded-full bg-[#34D399]/15 px-2 py-0.5 text-[10px] font-semibold text-[#34D399] ring-1 ring-[#34D399]/35">
                  Done
                </span>
              )}
            </div>
            <h1 className="truncate font-display text-lg font-bold leading-tight text-slate-100">
              {titleText}
            </h1>
            <p className="truncate text-[11px] text-slate-400">
              {classical ? 'Sa' : 'Key'} = {midiToNoteName(settings.rootSaMidi)} · Tolerance ±
              {BRICK_TOLERANCE_CENTS}¢
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Mode Toggle: Brick Runway | Hold & Wait */}
          <div className="inline-flex rounded-xl bg-[#05080F] p-0.5 ring-1 ring-[#1C2B45]">
            <button
              type="button"
              id="btn-lesson-mode-runway"
              onClick={() => {
                setWeakDrillNote(null);
                setMode('runway');
                resetRunwayTake(false);
              }}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                mode === 'runway'
                  ? 'bg-[#38BDF8] text-[#05080F]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Brick Runway
            </button>
            <button
              type="button"
              id="btn-lesson-mode-hold"
              onClick={() => {
                setIsPlaying(false);
                setWeakDrillNote(null);
                setMode('hold');
                jumpToStep(0);
              }}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                mode === 'hold'
                  ? 'bg-[#38BDF8] text-[#05080F]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Hold &amp; Wait
            </button>
          </div>

          <button
            type="button"
            onClick={() => void toggleTanpura()}
            className={`inline-flex min-h-[34px] items-center rounded-xl px-2.5 text-xs font-semibold transition ${
              tanpuraPlaying
                ? 'bg-[#38BDF8]/20 text-[#7DD3FC] ring-1 ring-[#38BDF8]/50'
                : 'bg-[#0D1524] text-slate-300 ring-1 ring-[#1C2B45] hover:border-[#38BDF8]/40'
            }`}
          >
            {classical ? (tanpuraPlaying ? 'Tanpura On' : 'Tanpura') : tanpuraPlaying ? 'Drone On' : 'Drone'}
          </button>
        </div>
      </div>

      <MicStatusBanner compact />

      {weakDrillNote && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-3 py-2 text-xs text-[#BAE6FD]">
          <span>
            Focused drill on <strong>{weakDrillNote.westernNote}</strong> (was{' '}
            {weakDrillNote.accuracyPct}% on pitch)
          </span>
          <button
            type="button"
            onClick={() => {
              setWeakDrillNote(null);
              resetRunwayTake(false);
            }}
            className="font-semibold text-[#38BDF8] hover:text-white"
          >
            Back to Lesson
          </button>
        </div>
      )}

      {/* ─── MODE 1: Minimalist Cinema Brick Runway (Default) ─── */}
      {mode === 'runway' && (
        <div className="flex flex-col gap-3">
          <div className="overflow-hidden rounded-2xl border border-[#1C2B45] bg-black shadow-2xl">
            <PitchGraph
              scaleModeOverride={lesson.scaleMode}
              targetBricks={bricks}
              runwayTimeMsRef={runwayTimeMsRef}
              accuracyBufferRef={accuracyBufferRef}
              windowMs={5000}
              heightClassName="h-[270px] sm:h-[320px]"
              cuePrimary={cueState.primary}
              cueSecondary={cueState.secondary}
              showHud={false}
              showZoomControls={false}
            />
            <MelodyMinimap
              bricks={bricks}
              durationMs={totalDurationMs}
              currentTimeMsRef={runwayTimeMsRef}
              accuracyBufferRef={accuracyBufferRef}
              visibleWindowMs={5000}
              playheadRatio={0.25}
              onSeek={handleSeek}
            />
          </div>

          {/* Compact Runway Transport Deck */}
          <div className="studio-card flex flex-wrap items-center justify-between gap-2 rounded-2xl p-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                id="btn-lesson-runway-play"
                onClick={() => void handleTogglePlay()}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#38BDF8] px-4 text-sm font-semibold text-[#05080F] shadow-lg shadow-[#38BDF8]/25 transition hover:bg-[#7DD3FC]"
              >
                {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
                {isPlaying ? 'Pause' : 'Start Runway'}
              </button>

              <button
                type="button"
                id="btn-lesson-hear-note"
                onClick={handleHearActiveNote}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#1C2B45] bg-[#05080F] px-3 text-xs font-semibold text-[#7DD3FC] transition hover:border-[#38BDF8]/50"
              >
                <Volume2 className="h-4 w-4" />
                Hear Note
              </button>

              <button
                type="button"
                onClick={() => resetRunwayTake(false)}
                className="inline-flex h-[40px] w-[40px] items-center justify-center rounded-xl border border-[#1C2B45] bg-[#05080F] text-slate-400 transition hover:text-[#7DD3FC]"
                aria-label="Restart runway"
                title="Restart"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Speed selector: 0.7x / 1.0x / 1.25x */}
              <div className="inline-flex rounded-xl bg-[#05080F] p-0.5 ring-1 ring-[#1C2B45]">
                {SPEED_OPTIONS.map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => setSpeed(sp)}
                    className={`rounded-lg px-2.5 py-1.5 font-mono text-xs font-semibold transition ${
                      speed === sp ? 'bg-[#38BDF8] text-[#05080F]' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {sp}x
                  </button>
                ))}
              </div>

              <span className="rounded-lg bg-[#05080F] px-2.5 py-1.5 font-mono text-xs font-semibold text-[#34D399] ring-1 ring-[#1C2B45]">
                {liveOnPitchPct !== null ? `${liveOnPitchPct}%` : '—'}
              </span>

              <button
                type="button"
                id="btn-lesson-fullscreen"
                onClick={() => setFullscreenOpen(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/12 px-3 text-xs font-semibold text-[#7DD3FC] transition hover:bg-[#38BDF8]/20"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Fullscreen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── MODE 2: Hold & Wait Step Runner ─── */}
      {mode === 'hold' && (
        <div className="flex flex-col gap-3">
          <div
            ref={pillContainerRef}
            className="flex items-center gap-1.5 overflow-x-auto pb-1 touch-pan-x"
          >
            {lesson.steps.map((s, idx) => {
              const midi = settings.rootSaMidi + s.semitoneOffset;
              const info = getSwaraForMidi(midi, settings.rootSaMidi);
              const isCurrent = idx === stepIdx && !scorecard;
              const isDone = completedSteps.has(idx);
              return (
                <React.Fragment key={`${lesson.id}-step-${idx}`}>
                  <button
                    ref={isCurrent ? activePillRef : undefined}
                    type="button"
                    onClick={() => jumpToStep(idx)}
                    className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition ${
                      isCurrent
                        ? 'border-[#38BDF8] bg-[#38BDF8] text-[#05080F]'
                        : isDone
                        ? 'border-[#34D399]/40 bg-[#34D399]/15 text-[#34D399]'
                        : 'border-[#1C2B45] bg-[#0D1524] text-slate-300'
                    }`}
                  >
                    {labelMode === 'both' || labelMode === 'swara' ? (
                      <SwaraGlyph short={info.short} octave={info.octave} />
                    ) : null}
                    {labelMode === 'both' && <span className="opacity-50">·</span>}
                    {labelMode !== 'swara' && (
                      <span className="font-mono text-[11px]">{info.westernNote}</span>
                    )}
                  </button>
                  {idx < lesson.steps.length - 1 && (
                    <span className="shrink-0 text-[10px] text-slate-600">→</span>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          <div className="studio-card rounded-2xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
                  <svg className="h-full w-full -rotate-90" viewBox="0 0 104 104">
                    <circle
                      cx="52"
                      cy="52"
                      r={ringRadius}
                      fill="none"
                      stroke="rgba(125,211,252,0.12)"
                      strokeWidth="7"
                    />
                    <circle
                      cx="52"
                      cy="52"
                      r={ringRadius}
                      fill="none"
                      stroke={isLockedIn ? '#34D399' : '#38BDF8'}
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringOffset}
                      className="transition-[stroke-dashoffset] duration-75"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span
                      className={`font-mono text-xl font-bold ${
                        isLockedIn ? 'text-[#34D399]' : 'text-[#7DD3FC]'
                      }`}
                    >
                      {labelMode === 'swara' ? currentSwaraInfo.short : currentSwaraInfo.westernNote}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      {Math.round(holdProgress * 100)}%
                    </span>
                  </div>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-400">
                    Step {stepIdx + 1} of {lesson.steps.length}
                  </p>
                  <h2 className="font-display text-xl font-bold text-slate-100">
                    Hold {currentSwaraInfo.westernNote}
                    {classical ? ` · ${currentSwaraInfo.short}` : ''}
                  </h2>
                  <p className="font-mono text-xs text-slate-400">
                    {currentTargetFreq.toFixed(1)} Hz · {holdElapsedSec.toFixed(1)}s /{' '}
                    {currentStep.holdSec.toFixed(1)}s
                  </p>
                  {liveCents !== null && (
                    <p
                      className={`mt-1 text-xs font-semibold ${
                        isLockedIn ? 'text-[#34D399]' : 'text-[#FBBF24]'
                      }`}
                    >
                      {isLockedIn
                        ? 'On pitch — keep steady!'
                        : liveCents > 0
                        ? `+${liveCents}¢ sharp — ease lower`
                        : `${liveCents}¢ flat — lift higher`}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void (micStatus === 'active' ? stopMic() : startMic())}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold ${
                    micStatus === 'active'
                      ? 'bg-[#34D399]/15 text-[#34D399] ring-1 ring-[#34D399]/45'
                      : 'bg-[#38BDF8] text-[#05080F]'
                  }`}
                >
                  {micStatus === 'active' ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  {micStatus === 'active' ? 'Stop Mic' : 'Start Mic'}
                </button>
                <button
                  type="button"
                  onClick={handleHearActiveNote}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#1C2B45] bg-[#05080F] px-3 text-xs font-semibold text-[#7DD3FC]"
                >
                  <Volume2 className="h-4 w-4" />
                  Hear Note
                </button>
                <button
                  type="button"
                  disabled={stepIdx === 0}
                  onClick={() => jumpToStep(stepIdx - 1)}
                  className="inline-flex h-[40px] w-[36px] items-center justify-center rounded-xl border border-[#1C2B45] bg-[#05080F] text-slate-300 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={stepIdx >= lesson.steps.length - 1}
                  onClick={() => jumpToStep(stepIdx + 1)}
                  className="inline-flex h-[40px] w-[36px] items-center justify-center rounded-xl border border-[#1C2B45] bg-[#05080F] text-slate-300 disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          <PitchGraph
            scaleModeOverride={lesson.scaleMode}
            highlightTargetSemi={currentStep.semitoneOffset}
            highlightTargetLabel={currentSwaraInfo.westernNote}
            heightClassName="h-[240px] sm:h-[280px]"
          />
        </div>
      )}

      {/* Post-Take Vocal Scorecard */}
      {scorecard && (
        <Scorecard
          score={scorecard}
          onReplay={() => {
            if (mode === 'runway') resetRunwayTake(true);
            else {
              setCompletedSteps(new Set());
              jumpToStep(0);
            }
          }}
          onNext={
            nextLesson && !weakDrillNote
              ? () => {
                  setScorecard(null);
                  onSelectLesson(nextLesson);
                }
              : undefined
          }
          onFixWeakNote={handleFixWeakNote}
        />
      )}

      {/* Fullscreen Horizontal (Landscape) Cinema Mode */}
      <CinemaFullscreen
        open={fullscreenOpen}
        title={titleText}
        onExit={() => setFullscreenOpen(false)}
        controls={fullscreenControls}
      >
        {({ rotated }) => (
          <>
            <div className="min-h-0 flex-1">
              <PitchGraph
                scaleModeOverride={lesson.scaleMode}
                targetBricks={bricks}
                runwayTimeMsRef={runwayTimeMsRef}
                accuracyBufferRef={accuracyBufferRef}
                windowMs={5000}
                cinemaMode
                rotated={rotated}
                cuePrimary={cueState.primary}
                cueSecondary={cueState.secondary}
              />
            </div>
            <MelodyMinimap
              bricks={bricks}
              durationMs={totalDurationMs}
              currentTimeMsRef={runwayTimeMsRef}
              accuracyBufferRef={accuracyBufferRef}
              visibleWindowMs={5000}
              playheadRatio={0.25}
              onSeek={handleSeek}
              rotated={rotated}
            />
          </>
        )}
      </CinemaFullscreen>
    </div>
  );
};
