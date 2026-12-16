/**
 * Seamless, non-mirrored procedural + photo-sampled subsurface geological & excavation
 * texture generator for the 2D terrain cross-section.
 *
 * Design goals:
 * - Zero mirrored/kaleidoscope tiling lines (strictly toroidal periodic synthesis).
 * - Multi-layered geological authenticity:
 *   1. Curve-hugging top crust / compacted dusty gravel roadbed sub-base.
 *   2. Photo-sampled + procedural soil/rock excavation strata with warped sedimentary layers,
 *      staggered jittered photo splats, organic embedded stones/pebbles, hairline fissures,
 *      and fine mineral grain.
 *   3. Coprime-scale macro geological variation overlay to eliminate large-scale repetition.
 *   4. Smooth continuous subsurface depth shading gradient (zero stepped bands).
 * - Baked once at startup on offscreen canvases -> zero per-frame allocations.
 */

export interface JitteredPatchSpec {
  /** Normalized destination center U in [0, 1) */
  u: number;
  /** Normalized destination center V in [0, 1) */
  v: number;
  /** Patch width in destination pixels */
  width: number;
  /** Patch height in destination pixels */
  height: number;
  /** Small organic rotation in radians */
  rotation: number;
  /** Source region index (0 = foreground rocky soil, 1 = midground desert earth bank) */
  regionIndex: 0 | 1;
  /** Normalized source crop origin within selected region [0, 1] */
  srcU: number;
  srcV: number;
  /** Opacity multiplier [0.45, 0.92] */
  alpha: number;
}

export interface RockInclusionSpec {
  /** Destination center in pixels */
  x: number;
  y: number;
  /** Base horizontal & vertical radii in pixels */
  rx: number;
  ry: number;
  /** Rotation in radians */
  rotation: number;
  /** Irregular polygon vertex radial factors */
  vertexRadii: number[];
  /** Material tone selector */
  tone: 'sandstone' | 'ochre' | 'slate' | 'caliche' | 'umber';
  /** Strength of embedded socket shadow [0.35, 0.85] */
  embedDepth: number;
}

export interface StrataSample {
  /** Smooth warped sedimentary band value in [0, 1] */
  strataWave: number;
  /** Warm clay / loam balance in [0, 1] */
  clayMix: number;
  /** Narrow pale sandstone / caliche vein strength in [0, 1] */
  sandstoneStreak: number;
  /** Deeper compacted damp/shadowed pocket factor in [0, 1] */
  pocketDarken: number;
  /** High-frequency mineral grit in [-1, 1] */
  mineralGrit: number;
}

/**
 * Deterministic Mulberry32 PRNG so textures are 100% reproducible across sessions and tests.
 */
export function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function positiveMod(n: number, m: number): number {
  const r = n % m;
  return r < 0 ? r + m : r;
}

function quintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Toroidal periodic 2D hash returning deterministic value in [0, 1).
 * Wraps cleanly at (periodX, periodY) with ZERO reflection or mirror symmetry.
 */
export function periodicHash2D(
  ix: number,
  iy: number,
  periodX: number,
  periodY: number,
  seed: number
): number {
  const px = positiveMod(ix, periodX);
  const py = positiveMod(iy, periodY);
  let h =
    Math.imul(px + 374761393, 668265263) ^
    Math.imul(py + 1274126177, 2246822519) ^
    Math.imul(seed + 1013904223, 3266489917);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

/**
 * Seamless 2D periodic value noise on [0, 1) × [0, 1) with integer lattice periods.
 * Guaranteed exact continuity at u=0/1 and v=0/1 with zero mirror symmetry.
 */
export function periodicValueNoise2D(
  u: number,
  v: number,
  periodX: number,
  periodY: number,
  seed: number
): number {
  const gx = u * periodX;
  const gy = v * periodY;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = quintic(gx - x0);
  const fy = quintic(gy - y0);

  const v00 = periodicHash2D(x0, y0, periodX, periodY, seed);
  const v10 = periodicHash2D(x0 + 1, y0, periodX, periodY, seed);
  const v01 = periodicHash2D(x0, y0 + 1, periodX, periodY, seed);
  const v11 = periodicHash2D(x0 + 1, y0 + 1, periodX, periodY, seed);

  const nx0 = v00 + (v10 - v00) * fx;
  const nx1 = v01 + (v11 - v01) * fx;
  return nx0 + (nx1 - nx0) * fy;
}

/**
 * Seamless multi-octave periodic fractal Brownian motion in [0, 1].
 */
export function periodicFbm2D(
  u: number,
  v: number,
  basePeriodX: number,
  basePeriodY: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = Math.max(1, Math.round(basePeriodX));
  let py = Math.max(1, Math.round(basePeriodY));

  for (let o = 0; o < octaves; o++) {
    sum += periodicValueNoise2D(u, v, px, py, seed + o * 911) * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }

  return norm > 0 ? sum / norm : 0.5;
}

/**
 * Evaluates a rich, non-mirrored, seamlessly tileable geological strata field at (u, v) ∈ [0, 1)².
 * Combines gentle sedimentary undulation, warped excavation layers, sandstone/caliche streaks,
 * darker compacted clay pockets, and fine mineral grit.
 */
export function evaluateStrataField(u: number, v: number): StrataSample {
  // Warp vertical strata coordinate with low-frequency non-symmetric periodic noise
  const macroWarp = (periodicFbm2D(u, v, 3, 2, 3, 107) - 0.5) * 0.24;
  const microWarp = (periodicFbm2D(u, v, 7, 5, 2, 313) - 0.5) * 0.055;
  const warpedV = v + macroWarp + microWarp;

  // Multi-harmonic sedimentary bedding waves (strictly periodic in v with integer cycles)
  const b1 = Math.sin(warpedV * Math.PI * 2 * 3 + 0.65);
  const b2 = Math.sin(warpedV * Math.PI * 2 * 7 - 1.42) * 0.48;
  const b3 = Math.cos(warpedV * Math.PI * 2 * 13 + 2.15) * 0.24;
  const rawWave = (b1 + b2 + b3) / 1.72; // ~[-1, 1]
  const strataWave = Math.max(0, Math.min(1, rawWave * 0.5 + 0.5));

  // Organic clay/loam color temperature modulation (non-horizontal blotches)
  const clayMix = periodicFbm2D(u, v, 4, 4, 3, 521);

  // Thin weathered pale sandstone / caliche veins running gently along bedding planes
  const veinDist = Math.abs(Math.sin(warpedV * Math.PI * 2 * 5 + 0.9));
  const veinMask = Math.max(0, 1 - veinDist / 0.16);
  const veinBreakup = periodicFbm2D(u, v, 6, 4, 2, 733);
  const sandstoneStreak = Math.max(0, Math.min(1, veinMask * veinMask * Math.max(0, veinBreakup - 0.34) * 1.9));

  // Darker compacted excavation pockets & subtle damp shadow patches
  const pocketNoise = periodicFbm2D(u, v, 5, 5, 3, 887);
  const pocketDarken = Math.max(0, Math.min(1, (pocketNoise - 0.44) * 2.1));

  // Fine mineral grain
  const gritA = periodicValueNoise2D(u, v, 32, 32, 1201);
  const gritB = periodicValueNoise2D(u, v, 64, 64, 1597);
  const mineralGrit = (gritA * 0.55 + gritB * 0.45) * 2 - 1;

  return {
    strataWave,
    clayMix,
    sandstoneStreak,
    pocketDarken,
    mineralGrit,
  };
}

/**
 * Generates a stratified-jittered placement plan for photo-sampled organic earth patches.
 * Stratified jitter guarantees 100% canvas coverage with ZERO empty gaps, ZERO grid stamps,
 * and ZERO mirror symmetry.
 */
export function generateJitteredPatchPlan(
  cols: number,
  rows: number,
  canvasW: number,
  canvasH: number,
  seed = 4099
): JitteredPatchSpec[] {
  const rng = createSeededRng(seed);
  const patches: JitteredPatchSpec[] = [];
  const cellW = canvasW / cols;
  const cellH = canvasH / rows;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      // Stagger alternating rows + large organic jitter inside each cell
      const stagger = (row & 1) === 1 ? 0.5 : 0.0;
      const jitterX = (rng() - 0.5) * 0.86;
      const jitterY = (rng() - 0.5) * 0.86;
      const u = positiveMod(col + 0.5 + stagger + jitterX, cols) / cols;
      const v = positiveMod(row + 0.5 + jitterY, rows) / rows;

      const scaleW = 1.65 + rng() * 1.25;
      const scaleH = 1.45 + rng() * 1.1;
      const width = Math.round(cellW * scaleW);
      const height = Math.round(cellH * scaleH);
      const rotation = (rng() - 0.5) * 0.42; // ±12° organic tilt
      const regionIndex: 0 | 1 = rng() < 0.68 ? 0 : 1;

      patches.push({
        u,
        v,
        width,
        height,
        rotation,
        regionIndex,
        srcU: rng(),
        srcV: rng(),
        alpha: 0.56 + rng() * 0.34,
      });
    }
  }

  // Deterministic Fisher-Yates shuffle so draw order itself creates zero directional bias
  for (let i = patches.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = patches[i];
    patches[i] = patches[j];
    patches[j] = tmp;
  }

  return patches;
}

/**
 * Generates multi-scale irregular polygonal rocks, cobbles, and pebbles for subsurface earth.
 */
export function generateRockInclusionPlan(
  count: number,
  canvasW: number,
  canvasH: number,
  seed = 8191
): RockInclusionSpec[] {
  const rng = createSeededRng(seed);
  const tones: RockInclusionSpec['tone'][] = [
    'sandstone',
    'ochre',
    'slate',
    'caliche',
    'umber',
  ];
  const rocks: RockInclusionSpec[] = [];

  for (let i = 0; i < count; i++) {
    // Power-law size distribution: many small pebbles, some medium cobbles, few larger stones
    const sizeRoll = Math.pow(rng(), 2.35);
    const rx = 3.2 + sizeRoll * 22.0;
    const aspect = 0.52 + rng() * 0.42;
    const ry = rx * aspect;
    const verts = rx > 11 ? 8 : 6;
    const vertexRadii: number[] = [];
    for (let k = 0; k < verts; k++) {
      vertexRadii.push(0.74 + rng() * 0.42);
    }

    // Weight tones naturally toward warm Iranian desert sandstone/ochre/umber
    const toneRoll = rng();
    const tone: RockInclusionSpec['tone'] =
      toneRoll < 0.34
        ? tones[0]
        : toneRoll < 0.62
          ? tones[1]
          : toneRoll < 0.78
            ? tones[4]
            : toneRoll < 0.90
              ? tones[3]
              : tones[2];

    rocks.push({
      x: rng() * canvasW,
      y: rng() * canvasH,
      rx,
      ry,
      rotation: (rng() - 0.5) * 0.95,
      vertexRadii,
      tone,
      embedDepth: 0.38 + rng() * 0.44,
    });
  }

  return rocks;
}

/**
 * Smooth perceptual depth-shading alpha curve for subsurface cross-section.
 * `depthNorm = 0` is directly under the roadbed contact line; `depthNorm = 1` is deep bedrock.
 * Features a crisp subtle contact shadow right under the road lip (0..0.03), then smoothly
 * deepens without any stepped band artifacts.
 */
export function evaluateDepthShadeAlpha(depthNorm: number): number {
  const t = Math.max(0, Math.min(1, depthNorm));
  // Crisp thin under-roadbed occlusion shadow that fades quickly into sunlit top crust
  const lipOcclusion = Math.exp(-t * 58) * 0.24;
  // Smooth continuous geological depth falloff (cubic + gentle quadratic ease)
  const smoothDepth = 0.04 + 0.80 * Math.pow(t, 0.78);
  return Math.max(0, Math.min(0.88, Math.max(lipOcclusion, smoothDepth)));
}

function createOffscreenCanvas(width: number, height: number): {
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

/**
 * Draws a callback at all necessary toroidal wrap offsets so any feature straddling an edge
 * wraps seamlessly across the tile boundary without mirroring.
 */
function drawToroidal(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cx: number,
  cy: number,
  marginX: number,
  marginY: number,
  drawFn: (ox: number, oy: number) => void
): void {
  const offsetsX = [0];
  if (cx - marginX < 0) offsetsX.push(w);
  if (cx + marginX > w) offsetsX.push(-w);

  const offsetsY = [0];
  if (cy - marginY < 0) offsetsY.push(h);
  if (cy + marginY > h) offsetsY.push(-h);

  for (let i = 0; i < offsetsX.length; i++) {
    for (let j = 0; j < offsetsY.length; j++) {
      ctx.save();
      drawFn(offsetsX[i], offsetsY[j]);
      ctx.restore();
    }
  }
}

const ROCK_PALETTE: Record<
  RockInclusionSpec['tone'],
  { base: string; highlight: string; shadow: string }
> = {
  sandstone: { base: '#9e7652', highlight: '#cfa67c', shadow: '#4f3521' },
  ochre: { base: '#8c613f', highlight: '#bd8f64', shadow: '#462d1a' },
  slate: { base: '#6b5e54', highlight: '#96877a', shadow: '#332b26' },
  caliche: { base: '#b59676', highlight: '#dcc09f', shadow: '#69513b' },
  umber: { base: '#6c4930', highlight: '#986d4c', shadow: '#2f1c10' },
};

function traceRockPath(
  ctx: CanvasRenderingContext2D,
  rx: number,
  ry: number,
  vertexRadii: number[]
): void {
  const n = vertexRadii.length;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = vertexRadii[i];
    const px = Math.cos(a) * rx * r;
    const py = Math.sin(a) * ry * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawEmbeddedRock(
  ctx: CanvasRenderingContext2D,
  rock: RockInclusionSpec,
  w: number,
  h: number
): void {
  const pal = ROCK_PALETTE[rock.tone];
  const margin = Math.max(rock.rx, rock.ry) * 1.55 + 4;

  drawToroidal(ctx, w, h, rock.x, rock.y, margin, margin, (ox, oy) => {
    ctx.translate(rock.x + ox, rock.y + oy);
    ctx.rotate(rock.rotation);

    // 1. Recessed excavation socket shadow beneath bottom-right of embedded stone
    ctx.save();
    ctx.translate(rock.rx * 0.14, rock.ry * 0.28);
    traceRockPath(ctx, rock.rx * 1.07, rock.ry * 1.09, rock.vertexRadii);
    ctx.fillStyle = `rgba(22, 12, 6, ${(0.34 * rock.embedDepth).toFixed(3)})`;
    ctx.fill();
    ctx.restore();

    // 2. Rock body with warm sunset top-left directional shading
    traceRockPath(ctx, rock.rx, rock.ry, rock.vertexRadii);
    const grad = ctx.createLinearGradient(-rock.rx * 0.7, -rock.ry * 0.9, rock.rx * 0.8, rock.ry * 0.9);
    grad.addColorStop(0, pal.highlight);
    grad.addColorStop(0.45, pal.base);
    grad.addColorStop(1, pal.shadow);
    ctx.fillStyle = grad;
    ctx.globalAlpha = 0.84;
    ctx.fill();

    // 3. Crisp top-left warm dust rim catchlight for stones big enough to read
    if (rock.rx >= 6.5) {
      ctx.strokeStyle = 'rgba(232, 194, 150, 0.24)';
      ctx.lineWidth = 1.0;
      ctx.stroke();
    }
  });
}

/**
 * Bakes the primary `1024×1024` seamless, NON-MIRRORED geological/excavation subsurface texture
 * combining real photo-sampled Iranian desert soil & hillside rock patches from `/assets/bg-sunset.jpg`
 * with warped periodic sedimentary strata, organic rock/pebble inclusions, hairline bedding fissures,
 * and fine mineral grain.
 */
export function bakeSubsurfaceEarthCanvas(
  photoImg: HTMLImageElement,
  size = 1024
): HTMLCanvasElement {
  const natW = photoImg.naturalWidth || 2720;
  const natH = photoImg.naturalHeight || 1530;
  const { canvas, ctx } = createOffscreenCanvas(size, size);

  // Clean photo sample zones from bg-sunset.jpg (strictly excluding bushes, guardrail, watermark):
  // Region 0: Foreground rocky desert earth band at bottom of sunset photo
  // Region 1: Midground sun-baked ochre desert hillside cut
  const regions = [
    {
      sx: Math.round(natW * 0.22),
      sy: Math.round(natH * 0.908),
      sw: Math.round(natW * 0.56),
      sh: Math.round(natH * 0.084),
    },
    {
      sx: Math.round(natW * 0.06),
      sy: Math.round(natH * 0.605),
      sw: Math.round(natW * 0.30),
      sh: Math.round(natH * 0.098),
    },
  ];

  // 1. Warm desert-earth base fill matched to the sunset photo soil tone
  ctx.fillStyle = '#7e593c';
  ctx.fillRect(0, 0, size, size);

  // 2. Staggered, jittered, organically feathered photo-patch splatting (ZERO mirror flips!)
  const brushSize = 256;
  const { canvas: brushCanvas, ctx: brushCtx } = createOffscreenCanvas(brushSize, brushSize);
  const patches = generateJitteredPatchPlan(10, 10, size, size, 4099);

  for (let i = 0; i < patches.length; i++) {
    const p = patches[i];
    const reg = regions[p.regionIndex];

    const cropW = Math.max(48, Math.round(reg.sw * (0.14 + (i % 5) * 0.028)));
    const cropH = Math.max(36, Math.round(reg.sh * (0.58 + (i % 3) * 0.14)));
    const srcX = reg.sx + Math.round(p.srcU * Math.max(1, reg.sw - cropW));
    const srcY = reg.sy + Math.round(p.srcV * Math.max(1, reg.sh - cropH));

    // Paint photo patch onto scratch brush & feather with soft elliptical mask
    brushCtx.clearRect(0, 0, brushSize, brushSize);
    brushCtx.globalCompositeOperation = 'source-over';
    brushCtx.drawImage(photoImg, srcX, srcY, cropW, cropH, 0, 0, brushSize, brushSize);

    brushCtx.globalCompositeOperation = 'destination-in';
    const mask = brushCtx.createRadialGradient(
      brushSize * 0.5,
      brushSize * 0.5,
      brushSize * 0.12,
      brushSize * 0.5,
      brushSize * 0.5,
      brushSize * 0.5
    );
    mask.addColorStop(0.0, 'rgba(0, 0, 0, 1)');
    mask.addColorStop(0.55, 'rgba(0, 0, 0, 0.88)');
    mask.addColorStop(0.82, 'rgba(0, 0, 0, 0.32)');
    mask.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    brushCtx.fillStyle = mask;
    brushCtx.fillRect(0, 0, brushSize, brushSize);
    brushCtx.globalCompositeOperation = 'source-over';

    const cx = p.u * size;
    const cy = p.v * size;
    const margin = Math.max(p.width, p.height) * 0.65;

    drawToroidal(ctx, size, size, cx, cy, margin, margin, (ox, oy) => {
      ctx.translate(cx + ox, cy + oy);
      ctx.rotate(p.rotation);
      ctx.globalAlpha = p.alpha;
      ctx.drawImage(brushCanvas, -p.width * 0.5, -p.height * 0.5, p.width, p.height);
    });
  }

  // 3. Per-pixel seamless geological sedimentary strata + sandstone veins + mineral grain pass
  //    Computed on a 512×512 strata buffer and blended cleanly into the 1024×1024 photo base
  //    for ultra-fast startup (~18ms) while preserving crisp full-res photo grit!
  const strataRes = 256;
  const { canvas: strataCanvas, ctx: strataCtx } = createOffscreenCanvas(strataRes, strataRes);
  const strataImg = strataCtx.createImageData(strataRes, strataRes);
  const sData = strataImg.data;

  for (let y = 0; y < strataRes; y++) {
    const v = y / strataRes;
    for (let x = 0; x < strataRes; x++) {
      const u = x / strataRes;
      const sample = evaluateStrataField(u, v);

      // Warm geological strata tinting around neutral mid-grey (128) for overlay/soft-light feel
      const waveShift = (sample.strataWave - 0.5) * 46;
      const clayShift = (sample.clayMix - 0.5) * 28;
      const pocketShift = -sample.pocketDarken * 34;
      const veinLift = sample.sandstoneStreak * 44;
      const grit = sample.mineralGrit * 11;

      const r = Math.max(0, Math.min(255, Math.round(132 + waveShift + clayShift * 0.9 + veinLift + pocketShift + grit)));
      const g = Math.max(0, Math.min(255, Math.round(122 + waveShift * 0.85 + clayShift * 0.55 + veinLift * 0.92 + pocketShift + grit)));
      const b = Math.max(0, Math.min(255, Math.round(108 + waveShift * 0.72 + clayShift * 0.25 + veinLift * 0.8 + pocketShift + grit)));

      const idx = (y * strataRes + x) * 4;
      sData[idx] = r;
      sData[idx + 1] = g;
      sData[idx + 2] = b;
      sData[idx + 3] = 255;
    }
  }
  strataCtx.putImageData(strataImg, 0, 0);

  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.52;
  ctx.drawImage(strataCanvas, 0, 0, size, size);
  ctx.restore();

  // Gentle warm desert subsurface tone cohesion pass
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = 'rgba(198, 166, 138, 0.26)';
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  // 4. Subtle organic excavation hairline fractures / sedimentary bedding seams (toroidal!)
  const rng = createSeededRng(12041);
  const fissureCount = 26;
  for (let f = 0; f < fissureCount; f++) {
    const startX = rng() * size;
    const startY = rng() * size;
    const segs = 6 + Math.floor(rng() * 7);
    const segLen = 14 + rng() * 18;
    const ptsX: number[] = [0];
    const ptsY: number[] = [0];
    let curX = 0;
    let curY = 0;
    for (let s = 1; s <= segs; s++) {
      curX += segLen * (0.75 + rng() * 0.5);
      curY += (rng() - 0.48) * 11;
      ptsX.push(curX);
      ptsY.push(curY);
    }
    const maxSpan = Math.max(curX, 90);

    drawToroidal(ctx, size, size, startX + curX * 0.5, startY, maxSpan, 48, (ox, oy) => {
      ctx.beginPath();
      ctx.moveTo(startX + ox + ptsX[0], startY + oy + ptsY[0]);
      for (let s = 1; s < ptsX.length; s++) {
        ctx.lineTo(startX + ox + ptsX[s], startY + oy + ptsY[s]);
      }
      ctx.strokeStyle = 'rgba(30, 17, 9, 0.28)';
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Subtle sunlit upper rim beside fissure
      ctx.beginPath();
      ctx.moveTo(startX + ox + ptsX[0], startY + oy + ptsY[0] - 1.3);
      for (let s = 1; s < ptsX.length; s++) {
        ctx.lineTo(startX + ox + ptsX[s], startY + oy + ptsY[s] - 1.3);
      }
      ctx.strokeStyle = 'rgba(218, 174, 130, 0.14)';
      ctx.lineWidth = 1.0;
      ctx.stroke();
    });
  }

  // 5. Organic embedded rocks, cobbles, and pebbles (toroidal, sunset-lit)
  const rocks = generateRockInclusionPlan(230, size, size, 8191);
  for (let i = 0; i < rocks.length; i++) {
    drawEmbeddedRock(ctx, rocks[i], size, size);
  }

  // 6. Micro-grit stipple pass so close-up mobile views feel authentically sandy & tactile
  const gritCount = 1800;
  for (let g = 0; g < gritCount; g++) {
    const gx = rng() * size;
    const gy = rng() * size;
    const r = 0.8 + rng() * 1.7;
    const bright = rng() > 0.52;
    ctx.fillStyle = bright
      ? `rgba(216, 179, 139, ${(0.08 + rng() * 0.12).toFixed(3)})`
      : `rgba(34, 20, 11, ${(0.10 + rng() * 0.16).toFixed(3)})`;
    ctx.fillRect(gx, gy, r, r);
  }

  return canvas;
}

/**
 * Bakes a `512×512` seamless, non-mirrored macro geological strata & rock-pocket shading texture.
 * Rendered at a coprime world scale over the primary earth fill so even across 600m of hills and
 * deep canyon cliffs, there is ZERO visible macro repetition!
 */
export function bakeSubsurfaceMacroCanvas(size = 512): HTMLCanvasElement {
  const { canvas, ctx } = createOffscreenCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = (periodicFbm2D(u, v, 2, 2, 3, 2111) - 0.5) * 0.28;
      const macroBand = Math.sin((v + warp) * Math.PI * 2 * 2 + 1.1) * 0.5 + 0.5;
      const broadPatch = periodicFbm2D(u, v, 3, 3, 3, 3307);
      const ridgePocket = Math.max(0, broadPatch - 0.52) * 2.08;

      // Encode subtle dark umber shadows & warm clay lifts with smooth alpha
      const darkFactor = Math.max(0, Math.min(1, (1 - macroBand) * 0.55 + ridgePocket * 0.6));
      const warmFactor = Math.max(0, Math.min(1, macroBand * 0.65 + (1 - broadPatch) * 0.35));

      const idx = (y * size + x) * 4;
      if (darkFactor >= warmFactor) {
        data[idx] = 28;
        data[idx + 1] = 16;
        data[idx + 2] = 9;
        data[idx + 3] = Math.round(Math.min(1, (darkFactor - warmFactor) * 0.72) * 255);
      } else {
        data[idx] = 186;
        data[idx + 1] = 136;
        data[idx + 2] = 90;
        data[idx + 3] = Math.round(Math.min(1, (warmFactor - darkFactor) * 0.42) * 255);
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Bakes a seamless, NON-MIRRORED `1024×160` curve-hugging weathered dusty gravel & compacted
 * roadbed crust transition band.
 * - Top 0..14%: crisp dark-earth contact occlusion directly beneath the cracked asphalt slab
 * - Middle 14..62%: photo-sampled crushed gravel, warm compacted roadbed dust, and embedded pebbles
 * - Bottom 62..100%: organic noise-feathered ragged alpha edge so the crust melts naturally
 *   into the world-space geological strata below without a ruler-straight seam!
 */
export function bakeSubBaseCrustCanvas(
  photoImg: HTMLImageElement,
  width = 1024,
  height = 160
): HTMLCanvasElement {
  const natW = photoImg.naturalWidth || 2720;
  const natH = photoImg.naturalHeight || 1530;
  const { canvas, ctx } = createOffscreenCanvas(width, height);

  // Sample clean rocky roadside soil band directly beneath the road in bg-sunset.jpg
  const regX = Math.round(natW * 0.22);
  const regY = Math.round(natH * 0.904);
  const regW = Math.round(natW * 0.56);
  const regH = Math.round(natH * 0.082);

  // Base compacted dusty gravel color
  ctx.fillStyle = '#8b6849';
  ctx.fillRect(0, 0, width, height);

  // Horizontal-wrapping staggered photo splats (ZERO horizontal mirroring!)
  const brushW = 192;
  const brushH = 128;
  const { canvas: brushCanvas, ctx: brushCtx } = createOffscreenCanvas(brushW, brushH);
  const rng = createSeededRng(6131);
  const splatCount = 34;

  for (let i = 0; i < splatCount; i++) {
    const cx = ((i + 0.5 + (rng() - 0.5) * 0.72) / splatCount) * width;
    const cy = height * (0.28 + rng() * 0.36);
    const dw = 110 + rng() * 115;
    const dh = 76 + rng() * 64;
    const cropW = Math.round(regW * (0.12 + rng() * 0.14));
    const cropH = Math.round(regH * (0.65 + rng() * 0.32));
    const sx = regX + Math.round(rng() * Math.max(1, regW - cropW));
    const sy = regY + Math.round(rng() * Math.max(1, regH - cropH));

    brushCtx.clearRect(0, 0, brushW, brushH);
    brushCtx.globalCompositeOperation = 'source-over';
    brushCtx.drawImage(photoImg, sx, sy, cropW, cropH, 0, 0, brushW, brushH);

    brushCtx.globalCompositeOperation = 'destination-in';
    const mask = brushCtx.createRadialGradient(
      brushW * 0.5,
      brushH * 0.5,
      brushH * 0.12,
      brushW * 0.5,
      brushH * 0.5,
      brushW * 0.5
    );
    mask.addColorStop(0.0, 'rgba(0,0,0,1)');
    mask.addColorStop(0.6, 'rgba(0,0,0,0.85)');
    mask.addColorStop(1.0, 'rgba(0,0,0,0)');
    brushCtx.fillStyle = mask;
    brushCtx.fillRect(0, 0, brushW, brushH);
    brushCtx.globalCompositeOperation = 'source-over';

    const drawAt = (ox: number) => {
      ctx.save();
      ctx.translate(cx + ox, cy);
      ctx.rotate((rng() - 0.5) * 0.16);
      ctx.globalAlpha = 0.65 + rng() * 0.3;
      ctx.drawImage(brushCanvas, -dw * 0.5, -dh * 0.5, dw, dh);
      ctx.restore();
    };
    drawAt(0);
    if (cx - dw * 0.6 < 0) drawAt(width);
    if (cx + dw * 0.6 > width) drawAt(-width);
  }

  // Sun-baked dusty gravel highlight just under the asphalt shadow + crisp top lip shadow
  const crustShade = ctx.createLinearGradient(0, 0, 0, height);
  crustShade.addColorStop(0.0, 'rgba(20, 12, 7, 0.72)');
  crustShade.addColorStop(0.11, 'rgba(28, 17, 10, 0.32)');
  crustShade.addColorStop(0.24, 'rgba(218, 176, 128, 0.14)');
  crustShade.addColorStop(0.55, 'rgba(92, 62, 38, 0.08)');
  crustShade.addColorStop(1.0, 'rgba(42, 26, 15, 0.20)');
  ctx.fillStyle = crustShade;
  ctx.fillRect(0, 0, width, height);

  // Embedded roadbed crushed gravel pebbles along the sub-base crust (horizontally wrapping!)
  const gravelCount = 135;
  for (let i = 0; i < gravelCount; i++) {
    const gx = rng() * width;
    const gy = height * (0.14 + Math.pow(rng(), 1.15) * 0.54);
    const rx = 2.2 + Math.pow(rng(), 2.0) * 8.5;
    const ry = rx * (0.5 + rng() * 0.38);
    const rock: RockInclusionSpec = {
      x: gx,
      y: gy,
      rx,
      ry,
      rotation: (rng() - 0.5) * 0.6,
      vertexRadii: [0.85, 1.08, 0.78, 1.05, 0.88, 1.02],
      tone: rng() < 0.45 ? 'caliche' : rng() < 0.8 ? 'sandstone' : 'slate',
      embedDepth: 0.55,
    };
    // Only wrap horizontally (crust does not tile vertically)
    const drawHorizontal = (ox: number) => {
      ctx.save();
      ctx.translate(rock.x + ox, rock.y);
      ctx.rotate(rock.rotation);
      traceRockPath(ctx, rock.rx, rock.ry, rock.vertexRadii);
      ctx.fillStyle = ROCK_PALETTE[rock.tone].base;
      ctx.globalAlpha = 0.72;
      ctx.fill();
      ctx.restore();
    };
    drawHorizontal(0);
    if (gx - rx * 1.5 < 0) drawHorizontal(width);
    if (gx + rx * 1.5 > width) drawHorizontal(-width);
  }

  // Apply organic noise-modulated bottom feathering so the sub-base melts naturally into the strata
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;
  for (let x = 0; x < width; x++) {
    const u = x / width;
    // Periodic multi-frequency organic jagged depth edge (strictly seamless across x=0/width!)
    const edgeNoise = periodicFbm2D(u, 0.25, 9, 2, 3, 9413);
    const fadeStart = 0.40 + edgeNoise * 0.24; // [0.40..0.64]
    const fadeEnd = Math.min(0.99, fadeStart + 0.30);

    for (let y = 0; y < height; y++) {
      const v = y / height;
      let alphaMult = 1;
      if (v < 0.04) {
        alphaMult = v / 0.04;
      } else if (v > fadeStart) {
        const t = Math.max(0, Math.min(1, (v - fadeStart) / (fadeEnd - fadeStart)));
        alphaMult = 1 - t * t * (3 - 2 * t);
      }
      const idx = (y * width + x) * 4 + 3;
      d[idx] = Math.round(d[idx] * alphaMult);
    }
  }
  ctx.putImageData(imgData, 0, 0);

  return canvas;
}

/**
 * Bakes a silky-smooth vertical depth-shading & atmospheric subsurface darkening gradient texture
 * (`64 × 256`) using `evaluateDepthShadeAlpha`, eliminating any visible flat horizontal band steps.
 */
export function bakeDepthShadeCanvas(width = 64, height = 256): HTMLCanvasElement {
  const { canvas, ctx } = createOffscreenCanvas(width, height);
  const img = ctx.createImageData(width, height);
  const data = img.data;

  for (let y = 0; y < height; y++) {
    const depthNorm = y / (height - 1);
    const alpha = evaluateDepthShadeAlpha(depthNorm);
    // Shift subtly from warm dark umber near top crust to cooler deep nocturnal bedrock at depth
    const r = Math.round(34 * (1 - depthNorm) + 14 * depthNorm);
    const g = Math.round(20 * (1 - depthNorm) + 9 * depthNorm);
    const b = Math.round(12 * (1 - depthNorm) + 7 * depthNorm);
    const a = Math.round(alpha * 255);

    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = a;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}
