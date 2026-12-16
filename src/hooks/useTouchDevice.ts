import { useEffect, useState } from 'react';

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const hasTouch =
    typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;
  const noHover =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: none)').matches;
  return coarsePointer || (hasTouch && noHover);
}

/**
 * Detects touch-first devices (mobile/tablet) so desktop keyboard shortcut hints
 * and keycap badges are automatically hidden on touch screens.
 */
export function useTouchDevice(): boolean {
  const [isTouch, setIsTouch] = useState<boolean>(detectTouchDevice);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(pointer: coarse)');
    const update = () => setIsTouch(detectTouchDevice());
    update();
    mq.addEventListener?.('change', update);
    return () => {
      mq.removeEventListener?.('change', update);
    };
  }, []);

  return isTouch;
}
