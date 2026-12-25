import type { ScaleMode } from '../types';

export interface LessonStep {
  semitoneOffset: number; // Relative to active root Sa (0 = Madhya Sa, -1 = N., 12 = Ṡ)
  holdSec: number; // Required steady hold duration in seconds
  swara: string; // Bhatkhande short label (S, r, R, g, G, m, M, P, d, D, n, N, P., D., N., Ṡ)
  hint?: string;
}

export interface CourseChapter {
  id: number;
  title: string;
  subtitle: string;
  note?: string; // Optional safety or practice tip displayed in chapter header
}

export interface CourseLesson {
  id: string;
  number: number; // 1..20
  chapter: number; // 1..6
  title: string;
  description: string;
  goalText: string;
  toleranceCents: number;
  scaleMode: ScaleMode;
  steps: LessonStep[];
}

const PROGRESS_STORAGE_KEY = 'swarriyaz_lesson_progress';

export function loadCompletedLessons(): Set<string> {
  try {
    const raw = window.localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === 'string'));
    }
    if (parsed && typeof parsed === 'object' && 'completed' in parsed) {
      const list = (parsed as { completed: unknown }).completed;
      if (Array.isArray(list)) {
        return new Set(list.filter((item): item is string => typeof item === 'string'));
      }
    }
  } catch {
    // Ignore storage access or parse errors
  }
  return new Set();
}

export function saveCompletedLessons(completed: Set<string>): void {
  try {
    window.localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(Array.from(completed)));
  } catch {
    // Ignore storage quota/access errors
  }
}

/** Convenience helper to keep step definitions concise and error-free */
const SWARA_OFFSET_MAP: Record<string, number> = {
  'P.': -5,
  'D.': -3,
  'N.': -1,
  S: 0,
  r: 1,
  R: 2,
  g: 3,
  G: 4,
  m: 5,
  M: 6,
  P: 7,
  d: 8,
  D: 9,
  n: 10,
  N: 11,
  'Ṡ': 12,
};

function step(swara: string, holdSec: number, hint?: string): LessonStep {
  return {
    semitoneOffset: SWARA_OFFSET_MAP[swara] ?? 0,
    holdSec,
    swara,
    hint,
  };
}

function seq(swaras: string[], holdSec: number, hint?: string): LessonStep[] {
  return swaras.map((sw) => step(sw, holdSec, hint));
}

export const COURSE_CHAPTERS: CourseChapter[] = [
  {
    id: 1,
    title: 'Stage 1 — Pitch Lock & Core Notes',
    subtitle: 'Anchor steadily from Root through the 5th (Sa to Pa)',
  },
  {
    id: 2,
    title: 'Stage 2 — Full Octave & High Control',
    subtitle: '6th, 7th, High Root & full 8-note scale (Dha to Taar Sa)',
  },
  {
    id: 3,
    title: 'Stage 3 — Smooth Glides & Breath Control',
    subtitle: 'Relaxed low-octave control & connected Mandra / Kharaj breath holds',
    note: 'Sing softly with a relaxed throat — stop immediately if your throat feels strained.',
  },
  {
    id: 4,
    title: 'Stage 4 — Vocal Agility & Speed Runs',
    subtitle: '2-, 3-, and 4-note patterns & ladders (Alankars)',
  },
  {
    id: 5,
    title: 'Stage 5 — Ear Jumps & Melodic Intervals',
    subtitle: '5ths, triads, alternating 3rds & clean octave leaps',
  },
  {
    id: 6,
    title: 'Stage 6 — 12-Note Expression Scales',
    subtitle: 'Minor, romantic, bright & half-step scales (Komal & Tivra)',
  },
];

export const COURSE_LESSONS: CourseLesson[] = [
  // ─── Chapter 1 — Core Notes: Sa to Pa (Hold & Lock) ───
  {
    id: 'ch1-hold-sa',
    number: 1,
    chapter: 1,
    title: 'Hold Sa',
    description: 'Anchor your voice on your root pitch Sa with steady, relaxed breath.',
    goalText: 'Keep Madhya Sa glowing green for 4 full seconds.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: [step('S', 4, 'Breathe low, relax your jaw, and melt into the tanpura Sa.')],
  },
  {
    id: 'ch1-meet-re',
    number: 2,
    chapter: 1,
    title: 'Meet Re',
    description: 'Step gently one whole tone above Sa to Shuddha Re and return home.',
    goalText: 'Hold Re steadily for 3.5 seconds before resolving back to Sa.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: [
      step('S', 2, 'Settle firmly on Sa first.'),
      step('R', 3.5, 'Lift smoothly one full step to bright Shuddha Re.'),
      step('S', 2, 'Return cleanly to Sa.'),
    ],
  },
  {
    id: 'ch1-meet-ga',
    number: 3,
    chapter: 1,
    title: 'Meet Ga',
    description: 'Discover the sweet harmonic third (Shuddha Ga) above your anchor Sa.',
    goalText: 'Lock Shuddha Ga cleanly against the drone for 3.5 seconds.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: [
      step('S', 1.5, 'Start centered on Sa.'),
      step('R', 1.5, 'Pass through Re.'),
      step('G', 3.5, 'Let Ga ring sweet and bright — avoid singing flat.'),
      step('R', 1.5, 'Step gently down to Re.'),
      step('S', 2, 'Settle back on Sa.'),
    ],
  },
  {
    id: 'ch1-meet-ma',
    number: 4,
    chapter: 1,
    title: 'Meet Shuddha Ma',
    description: 'Climb to the calm fourth degree (Shuddha Ma) just below Pa.',
    goalText: 'Keep Shuddha Ma steady for 3.5 seconds without drifting sharp.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: [
      step('S', 1.5, 'Anchor on Sa.'),
      step('R', 1.5, 'Step to Re.'),
      step('G', 1.5, 'Step to Ga.'),
      step('m', 3.5, 'Keep Ma rounded and half a step above Ga.'),
      step('G', 1.5, 'Ease down to Ga.'),
      step('R', 1.5, 'Step to Re.'),
      step('S', 2, 'Resolve softly on Sa.'),
    ],
  },
  {
    id: 'ch1-lock-pa',
    number: 5,
    chapter: 1,
    title: 'Lock Pa (The 5th)',
    description: 'Reach Pa — the second strongest pillar of Hindustani music after Sa.',
    goalText: 'Hold Pa rock-steady for 4 seconds inside the drone fifth.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: [
      step('S', 2, 'Ground yourself on Sa.'),
      step('R', 1, 'Flow through Re.'),
      step('G', 1, 'Flow through Ga.'),
      step('m', 1, 'Flow through Ma.'),
      step('P', 4, 'Lock into the open ringing fifth (Pa).'),
      step('m', 1, 'Descend through Ma.'),
      step('G', 1, 'Descend through Ga.'),
      step('R', 1, 'Descend through Re.'),
      step('S', 2, 'Return home to Sa.'),
    ],
  },

  // ─── Chapter 2 — Upper Scale: Dha to Taar Sa ───
  {
    id: 'ch2-reach-dha',
    number: 6,
    chapter: 2,
    title: 'Reach Dha',
    description: 'Rise comfortably above Pa to Shuddha Dha with light head-mix resonance.',
    goalText: 'Hold Shuddha Dha steadily for 3.5 seconds.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: [
      step('P', 1.5, 'Start easily on Pa.'),
      step('D', 3.5, 'Open your palate and float up to Dha.'),
      step('P', 1.5, 'Relax back to Pa.'),
      step('S', 2, 'Release down to Sa.'),
    ],
  },
  {
    id: 'ch2-reach-ni',
    number: 7,
    chapter: 2,
    title: 'Reach Ni',
    description: 'Aim accurately for Shuddha Ni — the bright leading note just beneath Taar Sa.',
    goalText: 'Hold Shuddha Ni for 3.5 seconds without pulling flat.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: [
      step('P', 1.5, 'Begin supported on Pa.'),
      step('D', 1.5, 'Step up to Dha.'),
      step('N', 3.5, 'Keep Ni bright and lifted — almost touching Taar Sa.'),
      step('D', 1.5, 'Ease down to Dha.'),
      step('P', 1.5, 'Settle comfortably on Pa.'),
    ],
  },
  {
    id: 'ch2-taar-sa',
    number: 8,
    chapter: 2,
    title: 'Taar Sa (Full Octave)',
    description: 'Complete your first full octave by locking onto ringing upper Taar Sa.',
    goalText: 'Sustain Taar Sa smoothly for 4 seconds with easy breath.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: [
      step('P', 1.5, 'Build steady airflow on Pa.'),
      step('D', 1.5, 'Step gently to Dha.'),
      step('N', 1.5, 'Aim upward through Ni.'),
      step('Ṡ', 4, 'Lighten the voice and lock onto ringing Taar Sa.'),
    ],
  },
  {
    id: 'ch2-full-sargam',
    number: 9,
    chapter: 2,
    title: 'Full Sargam Up & Down',
    description: 'Sing the complete Bilawal Aroha and Avaroha smoothly across the octave.',
    goalText: 'Complete all 16 notes cleanly up to Taar Sa and back to Sa.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: [
      step('S', 2, 'Begin centered on Sa.'),
      step('R', 1.4),
      step('G', 1.4),
      step('m', 1.4),
      step('P', 1.4),
      step('D', 1.4),
      step('N', 1.4),
      step('Ṡ', 2, 'Crown the ascent on Taar Sa.'),
      step('Ṡ', 2, 'Re-anchor gently before descending.'),
      step('N', 1.4),
      step('D', 1.4),
      step('P', 1.4),
      step('m', 1.4),
      step('G', 1.4),
      step('R', 1.4),
      step('S', 2, 'Finish solidly on Madhya Sa.'),
    ],
  },

  // ─── Chapter 3 — Mandra (Low-Octave Kharaj) ───
  {
    id: 'ch3-mandra-ni',
    number: 10,
    chapter: 3,
    title: 'Mandra Ni',
    description: 'Drop one quiet half-step below Madhya Sa into warm Mandra Ni.',
    goalText: 'Hold Mandra Ni softly for 3 seconds — never push the throat.',
    toleranceCents: 30,
    scaleMode: 'shuddha',
    steps: [
      step('S', 2, 'Start warm and relaxed on Sa.'),
      step('N.', 3, 'Drop gently half a step — stop if your throat feels strained.'),
      step('S', 2, 'Lift smoothly back to Sa.'),
    ],
  },
  {
    id: 'ch3-mandra-dha',
    number: 11,
    chapter: 3,
    title: 'Mandra Dha',
    description: 'Deepen your Kharaj resonance down to Mandra Dha.',
    goalText: 'Sustain Mandra Dha comfortably for 3 seconds with loose shoulders.',
    toleranceCents: 30,
    scaleMode: 'shuddha',
    steps: [
      step('S', 1.5, 'Begin effortlessly on Sa.'),
      step('N.', 1.5, 'Ease down to Mandra Ni.'),
      step('D.', 3, 'Let the chest resonate softly — stop if strained.'),
      step('N.', 1.5, 'Glide gently back to Mandra Ni.'),
      step('S', 2, 'Return home to Sa.'),
    ],
  },
  {
    id: 'ch3-mandra-pa',
    number: 12,
    chapter: 3,
    title: 'Mandra Pa',
    description: 'Explore deep foundational Mandra Pa matching your tanpura lower fifth.',
    goalText: 'Hold Mandra Pa gently for 3.5 seconds without pressing.',
    toleranceCents: 30,
    scaleMode: 'shuddha',
    steps: [
      step('S', 1.5, 'Stay relaxed on Sa.'),
      step('N.', 1.2, 'Step softly down to Mandra Ni.'),
      step('D.', 1.2, 'Step softly down to Mandra Dha.'),
      step('P.', 3.5, 'Keep it airy and warm — stop if your throat feels strained.'),
      step('D.', 1.2, 'Rise gently to Mandra Dha.'),
      step('N.', 1.2, 'Rise gently to Mandra Ni.'),
      step('S', 2, 'Finish bright and relaxed on Sa.'),
    ],
  },

  // ─── Chapter 4 — Beginner Alankars (Flow Patterns) ───
  {
    id: 'ch4-pairs',
    number: 13,
    chapter: 4,
    title: '2-Note Pairs',
    description: 'Connect neighboring swaras in flowing pairs up and down the scale.',
    goalText: 'Hit every pair cleanly in sequence (SR, RG, Gm… and back).',
    toleranceCents: 30,
    scaleMode: 'shuddha',
    steps: seq(
      [
        'S', 'R', 'R', 'G', 'G', 'm', 'm', 'P', 'P', 'D', 'D', 'N', 'N', 'Ṡ',
        'Ṡ', 'N', 'N', 'D', 'D', 'P', 'P', 'm', 'm', 'G', 'G', 'R', 'R', 'S',
      ],
      1.1,
      'Keep each pair smoothly connected.'
    ),
  },
  {
    id: 'ch4-triplets',
    number: 14,
    chapter: 4,
    title: '3-Note Steps',
    description: 'Classic three-swara Alankar building rhythmic steadiness and pitch memory.',
    goalText: 'Lock each stepping triplet cleanly ascending and descending.',
    toleranceCents: 30,
    scaleMode: 'shuddha',
    steps: seq(
      [
        'S', 'R', 'G',
        'R', 'G', 'm',
        'G', 'm', 'P',
        'm', 'P', 'D',
        'P', 'D', 'N',
        'D', 'N', 'Ṡ',
        'Ṡ', 'N', 'D',
        'N', 'D', 'P',
        'D', 'P', 'm',
        'P', 'm', 'G',
        'm', 'G', 'R',
        'G', 'R', 'S',
      ],
      1.05,
      'Group your breath in steady threes.'
    ),
  },
  {
    id: 'ch4-fours',
    number: 15,
    chapter: 4,
    title: '4-Note Steps',
    description: 'Four-note palta exercise expanding phrase length and breath poise.',
    goalText: 'Flow through every four-swara group up to Taar Sa and back.',
    toleranceCents: 30,
    scaleMode: 'shuddha',
    steps: seq(
      [
        'S', 'R', 'G', 'm',
        'R', 'G', 'm', 'P',
        'G', 'm', 'P', 'D',
        'm', 'P', 'D', 'N',
        'P', 'D', 'N', 'Ṡ',
        'Ṡ', 'N', 'D', 'P',
        'N', 'D', 'P', 'm',
        'D', 'P', 'm', 'G',
        'P', 'm', 'G', 'R',
        'm', 'G', 'R', 'S',
      ],
      1.0,
      'Stay light on transitions — let pitch center itself.'
    ),
  },
  {
    id: 'ch4-palta-ladder',
    number: 16,
    chapter: 4,
    title: 'Return (Palta) Ladder',
    description: 'Expand step by step from Sa and always return accurately to your anchor.',
    goalText: 'Nail every rising turnaround back to Sa (up to Pa).',
    toleranceCents: 30,
    scaleMode: 'shuddha',
    steps: seq(
      [
        'S', 'R', 'S',
        'S', 'R', 'G', 'R', 'S',
        'S', 'R', 'G', 'm', 'G', 'R', 'S',
        'S', 'R', 'G', 'm', 'P', 'm', 'G', 'R', 'S',
      ],
      1.1,
      'Always come home to the exact same Sa.'
    ),
  },

  // ─── Chapter 5 — Intervals & Ear Jumps ───
  {
    id: 'ch5-anchor-jumps',
    number: 17,
    chapter: 5,
    title: 'Sa–Pa–Sa Anchor Jumps',
    description: 'Practice direct leaps between the three master pillar pitches: Sa, Pa, and Taar Sa.',
    goalText: 'Land squarely on each pillar without scooping flat.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: [
      step('S', 2, 'Hear the fifth before you jump.'),
      step('P', 2.5, 'Jump cleanly straight to Pa.'),
      step('S', 2, 'Drop back squarely to Sa.'),
      step('P', 2.5, 'Leap cleanly to Pa again.'),
      step('Ṡ', 2.5, 'Lift lightly up to Taar Sa.'),
      step('P', 2, 'Step down firmly onto Pa.'),
      step('S', 2, 'Finish dead center on Sa.'),
    ],
  },
  {
    id: 'ch5-triad',
    number: 18,
    chapter: 5,
    title: 'Skipping Thirds (Triad)',
    description: 'Sing the resonant major triad (Sa–Ga–Pa–Taar Sa) cleanly in tune.',
    goalText: 'Keep Ga bright and Pa locked on every triad leap.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: [
      step('S', 1.8, 'Set your anchor on Sa.'),
      step('G', 2, 'Skip Re — land cleanly on Ga.'),
      step('P', 2, 'Skip Ma — land squarely on Pa.'),
      step('Ṡ', 2.5, 'Float up to Taar Sa.'),
      step('P', 2, 'Drop cleanly to Pa.'),
      step('G', 1.8, 'Land cleanly on Ga.'),
      step('S', 2, 'Resolve firmly on Sa.'),
    ],
  },
  {
    id: 'ch5-alternating-thirds',
    number: 19,
    chapter: 5,
    title: 'Alternating Thirds',
    description: 'Skip one swara on every step up and down the scale to train inner ear hearing.',
    goalText: 'Hit every third interval directly without sliding through the skipped note.',
    toleranceCents: 25,
    scaleMode: 'shuddha',
    steps: seq(
      [
        'S', 'G', 'R', 'm', 'G', 'P', 'm', 'D', 'P', 'N', 'D', 'Ṡ',
        'Ṡ', 'D', 'N', 'P', 'D', 'm', 'P', 'G', 'm', 'R', 'G', 'S',
      ],
      1.2,
      'Hear the target note in your mind just before singing.'
    ),
  },

  // ─── Chapter 6 — Komal & Tivra Swaras (12-Note Intro) ───
  {
    id: 'ch6-bhairav-kafi-yaman',
    number: 20,
    chapter: 6,
    title: 'Shades of Bhairav, Kafi & Yaman',
    description:
      'Taste the mood of three timeless Thaats back-to-back using Komal Re/Dha, Komal Ga/Ni, and Tivra Ma.',
    goalText: 'Color every Komal (r, g, d, n) and Tivra (M) note accurately.',
    toleranceCents: 25,
    scaleMode: 'all12',
    steps: [
      // Bhairav: S r G m P d N Ṡ
      step('S', 1.4, 'Bhairav (1/3): Anchored dawn mood'),
      step('r', 1.4, 'Bhairav: Soft Komal Re (close to Sa)'),
      step('G', 1.4, 'Bhairav: Bright Shuddha Ga'),
      step('m', 1.4, 'Bhairav: Calm Shuddha Ma'),
      step('P', 1.4, 'Bhairav: Ringing Pa'),
      step('d', 1.4, 'Bhairav: Haunting Komal Dha (close to Pa)'),
      step('N', 1.4, 'Bhairav: Bright Shuddha Ni'),
      step('Ṡ', 1.4, 'Bhairav complete — Taar Sa'),
      // Kafi: S R g m P D n Ṡ
      step('S', 1.4, 'Kafi (2/3): Warm earthy mood'),
      step('R', 1.4, 'Kafi: Shuddha Re'),
      step('g', 1.4, 'Kafi: Expressive Komal Ga'),
      step('m', 1.4, 'Kafi: Shuddha Ma'),
      step('P', 1.4, 'Kafi: Pa'),
      step('D', 1.4, 'Kafi: Shuddha Dha'),
      step('n', 1.4, 'Kafi: Mellow Komal Ni'),
      step('Ṡ', 1.4, 'Kafi complete — Taar Sa'),
      // Yaman: S R G M P D N Ṡ
      step('S', 1.4, 'Yaman (3/3): Luminous evening mood'),
      step('R', 1.4, 'Yaman: Shuddha Re'),
      step('G', 1.4, 'Yaman: Shuddha Ga'),
      step('M', 1.4, 'Yaman: Raised Tivra Ma (half-step below Pa)'),
      step('P', 1.4, 'Yaman: Pa'),
      step('D', 1.4, 'Yaman: Shuddha Dha'),
      step('N', 1.4, 'Yaman: Shuddha Ni'),
      step('Ṡ', 1.4, 'Yaman complete — Taar Sa!'),
    ],
  },
];

export function getLessonsByChapter(chapterId: number): CourseLesson[] {
  return COURSE_LESSONS.filter((l) => l.chapter === chapterId);
}
