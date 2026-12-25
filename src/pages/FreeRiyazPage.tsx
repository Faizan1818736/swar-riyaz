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
  const classical = settings.showClassicalTerms;
  const [blindMode, setBlindMode] = useState(false);

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
            {classical ? 'Free Riyaz' : 'Practice'}
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Open pitch canvas tuned to{' '}
            <span className="tabular-nums font-mono font-semibold text-[var(--accent-secondary)]">
              {midiToNoteName(settings.rootSaMidi)}
            </span>{' '}
            ·{' '}
            {settings.scaleMode === 'all12'
              ? classical
                ? 'All 12 Swaras'
                : 'All 12 Notes'
              : classical
              ? 'Shuddha (Bilawal)'
              : 'Major Scale (7)'}
          </p>
        </div>

        <button
          type="button"
          id="btn-blind-mode-riyaz"
          onClick={() => setBlindMode((v) => !v)}
          className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition ${
            blindMode
              ? 'btn-studio-primary'
              : 'glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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

      <RecorderControl filePrefix="vocalab-practice" />
    </div>
  );
};
