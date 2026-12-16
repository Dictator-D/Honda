import { CanvasSource, Texture } from 'pixi.js';
import { cleanupImageBackground, computeOpaqueBounds } from './imageCleanup';

export interface BakedGarageBaySpec {
  backTexture: Texture;
  frontTexture: Texture;
  /** World width in meters of the exterior garage bay asset (`Image D` left facade crop) */
  widthMeters: number;
  /** World height in meters */
  heightMeters: number;
  /** Normalized X anchor placed directly at START_X (0m start line) */
  anchorX: number;
  /** Normalized Y anchor placed directly at groundY (y=0) */
  anchorY: number;
}

export interface BakedHeroCanvases {
  chassisCanvas: HTMLCanvasElement;
  wheelCanvas: HTMLCanvasElement;
  riderCanvas: HTMLCanvasElement;
  showcaseCanvas: HTMLCanvasElement;
}

export const GARAGE_IMAGE_A_URL = '/assets/aistudio/1797353825017_2c1d0514.png';
export const GARAGE_IMAGE_C_URL = '/assets/aistudio/1797354089677_c8fac1f2.png';
export const GARAGE_IMAGE_D_URL = '/assets/aistudio/1797353852632_73a9c2dd.png';

let cachedHeroCanvases: BakedHeroCanvases | null = null;

function createOffscreen(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/**
 * Softly inpaints a small rectangular overlay patch (such as a static label/leader line on Image C)
 * by blending vertically & horizontally mirrored clean background strips from outside the patch.
 */
function softInpaintRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  sampleOffsetX: number,
  sampleOffsetY: number
): void {
  const { canvas: patch, ctx: pCtx } = createOffscreen(w, h);
  pCtx.drawImage(
    ctx.canvas,
    Math.max(0, x + sampleOffsetX),
    Math.max(0, y + sampleOffsetY),
    w,
    h,
    0,
    0,
    w,
    h
  );
  // Subtle Gaussian-like feather mask around patch border so edges melt invisibly into blurred wall
  pCtx.globalCompositeOperation = 'destination-in';
  const rad = pCtx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.12, w * 0.5, h * 0.5, Math.max(w, h) * 0.52);
  rad.addColorStop(0, 'rgba(0,0,0,1)');
  rad.addColorStop(0.65, 'rgba(0,0,0,0.92)');
  rad.addColorStop(1, 'rgba(0,0,0,0)');
  pCtx.fillStyle = rad;
  pCtx.fillRect(0, 0, w, h);
  ctx.drawImage(patch, x, y);
}

/**
 * Produces the clean, high-resolution studio Honda CG 125 on paddock stand showcase from Image C
 * (`1797354089677_c8fac1f2.png`) with ZERO baked-in duplicate text labels or static dots.
 */
export function bakeCleanWorkshopShowcaseCanvas(imgC: HTMLImageElement): HTMLCanvasElement {
  const natW = imgC.naturalWidth || 2720;
  const natH = imgC.naturalHeight || 1530;

  // Crop strictly the left showcase half (before the right dark workshop card edge at u≈0.504)
  const cropW = Math.round(natW * 0.496);
  const outW = 1080;
  const outH = Math.round(outW * (natH / cropW));

  const { canvas, ctx } = createOffscreen(outW, outH);
  ctx.drawImage(imgC, 0, 0, cropW, natH, 0, 0, outW, outH);

  // Cleanly remove the 4 tiny baked static callout text + line fragments on Image C's left showcase
  // (Normalized to cropped width u_c = u / 0.496, v = y / natH):
  // 1. Top "انجین" label + diagonal line
  softInpaintRect(ctx, outW * 0.30, outH * 0.325, outW * 0.22, outH * 0.115, 0, -outH * 0.105);
  // 2. Mid-left "کمک‌فنر" label + horizontal line
  softInpaintRect(ctx, outW * 0.01, outH * 0.545, outW * 0.24, outH * 0.065, 0, -outH * 0.075);
  // 3. Lower-left "اگزوز" label + diagonal line
  softInpaintRect(ctx, outW * 0.01, outH * 0.655, outW * 0.20, outH * 0.10, 0, outH * 0.095);
  // 4. Right fender "تایر" label + angled line
  softInpaintRect(ctx, outW * 0.80, outH * 0.452, outW * 0.18, outH * 0.105, 0, -outH * 0.105);

  // Subtle dark right-edge vignette so showcase blends cleanly beside the Workshop glass panel
  const rightVignette = ctx.createLinearGradient(outW * 0.84, 0, outW, 0);
  rightVignette.addColorStop(0, 'rgba(14, 17, 21, 0)');
  rightVignette.addColorStop(1, 'rgba(14, 17, 21, 0.88)');
  ctx.fillStyle = rightVignette;
  ctx.fillRect(outW * 0.84, 0, outW * 0.16, outH);

  return canvas;
}

/**
 * Cleanly isolates high-res `bike-chassis.png`, `bike-wheel.png`, `rider.png`, and Workshop showcase
 * once in memory so Screen 1 (`GARAGE_HOME`) & Screen 2 (`GARAGE_WORKSHOP`) render at 60-120fps with zero pop-in.
 */
export function ensureBakedHeroCanvases(
  chassisImg: HTMLImageElement,
  wheelImg: HTMLImageElement,
  riderImg: HTMLImageElement,
  imgC: HTMLImageElement
): BakedHeroCanvases {
  if (cachedHeroCanvases) return cachedHeroCanvases;

  // 1. Clean chassis canvas
  const chW = Math.min(1280, chassisImg.naturalWidth || 1280);
  const chH = Math.round(chW * ((chassisImg.naturalHeight || 853) / (chassisImg.naturalWidth || 1280)));
  const { canvas: chassisCanvas, ctx: chCtx } = createOffscreen(chW, chH);
  chCtx.drawImage(chassisImg, 0, 0, chW, chH);
  const chData = chCtx.getImageData(0, 0, chW, chH);
  if (cleanupImageBackground(chData.data, chW, chH).modified) {
    chCtx.putImageData(chData, 0, 0);
  }

  // 2. Clean trimmed square wheel canvas
  const wMax = 512;
  const { canvas: wWork, ctx: wWorkCtx } = createOffscreen(wMax, wMax);
  wWorkCtx.drawImage(wheelImg, 0, 0, wMax, wMax);
  const wData = wWorkCtx.getImageData(0, 0, wMax, wMax);
  if (cleanupImageBackground(wData.data, wMax, wMax).modified) {
    wWorkCtx.putImageData(wData, 0, 0);
  }
  const wBounds = computeOpaqueBounds(wData.data, wMax, wMax, 24);
  const wSide = Math.max(wBounds.width, wBounds.height);
  const wCx = (wBounds.minX + wBounds.maxX + 1) * 0.5;
  const wCy = (wBounds.minY + wBounds.maxY + 1) * 0.5;
  const { canvas: wheelCanvas, ctx: wheelCtx } = createOffscreen(420, 420);
  wheelCtx.drawImage(wWork, wCx - wSide * 0.5, wCy - wSide * 0.5, wSide, wSide, 0, 0, 420, 420);

  // 3. Clean rider canvas
  const rMax = 880;
  const { canvas: riderCanvas, ctx: rCtx } = createOffscreen(rMax, rMax);
  rCtx.drawImage(riderImg, 0, 0, rMax, rMax);
  const rData = rCtx.getImageData(0, 0, rMax, rMax);
  if (cleanupImageBackground(rData.data, rMax, rMax).modified) {
    rCtx.putImageData(rData, 0, 0);
  }

  // 4. Clean 3/4 workshop showcase canvas
  const showcaseCanvas = bakeCleanWorkshopShowcaseCanvas(imgC);

  cachedHeroCanvases = {
    chassisCanvas,
    wheelCanvas,
    riderCanvas,
    showcaseCanvas,
  };
  return cachedHeroCanvases;
}

function canvasToTex(canvas: HTMLCanvasElement): Texture {
  return new Texture({
    source: new CanvasSource({
      resource: canvas,
      resolution: 1,
      scaleMode: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      autoGenerateMipmaps: true,
    }),
  });
}

/**
 * Splits Reference Image D (`1797353852632_73a9c2dd.png`) into 2.5D layered textures anchored cleanly
 * to Stage 1's left 0m origin (`START_X = 6`):
 * - `backTexture`: The concrete exterior shop facade, open interior shop bay (barrels, kettle, tool cabinet),
 *   concrete exit ramp, and upper guardrail feathered smoothly into Stage 1's asphalt road & sunset hills.
 * - `frontTexture`: Strictly the outer concrete right doorframe pillar & rolled-up shutter hood so the Honda
 *   CG 125 physically drives OUT from inside the shop bay behind the front pillar onto the 0m Start Line!
 */
export function bakeExteriorGarageBayParts(imgD: HTMLImageElement): BakedGarageBaySpec {
  const natW = imgD.naturalWidth || 2720;
  const natH = imgD.naturalHeight || 1530;

  // Crop u ∈ [0.0, 0.45], v ∈ [0.0, 0.89] (concrete facade + interior bay + concrete exit ramp + initial asphalt edge)
  const cropX = 0;
  const cropY = 0;
  const cropW = Math.round(natW * 0.45);
  const cropH = Math.round(natH * 0.89);

  const outW = 920;
  const outH = Math.round(outW * (cropH / cropW));

  // --- LAYER 1: Back Bay + Ramp (feathered seamlessly into Stage 1 sunset horizon & asphalt road) ---
  const { canvas: backCanvas, ctx: bCtx } = createOffscreen(outW, outH);
  bCtx.drawImage(imgD, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

  // Smooth horizontal & sky feathering on right 38% so the desert sky/mountains & Stage 1 cracked road blend seamlessly
  bCtx.globalCompositeOperation = 'destination-in';

  // Build radial/linear combined mask on a separate temp canvas
  const { canvas: maskC, ctx: mCtx } = createOffscreen(outW, outH);
  mCtx.fillStyle = '#000000';
  mCtx.fillRect(0, 0, outW, outH);

  // Top sky blend right of the building roofline (x > 63% of crop = building right roof overhang)
  const roofEndX = outW * 0.64;
  mCtx.globalCompositeOperation = 'destination-in';

  const skyRightFade = mCtx.createLinearGradient(roofEndX - outW * 0.04, 0, outW * 0.88, 0);
  skyRightFade.addColorStop(0, 'rgba(0,0,0,1)');
  skyRightFade.addColorStop(0.35, 'rgba(0,0,0,0.68)');
  skyRightFade.addColorStop(0.75, 'rgba(0,0,0,0.18)');
  skyRightFade.addColorStop(1, 'rgba(0,0,0,0)');
  mCtx.fillStyle = skyRightFade;
  mCtx.fillRect(roofEndX - outW * 0.04, 0, outW - (roofEndX - outW * 0.04), outH * 0.62);

  // Soft ramp-to-asphalt right-edge blend in lower half so concrete ramp merges cleanly onto tarmac
  const rightRampFade = mCtx.createLinearGradient(outW * 0.68, 0, outW * 0.98, 0);
  rightRampFade.addColorStop(0, 'rgba(0,0,0,1)');
  rightRampFade.addColorStop(0.55, 'rgba(0,0,0,0.72)');
  rightRampFade.addColorStop(1, 'rgba(0,0,0,0)');
  mCtx.fillStyle = rightRampFade;
  mCtx.fillRect(outW * 0.68, outH * 0.56, outW * 0.32, outH * 0.44);

  // Bottom feather right at the curb edge so subsurface terrain mesh remains clean below the asphalt slab
  const botFade = mCtx.createLinearGradient(0, outH * 0.88, 0, outH);
  botFade.addColorStop(0, 'rgba(0,0,0,1)');
  botFade.addColorStop(1, 'rgba(0,0,0,0)');
  mCtx.fillStyle = botFade;
  mCtx.fillRect(0, outH * 0.88, outW, outH * 0.12);

  bCtx.drawImage(maskC, 0, 0);
  bCtx.globalCompositeOperation = 'source-over';

  // --- LAYER 2: Front Concrete Doorframe Pillar & Rolled Shutter Hood (IN FRONT OF emerging Honda) ---
  const { canvas: frontCanvas, ctx: fCtx } = createOffscreen(outW, outH);
  fCtx.drawImage(imgD, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

  // Keep ONLY the concrete front facade frame (left wall, upper concrete header + shutter roll, and right doorframe pillar)
  // Punch out the interior doorway & all background beyond the right wall pillar so the bike drives cleanly out!
  fCtx.globalCompositeOperation = 'destination-out';
  // 1. Everything right of the concrete right pillar edge (x ≈ 0.270 of full Image D -> 0.600 of 0.45 crop)
  fCtx.fillStyle = '#000000';
  fCtx.fillRect(outW * 0.592, 0, outW * 0.41, outH);

  // 2. Interior doorway cavity (u ∈ [0.052, 0.228] -> crop X ∈ [0.115, 0.506], v ∈ [0.23, 0.89] -> crop Y ∈ [0.26, 1.0])
  // Sloped top matching the shutter hood bottom angle!
  fCtx.beginPath();
  fCtx.moveTo(outW * 0.116, outH * 0.225);
  fCtx.lineTo(outW * 0.506, outH * 0.345);
  fCtx.lineTo(outW * 0.506, outH);
  fCtx.lineTo(outW * 0.116, outH);
  fCtx.closePath();
  fCtx.fill();

  // 3. Lower concrete apron below the bottom of the right concrete doorframe pillar (crop Y > 0.77)
  fCtx.fillRect(0, outH * 0.77, outW, outH * 0.24);
  fCtx.globalCompositeOperation = 'source-over';

  // Calibration: Image D concrete exit ramp joins the asphalt at u ≈ 0.365 of full Image D -> 0.811 of 0.45 crop
  // and vertical asphalt center sits at v ≈ 0.815 of full Image D -> 0.916 of 0.89 crop.
  // Scaling widthMeters = 10.8m puts doorway inside at x ≈ START_X - 4.8m .. START_X - 1.2m and concrete ramp ending right at START_X!
  const widthMeters = 10.8;
  const heightMeters = widthMeters * (cropH / cropW);

  return {
    backTexture: canvasToTex(backCanvas),
    frontTexture: canvasToTex(frontCanvas),
    widthMeters,
    heightMeters,
    anchorX: 0.785,
    anchorY: 0.905,
  };
}
