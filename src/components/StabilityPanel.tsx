import React, { useEffect, useRef, useState } from 'react';
import { Activity, Trophy, Wind } from 'lucide-react';
import type { PitchSample } from '../types';
import { useApp } from '../context/AppContext';

const SILENCE_RESET_MS = 280;

export const StabilityPanel: React.FC = () => {
  const {
    settings,
    subscribePitch,
    bestBreathHoldSec,
    updateBestBreathHold,
    micStatus,
  } = useApp();
  const classical = settings.showClassicalTerms;

  const [enabled, setEnabled] = useState(false);
  const [holdSec, setHoldSec] = useState(0);
  const [stabilityScore, setStabilityScore] = useState<number | null>(null);
  const [activeNoteName, setActiveNoteName] = useState<string>('—');

  const holdStartRef = useRef<number | null>(null);
  const lastVoicedRef = useRef<number>(0);
  const centsWindowRef = useRef<Array<{ t: number; centsFromSa: number }>>([]);
  const bestRef = useRef(bestBreathHoldSec);
  bestRef.current = bestBreathHoldSec;

  useEffect(() => {
    if (!enabled) {
      holdStartRef.current = null;
      centsWindowRef.current = [];
      setHoldSec(0);
      setStabilityScore(null);
      setActiveNoteName('—');
      return;
    }

    let lastUi = 0;

    return subscribePitch((sample: PitchSample) => {
      const now = sample.time;

      if (sample.frequency === null || sample.semitonesFromSa === null) {
        if (holdStartRef.current !== null && now - lastVoicedRef.current > SILENCE_RESET_MS) {
          holdStartRef.current = null;
          centsWindowRef.current = [];
          if (now - lastUi > 60) {
            lastUi = now;
            setHoldSec(0);
            setStabilityScore(null);
            setActiveNoteName('—');
          }
        }
        return;
      }

      lastVoicedRef.current = now;
      if (holdStartRef.current === null) {
        holdStartRef.current = now;
        centsWindowRef.current = [];
      }

      const elapsed = (now - holdStartRef.current) / 1000;
      if (elapsed > bestRef.current && elapsed >= 1.0) {
        updateBestBreathHold(elapsed);
      }

      const centsFromSa = sample.semitonesFromSa * 100;
      const win = centsWindowRef.current;
      win.push({ t: now, centsFromSa });
      const cutoff = now - 2200;
      while (win.length > 0 && win[0].t < cutoff) {
        win.shift();
      }

      if (now - lastUi > 75) {
        lastUi = now;
        setHoldSec(elapsed);
        setActiveNoteName(sample.nearestSwara?.displayShort ?? '—');

        if (win.length >= 8) {
          const mean = win.reduce((s, p) => s + p.centsFromSa, 0) / win.length;
          const variance =
            win.reduce((s, p) => s + (p.centsFromSa - mean) ** 2, 0) / win.length;
          const stdDev = Math.sqrt(variance);
          const score = Math.round(Math.max(0, Math.min(100, 100 - stdDev * 1.9)));
          setStabilityScore(score);
        } else {
          setStabilityScore(null);
        }
      }
    });
  }, [enabled, subscribePitch, updateBestBreathHold]);

  return (
    <div className="glass-card rounded-2xl p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]">
            <Wind className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              {classical ? 'Kharaj & Stability Mode' : 'Low Range & Stability Mode'}
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Breath hold timer &amp; live cents variance
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          onClick={() => setEnabled((v) => !v)}
          className={`relative h-6.5 w-11 shrink-0 rounded-full transition ${
            enabled ? 'bg-[var(--accent-primary)]' : 'bg-white/[0.14]'
          }`}
        >
          <span
            className={`absolute top-0.5 h-5.5 w-5.5 rounded-full bg-white shadow transition-transform ${
              enabled ? 'left-5' : 'left-0.5'
            }`}
          />
        </button>
      </div>

      {enabled && (
        <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] pt-3.5">
          <div className="rounded-xl bg-black/35 px-3 py-2.5 ring-1 ring-[var(--border-subtle)]">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
              Breath Hold
            </p>
            <p className="tabular-nums mt-0.5 font-mono text-lg font-bold text-[var(--accent-secondary)]">
              {holdSec.toFixed(1)}s
            </p>
            <p className="text-[10px] text-[var(--text-muted)]">
              {micStatus === 'active' ? `Note: ${activeNoteName}` : 'Mic paused'}
            </p>
          </div>

          <div className="rounded-xl bg-black/35 px-3 py-2.5 ring-1 ring-[var(--border-subtle)]">
            <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
              <Trophy className="h-3 w-3 text-[var(--accent-primary)]" />
              Best
            </p>
            <p className="tabular-nums mt-0.5 font-mono text-lg font-bold text-[var(--text-primary)]">
              {bestBreathHoldSec.toFixed(1)}s
            </p>
            <p className="text-[10px] text-[var(--text-muted)]">Saved locally</p>
          </div>

          <div className="rounded-xl bg-black/35 px-3 py-2.5 ring-1 ring-[var(--border-subtle)]">
            <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
              <Activity className="h-3 w-3 text-[var(--brick-hit)]" />
              Stability
            </p>
            <p
              className={`tabular-nums mt-0.5 font-mono text-lg font-bold ${
                stabilityScore === null
                  ? 'text-[var(--text-muted)]'
                  : stabilityScore >= 82
                  ? 'text-[var(--brick-hit)]'
                  : stabilityScore >= 60
                  ? 'text-[var(--pitch-close)]'
                  : 'text-[var(--brick-miss)]'
              }`}
            >
              {stabilityScore !== null ? `${stabilityScore}%` : '—'}
            </p>
            <p className="text-[10px] text-[var(--text-muted)]">
              {stabilityScore === null
                ? 'Hold steady'
                : stabilityScore >= 82
                ? 'Rock solid'
                : 'Gentle wobble'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
