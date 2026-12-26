import React, { useEffect, useState } from 'react';
import { AudioWaveform, BookOpen, Ear, Sliders, Mic, Music2, RefreshCw, X } from 'lucide-react';
import type { AppTab } from './types';
import { AppProvider, useApp } from './context/AppContext';
import { FreeRiyazPage } from './pages/FreeRiyazPage';
import { LessonsPage } from './pages/LessonsPage';
import { SongPracticePage } from './pages/SongPracticePage';
import { EarTrainerPage } from './pages/EarTrainerPage';
import { SettingsPage } from './pages/SettingsPage';
import { midiToNoteName } from './music/swaras';
import { applyOtaUpdate, checkForOtaUpdate, initLiveUpdate } from './services/otaUpdater';

const AppShell: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AppTab>('riyaz');
  const [otaReady, setOtaReady] = useState(false);
  const { settings, micStatus, tanpuraPlaying, talaPlaying, cinemaFullscreen } = useApp();
  const classical = settings.showClassicalTerms;

  const navItems: Array<{
    id: AppTab;
    label: string;
    shortLabel: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    {
      id: 'riyaz',
      label: classical ? 'Free Riyaz' : 'Practice',
      shortLabel: classical ? 'Riyaz' : 'Practice',
      icon: AudioWaveform,
    },
    { id: 'lessons', label: 'Lessons', shortLabel: 'Lessons', icon: BookOpen },
    { id: 'song', label: 'Song Practice', shortLabel: 'Song', icon: Music2 },
    { id: 'ear', label: 'Ear Training', shortLabel: 'Ear', icon: Ear },
    { id: 'settings', label: 'Settings', shortLabel: 'Settings', icon: Sliders },
  ];

  useEffect(() => {
    let active = true;
    void (async () => {
      await initLiveUpdate();
      const result = await checkForOtaUpdate();
      if (active && result.status === 'update-ready') {
        setOtaReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const dronePatternText =
    settings.tanpuraPattern === 'sa-pa-sa'
      ? classical
        ? 'Sa–Pa–Sa'
        : 'Root + 5th'
      : classical
      ? 'Sa–Ma–Sa'
      : 'Root + 4th';

  return (
    <div className="relative flex min-h-dvh bg-[var(--bg-base)] text-[var(--text-primary)]">
      {/* Static GPU-light ambient glows so frosted glass refracts color across all 4 themes */}
      {!cinemaFullscreen && <div className="ambient-backdrop" aria-hidden="true" />}

      {/* Desktop Frosted Glass Sidebar */}
      <aside className={`glass-dock relative z-10 w-64 shrink-0 flex-col rounded-none border-y-0 border-l-0 p-4 ${cinemaFullscreen ? 'hidden' : 'hidden lg:flex'}`}>
        <div className="flex items-center gap-3 px-2 py-2">
          <img
            src="/icons/icon.svg"
            alt="VocaLab icon"
            className="h-9 w-9 rounded-xl shadow-lg"
            style={{ boxShadow: '0 8px 24px var(--accent-glow)' }}
          />
          <div>
            <p className="font-display text-base font-bold leading-none text-[var(--text-primary)]">
              VocaLab
            </p>
            <p className="mt-1 text-[11px] font-medium text-[var(--accent-secondary)]">
              {classical ? 'Hindustani Vocal Studio' : 'Vocal Training Studio'}
            </p>
          </div>
        </div>

        <nav className="mt-6 flex flex-1 flex-col gap-1.5" aria-label="Main navigation">
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 text-sm font-semibold transition ${
                  active
                    ? 'btn-studio-primary'
                    : 'text-[var(--text-secondary)] hover:bg-white/[0.06] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 ${
                    active ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                  }`}
                />
                {label}
              </button>
            );
          })}
        </nav>

        {/* Subtle Studio Status Card */}
        <div className="glass-pill mt-4 rounded-xl p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-[var(--text-secondary)]">{classical ? 'Root Sa' : 'Key'}</span>
            <span className="tabular-nums font-mono font-semibold text-[var(--accent-secondary)]">
              {midiToNoteName(settings.rootSaMidi)}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-[var(--text-secondary)]">Mic</span>
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${
                micStatus === 'active' ? 'text-[var(--brick-hit)]' : 'text-[var(--text-muted)]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  micStatus === 'active'
                    ? 'animate-pulse bg-[var(--brick-hit)]'
                    : 'bg-zinc-600'
                }`}
              />
              {micStatus === 'active' ? 'Live' : 'Paused'}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-[var(--text-secondary)]">
              {classical ? 'Tanpura' : 'Background Drone'}
            </span>
            <span
              className={
                tanpuraPlaying
                  ? 'font-medium text-[var(--accent-secondary)]'
                  : 'text-[var(--text-muted)]'
              }
            >
              {tanpuraPlaying ? dronePatternText : 'Off'}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-[var(--text-secondary)]">{classical ? 'Tala' : 'Rhythm'}</span>
            <span
              className={
                talaPlaying
                  ? 'tabular-nums font-medium capitalize text-[var(--brick-hit)]'
                  : 'text-[var(--text-muted)]'
              }
            >
              {talaPlaying ? `${settings.talaId} · ${settings.talaBpm}` : 'Off'}
            </span>
          </div>
        </div>

        {/* Signature Footer */}
        <div className="mt-3 flex items-center justify-center gap-1.5 border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-muted)]">
          <AudioWaveform className="h-3 w-3 text-[var(--accent-secondary)]" />
          <span>Crafted by Faizan</span>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        {/* Sticky Frosted Glass Mobile Header */}
        {!cinemaFullscreen && (
        <header className="glass-dock pt-safe sticky top-0 z-20 flex items-center justify-between rounded-none border-x-0 border-t-0 px-4 py-2.5 lg:hidden">
          <div className="flex items-center gap-2.5">
            <img src="/icons/icon.svg" alt="VocaLab" className="h-7 w-7 rounded-lg" />
            <span className="font-display text-sm font-bold text-[var(--text-primary)]">
              VocaLab
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="glass-pill tabular-nums rounded-lg px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--accent-secondary)]">
              {classical ? 'Sa' : 'Key'}: {midiToNoteName(settings.rootSaMidi)}
            </span>
            <span
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border ${
                micStatus === 'active'
                  ? 'border-[var(--brick-hit)]/40 bg-[var(--brick-hit-soft)] text-[var(--brick-hit)]'
                  : 'border-white/[0.1] bg-white/[0.06] text-[var(--text-muted)]'
              }`}
              aria-label={micStatus === 'active' ? 'Microphone active' : 'Microphone paused'}
            >
              <Mic className="h-3.5 w-3.5" />
            </span>
          </div>
        </header>
        )}

        <main className={`mx-auto w-full max-w-5xl flex-1 px-3.5 pt-4 sm:px-6 sm:pt-6 ${cinemaFullscreen ? 'pb-0' : 'pb-28 lg:pb-8'}`}>
          {otaReady && !cinemaFullscreen && (
            <div className="glass-card mb-3 flex items-center justify-between gap-2 rounded-xl border-[var(--brick-hit)]/40 px-3 py-2 text-xs text-[var(--text-primary)]">
              <button
                type="button"
                id="btn-ota-restart"
                onClick={() => void applyOtaUpdate()}
                className="flex flex-1 items-center gap-2 text-left font-semibold transition hover:opacity-90"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0 text-[var(--brick-hit)]" />
                <span>Update ready — Tap to restart</span>
              </button>
              <button
                type="button"
                aria-label="Dismiss update banner"
                onClick={() => setOtaReady(false)}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {activeTab === 'riyaz' && <FreeRiyazPage />}
          {activeTab === 'lessons' && <LessonsPage />}
          {activeTab === 'song' && <SongPracticePage />}
          {activeTab === 'ear' && <EarTrainerPage />}
          {activeTab === 'settings' && <SettingsPage />}
        </main>
      </div>

      {/* Floating Frosted Glass Bottom Dock (mobile) */}
      {!cinemaFullscreen && (
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 lg:hidden"
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 0.7rem)' }}
      >
        <nav
          aria-label="Mobile navigation"
          className="glass-dock pointer-events-auto grid w-full max-w-md grid-cols-5 rounded-2xl px-1.5 py-1.5"
        >
          {navItems.map(({ id, shortLabel, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`relative flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl transition ${
                  active
                    ? 'text-[var(--accent-secondary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <div
                  className={`flex h-7 w-11 items-center justify-center rounded-full transition ${
                    active ? 'btn-studio-primary' : ''
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <span className="text-[10px] font-semibold leading-none">{shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>
      )}
    </div>
  );
};

export function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}

export default App;
