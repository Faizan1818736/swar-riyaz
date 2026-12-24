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

  const activeTala = TALAS[settings.talaId];

  return (
    <div className="studio-card rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Drum className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Tala Rhythm Loop
            </h2>
            <p className="text-[11px] text-slate-500">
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
              ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/45 hover:bg-amber-500/25'
              : 'bg-slate-800 text-slate-200 ring-1 ring-white/[0.08] hover:bg-slate-700'
          }`}
        >
          {talaPlaying ? (
            <>
              <Square className="h-3 w-3 fill-current" />
              Stop Tala
            </>
          ) : (
            <>
              <Play className="h-3 w-3 fill-current" />
              Start Tala
            </>
          )}
        </button>
      </div>

      {/* Tala selector pills */}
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
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                selected
                  ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                  : 'bg-slate-900/70 text-slate-400 ring-1 ring-white/[0.06] hover:text-slate-200'
              }`}
            >
              {tala.name} ({tala.beats})
            </button>
          );
        })}
      </div>

      {/* Visual Beat Cycle Dots (highlighting Sam & Khali) */}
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
                isSam ? ' (Sam)' : isKhali ? ' (Khali)' : ''
              }`}
              className={`flex h-6 min-w-[24px] items-center justify-center rounded-full font-mono text-[10px] font-semibold transition-transform ${
                isCurrent
                  ? isSam
                    ? 'scale-115 bg-amber-400 text-slate-950 shadow-md shadow-amber-400/40'
                    : isKhali
                    ? 'scale-110 bg-cyan-400/25 text-cyan-200 ring-2 ring-cyan-400'
                    : 'scale-110 bg-emerald-400/25 text-emerald-200 ring-1 ring-emerald-400'
                  : isSam
                  ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40'
                  : isKhali
                  ? 'bg-transparent text-cyan-300/70 ring-1 ring-cyan-500/35'
                  : 'bg-slate-900/80 text-slate-500 ring-1 ring-white/[0.06]'
              }`}
            >
              {beatNum}
            </div>
          );
        })}
      </div>

      {/* Legend */}
      <div className="mt-2 flex items-center gap-3 text-[10px] text-slate-500">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-amber-400" /> Sam (1)
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full ring-1 ring-cyan-400" /> Khali (
          {activeTala.khaliBeats.join(', ')})
        </span>
      </div>

      {/* BPM & Volume */}
      <div className="mt-3 grid gap-2.5 border-t border-white/[0.06] pt-3 sm:grid-cols-2">
        <div className="flex items-center gap-2.5">
          <span className="w-8 text-xs font-medium text-slate-400">BPM</span>
          <input
            type="range"
            min={50}
            max={180}
            step={2}
            value={settings.talaBpm}
            onChange={(e) => updateSettings({ talaBpm: Number(e.target.value) })}
            aria-label="Tala BPM"
            className="studio-slider flex-1"
          />
          <span className="w-9 text-right font-mono text-xs text-amber-300">
            {settings.talaBpm}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <Volume2 className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={settings.talaVolume}
            onChange={(e) => updateSettings({ talaVolume: parseFloat(e.target.value) })}
            aria-label="Tala volume"
            className="studio-slider flex-1"
          />
          <span className="w-9 text-right font-mono text-xs text-slate-400">
            {Math.round(settings.talaVolume * 100)}%
          </span>
        </div>
      </div>
    </div>
  );
};
