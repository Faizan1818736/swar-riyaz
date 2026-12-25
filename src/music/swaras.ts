import type {
  NotePreset,
  ScaleMode,
  SwaraDefinition,
  SwaraPitchInfo,
  TuningSystem,
} from '../types';

export const NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

export const MIN_SA_MIDI = 36; // C2
export const MAX_SA_MIDI = 71; // B4
export const DEFAULT_SA_MIDI = 49; // C#3 (Male standard - Kali 1)

export const SWARAS: readonly SwaraDefinition[] = [
  { semitone: 0, short: 'S', name: 'Shuddha Sa', hindiName: 'सा', isShuddha: true, isAnchor: true, justRatio: 1 },
  { semitone: 1, short: 'r', name: 'Komal Re', hindiName: 'रे॒', isShuddha: false, isAnchor: false, justRatio: 16 / 15 },
  { semitone: 2, short: 'R', name: 'Shuddha Re', hindiName: 'रे', isShuddha: true, isAnchor: false, justRatio: 9 / 8 },
  { semitone: 3, short: 'g', name: 'Komal Ga', hindiName: 'ग॒', isShuddha: false, isAnchor: false, justRatio: 6 / 5 },
  { semitone: 4, short: 'G', name: 'Shuddha Ga', hindiName: 'ग', isShuddha: true, isAnchor: false, justRatio: 5 / 4 },
  { semitone: 5, short: 'm', name: 'Shuddha Ma', hindiName: 'म', isShuddha: true, isAnchor: false, justRatio: 4 / 3 },
  { semitone: 6, short: 'M', name: 'Tivra Ma', hindiName: 'म॑', isShuddha: false, isAnchor: false, justRatio: 45 / 32 },
  { semitone: 7, short: 'P', name: 'Pa', hindiName: 'प', isShuddha: true, isAnchor: true, justRatio: 3 / 2 },
  { semitone: 8, short: 'd', name: 'Komal Dha', hindiName: 'ध॒', isShuddha: false, isAnchor: false, justRatio: 8 / 5 },
  { semitone: 9, short: 'D', name: 'Shuddha Dha', hindiName: 'ध', isShuddha: true, isAnchor: false, justRatio: 5 / 3 },
  { semitone: 10, short: 'n', name: 'Komal Ni', hindiName: 'नि॒', isShuddha: false, isAnchor: false, justRatio: 9 / 5 },
  { semitone: 11, short: 'N', name: 'Shuddha Ni', hindiName: 'नि', isShuddha: true, isAnchor: false, justRatio: 15 / 8 },
];

export const SHUDDHA_SEMITONES = SWARAS.filter((s) => s.isShuddha).map((s) => s.semitone);

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
  const note = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${note}${octave}`;
}

export function frequencyToMidi(frequency: number): number {
  return 69 + 12 * Math.log2(frequency / 440);
}

/**
 * Returns sharp-based Western scientific pitch notation (e.g., A2, C#3, A3, C4)
 * for an integer semitone offset relative to the active root Sa MIDI note.
 */
export function semitoneOffsetToWesternNote(
  rootSaMidi: number,
  semitoneOffsetFromSa: number
): string {
  return midiToNoteName(rootSaMidi + Math.round(semitoneOffsetFromSa));
}

export interface MidiSwaraInfo {
  midi: number;
  semitone: number; // 0..11 relative to Sa
  octave: number; // -2..+2 relative to Sa (Mandra=-1, Madhya=0, Taar=+1)
  short: string; // S, r, R, g, G, m, M, P, d, D, n, N
  name: string;
  isShuddha: boolean;
  isAnchor: boolean;
  westernNote: string; // e.g., C#3, A3, C4
}

export function getSwaraForMidi(midi: number, rootSaMidi: number): MidiSwaraInfo {
  const diff = midi - rootSaMidi;
  const semitone = ((diff % 12) + 12) % 12;
  const octave = Math.floor(diff / 12);
  const def = SWARAS[semitone];
  return {
    midi,
    semitone,
    octave,
    short: def.short,
    name: def.name,
    isShuddha: def.isShuddha,
    isAnchor: def.isAnchor,
    westernNote: midiToNoteName(midi),
  };
}

export type NoteLabelMode = 'abc' | 'both' | 'swara' | 'minimal';

const NOTE_LABEL_MODE_KEY = 'swarriyaz_note_label_mode_v1';

export function loadNoteLabelMode(): NoteLabelMode {
  try {
    const raw = window.localStorage.getItem(NOTE_LABEL_MODE_KEY);
    if (raw === 'abc' || raw === 'both' || raw === 'swara' || raw === 'minimal') return raw;
  } catch {
    // Ignore storage access errors
  }
  return 'abc';
}

export function saveNoteLabelMode(mode: NoteLabelMode): void {
  try {
    window.localStorage.setItem(NOTE_LABEL_MODE_KEY, mode);
  } catch {
    // Ignore storage quota/access errors
  }
}

export const ALL_SA_OPTIONS: NotePreset[] = Array.from(
  { length: MAX_SA_MIDI - MIN_SA_MIDI + 1 },
  (_, idx) => {
    const midi = MIN_SA_MIDI + idx;
    const label = midiToNoteName(midi);
    return {
      id: label,
      label,
      midi,
      frequency: midiToFrequency(midi),
      hint: midi === 49 ? 'Male' : midi === 56 ? 'Female' : undefined,
    };
  }
);

export const QUICK_SA_PRESETS: NotePreset[] = [
  { id: 'C3', label: 'C3', midi: 48, frequency: midiToFrequency(48), hint: 'Low M' },
  { id: 'C#3', label: 'C#3', midi: 49, frequency: midiToFrequency(49), hint: 'Male' },
  { id: 'D3', label: 'D3', midi: 50, frequency: midiToFrequency(50), hint: 'High M' },
  { id: 'G3', label: 'G3', midi: 55, frequency: midiToFrequency(55), hint: 'Low F' },
  { id: 'G#3', label: 'G#3', midi: 56, frequency: midiToFrequency(56), hint: 'Female' },
  { id: 'A3', label: 'A3', midi: 57, frequency: midiToFrequency(57), hint: 'High F' },
];

export function formatSwaraNotation(short: string, octave: number): string {
  if (octave <= -1) return `${short}\u0323`; // dot below (Mandra)
  if (octave >= 1) return `${short}\u0307`; // dot above (Taar)
  return short;
}

export function getOctaveLabel(
  octave: number
): 'Ati-Mandra' | 'Mandra' | 'Madhya' | 'Taar' | 'Ati-Taar' {
  if (octave <= -2) return 'Ati-Mandra';
  if (octave === -1) return 'Mandra';
  if (octave === 0) return 'Madhya';
  if (octave === 1) return 'Taar';
  return 'Ati-Taar';
}

export function formatOctaveLabel(octave: number, showClassical: boolean): string {
  if (showClassical) return getOctaveLabel(octave);
  if (octave <= -2) return 'Very Low';
  if (octave === -1) return 'Low';
  if (octave === 0) return 'Mid';
  if (octave === 1) return 'High';
  return 'Very High';
}

/**
 * Replaces Indian classical vocal terms with plain English equivalents when
 * `showClassical` is false (default). Leaves text untouched when true.
 */
export function localizeClassicalText(text: string, showClassical: boolean): string {
  if (showClassical) return text;
  return text
    .replace(/\bAti-Mandra\b/g, 'Very Low')
    .replace(/\bAti-Taar\b/g, 'Very High')
    .replace(/\bMandra\s*\(Low-Octave\s*Kharaj\)/gi, 'Low Octave')
    .replace(/\bMandra\b/g, 'Low')
    .replace(/\bMadhya\b/g, 'Mid')
    .replace(/\bTaar\s+Sa\b/g, 'High Root')
    .replace(/\bTaar\b/g, 'High')
    .replace(/\bKharaj\b/g, 'Low Range')
    .replace(/\bSargam\b/g, 'Scale')
    .replace(/\bAlankars\b/g, 'Patterns')
    .replace(/\bAlankar\b/g, 'Pattern')
    .replace(/\bSa[–-]Pa[–-]Sa\b/g, 'Root + 5th')
    .replace(/\bSa[–-]Ma[–-]Sa\b/g, 'Root + 4th')
    .replace(/\bTanpura\b/g, 'Background Drone')
    .replace(/\btanpura\b/g, 'background drone')
    .replace(/\bIn-Sur\b/g, 'On Pitch')
    .replace(/\bin-sur\b/g, 'on pitch')
    .replace(/\bFree Riyaz\b/g, 'Free Practice')
    .replace(/\bRiyaz\b/g, 'Practice')
    .replace(/\bShuddha\s+Sa\b/g, 'Root')
    .replace(/\bKomal\s+Re\b/g, 'Minor 2nd')
    .replace(/\bShuddha\s+Re\b/g, 'Major 2nd')
    .replace(/\bKomal\s+Ga\b/g, 'Minor 3rd')
    .replace(/\bShuddha\s+Ga\b/g, 'Major 3rd')
    .replace(/\bShuddha\s+Ma\b/g, 'Perfect 4th')
    .replace(/\bTivra\s+Ma\b/g, 'Augmented 4th')
    .replace(/\bKomal\s+Dha\b/g, 'Minor 6th')
    .replace(/\bShuddha\s+Dha\b/g, 'Major 6th')
    .replace(/\bKomal\s+Ni\b/g, 'Minor 7th')
    .replace(/\bShuddha\s+Ni\b/g, 'Major 7th')
    .replace(/\bShuddha\b/g, 'Major')
    .replace(/\bKomal\s*&\s*Tivra\s+Swaras\b/gi, 'Chromatic Notes')
    .replace(/\bSwaras\b/g, 'Notes')
    .replace(/\bswaras\b/g, 'notes')
    .replace(/\bswara\b/g, 'note')
    .replace(/\bSwara\b/g, 'Note')
    .replace(/\bmeend\b/gi, 'glide')
    .replace(/\bThaats\b/g, 'scales')
    .replace(/\bTala\b/g, 'Rhythm')
    .replace(/\bPa\b/g, '5th')
    .replace(/\bSa\b/g, 'Root');
}

export function getSwaraFrequency(
  semitone: number,
  octave: number,
  saFreq: number,
  tuningSystem: TuningSystem
): number {
  const normalizedSemi = ((semitone % 12) + 12) % 12;
  const octaveCarry = Math.floor(semitone / 12);
  const totalOctave = octave + octaveCarry;

  if (tuningSystem === 'just') {
    return saFreq * Math.pow(2, totalOctave) * SWARAS[normalizedSemi].justRatio;
  }
  return saFreq * Math.pow(2, totalOctave + normalizedSemi / 12);
}

export function getCentsDifference(frequency: number, targetFrequency: number): number {
  return 1200 * Math.log2(frequency / targetFrequency);
}

export function getSemitonesFromSa(frequency: number, saFreq: number): number {
  return 12 * Math.log2(frequency / saFreq);
}

/**
 * Returns the nearest swara relative to Sa using the active tuning system.
 * Note: For pitch tracking accuracy display, always checks either all 12 swaras
 * or only Shuddha swaras depending on scaleMode (defaults to 'all12').
 */
export function findNearestSwara(
  frequency: number,
  saFreq: number,
  tuningSystem: TuningSystem,
  scaleMode: ScaleMode = 'all12'
): SwaraPitchInfo {
  const approxSemiFromSa = getSemitonesFromSa(frequency, saFreq);
  const baseAbsSemi = Math.round(approxSemiFromSa);

  let bestInfo: SwaraPitchInfo | null = null;
  let bestAbsCents = Infinity;

  const searchRadius = scaleMode === 'shuddha' ? 3 : 2;
  for (let absSemi = baseAbsSemi - searchRadius; absSemi <= baseAbsSemi + searchRadius; absSemi++) {
    const semitone = ((absSemi % 12) + 12) % 12;
    const def = SWARAS[semitone];
    if (scaleMode === 'shuddha' && !def.isShuddha) continue;

    const octave = Math.floor(absSemi / 12);
    const targetFreq = getSwaraFrequency(semitone, octave, saFreq, tuningSystem);
    const cents = getCentsDifference(frequency, targetFreq);
    const absCents = Math.abs(cents);

    if (absCents < bestAbsCents) {
      bestAbsCents = absCents;
      bestInfo = {
        semitone,
        octave,
        absoluteSemitone: absSemi,
        short: def.short,
        displayShort: formatSwaraNotation(def.short, octave),
        name: def.name,
        octaveLabel: getOctaveLabel(octave),
        targetFrequency: targetFreq,
        centsOffset: cents,
        isShuddha: def.isShuddha,
        isAnchor: def.isAnchor,
      };
    }
  }

  // Fallback shouldn't happen, but guarantees non-null return
  if (!bestInfo) {
    const def = SWARAS[0];
    return {
      semitone: 0,
      octave: 0,
      absoluteSemitone: 0,
      short: def.short,
      displayShort: def.short,
      name: def.name,
      octaveLabel: 'Madhya',
      targetFrequency: saFreq,
      centsOffset: getCentsDifference(frequency, saFreq),
      isShuddha: true,
      isAnchor: true,
    };
  }

  return bestInfo;
}

export interface PitchZone {
  label: 'On Pitch' | 'Close' | 'Off';
  color: string;
  glow: string;
  textClass: string;
}

export function getPitchZone(absCents: number): PitchZone {
  if (absCents <= 15) {
    return {
      label: 'On Pitch',
      color: '#34D399',
      glow: 'rgba(52, 211, 153, 0.52)',
      textClass: 'text-[var(--brick-hit)]',
    };
  }
  if (absCents <= 35) {
    return {
      label: 'Close',
      color: '#FBBF24',
      glow: 'rgba(251, 191, 36, 0.45)',
      textClass: 'text-[var(--pitch-close)]',
    };
  }
  return {
    label: 'Off',
    color: '#F43F5E',
    glow: 'rgba(244, 63, 94, 0.45)',
    textClass: 'text-[var(--brick-miss)]',
  };
}

/**
 * Generates horizontal grid swara entries for a given vertical semitone range.
 */
export interface GridSwaraLine {
  absoluteSemitone: number;
  semitone: number;
  octave: number;
  positionSemitones: number; // Exact pitch height relative to Sa (reflects Just vs Equal)
  short: string;
  displayShort: string;
  name: string;
  isShuddha: boolean;
  isAnchor: boolean;
  frequency: number;
}

export function getGridSwaraLines(
  minSemi: number,
  maxSemi: number,
  saFreq: number,
  tuningSystem: TuningSystem,
  scaleMode: ScaleMode
): GridSwaraLine[] {
  const start = Math.floor(minSemi) - 1;
  const end = Math.ceil(maxSemi) + 1;
  const lines: GridSwaraLine[] = [];

  for (let absSemi = start; absSemi <= end; absSemi++) {
    const semitone = ((absSemi % 12) + 12) % 12;
    const def = SWARAS[semitone];
    if (scaleMode === 'shuddha' && !def.isShuddha) continue;

    const octave = Math.floor(absSemi / 12);
    const freq = getSwaraFrequency(semitone, octave, saFreq, tuningSystem);
    const positionSemitones = getSemitonesFromSa(freq, saFreq);

    lines.push({
      absoluteSemitone: absSemi,
      semitone,
      octave,
      positionSemitones,
      short: def.short,
      displayShort: formatSwaraNotation(def.short, octave),
      name: def.name,
      isShuddha: def.isShuddha,
      isAnchor: def.isAnchor,
      frequency: freq,
    });
  }

  return lines;
}

/**
 * Suggests an ideal root Sa MIDI note based on the singer's lowest and highest comfortable frequencies.
 * In Hindustani singing, a comfortable Sa typically allows singing down to Mandra Pa (-5) or Dha (-3)
 * and up to Taar Sa (+12) to Taar Pa (+19).
 */
export function suggestIdealSaMidi(lowFreq: number, highFreq: number): {
  recommendedMidi: number;
  rangeSemitones: number;
  voiceHint: string;
} {
  const lowMidi = frequencyToMidi(Math.max(65, Math.min(lowFreq, highFreq)));
  const highMidi = frequencyToMidi(Math.max(lowFreq, highFreq));
  const span = Math.max(0, highMidi - lowMidi);

  // Target Sa around 5 semitones above lowest note, nudged slightly by span so Taar Sa stays reachable
  const offsetAboveLow = span >= 17 ? 5 : Math.max(3, Math.round(span * 0.32));
  const rawIdeal = Math.round(lowMidi + offsetAboveLow);
  const recommendedMidi = Math.max(MIN_SA_MIDI, Math.min(MAX_SA_MIDI, rawIdeal));

  let voiceHint = 'Versatile Mid Range';
  if (recommendedMidi <= 47) voiceHint = 'Deep Baritone / Bass (Low Mandra)';
  else if (recommendedMidi <= 52) voiceHint = 'Classic Male Scale (C3 – D#3)';
  else if (recommendedMidi <= 55) voiceHint = 'Higher Male / Alto Range (E3 – G3)';
  else if (recommendedMidi <= 59) voiceHint = 'Classic Female Scale (G#3 – B3)';
  else voiceHint = 'High Female / Soprano Scale';

  return {
    recommendedMidi,
    rangeSemitones: Math.round(span),
    voiceHint,
  };
}
