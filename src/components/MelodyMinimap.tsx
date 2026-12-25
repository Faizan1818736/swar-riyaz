import React, { useEffect, useRef } from 'react';
import {
  SLICE_MS,
  type BrickAccuracyBuffer,
  type TargetBrick,
} from '../services/vocalScoring';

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
 * Slim bottom Progress Bar + Full-Track Melody Minimap (~54px total).
 * Draws all target bricks scaled horizontally from 0..duration in a DPR-capped 60 FPS canvas
 * with upcoming bricks (#38BDF8), passed hit/missed (#34D399 / #E05252), and a translucent
 * visible runway window box. Touch/drag anywhere to seek smoothly.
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

      ctx.fillStyle = '#05080F';
      ctx.fillRect(0, 0, width, height);

      // Compute MIDI span for vertical scaling inside minimap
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

      // Draw all target bricks across the full track
      for (let i = 0; i < p.bricks.length; i++) {
        const b = p.bricks[i];
        const x1 = (b.startMs / dur) * width;
        const x2 = Math.max(x1 + 1.5, (b.endMs / dur) * width);
        const normY = (b.midi - minM) / (maxM - minM);
        const y = height - 3 - normY * (height - 6) - brickH / 2;

        if (b.endMs <= t) {
          // Passed brick: check sampled accuracy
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
          ctx.fillStyle = isHit ? '#34D399' : '#E05252';
          ctx.fillRect(x1, y, x2 - x1, brickH);
        } else if (b.startMs < t && b.endMs > t) {
          // Split right at playhead
          const xNow = (t / dur) * width;
          ctx.fillStyle = '#38BDF8';
          ctx.fillRect(xNow, y, Math.max(1, x2 - xNow), brickH);
          const sNow = accBuf ? accBuf.getSlice(Math.max(b.startMs, t - SLICE_MS)) : 0;
          ctx.fillStyle = sNow === 1 ? '#34D399' : '#E05252';
          ctx.fillRect(x1, y, Math.max(1, xNow - x1), brickH);
        } else {
          ctx.fillStyle = '#38BDF8';
          ctx.fillRect(x1, y, x2 - x1, brickH);
        }
      }

      // Faint translucent box marking the currently visible runway window
      const winStartMs = t - p.visibleWindowMs * p.playheadRatio;
      const winEndMs = winStartMs + p.visibleWindowMs;
      const wx1 = Math.max(0, (winStartMs / dur) * width);
      const wx2 = Math.min(width, (winEndMs / dur) * width);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(wx1, 0, Math.max(4, wx2 - wx1), height);
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(wx1 + 0.5, 0.5, Math.max(3, wx2 - wx1 - 1), height - 1);

      // Tiny white playhead tick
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
    let ratio: number;
    if (rotated) {
      ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
    } else {
      ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
    }
    const clamped = Math.max(0, Math.min(1, ratio));
    return clamped * Math.max(1000, durationMs);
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
      className={`flex h-[52px] w-full cursor-pointer select-none flex-col justify-between bg-[#05080F] touch-none ${className}`}
    >
      {/* Top 3px Progress Bar + timestamps */}
      <div className="flex items-center gap-2 px-2.5 pt-1">
        <span
          ref={curTimeTextRef}
          className="w-8 shrink-0 font-mono text-[10px] leading-none text-slate-300"
        >
          0:00
        </span>
        <div className="relative h-[3px] flex-1 overflow-hidden rounded-full bg-[#1E293B]">
          <div
            ref={progressFillRef}
            className="h-full rounded-full bg-[#38BDF8]"
            style={{ width: '0%' }}
          />
        </div>
        <span className="w-8 shrink-0 text-right font-mono text-[10px] leading-none text-slate-500">
          {formatMs(durationMs)}
        </span>
      </div>

      {/* Mini full-track melody canvas */}
      <div className="relative mt-1 h-[32px] w-full overflow-hidden border-t border-[#1C2B45]/80">
        <canvas ref={canvasRef} className="block h-full w-full" />
      </div>
    </div>
  );
};
