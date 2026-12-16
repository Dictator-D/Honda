import React from 'react';
import { Play } from 'lucide-react';
import { CharacterCard } from './CharacterCard';

interface TitleOverlayProps {
  onStart: () => void;
  hideKeyboardHints?: boolean;
}

/**
 * Title screen staged over the live PixiJS proving ground.
 * Compact responsive upper-left layout guarantees the Start CTA never overlaps
 * distance signposts on desktop or compact landscape mobile viewports.
 */
export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  onStart,
  hideKeyboardHints = false,
}) => {
  return (
    <div
      dir="ltr"
      className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between px-4 py-3 sm:px-9 sm:py-7"
    >
      {/* Top row: Upper-left Start CTA + Upper-right Relaxed Lean Rider Portrait */}
      <div className="flex w-full items-start justify-between gap-4">
        {/* Compact Upper-Left Emblem + Start CTA kept strictly in top calm negative space */}
        <div className="pointer-events-auto flex max-w-[380px] flex-col items-start gap-2.5 sm:gap-4">
          {/* Bespoke inline SVG Proving Ground Crest & Wordmark (explicit LTR layout) */}
          <svg
            viewBox="0 0 390 112"
            className="w-[230px] sm:w-[360px] h-auto overflow-visible"
            role="img"
            aria-label="CG 125 Physics Sandbox"
          >
            <defs>
              <filter id="titleTextShadow" x="-10%" y="-10%" width="125%" height="135%">
                <feDropShadow dx="0" dy="1.8" stdDeviation="2.1" floodColor="#140b06" floodOpacity="0.82" />
              </filter>
            </defs>

            {/* Mechanical corner frame brackets */}
            <path
              d="M2 18 L2 2 L28 2 M388 94 L388 110 L362 110"
              fill="none"
              stroke="#c91d26"
              strokeWidth="2.5"
              strokeLinecap="square"
            />
            <line x1="16" y1="82" x2="374" y2="82" stroke="#f5e6cf" strokeOpacity="0.35" strokeWidth="1.4" />

            {/* Spoked Wheel Crest */}
            <g transform="translate(44, 42)" filter="url(#titleTextShadow)">
              <circle cx="0" cy="0" r="25" fill="#201f1d" stroke="#c91d26" strokeWidth="2.5" />
              <circle cx="0" cy="0" r="16.5" fill="none" stroke="#d8d3c9" strokeWidth="1.6" />
              <path
                d="M0 -16.5 L0 16.5 M-16.5 0 L16.5 0 M-11.7 -11.7 L11.7 11.7 M-11.7 11.7 L11.7 -11.7"
                stroke="#9e988e"
                strokeWidth="1.2"
              />
              <circle cx="0" cy="0" r="4.5" fill="#c91d26" />
            </g>

            <text
              x="86"
              y="43"
              textAnchor="start"
              fill="#fff9f0"
              fontFamily="Chakra Petch, sans-serif"
              fontWeight="700"
              fontSize="40"
              letterSpacing="2"
              filter="url(#titleTextShadow)"
            >
              CG 125
            </text>
            <text
              x="86"
              y="69"
              textAnchor="start"
              fill="#fff5e4"
              fontFamily="Vazirmatn, sans-serif"
              fontWeight="800"
              fontSize="17.5"
              filter="url(#titleTextShadow)"
            >
              آزمایشگاه فیزیک موتورسیکلت
            </text>
            <text
              x="18"
              y="101"
              textAnchor="start"
              fill="#efe3d1"
              fontFamily="JetBrains Mono, monospace"
              fontWeight="600"
              fontSize="11"
              letterSpacing="1.25"
              filter="url(#titleTextShadow)"
            >
              300M STAGE 1 · PLANCK.JS + 2-BONE IK
            </text>
          </svg>

          <button
            type="button"
            dir="rtl"
            data-start="true"
            onClick={onStart}
            className="group flex items-center gap-2.5 rounded-md bg-[#c91d26] px-5 py-2.5 sm:px-7 sm:py-3.5 text-sm sm:text-base font-extrabold text-[#f7f4ee] shadow-[0_5px_0_#7a0e14] transition-transform duration-150 hover:bg-[#dc2626] active:translate-y-0.5 active:shadow-[0_2px_0_#7a0e14] whitespace-nowrap"
          >
            <Play className="h-4 w-4 sm:h-5 sm:w-5 fill-current" />
            <span>شروع رانندگی</span>
          </button>
        </div>

        {/* Clean full-frame Relaxed Lean pose portrait framed cleanly in upper-right sky space */}
        <CharacterCard
          src="/assets/rider/pose-relaxed.png"
          alt="راننده هوندا CG 125"
          variant="title"
          caption="آماده حرکت · مرحله اول"
          testId="title-character-card"
        />
      </div>

      {/* Desktop keyboard shortcut hint line — automatically hidden on touch devices */}
      {!hideKeyboardHints && (
        <div className="flex w-full items-center justify-center" dir="rtl">
          <p className="font-telemetry text-xs text-[#b5afa5] tracking-wide text-center">
            W / ↑ گاز · S / ↓ ترمز · A / ← عقب (تک‌چرخ) · D / → جلو · R ریست · Esc توقف
          </p>
        </div>
      )}
    </div>
  );
};
