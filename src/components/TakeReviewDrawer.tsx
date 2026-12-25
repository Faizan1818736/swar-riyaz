import React from 'react';
import {
  Download,
  Headphones,
  Mic,
  Pause,
  Play,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { mimeToExtension, type StoredTake } from '../services/recordingStore';

interface TakeReviewDrawerProps {
  songName: string | null;
  takes: StoredTake[];
  activeTake: StoredTake | null;
  onSelectTake: (take: StoredTake | null) => void;
  onDeleteTake: (id: string) => void;

  hasSongLoaded: boolean;
  reviewPlaying: boolean;
  reviewTimeSec: number;
  reviewMixWithSong: boolean;
  onToggleMixWithSong: (mix: boolean) => void;
  reviewVoiceVol: number;
  onChangeVoiceVol: (vol: number) => void;
  reviewSongVol: number;
  onChangeSongVol: (vol: number) => void;
  studioPolish: boolean;
  onToggleStudioPolish: () => void;
  micSyncOffsetMs: number;
  onChangeMicSyncOffsetMs: (ms: number) => void;
  onToggleReviewPlay: () => void;
  onSeekReview: (sec: number) => void;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatTimestamp(ms: number): string {
  try {
    const d = new Date(ms);
    const now = new Date();
    const isToday =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (isToday) return `Today, ${timeStr}`;
    const dateStr = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    return `${dateStr}, ${timeStr}`;
  } catch {
    return 'Saved take';
  }
}

export function downloadStoredTake(take: StoredTake): void {
  const url = URL.createObjectURL(take.blob);
  const a = document.createElement('a');
  const baseName = (take.songName || 'vocalab-song').replace(/\.[^/.]+$/, '').replace(/[^\w-]+/g, '_');
  const stamp = new Date(take.createdAt).toISOString().slice(0, 19).replace(/:/g, '-');
  a.href = url;
  a.download = `${baseName}_take_${stamp}.${mimeToExtension(take.mimeType)}`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const TakeReviewDrawer: React.FC<TakeReviewDrawerProps> = ({
  songName,
  takes,
  activeTake,
  onSelectTake,
  onDeleteTake,
  hasSongLoaded,
  reviewPlaying,
  reviewTimeSec,
  reviewMixWithSong,
  onToggleMixWithSong,
  reviewVoiceVol,
  onChangeVoiceVol,
  reviewSongVol,
  onChangeSongVol,
  studioPolish,
  onToggleStudioPolish,
  micSyncOffsetMs,
  onChangeMicSyncOffsetMs,
  onToggleReviewPlay,
  onSeekReview,
}) => {
  if (!songName && takes.length === 0) return null;

  return (
    <section className="glass-card rounded-2xl p-3.5 sm:p-4" aria-label="My saved takes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Headphones className="h-4 w-4 text-[var(--accent-secondary)]" />
          <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
            My Takes
          </h2>
          <span className="glass-pill tabular-nums rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-secondary)]">
            {takes.length}
          </span>
        </div>
        <span className="text-[11px] text-[var(--text-muted)]">
          Saved offline in IndexedDB (latest 15 takes)
        </span>
      </div>

      {/* Empty state */}
      {takes.length === 0 ? (
        <p className="mt-2.5 text-xs text-[var(--text-muted)]">
          No takes recorded for this song yet. Tap{' '}
          <strong className="text-[var(--text-secondary)]">Record</strong> above to capture your
          first studio take.
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {takes.map((take) => {
            const isActive = activeTake?.id === take.id;
            return (
              <div
                key={take.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition ${
                  isActive
                    ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary-soft)]'
                    : 'border-[var(--border-subtle)] bg-black/30 hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (isActive) onToggleReviewPlay();
                      else onSelectTake(take);
                    }}
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition ${
                      isActive && reviewPlaying
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                        : 'glass-pill text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                    }`}
                    aria-label={isActive && reviewPlaying ? 'Pause take' : 'Play take'}
                  >
                    {isActive && reviewPlaying ? (
                      <Pause className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current" />
                    )}
                  </button>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {formatTimestamp(take.createdAt)}
                      </span>
                      <span className="tabular-nums font-mono text-[10px] text-[var(--text-secondary)]">
                        {formatDuration(take.durationSec)}
                      </span>
                      {take.startOffsetSec > 0.25 && (
                        <span className="tabular-nums font-mono text-[10px] text-[var(--text-muted)]">
                          @{formatDuration(take.startOffsetSec)}
                        </span>
                      )}
                      {take.scoreSummary && (
                        <span className="tabular-nums rounded-full bg-[var(--brick-hit)]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--brick-hit)] ring-1 ring-[var(--brick-hit)]/35">
                          {take.scoreSummary.overallScore}%
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectTake(isActive ? null : take)}
                    className="glass-pill inline-flex h-8 items-center rounded-lg px-2.5 text-[11px] font-semibold text-[var(--accent-secondary)] transition hover:border-[var(--accent-primary)]/50"
                  >
                    {isActive ? 'Close' : 'Mix'}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadStoredTake(take)}
                    className="glass-pill inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                    aria-label="Download take"
                    title="Download recording"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteTake(take.id)}
                    className="glass-pill inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:text-[var(--brick-miss)]"
                    aria-label="Delete take"
                    title="Delete take"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Integrated Studio Take Player */}
      {activeTake && (
        <div className="glass-modal mt-3 rounded-2xl border border-[var(--accent-primary)]/35 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              <span className="text-xs font-bold text-[var(--text-primary)]">
                Take Studio Player
              </span>
              {activeTake.scoreSummary && (
                <span className="tabular-nums rounded-full bg-[var(--brick-hit)]/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--brick-hit)]">
                  Score {activeTake.scoreSummary.overallScore} · {activeTake.scoreSummary.onPitchPercent}% on pitch
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onSelectTake(null)}
              className="glass-pill inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              aria-label="Close take player"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Transport + Seek Bar */}
          <div className="mt-3 flex items-center gap-2.5">
            <button
              type="button"
              onClick={onToggleReviewPlay}
              className="btn-studio-primary inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
            >
              {reviewPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5 fill-current" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Play Take
                </>
              )}
            </button>

            <span className="tabular-nums w-9 text-right font-mono text-[11px] text-[var(--text-secondary)]">
              {formatDuration(reviewTimeSec)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0.5, activeTake.durationSec)}
              step={0.05}
              value={Math.min(reviewTimeSec, Math.max(0.5, activeTake.durationSec))}
              onChange={(e) => onSeekReview(parseFloat(e.target.value))}
              aria-label="Take playback seek"
              className="studio-slider flex-1"
            />
            <span className="tabular-nums w-9 font-mono text-[11px] text-[var(--text-secondary)]">
              {formatDuration(activeTake.durationSec)}
            </span>
          </div>

          {/* Voice Only vs Mix with Song + Studio Polish Toggle */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="glass-pill inline-flex rounded-xl p-0.5">
              <button
                type="button"
                onClick={() => onToggleMixWithSong(false)}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  !reviewMixWithSong
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Mic className="h-3 w-3" />
                Voice Only
              </button>
              <button
                type="button"
                disabled={!hasSongLoaded}
                onClick={() => onToggleMixWithSong(true)}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-40 ${
                  reviewMixWithSong
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Headphones className="h-3 w-3" />
                Mix with Song
              </button>
            </div>

            <button
              type="button"
              id="btn-studio-polish"
              onClick={onToggleStudioPolish}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-xl px-3 text-[11px] font-semibold transition ${
                studioPolish
                  ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-secondary)] ring-1 ring-[var(--accent-primary)]/50'
                  : 'glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              title="85 Hz highpass, mild compression, and warm room ambience"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Studio Polish {studioPolish ? 'ON' : 'OFF'}
            </button>
          </div>

          {/* Volume Sliders: My Voice & Song Track */}
          <div className="mt-3 grid gap-3 border-t border-[var(--border-subtle)] pt-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[var(--text-primary)]">My Voice</span>
                <span className="tabular-nums font-mono text-[var(--text-secondary)]">
                  {Math.round(reviewVoiceVol * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1.25}
                step={0.01}
                value={reviewVoiceVol}
                onChange={(e) => onChangeVoiceVol(parseFloat(e.target.value))}
                aria-label="Recorded voice volume"
                className="studio-slider w-full"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span
                  className={`font-semibold ${
                    reviewMixWithSong && hasSongLoaded
                      ? 'text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  Song Track
                </span>
                <span className="tabular-nums font-mono text-[var(--text-secondary)]">
                  {reviewMixWithSong && hasSongLoaded ? `${Math.round(reviewSongVol * 100)}%` : '0%'}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                disabled={!reviewMixWithSong || !hasSongLoaded}
                value={reviewSongVol}
                onChange={(e) => onChangeSongVol(parseFloat(e.target.value))}
                aria-label="Review song track volume"
                className="studio-slider w-full"
              />
            </div>
          </div>

          {/* Mic Sync Offset Slider (-200ms to +200ms) */}
          <div className="mt-3 flex flex-col gap-1.5 border-t border-[var(--border-subtle)] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-[var(--text-secondary)]">
                Mic Sync Offset{' '}
                <span className="font-normal text-[var(--text-muted)]">
                  (Bluetooth / Android latency)
                </span>
              </span>
              <div className="flex items-center gap-2">
                <span className="tabular-nums font-mono font-semibold text-[var(--accent-secondary)]">
                  {micSyncOffsetMs > 0 ? `+${micSyncOffsetMs}` : micSyncOffsetMs} ms
                </span>
                {micSyncOffsetMs !== 0 && (
                  <button
                    type="button"
                    onClick={() => onChangeMicSyncOffsetMs(0)}
                    className="text-[10px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
            <input
              type="range"
              min={-200}
              max={200}
              step={5}
              value={micSyncOffsetMs}
              onChange={(e) => onChangeMicSyncOffsetMs(parseInt(e.target.value, 10))}
              aria-label="Mic sync offset milliseconds"
              className="studio-slider w-full"
            />
            <div className="flex justify-between text-[10px] text-[var(--text-muted)]">
              <span>-200ms (Earlier)</span>
              <span>0ms</span>
              <span>+200ms (Later)</span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
