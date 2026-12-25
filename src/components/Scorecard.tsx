import React from 'react';
import {
  Activity,
  Award,
  ArrowRight,
  RotateCcw,
  Target,
  TrendingDown,
  TrendingUp,
  AlertTriangle,
} from 'lucide-react';
import type { VocalTakeScore, WeakNoteEntry } from '../services/vocalScoring';
import { useApp } from '../context/AppContext';

interface ScorecardProps {
  score: VocalTakeScore;
  onReplay?: () => void;
  onNext?: () => void;
  nextLabel?: string;
  onFixWeakNote?: (note: WeakNoteEntry) => void;
  onClose?: () => void;
}

export const Scorecard: React.FC<ScorecardProps> = ({
  score,
  onReplay,
  onNext,
  nextLabel = 'Next Lesson',
  onFixWeakNote,
  onClose,
}) => {
  const { settings } = useApp();
  const classical = settings.showClassicalTerms;

  const gradeColor =
    score.overallScore >= 82
      ? 'text-[#34D399]'
      : score.overallScore >= 60
      ? 'text-[#FBBF24]'
      : 'text-[#E05252]';

  const topWeak = score.weakestNotes[0] ?? null;

  return (
    <div className="studio-card rounded-2xl border-[#38BDF8]/35 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#38BDF8]/15 text-[#7DD3FC] ring-1 ring-[#38BDF8]/35">
            <Award className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#7DD3FC]">
              Take Scorecard
            </p>
            <h3 className="font-display text-lg font-bold text-slate-100">{score.title}</h3>
            <p className="text-[11px] text-slate-400">{score.tuningBiasLabel}</p>
          </div>
        </div>

        <div className="text-right">
          <p className={`font-display text-3xl font-bold leading-none ${gradeColor}`}>
            {score.overallScore}
            <span className="text-sm font-medium text-slate-500">/100</span>
          </p>
          {score.trendDelta !== null && (
            <p
              className={`mt-1 inline-flex items-center gap-1 text-[11px] font-semibold ${
                score.trendDelta >= 0 ? 'text-[#34D399]' : 'text-[#E05252]'
              }`}
            >
              {score.trendDelta >= 0 ? (
                <TrendingUp className="h-3 w-3" />
              ) : (
                <TrendingDown className="h-3 w-3" />
              )}
              {score.trendDelta >= 0 ? '+' : ''}
              {score.trendDelta} vs prev
            </p>
          )}
        </div>
      </div>

      {/* Metrics Strip */}
      <div className="mt-4 grid grid-cols-3 gap-2">
        <div className="rounded-xl bg-[#05080F]/90 px-3 py-2.5 ring-1 ring-[#1C2B45]">
          <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-400">
            <Target className="h-3 w-3 text-[#34D399]" />
            On Pitch
          </p>
          <p className="mt-0.5 font-mono text-lg font-bold text-[#34D399]">
            {score.onPitchPercent}%
          </p>
          <p className="text-[10px] text-slate-500">within ±28¢</p>
        </div>

        <div className="rounded-xl bg-[#05080F]/90 px-3 py-2.5 ring-1 ring-[#1C2B45]">
          <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-400">
            <Activity className="h-3 w-3 text-[#7DD3FC]" />
            Stability
          </p>
          <p className="mt-0.5 font-mono text-lg font-bold text-[#7DD3FC]">
            {score.stabilityScore}
          </p>
          <p className="text-[10px] text-slate-500">0–100 steady</p>
        </div>

        <div className="rounded-xl bg-[#05080F]/90 px-3 py-2.5 ring-1 ring-[#1C2B45]">
          <p className="text-[10px] uppercase tracking-wider text-slate-400">Tuning Bias</p>
          <p className="mt-0.5 font-mono text-lg font-bold text-slate-100">
            {score.tuningBiasCents >= 0 ? '+' : ''}
            {score.tuningBiasCents}¢
          </p>
          <p className="text-[10px] text-slate-500">
            {Math.abs(score.tuningBiasCents) <= 2
              ? 'Centered'
              : score.tuningBiasCents < 0
              ? 'Tends flat'
              : 'Tends sharp'}
          </p>
        </div>
      </div>

      {/* Weakest 3 Notes */}
      {score.weakestNotes.length > 0 && (
        <div className="mt-3.5 rounded-xl border border-[#1C2B45] bg-[#05080F]/75 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              <AlertTriangle className="h-3.5 w-3.5 text-[#FBBF24]" />
              Weakest Notes
            </p>
            {topWeak && onFixWeakNote && (
              <button
                type="button"
                id="btn-fix-weak-note"
                onClick={() => onFixWeakNote(topWeak)}
                className="inline-flex items-center gap-1 rounded-lg bg-[#38BDF8] px-2.5 py-1 text-[11px] font-semibold text-[#05080F] transition hover:bg-[#7DD3FC]"
              >
                Fix Weak Note →
              </button>
            )}
          </div>
          <div className="mt-2 grid gap-1.5 sm:grid-cols-3">
            {score.weakestNotes.map((n) => (
              <button
                key={n.midi}
                type="button"
                disabled={!onFixWeakNote}
                onClick={() => onFixWeakNote?.(n)}
                className="flex items-center justify-between rounded-lg bg-[#0D1524] px-2.5 py-1.5 text-left ring-1 ring-[#1C2B45] transition hover:border-[#38BDF8]/50 disabled:cursor-default"
              >
                <span className="font-mono text-xs font-bold text-slate-100">
                  {classical ? `${n.swaraShort} · ${n.westernNote}` : n.westernNote}
                </span>
                <span
                  className={`font-mono text-xs font-semibold ${
                    n.accuracyPct >= 75
                      ? 'text-[#34D399]'
                      : n.accuracyPct >= 45
                      ? 'text-[#FBBF24]'
                      : 'text-[#E05252]'
                  }`}
                >
                  {n.accuracyPct}%
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[38px] items-center rounded-xl border border-[#1C2B45] bg-[#05080F] px-3.5 text-xs font-semibold text-slate-300 transition hover:text-white"
          >
            Dismiss
          </button>
        )}
        {onReplay && (
          <button
            type="button"
            onClick={onReplay}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#1C2B45] bg-[#05080F] px-3.5 text-xs font-semibold text-slate-200 transition hover:border-[#38BDF8]/40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry Take
          </button>
        )}
        {onNext && (
          <button
            type="button"
            onClick={onNext}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#34D399] px-4 text-xs font-semibold text-[#05080F] transition hover:bg-emerald-300"
          >
            {nextLabel}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
