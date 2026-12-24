import React from 'react';

interface SwaraGlyphProps {
  short: string;
  octave: number;
  className?: string;
  dotClassName?: string;
}

/**
 * Renders Hindustani swara notation with crisp vector-positioned Mandra (dot below)
 * and Taar (dot above) octave indicators that never shift unevenly across mobile fonts.
 */
export const SwaraGlyph: React.FC<SwaraGlyphProps> = ({
  short,
  octave,
  className = '',
  dotClassName = '',
}) => {
  return (
    <span className={`relative inline-flex items-center justify-center leading-none ${className}`}>
      {octave >= 1 && (
        <span
          aria-hidden="true"
          className={`absolute -top-[0.28em] left-1/2 -translate-x-1/2 h-[0.16em] w-[0.16em] min-h-[4px] min-w-[4px] rounded-full bg-current ${dotClassName}`}
        />
      )}
      <span>{short}</span>
      {octave <= -1 && (
        <span
          aria-hidden="true"
          className={`absolute -bottom-[0.28em] left-1/2 -translate-x-1/2 h-[0.16em] w-[0.16em] min-h-[4px] min-w-[4px] rounded-full bg-current ${dotClassName}`}
        />
      )}
    </span>
  );
};
