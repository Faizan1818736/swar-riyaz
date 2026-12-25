export type AppTab = 'riyaz' | 'lessons' | 'song' | 'ear' | 'settings';

export type TalaId = 'keherwa' | 'teentaal' | 'dadra';

export interface ReferencePitchPoint {
  timeMs: number; // Song timeline ms
  frequency: number | null;
  clarity: number;
}

export type MicStatus = 'idle' | 'requesting' | 'active' | 'denied' | 'error';

export type TuningSystem = 'equal' | 'just';

export type ScaleMode = 'all12' | 'shuddha';

export type TanpuraPattern = 'sa-pa-sa' | 'sa-ma-sa';

export type OctaveIndex = -1 | 0 | 1; // Mandra (-1), Madhya (0), Taar (+1)

export interface SwaraDefinition {
  semitone: number; // 0..11
  short: string; // S, r, R, g, G, m, M, P, d, D, n, N
  name: string; // Shuddha Sa, Komal Re, ...
  hindiName: string; // सा, रे॒, रे, ...
  isShuddha: boolean; // True for Bilawal thaat notes (S, R, G, m, P, D, N)
  isAnchor: boolean; // True for S and P (highlighted grid lines)
  justRatio: number; // Just intonation ratio relative to Sa
}

export interface SwaraPitchInfo {
  semitone: number; // 0..11
  octave: number; // -2..+2 relative to root Sa (Mandra=-1, Madhya=0, Taar=+1)
  absoluteSemitone: number; // octave * 12 + semitone (floatable or integer)
  short: string; // e.g., "r"
  displayShort: string; // with combining dot below/above if Mandra/Taar
  name: string; // e.g., "Komal Re"
  octaveLabel: 'Mandra' | 'Madhya' | 'Taar' | 'Ati-Mandra' | 'Ati-Taar';
  targetFrequency: number;
  centsOffset: number; // -50..+50 relative to nearest swara
  isShuddha: boolean;
  isAnchor: boolean;
}

export interface PitchSample {
  time: number; // performance.now() ms
  frequency: number | null; // Smoothed Hz or null when silent/gated
  rawFrequency: number | null; // Unsmoothed YIN Hz
  rms: number; // 0..1
  clarity: number; // 0..1 confidence from YIN
  semitonesFromSa: number | null; // Continuous semitone position relative to Sa (0 = Madhya Sa)
  centsOffset: number | null; // Relative to nearest swara (or target)
  nearestSwara: SwaraPitchInfo | null;
}

export interface NotePreset {
  id: string; // e.g., "C#3"
  label: string; // e.g., "C#3"
  midi: number; // e.g., 49
  frequency: number; // Hz at A4=440
  hint?: string; // e.g., "Male" | "Female"
}

export interface LessonNote {
  semitone: number; // 0..11
  octave: OctaveIndex; // -1, 0, 1
  beats: number; // duration in beats (e.g., 1, 2, 4)
  label?: string; // optional lyric/hint
}

export interface LessonDefinition {
  id: string;
  title: string;
  subtitle: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  description: string;
  defaultBpm: number;
  scaleMode: ScaleMode;
  notes: LessonNote[];
}

export interface LessonNoteFeedback {
  noteIndex: number;
  displayShort: string;
  name: string;
  accuracyPercent: number; // 0..100
  avgCentsOffset: number | null; // negative = flat, positive = sharp
  hitSamples: number;
  totalSamples: number;
  status: 'great' | 'close' | 'needs-work' | 'missed';
}

export interface LessonResult {
  lessonId: string;
  overallScore: number; // 0..100
  inTunePercent: number; // % of sung samples within ±15 cents
  completedAt: number;
  bpm: number;
  feedback: LessonNoteFeedback[];
}

export interface AppSettings {
  rootSaMidi: number; // C2 (36) to B4 (71)
  tuningSystem: TuningSystem;
  scaleMode: ScaleMode;
  micSensitivity: number; // 0..100 (higher = more sensitive = lower RMS gate threshold)
  smoothingEnabled: boolean;
  tanpuraPattern: TanpuraPattern;
  tanpuraVolume: number; // 0..1
  referenceVolume: number; // 0..1
  referenceMuted: boolean;
  metronomeEnabled: boolean;
  zoomSemitones: number; // Visible vertical span in semitones (10..30)
  talaId: TalaId;
  talaBpm: number;
  talaVolume: number; // 0..1
  showClassicalTerms: boolean; // False = plain English labels, True = Indian classical jargon
}

export interface EarStats {
  currentStreak: number;
  bestStreak: number;
  totalHits: number;
}
