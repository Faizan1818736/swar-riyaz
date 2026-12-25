import React, { useEffect, useRef, useState } from 'react';
import {
  SlidersHorizontal,
  Waves,
  Smartphone,
  AudioWaveform,
  RefreshCw,
  Download,
  Palette,
  Check,
} from 'lucide-react';
import { ALL_SA_OPTIONS, midiToNoteName } from '../music/swaras';
import { sensitivityToRmsThreshold } from '../audio/pitchDetector';
import { useApp } from '../context/AppContext';
import { RangeFinder } from '../components/RangeFinder';
import { MicStatusBanner } from '../components/MicStatusBanner';
import {
  applyGlassMode,
  applyTheme,
  loadGlassMode,
  loadTheme,
  THEME_OPTIONS,
  type GlassMode,
  type ThemeId,
} from '../services/theme';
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
  const [activeTheme, setActiveTheme] = useState<ThemeId>(() => loadTheme());
  const [glassMode, setGlassMode] = useState<GlassMode>(() => loadGlassMode());
  const [otaStatus, setOtaStatus] = useState<OtaCheckResult | null>(null);
  const [checkingOta, setCheckingOta] = useState(false);

  const handleSelectTheme = (theme: ThemeId) => {
    setActiveTheme(theme);
    applyTheme(theme, true);
  };

  const handleToggleGlass = () => {
    const next: GlassMode = glassMode === 'on' ? 'off' : 'on';
    setGlassMode(next);
    applyGlassMode(next, true);
  };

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
      levelBarRef.current.style.backgroundColor = isOpen
        ? 'var(--brick-hit)'
        : 'var(--text-muted)';
    });
  }, [subscribePitch, settings.micSensitivity]);

  const thresholdPct = Math.min(
    95,
    Math.round(sensitivityToRmsThreshold(settings.micSensitivity) * 700)
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="font-display text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
          Settings &amp; Calibration
        </h1>
        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
          {classical
            ? 'Dial in your ideal theme, Sa, noise gate, tuning system, and pitch responsiveness.'
            : 'Personalize your studio palette, key, noise gate, tuning system, and labels.'}
        </p>
      </div>

      {/* Appearance Theme Picker (4 switchable studio palettes) */}
      <div className="studio-card rounded-2xl p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-display text-base font-bold text-[var(--text-primary)]">
            <Palette className="h-4 w-4 text-[var(--accent-primary)]" />
            Appearance
          </h2>
          <span className="text-[11px] font-medium text-[var(--text-muted)]">
            Instant switch · saved locally
          </span>
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {THEME_OPTIONS.map((t) => {
            const selected = activeTheme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                id={`btn-theme-${t.id}`}
                onClick={() => handleSelectTheme(t.id)}
                className={`group relative flex flex-col gap-2.5 rounded-xl border p-3 text-left transition active:scale-[0.98] ${
                  selected
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] ring-1 ring-[var(--accent-primary)]/60'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-base)]/75 hover:border-[var(--border-strong)]'
                }`}
              >
                {/* Mini dark-card swatch with 3 dots: surface, primary accent, brick */}
                <div
                  className="flex h-11 w-full items-center justify-between rounded-lg border border-white/[0.08] px-2.5"
                  style={{ backgroundColor: t.base }}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-3.5 w-3.5 rounded-full ring-1 ring-white/20"
                      style={{ backgroundColor: t.surface }}
                    />
                    <span
                      className="h-3.5 w-3.5 rounded-full shadow-sm"
                      style={{ backgroundColor: t.primary }}
                    />
                    <span
                      className="h-2.5 w-5 rounded-[2px]"
                      style={{ backgroundColor: t.brick }}
                    />
                  </div>
                  {selected && (
                    <span
                      className="flex h-5 w-5 items-center justify-center rounded-full"
                      style={{ backgroundColor: t.primary }}
                    >
                      <Check
                        className="h-3 w-3 stroke-[3]"
                        style={{ color: t.id === 'studio-coral' || t.id === 'carbon-champagne' ? '#09090B' : '#FFFFFF' }}
                      />
                    </span>
                  )}
                </div>

                <div>
                  <p className="text-xs font-semibold leading-tight text-[var(--text-primary)]">
                    {t.name}
                  </p>
                  <p className="mt-0.5 text-[10px] leading-tight text-[var(--text-muted)]">
                    {t.subtitle}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Frosted Glass Effect Toggle (ON by default, saved in vocalab_glass) */}
        <div className="mt-4 flex items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-3.5">
          <div>
            <p className="text-sm font-medium text-[var(--text-primary)]">
              Frosted Glass Effect
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Translucent backdrop blur on cards, header, and floating dock. Turn off for solid
              surfaces on older devices.
            </p>
          </div>
          <button
            type="button"
            id="toggle-frosted-glass"
            role="switch"
            aria-checked={glassMode === 'on'}
            onClick={handleToggleGlass}
            className={`relative h-7 w-12 shrink-0 rounded-full transition ${
              glassMode === 'on' ? 'bg-[var(--accent-primary)]' : 'bg-white/[0.14]'
            }`}
          >
            <span
              className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                glassMode === 'on' ? 'left-6' : 'left-1'
              }`}
            />
          </button>
        </div>
      </div>

      <MicStatusBanner compact />

      {/* 10-Second Guided Range Finder */}
      <RangeFinder />

      {/* Audio & Pitch Engine Controls */}
      <div className="studio-card rounded-2xl p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-display text-base font-bold text-[var(--text-primary)]">
          <SlidersHorizontal className="h-4 w-4 text-[var(--accent-primary)]" />
          Microphone &amp; Noise Gate
        </h2>

        <div className="mt-4 space-y-4">
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--text-secondary)]">Mic Sensitivity</span>
              <span className="tabular-nums font-mono font-semibold text-[var(--accent-secondary)]">
                {settings.micSensitivity}%
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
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
              <span className="w-14 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                {micStatus === 'active' ? 'Live In' : 'Offline'}
              </span>
              <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-[var(--bg-base)] ring-1 ring-[var(--border-subtle)]">
                <div
                  ref={levelBarRef}
                  className="h-full rounded-full bg-zinc-500 transition-[width] duration-75"
                  style={{ width: '0%' }}
                />
                <div
                  className="absolute inset-y-0 w-[2px] bg-[var(--accent-primary)]"
                  style={{ left: `${thresholdPct}%` }}
                  title="Noise gate threshold"
                />
              </div>
              <span className="text-[10px] text-[var(--accent-secondary)]">Gate</span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-4">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">Pitch-Line Smoothing</p>
              <p className="text-[11px] text-[var(--text-muted)]">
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
                settings.smoothingEnabled
                  ? 'bg-[var(--accent-primary)]'
                  : 'bg-white/[0.12]'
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
        <h2 className="flex items-center gap-2 font-display text-base font-bold text-[var(--text-primary)]">
          <Waves className="h-4 w-4 text-[var(--accent-primary)]" />
          Tuning, Labels &amp; Defaults
        </h2>

        <div className="mt-4 divide-y divide-[var(--border-subtle)]">
          {/* Show Indian Classical Terms Toggle */}
          <div className="flex items-center justify-between gap-4 pb-4">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                Show Indian Classical Terms
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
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
                settings.showClassicalTerms
                  ? 'bg-[var(--accent-primary)]'
                  : 'bg-white/[0.12]'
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
              <p className="text-sm font-medium text-[var(--text-primary)]">Tuning System</p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {classical
                  ? 'Just Intonation matches harmonic tanpura ratios (5/4 Ga, 3/2 Pa); Equal matches modern keyboards.'
                  : 'Just Intonation matches harmonic drone ratios (5/4 major 3rd, 3/2 fifth); Equal matches modern keyboards.'}
              </p>
            </div>
            <div className="inline-flex shrink-0 rounded-lg bg-[var(--bg-base)] p-0.5 ring-1 ring-[var(--border-subtle)]">
              {(['just', 'equal'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => updateSettings({ tuningSystem: t })}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    settings.tuningSystem === t
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
              <p className="text-sm font-medium text-[var(--text-primary)]">
                {classical ? 'Default Root Sa' : 'Default Key'}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Currently set to {midiToNoteName(settings.rootSaMidi)} (range C2–B4).
              </p>
            </div>
            <select
              aria-label={classical ? 'Default root Sa' : 'Default key'}
              value={settings.rootSaMidi}
              onChange={(e) => updateSettings({ rootSaMidi: Number(e.target.value) })}
              className="tabular-nums min-h-[40px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-base)] px-3 font-mono text-xs font-semibold text-[var(--accent-secondary)] outline-none focus:border-[var(--accent-primary)]"
            >
              {ALL_SA_OPTIONS.map((opt) => (
                <option
                  key={opt.id}
                  value={opt.midi}
                  className="bg-[#131317] text-[#F4F4F5]"
                >
                  {opt.label} ({opt.frequency.toFixed(1)} Hz){opt.hint ? ` · ${opt.hint}` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Default Background Drone Pattern */}
          <div className="flex flex-col gap-2 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                {classical ? 'Tanpura Pattern' : 'Background Drone Pattern'}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {classical
                  ? 'Choose fifth (Sa–Pa–Sa) or fourth (Sa–Ma–Sa) drone string tuning.'
                  : 'Choose fifth (Root + 5th) or fourth (Root + 4th) anchor drone tuning.'}
              </p>
            </div>
            <div className="inline-flex shrink-0 rounded-lg bg-[var(--bg-base)] p-0.5 ring-1 ring-[var(--border-subtle)]">
              {(['sa-pa-sa', 'sa-ma-sa'] as const).map((pattern) => (
                <button
                  key={pattern}
                  type="button"
                  onClick={() => updateSettings({ tanpuraPattern: pattern })}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    settings.tanpuraPattern === pattern
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
          <h2 className="flex items-center gap-2 font-display text-base font-bold text-[var(--text-primary)]">
            <Download className="h-4 w-4 text-[var(--accent-primary)]" />
            App Updates
          </h2>
          <span className="tabular-nums rounded-lg bg-[var(--bg-base)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--accent-secondary)] ring-1 ring-[var(--border-subtle)]">
            {otaStatus?.currentBundleId ?? 'Checking…'}
          </span>
        </div>

        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2 text-xs">
            <span
              className="mt-1 h-2 w-2 shrink-0 rounded-full"
              style={{
                backgroundColor:
                  otaStatus?.status === 'update-ready'
                    ? 'var(--brick-hit)'
                    : otaStatus?.status === 'offline-or-error'
                    ? 'var(--pitch-close)'
                    : 'var(--accent-primary)',
              }}
            />
            <div className="min-w-0">
              <p className="font-medium text-[var(--text-primary)]">
                {otaStatus?.status === 'update-ready'
                  ? 'Update ready to install'
                  : otaStatus?.status === 'offline-or-error'
                  ? 'Update check failed'
                  : otaStatus?.status === 'web'
                  ? 'Running on Web / Vercel'
                  : 'Up to date'}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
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
              className="btn-studio-secondary inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingOta ? 'animate-spin' : ''}`} />
              {checkingOta ? 'Checking…' : 'Check for Updates'}
            </button>

            {otaStatus?.status === 'update-ready' && (
              <button
                type="button"
                id="btn-restart-apply-ota"
                onClick={() => void applyOtaUpdate()}
                className="btn-studio-primary inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Restart to Apply Update
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Mobile HTTPS Testing Tip */}
      <div className="flex items-start gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 p-4 text-xs text-[var(--text-secondary)]">
        <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-secondary)]" />
        <p className="leading-relaxed">
          <span className="font-semibold text-[var(--text-primary)]">Mobile Wi-Fi &amp; PWA Tip:</span>{' '}
          Dev server runs over HTTPS (<span className="font-mono text-[var(--text-primary)]">basic-ssl</span>) with{' '}
          <span className="font-mono text-[var(--text-primary)]">host: true</span> so you can open
          the LAN URL on your phone, accept the self-signed certificate once, and use the microphone
          freely. Use &ldquo;Add to Home Screen&rdquo; to install VocaLab like a native app.
        </p>
      </div>

      {/* Signature Footer */}
      <footer className="flex items-center justify-center gap-2 pt-2 pb-1 text-xs text-[var(--text-muted)]">
        <AudioWaveform className="h-3.5 w-3.5 text-[var(--accent-secondary)]" />
        <span>Crafted by Faizan</span>
      </footer>
    </div>
  );
};
