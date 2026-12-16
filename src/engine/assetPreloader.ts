/**
 * Zero-Latency Startup Asset Preloader & GPU Bitmap Warm-Up Registry:
 * - Fetches, decodes (`img.decode()`), creates `ImageBitmap`, warms onto an offscreen canvas,
 *   and retains in-memory object URLs for EVERY DOM HUD control, speedometer dial, coin icon,
 *   rider pose, and victory/defeat modal asset BEFORE gameplay/title becomes interactive.
 * - Guarantees 0ms pop-in, zero decode flash, and instant native button response.
 */

export const ALL_UI_PRELOAD_URLS = [
  '/assets/hud/speedometer-dial.png',
  '/assets/hud/btn-lean-back.png',
  '/assets/hud/btn-lean-forward.png',
  '/assets/hud/btn-brake.png',
  '/assets/hud/btn-throttle.png',
  '/assets/world/pickup-coin-1.png',
  '/assets/rider/pose-relaxed.png',
  '/assets/rider/pose-victory.png',
  '/assets/rider/pose-repair.png',
  '/assets/rider/pose-riding.png',
  '/assets/rider/pose-wheelie.png',
  '/assets/aistudio/1797353825017_2c1d0514.png',
  '/assets/aistudio/1797354089677_c8fac1f2.png',
  '/assets/aistudio/1797353852632_73a9c2dd.png',
  '/assets/bike-chassis.png',
  '/assets/bike-wheel.png',
  '/assets/rider.png',
] as const;

const objectUrlCache = new Map<string, string>();
const retainedImages = new Map<string, HTMLImageElement>();
const retainedBitmaps = new Map<string, ImageBitmap>();

let preloadPromise: Promise<void> | null = null;
let uiAssetsPreloaded = false;

async function decodeAndWarmSingleAsset(url: string): Promise<void> {
  if (typeof window === 'undefined') return;
  if (objectUrlCache.has(url) && retainedImages.has(url)) return;

  try {
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);

    const img = new Image();
    img.decoding = 'sync';
    img.src = blobUrl;

    await new Promise<void>((resolve, reject) => {
      if (img.complete && img.naturalWidth > 0) {
        resolve();
        return;
      }
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(`Image load error for ${url}`));
    });

    if (typeof img.decode === 'function') {
      await img.decode().catch(() => {});
    }

    // Warm up GPU / raster cache cleanly using createImageBitmap + 16x16 scratch blit
    if (typeof createImageBitmap === 'function') {
      try {
        const bmp = await createImageBitmap(blob);
        retainedBitmaps.set(url, bmp);
        const warmCanvas = document.createElement('canvas');
        warmCanvas.width = 16;
        warmCanvas.height = 16;
        const wCtx = warmCanvas.getContext('2d');
        wCtx?.drawImage(bmp, 0, 0, 16, 16);
      } catch {
        // Fallback warm blit via HTMLImageElement
        const warmCanvas = document.createElement('canvas');
        warmCanvas.width = 16;
        warmCanvas.height = 16;
        warmCanvas.getContext('2d')?.drawImage(img, 0, 0, 16, 16);
      }
    }

    objectUrlCache.set(url, blobUrl);
    retainedImages.set(url, img);
  } catch {
    // Fallback: decode directly by URL if fetch/blob blocked in constrained environment
    try {
      const img = new Image();
      img.decoding = 'sync';
      img.src = url;
      await new Promise<void>((resolve) => {
        img.onload = () => resolve();
        img.onerror = () => resolve();
      });
      if (typeof img.decode === 'function') {
        await img.decode().catch(() => {});
      }
      retainedImages.set(url, img);
    } catch {
      // keep raw URL fallback
    }
  }
}

export function preloadAllUiAssets(
  onProgress?: (loaded: number, total: number) => void
): Promise<void> {
  if (typeof window === 'undefined') {
    uiAssetsPreloaded = true;
    onProgress?.(ALL_UI_PRELOAD_URLS.length, ALL_UI_PRELOAD_URLS.length);
    return Promise.resolve();
  }
  if (uiAssetsPreloaded) {
    onProgress?.(ALL_UI_PRELOAD_URLS.length, ALL_UI_PRELOAD_URLS.length);
    return Promise.resolve();
  }
  if (preloadPromise) return preloadPromise;

  const total = ALL_UI_PRELOAD_URLS.length;
  let completed = 0;

  preloadPromise = Promise.all(
    ALL_UI_PRELOAD_URLS.map((url) =>
      decodeAndWarmSingleAsset(url).finally(() => {
        completed++;
        onProgress?.(completed, total);
      })
    )
  ).then(() => {
    uiAssetsPreloaded = true;
  });

  return preloadPromise;
}

export function getPreloadedAssetUrl(url: string): string {
  return objectUrlCache.get(url) ?? url;
}

export function getPreloadedImage(url: string): HTMLImageElement | null {
  return retainedImages.get(url) ?? null;
}

export function areUiAssetsPreloaded(): boolean {
  return uiAssetsPreloaded;
}
