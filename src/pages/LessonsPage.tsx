import React, { useState } from 'react';
import { ChevronRight, Music2, Trophy, Clock } from 'lucide-react';
import { LESSONS } from '../music/lessons';
import { SWARAS } from '../music/swaras';
import type { LessonDefinition } from '../types';
import { useApp } from '../context/AppContext';
import { LessonPlayer } from '../components/LessonPlayer';
import { SwaraGlyph } from '../components/SwaraGlyph';

export const LessonsPage: React.FC = () => {
  const { lessonBestScores } = useApp();
  const [selectedLesson, setSelectedLesson] = useState<LessonDefinition | null>(null);

  if (selectedLesson) {
    return (
      <LessonPlayer
        lesson={selectedLesson}
        onBack={() => setSelectedLesson(null)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="font-display text-xl font-bold tracking-tight text-slate-100 sm:text-2xl">
          Guided Lessons
        </h1>
        <p className="mt-0.5 text-xs text-slate-400">
          Structured Hindustani vocal exercises with scrolling target notes, harmonium guide, and
          instant accuracy scoring.
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {LESSONS.map((lesson, idx) => {
          const best = lessonBestScores[lesson.id];
          const totalBeats = lesson.notes.reduce((sum, n) => sum + n.beats, 0);
          const estSeconds = Math.round(((totalBeats + 4) * 60) / lesson.defaultBpm);

          const diffBadge =
            lesson.difficulty === 'Beginner'
              ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/25'
              : lesson.difficulty === 'Intermediate'
              ? 'bg-amber-500/15 text-amber-300 ring-amber-500/25'
              : 'bg-rose-500/15 text-rose-300 ring-rose-500/25';

          return (
            <button
              key={lesson.id}
              type="button"
              onClick={() => setSelectedLesson(lesson)}
              className="studio-card group flex flex-col justify-between gap-3 rounded-2xl p-4 text-left transition hover:border-amber-500/35 hover:bg-slate-800/40 active:scale-[0.99]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 font-display text-sm font-bold text-amber-300 ring-1 ring-amber-500/25">
                    {idx + 1}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-base font-bold text-slate-100 group-hover:text-amber-200">
                        {lesson.title}
                      </h2>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${diffBadge}`}
                      >
                        {lesson.difficulty}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs font-medium text-amber-400/90">
                      {lesson.subtitle}
                    </p>
                  </div>
                </div>
                <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-amber-300" />
              </div>

              <p className="text-xs leading-relaxed text-slate-400">{lesson.description}</p>

              {/* Preview swara chips */}
              <div className="flex items-center gap-1 overflow-hidden">
                {lesson.notes.slice(0, 8).map((n, i) => (
                  <span
                    key={`${lesson.id}-${i}`}
                    className="flex h-6 min-w-[24px] items-center justify-center rounded-md bg-slate-900/90 px-1.5 text-[11px] font-semibold text-slate-300 ring-1 ring-white/[0.06]"
                  >
                    <SwaraGlyph short={SWARAS[n.semitone].short} octave={n.octave} />
                  </span>
                ))}
                {lesson.notes.length > 8 && (
                  <span className="pl-1 text-[10px] text-slate-500">
                    +{lesson.notes.length - 8}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-[11px] text-slate-400">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <Music2 className="h-3.5 w-3.5 text-slate-500" />
                    {lesson.defaultBpm} BPM
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-slate-500" />~{estSeconds}s
                  </span>
                </div>
                {best !== undefined ? (
                  <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-400">
                    <Trophy className="h-3 w-3" />
                    Best {best}%
                  </span>
                ) : (
                  <span className="text-slate-500">Not tried yet</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
