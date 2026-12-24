import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Play,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
  Timer,
  CheckCircle2,
  Award,
} from 'lucide-react';
import type { LessonDefinition, LessonNoteFeedback, LessonResult, PitchSample } from '../types';
import {
  SWARAS,
  formatSwaraNotation,
  getCentsDifference,
  getSwaraFrequency,
  midiToNoteName,
} from '../music/swaras';
import { useApp } from '../context/AppContext';
import { PitchGraph, type TargetNoteBlock } from './PitchGraph';
import { MicStatusBanner } from './MicStatusBanner';
import { SwaraGlyph } from './SwaraGlyph';

interface LessonPlayerProps {
  lesson: LessonDefinition;
  onBack: () => void;
}

interface NoteEvalBucket {
  centsList: number[];
  hitSamples: number; // within ±25 cents
  totalSamples: number;
}

const LEAD_IN_BEATS = 4;

export const LessonPlayer: React.FC<LessonPlayerProps> = ({ lesson, onBack }) => {
  const {
    settings,
    updateSettings,
    saFreq,
    micStatus,
    startMic,
    tanpuraPlaying,
    toggleTanpura,
    playReferenceNote,
    playMetronomeClick,
    playSuccessChime,
    saveLessonScore,
    subscribePitch,
    clearPitchHistory,
  } = useApp();

  const [bpm, setBpm] = useState(lesson.defaultBpm);
  const [phase, setPhase] = useState<'idle' | 'playing' | 'finished'>('idle');
  const [lessonTimeMs, setLessonTimeMs] = useState<number>(0);
  const [countdownBeat, setCountdownBeat] = useState<number | null>(null);
  const [activeNoteIdx, setActiveNoteIdx] = useState<number>(-1);
  const [result, setResult] = useState<LessonResult | null>(null);

  const beatMs = useMemo(() => (60 / bpm) * 1000, [bpm]);

  // Build scrolling note blocks anchored after the 4-beat lead-in
  const { blocks, totalDurationMs, leadInMs } = useMemo(() => {
    const lead = LEAD_IN_BEATS * beatMs;
    let cursor = lead;
    const computed: TargetNoteBlock[] = lesson.notes.map((n) => {
      const startMs = cursor;
      const dur = n.beats * beatMs;
      cursor += dur;
      return {
        startMs,
        endMs: cursor,
        semitone: n.semitone,
        octave: n.octave,
        short: SWARAS[n.semitone].short,
        label: n.label,
      };
    });
    return { blocks: computed, totalDurationMs: cursor + 400, leadInMs: lead };
  }, [lesson.notes, beatMs]);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const saFreqRef = useRef(saFreq);
  saFreqRef.current = saFreq;
  const lessonTimeRef = useRef(0);
  const bucketsRef = useRef<NoteEvalBucket[]>([]);
  const lastTriggeredNoteRef = useRef(-1);
  const lastMetronomeBeatRef = useRef(-1);
  const startWallTimeRef = useRef(0);

  const finishLesson = useCallback(() => {
    setPhase('finished');
    setCountdownBeat(null);
    setActiveNoteIdx(-1);

    const buckets = bucketsRef.current;
    let totalSamplesAll = 0;
    let totalInTune15 = 0;
    let weightedAccuracySum = 0;
    let countedNotes = 0;

    const feedback: LessonNoteFeedback[] = lesson.notes.map((n, idx) => {
      const b = buckets[idx] ?? { centsList: [], hitSamples: 0, totalSamples: 0 };
      const sw = SWARAS[n.semitone];
      const displayShort = formatSwaraNotation(sw.short, n.octave);

      if (b.totalSamples === 0) {
        return {
          noteIndex: idx,
          displayShort,
          name: sw.name,
          accuracyPercent: 0,
          avgCentsOffset: null,
          hitSamples: 0,
          totalSamples: 0,
          status: 'missed',
        };
      }

      totalSamplesAll += b.totalSamples;
      const inTuneCount = b.centsList.filter((c) => Math.abs(c) <= 15).length;
      totalInTune15 += inTuneCount;

      const avgAbsCents =
        b.centsList.reduce((acc, c) => acc + Math.abs(c), 0) / b.centsList.length;
      const avgCentsOffset =
        b.centsList.reduce((acc, c) => acc + c, 0) / b.centsList.length;

      // Map average deviation smoothly to a 0..100 score (0¢ = 100%, 20¢ ≈ 82%, 50¢ ≈ 45%)
      const accPercent = Math.round(Math.max(0, Math.min(100, 100 - avgAbsCents * 1.1)));
      weightedAccuracySum += accPercent;
      countedNotes++;

      let status: LessonNoteFeedback['status'] = 'needs-work';
      if (accPercent >= 82) status = 'great';
      else if (accPercent >= 60) status = 'close';

      return {
        noteIndex: idx,
        displayShort,
        name: sw.name,
        accuracyPercent: accPercent,
        avgCentsOffset: Math.round(avgCentsOffset),
        hitSamples: b.hitSamples,
        totalSamples: b.totalSamples,
        status,
      };
    });

    const overallScore =
      countedNotes > 0 ? Math.round(weightedAccuracySum / lesson.notes.length) : 0;
    const inTunePercent =
      totalSamplesAll > 0 ? Math.round((totalInTune15 / totalSamplesAll) * 100) : 0;

    const lessonResult: LessonResult = {
      lessonId: lesson.id,
      overallScore,
      inTunePercent,
      completedAt: Date.now(),
      bpm,
      feedback,
    };

    setResult(lessonResult);
    saveLessonScore(lesson.id, overallScore);
    if (overallScore >= 65) void playSuccessChime();
  }, [lesson, bpm, saveLessonScore, playSuccessChime]);

  // Subscribe to pitch frames to evaluate singing during active note blocks
  useEffect(() => {
    return subscribePitch((sample: PitchSample) => {
      if (phaseRef.current !== 'playing') return;
      if (sample.frequency === null) return;

      const t = lessonTimeRef.current;
      const currentBlocks = blocksRef.current;
      const idx = currentBlocks.findIndex((b) => t >= b.startMs && t <= b.endMs);
      if (idx === -1) return;

      const block = currentBlocks[idx];
      // Brief 120ms onset grace period so sliding into a note isn't unfairly penalized
      if (t - block.startMs < Math.min(120, (block.endMs - block.startMs) * 0.18)) return;

      const targetFreq = getSwaraFrequency(
        block.semitone,
        block.octave,
        saFreqRef.current,
        settingsRef.current.tuningSystem
      );
      const cents = getCentsDifference(sample.frequency, targetFreq);
      const clampedCents = Math.max(-100, Math.min(100, cents));

      const bucket = bucketsRef.current[idx];
      if (!bucket) return;
      bucket.totalSamples++;
      bucket.centsList.push(clampedCents);
      if (Math.abs(clampedCents) <= 25) bucket.hitSamples++;
    });
  }, [subscribePitch]);

  // Lesson playback clock loop
  useEffect(() => {
    if (phase !== 'playing') return;

    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startWallTimeRef.current;
      lessonTimeRef.current = elapsed;
      setLessonTimeMs(elapsed);

      // Lead-in countdown beats (4..3..2..1)
      if (elapsed < leadInMs) {
        const beatIndex = Math.floor(elapsed / beatMs);
        setCountdownBeat(LEAD_IN_BEATS - beatIndex);
      } else {
        setCountdownBeat(null);
      }

      // Metronome clicks on every beat
      const currentBeat = Math.floor(elapsed / beatMs);
      if (currentBeat !== lastMetronomeBeatRef.current && elapsed < totalDurationMs - 350) {
        lastMetronomeBeatRef.current = currentBeat;
        if (settingsRef.current.metronomeEnabled) {
          void playMetronomeClick(currentBeat % 4 === 0);
        }
      }

      // Play reference harmonium note on entry of each target note block
      const idx = blocksRef.current.findIndex((b) => elapsed >= b.startMs && elapsed < b.endMs);
      if (idx !== -1 && idx !== lastTriggeredNoteRef.current) {
        lastTriggeredNoteRef.current = idx;
        setActiveNoteIdx(idx);
        const block = blocksRef.current[idx];
        const freq = getSwaraFrequency(
          block.semitone,
          block.octave,
          saFreqRef.current,
          settingsRef.current.tuningSystem
        );
        const durSec = Math.max(0.25, (block.endMs - block.startMs) / 1000 - 0.06);
        void playReferenceNote(freq, durSec);
      }

      if (elapsed >= totalDurationMs) {
        finishLesson();
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [phase, leadInMs, beatMs, totalDurationMs, playMetronomeClick, playReferenceNote, finishLesson]);

  const startLesson = async () => {
    setResult(null);
    clearPitchHistory();
    bucketsRef.current = lesson.notes.map(() => ({
      centsList: [],
      hitSamples: 0,
      totalSamples: 0,
    }));
    lastTriggeredNoteRef.current = -1;
    lastMetronomeBeatRef.current = -1;
    lessonTimeRef.current = 0;
    setLessonTimeMs(0);
    setActiveNoteIdx(-1);

    if (micStatus !== 'active') {
      await startMic();
    }

    startWallTimeRef.current = performance.now();
    setPhase('playing');
  };

  const stopLesson = () => {
    setPhase('idle');
    setCountdownBeat(null);
    setActiveNoteIdx(-1);
    setLessonTimeMs(0);
    lessonTimeRef.current = 0;
  };

  const toggleReferenceMute = () => {
    updateSettings({ referenceMuted: !settings.referenceMuted });
  };

  const progressPct =
    phase === 'playing'
      ? Math.min(100, (lessonTimeMs / totalDurationMs) * 100)
      : phase === 'finished'
      ? 100
      : 0;

  return (
    <div className="flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              stopLesson();
              onBack();
            }}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] bg-slate-900 text-slate-300 transition hover:bg-slate-800 hover:text-white"
            aria-label="Back to lessons"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h1 className="font-display text-lg font-bold leading-tight text-slate-100">
              {lesson.title}
            </h1>
            <p className="text-xs text-slate-400">
              {lesson.subtitle} · Sa = {midiToNoteName(settings.rootSaMidi)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void toggleTanpura()}
          className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition ${
            tanpuraPlaying
              ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40'
              : 'bg-slate-800/80 text-slate-300 ring-1 ring-white/[0.08] hover:bg-slate-700'
          }`}
        >
          {tanpuraPlaying ? 'Tanpura On' : 'Tanpura Off'}
        </button>
      </div>

      <MicStatusBanner compact />

      {/* Note sequence preview chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {lesson.notes.map((n, idx) => {
          const isCurrent = idx === activeNoteIdx && phase === 'playing';
          return (
            <div
              key={`${idx}-${n.semitone}-${n.octave}`}
              className={`flex h-9 min-w-[34px] shrink-0 items-center justify-center rounded-lg border px-2 text-xs font-semibold transition ${
                isCurrent
                  ? 'border-amber-400 bg-amber-500/25 text-amber-200 shadow-md shadow-amber-500/20'
                  : 'border-white/[0.06] bg-slate-900/70 text-slate-300'
              }`}
            >
              <SwaraGlyph short={SWARAS[n.semitone].short} octave={n.octave} />
            </div>
          );
        })}
      </div>

      {/* Live Pitch Graph with target blocks */}
      <div className="relative">
        <PitchGraph
          scaleModeOverride={lesson.scaleMode}
          targetBlocks={blocks}
          lessonTimeMs={phase === 'playing' ? lessonTimeMs : 0}
          isLessonPlaying={phase === 'playing'}
          heightClassName="h-[290px] sm:h-[340px]"
        />
        {countdownBeat !== null && phase === 'playing' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full border border-amber-400/50 bg-[#0b0f15]/85 font-display text-4xl font-bold text-amber-300 shadow-2xl backdrop-blur-md">
              {countdownBeat}
            </div>
          </div>
        )}
      </div>

      {/* Progress Bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800/80">
        <div
          className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-400 transition-[width] duration-100"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Transport & Audio Controls (with Harmonium Volume & Mute/Solo toggle) */}
      <div className="studio-card rounded-2xl p-4">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          {/* Play/Stop */}
          <div className="flex items-center gap-2.5">
            {phase === 'playing' ? (
              <button
                type="button"
                onClick={stopLesson}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-rose-500/20 px-5 text-sm font-semibold text-rose-200 ring-1 ring-rose-500/40 transition hover:bg-rose-500/30 md:flex-none"
              >
                <Square className="h-4 w-4 fill-current" />
                Stop Lesson
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void startLesson()}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 text-sm font-semibold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:bg-amber-400 active:scale-[0.98] md:flex-none"
              >
                {phase === 'finished' ? (
                  <>
                    <RotateCcw className="h-4 w-4" />
                    Practice Again
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 fill-current" />
                    Start Lesson
                  </>
                )}
              </button>
            )}

            {/* Metronome toggle */}
            <button
              type="button"
              onClick={() => updateSettings({ metronomeEnabled: !settings.metronomeEnabled })}
              title="Toggle metronome click"
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition ${
                settings.metronomeEnabled
                  ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40'
                  : 'bg-slate-800/80 text-slate-400 ring-1 ring-white/[0.08] hover:text-slate-200'
              }`}
            >
              <Timer className="h-4 w-4" />
              Click
            </button>
          </div>

          {/* BPM Slider */}
          <div className="flex flex-1 items-center gap-3 md:max-w-xs">
            <span className="text-xs font-medium text-slate-400">BPM</span>
            <input
              type="range"
              min={40}
              max={140}
              step={2}
              value={bpm}
              disabled={phase === 'playing'}
              onChange={(e) => setBpm(Number(e.target.value))}
              aria-label="Tempo BPM"
              className="studio-slider flex-1"
            />
            <span className="w-10 text-right font-mono text-xs font-semibold text-amber-300">
              {bpm}
            </span>
          </div>
        </div>

        {/* Reference Harmonium Volume / Mute (Solo Practice) Toggle */}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-white/[0.06] pt-3.5">
          <button
            type="button"
            id="btn-mute-reference"
            onClick={toggleReferenceMute}
            className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl px-3.5 text-xs font-semibold transition ${
              settings.referenceMuted
                ? 'bg-slate-800 text-slate-400 ring-1 ring-white/[0.08] hover:text-slate-200'
                : 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35 hover:bg-emerald-500/20'
            }`}
          >
            {settings.referenceMuted ? (
              <>
                <VolumeX className="h-4 w-4" />
                Solo Mode (Guide Muted)
              </>
            ) : (
              <>
                <Volume2 className="h-4 w-4" />
                Harmonium Guide On
              </>
            )}
          </button>

          <div className="flex min-w-[160px] flex-1 items-center gap-2.5">
            <span className="text-xs text-slate-400">Guide Vol</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={settings.referenceMuted}
              value={settings.referenceVolume}
              onChange={(e) => updateSettings({ referenceVolume: parseFloat(e.target.value) })}
              aria-label="Reference harmonium volume"
              className="studio-slider flex-1"
            />
            <span className="w-9 text-right font-mono text-xs text-slate-400">
              {settings.referenceMuted ? '0%' : `${Math.round(settings.referenceVolume * 100)}%`}
            </span>
          </div>
        </div>
      </div>

      {/* End-of-Lesson Accuracy Report */}
      {phase === 'finished' && result && (
        <div className="studio-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30">
                <Award className="h-6 w-6" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-slate-100">
                  Lesson Complete
                </h2>
                <p className="text-xs text-slate-400">
                  {result.overallScore >= 80
                    ? 'Beautiful control! Your intonation stayed locked in.'
                    : result.overallScore >= 55
                    ? 'Solid attempt — revisit the amber/rose notes below.'
                    : 'Keep practicing slowly with the harmonium guide on.'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-5">
              <div className="text-right">
                <p className="text-[11px] uppercase tracking-wider text-slate-400">Accuracy</p>
                <p
                  className={`font-display text-3xl font-bold ${
                    result.overallScore >= 80
                      ? 'text-emerald-400'
                      : result.overallScore >= 55
                      ? 'text-amber-400'
                      : 'text-rose-400'
                  }`}
                >
                  {result.overallScore}%
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] uppercase tracking-wider text-slate-400">Within ±15¢</p>
                <p className="font-mono text-xl font-semibold text-slate-200">
                  {result.inTunePercent}%
                </p>
              </div>
            </div>
          </div>

          <h3 className="mt-4 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            Note-by-Note Feedback
          </h3>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {result.feedback.map((item) => {
              const barColor =
                item.status === 'great'
                  ? 'bg-emerald-400'
                  : item.status === 'close'
                  ? 'bg-amber-400'
                  : item.status === 'needs-work'
                  ? 'bg-rose-400'
                  : 'bg-slate-600';

              const trend =
                item.avgCentsOffset === null
                  ? 'Not detected'
                  : Math.abs(item.avgCentsOffset) <= 10
                  ? 'Centered'
                  : item.avgCentsOffset > 0
                  ? `+${item.avgCentsOffset}¢ sharp`
                  : `${item.avgCentsOffset}¢ flat`;

              return (
                <div
                  key={item.noteIndex}
                  className="rounded-xl border border-white/[0.06] bg-slate-900/70 p-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-sm font-bold text-slate-100">
                      {item.displayShort}
                    </span>
                    <span className="font-mono text-xs font-semibold text-slate-300">
                      {item.status === 'missed' ? '—' : `${item.accuracyPercent}%`}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${item.accuracyPercent}%` }}
                    />
                  </div>
                  <p className="mt-1.5 truncate text-[10px] text-slate-400">{trend}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
