import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Minimize2 } from 'lucide-react';
import { useApp } from '../context/AppContext';

interface CinemaFullscreenProps {
  open: boolean;
  title: string;
  onExit: () => void;
  /** Live tiny status/controls rendered in top-right cluster */
  controls?: React.ReactNode;
  /** Render prop receiving `rotated` flag (true when CSS 90deg fallback is active) */
  children: (opts: { rotated: boolean }) => React.ReactNode;
}

/**
 * Top-level portal Fullscreen Horizontal (Landscape) Cinema Mode wrapper.
 * Renders directly inside document.body at z-[200] with bg-[#09090B], hides the
 * outer app chrome & bottom navigation dock via AppContext, respects
 * env(safe-area-inset-*) in both native landscape and CSS 90deg fallback, and
 * safely locks/unlocks screen orientation on Android Capacitor.
 */
export const CinemaFullscreen: React.FC<CinemaFullscreenProps> = ({
  open,
  title,
  onExit,
  controls,
  children,
}) => {
  const { setCinemaFullscreen } = useApp();
  const [isPortraitViewport, setIsPortraitViewport] = useState(
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );

  useEffect(() => {
    if (!open) {
      setCinemaFullscreen(false);
      return;
    }

    setCinemaFullscreen(true);

    const updateOrientation = () => {
      setIsPortraitViewport(window.innerHeight > window.innerWidth);
    };
    updateOrientation();

    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);

    // Prevent body scrolling underneath
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Try native fullscreen + landscape lock (gracefully ignored if blocked)
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement && typeof el.requestFullscreen === 'function') {
        void el.requestFullscreen().catch(() => undefined);
      }
    } catch {
      // Ignore fullscreen denial
    }

    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      if (orientation && typeof orientation.lock === 'function') {
        void orientation.lock('landscape').catch(() => undefined);
      }
    } catch {
      // Ignore orientation lock unsupported/blocked
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onExit();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      setCinemaFullscreen(false);
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;

      try {
        const orientation = screen.orientation as ScreenOrientation & {
          unlock?: () => void;
        };
        if (orientation && typeof orientation.unlock === 'function') {
          orientation.unlock();
        }
      } catch {
        // Ignore
      }

      try {
        if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
          void document.exitFullscreen().catch(() => undefined);
        }
      } catch {
        // Ignore
      }
    };
  }, [open, onExit, setCinemaFullscreen]);

  if (!open || typeof document === 'undefined') return null;

  // Map physical device safe-area insets cleanly for both native landscape
  // and 90deg clockwise CSS-rotated fallback (rotate(90deg) translateY(-100%)).
  // When rotated 90deg CW:
  //   physical top (status bar / notch)   -> rotated RIGHT edge
  //   physical bottom (gesture bar)       -> rotated LEFT edge
  //   physical left                       -> rotated TOP edge
  //   physical right                      -> rotated BOTTOM edge
  const containerStyle: React.CSSProperties = isPortraitViewport
    ? {
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100dvh',
        height: '100dvw',
        transform: 'rotate(90deg) translateY(-100%)',
        transformOrigin: 'top left',
        paddingTop: 'env(safe-area-inset-left, 0px)',
        paddingBottom: 'env(safe-area-inset-right, 0px)',
        paddingLeft: 'env(safe-area-inset-bottom, 0px)',
        paddingRight: 'env(safe-area-inset-top, 0px)',
      }
    : {
        position: 'fixed',
        inset: 0,
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        paddingLeft: 'env(safe-area-inset-left, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
      };

  const overlay = (
    <div
      style={containerStyle}
      className="fixed z-[200] flex flex-col overflow-hidden bg-[#09090B] text-slate-100"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} fullscreen cinema mode`}
    >
      {/* Minimal Top Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#09090B]/95 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent-primary)]" />
          <span className="truncate font-display text-xs font-bold tracking-tight text-[var(--text-primary)] sm:text-sm">
            {title}
          </span>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {controls}
          <button
            type="button"
            id="btn-exit-fullscreen"
            onClick={onExit}
            className="btn-studio-secondary inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold"
            title="Exit fullscreen"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            Exit
          </button>
        </div>
      </div>

      {/* Full-Bleed Runway + Cue + Minimap */}
      <div className="relative flex min-h-0 flex-1 flex-col bg-black">
        {children({ rotated: isPortraitViewport })}
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
};
