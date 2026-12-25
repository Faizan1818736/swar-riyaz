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
    <div className="studio-card rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#38BDF8]/15 text-[#7DD3FC]">
            <Drum className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              {classical ? 'Tala Rhythm Loop' : 'Rhythm Loop'}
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
              ? 'bg-[#38BDF8]/20 text-[#7DD3FC] ring-1 ring-[#38BDF8]/55 hover:bg-[#38BDF8]/25'
              : 'bg-[#05080F] text-slate-200 ring-1 ring-[#1C2B45] hover:border-[#38BDF8]/40 hover:bg-[#111C30]'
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
                  ? 'bg-[#38BDF8] text-[#05080F]'
                  : 'bg-[#05080F]/80 text-slate-400 ring-1 ring-[#1C2B45] hover:text-slate-200'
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
              className={`flex h-6 min-w-[24px] items-center justify-center rounded-full font-mono text-[10px] font-semibold transition-transform ${
                isCurrent
                  ? isSam
                    ? 'scale-115 bg-[#38BDF8] text-[#05080F] shadow-md shadow-[#38BDF8]/40'
                    : isKhali
                    ? 'scale-110 bg-[#7DD3FC]/25 text-[#E0F2FE] ring-2 ring-[#7DD3FC]'
                    : 'scale-110 bg-[#34D399]/25 text-emerald-100 ring-1 ring-[#34D399]'
                  : isSam
                  ? 'bg-[#38BDF8]/15 text-[#7DD3FC] ring-1 ring-[#38BDF8]/45'
                  : isKhali
                  ? 'bg-transparent text-[#7DD3FC]/70 ring-1 ring-[#7DD3FC]/35'
                  : 'bg-[#05080F]/90 text-slate-500 ring-1 ring-[#1C2B45]'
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
          <span className="h-2 w-2 rounded-full bg-[#38BDF8]" /> {classical ? 'Sam (1)' : 'Accent (1)'}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full ring-1 ring-[#7DD3FC]" />{' '}
          {classical ? 'Khali' : 'Open'} ({activeTala.khaliBeats.join(', ')})
        </span>
      </div>

      {/* BPM & Volume */}
      <div className="mt-3 grid gap-2.5 border-t border-[#1C2B45] pt-3 sm:grid-cols-2">
        <div className="flex items-center gap-2.5">
          <span className="w-8 text-xs font-medium text-slate-400">BPM</span>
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
          <span className="w-9 text-right font-mono text-xs text-[#7DD3FC]">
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
            aria-label="Rhythm volume"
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
