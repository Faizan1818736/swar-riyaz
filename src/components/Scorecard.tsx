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
      ? 'text-[var(--brick-hit)]'
      : score.overallScore >= 60
      ? 'text-[var(--pitch-close)]'
      : 'text-[var(--brick-miss)]';

  const topWeak = score.weakestNotes[0] ?? null;

  return (
    <div className="glass-modal rounded-2xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/30">
            <Award className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--accent-secondary)]">
              Take Scorecard
            </p>
            <h3 className="font-display text-lg font-bold text-[var(--text-primary)]">
              {score.title}
            </h3>
            <p className="text-[11px] text-[var(--text-secondary)]">{score.tuningBiasLabel}</p>
          </div>
        </div>

        <div className="text-right">
          <p className={`tabular-nums font-display text-3xl font-bold leading-none ${gradeColor}`}>
            {score.overallScore}
            <span className="text-sm font-medium text-[var(--text-muted)]">/100</span>
          </p>
          {score.trendDelta !== null && (
            <p
              className={`tabular-nums mt-1 inline-flex items-center gap-1 text-[11px] font-semibold ${
                score.trendDelta >= 0 ? 'text-[var(--brick-hit)]' : 'text-[var(--brick-miss)]'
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
        <div className="rounded-xl bg-black/35 px-3 py-2.5 ring-1 ring-[var(--border-subtle)]">
          <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
            <Target className="h-3 w-3 text-[var(--brick-hit)]" />
            On Pitch
          </p>
          <p className="tabular-nums mt-0.5 font-mono text-lg font-bold text-[var(--brick-hit)]">
            {score.onPitchPercent}%
          </p>
          <p className="text-[10px] text-[var(--text-muted)]">within ±28¢</p>
        </div>

        <div className="rounded-xl bg-black/35 px-3 py-2.5 ring-1 ring-[var(--border-subtle)]">
          <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
            <Activity className="h-3 w-3 text-[var(--accent-secondary)]" />
            Stability
          </p>
          <p className="tabular-nums mt-0.5 font-mono text-lg font-bold text-[var(--accent-secondary)]">
            {score.stabilityScore}
          </p>
          <p className="text-[10px] text-[var(--text-muted)]">0–100 steady</p>
        </div>

        <div className="rounded-xl bg-black/35 px-3 py-2.5 ring-1 ring-[var(--border-subtle)]">
          <p className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
            Tuning Bias
          </p>
          <p className="tabular-nums mt-0.5 font-mono text-lg font-bold text-[var(--text-primary)]">
            {score.tuningBiasCents >= 0 ? '+' : ''}
            {score.tuningBiasCents}¢
          </p>
          <p className="text-[10px] text-[var(--text-muted)]">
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
        <div className="mt-3.5 rounded-xl border border-[var(--border-subtle)] bg-black/30 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              <AlertTriangle className="h-3.5 w-3.5 text-[var(--pitch-close)]" />
              Weakest Notes
            </p>
            {topWeak && onFixWeakNote && (
              <button
                type="button"
                id="btn-fix-weak-note"
                onClick={() => onFixWeakNote(topWeak)}
                className="btn-studio-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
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
                className="glass-pill flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition hover:border-[var(--accent-primary)]/50 disabled:cursor-default"
              >
                <span className="font-mono text-xs font-bold text-[var(--text-primary)]">
                  {classical ? `${n.swaraShort} · ${n.westernNote}` : n.westernNote}
                </span>
                <span
                  className={`tabular-nums font-mono text-xs font-semibold ${
                    n.accuracyPct >= 75
                      ? 'text-[var(--brick-hit)]'
                      : n.accuracyPct >= 45
                      ? 'text-[var(--pitch-close)]'
                      : 'text-[var(--brick-miss)]'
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
            className="btn-studio-secondary inline-flex min-h-[38px] items-center rounded-xl px-3.5 text-xs font-semibold"
          >
            Dismiss
          </button>
        )}
        {onReplay && (
          <button
            type="button"
            onClick={onReplay}
            className="btn-studio-secondary inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry Take
          </button>
        )}
        {onNext && (
          <button
            type="button"
            onClick={onNext}
            className="btn-studio-primary inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold"
          >
            {nextLabel}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
