export type ThemeId =
  | 'studio-coral'
  | 'midnight-violet'
  | 'carbon-champagne'
  | 'velvet-crimson';

export const THEME_STORAGE_KEY = 'vocalab_theme';
export const GLASS_STORAGE_KEY = 'vocalab_glass';
export const DEFAULT_THEME: ThemeId = 'studio-coral';
export type GlassMode = 'on' | 'off';

export function loadGlassMode(): GlassMode {
  try {
    const raw = window.localStorage.getItem(GLASS_STORAGE_KEY);
    if (raw === 'off' || raw === 'on') return raw;
  } catch {
    // Ignore storage access errors
  }
  return 'on';
}

export function applyGlassMode(mode: GlassMode, persist = true): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.glass = mode;
  }
  if (persist) {
    try {
      window.localStorage.setItem(GLASS_STORAGE_KEY, mode);
    } catch {
      // Ignore storage quota/access errors
    }
  }
}

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  subtitle: string;
  base: string;
  surface: string;
  primary: string;
  secondary: string;
  brick: string;
}

export const THEME_OPTIONS: readonly ThemeMeta[] = [
  {
    id: 'studio-coral',
    name: 'Studio Coral',
    subtitle: 'Warm Analog Studio',
    base: '#09090B',
    surface: '#131317',
    primary: '#FF6B4A',
    secondary: '#F5C28B',
    brick: '#FF7A59',
  },
  {
    id: 'midnight-violet',
    name: 'Midnight Violet',
    subtitle: 'Late-Night Indie Studio',
    base: '#07060D',
    surface: '#110F1D',
    primary: '#8B5CF6',
    secondary: '#C4B5FD',
    brick: '#A78BFA',
  },
  {
    id: 'carbon-champagne',
    name: 'Carbon Champagne',
    subtitle: 'Minimalist Mastering Console',
    base: '#08090A',
    surface: '#121417',
    primary: '#E2C285',
    secondary: '#F5E6C8',
    brick: '#E2C285',
  },
  {
    id: 'velvet-crimson',
    name: 'Velvet Crimson',
    subtitle: 'Acoustic Concert Hall',
    base: '#0A0608',
    surface: '#150E12',
    primary: '#E11D48',
    secondary: '#FDA4AF',
    brick: '#F59E9E',
  },
] as const;

export interface ThemeCanvasPalette {
  bgBase: string;
  bgSurface: string;
  bgElevated: string;
  borderSubtle: string;
  accentPrimary: string;
  accentSecondary: string;
  brickUpcoming: string;
  brickHit: string;
  brickMiss: string;
  pitchClose: string;
}

const DEFAULT_CANVAS_PALETTE: ThemeCanvasPalette = {
  bgBase: '#09090B',
  bgSurface: '#131317',
  bgElevated: '#1B1B22',
  borderSubtle: 'rgba(255,255,255,0.08)',
  accentPrimary: '#FF6B4A',
  accentSecondary: '#F5C28B',
  brickUpcoming: '#FF7A59',
  brickHit: '#34D399',
  brickMiss: '#F43F5E',
  pitchClose: '#FBBF24',
};

type ThemeListener = (theme: ThemeId) => void;
const listeners = new Set<ThemeListener>();

function isValidTheme(val: unknown): val is ThemeId {
  return (
    val === 'studio-coral' ||
    val === 'midnight-violet' ||
    val === 'carbon-champagne' ||
    val === 'velvet-crimson'
  );
}

export function loadTheme(): ThemeId {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidTheme(raw)) return raw;
  } catch {
    // Ignore storage access errors
  }
  return DEFAULT_THEME;
}

export function applyTheme(theme: ThemeId, persist = true): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
    const meta = THEME_OPTIONS.find((t) => t.id === theme);
    if (meta) {
      const themeColorMeta = document.querySelector('meta[name="theme-color"]');
      if (themeColorMeta) themeColorMeta.setAttribute('content', meta.base);
    }
  }

  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage quota/access errors
    }
  }

  listeners.forEach((fn) => fn(theme));
}

export function subscribeTheme(listener: ThemeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Reads active theme CSS variables once (call on mount and inside subscribeTheme,
 * never inside every animation frame).
 */
export function readThemeCanvasPalette(): ThemeCanvasPalette {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return DEFAULT_CANVAS_PALETTE;
  }
  const styles = window.getComputedStyle(document.documentElement);
  const pick = (name: string, fallback: string) => {
    const val = styles.getPropertyValue(name).trim();
    return val || fallback;
  };
  return {
    bgBase: pick('--bg-base', DEFAULT_CANVAS_PALETTE.bgBase),
    bgSurface: pick('--bg-surface', DEFAULT_CANVAS_PALETTE.bgSurface),
    bgElevated: pick('--bg-elevated', DEFAULT_CANVAS_PALETTE.bgElevated),
    borderSubtle: pick('--border-subtle', DEFAULT_CANVAS_PALETTE.borderSubtle),
    accentPrimary: pick('--accent-primary', DEFAULT_CANVAS_PALETTE.accentPrimary),
    accentSecondary: pick('--accent-secondary', DEFAULT_CANVAS_PALETTE.accentSecondary),
    brickUpcoming: pick('--brick-upcoming', DEFAULT_CANVAS_PALETTE.brickUpcoming),
    brickHit: pick('--brick-hit', DEFAULT_CANVAS_PALETTE.brickHit),
    brickMiss: pick('--brick-miss', DEFAULT_CANVAS_PALETTE.brickMiss),
    pitchClose: pick('--pitch-close', DEFAULT_CANVAS_PALETTE.pitchClose),
  };
}
