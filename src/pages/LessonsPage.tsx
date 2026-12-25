import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Play,
  AlertCircle,
  Trophy,
} from 'lucide-react';
import {
  COURSE_CHAPTERS,
  COURSE_LESSONS,
  getLessonsByChapter,
  loadCompletedLessons,
  saveCompletedLessons,
  type CourseLesson,
} from '../data/lessons';
import { getSwaraForMidi, loadNoteLabelMode, localizeClassicalText } from '../music/swaras';
import { useApp } from '../context/AppContext';
import { LessonPlayer } from '../components/LessonPlayer';
import { SwaraGlyph } from './../components/SwaraGlyph';

export const LessonsPage: React.FC = () => {
  const { settings } = useApp();
  const classical = settings.showClassicalTerms;
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => loadCompletedLessons());
  const [selectedLesson, setSelectedLesson] = useState<CourseLesson | null>(null);

  const labelMode = loadNoteLabelMode();

  const continueLesson = useMemo(
    () => COURSE_LESSONS.find((l) => !completedIds.has(l.id)) ?? null,
    [completedIds]
  );

  const [openChapters, setOpenChapters] = useState<Set<number>>(() => {
    const firstUnfinished = COURSE_LESSONS.find((l) => !loadCompletedLessons().has(l.id));
    return new Set([firstUnfinished?.chapter ?? 1]);
  });

  const handleCompleteLesson = (lessonId: string) => {
    setCompletedIds((prev) => {
      if (prev.has(lessonId)) return prev;
      const next = new Set(prev);
      next.add(lessonId);
      saveCompletedLessons(next);
      return next;
    });
  };

  const toggleChapter = (chapterId: number) => {
    setOpenChapters((prev) => {
      const next = new Set(prev);
      if (next.has(chapterId)) next.delete(chapterId);
      else next.add(chapterId);
      return next;
    });
  };

  if (selectedLesson) {
    const currentIndex = COURSE_LESSONS.findIndex((l) => l.id === selectedLesson.id);
    const nextLesson =
      currentIndex >= 0 && currentIndex < COURSE_LESSONS.length - 1
        ? COURSE_LESSONS[currentIndex + 1]
        : null;

    return (
      <LessonPlayer
        lesson={selectedLesson}
        nextLesson={nextLesson}
        isAlreadyCompleted={completedIds.has(selectedLesson.id)}
        onComplete={handleCompleteLesson}
        onSelectLesson={(lesson) => {
          setSelectedLesson(lesson);
          setOpenChapters((prev) => new Set(prev).add(lesson.chapter));
        }}
        onBack={() => setSelectedLesson(null)}
      />
    );
  }

  const totalCount = COURSE_LESSONS.length;
  const doneCount = COURSE_LESSONS.filter((l) => completedIds.has(l.id)).length;
  const overallPct = Math.round((doneCount / totalCount) * 100);

  return (
    <div className="flex flex-col gap-4">
      {/* Page Title & Overall Course Progress */}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-100 sm:text-2xl">
            Vocal Course
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            6 chapters · 20 interactive hold-and-lock lessons tuned to your{' '}
            {classical ? 'Sa' : 'key'}.
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-[#1C2B45] bg-[#0D1524] px-3 py-1.5 text-xs">
          <Trophy className="h-3.5 w-3.5 text-[#7DD3FC]" />
          <span className="font-mono font-semibold text-slate-100">
            {doneCount} / {totalCount}
          </span>
          <span className="text-slate-400">done</span>
        </div>
      </div>

      {/* Overall progress bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0D1524] ring-1 ring-[#1C2B45]">
        <div
          className="h-full rounded-full bg-gradient-to-r from-[#38BDF8] to-[#34D399] transition-[width] duration-300"
          style={{ width: `${overallPct}%` }}
        />
      </div>

      {/* Highlighted Next Unfinished Lesson: Continue Card */}
      {continueLesson ? (
        <button
          type="button"
          id="btn-continue-lesson"
          onClick={() => {
            setSelectedLesson(continueLesson);
            setOpenChapters((prev) => new Set(prev).add(continueLesson.chapter));
          }}
          className="studio-card group flex flex-col gap-3 rounded-2xl border-[#38BDF8]/40 bg-gradient-to-r from-[#38BDF8]/14 via-[#0D1524] to-[#0D1524] p-4 text-left transition hover:border-[#7DD3FC]/70 active:scale-[0.99] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#7DD3FC]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#38BDF8]" />
              Continue · Chapter {continueLesson.chapter} · Lesson {continueLesson.number}
            </span>
            <h2 className="mt-1 font-display text-lg font-bold text-slate-100 group-hover:text-[#BAE6FD]">
              {localizeClassicalText(continueLesson.title, classical)}
            </h2>
            <p className="mt-0.5 text-xs text-slate-300/90">
              {localizeClassicalText(continueLesson.goalText, classical)}
            </p>
          </div>
          <span className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#38BDF8] px-4 text-xs font-semibold text-[#05080F] shadow-lg shadow-[#38BDF8]/25 transition group-hover:bg-[#7DD3FC]">
            <Play className="h-3.5 w-3.5 fill-current" />
            Continue
          </span>
        </button>
      ) : (
        <div className="studio-card flex items-center gap-3 rounded-2xl border-[#34D399]/35 bg-[#34D399]/10 p-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#34D399]/20 text-[#34D399]">
            <Trophy className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-emerald-200">
              All 20 Lessons Completed!
            </h2>
            <p className="text-xs text-emerald-100/80">
              Amazing consistency. Pick any chapter below to polish your pitch or revisit drills.
            </p>
          </div>
        </div>
      )}

      {/* 6 Collapsible Chapter Cards */}
      <div className="flex flex-col gap-3">
        {COURSE_CHAPTERS.map((chapter) => {
          const lessons = getLessonsByChapter(chapter.id);
          const chapterDone = lessons.filter((l) => completedIds.has(l.id)).length;
          const chapterPct = Math.round((chapterDone / lessons.length) * 100);
          const isOpen = openChapters.has(chapter.id);
          const isCompleteChapter = chapterDone === lessons.length;

          return (
            <div key={chapter.id} className="studio-card overflow-hidden rounded-2xl">
              <button
                type="button"
                onClick={() => toggleChapter(chapter.id)}
                aria-expanded={isOpen}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-white/[0.02]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-sm font-bold text-slate-100 sm:text-base">
                      {localizeClassicalText(chapter.title, classical)}
                    </h2>
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ring-1 ${
                        isCompleteChapter
                          ? 'bg-[#34D399]/15 text-[#34D399] ring-[#34D399]/35'
                          : 'bg-[#05080F] text-slate-300 ring-[#1C2B45]'
                      }`}
                    >
                      {chapterDone} / {lessons.length} done
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {localizeClassicalText(chapter.subtitle, classical)}
                  </p>
                  <div className="mt-2 h-1 w-full max-w-xs overflow-hidden rounded-full bg-[#05080F]">
                    <div
                      className={`h-full rounded-full transition-[width] duration-300 ${
                        isCompleteChapter ? 'bg-[#34D399]' : 'bg-[#38BDF8]'
                      }`}
                      style={{ width: `${chapterPct}%` }}
                    />
                  </div>
                </div>
                {isOpen ? (
                  <ChevronUp className="h-4.5 w-4.5 shrink-0 text-slate-400" />
                ) : (
                  <ChevronDown className="h-4.5 w-4.5 shrink-0 text-slate-400" />
                )}
              </button>

              {isOpen && (
                <div className="border-t border-[#1C2B45] bg-[#05080F]/65 p-3">
                  {chapter.note && (
                    <div className="mb-2.5 flex items-start gap-2 rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/10 px-3 py-2 text-[11px] text-[#BAE6FD]">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7DD3FC]" />
                      <span>{localizeClassicalText(chapter.note, classical)}</span>
                    </div>
                  )}

                  <div className="grid gap-2 sm:grid-cols-2">
                    {lessons.map((lesson) => {
                      const isDone = completedIds.has(lesson.id);
                      const isNext = continueLesson?.id === lesson.id;
                      const totalSec = Math.round(
                        lesson.steps.reduce((acc, s) => acc + s.holdSec, 0)
                      );

                      return (
                        <button
                          key={lesson.id}
                          type="button"
                          onClick={() => setSelectedLesson(lesson)}
                          className={`group flex flex-col justify-between gap-2.5 rounded-xl border p-3.5 text-left transition active:scale-[0.99] ${
                            isNext
                              ? 'border-[#38BDF8]/50 bg-[#38BDF8]/10 hover:bg-[#38BDF8]/15'
                              : isDone
                              ? 'border-[#34D399]/25 bg-[#34D399]/[0.06] hover:border-[#34D399]/40'
                              : 'border-[#1C2B45] bg-[#0D1524] hover:border-[#38BDF8]/40'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5">
                              <span
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold ${
                                  isDone
                                    ? 'bg-[#34D399]/20 text-[#34D399]'
                                    : isNext
                                    ? 'bg-[#38BDF8] text-[#05080F]'
                                    : 'bg-[#05080F] text-slate-300 ring-1 ring-[#1C2B45]'
                                }`}
                              >
                                {isDone ? (
                                  <CheckCircle2 className="h-4 w-4" />
                                ) : (
                                  lesson.number
                                )}
                              </span>
                              <div>
                                <h3 className="font-display text-sm font-bold text-slate-100 group-hover:text-[#BAE6FD]">
                                  {localizeClassicalText(lesson.title, classical)}
                                </h3>
                                <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                                  {localizeClassicalText(lesson.goalText, classical)}
                                </p>
                              </div>
                            </div>
                            <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-[#7DD3FC]" />
                          </div>

                          {/* Preview pills */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1 overflow-hidden">
                              {lesson.steps.slice(0, 6).map((st, idx) => {
                                const info = getSwaraForMidi(
                                  settings.rootSaMidi + st.semitoneOffset,
                                  settings.rootSaMidi
                                );
                                return (
                                  <span
                                    key={`${lesson.id}-p-${idx}`}
                                    className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md bg-[#05080F] px-1.5 text-[10px] font-semibold text-slate-300 ring-1 ring-[#1C2B45]"
                                  >
                                    {labelMode !== 'abc' && (
                                      <SwaraGlyph short={info.short} octave={info.octave} />
                                    )}
                                    {labelMode === 'abc' && (
                                      <span className="font-mono">{info.westernNote}</span>
                                    )}
                                  </span>
                                );
                              })}
                              {lesson.steps.length > 6 && (
                                <span className="pl-0.5 text-[10px] text-slate-500">
                                  +{lesson.steps.length - 6}
                                </span>
                              )}
                            </div>

                            <span className="shrink-0 font-mono text-[10px] text-slate-400">
                              {lesson.steps.length} notes · ~{totalSec}s
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
