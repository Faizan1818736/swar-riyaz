import React from 'react';
import { EarTrainer } from '../components/EarTrainer';
import { useApp } from '../context/AppContext';

export const EarTrainerPage: React.FC = () => {
  const { settings, updateSettings } = useApp();

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-100 sm:text-2xl">
            Ear Training
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Identify &amp; sing back random swaras by ear over your live tanpura drone.
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-slate-900/90 p-0.5 ring-1 ring-white/[0.08]">
          <button
            type="button"
            onClick={() => updateSettings({ scaleMode: 'shuddha' })}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
              settings.scaleMode === 'shuddha'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Shuddha (7)
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ scaleMode: 'all12' })}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
              settings.scaleMode === 'all12'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            All 12
          </button>
        </div>
      </div>

      <EarTrainer />
    </div>
  );
};
