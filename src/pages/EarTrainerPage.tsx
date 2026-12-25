import React from 'react';
import { EarTrainer } from '../components/EarTrainer';
import { useApp } from '../context/AppContext';

export const EarTrainerPage: React.FC = () => {
  const { settings, updateSettings } = useApp();
  const classical = settings.showClassicalTerms;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
            Ear Training
          </h1>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            {classical
              ? 'Identify & sing back random swaras by ear over your live tanpura drone.'
              : 'Identify & sing back random notes by ear over your live background drone.'}
          </p>
        </div>

        <div className="glass-pill inline-flex rounded-xl p-0.5">
          <button
            type="button"
            onClick={() => updateSettings({ scaleMode: 'shuddha' })}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
              settings.scaleMode === 'shuddha'
                ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {classical ? 'Shuddha (7)' : 'Major (7)'}
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ scaleMode: 'all12' })}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
              settings.scaleMode === 'all12'
                ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
