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
          <h1 className="font-display text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
            Vocal Course
          </h1>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            6 chapters · 20 interactive hold-and-lock lessons tuned to your{' '}
            {classical ? 'Sa' : 'key'}.
          </p>
        </div>

        <div className="glass-pill flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs">
          <Trophy className="h-3.5 w-3.5 text-[var(--accent-secondary)]" />
          <span className="tabular-nums font-mono font-semibold text-[var(--text-primary)]">
            {doneCount} / {totalCount}
          </span>
          <span className="text-[var(--text-secondary)]">done</span>
        </div>
      </div>

      {/* Overall progress bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface)] ring-1 ring-[var(--border-subtle)]">
        <div
          className="h-full rounded-full transition-[width] duration-300"
          style={{
            width: `${overallPct}%`,
            background: 'linear-gradient(90deg, var(--accent-primary), var(--brick-hit))',
          }}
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
          className="glass-card group flex flex-col gap-3 rounded-2xl border-[var(--accent-primary)]/35 p-4 text-left transition hover:border-[var(--accent-primary)]/60 active:scale-[0.99] sm:flex-row sm:items-center sm:justify-between"
          style={{
            background:
              'linear-gradient(120deg, var(--accent-primary-soft) 0%, rgba(18, 18, 24, 0.62) 55%)',
          }}
        >
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--accent-secondary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-primary)]" />
              Continue · Chapter {continueLesson.chapter} · Lesson {continueLesson.number}
            </span>
            <h2 className="mt-1 font-display text-lg font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-secondary)]">
              {localizeClassicalText(continueLesson.title, classical)}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {localizeClassicalText(continueLesson.goalText, classical)}
            </p>
          </div>
          <span className="btn-studio-primary inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold transition">
            <Play className="h-3.5 w-3.5 fill-current" />
            Continue
          </span>
        </button>
      ) : (
        <div className="glass-card flex items-center gap-3 rounded-2xl border-[var(--brick-hit)]/35 bg-[var(--brick-hit)]/10 p-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--brick-hit)]/20 text-[var(--brick-hit)]">
            <Trophy className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-[var(--brick-hit)]">
              All 20 Lessons Completed!
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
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
            <div key={chapter.id} className="glass-card overflow-hidden rounded-2xl">
              <button
                type="button"
                onClick={() => toggleChapter(chapter.id)}
                aria-expanded={isOpen}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-white/[0.025]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-sm font-bold text-[var(--text-primary)] sm:text-base">
                      {localizeClassicalText(chapter.title, classical)}
                    </h2>
                    <span
                      className={`tabular-nums rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ring-1 ${
                        isCompleteChapter
                          ? 'bg-[var(--brick-hit)]/15 text-[var(--brick-hit)] ring-[var(--brick-hit)]/35'
                          : 'glass-pill text-[var(--text-secondary)] ring-[var(--border-subtle)]'
                      }`}
                    >
                      {chapterDone} / {lessons.length} done
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    {localizeClassicalText(chapter.subtitle, classical)}
                  </p>
                  <div className="mt-2 h-1 w-full max-w-xs overflow-hidden rounded-full bg-black/45">
                    <div
                      className={`h-full rounded-full transition-[width] duration-300 ${
                        isCompleteChapter ? 'bg-[var(--brick-hit)]' : 'bg-[var(--accent-primary)]'
                      }`}
                      style={{ width: `${chapterPct}%` }}
                    />
                  </div>
                </div>
                {isOpen ? (
                  <ChevronUp className="h-4.5 w-4.5 shrink-0 text-[var(--text-secondary)]" />
                ) : (
                  <ChevronDown className="h-4.5 w-4.5 shrink-0 text-[var(--text-secondary)]" />
                )}
              </button>

              {isOpen && (
                <div className="border-t border-[var(--border-subtle)] bg-black/30 p-3">
                  {chapter.note && (
                    <div className="mb-2.5 flex items-start gap-2 rounded-xl border border-[var(--accent-primary)]/25 bg-[var(--accent-primary-soft)] px-3 py-2 text-[11px] text-[var(--accent-secondary)]">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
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
                              ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary-soft)] hover:border-[var(--accent-primary)]/75'
                              : isDone
                              ? 'border-[var(--brick-hit)]/25 bg-[var(--brick-hit)]/[0.06] hover:border-[var(--brick-hit)]/45'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 hover:border-[var(--accent-primary)]/40'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5">
                              <span
                                className={`tabular-nums flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold ${
                                  isDone
                                    ? 'bg-[var(--brick-hit)]/20 text-[var(--brick-hit)]'
                                    : isNext
                                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                                    : 'bg-[var(--bg-base)]/80 text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)]'
                                }`}
                              >
                                {isDone ? (
                                  <CheckCircle2 className="h-4 w-4" />
                                ) : (
                                  lesson.number
                                )}
                              </span>
                              <div>
                                <h3 className="font-display text-sm font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-secondary)]">
                                  {localizeClassicalText(lesson.title, classical)}
                                </h3>
                                <p className="mt-0.5 text-[11px] leading-snug text-[var(--text-secondary)]">
                                  {localizeClassicalText(lesson.goalText, classical)}
                                </p>
                              </div>
                            </div>
                            <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[var(--text-muted)] transition group-hover:translate-x-0.5 group-hover:text-[var(--accent-secondary)]" />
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
                                    className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md bg-[var(--bg-base)]/75 px-1.5 text-[10px] font-semibold text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)]"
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
                                <span className="pl-0.5 text-[10px] text-[var(--text-muted)]">
                                  +{lesson.steps.length - 6}
                                </span>
                              )}
                            </div>

                            <span className="tabular-nums shrink-0 font-mono text-[10px] text-[var(--text-secondary)]">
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
