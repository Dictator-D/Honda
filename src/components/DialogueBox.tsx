import React, { useEffect, useState } from 'react';
import { ActiveDialogueState } from '../engine/riderVoice';

interface DialogueBoxProps {
  dialogue: ActiveDialogueState | null;
}

/**
 * Minimal elevated Persian Material dialogue card locked centered directly ABOVE
 * the bottom-center Honda speedometer + fuel gauge cluster so it NEVER overlaps
 * the speedometer dial, fuel arc, or left/right thumb controls.
 */
export const DialogueBox: React.FC<DialogueBoxProps> = ({ dialogue }) => {
  const [rendered, setRendered] = useState<ActiveDialogueState | null>(dialogue);
  const [visible, setVisible] = useState<boolean>(Boolean(dialogue));

  useEffect(() => {
    if (dialogue) {
      setRendered(dialogue);
      const raf = window.requestAnimationFrame(() => setVisible(true));
      return () => window.cancelAnimationFrame(raf);
    }

    setVisible(false);
    const timer = window.setTimeout(() => {
      setRendered(null);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [dialogue]);

  if (!rendered) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[90px] sm:bottom-[112px] md:bottom-[126px] [@media(max-height:460px)]:bottom-[90px] z-30 flex justify-center px-6"
      aria-live="polite"
      aria-atomic="true"
    >
      <div
        data-testid="rider-dialogue-box"
        dir="rtl"
        className={`flex max-w-[360px] items-center gap-2.5 rounded-xl border border-[#c59b5f]/45 bg-[#122026]/92 px-3.5 py-2 sm:px-4 sm:py-2.5 shadow-[0_8px_28px_rgba(0,0,0,0.58)] backdrop-blur-[2px] transition-all duration-200 ease-out ${
          visible ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-2.5 scale-95 opacity-0'
        }`}
      >
        {/* Subtle animated warm amber audio-level bars */}
        <div
          className="flex h-4 shrink-0 items-end gap-[2.5px]"
          aria-hidden="true"
        >
          <span className="voice-bar voice-bar-1 w-[3px] rounded-full bg-[#f59e0b]" />
          <span className="voice-bar voice-bar-2 w-[3px] rounded-full bg-[#f59e0b]" />
          <span className="voice-bar voice-bar-3 w-[3px] rounded-full bg-[#f59e0b]" />
        </div>

        {/* Clean readable RTL Persian rider line */}
        <p className="whitespace-pre-line text-center text-xs sm:text-sm font-bold leading-snug tracking-tight text-[#f7f2ea]">
          {rendered.text}
        </p>
      </div>
    </div>
  );
};
