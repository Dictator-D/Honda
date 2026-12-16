export interface PixelBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface BackgroundCleanupResult {
  modified: boolean;
  alreadyTransparent: boolean;
  clearedPixels: number;
}

function isNearWhite(r: number, g: number, b: number, minChannel: number, maxChroma: number): boolean {
  const minVal = r < g ? (r < b ? r : b) : g < b ? g : b;
  if (minVal < minChannel) return false;
  const maxVal = r > g ? (r > b ? r : b) : g > b ? g : b;
  return maxVal - minVal <= maxChroma;
}

/**
 * Inspects the outer corner patches of an RGBA pixel buffer.
 * - If the image already has real alpha transparency at its corners, leaves it 100% untouched.
 * - If the outer corners are solid white or near-white, performs a fast iterative edge-connected
 *   flood-fill strictly from the outer borders with soft edge feathering so shiny white chrome
 *   highlights inside the motorcycle or wheel are NEVER erased.
 */
export function cleanupImageBackground(
  data: Uint8ClampedArray,
  width: number,
  height: number
): BackgroundCleanupResult {
  if (width <= 0 || height <= 0) {
    return { modified: false, alreadyTransparent: false, clearedPixels: 0 };
  }

  // 1. Inspect outer corner pixels (small patches at all 4 corners)
  const patch = Math.max(1, Math.min(4, Math.floor(Math.min(width, height) * 0.02)));
  const cornerOrigins: Array<[number, number]> = [
    [0, 0],
    [width - patch, 0],
    [0, height - patch],
    [width - patch, height - patch],
  ];

  let transparentCornerSamples = 0;
  let whiteCornerSamples = 0;
  let totalCornerSamples = 0;

  for (const [ox, oy] of cornerOrigins) {
    for (let dy = 0; dy < patch; dy++) {
      for (let dx = 0; dx < patch; dx++) {
        const idx = ((oy + dy) * width + (ox + dx)) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        totalCornerSamples++;
        if (a < 200) {
          transparentCornerSamples++;
        } else if (a >= 245 && isNearWhite(r, g, b, 232, 24)) {
          whiteCornerSamples++;
        }
      }
    }
  }

  // If the corners already carry real transparency, keep the image completely untouched.
  if (transparentCornerSamples > 0) {
    return { modified: false, alreadyTransparent: true, clearedPixels: 0 };
  }

  // Only run edge-connected white cleanup when corners are genuinely solid white / near-white.
  if (whiteCornerSamples < totalCornerSamples * 0.75) {
    return { modified: false, alreadyTransparent: false, clearedPixels: 0 };
  }

  const pixelCount = width * height;
  const visited = new Uint8Array(pixelCount);
  const bgMask = new Uint8Array(pixelCount);
  const queue = new Int32Array(pixelCount);
  let head = 0;
  let tail = 0;

  const trySeed = (x: number, y: number) => {
    const p = y * width + x;
    if (visited[p]) return;
    const idx = p * 4;
    if (data[idx + 3] < 200 || isNearWhite(data[idx], data[idx + 1], data[idx + 2], 226, 26)) {
      visited[p] = 1;
      bgMask[p] = 1;
      queue[tail++] = p;
    }
  };

  // Seed strictly from the 4 outer image borders
  for (let x = 0; x < width; x++) {
    trySeed(x, 0);
    trySeed(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    trySeed(0, y);
    trySeed(width - 1, y);
  }

  // Iterative 4-connected BFS flood fill
  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;

    if (x > 0) trySeed(x - 1, y);
    if (x + 1 < width) trySeed(x + 1, y);
    if (y > 0) trySeed(x, y - 1);
    if (y + 1 < height) trySeed(x, y + 1);
  }

  // Erase connected background pixels
  let clearedPixels = 0;
  for (let p = 0; p < pixelCount; p++) {
    if (bgMask[p]) {
      data[p * 4 + 3] = 0;
      clearedPixels++;
    }
  }

  // Soft 1px edge feathering on border pixels touching the removed background
  // so anti-aliased white fringes blend cleanly without touching interior chrome highlights.
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      if (bgMask[p]) continue;

      let bgNeighbors = 0;
      for (let ny = y - 1; ny <= y + 1; ny++) {
        if (ny < 0 || ny >= height) continue;
        const nRow = ny * width;
        for (let nx = x - 1; nx <= x + 1; nx++) {
          if (nx < 0 || nx >= width || (nx === x && ny === y)) continue;
          if (bgMask[nRow + nx]) bgNeighbors++;
        }
      }

      if (bgNeighbors === 0) continue;

      const idx = p * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      if (a === 0) continue;

      const minVal = r < g ? (r < b ? r : b) : g < b ? g : b;
      const maxVal = r > g ? (r > b ? r : b) : g > b ? g : b;
      const chroma = maxVal - minVal;

      if (minVal >= 190 && chroma <= 36) {
        // Compute smooth alpha falloff based on whiteness and border exposure
        const whiteness = Math.min(1, Math.max(0, (minVal - 185) / 68));
        const neighborFactor = Math.min(1, bgNeighbors / 4);
        const keepAlpha = Math.max(0.08, 1 - whiteness * (0.45 + 0.5 * neighborFactor));
        data[idx + 3] = Math.round(a * keepAlpha);
      }
    }
  }

  return { modified: clearedPixels > 0, alreadyTransparent: false, clearedPixels };
}

/**
 * Finds the tight bounding box of visible non-transparent pixels (`alpha > alphaThreshold`).
 * Used to trim empty transparent margins around the wheel PNG so its circular tire edge
 * aligns accurately with the Box2D physics wheel radius.
 */
export function computeOpaqueBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  alphaThreshold = 24
): PixelBounds {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[rowOffset + x * 4 + 3] > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1, width, height };
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}
