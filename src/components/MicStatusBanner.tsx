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
      <div className="glass-card flex items-center gap-3 rounded-xl border-[var(--accent-primary)]/35 px-3.5 py-2.5 text-sm text-[var(--text-primary)]">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent-primary)]" />
        <span>Requesting microphone access… Tap &ldquo;Allow&rdquo; in your browser prompt.</span>
      </div>
    );
  }

  if (micStatus === 'denied' || micStatus === 'error') {
    return (
      <div className="glass-card flex flex-col gap-2.5 rounded-xl border-[var(--brick-miss)]/40 px-3.5 py-3 text-sm text-[var(--text-primary)] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          {micStatus === 'denied' ? (
            <MicOff className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brick-miss)]" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brick-miss)]" />
          )}
          <div>
            <p className="font-medium text-[var(--text-primary)]">
              {micStatus === 'denied' ? 'Microphone access blocked' : 'Microphone unavailable'}
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {micError ||
                'Open your browser site settings, set Microphone to Allow, then tap Retry.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void startMic()}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--brick-miss-soft)] px-3.5 py-1.5 text-xs font-semibold text-[var(--brick-miss)] ring-1 ring-[var(--brick-miss)]/40 transition hover:opacity-90 active:scale-[0.98]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry Mic
        </button>
      </div>
    );
  }

  return (
    <div
      className={`glass-card flex items-center justify-between gap-3 rounded-xl ${
        compact ? 'px-3 py-2' : 'px-4 py-3'
      }`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]">
          <Mic className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-[var(--text-primary)]">
            Microphone is paused
          </p>
          {!compact && (
            <p className="text-xs text-[var(--text-secondary)]">
              Tap Enable Mic to start real-time pitch tracking and unlock audio.
            </p>
          )}
        </div>
      </div>
      <button
        type="button"
        id="btn-enable-mic-banner"
        onClick={() => void startMic()}
        className="btn-studio-primary inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
      >
        <Mic className="h-3.5 w-3.5" />
        Enable Mic
      </button>
    </div>
  );
};
