import React from 'react';
import { Drum, Play, Square, Volume2 } from 'lucide-react';
import { TALAS, TALA_LIST } from '../audio/talaSynth';
import { useApp } from '../context/AppContext';

export const TalaBar: React.FC = () => {
  const {
    settings,
    updateSettings,
    talaPlaying,
    talaBeat,
    talaBol,
    toggleTala,
  } = useApp();
  const classical = settings.showClassicalTerms;

  const activeTala = TALAS[settings.talaId];

  return (
    <div className="glass-card rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]">
            <Drum className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              {classical ? 'Tala Rhythm Loop' : 'Rhythm Loop'}
            </h2>
            <p className="tabular-nums text-[11px] text-[var(--text-muted)]">
              {talaPlaying
                ? `Beat ${talaBeat}/${activeTala.beats} · ${talaBol}`
                : `${activeTala.name} (${activeTala.beats} beats)`}
            </p>
          </div>
        </div>

        <button
          type="button"
          id="btn-toggle-tala"
          onClick={() => void toggleTala()}
          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition active:scale-[0.98] ${
            talaPlaying
              ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-secondary)] ring-1 ring-[var(--accent-primary)]/50'
              : 'btn-studio-secondary'
          }`}
        >
          {talaPlaying ? (
            <>
              <Square className="h-3 w-3 fill-current" />
              {classical ? 'Stop Tala' : 'Stop Rhythm'}
            </>
          ) : (
            <>
              <Play className="h-3 w-3 fill-current" />
              {classical ? 'Start Tala' : 'Start Rhythm'}
            </>
          )}
        </button>
      </div>

      {/* Rhythm selector pills */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {TALA_LIST.map((tala) => {
          const selected = settings.talaId === tala.id;
          return (
            <button
              key={tala.id}
              type="button"
              onClick={() =>
                updateSettings({
                  talaId: tala.id,
                  talaBpm: tala.defaultBpm,
                })
              }
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                selected
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                  : 'glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tala.name} ({tala.beats})
            </button>
          );
        })}
      </div>

      {/* Visual Beat Cycle Dots */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {Array.from({ length: activeTala.beats }, (_, idx) => {
          const beatNum = idx + 1;
          const isCurrent = talaPlaying && talaBeat === beatNum;
          const isSam = beatNum === activeTala.samBeat;
          const isKhali = activeTala.khaliBeats.includes(beatNum);

          return (
            <div
              key={beatNum}
              title={`Beat ${beatNum}: ${activeTala.bols[idx]}${
                isSam
                  ? classical
                    ? ' (Sam)'
                    : ' (Accent)'
                  : isKhali
                  ? classical
                    ? ' (Khali)'
                    : ' (Open)'
                  : ''
              }`}
              className={`tabular-nums flex h-6 min-w-[24px] items-center justify-center rounded-full font-mono text-[10px] font-semibold transition-transform ${
                isCurrent
                  ? isSam
                    ? 'scale-115 bg-[var(--accent-primary)] text-[var(--accent-text)] shadow-md'
                    : isKhali
                    ? 'scale-110 bg-[var(--accent-secondary)]/25 text-[var(--text-primary)] ring-2 ring-[var(--accent-secondary)]'
                    : 'scale-110 bg-[var(--brick-hit-soft)] text-[var(--brick-hit)] ring-1 ring-[var(--brick-hit)]'
                  : isSam
                  ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/40'
                  : isKhali
                  ? 'bg-transparent text-[var(--accent-secondary)]/80 ring-1 ring-[var(--accent-secondary)]/35'
                  : 'bg-white/[0.04] text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]'
              }`}
            >
              {beatNum}
            </div>
          );
        })}
      </div>

      {/* Legend */}
      <div className="mt-2 flex items-center gap-3 text-[10px] text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[var(--accent-primary)]" />{' '}
          {classical ? 'Sam (1)' : 'Accent (1)'}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full ring-1 ring-[var(--accent-secondary)]" />{' '}
          {classical ? 'Khali' : 'Open'} ({activeTala.khaliBeats.join(', ')})
        </span>
      </div>

      {/* BPM & Volume */}
      <div className="mt-3 grid gap-2.5 border-t border-[var(--border-subtle)] pt-3 sm:grid-cols-2">
        <div className="flex items-center gap-2.5">
          <span className="w-8 text-xs font-medium text-[var(--text-secondary)]">BPM</span>
          <input
            type="range"
            min={50}
            max={180}
            step={2}
            value={settings.talaBpm}
            onChange={(e) => updateSettings({ talaBpm: Number(e.target.value) })}
            aria-label="Rhythm BPM"
            className="studio-slider flex-1"
          />
          <span className="tabular-nums w-9 text-right font-mono text-xs text-[var(--accent-secondary)]">
            {settings.talaBpm}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <Volume2 className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={settings.talaVolume}
            onChange={(e) => updateSettings({ talaVolume: parseFloat(e.target.value) })}
            aria-label="Rhythm volume"
            className="studio-slider flex-1"
          />
          <span className="tabular-nums w-9 text-right font-mono text-xs text-[var(--text-secondary)]">
            {Math.round(settings.talaVolume * 100)}%
          </span>
        </div>
      </div>
    </div>
  );
};
