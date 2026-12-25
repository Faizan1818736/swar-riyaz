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
import { harmoniumSynth } from '../services/harmoniumSynth';
import { SwaraGlyph } from './SwaraGlyph';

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
  const [expanded, setExpanded] = useState(true);
  const [holdMode, setHoldMode] = useState(false);
  const [activeMidis, setActiveMidis] = useState<number[]>([]);
  const [playingSargam, setPlayingSargam] = useState(false);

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
    <div className="studio-card overflow-hidden rounded-2xl">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-left"
          aria-expanded={expanded}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Piano className="h-4 w-4" />
          </div>
          <div>
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Harmonium Strip
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5 text-slate-500" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
              )}
            </h2>
            <p className="font-mono text-[11px] text-slate-500">
              Sa = {midiToNoteName(settings.rootSaMidi)} · 3 octaves offline
            </p>
          </div>
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            id="btn-harmonium-hold"
            onClick={handleToggleHold}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition active:scale-[0.97] ${
              holdMode
                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/45'
                : 'bg-slate-800/80 text-slate-400 ring-1 ring-white/[0.08] hover:text-slate-200'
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
                ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
            }`}
          >
            <Play className="h-3 w-3 fill-current" />
            Play Sargam
          </button>

          <button
            type="button"
            id="btn-harmonium-stop"
            onClick={stopEverything}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-slate-800/90 px-2.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-700 hover:text-rose-200 active:scale-[0.97]"
            title="Stop all harmonium notes"
          >
            <Square className="h-3 w-3 fill-current" />
            Stop
          </button>
        </div>
      </div>

      {/* Scrollable 3-Octave Piano Strip */}
      {expanded && (
        <div className="border-t border-white/[0.06] bg-[#0a0e14]/90 px-3 pb-3 pt-2.5">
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

                let bgClass = 'bg-slate-100 text-slate-800 hover:bg-white';
                if (isActive) {
                  bgClass = 'bg-emerald-400 text-slate-950 shadow-[inset_0_0_0_2px_#047857]';
                } else if (isSa) {
                  bgClass = 'bg-amber-200 text-amber-950 hover:bg-amber-100';
                } else if (isPa) {
                  bgClass = 'bg-amber-50 text-slate-900 hover:bg-white';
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
                    style={{
                      left: `${key.leftPx}px`,
                      width: `${WHITE_KEY_WIDTH - 2}px`,
                    }}
                    className={`absolute top-0 flex h-[130px] flex-col items-center justify-end gap-1 rounded-b-lg border border-slate-900/60 pb-2 transition-colors ${bgClass}`}
                  >
                    <SwaraGlyph
                      short={key.short}
                      octave={key.octave}
                      className={`font-display text-xs font-bold ${
                        isActive
                          ? 'text-slate-950'
                          : isSa
                          ? 'text-amber-900'
                          : isPa
                          ? 'text-amber-700'
                          : 'text-slate-800'
                      }`}
                    />
                    <span
                      className={`font-mono text-[9px] font-semibold leading-none ${
                        isActive ? 'text-slate-900' : 'text-slate-500'
                      }`}
                    >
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

                let bgClass =
                  'bg-gradient-to-b from-slate-800 to-slate-950 text-slate-200 border-slate-950 hover:from-slate-700 hover:to-slate-900';
                if (isActive) {
                  bgClass = 'bg-emerald-500 text-slate-950 border-emerald-700';
                } else if (isSa) {
                  bgClass =
                    'bg-gradient-to-b from-amber-500 to-amber-700 text-amber-50 border-amber-800 hover:from-amber-400';
                } else if (isPa) {
                  bgClass =
                    'bg-gradient-to-b from-slate-700 to-amber-950 text-amber-200 border-slate-950';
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
                    style={{
                      left: `${key.leftPx}px`,
                      width: `${BLACK_KEY_WIDTH}px`,
                    }}
                    className={`absolute top-0 z-10 flex h-[80px] flex-col items-center justify-end gap-0.5 rounded-b-md border pb-1.5 shadow-lg transition-colors ${bgClass}`}
                  >
                    <SwaraGlyph
                      short={key.short}
                      octave={key.octave}
                      className="font-display text-[10px] font-bold"
                    />
                    <span
                      className={`font-mono text-[7.5px] font-medium leading-none ${
                        isActive
                          ? 'text-slate-950'
                          : isSa
                          ? 'text-amber-100'
                          : 'text-slate-400'
                      }`}
                    >
                      {key.westernNote}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <p className="mt-1 text-[10px] text-slate-500">
            Scroll sideways for all 3 octaves ·{' '}
            <span className="text-amber-400/90">Gold = Sa</span>, subtle tint = Pa · Toggle{' '}
            <span className="text-slate-300">Hold</span> to sustain a drone note hands-free.
          </p>
        </div>
      )}
    </div>
  );
};
