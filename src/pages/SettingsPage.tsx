import React, { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, Waves, Smartphone, AudioWaveform, RefreshCw, Download } from 'lucide-react';
import { ALL_SA_OPTIONS, midiToNoteName } from '../music/swaras';
import { sensitivityToRmsThreshold } from '../audio/pitchDetector';
import { useApp } from '../context/AppContext';
import { RangeFinder } from '../components/RangeFinder';
import { MicStatusBanner } from '../components/MicStatusBanner';
import {
  applyOtaUpdate,
  checkForOtaUpdate,
  getOtaStatus,
  type OtaCheckResult,
} from '../services/otaUpdater';

export const SettingsPage: React.FC = () => {
  const { settings, updateSettings, micStatus, subscribePitch } = useApp();
  const classical = settings.showClassicalTerms;
  const levelBarRef = useRef<HTMLDivElement | null>(null);
  const [otaStatus, setOtaStatus] = useState<OtaCheckResult | null>(null);
  const [checkingOta, setCheckingOta] = useState(false);

  useEffect(() => {
    let active = true;
    void getOtaStatus().then((status) => {
      if (active) setOtaStatus(status);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleCheckUpdates = async () => {
    setCheckingOta(true);
    try {
      const result = await checkForOtaUpdate();
      setOtaStatus(result);
    } finally {
      setCheckingOta(false);
    }
  };

  // Live RMS input meter for easy noise-gate calibration
  useEffect(() => {
    return subscribePitch((sample) => {
      if (!levelBarRef.current) return;
      const pct = Math.min(100, Math.round(sample.rms * 700));
      const threshold = sensitivityToRmsThreshold(settings.micSensitivity);
      const isOpen = sample.rms >= threshold;
      levelBarRef.current.style.width = `${pct}%`;
      levelBarRef.current.style.backgroundColor = isOpen ? '#34D399' : '#64748b';
    });
  }, [subscribePitch, settings.micSensitivity]);

  const thresholdPct = Math.min(
    95,
    Math.round(sensitivityToRmsThreshold(settings.micSensitivity) * 700)
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="font-display text-xl font-bold tracking-tight text-slate-100 sm:text-2xl">
          Settings &amp; Calibration
        </h1>
        <p className="mt-0.5 text-xs text-slate-400">
          {classical
            ? 'Dial in your ideal Sa, noise gate, tuning system, and pitch trace responsiveness.'
            : 'Dial in your ideal key, noise gate, tuning system, labels, and pitch responsiveness.'}
        </p>
      </div>

      <MicStatusBanner compact />

      {/* 10-Second Guided Range Finder */}
      <RangeFinder />

      {/* Audio & Pitch Engine Controls */}
      <div className="studio-card rounded-2xl p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-display text-base font-bold text-slate-100">
          <SlidersHorizontal className="h-4 w-4 text-[#7DD3FC]" />
          Microphone &amp; Noise Gate
        </h2>

        <div className="mt-4 space-y-4">
          {/* Mic Sensitivity + Live RMS Bar */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">Mic Sensitivity</span>
              <span className="font-mono font-semibold text-[#7DD3FC]">
                {settings.micSensitivity}%
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Lower this if a fan or room hum draws stray pitch lines; raise it for softer singing.
            </p>
            <input
              type="range"
              min={5}
              max={95}
              step={1}
              value={settings.micSensitivity}
              onChange={(e) => updateSettings({ micSensitivity: Number(e.target.value) })}
              aria-label="Microphone sensitivity"
              className="studio-slider mt-3 w-full"
            />
            <div className="mt-2.5 flex items-center gap-2">
              <span className="w-14 text-[10px] uppercase tracking-wider text-slate-500">
                {micStatus === 'active' ? 'Live In' : 'Offline'}
              </span>
              <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-[#05080F] ring-1 ring-[#1C2B45]">
                <div
                  ref={levelBarRef}
                  className="h-full rounded-full bg-slate-500 transition-[width] duration-75"
                  style={{ width: '0%' }}
                />
                {/* Gate threshold marker */}
                <div
                  className="absolute inset-y-0 w-[2px] bg-[#38BDF8]"
                  style={{ left: `${thresholdPct}%` }}
                  title="Noise gate threshold"
                />
              </div>
              <span className="text-[10px] text-[#7DD3FC]">Gate</span>
            </div>
          </div>

          {/* Pitch Smoothing Toggle */}
          <div className="flex items-center justify-between gap-4 border-t border-[#1C2B45] pt-4">
            <div>
              <p className="text-sm font-medium text-slate-200">Pitch-Line Smoothing</p>
              <p className="text-[11px] text-slate-400">
                {classical
                  ? 'Median + adaptive EMA filter prevents octave jumps while keeping vocal glides (meend) responsive.'
                  : 'Median + adaptive EMA filter prevents octave jumps while keeping vocal glides responsive.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.smoothingEnabled}
              onClick={() => updateSettings({ smoothingEnabled: !settings.smoothingEnabled })}
              className={`relative h-7 w-12 shrink-0 rounded-full transition ${
                settings.smoothingEnabled ? 'bg-[#38BDF8]' : 'bg-[#1C2B45]'
              }`}
            >
              <span
                className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  settings.smoothingEnabled ? 'left-6' : 'left-1'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Music, Labels & Drone Preferences */}
      <div className="studio-card rounded-2xl p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-display text-base font-bold text-slate-100">
          <Waves className="h-4 w-4 text-[#7DD3FC]" />
          Tuning, Labels &amp; Defaults
        </h2>

        <div className="mt-4 divide-y divide-[#1C2B45]">
          {/* Show Indian Classical Terms Toggle (OFF by default) */}
          <div className="flex items-center justify-between gap-4 pb-4">
            <div>
              <p className="text-sm font-medium text-slate-200">Show Indian Classical Terms</p>
              <p className="text-[11px] text-slate-400">
                Off uses plain English (Practice, Scale, Low/Mid/High, Root + 5th). Turn on for
                Riyaz, Sargam, Mandra/Madhya/Taar, and Tanpura terms.
              </p>
            </div>
            <button
              type="button"
              id="toggle-classical-terms"
              role="switch"
              aria-checked={settings.showClassicalTerms}
              onClick={() =>
                updateSettings({ showClassicalTerms: !settings.showClassicalTerms })
              }
              className={`relative h-7 w-12 shrink-0 rounded-full transition ${
                settings.showClassicalTerms ? 'bg-[#38BDF8]' : 'bg-[#1C2B45]'
              }`}
            >
              <span
                className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  settings.showClassicalTerms ? 'left-6' : 'left-1'
                }`}
              />
            </button>
          </div>

          {/* Tuning System */}
          <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-slate-200">Tuning System</p>
              <p className="text-[11px] text-slate-400">
                {classical
                  ? 'Just Intonation matches harmonic tanpura ratios (5/4 Ga, 3/2 Pa); Equal matches modern keyboards.'
                  : 'Just Intonation matches harmonic drone ratios (5/4 major 3rd, 3/2 fifth); Equal matches modern keyboards.'}
              </p>
            </div>
            <div className="inline-flex shrink-0 rounded-lg bg-[#05080F] p-0.5 ring-1 ring-[#1C2B45]">
              {(['just', 'equal'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => updateSettings({ tuningSystem: t })}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    settings.tuningSystem === t
                      ? 'bg-[#38BDF8] text-[#05080F]'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t === 'just' ? 'Just Intonation' : 'Equal Temp'}
                </button>
              ))}
            </div>
          </div>

          {/* Default Key / Sa */}
          <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-slate-200">
                {classical ? 'Default Root Sa' : 'Default Key'}
              </p>
              <p className="text-[11px] text-slate-400">
                Currently set to {midiToNoteName(settings.rootSaMidi)} (range C2–B4).
              </p>
            </div>
            <select
              aria-label={classical ? 'Default root Sa' : 'Default key'}
              value={settings.rootSaMidi}
              onChange={(e) => updateSettings({ rootSaMidi: Number(e.target.value) })}
              className="min-h-[40px] rounded-xl border border-[#1C2B45] bg-[#05080F] px-3 font-mono text-xs font-semibold text-[#7DD3FC] outline-none focus:border-[#38BDF8]"
            >
              {ALL_SA_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.midi} className="bg-[#0D1524] text-slate-100">
                  {opt.label} ({opt.frequency.toFixed(1)} Hz){opt.hint ? ` · ${opt.hint}` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Default Background Drone Pattern */}
          <div className="flex flex-col gap-2 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-slate-200">
                {classical ? 'Tanpura Pattern' : 'Background Drone Pattern'}
              </p>
              <p className="text-[11px] text-slate-400">
                {classical
                  ? 'Choose fifth (Sa–Pa–Sa) or fourth (Sa–Ma–Sa) drone string tuning.'
                  : 'Choose fifth (Root + 5th) or fourth (Root + 4th) anchor drone tuning.'}
              </p>
            </div>
            <div className="inline-flex shrink-0 rounded-lg bg-[#05080F] p-0.5 ring-1 ring-[#1C2B45]">
              {(['sa-pa-sa', 'sa-ma-sa'] as const).map((pattern) => (
                <button
                  key={pattern}
                  type="button"
                  onClick={() => updateSettings({ tanpuraPattern: pattern })}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    settings.tanpuraPattern === pattern
                      ? 'bg-[#38BDF8] text-[#05080F]'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {pattern === 'sa-pa-sa'
                    ? classical
                      ? 'Sa–Pa–Sa'
                      : 'Root + 5th'
                    : classical
                    ? 'Sa–Ma–Sa'
                    : 'Root + 4th'}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* App Updates Card */}
      <div className="studio-card rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-display text-base font-bold text-slate-100">
            <Download className="h-4 w-4 text-[#7DD3FC]" />
            App Updates
          </h2>
          <span className="rounded-lg bg-[#05080F] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#7DD3FC] ring-1 ring-[#1C2B45]">
            {otaStatus?.currentBundleId ?? 'Checking…'}
          </span>
        </div>

        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2 text-xs">
            <span
              className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                otaStatus?.status === 'update-ready'
                  ? 'bg-[#34D399]'
                  : otaStatus?.status === 'offline-or-error'
                  ? 'bg-[#FBBF24]'
                  : 'bg-[#38BDF8]'
              }`}
            />
            <div className="min-w-0">
              <p className="font-medium text-slate-200">
                {otaStatus?.status === 'update-ready'
                  ? 'Update ready to install'
                  : otaStatus?.status === 'offline-or-error'
                  ? 'Update check failed'
                  : otaStatus?.status === 'web'
                  ? 'Running on Web / Vercel'
                  : 'Up to date'}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                {otaStatus?.message ?? 'Ready to check GitHub Releases for OTA updates.'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              id="btn-check-ota-updates"
              disabled={checkingOta}
              onClick={() => void handleCheckUpdates()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#1C2B45] bg-[#05080F] px-3.5 text-xs font-semibold text-slate-200 transition hover:border-[#38BDF8]/50 hover:text-[#7DD3FC] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingOta ? 'animate-spin' : ''}`} />
              {checkingOta ? 'Checking…' : 'Check for Updates'}
            </button>

            {otaStatus?.status === 'update-ready' && (
              <button
                type="button"
                id="btn-restart-apply-ota"
                onClick={() => void applyOtaUpdate()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#34D399] px-3.5 text-xs font-semibold text-[#05080F] shadow-lg shadow-[#34D399]/20 transition hover:bg-emerald-300"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Restart to Apply Update
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Mobile HTTPS Testing Tip */}
      <div className="flex items-start gap-3 rounded-2xl border border-[#1C2B45] bg-[#0D1524]/70 p-4 text-xs text-slate-400">
        <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[#7DD3FC]" />
        <p className="leading-relaxed">
          <span className="font-semibold text-slate-200">Mobile Wi-Fi &amp; PWA Tip:</span> Dev
          server runs over HTTPS (<span className="font-mono text-slate-300">basic-ssl</span>) with{' '}
          <span className="font-mono text-slate-300">host: true</span> so you can open the LAN
          URL on your phone, accept the self-signed certificate once, and use the microphone freely.
          Use &ldquo;Add to Home Screen&rdquo; to install VocaLab like a native app.
        </p>
      </div>

      {/* Signature Footer */}
      <footer className="flex items-center justify-center gap-2 pt-2 pb-1 text-xs text-slate-500">
        <AudioWaveform className="h-3.5 w-3.5 text-[#7DD3FC]/80" />
        <span>Crafted by Faizan</span>
      </footer>
    </div>
  );
};
