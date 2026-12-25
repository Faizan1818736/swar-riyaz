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
      {/* Studio Audio Card */}
      <div className="glass-card rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Studio Audio
            </h2>
            <p className="tabular-nums mt-0.5 font-mono text-xs text-[var(--text-muted)]">
              {classical ? 'Sa' : 'Key'} = {currentSaLabel} ({saFreq.toFixed(1)} Hz)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void playReferenceNote(saFreq, 1.1, { ignoreMute: true })}
              title={classical ? 'Play reference Sa' : 'Play reference root note'}
              className="glass-pill inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[var(--accent-secondary)] transition hover:border-[var(--border-strong)] active:scale-[0.97]"
            >
              <Bell className="h-3.5 w-3.5" />
              {classical ? 'Sa Tone' : 'Root Tone'}
            </button>
            <button
              type="button"
              onClick={clearPitchHistory}
              title="Clear graph"
              aria-label="Clear pitch graph"
              className="glass-pill inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] active:scale-[0.97]"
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
                ? 'bg-[var(--brick-hit-soft)] text-[var(--brick-hit)] ring-1 ring-[var(--brick-hit)]/45 hover:opacity-90'
                : 'btn-studio-primary'
            }`}
          >
            {micStatus === 'active' ? (
              <>
                <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--brick-hit)]" />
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
                ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-secondary)] ring-1 ring-[var(--accent-primary)]/50'
                : 'btn-studio-secondary'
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
        <div className="mt-4 flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-3.5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[var(--text-secondary)]">Drone Tuning</span>
              <div className="glass-pill inline-flex rounded-lg p-0.5">
                {(['sa-pa-sa', 'sa-ma-sa'] as const).map((pattern) => (
                  <button
                    key={pattern}
                    type="button"
                    onClick={() => updateSettings({ tanpuraPattern: pattern })}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                      settings.tanpuraPattern === pattern
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
            <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">
              Steady anchor drone (root + 5th or 4th — not the full scale)
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Volume2 className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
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
            <span className="tabular-nums w-9 text-right font-mono text-xs text-[var(--text-secondary)]">
              {Math.round(settings.tanpuraVolume * 100)}%
            </span>
          </div>
        </div>
      </div>

      {/* Key & Grid Card */}
      <div className="glass-card rounded-2xl p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              {classical ? 'Scale & Swaras' : 'Key & Grid'}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {settings.tuningSystem === 'just' ? 'Just Intonation' : 'Equal Temperament'}
            </p>
          </div>
          <select
            id="select-root-sa"
            aria-label={classical ? 'Select root Sa pitch' : 'Select key'}
            value={settings.rootSaMidi}
            onChange={(e) => updateSettings({ rootSaMidi: Number(e.target.value) })}
            className="glass-pill tabular-nums min-h-[38px] rounded-xl px-3 font-mono text-xs font-semibold text-[var(--accent-secondary)] outline-none focus:border-[var(--accent-primary)]"
          >
            {ALL_SA_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.midi} className="bg-[#131317] text-[#F4F4F5]">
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
                    ? 'btn-studio-primary border-transparent'
                    : 'glass-pill border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                <span className="font-mono text-xs font-semibold">{preset.label}</span>
                {preset.hint && (
                  <span
                    className={`text-[9px] leading-tight ${
                      active ? 'opacity-80' : 'text-[var(--text-muted)]'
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
        <div className="mt-4 flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3.5">
          <span className="text-xs font-medium text-[var(--text-secondary)]">Graph Grid</span>
          <div className="glass-pill inline-flex rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => updateSettings({ scaleMode: 'all12' })}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                settings.scaleMode === 'all12'
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {classical ? 'All 12 Swaras' : 'All 12 Notes'}
            </button>
            <button
              type="button"
              onClick={() => updateSettings({ scaleMode: 'shuddha' })}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                settings.scaleMode === 'shuddha'
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
