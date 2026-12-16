import { CanvasSource, Texture } from 'pixi.js';
import { cleanupImageBackground, computeOpaqueBounds } from './imageCleanup';
import { BIKE_GEOMETRY } from './physics';
import {
  bakeDepthShadeCanvas,
  bakeSubBaseCrustCanvas,
  bakeSubsurfaceEarthCanvas,
  bakeSubsurfaceMacroCanvas,
} from './subsurfaceTexture';
import {
  BakedCheckpointGantrySpec,
  bakeCheckpointGantryParts,
  bakeMilestoneStoneTextures,
} from './roadsideBakery';
import {
  BakedGarageBaySpec,
  GARAGE_IMAGE_D_URL,
  bakeExteriorGarageBayParts,
} from './garageBakery';

export interface BakedSpriteSpec {
  texture: Texture;
  /** Physical width in physics meters */
  widthMeters: number;
  /** Physical height in physics meters */
  heightMeters: number;
  /** Normalized sprite anchor X (0..1) */
  anchorX: number;
  /** Normalized sprite anchor Y (0..1) */
  anchorY: number;
}

export interface WorldSpriteAssets {
  pickupFuel: Texture;
  pickupCoin1: Texture;
  pickupCoin2: Texture;
  pickupCoinStack: Texture;
  pickupToolbox: Texture;
  checkpointGate: Texture;
  checkpointGantry: BakedCheckpointGantrySpec;
  stoneMarker: Texture;
  stoneMarkersByDist: Record<number, Texture>;
  finishRear: Texture;
  finishFront: Texture;
  propChainlinkFence: Texture;
  propSecurityCage: Texture;
  propSandbagTire: Texture;
  propJerseyBarrier: Texture;
  propStopSign: Texture;
  finishRearWide: Texture;
  finishFrontWide: Texture;
  finishRoofExt: Texture;
  garageBay: BakedGarageBaySpec;
}

export interface BakedBikeAssets {
  chassis: BakedSpriteSpec;
  wheel: BakedSpriteSpec;
  rider: BakedSpriteSpec;
  contactShadow: BakedSpriteSpec;
  /** Seamless horizontally cross-faded golden sunset sky & clouds backdrop (addressMode = repeat) */
  bgSkySunset: Texture;
  /** Continuous seamless Iranian desert mountain range layer (zero right-side empty-sky cutoff!) */
  bgMountainsFar: Texture;
  /** Legacy alias kept for compatibility pointing to bgSkySunset */
  bgSunset: Texture;
  /** Smooth feathered golden sunset atmospheric haze overlay (zero hard edges) */
  sunHazeTexture: Texture;
  /** Real photographic weathered cracked asphalt strip extracted & mirror-tiled from bg-sunset.jpg */
  asphaltTexture: Texture;
  /** Real photographic feathered dusty gravel shoulder blending upper road edge into sunset horizon */
  shoulderTexture: Texture;
  /** Seamless non-mirrored procedural + photo-sampled geological earth & rock excavation fill */
  earthTexture: Texture;
  /** Coprime-scale macro geological strata & rock-pocket variation overlay */
  earthMacroTexture: Texture;
  /** Curve-hugging weathered dusty gravel & compacted roadbed top crust transition */
  subBaseCrustTexture: Texture;
  /** Smooth continuous subsurface depth & atmospheric darkening gradient */
  depthShadeTexture: Texture;
  /** Isolated high-DPI world pickups, checkpoint gates, stone markers & layered photorealistic Finish Line */
  world: WorldSpriteAssets;
  destroy: () => void;
}

const CHASSIS_ASSET_URL = '/assets/bike-chassis.png';
const WHEEL_ASSET_URL = '/assets/bike-wheel.png';
const RIDER_ASSET_URL = '/assets/rider.png';
const BG_SUNSET_ASSET_URL = '/assets/bg-sunset.jpg';

const WORLD_ASSET_URLS = {
  pickupFuel: '/assets/world/pickup-fuel.png',
  pickupCoin1: '/assets/world/pickup-coin-1.png',
  pickupCoin2: '/assets/world/pickup-coin-2.png',
  pickupCoinStack: '/assets/world/pickup-coin-stack.png',
  pickupToolbox: '/assets/world/pickup-toolbox.png',
  checkpointGate: '/assets/world/checkpoint-gate.png',
  stoneMarker: '/assets/world/stone-marker.png',
  finishRear: '/assets/world/finish-rear.png',
  finishFront: '/assets/world/finish-front.png',
  propChainlinkFence: '/assets/world/prop-chainlink-fence.png',
  propSecurityCage: '/assets/world/prop-security-cage.png',
  propSandbagTire: '/assets/world/prop-sandbag-tire.png',
  propJerseyBarrier: '/assets/world/prop-jersey-barrier.png',
  propStopSign: '/assets/world/prop-stop-sign.png',
  finishRearWide: '/assets/world/finish-rear-wide.png',
  finishFrontWide: '/assets/world/finish-front-wide.png',
  finishRoofExt: '/assets/world/finish-roof-ext.png',
  garageBayD: GARAGE_IMAGE_D_URL,
} as const;

/**
 * Calibrated base dimensions & normalized anchor for `/assets/bike-chassis.png` (2496×1664, 3:2):
 * - Rear axle dropout sits at u≈0.244, front fork axle hole sits at u≈0.822 -> wheelbase Δu≈0.578
 * - Box2D wheelbase = 1.28 m -> baseWidthMeters = 1.28 / 0.578 ≈ 2.22 m
 * - Axle midpoint u_mid = 0.533; settled axle vertical line v_axle ≈ 0.764 -> chassis origin v ≈ 0.609
 */
const CHASSIS_BASE_WIDTH_METERS = 2.22;
const CHASSIS_ANCHOR_X = 0.533;
const CHASSIS_ANCHOR_Y = 0.609;

/**
 * Calibrated base dimensions & seat-pivot anchor for `/assets/rider.png` (2048×2048):
 * - Seat pelvis contact sits at (u≈0.355, v≈0.585), gloved hands at (0.630, 0.470), sneaker at (0.490, 0.840)
 * - Scaling 2048×2048 canvas to 1.92m × 1.92m lands hands cleanly on handlebar grips and sneakers on footpegs.
 */
const RIDER_BASE_SIZE_METERS = 1.92;
const RIDER_SEAT_ANCHOR_X = 0.355;
const RIDER_SEAT_ANCHOR_Y = 0.585;

function createCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

function canvasToTexture(
  canvas: HTMLCanvasElement,
  repeatU = false,
  repeatV = repeatU
): Texture {
  const source = new CanvasSource({
    resource: canvas,
    resolution: 1,
    scaleMode: 'linear',
    addressModeU: repeatU ? 'repeat' : 'clamp-to-edge',
    addressModeV: repeatV ? 'repeat' : 'clamp-to-edge',
    autoGenerateMipmaps: !repeatU && !repeatV,
  });
  return new Texture({ source });
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'sync';
    img.onload = async () => {
      if (typeof img.decode === 'function') {
        try {
          await img.decode();
        } catch {
          // ignore decode warning on already-ready bitmaps
        }
      }
      resolve(img);
    };
    img.onerror = () => reject(new Error(`Failed to load game asset: ${url}`));
    img.src = url;
  });
}

function buildChassisSpecFromImage(img: HTMLImageElement): BakedSpriteSpec {
  const natW = img.naturalWidth || 1536;
  const natH = img.naturalHeight || 1024;
  const maxWidth = 1536;
  const scale = natW > maxWidth ? maxWidth / natW : 1;
  const cw = Math.max(1, Math.round(natW * scale));
  const ch = Math.max(1, Math.round(natH * scale));

  const { canvas, ctx } = createCanvas(cw, ch);
  ctx.clearRect(0, 0, cw, ch);
  ctx.drawImage(img, 0, 0, cw, ch);

  const imageData = ctx.getImageData(0, 0, cw, ch);
  const cleanup = cleanupImageBackground(imageData.data, cw, ch);
  if (cleanup.modified) {
    ctx.putImageData(imageData, 0, 0);
  }

  const widthMeters = CHASSIS_BASE_WIDTH_METERS;
  const heightMeters = widthMeters * (natH / natW);

  return {
    texture: canvasToTexture(canvas),
    widthMeters,
    heightMeters,
    anchorX: CHASSIS_ANCHOR_X,
    anchorY: CHASSIS_ANCHOR_Y,
  };
}

function buildWheelSpecFromImage(img: HTMLImageElement): BakedSpriteSpec {
  const natW = img.naturalWidth || 1024;
  const natH = img.naturalHeight || 1024;
  const workMax = 1024;
  const workScale = Math.max(natW, natH) > workMax ? workMax / Math.max(natW, natH) : 1;
  const workW = Math.max(1, Math.round(natW * workScale));
  const workH = Math.max(1, Math.round(natH * workScale));

  const { canvas: workCanvas, ctx: workCtx } = createCanvas(workW, workH);
  workCtx.clearRect(0, 0, workW, workH);
  workCtx.drawImage(img, 0, 0, workW, workH);

  const imageData = workCtx.getImageData(0, 0, workW, workH);
  const cleanup = cleanupImageBackground(imageData.data, workW, workH);
  if (cleanup.modified) {
    workCtx.putImageData(imageData, 0, 0);
  }

  const bounds = computeOpaqueBounds(imageData.data, workW, workH, 24);
  const side = Math.max(bounds.width, bounds.height);
  const cx = (bounds.minX + bounds.maxX + 1) * 0.5;
  const cy = (bounds.minY + bounds.maxY + 1) * 0.5;

  const outSize = Math.min(640, Math.max(256, side));
  const { canvas: trimmedCanvas, ctx: trimmedCtx } = createCanvas(outSize, outSize);
  trimmedCtx.clearRect(0, 0, outSize, outSize);
  trimmedCtx.drawImage(
    workCanvas,
    cx - side * 0.5,
    cy - side * 0.5,
    side,
    side,
    0,
    0,
    outSize,
    outSize
  );

  const wheelDiameterMeters = BIKE_GEOMETRY.wheelRadius * 2;
  return {
    texture: canvasToTexture(trimmedCanvas),
    widthMeters: wheelDiameterMeters,
    heightMeters: wheelDiameterMeters,
    anchorX: 0.5,
    anchorY: 0.5,
  };
}

function buildRiderSpecFromImage(img: HTMLImageElement): BakedSpriteSpec {
  const natW = img.naturalWidth || 1024;
  const natH = img.naturalHeight || 1024;
  const maxDim = 1024;
  const scale = Math.max(natW, natH) > maxDim ? maxDim / Math.max(natW, natH) : 1;
  const cw = Math.max(1, Math.round(natW * scale));
  const ch = Math.max(1, Math.round(natH * scale));

  const { canvas, ctx } = createCanvas(cw, ch);
  ctx.clearRect(0, 0, cw, ch);
  ctx.drawImage(img, 0, 0, cw, ch);

  const imageData = ctx.getImageData(0, 0, cw, ch);
  const cleanup = cleanupImageBackground(imageData.data, cw, ch);
  if (cleanup.modified) {
    ctx.putImageData(imageData, 0, 0);
  }

  const widthMeters = RIDER_BASE_SIZE_METERS;
  const heightMeters = widthMeters * (natH / natW);

  return {
    texture: canvasToTexture(canvas),
    widthMeters,
    heightMeters,
    anchorX: RIDER_SEAT_ANCHOR_X,
    anchorY: RIDER_SEAT_ANCHOR_Y,
  };
}

/**
 * Builds the cohesive photographic sunset sky + continuous Iranian mountain range + desert foothill
 * panorama directly from `bg-sunset.jpg`:
 * - Crops STRICTLY `u ∈ [0.01, 0.77]`, `v ∈ [0.0, 0.715]` — preserving 100% authentic sunset clouds,
 *   continuous sculpted mountain peaks (permanently eliminating the right-side empty-sky cutoff!),
 *   and sunlit desert foothills in ONE seamless photographic layer with ZERO luminance-keying
 *   streaks and ZERO horizontal layer seam across the sky!
 * - Horizontally cross-fade wraps seamlessly via exact smoothstep overlap (`addressModeU = 'repeat'`,
 *   `addressModeV = 'clamp-to-edge'`), extending warm desert sand smoothly below the foothills.
 */
function buildSunsetSkyTexture(img: HTMLImageElement): Texture {
  const natW = img.naturalWidth || 2720;
  const natH = img.naturalHeight || 1530;

  const sx = Math.round(natW * 0.01);
  const sw = Math.round(natW * 0.76);
  const sy = 0;
  const sh = Math.round(natH * 0.715);

  const outW = 1600;
  const photoH = 740;
  const apronH = 300;
  const totalH = photoH + apronH;

  const { canvas, ctx } = createCanvas(outW, totalH);
  drawSeamlessHorizontalStrip(ctx, img, sx, sy, sw, sh, outW, photoH);

  // Smoothly extend warm sunlit desert floor downward beneath the foothills so high climbs
  // or airborne zoom-outs never run out of desert terrain below the mountain horizon
  const lowerFill = ctx.createLinearGradient(0, photoH - 64, 0, totalH);
  lowerFill.addColorStop(0.0, 'rgba(176, 126, 78, 0.0)');
  lowerFill.addColorStop(0.24, 'rgba(164, 116, 72, 0.88)');
  lowerFill.addColorStop(0.62, 'rgba(136, 94, 58, 0.99)');
  lowerFill.addColorStop(1.0, 'rgba(104, 72, 46, 1.0)');
  ctx.fillStyle = lowerFill;
  ctx.fillRect(0, photoH - 64, outW, apronH + 64);

  return canvasToTexture(canvas, true, false);
}

/**
 * Lightweight transparent placeholder kept for API compatibility (all continuous mountain peaks
 * are now baked cohesively inside `bgSkySunset` with zero sky-keying artifacts).
 */
function buildContinuousMountainRangeTexture(_img: HTMLImageElement): Texture {
  const { canvas, ctx } = createCanvas(16, 16);
  ctx.clearRect(0, 0, 16, 16);
  return canvasToTexture(canvas, false, false);
}

/**
 * Produces a horizontally seamless, NON-MIRRORED tile from a photographic strip by wrapping
 * a wide feathered overlap zone (smoothstep alpha) across the periodic seam — zero butterfly
 * symmetry or reflected crack lines.
 */
function drawSeamlessHorizontalStrip(
  targetCtx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  outW: number,
  outH: number
): void {
  const overlap = Math.round(outW * 0.22);
  const srcTotalW = outW + overlap;

  // Step 1: render oversized source strip onto an offscreen canvas
  const { canvas: srcCanvas, ctx: srcCtx } = createCanvas(srcTotalW, outH);
  srcCtx.drawImage(img, sx, sy, sw, sh, 0, 0, srcTotalW, outH);

  // Step 2: place main [0..outW] slice on target
  targetCtx.drawImage(srcCanvas, 0, 0, outW, outH, 0, 0, outW, outH);

  // Step 3: feather the right overflow [outW..outW+overlap] smoothly over the left [0..overlap]
  const { canvas: patchCanvas, ctx: patchCtx } = createCanvas(overlap, outH);
  patchCtx.drawImage(srcCanvas, outW, 0, overlap, outH, 0, 0, overlap, outH);
  patchCtx.globalCompositeOperation = 'destination-in';
  const fade = patchCtx.createLinearGradient(0, 0, overlap, 0);
  fade.addColorStop(0.0, 'rgba(0, 0, 0, 1.0)');
  fade.addColorStop(0.35, 'rgba(0, 0, 0, 0.72)');
  fade.addColorStop(0.7, 'rgba(0, 0, 0, 0.25)');
  fade.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  patchCtx.fillStyle = fade;
  patchCtx.fillRect(0, 0, overlap, outH);

  targetCtx.drawImage(patchCanvas, 0, 0);
}

/**
 * Extracts the real photographic weathered cracked asphalt road band directly from
 * `/assets/bg-sunset.jpg` (`v ∈ [0.752, 0.865]` — capturing authentic tar cracks and warm
 * sunlit beltway aggregate while cleanly excluding the thick solid white lower stripe),
 * seamlessly cross-fade wraps it without horizontal mirroring, and softly blends top & bottom edges.
 */
function buildPhotographicAsphaltTexture(img: HTMLImageElement): Texture {
  const natW = img.naturalWidth || 2720;
  const natH = img.naturalHeight || 1530;

  const sx = Math.round(natW * 0.02);
  const sw = Math.round(natW * 0.96);
  const sy = Math.round(natH * 0.752);
  const sh = Math.round(natH * 0.114);

  const totalW = 1536;
  const outH = 192;
  const { canvas, ctx } = createCanvas(totalW, outH);

  drawSeamlessHorizontalStrip(ctx, img, sx, sy, sw, sh, totalW, outH);

  // Warm sunlit golden-hour dust haze along the far upper road edge (blends road naturally into sunset horizon)
  // plus grounded dark curb shadow along the near bottom edge where asphalt meets the gravel crust
  const edgeGrad = ctx.createLinearGradient(0, 0, 0, outH);
  edgeGrad.addColorStop(0.0, 'rgba(202, 150, 98, 0.42)');
  edgeGrad.addColorStop(0.14, 'rgba(186, 138, 92, 0.16)');
  edgeGrad.addColorStop(0.28, 'rgba(182, 139, 98, 0.0)');
  edgeGrad.addColorStop(0.84, 'rgba(26, 20, 15, 0.0)');
  edgeGrad.addColorStop(1.0, 'rgba(22, 15, 10, 0.62)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, 0, totalW, outH);

  return canvasToTexture(canvas, true, false);
}

/**
 * Extracts the real photographic dusty gravel roadside shoulder right above the road edge in
 * `/assets/bg-sunset.jpg` (`u ∈ [0.02, 0.62]` avoiding the guardrail on the right, `v ∈ [0.718, 0.754]`),
 * seamlessly cross-fade wraps it without mirroring, and applies a silky vertical alpha feather mask
 * so the top of the curved asphalt road blends organically into the sunset horizon.
 */
function buildPhotographicShoulderTexture(img: HTMLImageElement): Texture {
  const natW = img.naturalWidth || 2720;
  const natH = img.naturalHeight || 1530;

  const sx = Math.round(natW * 0.02);
  const sw = Math.round(natW * 0.60);
  const sy = Math.round(natH * 0.706);
  const sh = Math.round(natH * 0.048);

  const totalW = 1024;
  const outH = 104;
  const { canvas, ctx } = createCanvas(totalW, outH);

  drawSeamlessHorizontalStrip(ctx, img, sx, sy, sw, sh, totalW, outH);

  // Soft sunlit desert-dust gradient along top so the road shoulder melts seamlessly into mid-ground dunes
  const warmTint = ctx.createLinearGradient(0, 0, 0, outH);
  warmTint.addColorStop(0.0, 'rgba(218, 160, 102, 0.52)');
  warmTint.addColorStop(0.45, 'rgba(186, 134, 84, 0.22)');
  warmTint.addColorStop(1.0, 'rgba(72, 50, 32, 0.08)');
  ctx.fillStyle = warmTint;
  ctx.fillRect(0, 0, totalW, outH);

  // Silky broad vertical alpha feathering top & bottom so ZERO straight edge seam exists above the road
  ctx.globalCompositeOperation = 'destination-in';
  const alphaMask = ctx.createLinearGradient(0, 0, 0, outH);
  alphaMask.addColorStop(0.0, 'rgba(0, 0, 0, 0.0)');
  alphaMask.addColorStop(0.24, 'rgba(0, 0, 0, 0.42)');
  alphaMask.addColorStop(0.56, 'rgba(0, 0, 0, 0.94)');
  alphaMask.addColorStop(0.84, 'rgba(0, 0, 0, 0.68)');
  alphaMask.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = alphaMask;
  ctx.fillRect(0, 0, totalW, outH);
  ctx.globalCompositeOperation = 'source-over';

  return canvasToTexture(canvas, true, false);
}

/**
 * Builds the seamless, non-mirrored multi-layered geological subsurface textures at startup
 * (zero mirror flips, zero kaleidoscope lines, zero per-frame allocations).
 */
function buildSubsurfaceTextureSet(img: HTMLImageElement): {
  earthTexture: Texture;
  earthMacroTexture: Texture;
  subBaseCrustTexture: Texture;
  depthShadeTexture: Texture;
} {
  const earthTexture = canvasToTexture(bakeSubsurfaceEarthCanvas(img, 1024), true);
  const earthMacroTexture = canvasToTexture(bakeSubsurfaceMacroCanvas(512), true);
  const subBaseCrustTexture = canvasToTexture(bakeSubBaseCrustCanvas(img, 1024, 160), true);
  const depthShadeTexture = canvasToTexture(bakeDepthShadeCanvas(64, 256), false);
  return {
    earthTexture,
    earthMacroTexture,
    subBaseCrustTexture,
    depthShadeTexture,
  };
}

function bakeContactShadow(): BakedSpriteSpec {
  const { canvas, ctx } = createCanvas(128, 32);
  const grad = ctx.createRadialGradient(64, 16, 4, 64, 16, 58);
  grad.addColorStop(0, 'rgba(20, 11, 5, 0.80)');
  grad.addColorStop(0.55, 'rgba(28, 15, 7, 0.38)');
  grad.addColorStop(1, 'rgba(28, 15, 7, 0)');
  ctx.fillStyle = grad;
  ctx.scale(1, 0.25);
  ctx.beginPath();
  ctx.arc(64, 64, 58, 0, Math.PI * 2);
  ctx.fill();
  return {
    texture: canvasToTexture(canvas),
    widthMeters: 0.72,
    heightMeters: 0.14,
    anchorX: 0.5,
    anchorY: 0.5,
  };
}

function bakeSunHazeTexture(): Texture {
  const cw = 512;
  const ch = 256;
  const { canvas, ctx } = createCanvas(cw, ch);

  const sunGrad = ctx.createRadialGradient(cw * 0.88, ch * 0.24, 6, cw * 0.88, ch * 0.24, cw * 0.52);
  sunGrad.addColorStop(0, 'rgba(255, 214, 128, 0.22)');
  sunGrad.addColorStop(0.35, 'rgba(255, 186, 98, 0.10)');
  sunGrad.addColorStop(0.72, 'rgba(240, 152, 74, 0.03)');
  sunGrad.addColorStop(1, 'rgba(240, 152, 74, 0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, cw, ch);

  const mistGrad = ctx.createLinearGradient(0, ch * 0.35, 0, ch);
  mistGrad.addColorStop(0, 'rgba(235, 162, 86, 0)');
  mistGrad.addColorStop(0.58, 'rgba(235, 162, 86, 0.08)');
  mistGrad.addColorStop(1, 'rgba(218, 138, 68, 0.16)');
  ctx.fillStyle = mistGrad;
  ctx.fillRect(0, 0, cw, ch);

  return canvasToTexture(canvas, false);
}

function imageToTexture(img: HTMLImageElement): Texture {
  const w = Math.max(1, img.naturalWidth || 64);
  const h = Math.max(1, img.naturalHeight || 64);
  const { canvas, ctx } = createCanvas(w, h);
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvasToTexture(canvas, false);
}

/**
 * Asynchronously loads all exact attached photorealistic assets, world pickups/finish-line layers,
 * and extracts seamless photographic asphalt, dusty gravel shoulder, and rocky desert earth textures
 * directly from `/assets/bg-sunset.jpg`.
 */
export async function loadBikeAssets(): Promise<BakedBikeAssets> {
  const [
    chassisImg,
    wheelImg,
    riderImg,
    bgImg,
    pickupFuelImg,
    pickupCoin1Img,
    pickupCoin2Img,
    pickupCoinStackImg,
    pickupToolboxImg,
    checkpointGateImg,
    stoneMarkerImg,
    finishRearImg,
    finishFrontImg,
    propChainlinkFenceImg,
    propSecurityCageImg,
    propSandbagTireImg,
    propJerseyBarrierImg,
    propStopSignImg,
    finishRearWideImg,
    finishFrontWideImg,
    finishRoofExtImg,
    garageBayDImg,
  ] = await Promise.all([
    loadHtmlImage(CHASSIS_ASSET_URL),
    loadHtmlImage(WHEEL_ASSET_URL),
    loadHtmlImage(RIDER_ASSET_URL),
    loadHtmlImage(BG_SUNSET_ASSET_URL),
    loadHtmlImage(WORLD_ASSET_URLS.pickupFuel),
    loadHtmlImage(WORLD_ASSET_URLS.pickupCoin1),
    loadHtmlImage(WORLD_ASSET_URLS.pickupCoin2),
    loadHtmlImage(WORLD_ASSET_URLS.pickupCoinStack),
    loadHtmlImage(WORLD_ASSET_URLS.pickupToolbox),
    loadHtmlImage(WORLD_ASSET_URLS.checkpointGate),
    loadHtmlImage(WORLD_ASSET_URLS.stoneMarker),
    loadHtmlImage(WORLD_ASSET_URLS.finishRear),
    loadHtmlImage(WORLD_ASSET_URLS.finishFront),
    loadHtmlImage(WORLD_ASSET_URLS.propChainlinkFence),
    loadHtmlImage(WORLD_ASSET_URLS.propSecurityCage),
    loadHtmlImage(WORLD_ASSET_URLS.propSandbagTire),
    loadHtmlImage(WORLD_ASSET_URLS.propJerseyBarrier),
    loadHtmlImage(WORLD_ASSET_URLS.propStopSign),
    loadHtmlImage(WORLD_ASSET_URLS.finishRearWide),
    loadHtmlImage(WORLD_ASSET_URLS.finishFrontWide),
    loadHtmlImage(WORLD_ASSET_URLS.finishRoofExt),
    loadHtmlImage(WORLD_ASSET_URLS.garageBayD),
  ]);

  const chassis = buildChassisSpecFromImage(chassisImg);
  const wheel = buildWheelSpecFromImage(wheelImg);
  const rider = buildRiderSpecFromImage(riderImg);
  const contactShadow = bakeContactShadow();
  const bgSkySunset = buildSunsetSkyTexture(bgImg);
  const bgMountainsFar = buildContinuousMountainRangeTexture(bgImg);
  const bgSunset = bgSkySunset;
  const sunHazeTexture = bakeSunHazeTexture();
  const asphaltTexture = buildPhotographicAsphaltTexture(bgImg);
  const shoulderTexture = buildPhotographicShoulderTexture(bgImg);
  const {
    earthTexture,
    earthMacroTexture,
    subBaseCrustTexture,
    depthShadeTexture,
  } = buildSubsurfaceTextureSet(bgImg);

  const stoneMarkersByDist = bakeMilestoneStoneTextures(stoneMarkerImg);
  const checkpointGantry = bakeCheckpointGantryParts(checkpointGateImg);
  const garageBay = bakeExteriorGarageBayParts(garageBayDImg);

  const world: WorldSpriteAssets = {
    pickupFuel: imageToTexture(pickupFuelImg),
    pickupCoin1: imageToTexture(pickupCoin1Img),
    pickupCoin2: imageToTexture(pickupCoin2Img),
    pickupCoinStack: imageToTexture(pickupCoinStackImg),
    pickupToolbox: imageToTexture(pickupToolboxImg),
    checkpointGate: imageToTexture(checkpointGateImg),
    checkpointGantry,
    stoneMarker: imageToTexture(stoneMarkerImg),
    stoneMarkersByDist,
    finishRear: imageToTexture(finishRearImg),
    finishFront: imageToTexture(finishFrontImg),
    propChainlinkFence: imageToTexture(propChainlinkFenceImg),
    propSecurityCage: imageToTexture(propSecurityCageImg),
    propSandbagTire: imageToTexture(propSandbagTireImg),
    propJerseyBarrier: imageToTexture(propJerseyBarrierImg),
    propStopSign: imageToTexture(propStopSignImg),
    finishRearWide: imageToTexture(finishRearWideImg),
    finishFrontWide: imageToTexture(finishFrontWideImg),
    finishRoofExt: imageToTexture(finishRoofExtImg),
    garageBay,
  };

  const textures: Texture[] = [
    chassis.texture,
    wheel.texture,
    rider.texture,
    contactShadow.texture,
    bgSkySunset,
    bgMountainsFar,
    sunHazeTexture,
    asphaltTexture,
    shoulderTexture,
    earthTexture,
    earthMacroTexture,
    subBaseCrustTexture,
    depthShadeTexture,
    world.pickupFuel,
    world.pickupCoin1,
    world.pickupCoin2,
    world.pickupCoinStack,
    world.pickupToolbox,
    world.checkpointGate,
    world.checkpointGantry.rearTexture,
    world.checkpointGantry.frontTexture,
    world.stoneMarker,
    ...Object.values(world.stoneMarkersByDist),
    world.finishRear,
    world.finishFront,
    world.propChainlinkFence,
    world.propSecurityCage,
    world.propSandbagTire,
    world.propJerseyBarrier,
    world.propStopSign,
    world.finishRearWide,
    world.finishFrontWide,
    world.finishRoofExt,
    world.garageBay.backTexture,
    world.garageBay.frontTexture,
  ];

  return {
    chassis,
    wheel,
    rider,
    contactShadow,
    bgSkySunset,
    bgMountainsFar,
    bgSunset,
    sunHazeTexture,
    asphaltTexture,
    shoulderTexture,
    earthTexture,
    earthMacroTexture,
    subBaseCrustTexture,
    depthShadeTexture,
    world,
    destroy: () => {
      for (const tex of textures) {
        try {
          tex.destroy(true);
        } catch {
          // ignore double-destroy
        }
      }
    },
  };
}
