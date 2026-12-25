import React, { useEffect, useRef } from 'react';
import {
  SLICE_MS,
  type BrickAccuracyBuffer,
  type TargetBrick,
} from '../services/vocalScoring';
import {
  readThemeCanvasPalette,
  subscribeTheme,
  type ThemeCanvasPalette,
} from '../services/theme';

interface MelodyMinimapProps {
  bricks: TargetBrick[];
  durationMs: number;
  currentTimeMsRef: React.MutableRefObject<number>;
  accuracyBufferRef?: React.MutableRefObject<BrickAccuracyBuffer>;
  visibleWindowMs?: number;
  playheadRatio?: number;
  onSeek: (timeMs: number) => void;
  /** Set true when rendered inside CSS 90deg-rotated landscape fallback */
  rotated?: boolean;
  className?: string;
}

function formatMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Slim bottom Progress Bar + Full-Track Melody Minimap (~52px total).
 * Caches active CSS variable colors in a ref updated only on theme change.
 */
export const MelodyMinimap: React.FC<MelodyMinimapProps> = ({
  bricks,
  durationMs,
  currentTimeMsRef,
  accuracyBufferRef,
  visibleWindowMs = 5200,
  playheadRatio = 0.25,
  onSeek,
  rotated = false,
  className = '',
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressFillRef = useRef<HTMLDivElement | null>(null);
  const curTimeTextRef = useRef<HTMLSpanElement | null>(null);
  const draggingRef = useRef(false);
  const paletteRef = useRef<ThemeCanvasPalette>(readThemeCanvasPalette());

  useEffect(() => {
    paletteRef.current = readThemeCanvasPalette();
    return subscribeTheme(() => {
      // Allow DOM CSS custom properties to settle on next microtask/frame
      requestAnimationFrame(() => {
        paletteRef.current = readThemeCanvasPalette();
      });
    });
  }, []);

  const propsRef = useRef({
    bricks,
    durationMs,
    visibleWindowMs,
    playheadRatio,
    rotated,
  });
  propsRef.current = { bricks, durationMs, visibleWindowMs, playheadRatio, rotated };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = canvas?.parentElement;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = container.clientWidth;
    let height = container.clientHeight;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, container.clientWidth);
      height = Math.max(1, container.clientHeight);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let rafId = 0;
    let lastTextMs = 0;

    const draw = (now: number) => {
      const p = propsRef.current;
      const pal = paletteRef.current;
      const dur = Math.max(1000, p.durationMs);
      const t = Math.max(0, Math.min(dur, currentTimeMsRef.current));
      const pct = (t / dur) * 100;

      if (progressFillRef.current) {
        progressFillRef.current.style.width = `${pct.toFixed(2)}%`;
      }
      if (curTimeTextRef.current && now - lastTextMs > 120) {
        lastTextMs = now;
        curTimeTextRef.current.textContent = formatMs(t);
      }

      ctx.fillStyle = pal.bgBase;
      ctx.fillRect(0, 0, width, height);

      let minM = 48;
      let maxM = 72;
      if (p.bricks.length > 0) {
        minM = Infinity;
        maxM = -Infinity;
        for (let i = 0; i < p.bricks.length; i++) {
          const m = p.bricks[i].midi;
          if (m < minM) minM = m;
          if (m > maxM) maxM = m;
        }
        minM -= 2;
        maxM += 2;
        if (maxM - minM < 12) {
          const mid = (minM + maxM) / 2;
          minM = mid - 6;
          maxM = mid + 6;
        }
      }

      const accBuf = accuracyBufferRef?.current;
      const brickH = Math.max(2.5, Math.min(4.5, height * 0.14));

      for (let i = 0; i < p.bricks.length; i++) {
        const b = p.bricks[i];
        const x1 = (b.startMs / dur) * width;
        const x2 = Math.max(x1 + 1.5, (b.endMs / dur) * width);
        const normY = (b.midi - minM) / (maxM - minM);
        const y = height - 3 - normY * (height - 6) - brickH / 2;

        if (b.endMs <= t) {
          let hits = 0;
          let total = 0;
          if (accBuf) {
            for (let ms = b.startMs; ms <= b.endMs; ms += SLICE_MS * 2) {
              const s = accBuf.getSlice(ms);
              if (s !== 0) {
                total++;
                if (s === 1) hits++;
              }
            }
          }
          const isHit = total > 0 && hits / total >= 0.45;
          ctx.fillStyle = isHit ? pal.brickHit : pal.brickMiss;
          ctx.fillRect(x1, y, x2 - x1, brickH);
        } else if (b.startMs < t && b.endMs > t) {
          const xNow = (t / dur) * width;
          ctx.fillStyle = pal.brickUpcoming;
          ctx.fillRect(xNow, y, Math.max(1, x2 - xNow), brickH);
          const sNow = accBuf ? accBuf.getSlice(Math.max(b.startMs, t - SLICE_MS)) : 0;
          ctx.fillStyle = sNow === 1 ? pal.brickHit : pal.brickMiss;
          ctx.fillRect(x1, y, Math.max(1, xNow - x1), brickH);
        } else {
          ctx.fillStyle = pal.brickUpcoming;
          ctx.fillRect(x1, y, x2 - x1, brickH);
        }
      }

      // Faint translucent window box
      const winStartMs = t - p.visibleWindowMs * p.playheadRatio;
      const winEndMs = winStartMs + p.visibleWindowMs;
      const wx1 = Math.max(0, (winStartMs / dur) * width);
      const wx2 = Math.min(width, (winEndMs / dur) * width);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(wx1, 0, Math.max(4, wx2 - wx1), height);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 1;
      ctx.strokeRect(wx1 + 0.5, 0.5, Math.max(3, wx2 - wx1 - 1), height - 1);

      const px = (t / dur) * width;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(px - 1, 0, 2, height);

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [currentTimeMsRef, accuracyBufferRef]);

  const computeSeekTime = (e: React.PointerEvent<HTMLDivElement>): number => {
    const el = wrapperRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = rotated
      ? (e.clientY - rect.top) / Math.max(1, rect.height)
      : (e.clientX - rect.left) / Math.max(1, rect.width);
    return Math.max(0, Math.min(1, ratio)) * Math.max(1000, durationMs);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    onSeek(computeSeekTime(e));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    onSeek(computeSeekTime(e));
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  return (
    <div
      ref={wrapperRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      role="slider"
      aria-label="Melody minimap seek bar"
      aria-valuemin={0}
      aria-valuemax={Math.round(durationMs / 1000)}
      className={`flex h-[52px] w-full cursor-pointer select-none flex-col justify-between bg-[var(--bg-base)] touch-none ${className}`}
    >
      {/* Top 3px Progress Bar + tabular-nums timestamps */}
      <div className="flex items-center gap-2 px-2.5 pt-1">
        <span
          ref={curTimeTextRef}
          className="tabular-nums w-8 shrink-0 font-mono text-[10px] leading-none text-[var(--text-secondary)]"
        >
          0:00
        </span>
        <div className="relative h-[3px] flex-1 overflow-hidden rounded-full bg-white/[0.12]">
          <div
            ref={progressFillRef}
            className="h-full rounded-full bg-[var(--accent-primary)]"
            style={{ width: '0%' }}
          />
        </div>
        <span className="tabular-nums w-8 shrink-0 text-right font-mono text-[10px] leading-none text-[var(--text-muted)]">
          {formatMs(durationMs)}
        </span>
      </div>

      <div className="relative mt-1 h-[32px] w-full overflow-hidden border-t border-[var(--border-subtle)]">
        <canvas ref={canvasRef} className="block h-full w-full" />
      </div>
    </div>
  );
};
