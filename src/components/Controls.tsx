import React from 'react';
import {
  Mic,
  MicOff,
  Play,
  Square,
  Volume2,
  Trash2,
  Bell,
} from 'lucide-react';
import {
  ALL_SA_OPTIONS,
  QUICK_SA_PRESETS,
  midiToNoteName,
} from '../music/swaras';
import { useApp } from '../context/AppContext';

export const Controls: React.FC = () => {
  const {
    settings,
    updateSettings,
    saFreq,
    micStatus,
    toggleMic,
    tanpuraPlaying,
    toggleTanpura,
    playReferenceNote,
    clearPitchHistory,
  } = useApp();

  const currentSaLabel = midiToNoteName(settings.rootSaMidi);

  return (
    <div className="grid gap-3 md:grid-cols-2">
      {/* Tanpura & Mic Card */}
      <div className="studio-card rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Studio Audio
            </h2>
            <p className="mt-0.5 font-mono text-xs text-slate-500">
              Sa = {currentSaLabel} ({saFreq.toFixed(1)} Hz)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void playReferenceNote(saFreq, 1.1, { ignoreMute: true })}
              title="Play reference Sa"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-slate-800/70 px-3 text-xs font-medium text-amber-300 transition hover:bg-slate-700/80 active:scale-[0.97]"
            >
              <Bell className="h-3.5 w-3.5" />
              Sa Tone
            </button>
            <button
              type="button"
              onClick={clearPitchHistory}
              title="Clear graph"
              aria-label="Clear pitch graph"
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-white/[0.08] bg-slate-800/70 text-slate-400 transition hover:bg-slate-700/80 hover:text-slate-200 active:scale-[0.97]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Primary Action Buttons */}
        <div className="mt-3.5 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            id="btn-toggle-mic"
            onClick={() => void toggleMic()}
            className={`inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition active:scale-[0.98] ${
              micStatus === 'active'
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-500/20'
                : 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20 hover:bg-amber-400'
            }`}
          >
            {micStatus === 'active' ? (
              <>
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                <Mic className="h-4 w-4" />
                Mic Live
              </>
            ) : (
              <>
                <MicOff className="h-4 w-4" />
                Start Mic
              </>
            )}
          </button>

          <button
            type="button"
            id="btn-toggle-tanpura"
            onClick={() => void toggleTanpura()}
            className={`inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition active:scale-[0.98] ${
              tanpuraPlaying
                ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/45 hover:bg-amber-500/20'
                : 'bg-slate-800 text-slate-100 ring-1 ring-white/[0.08] hover:bg-slate-700/90'
            }`}
          >
            {tanpuraPlaying ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop Tanpura
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                Tanpura
              </>
            )}
          </button>
        </div>

        {/* Tanpura Pattern & Volume */}
        <div className="mt-4 flex flex-col gap-3 border-t border-white/[0.06] pt-3.5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-400">Drone Tuning</span>
              <div className="inline-flex rounded-lg bg-slate-900/90 p-0.5 ring-1 ring-white/[0.07]">
                {(['sa-pa-sa', 'sa-ma-sa'] as const).map((pattern) => (
                  <button
                    key={pattern}
                    type="button"
                    onClick={() => updateSettings({ tanpuraPattern: pattern })}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      settings.tanpuraPattern === pattern
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {pattern === 'sa-pa-sa' ? 'Sa–Pa–Sa' : 'Sa–Ma–Sa'}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-[10.5px] leading-snug text-slate-500">
              Steady anchor drone (root + 5th or 4th — not the full scale)
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Volume2 className="h-4 w-4 shrink-0 text-slate-400" />
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={settings.tanpuraVolume}
              onChange={(e) => updateSettings({ tanpuraVolume: parseFloat(e.target.value) })}
              aria-label="Tanpura volume"
              className="studio-slider flex-1"
            />
            <span className="w-9 text-right font-mono text-xs text-slate-400">
              {Math.round(settings.tanpuraVolume * 100)}%
            </span>
          </div>
        </div>
      </div>

      {/* Scale (Sa) & Swara Filter Card */}
      <div className="studio-card rounded-2xl p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Scale &amp; Swaras
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {settings.tuningSystem === 'just' ? 'Just Intonation' : 'Equal Temperament'}
            </p>
          </div>
          <select
            id="select-root-sa"
            aria-label="Select root Sa pitch"
            value={settings.rootSaMidi}
            onChange={(e) => updateSettings({ rootSaMidi: Number(e.target.value) })}
            className="min-h-[38px] rounded-xl border border-white/[0.1] bg-slate-900 px-3 font-mono text-xs font-semibold text-amber-300 outline-none focus:border-amber-500/60"
          >
            {ALL_SA_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.midi} className="bg-slate-900 text-slate-100">
                {opt.label} · {opt.frequency.toFixed(0)} Hz{opt.hint ? ` (${opt.hint})` : ''}
              </option>
            ))}
          </select>
        </div>

        {/* Quick Sa Presets */}
        <div className="mt-3 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
          {QUICK_SA_PRESETS.map((preset) => {
            const active = settings.rootSaMidi === preset.midi;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => updateSettings({ rootSaMidi: preset.midi })}
                className={`flex min-h-[42px] flex-col items-center justify-center rounded-xl border px-1.5 py-1 transition active:scale-[0.97] ${
                  active
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                    : 'border-white/[0.07] bg-slate-900/60 text-slate-300 hover:border-white/[0.14] hover:bg-slate-800/70'
                }`}
              >
                <span className="font-mono text-xs font-semibold">{preset.label}</span>
                {preset.hint && (
                  <span className="text-[9px] leading-tight text-slate-400">{preset.hint}</span>
                )}
              </button>
            );
          })}
        </div>

        {/* Swara Display Mode Toggle */}
        <div className="mt-4 flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3.5">
          <span className="text-xs font-medium text-slate-400">Graph Grid</span>
          <div className="inline-flex rounded-lg bg-slate-900/90 p-0.5 ring-1 ring-white/[0.07]">
            <button
              type="button"
              onClick={() => updateSettings({ scaleMode: 'all12' })}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                settings.scaleMode === 'all12'
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              All 12 Swaras
            </button>
            <button
              type="button"
              onClick={() => updateSettings({ scaleMode: 'shuddha' })}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                settings.scaleMode === 'shuddha'
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Shuddha Only
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
