import React, { useEffect, useRef, useState } from 'react';
import { getPreloadedAssetUrl } from '../engine/assetPreloader';

export type TouchAction = 'leanBack' | 'leanForward' | 'brake' | 'throttle';

export interface TouchInputState {
  leanBack: boolean;
  leanForward: boolean;
  brake: boolean;
  throttle: boolean;
}

interface TouchControlsProps {
  onChange: (state: TouchInputState) => void;
  disabled?: boolean;
  hideKeyHints?: boolean;
  hudScale?: number;
  hudOpacity?: number;
  highlightThrottle?: boolean;
}

interface SpriteButtonSpec {
  action: TouchAction;
  labelFa: string;
  keyHint: string;
  src: string;
  glowIdle: string;
  glowActive: string;
  activeTransform: string;
  sizeClass: string;
}

/**
 * STRICT 4-CONTROL MOBILE LANDSCAPE ERGONOMICS:
 * - Bottom-Left: Lean-Back ("عقب / تک‌چرخ", outer left) + Lean-Forward ("جلو", inner left)
 * - Bottom-Right: Brake lever ("ترمز", inner right) + Throttle grip ("گاز", outer right)
 * - Explicitly excludes the bottom-right Foot Brake pedal ("ترمز پایی")!
 */
const LEFT_BUTTONS: SpriteButtonSpec[] = [
  {
    action: 'leanBack',
    labelFa: 'عقب / تک‌چرخ',
    keyHint: 'A',
    src: '/assets/hud/btn-lean-back.png',
    glowIdle: 'drop-shadow(0 6px 14px rgba(0,0,0,0.58))',
    glowActive:
      'drop-shadow(0 0 18px rgba(245,158,11,0.88)) drop-shadow(0 3px 8px rgba(0,0,0,0.7)) brightness(1.14)',
    activeTransform: 'scale(0.92) translateY(2px)',
    sizeClass:
      'h-[72px] w-[72px] sm:h-[88px] sm:w-[88px] md:h-[98px] md:w-[98px] [@media(max-height:460px)]:h-[74px] [@media(max-height:460px)]:w-[74px]',
  },
  {
    action: 'leanForward',
    labelFa: 'جلو',
    keyHint: 'D',
    src: '/assets/hud/btn-lean-forward.png',
    glowIdle: 'drop-shadow(0 6px 14px rgba(0,0,0,0.58))',
    glowActive:
      'drop-shadow(0 0 18px rgba(96,165,250,0.88)) drop-shadow(0 3px 8px rgba(0,0,0,0.7)) brightness(1.14)',
    activeTransform: 'scale(0.92) translateY(2px)',
    sizeClass:
      'h-[72px] w-[72px] sm:h-[88px] sm:w-[88px] md:h-[98px] md:w-[98px] [@media(max-height:460px)]:h-[74px] [@media(max-height:460px)]:w-[74px]',
  },
];

const RIGHT_BUTTONS: SpriteButtonSpec[] = [
  {
    action: 'brake',
    labelFa: 'ترمز',
    keyHint: 'S',
    src: '/assets/hud/btn-brake.png',
    glowIdle: 'drop-shadow(0 6px 14px rgba(0,0,0,0.58))',
    glowActive:
      'drop-shadow(0 0 20px rgba(239,68,68,0.92)) drop-shadow(0 3px 8px rgba(0,0,0,0.7)) brightness(1.14)',
    // Subtle realistic brake-lever squeeze feedback
    activeTransform: 'scale(0.93) rotate(4deg) translateY(2px)',
    sizeClass:
      'h-[74px] w-[104px] sm:h-[90px] sm:w-[126px] md:h-[100px] md:w-[140px] [@media(max-height:460px)]:h-[76px] [@media(max-height:460px)]:w-[106px]',
  },
  {
    action: 'throttle',
    labelFa: 'گاز',
    keyHint: 'W',
    src: '/assets/hud/btn-throttle.png',
    glowIdle: 'drop-shadow(0 6px 14px rgba(0,0,0,0.58))',
    glowActive:
      'drop-shadow(0 0 22px rgba(245,158,11,0.95)) drop-shadow(0 3px 8px rgba(0,0,0,0.7)) brightness(1.16)',
    // Subtle realistic twist-grip rotation + depression feedback
    activeTransform: 'scale(0.93) rotate(-5deg) translateY(2px)',
    sizeClass:
      'h-[76px] w-[104px] sm:h-[92px] sm:w-[128px] md:h-[102px] md:w-[142px] [@media(max-height:460px)]:h-[78px] [@media(max-height:460px)]:w-[108px]',
  },
];

/**
 * True Multi-Touch Pointer-Event Controls powered by the 4 isolated photorealistic HUD sprites.
 * Uses a pointerId -> TouchAction map with pointer capture, generous invisible touch padding,
 * suppressed long-press/context menus, and simultaneous left-thumb + right-thumb input.
 */
export const TouchControls: React.FC<TouchControlsProps> = ({
  onChange,
  disabled = false,
  hideKeyHints = false,
  hudScale = 1,
  hudOpacity = 0.92,
  highlightThrottle = false,
}) => {
  const safeScale = Math.max(0.8, Math.min(1.2, hudScale));
  const safeOpacity = Math.max(0.55, Math.min(1.0, hudOpacity));
  const activePointersRef = useRef<Map<number, TouchAction>>(new Map());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [pressed, setPressed] = useState<TouchInputState>({
    leanBack: false,
    leanForward: false,
    brake: false,
    throttle: false,
  });

  const emitState = () => {
    const next: TouchInputState = {
      leanBack: false,
      leanForward: false,
      brake: false,
      throttle: false,
    };
    activePointersRef.current.forEach((action) => {
      next[action] = true;
    });
    setPressed(next);
    onChangeRef.current(next);
  };

  useEffect(() => {
    const clearAll = () => {
      if (activePointersRef.current.size > 0) {
        activePointersRef.current.clear();
        emitState();
      }
    };
    window.addEventListener('blur', clearAll);
    return () => {
      window.removeEventListener('blur', clearAll);
      clearAll();
    };
  }, []);

  useEffect(() => {
    if (disabled && activePointersRef.current.size > 0) {
      activePointersRef.current.clear();
      emitState();
    }
  }, [disabled]);

  const handlePointerDown = (action: TouchAction) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if synthetic event cannot capture
    }
    activePointersRef.current.set(e.pointerId, action);
    emitState();
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.delete(e.pointerId);
      emitState();
    }
  };

  const renderSpriteButton = (spec: SpriteButtonSpec) => {
    const isActive = pressed[spec.action];

    return (
      <button
        key={spec.action}
        type="button"
        tabIndex={-1}
        data-testid={`control-${spec.action}`}
        aria-label={spec.labelFa}
        aria-pressed={isActive}
        onPointerDown={handlePointerDown(spec.action)}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={handlePointerEnd}
        onContextMenu={(e) => e.preventDefault()}
        className={`pointer-events-auto relative flex items-center justify-center p-1.5 -m-1.5 bg-transparent border-0 outline-none select-none touch-none ${spec.sizeClass}`}
        style={{
          touchAction: 'none',
          userSelect: 'none',
          WebkitTouchCallout: 'none',
          WebkitTapHighlightColor: 'transparent',
        }}
      >
        {highlightThrottle && spec.action === 'throttle' && (
          <span
            aria-hidden="true"
            data-testid="throttle-launch-pulse"
            className="pointer-events-none absolute inset-1 rounded-full border-2 border-[#fbbf24] shadow-[0_0_24px_rgba(251,191,36,0.9)] animate-ping"
          />
        )}
        <img
          src={getPreloadedAssetUrl(spec.src)}
          alt=""
          decoding="sync"
          loading="eager"
          draggable={false}
          className="h-full w-full object-contain pointer-events-none transition-transform duration-50 ease-out"
          style={{
            transform: isActive ? spec.activeTransform : 'scale(1)',
            filter: isActive ? spec.glowActive : spec.glowIdle,
          }}
        />
        {!hideKeyHints && (
          <span className="font-telemetry pointer-events-none absolute top-0.5 right-1 rounded bg-[#141719]/85 px-1.5 py-0.5 text-[10px] font-bold text-[#d8cfc0]/85 border border-[#c59b5f]/35">
            {spec.keyHint}
          </span>
        )}
      </button>
    );
  };

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex items-end justify-between px-3 pb-1.5 sm:px-5 sm:pb-3"
      style={{
        paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0px))',
        paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0px))',
        paddingBottom: 'max(0.35rem, env(safe-area-inset-bottom, 0px))',
        opacity: safeOpacity,
      }}
      dir="ltr"
    >
      {/* Bottom-Left Ergonomic Thumb Zone: Lean Back (outer left) & Lean Forward (inner left) */}
      <div
        className="flex items-end gap-2.5 sm:gap-3.5"
        style={{ transform: `scale(${safeScale})`, transformOrigin: 'bottom left' }}
      >
        {LEFT_BUTTONS.map(renderSpriteButton)}
      </div>

      {/* Bottom-Right Ergonomic Thumb Zone: Brake Lever (inner right) & Throttle Grip (outer right) */}
      <div
        className="flex items-end gap-1.5 sm:gap-2.5"
        style={{ transform: `scale(${safeScale})`, transformOrigin: 'bottom right' }}
      >
        {RIGHT_BUTTONS.map(renderSpriteButton)}
      </div>
    </div>
  );
};
