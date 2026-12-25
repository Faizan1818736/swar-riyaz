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

  const classical = settings.showClassicalTerms;
  const currentSaLabel = midiToNoteName(settings.rootSaMidi);

  return (
    <div className="grid gap-3 md:grid-cols-2">
      {/* Background Drone & Mic Card */}
      <div className="studio-card rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Studio Audio
            </h2>
            <p className="mt-0.5 font-mono text-xs text-slate-500">
              {classical ? 'Sa' : 'Key'} = {currentSaLabel} ({saFreq.toFixed(1)} Hz)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void playReferenceNote(saFreq, 1.1, { ignoreMute: true })}
              title={classical ? 'Play reference Sa' : 'Play reference root note'}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#1C2B45] bg-[#05080F] px-3 text-xs font-medium text-[#7DD3FC] transition hover:border-[#38BDF8]/50 active:scale-[0.97]"
            >
              <Bell className="h-3.5 w-3.5" />
              {classical ? 'Sa Tone' : 'Root Tone'}
            </button>
            <button
              type="button"
              onClick={clearPitchHistory}
              title="Clear graph"
              aria-label="Clear pitch graph"
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-[#1C2B45] bg-[#05080F] text-slate-400 transition hover:border-[#38BDF8]/40 hover:text-slate-100 active:scale-[0.97]"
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
                ? 'bg-[#34D399]/15 text-[#34D399] ring-1 ring-[#34D399]/45 hover:bg-[#34D399]/20'
                : 'bg-[#38BDF8] text-[#05080F] shadow-lg shadow-[#38BDF8]/25 hover:bg-[#7DD3FC]'
            }`}
          >
            {micStatus === 'active' ? (
              <>
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#34D399]" />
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
                ? 'bg-[#38BDF8]/20 text-[#7DD3FC] ring-1 ring-[#38BDF8]/55 hover:bg-[#38BDF8]/25'
                : 'bg-[#05080F] text-slate-100 ring-1 ring-[#1C2B45] hover:border-[#38BDF8]/40 hover:bg-[#111C30]'
            }`}
          >
            {tanpuraPlaying ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" />
                {classical ? 'Stop Tanpura' : 'Stop Drone'}
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                {classical ? 'Tanpura' : 'Background Drone'}
              </>
            )}
          </button>
        </div>

        {/* Drone Pattern & Volume */}
        <div className="mt-4 flex flex-col gap-3 border-t border-[#1C2B45] pt-3.5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-400">Drone Tuning</span>
              <div className="inline-flex rounded-lg bg-[#05080F] p-0.5 ring-1 ring-[#1C2B45]">
                {(['sa-pa-sa', 'sa-ma-sa'] as const).map((pattern) => (
                  <button
                    key={pattern}
                    type="button"
                    onClick={() => updateSettings({ tanpuraPattern: pattern })}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                      settings.tanpuraPattern === pattern
                        ? 'bg-[#38BDF8] text-[#05080F]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {pattern === 'sa-pa-sa'
                      ? classical
                        ? 'Sa–Pa–Sa'
                        : 'Root + 5th'
                      : classical
                      ? 'Sa–Ma–Sa'
                      : 'Root + 4th'}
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
              aria-label={classical ? 'Tanpura volume' : 'Background drone volume'}
              className="studio-slider flex-1"
            />
            <span className="w-9 text-right font-mono text-xs text-slate-400">
              {Math.round(settings.tanpuraVolume * 100)}%
            </span>
          </div>
        </div>
      </div>

      {/* Key & Scale Grid Card */}
      <div className="studio-card rounded-2xl p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {classical ? 'Scale & Swaras' : 'Key & Grid'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {settings.tuningSystem === 'just' ? 'Just Intonation' : 'Equal Temperament'}
            </p>
          </div>
          <select
            id="select-root-sa"
            aria-label={classical ? 'Select root Sa pitch' : 'Select key'}
            value={settings.rootSaMidi}
            onChange={(e) => updateSettings({ rootSaMidi: Number(e.target.value) })}
            className="min-h-[38px] rounded-xl border border-[#1C2B45] bg-[#05080F] px-3 font-mono text-xs font-semibold text-[#7DD3FC] outline-none focus:border-[#38BDF8]"
          >
            {ALL_SA_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.midi} className="bg-[#0D1524] text-slate-100">
                {opt.label} · {opt.frequency.toFixed(0)} Hz{opt.hint ? ` (${opt.hint})` : ''}
              </option>
            ))}
          </select>
        </div>

        {/* Quick Key Presets */}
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
                    ? 'border-[#38BDF8] bg-[#38BDF8] text-[#05080F] shadow-sm shadow-[#38BDF8]/25'
                    : 'border-[#1C2B45] bg-[#05080F]/80 text-slate-300 hover:border-[#38BDF8]/40 hover:bg-[#111C30]'
                }`}
              >
                <span className="font-mono text-xs font-semibold">{preset.label}</span>
                {preset.hint && (
                  <span
                    className={`text-[9px] leading-tight ${
                      active ? 'text-[#05080F]/75' : 'text-slate-400'
                    }`}
                  >
                    {preset.hint}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Grid Display Mode Toggle */}
        <div className="mt-4 flex items-center justify-between gap-3 border-t border-[#1C2B45] pt-3.5">
          <span className="text-xs font-medium text-slate-400">Graph Grid</span>
          <div className="inline-flex rounded-lg bg-[#05080F] p-0.5 ring-1 ring-[#1C2B45]">
            <button
              type="button"
              onClick={() => updateSettings({ scaleMode: 'all12' })}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                settings.scaleMode === 'all12'
                  ? 'bg-[#38BDF8] text-[#05080F]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {classical ? 'All 12 Swaras' : 'All 12 Notes'}
            </button>
            <button
              type="button"
              onClick={() => updateSettings({ scaleMode: 'shuddha' })}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                settings.scaleMode === 'shuddha'
                  ? 'bg-[#38BDF8] text-[#05080F]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {classical ? 'Shuddha Only' : 'Major Scale'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
