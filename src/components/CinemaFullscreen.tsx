import React, { useEffect, useState } from 'react';
import { Minimize2 } from 'lucide-react';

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
 * Pure-black Fullscreen Horizontal (Landscape) Cinema Mode wrapper.
 * Attempts native requestFullscreen() + screen.orientation.lock('landscape').
 * If the viewport stays portrait (auto-rotate off or WebView blocks lock),
 * smoothly rotates the overlay 90deg via CSS so horizontal mode always works.
 */
export const CinemaFullscreen: React.FC<CinemaFullscreenProps> = ({
  open,
  title,
  onExit,
  controls,
  children,
}) => {
  const [isPortraitViewport, setIsPortraitViewport] = useState(
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );

  useEffect(() => {
    if (!open) return;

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
  }, [open, onExit]);

  if (!open) return null;

  const rotatedStyle: React.CSSProperties = isPortraitViewport
    ? {
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100dvh',
        height: '100dvw',
        transform: 'rotate(90deg) translateY(-100%)',
        transformOrigin: 'top left',
      }
    : {
        position: 'fixed',
        inset: 0,
      };

  return (
    <div
      style={rotatedStyle}
      className="z-50 flex flex-col overflow-hidden bg-black text-slate-100"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} fullscreen cinema mode`}
    >
      {/* Minimal Top Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-black/95 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[#38BDF8]" />
          <span className="truncate font-display text-xs font-bold tracking-tight text-slate-100 sm:text-sm">
            {title}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {controls}
          <button
            type="button"
            id="btn-exit-fullscreen"
            onClick={onExit}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/[0.15] bg-[#0D1524] px-2.5 text-[11px] font-semibold text-slate-200 transition hover:border-[#38BDF8]/60 hover:text-white"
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
};
