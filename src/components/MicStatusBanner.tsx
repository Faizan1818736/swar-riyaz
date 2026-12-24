import React from 'react';
import { Mic, MicOff, AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { useApp } from '../context/AppContext';

interface MicStatusBannerProps {
  compact?: boolean;
}

export const MicStatusBanner: React.FC<MicStatusBannerProps> = ({ compact = false }) => {
  const { micStatus, micError, startMic } = useApp();

  if (micStatus === 'active') return null;

  if (micStatus === 'requesting') {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-sm text-amber-200">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
        <span>Requesting microphone access… Tap &ldquo;Allow&rdquo; in your browser prompt.</span>
      </div>
    );
  }

  if (micStatus === 'denied' || micStatus === 'error') {
    return (
      <div className="flex flex-col gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-3 text-sm text-rose-100 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          {micStatus === 'denied' ? (
            <MicOff className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          )}
          <div>
            <p className="font-medium text-rose-200">
              {micStatus === 'denied' ? 'Microphone access blocked' : 'Microphone unavailable'}
            </p>
            <p className="mt-0.5 text-xs text-rose-200/80">
              {micError ||
                'Open your browser site settings, set Microphone to Allow, then tap Retry.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void startMic()}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-rose-500/20 px-3.5 py-1.5 text-xs font-semibold text-rose-100 ring-1 ring-rose-400/30 transition hover:bg-rose-500/30 active:scale-[0.98]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry Mic
        </button>
      </div>
    );
  }

  // Idle state: inviting tap-to-enable prompt (also unlocks AudioContext on mobile!)
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-xl border border-amber-500/20 bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent ${
        compact ? 'px-3 py-2' : 'px-4 py-3'
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
          <Mic className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-slate-100">Microphone is paused</p>
          {!compact && (
            <p className="text-xs text-slate-400">
              Tap Enable Mic to start real-time pitch tracking and unlock audio.
            </p>
          )}
        </div>
      </div>
      <button
        type="button"
        id="btn-enable-mic-banner"
        onClick={() => void startMic()}
        className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:bg-amber-400 active:scale-[0.97]"
      >
        <Mic className="h-3.5 w-3.5" />
        Enable Mic
      </button>
    </div>
  );
};
