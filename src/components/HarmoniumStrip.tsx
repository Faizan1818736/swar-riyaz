import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Play, Square, Lock, Piano } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  getSwaraForMidi,
  getSwaraFrequency,
  midiToNoteName,
  SHUDDHA_SEMITONES,
  type MidiSwaraInfo,
} from '../music/swaras';
import {
  harmoniumSynth,
  loadHarmoniumTone,
  type HarmoniumTone,
} from '../services/harmoniumSynth';
import { SwaraGlyph } from './SwaraGlyph';

const TONE_OPTIONS: Array<{ id: HarmoniumTone; label: string }> = [
  { id: 'warm', label: 'Warm' },
  { id: 'deep', label: 'Deep' },
  { id: 'bright', label: 'Bright' },
];

const WHITE_KEY_WIDTH = 42; // Comfortable mobile tap width (~38-42px)
const BLACK_KEY_WIDTH = 26;
const SARGAM_NOTE_MS = 650;

const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

function isBlackKey(midi: number): boolean {
  return BLACK_PITCH_CLASSES.has(((midi % 12) + 12) % 12);
}

interface PianoKey extends MidiSwaraInfo {
  isBlack: boolean;
  leftPx: number;
}

export const HarmoniumStrip: React.FC = () => {
  const { settings, saFreq } = useApp();
  const classical = settings.showClassicalTerms;
  const [expanded, setExpanded] = useState(true);
  const [holdMode, setHoldMode] = useState(false);
  const [tone, setTone] = useState<HarmoniumTone>(() => loadHarmoniumTone());
  const [activeMidis, setActiveMidis] = useState<number[]>([]);
  const [playingSargam, setPlayingSargam] = useState(false);

  const handleToneChange = (nextTone: HarmoniumTone) => {
    setTone(nextTone);
    harmoniumSynth.setTone(nextTone);
  };

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const saKeyRef = useRef<HTMLButtonElement | null>(null);
  const pointerKeysRef = useRef<Map<number, number>>(new Map());
  const heldMidiRef = useRef<number | null>(null);
  const sargamTimersRef = useRef<number[]>([]);
  const holdModeRef = useRef(holdMode);
  holdModeRef.current = holdMode;

  // Keep harmonium master gain synced to Riyaz volume slider
  useEffect(() => {
    harmoniumSynth.setVolume(settings.tanpuraVolume);
  }, [settings.tanpuraVolume]);

  // Build 3 full C-to-C octaves centered cleanly on active Sa (e.g., C#3 -> C2..C5)
  const { whiteKeys, blackKeys, totalWidthPx } = useMemo(() => {
    const startMidi = Math.max(24, Math.floor((settings.rootSaMidi - 12) / 12) * 12);
    const endMidi = startMidi + 36;

    const whites: PianoKey[] = [];
    const blacks: PianoKey[] = [];
    let whiteCount = 0;

    for (let midi = startMidi; midi <= endMidi; midi++) {
      const info = getSwaraForMidi(midi, settings.rootSaMidi);
      const black = isBlackKey(midi);
      if (!black) {
        whites.push({
          ...info,
          isBlack: false,
          leftPx: whiteCount * WHITE_KEY_WIDTH,
        });
        whiteCount++;
      } else {
        blacks.push({
          ...info,
          isBlack: true,
          leftPx: whiteCount * WHITE_KEY_WIDTH - BLACK_KEY_WIDTH / 2,
        });
      }
    }

    return {
      whiteKeys: whites,
      blackKeys: blacks,
      totalWidthPx: whiteCount * WHITE_KEY_WIDTH,
    };
  }, [settings.rootSaMidi]);

  const stopSargamTimers = useCallback(() => {
    sargamTimersRef.current.forEach((id) => window.clearTimeout(id));
    sargamTimersRef.current = [];
    setPlayingSargam(false);
  }, []);

  const stopEverything = useCallback(() => {
    stopSargamTimers();
    pointerKeysRef.current.clear();
    heldMidiRef.current = null;
    harmoniumSynth.stopAll();
    setActiveMidis([]);
  }, [stopSargamTimers]);

  // Stop all active notes on unmount, visibility change, or window blur
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') {
        stopEverything();
      }
    };
    const onBlur = () => stopEverything();
    const onGlobalPointerUp = () => {
      if (!holdModeRef.current && pointerKeysRef.current.size > 0) {
        pointerKeysRef.current.forEach((midi) => harmoniumSynth.noteOff(midi));
        pointerKeysRef.current.clear();
        setActiveMidis(heldMidiRef.current !== null ? [heldMidiRef.current] : []);
      }
    };

    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointerup', onGlobalPointerUp);
    window.addEventListener('pointercancel', onGlobalPointerUp);

    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointerup', onGlobalPointerUp);
      window.removeEventListener('pointercancel', onGlobalPointerUp);
      stopEverything();
    };
  }, [stopEverything]);

  // Auto-scroll smoothly to center active Sa whenever Sa changes or card expands
  useEffect(() => {
    if (!expanded) return;
    const scroller = scrollRef.current;
    const saBtn = saKeyRef.current;
    if (!scroller || !saBtn) return;

    const frame = requestAnimationFrame(() => {
      const targetLeft = saBtn.offsetLeft - scroller.clientWidth / 2 + saBtn.offsetWidth / 2;
      scroller.scrollTo({
        left: Math.max(0, targetLeft),
        behavior: 'smooth',
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [settings.rootSaMidi, expanded]);

  // Helper to get exact frequency honoring active tuning system (Just vs Equal)
  const getKeyFrequency = useCallback(
    (midi: number) => {
      const diff = midi - settings.rootSaMidi;
      const semitone = ((diff % 12) + 12) % 12;
      const octave = Math.floor(diff / 12);
      return getSwaraFrequency(semitone, octave, saFreq, settings.tuningSystem);
    },
    [settings.rootSaMidi, settings.tuningSystem, saFreq]
  );

  const syncActiveHighlight = useCallback(() => {
    const active = new Set<number>(pointerKeysRef.current.values());
    if (heldMidiRef.current !== null) {
      active.add(heldMidiRef.current);
    }
    setActiveMidis(Array.from(active));
  }, []);

  const handleKeyPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    midi: number
  ) => {
    e.preventDefault();
    stopSargamTimers();

    if (holdMode) {
      // Tapping the currently held key toggles it off; tapping another replaces it
      if (heldMidiRef.current === midi) {
        harmoniumSynth.noteOff(midi);
        heldMidiRef.current = null;
        setActiveMidis([]);
      } else {
        if (heldMidiRef.current !== null) {
          harmoniumSynth.noteOff(heldMidiRef.current);
        }
        heldMidiRef.current = midi;
        setActiveMidis([midi]);
        void harmoniumSynth.noteOn(midi, getKeyFrequency(midi));
      }
      return;
    }

    pointerKeysRef.current.set(e.pointerId, midi);
    syncActiveHighlight();
    void harmoniumSynth.noteOn(midi, getKeyFrequency(midi));
  };

  const releasePointer = (pointerId: number) => {
    if (holdModeRef.current) return;
    const midi = pointerKeysRef.current.get(pointerId);
    if (midi === undefined) return;
    pointerKeysRef.current.delete(pointerId);
    if (!Array.from(pointerKeysRef.current.values()).includes(midi)) {
      harmoniumSynth.noteOff(midi);
    }
    syncActiveHighlight();
  };

  const handleToggleHold = () => {
    setHoldMode((prev) => {
      const next = !prev;
      if (!next && heldMidiRef.current !== null) {
        harmoniumSynth.noteOff(heldMidiRef.current);
        heldMidiRef.current = null;
        syncActiveHighlight();
      }
      return next;
    });
  };

  const handlePlaySargam = () => {
    stopEverything();
    setPlayingSargam(true);

    // 8 ascending Shuddha notes: S R G m P D N Ṡ
    const sequence = [
      ...SHUDDHA_SEMITONES.map((st) => settings.rootSaMidi + st),
      settings.rootSaMidi + 12,
    ];

    sequence.forEach((midi, idx) => {
      const startTimer = window.setTimeout(() => {
        // Release previous note slightly before starting next for crisp reed articulation
        if (idx > 0) {
          harmoniumSynth.noteOff(sequence[idx - 1], 0.08);
        }
        setActiveMidis([midi]);
        void harmoniumSynth.noteOn(midi, getKeyFrequency(midi));
      }, idx * SARGAM_NOTE_MS);
      sargamTimersRef.current.push(startTimer);
    });

    const endTimer = window.setTimeout(() => {
      const lastMidi = sequence[sequence.length - 1];
      harmoniumSynth.noteOff(lastMidi, 0.16);
      setActiveMidis([]);
      setPlayingSargam(false);
    }, sequence.length * SARGAM_NOTE_MS);
    sargamTimersRef.current.push(endTimer);
  };

  const activeSet = useMemo(() => new Set(activeMidis), [activeMidis]);

  return (
    <div className="glass-card overflow-hidden rounded-2xl">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-left"
          aria-expanded={expanded}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]">
            <Piano className="h-4 w-4" />
          </div>
          <div>
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Harmonium Strip
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              )}
            </h2>
            <p className="tabular-nums font-mono text-[11px] text-[var(--text-secondary)]">
              {classical ? 'Sa' : 'Key'} = {midiToNoteName(settings.rootSaMidi)} · 3 octaves offline
            </p>
          </div>
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Tone Selector: Warm | Deep | Bright */}
          <div
            className="glass-pill inline-flex rounded-xl p-0.5"
            role="group"
            aria-label="Harmonium tone"
          >
            {TONE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                id={`btn-harmonium-tone-${opt.id}`}
                onClick={() => handleToneChange(opt.id)}
                className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                  tone === opt.id
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            id="btn-harmonium-hold"
            onClick={handleToggleHold}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition active:scale-[0.97] ${
              holdMode
                ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-secondary)] ring-1 ring-[var(--accent-primary)]/50'
                : 'glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
            title="Sustain a tapped note hands-free"
          >
            <Lock className="h-3 w-3" />
            Hold
          </button>

          <button
            type="button"
            id="btn-play-sargam"
            onClick={handlePlaySargam}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition active:scale-[0.97] ${
              playingSargam
                ? 'bg-[var(--brick-hit-soft)] text-[var(--brick-hit)] ring-1 ring-[var(--brick-hit)]/40'
                : 'btn-studio-primary'
            }`}
          >
            <Play className="h-3 w-3 fill-current" />
            {classical ? 'Play Sargam' : 'Play Scale'}
          </button>

          <button
            type="button"
            id="btn-harmonium-stop"
            onClick={stopEverything}
            className="glass-pill inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:text-[var(--brick-miss)] active:scale-[0.97]"
            title="Stop all harmonium notes"
          >
            <Square className="h-3 w-3 fill-current" />
            Stop
          </button>
        </div>
      </div>

      {/* Scrollable 3-Octave Piano Strip */}
      {expanded && (
        <div className="border-t border-[var(--border-subtle)] bg-black/45 px-3 pb-3 pt-2.5">
          <div
            ref={scrollRef}
            className="relative overflow-x-auto pb-1.5 touch-pan-x select-none"
          >
            <div
              className="relative h-[132px]"
              style={{ width: `${totalWidthPx}px` }}
            >
              {/* White Keys */}
              {whiteKeys.map((key) => {
                const isActive = activeSet.has(key.midi);
                const isSa = key.semitone === 0;
                const isMadhyaSa = key.midi === settings.rootSaMidi;
                const isPa = key.semitone === 7;

                const styleObj: React.CSSProperties = {
                  left: `${key.leftPx}px`,
                  width: `${WHITE_KEY_WIDTH - 2}px`,
                };
                if (isActive) {
                  styleObj.backgroundColor = 'var(--brick-hit)';
                  styleObj.color = '#09090B';
                } else if (isSa) {
                  styleObj.backgroundColor = 'var(--accent-secondary)';
                  styleObj.color = '#09090B';
                } else if (isPa) {
                  styleObj.backgroundColor = '#ECECEE';
                  styleObj.color = '#09090B';
                }

                return (
                  <button
                    key={key.midi}
                    ref={isMadhyaSa ? saKeyRef : undefined}
                    type="button"
                    aria-label={`${key.westernNote} ${key.name}`}
                    onPointerDown={(e) => handleKeyPointerDown(e, key.midi)}
                    onPointerUp={(e) => releasePointer(e.pointerId)}
                    onPointerCancel={(e) => releasePointer(e.pointerId)}
                    onPointerLeave={(e) => releasePointer(e.pointerId)}
                    style={styleObj}
                    className={`absolute top-0 flex h-[130px] flex-col items-center justify-end gap-1 rounded-b-lg border border-black/70 pb-2 transition-colors ${
                      isActive || isSa || isPa
                        ? ''
                        : 'bg-zinc-100 text-zinc-900 hover:bg-white'
                    }`}
                  >
                    <SwaraGlyph
                      short={key.short}
                      octave={key.octave}
                      className="font-display text-xs font-bold"
                    />
                    <span className="font-mono text-[9px] font-semibold leading-none opacity-75">
                      {key.westernNote}
                    </span>
                  </button>
                );
              })}

              {/* Black Keys */}
              {blackKeys.map((key) => {
                const isActive = activeSet.has(key.midi);
                const isSa = key.semitone === 0;
                const isMadhyaSa = key.midi === settings.rootSaMidi;
                const isPa = key.semitone === 7;

                const styleObj: React.CSSProperties = {
                  left: `${key.leftPx}px`,
                  width: `${BLACK_KEY_WIDTH}px`,
                };
                if (isActive) {
                  styleObj.background = 'var(--brick-hit)';
                  styleObj.color = '#09090B';
                } else if (isSa) {
                  styleObj.background = 'var(--accent-primary)';
                  styleObj.color = 'var(--accent-text)';
                } else if (isPa) {
                  styleObj.background = 'linear-gradient(180deg, #2C2C36 0%, #17171D 100%)';
                  styleObj.color = 'var(--accent-secondary)';
                }

                return (
                  <button
                    key={key.midi}
                    ref={isMadhyaSa ? saKeyRef : undefined}
                    type="button"
                    aria-label={`${key.westernNote} ${key.name}`}
                    onPointerDown={(e) => handleKeyPointerDown(e, key.midi)}
                    onPointerUp={(e) => releasePointer(e.pointerId)}
                    onPointerCancel={(e) => releasePointer(e.pointerId)}
                    onPointerLeave={(e) => releasePointer(e.pointerId)}
                    style={styleObj}
                    className={`absolute top-0 z-10 flex h-[80px] flex-col items-center justify-end gap-0.5 rounded-b-md border border-black pb-1.5 shadow-lg transition-colors ${
                      isActive || isSa || isPa
                        ? ''
                        : 'bg-gradient-to-b from-zinc-800 to-zinc-950 text-zinc-200 hover:from-zinc-700'
                    }`}
                  >
                    <SwaraGlyph
                      short={key.short}
                      octave={key.octave}
                      className="font-display text-[10px] font-bold"
                    />
                    <span className="font-mono text-[7.5px] font-medium leading-none opacity-75">
                      {key.westernNote}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <p className="mt-1 text-[10px] text-[var(--text-muted)]">
            Scroll sideways for all 3 octaves ·{' '}
            <span className="text-[var(--accent-secondary)]">
              {classical ? 'Highlighted = Sa' : 'Highlighted = Root'}
            </span>{' '}
            · Toggle <span className="text-[var(--text-primary)]">Hold</span> to sustain a drone
            note hands-free.
          </p>
        </div>
      )}
    </div>
  );
};
