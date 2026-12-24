import React from 'react';
import { PitchGraph } from '../components/PitchGraph';
import { Controls } from '../components/Controls';
import { MicStatusBanner } from '../components/MicStatusBanner';
import { midiToNoteName } from '../music/swaras';
import { useApp } from '../context/AppContext';

export const FreeRiyazPage: React.FC = () => {
  const { settings } = useApp();

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-100 sm:text-2xl">
            Free Riyaz
          </h1>
          <p className="text-xs text-slate-400">
            Open pitch canvas tuned to{' '}
            <span className="font-mono font-semibold text-amber-300">
              {midiToNoteName(settings.rootSaMidi)}
            </span>{' '}
            · {settings.scaleMode === 'all12' ? 'All 12 Swaras' : 'Shuddha (Bilawal)'}
          </p>
        </div>
      </div>

      <MicStatusBanner />

      <PitchGraph />

      <Controls />
    </div>
  );
};
