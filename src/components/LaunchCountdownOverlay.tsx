import React from 'react';
import { LAUNCH_COUNTDOWN_SECONDS, toPersianDigits } from '../engine/garageStore';

interface LaunchCountdownOverlayProps {
  visible: boolean;
  launchTimer: number;
  showGoFlash: boolean;
}

/**
 * Non-obstructive upper-center 3-second Launch-or-Lose SVG countdown ring + Persian prompt.
 * Never obscures the motorcycle or bottom cockpit HUD.
 */
export const LaunchCountdownOverlay: React.FC<LaunchCountdownOverlayProps> = ({
  visible,
  launchTimer,
  showGoFlash,
}) => {
  if (!visible && !showGoFlash) return null;

  if (showGoFlash) {
    return (
      <div
        dir="rtl"
        data-testid="launch-go-badge"
        className="pointer-events-none fixed inset-x-0 top-14 sm:top-16 z-30 flex justify-center"
      >
        <div className="launch-go-badge rounded-2xl border-2 border-[#86efac] bg-gradient-to-b from-[#16a34a] to-[#15803d] px-7 py-2 text-xl sm:text-2xl font-black text-white shadow-[0_0_28px_rgba(34,197,94,0.72)]">
          حرکت!
        </div>
      </div>
    );
  }

  const clamped = Math.max(0, Math.min(LAUNCH_COUNTDOWN_SECONDS, launchTimer));
  const frac = clamped / LAUNCH_COUNTDOWN_SECONDS;
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - frac);

  const wholeSec = Math.max(1, Math.min(3, Math.ceil(Math.max(0.01, clamped)))) as 1 | 2 | 3;
  const isUrgent = clamped <= 1.2;
  const isWarning = clamped <= 2.0 && clamped > 1.0;

  const ringColor =
    clamped <= 1.0 ? '#ef4444' : isWarning ? '#f97316' : '#fbbf24';
  const glowStyle =
    clamped <= 1.0
      ? 'drop-shadow(0 0 14px rgba(239,68,68,0.85))'
      : isWarning
        ? 'drop-shadow(0 0 12px rgba(249,115,22,0.75))'
        : 'drop-shadow(0 0 10px rgba(251,191,36,0.6))';

  return (
    <div
      dir="rtl"
      data-testid="launch-countdown-overlay"
      className="pointer-events-none fixed inset-x-0 top-12 sm:top-14 z-30 flex flex-col items-center gap-1.5 px-4 select-none"
    >
      {/* Circular SVG Radial Countdown Ring */}
      <div
        className="relative flex h-[78px] w-[78px] sm:h-[86px] sm:w-[86px] items-center justify-center rounded-full bg-[#0e1419]/84 border border-white/15 shadow-2xl"
        style={{ filter: glowStyle }}
      >
        <svg viewBox="0 0 84 84" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle
            cx="42"
            cy="42"
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth="6"
          />
          <circle
            cx="42"
            cy="42"
            r={radius}
            fill="none"
            stroke={ringColor}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <span
          key={wholeSec}
          data-testid="launch-countdown-digit"
          className="launch-tick-pop absolute text-3xl sm:text-4xl font-black"
          style={{ color: ringColor }}
        >
          {toPersianDigits(wholeSec)}
        </span>
      </div>

      {/* Clear Persian Launch Prompt Pill */}
      <div
        data-testid="launch-countdown-prompt"
        className={`rounded-xl border px-3.5 py-1 text-xs sm:text-sm font-extrabold shadow-xl ${
          isUrgent
            ? 'animate-pulse border-[#ef4444]/85 bg-[#2d1014]/92 text-[#fecaca]'
            : 'border-[#fbbf24]/65 bg-[#121920]/90 text-[#fef3c7]'
        }`}
      >
        {isUrgent ? 'زود باش حاجی! الان خاموش می‌شه!' : 'دستت رو بذار روی گاز! حرکت کن!'}
      </div>
    </div>
  );
};
