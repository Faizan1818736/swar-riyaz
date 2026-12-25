import React, { useEffect, useRef, useState } from 'react';
import { Mic, Check, Sparkles, RotateCcw } from 'lucide-react';
import type { PitchSample } from '../types';
import {
  frequencyToMidi,
  midiToFrequency,
  midiToNoteName,
  suggestIdealSaMidi,
} from '../music/swaras';
import { useApp } from '../context/AppContext';

type RangePhase = 'idle' | 'low' | 'high' | 'done';

interface RangeResult {
  lowFreq: number;
  highFreq: number;
  recommendedMidi: number;
  rangeSemitones: number;
  voiceHint: string;
}

const PHASE_DURATION_MS = 5000; // 5s low + 5s high = 10s total guided test

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export const RangeFinder: React.FC = () => {
  const { settings, micStatus, startMic, updateSettings, subscribePitch, playReferenceNote } =
    useApp();
  const classical = settings.showClassicalTerms;

  const [phase, setPhase] = useState<RangePhase>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [liveHz, setLiveHz] = useState<number | null>(null);
  const [result, setResult] = useState<RangeResult | null>(null);
  const [applied, setApplied] = useState(false);

  const phaseRef = useRef<RangePhase>('idle');
  phaseRef.current = phase;
  const lowSamplesRef = useRef<number[]>([]);
  const highSamplesRef = useRef<number[]>([]);

  // Collect voiced samples with high clarity during each 5-second stage
  useEffect(() => {
    let lastUi = 0;
    return subscribePitch((sample: PitchSample) => {
      const p = phaseRef.current;
      if (p !== 'low' && p !== 'high') return;

      if (sample.frequency !== null && sample.clarity >= 0.78) {
        if (p === 'low') lowSamplesRef.current.push(sample.frequency);
        if (p === 'high') highSamplesRef.current.push(sample.frequency);
      }

      if (sample.time - lastUi > 70) {
        lastUi = sample.time;
        setLiveHz(sample.frequency);
      }
    });
  }, [subscribePitch]);

  // 10-second timer state machine
  useEffect(() => {
    if (phase !== 'low' && phase !== 'high') return;

    const start = performance.now();
    const id = window.setInterval(() => {
      const e = performance.now() - start;
      setElapsedMs(Math.min(PHASE_DURATION_MS, e));

      if (e >= PHASE_DURATION_MS) {
        window.clearInterval(id);
        if (phase === 'low') {
          setElapsedMs(0);
          setPhase('high');
        } else {
          // Compute trimmed low & high notes
          const lows = [...lowSamplesRef.current].sort((a, b) => a - b);
          const highs = [...highSamplesRef.current].sort((a, b) => a - b);

          if (lows.length >= 5 && highs.length >= 5) {
            const lowFreq = percentile(lows, 0.15);
            const highFreq = percentile(highs, 0.85);
            const rec = suggestIdealSaMidi(lowFreq, highFreq);
            setResult({
              lowFreq,
              highFreq,
              ...rec,
            });
          } else {
            setResult(null);
          }
          setPhase('done');
          setLiveHz(null);
        }
      }
    }, 50);

    return () => window.clearInterval(id);
  }, [phase]);

  const beginTest = async () => {
    setResult(null);
    setApplied(false);
    setElapsedMs(0);
    lowSamplesRef.current = [];
    highSamplesRef.current = [];

    if (micStatus !== 'active') {
      const ok = await startMic();
      if (!ok) return;
    }
    setPhase('low');
  };

  const applyRecommendedSa = async () => {
    if (!result) return;
    updateSettings({ rootSaMidi: result.recommendedMidi });
    setApplied(true);
    await playReferenceNote(midiToFrequency(result.recommendedMidi), 1.2, { ignoreMute: true });
  };

  const totalProgress =
    phase === 'low'
      ? (elapsedMs / PHASE_DURATION_MS) * 50
      : phase === 'high'
      ? 50 + (elapsedMs / PHASE_DURATION_MS) * 50
      : phase === 'done'
      ? 100
      : 0;

  return (
    <div className="studio-card rounded-2xl p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-base font-bold text-slate-100">
            <Sparkles className="h-4 w-4 text-[#7DD3FC]" />
            Quick Range Finder (10s)
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Sing your lowest comfortable note for 5s, then your highest comfortable note for 5s to
            get a personalized{' '}
            <span className="font-semibold text-[#7DD3FC]">{classical ? 'root Sa' : 'key'}</span>.
          </p>
        </div>
      </div>

      {/* Progress Track */}
      {phase !== 'idle' && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-[#7DD3FC]">
              {phase === 'low'
                ? 'Step 1/2: Sing your LOWEST comfortable note (“Aaa…”)'
                : phase === 'high'
                ? 'Step 2/2: Sing your HIGHEST comfortable note (“Aaa…”)'
                : 'Analysis complete'}
            </span>
            <span className="font-mono text-slate-400">
              {phase === 'done'
                ? '10s'
                : `${Math.ceil((PHASE_DURATION_MS - elapsedMs) / 1000)}s`}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[#05080F] ring-1 ring-[#1C2B45]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#38BDF8] to-[#34D399] transition-[width] duration-75"
              style={{ width: `${totalProgress}%` }}
            />
          </div>
          {(phase === 'low' || phase === 'high') && (
            <p className="mt-2 font-mono text-xs text-slate-300">
              Live pitch:{' '}
              {liveHz !== null ? (
                <span className="text-[#34D399]">
                  {midiToNoteName(Math.round(frequencyToMidi(liveHz)))} ({liveHz.toFixed(1)} Hz)
                </span>
              ) : (
                <span className="text-slate-500">Listening… sing steadily</span>
              )}
            </p>
          )}
        </div>
      )}

      {/* Results Card */}
      {phase === 'done' && (
        <div className="mt-4 rounded-xl border border-[#1C2B45] bg-[#05080F]/85 p-3.5">
          {result ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="grid grid-cols-3 gap-3 text-center sm:text-left">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-400">Lowest</p>
                  <p className="font-mono text-sm font-semibold text-slate-100">
                    {midiToNoteName(Math.round(frequencyToMidi(result.lowFreq)))}
                  </p>
                  <p className="font-mono text-[10px] text-slate-500">
                    {result.lowFreq.toFixed(0)} Hz
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-400">Highest</p>
                  <p className="font-mono text-sm font-semibold text-slate-100">
                    {midiToNoteName(Math.round(frequencyToMidi(result.highFreq)))}
                  </p>
                  <p className="font-mono text-[10px] text-slate-500">
                    {result.highFreq.toFixed(0)} Hz
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-400">
                    {classical ? 'Suggested Sa' : 'Suggested Key'}
                  </p>
                  <p className="font-mono text-base font-bold text-[#7DD3FC]">
                    {midiToNoteName(result.recommendedMidi)}
                  </p>
                  <p className="text-[10px] text-slate-400">{result.rangeSemitones} st span</p>
                </div>
              </div>

              <div className="flex flex-col gap-1.5 sm:items-end">
                <p className="text-[11px] text-slate-400">{result.voiceHint}</p>
                <button
                  type="button"
                  onClick={() => void applyRecommendedSa()}
                  className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition ${
                    applied
                      ? 'bg-[#34D399]/20 text-[#34D399] ring-1 ring-[#34D399]/40'
                      : 'bg-[#38BDF8] text-[#05080F] hover:bg-[#7DD3FC]'
                  }`}
                >
                  {applied ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Applied {midiToNoteName(result.recommendedMidi)}
                    </>
                  ) : (
                    `Use ${midiToNoteName(result.recommendedMidi)} as ${classical ? 'Sa' : 'Key'}`
                  )}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#F87171]">
              Not enough clear vocal audio was captured. Try raising Mic Sensitivity slightly and
              singing steadily in a quiet room.
            </p>
          )}
        </div>
      )}

      {/* CTA Button */}
      <div className="mt-4">
        <button
          type="button"
          onClick={() => void beginTest()}
          disabled={phase === 'low' || phase === 'high'}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-4 text-xs font-semibold text-[#7DD3FC] transition hover:bg-[#38BDF8]/25 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {phase === 'done' ? (
            <>
              <RotateCcw className="h-3.5 w-3.5" />
              Run Calibration Again
            </>
          ) : phase === 'low' || phase === 'high' ? (
            <>
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#38BDF8]" />
              Recording…
            </>
          ) : (
            <>
              <Mic className="h-3.5 w-3.5" />
              Start 10s Range Test
            </>
          )}
        </button>
      </div>
    </div>
  );
};
