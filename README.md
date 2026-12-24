# SwarRiyaz

A mobile-first Indian Classical (Hindustani) vocal learning web app (PWA) built from scratch with React, TypeScript, Vite, Tailwind CSS v4, and the native Web Audio API.

## Features

- **Live 60fps Pitch Graph (`PitchGraph.tsx`)**: DPR-aware scrolling `<canvas>` with active swara grid lines (`Sa` and `Pa` highlighted), auto-centering, vertical zoom, color-coded glowing pitch trace (`±15¢` green, `±16–35¢` amber, `>35¢` red), and a live HUD with swara, octave indicator, frequency (Hz), and cents-deviation meter.
- **Native Pitch Detection (`src/audio/pitchDetector.ts`)**: Custom YIN autocorrelation detector (70 Hz – 1100 Hz) with parabolic interpolation, adjustable RMS noise gate, and toggleable median + adaptive EMA smoothing.
- **Tanpura Drone (`src/audio/tanpuraSynth.ts`)**: Looping 4-string `Sa–Pa–Sa` / `Sa–Ma–Sa` Web Audio synthesizer dynamically retuned to the selected root `Sa`.
- **Harmonium Reference Synth (`src/audio/referenceSynth.ts`)**: Filtered reed-like guide tone with independent volume and mute/solo toggle, plus metronome click.
- **Hindustani Music Theory Engine (`src/music/swaras.ts`)**: Dynamic `Sa` from `C2` to `B4` with quick presets, all 12 swaras across 3 octaves (Mandra / Madhya / Taar), Equal Temperament vs. Just Intonation, and Shuddha-only filtering.
- **4 Core Modes**:
  1. **Free Riyaz** — Open scrolling pitch graph, tanpura drone, `Sa` selector, and swara grid toggle.
  2. **Guided Lessons** — 6 progressive lessons (*Long Sa Hold*, *Shuddha Sargam*, *Alankar 1*, *Alankar 2*, *Komal Swara Drill*, *Jump & Pitch Control*) with scrolling target note blocks, BPM (`40–140`), metronome, reference guide mute/volume toggle, and note-by-note accuracy feedback.
  3. **Ear Training** — Random swara playback over tanpura; hold within `±20¢` for `0.8s` to score, with streak tracking in `localStorage`.
  4. **Settings & Calibration** — 10-second Quick Range Finder to suggest your ideal `Sa`, live mic sensitivity / RMS noise gate bar, smoothing toggle, and tuning system preferences.

## Development

```bash
npm install
npm run dev
```

The dev server uses `@vitejs/plugin-basic-ssl` with `host: true`, serving over HTTPS so you can open the printed local Wi-Fi URL on a phone (accepting the self-signed certificate once) and test microphone pitch tracking directly on mobile.

## Build & Verify

```bash
npx tsc --noEmit
npm run build
npm run lint
```

## Project Structure

```text
public/
├── icons/icon.svg
├── manifest.json
└── sw.js
src/
├── audio/       # audioEngine, pitchDetector (YIN), tanpuraSynth, referenceSynth
├── components/  # PitchGraph, Controls, LessonPlayer, EarTrainer, RangeFinder, MicStatusBanner, SwaraGlyph
├── context/     # AppContext (localStorage settings, 60fps pitch loop, stats)
├── music/       # swaras (12 swaras, tuning math), lessons (6 progressive drills)
├── pages/       # FreeRiyazPage, LessonsPage, EarTrainerPage, SettingsPage
├── App.tsx
├── index.css
├── main.tsx
└── types.ts
```
