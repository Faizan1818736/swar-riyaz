import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { PitchGraph } from '../components/PitchGraph';
import { Controls } from '../components/Controls';
import { HarmoniumStrip } from '../components/HarmoniumStrip';
import { MicStatusBanner } from '../components/MicStatusBanner';
import { RecorderControl } from '../components/RecorderControl';
import { StabilityPanel } from '../components/StabilityPanel';
import { TalaBar } from '../components/TalaBar';
import { midiToNoteName } from '../music/swaras';
import { useApp } from '../context/AppContext';

export const FreeRiyazPage: React.FC = () => {
  const { settings } = useApp();
  const [blindMode, setBlindMode] = useState(false);

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-end justify-between gap-2">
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

        <button
          type="button"
          id="btn-blind-mode-riyaz"
          onClick={() => setBlindMode((v) => !v)}
          className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition ${
            blindMode
              ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
              : 'bg-slate-900/90 text-slate-300 ring-1 ring-white/[0.08] hover:text-white'
          }`}
        >
          {blindMode ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          {blindMode ? 'Reveal Graph' : 'Hide Graph'}
        </button>
      </div>

      <MicStatusBanner />

      <PitchGraph blindMode={blindMode} />

      <Controls />

      <HarmoniumStrip />

      <TalaBar />

      <StabilityPanel />

      <RecorderControl filePrefix="swarriyaz-riyaz" />
    </div>
  );
};
