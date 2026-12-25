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
    <div className="studio-card overflow-hidden rounded-2xl">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-left"
          aria-expanded={expanded}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#38BDF8]/15 text-[#7DD3FC]">
            <Piano className="h-4 w-4" />
          </div>
          <div>
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-200">
              Harmonium Strip
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5 text-slate-500" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
              )}
            </h2>
            <p className="font-mono text-[11px] text-slate-400">
              {classical ? 'Sa' : 'Key'} = {midiToNoteName(settings.rootSaMidi)} · 3 octaves offline
            </p>
          </div>
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Tone Selector: Warm | Deep | Bright */}
          <div
            className="inline-flex rounded-xl bg-[#05080F] p-0.5 ring-1 ring-[#1C2B45]"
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
                    ? 'bg-[#38BDF8] text-[#05080F]'
                    : 'text-slate-400 hover:text-slate-100'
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
                ? 'bg-[#38BDF8]/20 text-[#7DD3FC] ring-1 ring-[#38BDF8]/50'
                : 'bg-[#0D1524] text-slate-400 ring-1 ring-[#1C2B45] hover:text-slate-100'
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
                ? 'bg-[#34D399]/20 text-[#34D399] ring-1 ring-[#34D399]/40'
                : 'bg-[#38BDF8] text-[#05080F] hover:bg-[#7DD3FC]'
            }`}
          >
            <Play className="h-3 w-3 fill-current" />
            {classical ? 'Play Sargam' : 'Play Scale'}
          </button>

          <button
            type="button"
            id="btn-harmonium-stop"
            onClick={stopEverything}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-[#1C2B45] bg-[#0D1524] px-2.5 text-xs font-semibold text-slate-300 transition hover:border-[#38BDF8]/40 hover:text-[#F87171] active:scale-[0.97]"
            title="Stop all harmonium notes"
          >
            <Square className="h-3 w-3 fill-current" />
            Stop
          </button>
        </div>
      </div>

      {/* Scrollable 3-Octave Piano Strip */}
      {expanded && (
        <div className="border-t border-[#1C2B45] bg-[#05080F] px-3 pb-3 pt-2.5">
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
                  bgClass = 'bg-[#34D399] text-[#05080F] shadow-[inset_0_0_0_2px_#059669]';
                } else if (isSa) {
                  bgClass = 'bg-[#BAE6FD] text-[#05080F] hover:bg-[#E0F2FE]';
                } else if (isPa) {
                  bgClass = 'bg-[#E0F2FE] text-slate-900 hover:bg-white';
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
                    className={`absolute top-0 flex h-[130px] flex-col items-center justify-end gap-1 rounded-b-lg border border-[#05080F]/70 pb-2 transition-colors ${bgClass}`}
                  >
                    <SwaraGlyph
                      short={key.short}
                      octave={key.octave}
                      className={`font-display text-xs font-bold ${
                        isActive
                          ? 'text-[#05080F]'
                          : isSa
                          ? 'text-sky-900'
                          : isPa
                          ? 'text-sky-700'
                          : 'text-slate-800'
                      }`}
                    />
                    <span
                      className={`font-mono text-[9px] font-semibold leading-none ${
                        isActive ? 'text-[#05080F]' : 'text-slate-500'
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
                  'bg-gradient-to-b from-[#162238] to-[#05080F] text-slate-200 border-[#05080F] hover:from-[#1E2F4D] hover:to-[#0A101D]';
                if (isActive) {
                  bgClass = 'bg-[#34D399] text-[#05080F] border-emerald-700';
                } else if (isSa) {
                  bgClass =
                    'bg-gradient-to-b from-[#38BDF8] to-[#0284C7] text-[#05080F] border-[#0369A1] hover:from-[#7DD3FC]';
                } else if (isPa) {
                  bgClass =
                    'bg-gradient-to-b from-[#1C2B45] to-[#0C4A6E] text-[#BAE6FD] border-[#05080F]';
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
                          ? 'text-[#05080F]'
                          : isSa
                          ? 'text-[#05080F]/80'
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
            <span className="text-[#7DD3FC]">
              {classical ? 'Blue = Sa' : 'Blue = Root'}
            </span>
            , subtle tint = {classical ? 'Pa' : '5th'} · Toggle{' '}
            <span className="text-slate-300">Hold</span> to sustain a drone note hands-free.
          </p>
        </div>
      )}
    </div>
  );
};
