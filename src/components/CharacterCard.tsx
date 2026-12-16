import React from 'react';
import { getPreloadedAssetUrl } from '../engine/assetPreloader';

export type CharacterCardVariant = 'title' | 'modal';

interface CharacterCardProps {
  src: string;
  alt: string;
  variant: CharacterCardVariant;
  caption?: string;
  testId?: string;
}

/**
 * Universal centered full-frame character illustration card.
 * Enforces an isolated padded image viewport strictly separated from any caption bar
 * so 100% of every rider/motorcycle sprite (fist/hair down to boots/tires) renders
 * centered with zero cropping or text overlap across desktop and mobile landscape.
 */
export const CharacterCard: React.FC<CharacterCardProps> = ({
  src,
  alt,
  variant,
  caption,
  testId,
}) => {
  const isTitle = variant === 'title';

  const containerClasses = isTitle
    ? 'hidden sm:flex w-40 md:w-52 [@media(max-height:460px)]:w-36 flex-col overflow-hidden rounded-xl border border-[#c59b5f]/40 bg-[#122228]/65 backdrop-blur-[2px] shadow-[0_10px_28px_rgba(0,0,0,0.45)]'
    : 'flex shrink-0 w-40 sm:w-44 [@media(max-height:460px)]:w-36 flex-col overflow-hidden rounded-xl border border-[#c59b5f]/35 bg-gradient-to-b from-[#172c34] to-[#0c181d] shadow-[0_10px_24px_rgba(0,0,0,0.45)]';

  const viewportClasses = isTitle
    ? 'flex h-28 md:h-36 [@media(max-height:460px)]:h-24 w-full items-center justify-center overflow-hidden p-2.5 sm:p-3'
    : 'flex h-32 sm:h-44 [@media(max-height:460px)]:h-28 w-full items-center justify-center overflow-hidden p-3 sm:p-3.5';

  return (
    <div dir="rtl" data-testid={testId} className={containerClasses}>
      <div className={viewportClasses}>
        <img
          src={getPreloadedAssetUrl(src)}
          alt={alt}
          decoding="sync"
          loading="eager"
          className="h-full w-full max-h-full max-w-full object-contain object-center select-none drop-shadow-[0_8px_16px_rgba(0,0,0,0.6)]"
          draggable={false}
        />
      </div>
      {caption && (
        <div className="w-full border-t border-[#c59b5f]/25 bg-[#0a1419]/80 px-2.5 py-1 text-center">
          <span className="block truncate text-[11px] font-bold leading-tight text-[#f3e6d3]">
            {caption}
          </span>
        </div>
      )}
    </div>
  );
};
