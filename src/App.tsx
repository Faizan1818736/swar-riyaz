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
  const { settings, micStatus, tanpuraPlaying, talaPlaying } = useApp();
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
    <div className="flex min-h-dvh bg-[#05080F] text-slate-100">
      {/* Desktop Sidebar Navigation */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-[#1C2B45] bg-[#0D1524] p-4 lg:flex">
        <div className="flex items-center gap-3 px-2 py-2">
          <img
            src="/icons/icon.svg"
            alt="VocaLab icon"
            className="h-9 w-9 rounded-xl shadow-lg shadow-[#38BDF8]/15"
          />
          <div>
            <p className="font-display text-base font-bold leading-none text-slate-100">
              VocaLab
            </p>
            <p className="mt-1 text-[11px] text-[#7DD3FC]">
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
                    ? 'bg-[#38BDF8] text-[#05080F] shadow-md shadow-[#38BDF8]/20'
                    : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? 'text-[#05080F]' : 'text-slate-500'}`} />
                {label}
              </button>
            );
          })}
        </nav>

        {/* Subtle Studio Status Card */}
        <div className="mt-4 rounded-xl border border-[#1C2B45] bg-[#05080F]/75 p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">{classical ? 'Root Sa' : 'Key'}</span>
            <span className="font-mono font-semibold text-[#7DD3FC]">
              {midiToNoteName(settings.rootSaMidi)}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-slate-400">Mic</span>
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${
                micStatus === 'active' ? 'text-[#34D399]' : 'text-slate-500'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  micStatus === 'active' ? 'animate-pulse bg-[#34D399]' : 'bg-slate-600'
                }`}
              />
              {micStatus === 'active' ? 'Live' : 'Paused'}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-slate-400">{classical ? 'Tanpura' : 'Background Drone'}</span>
            <span className={tanpuraPlaying ? 'font-medium text-[#7DD3FC]' : 'text-slate-500'}>
              {tanpuraPlaying ? dronePatternText : 'Off'}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-slate-400">{classical ? 'Tala' : 'Rhythm'}</span>
            <span className={talaPlaying ? 'font-medium capitalize text-[#34D399]' : 'text-slate-500'}>
              {talaPlaying ? `${settings.talaId} · ${settings.talaBpm}` : 'Off'}
            </span>
          </div>
        </div>

        {/* Signature Footer */}
        <div className="mt-3 flex items-center justify-center gap-1.5 border-t border-[#1C2B45] pt-3 text-[11px] text-slate-500">
          <AudioWaveform className="h-3 w-3 text-[#7DD3FC]/80" />
          <span>Crafted by Faizan</span>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Mobile Top Header */}
        <header className="pt-safe sticky top-0 z-20 flex items-center justify-between border-b border-[#1C2B45] bg-[#05080F]/92 px-4 py-2.5 backdrop-blur-md lg:hidden">
          <div className="flex items-center gap-2.5">
            <img src="/icons/icon.svg" alt="VocaLab" className="h-7 w-7 rounded-lg" />
            <span className="font-display text-sm font-bold text-slate-100">VocaLab</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-lg bg-[#0D1524] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#7DD3FC] ring-1 ring-[#1C2B45]">
              {classical ? 'Sa' : 'Key'}: {midiToNoteName(settings.rootSaMidi)}
            </span>
            <span
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg ring-1 ${
                micStatus === 'active'
                  ? 'bg-[#34D399]/15 text-[#34D399] ring-[#34D399]/40'
                  : 'bg-[#0D1524] text-slate-500 ring-[#1C2B45]'
              }`}
              aria-label={micStatus === 'active' ? 'Microphone active' : 'Microphone paused'}
            >
              <Mic className="h-3.5 w-3.5" />
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-3.5 pb-24 pt-4 sm:px-6 sm:pt-6 lg:pb-8">
          {otaReady && (
            <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-[#34D399]/40 bg-[#34D399]/15 px-3 py-2 text-xs text-emerald-100">
              <button
                type="button"
                id="btn-ota-restart"
                onClick={() => void applyOtaUpdate()}
                className="flex flex-1 items-center gap-2 text-left font-semibold transition hover:text-white"
              >
                <RefreshCw className="h-3.5 w-3.5 shrink-0 text-[#34D399]" />
                <span>Update ready — Tap to restart</span>
              </button>
              <button
                type="button"
                aria-label="Dismiss update banner"
                onClick={() => setOtaReady(false)}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[#34D399]/80 transition hover:bg-[#34D399]/20 hover:text-white"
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

      {/* Mobile Bottom Navigation Bar (5 tabs) */}
      <nav
        aria-label="Mobile navigation"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-[#1C2B45] bg-[#0D1524]/95 backdrop-blur-lg lg:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-5 px-1.5 pt-1.5">
          {navItems.map(({ id, shortLabel, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex min-h-[50px] flex-col items-center justify-center gap-1 rounded-xl transition ${
                  active ? 'text-[#7DD3FC]' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <div
                  className={`flex h-7 w-11 items-center justify-center rounded-full transition ${
                    active ? 'bg-[#38BDF8] text-[#05080F] shadow-sm shadow-[#38BDF8]/30' : ''
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <span className="text-[10px] font-semibold leading-none">{shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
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
