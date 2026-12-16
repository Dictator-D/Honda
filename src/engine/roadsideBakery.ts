import { CanvasSource, Texture } from 'pixi.js';

export const BAKED_STONE_DISTANCES = [50, 100, 150, 200, 250] as const;

export interface BakedCheckpointGantrySpec {
  rearTexture: Texture;
  rearWidthMeters: number;
  rearHeightMeters: number;
  rearAnchorX: number;
  rearAnchorY: number;

  frontTexture: Texture;
  frontWidthMeters: number;
  frontHeightMeters: number;
  frontAnchorX: number;
  frontAnchorY: number;

  /** Lamp dome centers in meters relative to frontTexture anchor (front post baseplate) */
  lampsLocalMeters: [
    { x: number; y: number },
    { x: number; y: number },
  ];
}

function createCanvas(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

function canvasToTexture(canvas: HTMLCanvasElement): Texture {
  const source = new CanvasSource({
    resource: canvas,
    resolution: 1,
    scaleMode: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    autoGenerateMipmaps: true,
  });
  return new Texture({ source });
}

function toPersianDigits(num: number | string): string {
  const map = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return String(num).replace(/\d/g, (d) => map[Number(d)] ?? d);
}

function hash2d(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Erases the baked-in "۶۰۰ متر" text on `/assets/world/stone-marker.png` by smoothly
 * interpolating surrounding genuine sandstone/limestone rock pixels across each row,
 * preserving natural lighting curvature, surface pits, and chalky weathering.
 */
function buildBlankWeatheredStoneTemplate(stoneImg: HTMLImageElement): HTMLCanvasElement {
  const w = 400;
  const h = 322;
  const { canvas, ctx } = createCanvas(w, h);
  ctx.drawImage(stoneImg, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Glyph zone on 400x322 stone front face (strictly inside the lighter limestone oval)
  const xMin = Math.round(w * 0.455);
  const xMax = Math.round(w * 0.675);
  const yMin = Math.round(h * 0.195);
  const yMax = Math.round(h * 0.565);

  const orig = new Uint8ClampedArray(d);

  for (let y = yMin; y <= yMax; y++) {
    // Find clean sandstone boundary samples on the left and right of the text zone on this row
    const sampleRow = (sx: number) => {
      const idx = (y * w + sx) * 4;
      return [orig[idx], orig[idx + 1], orig[idx + 2], orig[idx + 3]];
    };

    const leftRef = sampleRow(xMin - 4);
    const rightRef = sampleRow(xMax + 4);

    for (let x = xMin; x <= xMax; x++) {
      const idx = (y * w + x) * 4;
      const a = orig[idx + 3];
      if (a < 180) continue;

      const r = orig[idx];
      const g = orig[idx + 1];
      const b = orig[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      // Also check immediate neighborhood min luminance so glyph anti-aliased halos get cleaned seamlessly
      const t = (x - xMin) / Math.max(1, xMax - xMin);
      const baseR = leftRef[0] * (1 - t) + rightRef[0] * t;
      const baseG = leftRef[1] * (1 - t) + rightRef[1] * t;
      const baseB = leftRef[2] * (1 - t) + rightRef[2] * t;
      const baseLum = 0.299 * baseR + 0.587 * baseG + 0.114 * baseB;

      // Subtle authentic sandstone mineral grain variation
      const n1 = hash2d(x * 0.65, y * 0.65, 19) - 0.5;
      const n2 = hash2d(Math.floor(x / 3), Math.floor(y / 3), 43) - 0.5;
      const grain = n1 * 7 + n2 * 5;

      // Replace dark ink & ink fringe smoothly with interpolated rock + mineral grain
      if (lum < baseLum - 12) {
        const blend = Math.min(1, (baseLum - lum) / 48);
        d[idx] = Math.max(0, Math.min(255, Math.round(r * (1 - blend) + (baseR + grain) * blend)));
        d[idx + 1] = Math.max(
          0,
          Math.min(255, Math.round(g * (1 - blend) + (baseG + grain * 0.92) * blend))
        );
        d[idx + 2] = Math.max(
          0,
          Math.min(255, Math.round(b * (1 - blend) + (baseB + grain * 0.82) * blend))
        );
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/**
 * Pre-bakes ALL 5 weathered painted/carved milestone stone textures (50m, 100m, 150m, 200m, 250m)
 * onto dedicated offscreen high-DPI canvases at startup:
 * - Zero runtime text objects, zero bright flat sticker plaques
 * - Lettering follows the natural 3/4 oblique rock slab tilt (`-3.2°`)
 * - Carved chisel highlight + recessed groove shadow + eroded rock-grain bleed-through
 */
export function bakeMilestoneStoneTextures(
  stoneImg: HTMLImageElement
): Record<number, Texture> {
  const blankTemplate = buildBlankWeatheredStoneTemplate(stoneImg);
  const w = blankTemplate.width;
  const h = blankTemplate.height;
  const result: Record<number, Texture> = {};

  for (const dist of BAKED_STONE_DISTANCES) {
    const { canvas, ctx } = createCanvas(w, h);
    ctx.drawImage(blankTemplate, 0, 0);

    // Paint weathered stenciled/carved Persian glyphs onto an isolated layer so we can erode
    // edges organically with sandstone micro-grain before compositing onto the rock face
    const { canvas: glyphCanvas, ctx: gCtx } = createCanvas(w, h);
    const faceCenterX = w * 0.562;
    const faceCenterY = h * 0.375;

    gCtx.save();
    gCtx.translate(faceCenterX, faceCenterY);
    // Perspective skew & slight tilt matching the stone front slab contour
    gCtx.transform(1, -0.058, -0.028, 1, 0, 0);
    gCtx.textAlign = 'center';
    gCtx.textBaseline = 'middle';

    const numText = toPersianDigits(dist);
    const numFontSize = dist >= 100 ? 48 : 54;

    // 1. Subtle sunlit upper-left carved chisel rim
    gCtx.font = `800 ${numFontSize}px Vazirmatn, sans-serif`;
    gCtx.fillStyle = 'rgba(252, 241, 223, 0.44)';
    gCtx.fillText(numText, -1.4, -17.4);
    gCtx.font = '800 30px Vazirmatn, sans-serif';
    gCtx.fillText('متر', -1.2, 25.8);

    // 2. Recessed carved shadow depth
    gCtx.font = `800 ${numFontSize}px Vazirmatn, sans-serif`;
    gCtx.fillStyle = 'rgba(28, 20, 14, 0.58)';
    gCtx.fillText(numText, 1.6, -14.2);
    gCtx.font = '800 30px Vazirmatn, sans-serif';
    gCtx.fillText('متر', 1.4, 28.6);

    // 3. Weathered sun-aged charcoal mineral paint
    gCtx.font = `800 ${numFontSize}px Vazirmatn, sans-serif`;
    gCtx.fillStyle = '#2d2219';
    gCtx.fillText(numText, 0, -15.8);
    gCtx.font = '800 30px Vazirmatn, sans-serif';
    gCtx.fillText('متر', 0, 27.2);
    gCtx.restore();

    // Eroding & chipping pass: let genuine limestone grain bleed through & subtly chip stroke edges
    const glyphData = gCtx.getImageData(0, 0, w, h);
    const gd = glyphData.data;
    const stoneData = ctx.getImageData(0, 0, w, h).data;

    for (let y = 55; y < 200; y++) {
      for (let x = 165; x < 285; x++) {
        const idx = (y * w + x) * 4;
        const ga = gd[idx + 3];
        if (ga === 0) continue;

        const stoneLum =
          (stoneData[idx] * 0.299 + stoneData[idx + 1] * 0.587 + stoneData[idx + 2] * 0.114) / 255;
        const nChip = hash2d(Math.floor(x / 2), Math.floor(y / 2), dist + 7);
        const nMicro = hash2d(x, y, dist + 31);

        // Chipped paint flecks & sun-faded dusty wear
        const wearMask =
          nChip < 0.11 ? 0.36 : 0.78 + nMicro * 0.18 - (stoneLum - 0.65) * 0.24;
        gd[idx + 3] = Math.max(0, Math.min(255, Math.round(ga * Math.max(0.28, Math.min(0.95, wearMask)))));
      }
    }
    gCtx.putImageData(glyphData, 0, 0);

    // Multiply/normal composite so underlying stone cracks & shadow gradient show right through paint
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.drawImage(glyphCanvas, 0, 0);
    ctx.restore();

    result[dist] = canvasToTexture(canvas);
  }

  return result;
}

/**
 * Draws a photorealistic weathered galvanized steel lattice post at 2x resolution,
 * matching the tubular flanged baseplate, diagonal X-brace truss, rust stains, and
 * sunset specular highlights of `checkpoint-gate.png` and `finish-front-wide.png`.
 */
function drawSteelLatticePost(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  topY: number,
  bottomY: number,
  widthPx: number,
  seed: number,
  foreground = true
): void {
  const heightPx = Math.max(40, bottomY - topY);

  // Ground contact shadow beneath footplate
  ctx.save();
  const shGrad = ctx.createRadialGradient(
    centerX,
    bottomY + 3,
    4,
    centerX,
    bottomY + 3,
    widthPx * 1.9
  );
  shGrad.addColorStop(0, foreground ? 'rgba(18, 11, 6, 0.72)' : 'rgba(20, 12, 7, 0.55)');
  shGrad.addColorStop(0.65, 'rgba(20, 12, 7, 0.26)');
  shGrad.addColorStop(1, 'rgba(20, 12, 7, 0)');
  ctx.fillStyle = shGrad;
  ctx.beginPath();
  ctx.ellipse(centerX, bottomY + 3, widthPx * 1.85, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tubeW = Math.max(5, widthPx * 0.34);
  const leftTubeX = centerX - widthPx * 0.5 + tubeW * 0.5;
  const rightTubeX = centerX + widthPx * 0.5 - tubeW * 0.5;

  const paintTube = (tx: number, tw: number, ty0: number, ty1: number) => {
    const grad = ctx.createLinearGradient(tx - tw * 0.5, 0, tx + tw * 0.5, 0);
    grad.addColorStop(0.0, '#3a342e');
    grad.addColorStop(0.28, '#95999b');
    grad.addColorStop(0.55, '#d5d8d8');
    grad.addColorStop(0.78, '#66635e');
    grad.addColorStop(1.0, '#2a241f');
    ctx.fillStyle = grad;
    ctx.fillRect(tx - tw * 0.5, ty0, tw, ty1 - ty0);
    ctx.strokeStyle = 'rgba(24, 18, 14, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(tx - tw * 0.5, ty0, tw, ty1 - ty0);
  };

  // Internal diagonal steel lattice web between twin upright tubes
  const bayH = Math.max(24, widthPx * 1.15);
  ctx.save();
  ctx.strokeStyle = '#534f4a';
  ctx.lineWidth = Math.max(2.6, tubeW * 0.42);
  ctx.lineCap = 'round';
  for (let y = topY + 14; y < bottomY - 26; y += bayH) {
    const yNext = Math.min(bottomY - 24, y + bayH);
    ctx.beginPath();
    ctx.moveTo(leftTubeX, y);
    ctx.lineTo(rightTubeX, yNext);
    ctx.moveTo(rightTubeX, y);
    ctx.lineTo(leftTubeX, yNext);
    ctx.stroke();

    // Specular edge highlight along web bars
    ctx.strokeStyle = 'rgba(218, 214, 206, 0.32)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(leftTubeX, y - 1);
    ctx.lineTo(rightTubeX, yNext - 1);
    ctx.stroke();

    ctx.strokeStyle = '#534f4a';
    ctx.lineWidth = Math.max(2.6, tubeW * 0.42);
  }
  ctx.restore();

  // Left and right main upright galvanized tubes
  paintTube(leftTubeX, tubeW, topY, bottomY - 12);
  paintTube(rightTubeX, tubeW, topY, bottomY - 12);

  // Horizontal steel tie collars & welded rust pockets
  for (let y = topY + 12; y < bottomY - 22; y += bayH) {
    const collarGrad = ctx.createLinearGradient(0, y - 4, 0, y + 4);
    collarGrad.addColorStop(0, '#c8cbc8');
    collarGrad.addColorStop(0.5, '#6e6a64');
    collarGrad.addColorStop(1, '#2f2924');
    ctx.fillStyle = collarGrad;
    ctx.fillRect(centerX - widthPx * 0.56, y - 3.5, widthPx * 1.12, 7);
    ctx.strokeStyle = '#241c16';
    ctx.lineWidth = 1.3;
    ctx.strokeRect(centerX - widthPx * 0.56, y - 3.5, widthPx * 1.12, 7);
  }

  // Heavy lower protective sleeve + subtle desert rust patina near bottom
  const sleeveTop = bottomY - Math.min(heightPx * 0.24, 118);
  const sleeveGrad = ctx.createLinearGradient(
    centerX - widthPx * 0.62,
    0,
    centerX + widthPx * 0.62,
    0
  );
  sleeveGrad.addColorStop(0, '#3e352e');
  sleeveGrad.addColorStop(0.28, '#939492');
  sleeveGrad.addColorStop(0.56, '#c7c9c6');
  sleeveGrad.addColorStop(0.82, '#6d5e51');
  sleeveGrad.addColorStop(1, '#2e241d');
  ctx.fillStyle = sleeveGrad;
  ctx.fillRect(centerX - widthPx * 0.58, sleeveTop, widthPx * 1.16, bottomY - sleeveTop - 10);
  ctx.strokeStyle = '#241c16';
  ctx.lineWidth = 1.8;
  ctx.strokeRect(centerX - widthPx * 0.58, sleeveTop, widthPx * 1.16, bottomY - sleeveTop - 10);

  // Rust/dust weathering blotches
  for (let i = 0; i < 6; i++) {
    const ry = sleeveTop + 12 + hash2d(i, seed, 11) * Math.max(12, bottomY - sleeveTop - 28);
    const rx = centerX + (hash2d(i, seed, 23) - 0.5) * widthPx * 0.85;
    const rad = 5 + hash2d(i, seed, 37) * 9;
    const rGrad = ctx.createRadialGradient(rx, ry, 1, rx, ry, rad);
    rGrad.addColorStop(0, 'rgba(130, 68, 32, 0.45)');
    rGrad.addColorStop(1, 'rgba(130, 68, 32, 0)');
    ctx.fillStyle = rGrad;
    ctx.beginPath();
    ctx.arc(rx, ry, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Heavy bolted square steel anchor footplate planted firmly into dirt shoulder
  const plateW = widthPx * 1.9;
  const plateH = 14;
  ctx.fillStyle = '#5f564d';
  ctx.fillRect(centerX - plateW * 0.5, bottomY - plateH, plateW, plateH);
  ctx.fillStyle = '#a89f94';
  ctx.fillRect(centerX - plateW * 0.5 + 2, bottomY - plateH, plateW - 4, 4);
  ctx.strokeStyle = '#211913';
  ctx.lineWidth = 1.8;
  ctx.strokeRect(centerX - plateW * 0.5, bottomY - plateH, plateW, plateH);

  // Anchor bolts on plate corners
  for (const bx of [centerX - plateW * 0.36, centerX + plateW * 0.36]) {
    ctx.fillStyle = '#2b241d';
    ctx.fillRect(bx - 3, bottomY - plateH - 3, 6, 4);
  }

  // Rounded steel post cap at top
  ctx.fillStyle = '#b4b6b4';
  ctx.fillRect(centerX - widthPx * 0.56, topY - 5, widthPx * 1.12, 8);
  ctx.strokeStyle = '#241c16';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(centerX - widthPx * 0.56, topY - 5, widthPx * 1.12, 8);
}

/**
 * Draws the angled 3/4-perspective overhead steel truss girder bridging rear tower -> front tower.
 */
function drawOverheadTrussBridge(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  depthPx: number
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = 9;

  ctx.save();
  // Diagonal X-brace truss bars
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  for (let i = 0; i < steps; i++) {
    const t0 = i / steps;
    const t1 = (i + 1) / steps;
    const ax0 = x0 + dx * t0;
    const ay0 = y0 + dy * t0;
    const ax1 = x0 + dx * t1;
    const ay1 = y0 + dy * t1;

    ctx.strokeStyle = '#3c3732';
    ctx.beginPath();
    ctx.moveTo(ax0, ay0);
    ctx.lineTo(ax1, ay1 + depthPx);
    ctx.moveTo(ax1, ay1);
    ctx.lineTo(ax0, ay0 + depthPx);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(220, 218, 212, 0.36)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(ax0, ay0 - 1);
    ctx.lineTo(ax1, ay1 + depthPx - 1);
    ctx.stroke();

    ctx.lineWidth = 4.2;
  }

  // Top and bottom steel chord rails
  for (const offsetY of [0, depthPx]) {
    ctx.strokeStyle = '#231c16';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(x0, y0 + offsetY);
    ctx.lineTo(x1, y1 + offsetY);
    ctx.stroke();

    const beamGrad = ctx.createLinearGradient(0, y0 + offsetY - 4, 0, y1 + offsetY + 4);
    beamGrad.addColorStop(0, '#cfd2cf');
    beamGrad.addColorStop(0.5, '#868783');
    beamGrad.addColorStop(1, '#3b352f');
    ctx.strokeStyle = beamGrad;
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(x0, y0 + offsetY);
    ctx.lineTo(x1, y1 + offsetY);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draws the high-DPI weathered dark-green "ثبت زمان / CHECKPOINT" board + brushed steel
 * bezel + red/orange bottom bumper bar + dual overhead timing beacon housings in crisp
 * 3/4 oblique perspective matching the overhead gantry angle.
 */
function drawPerspectiveCheckpointSign(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  widthPx: number,
  heightPx: number,
  skewSlope: number
): { lampLeft: { x: number; y: number }; lampRight: { x: number; y: number } } {
  const halfW = widthPx * 0.5;
  const halfH = heightPx * 0.5;

  // Compute exact world/canvas centers of the two overhead timing lamps
  const leftRelX = -widthPx * 0.255;
  const rightRelX = widthPx * 0.255;
  const domeTopRelY = -halfH - 13;

  const lampLeft = {
    x: centerX + leftRelX,
    y: centerY + leftRelX * skewSlope + domeTopRelY,
  };
  const lampRight = {
    x: centerX + rightRelX,
    y: centerY + rightRelX * skewSlope + domeTopRelY,
  };

  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.transform(1, skewSlope, 0, 1, 0, 0);

  // Soft cast drop shadow behind board onto steel truss
  ctx.fillStyle = 'rgba(16, 11, 7, 0.42)';
  ctx.beginPath();
  ctx.roundRect(-halfW + 5, -halfH + 6, widthPx, heightPx, 14);
  ctx.fill();

  // Bottom tubular safety bumper bar (matching checkpoint-gate.png's steel & orange-red tube loop)
  ctx.strokeStyle = '#241c16';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(-widthPx * 0.28, halfH - 2);
  ctx.lineTo(-widthPx * 0.28, halfH + 16);
  ctx.lineTo(widthPx * 0.28, halfH + 16);
  ctx.lineTo(widthPx * 0.28, halfH - 2);
  ctx.stroke();

  ctx.strokeStyle = '#aeb3b4';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(-widthPx * 0.28, halfH - 2);
  ctx.lineTo(-widthPx * 0.28, halfH + 16);
  ctx.lineTo(widthPx * 0.28, halfH + 16);
  ctx.lineTo(widthPx * 0.28, halfH - 2);
  ctx.stroke();

  // Red/orange reflector collars on bottom bar
  ctx.fillStyle = '#c43e29';
  ctx.fillRect(-widthPx * 0.14, halfH + 12.5, widthPx * 0.28, 7);
  ctx.fillStyle = '#e77e58';
  ctx.fillRect(-widthPx * 0.12, halfH + 13.5, widthPx * 0.24, 2);

  // Dual overhead timing beacon metal bases & glass domes
  for (const lx of [leftRelX, rightRelX]) {
    // Steel collar base
    ctx.fillStyle = '#737675';
    ctx.strokeStyle = '#1f1914';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(lx - 15, -halfH - 6, 30, 10, 3);
    ctx.fill();
    ctx.stroke();

    // Unlit glass beacon dome shell (live amber/green glow sprite overlays cleanly over this!)
    const domeGrad = ctx.createRadialGradient(lx - 3, -halfH - 18, 2, lx, -halfH - 12, 16);
    domeGrad.addColorStop(0, '#a6b89e');
    domeGrad.addColorStop(0.55, '#465d47');
    domeGrad.addColorStop(1, '#1d271d');
    ctx.fillStyle = domeGrad;
    ctx.beginPath();
    ctx.moveTo(lx - 11, -halfH - 5);
    ctx.lineTo(lx - 9, -halfH - 21);
    ctx.quadraticCurveTo(lx, -halfH - 28, lx + 9, -halfH - 21);
    ctx.lineTo(lx + 11, -halfH - 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Brushed outer metallic bezel frame
  const bezelGrad = ctx.createLinearGradient(-halfW, -halfH, halfW, halfH);
  bezelGrad.addColorStop(0.0, '#d7dbd8');
  bezelGrad.addColorStop(0.26, '#878b89');
  bezelGrad.addColorStop(0.55, '#cfd3cf');
  bezelGrad.addColorStop(0.82, '#5a5853');
  bezelGrad.addColorStop(1.0, '#969690');
  ctx.fillStyle = bezelGrad;
  ctx.beginPath();
  ctx.roundRect(-halfW, -halfH, widthPx, heightPx, 14);
  ctx.fill();
  ctx.strokeStyle = '#1d1611';
  ctx.lineWidth = 3.2;
  ctx.stroke();

  // Inner recessed dark-green enamel sign face
  const inset = 10;
  const faceGrad = ctx.createLinearGradient(0, -halfH + inset, 0, halfH - inset);
  faceGrad.addColorStop(0.0, '#132419');
  faceGrad.addColorStop(0.45, '#0b1610');
  faceGrad.addColorStop(1.0, '#070e0a');
  ctx.fillStyle = faceGrad;
  ctx.beginPath();
  ctx.roundRect(
    -halfW + inset,
    -halfH + inset,
    widthPx - inset * 2,
    heightPx - inset * 2,
    9
  );
  ctx.fill();
  ctx.strokeStyle = '#38463c';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Subtle corner mounting rivets
  for (const rx of [-halfW + inset + 9, halfW - inset - 9]) {
    for (const ry of [-halfH + inset + 9, halfH - inset - 9]) {
      ctx.fillStyle = '#737d75';
      ctx.beginPath();
      ctx.arc(rx, ry, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Crisp glowing mint-sage lettering ("ثبت زمان" / "CHECKPOINT") matching checkpoint-gate.png
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.shadowColor = 'rgba(134, 239, 172, 0.38)';
  ctx.shadowBlur = 7;
  ctx.fillStyle = '#9fe3a9';
  ctx.font = '800 31px Vazirmatn, sans-serif';
  ctx.fillText('ثبت زمان', 0, -halfH * 0.25);

  ctx.shadowBlur = 4;
  ctx.fillStyle = '#8ad398';
  ctx.font = '800 20px Chakra Petch, JetBrains Mono, sans-serif';
  ctx.fillText('CHECKPOINT', 0, halfH * 0.34);
  ctx.shadowBlur = 0;

  // Subtle warm sunset dust & metallic top sheen across the board
  const sheen = ctx.createLinearGradient(0, -halfH + inset, 0, halfH - inset);
  sheen.addColorStop(0, 'rgba(255, 232, 198, 0.14)');
  sheen.addColorStop(0.32, 'rgba(255, 232, 198, 0.0)');
  sheen.addColorStop(1, 'rgba(160, 108, 62, 0.12)');
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.roundRect(
    -halfW + inset,
    -halfH + inset,
    widthPx - inset * 2,
    heightPx - inset * 2,
    9
  );
  ctx.fill();

  ctx.restore();

  return { lampLeft, lampRight };
}

function extractCleanFlagCanvas(
  checkpointGateImg: HTMLImageElement,
  side: 'left' | 'right'
): HTMLCanvasElement {
  const imgW = checkpointGateImg.naturalWidth || 420;
  const imgH = checkpointGateImg.naturalHeight || 369;
  const cropW = Math.round(imgW * 0.255);
  const cropH = Math.round(imgH * 0.305);
  const { canvas, ctx } = createCanvas(cropW, cropH);

  const sx = side === 'left' ? 0 : imgW - cropW;
  ctx.drawImage(checkpointGateImg, sx, 0, cropW, cropH, 0, 0, cropW, cropH);

  // Cleanly mask out the old steel post cap & X-brace corner baked into checkpoint-gate.png
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  if (side === 'left') {
    ctx.beginPath();
    ctx.moveTo(cropW * 0.64, cropH * 0.55);
    ctx.lineTo(cropW, cropH * 0.55);
    ctx.lineTo(cropW, cropH);
    ctx.lineTo(cropW * 0.64, cropH);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(0, cropH * 0.55);
    ctx.lineTo(cropW * 0.36, cropH * 0.55);
    ctx.lineTo(cropW * 0.36, cropH);
    ctx.lineTo(0, cropH);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  return canvas;
}

/**
 * Builds the true 2.5D layered pass-through Checkpoint Gantry textures at startup:
 * - `rearTexture`: Background post + upper shoulder footplate + left checkered flag (renders BEHIND bike)
 * - `frontTexture`: Foreground post (planted below bottom asphalt curb) + angled 3/4 overhead steel truss +
 *   perspectively tilted "ثبت زمان / CHECKPOINT" sign + right checkered flag (renders IN FRONT of bike)
 * - Exact local coordinates of the dual overhead timing lamp domes for live amber/green beacon glows.
 */
export function bakeCheckpointGantryParts(
  checkpointGateImg: HTMLImageElement
): BakedCheckpointGantrySpec {
  const P = 160; // High-DPI bake scale: 160 px per meter
  const leftFlagCanvas = extractCleanFlagCanvas(checkpointGateImg, 'left');
  const rightFlagCanvas = extractCleanFlagCanvas(checkpointGateImg, 'right');

  // --- 1. REAR COLUMN LAYER (renders BEHIND bike & asphalt centerline) ---
  const rearW = 1.65;
  const rearH = 3.65;
  const rearCanvasW = Math.round(rearW * P);
  const rearCanvasH = Math.round(rearH * P);
  const { canvas: rearCanvas, ctx: rCtx } = createCanvas(rearCanvasW, rearCanvasH);

  const rearAnchorX = 0.64;
  const rearAnchorY = 0.945;
  const rPostX = rearCanvasW * rearAnchorX;
  const rBaseY = rearCanvasH * rearAnchorY;
  // Post spans exact 2.92m vertically from rear upper shoulder baseplate up to overhead truss top socket
  const rTopY = rBaseY - 2.92 * P;

  // Clean left checkered flag mounted behind upper-left post top (zero post-stub bleed!)
  rCtx.save();
  rCtx.drawImage(
    leftFlagCanvas,
    rPostX - 0.86 * P,
    rTopY - 0.44 * P,
    0.86 * P,
    0.80 * P
  );
  rCtx.restore();

  // Subtle atmospheric darkening on rear post so foreground & bike pop naturally
  drawSteelLatticePost(rCtx, rPostX, rTopY, rBaseY, 0.22 * P, 17, false);
  rCtx.save();
  rCtx.globalCompositeOperation = 'source-atop';
  rCtx.fillStyle = 'rgba(42, 24, 14, 0.14)';
  rCtx.fillRect(0, 0, rearCanvasW, rearCanvasH);
  rCtx.restore();

  // --- 2. FRONT COLUMN + ANGLED 3/4 OVERHEAD TRUSS & SIGN (renders IN FRONT of bike) ---
  const frontW = 3.25;
  const frontH = 4.65;
  const frontCanvasW = Math.round(frontW * P);
  const frontCanvasH = Math.round(frontH * P);
  const { canvas: frontCanvas, ctx: fCtx } = createCanvas(frontCanvasW, frontCanvasH);

  const frontAnchorX = 0.72; // Front column baseplate at ~2.34m across 3.25m canvas
  const frontAnchorY = 0.955; // Baseplate rests cleanly in foreground lower dirt verge
  const fPostX = frontCanvasW * frontAnchorX;
  const fBaseY = frontCanvasH * frontAnchorY;

  // Near front post height = 3.95m (higher on screen than rear post top -> authentic 3/4 perspective!)
  const fTopY = fBaseY - 3.95 * P;
  // Far rear socket position relative to front anchor: Δx = -1.66m, Δy = -3.69m above front baseplate
  const rearSocketX = fPostX - 1.66 * P;
  const rearSocketY = fBaseY - 3.69 * P;
  const trussDepth = 0.36 * P;

  // Clean right checkered flag mounted at top-right of front tower (zero post-stub bleed!)
  fCtx.save();
  fCtx.drawImage(
    rightFlagCanvas,
    fPostX - 0.02 * P,
    fTopY - 0.48 * P,
    0.86 * P,
    0.80 * P
  );
  fCtx.restore();

  // Overhead 3/4 perspective steel truss spanning cleanly from rear tower socket to front tower top
  drawOverheadTrussBridge(fCtx, rearSocketX, rearSocketY, fPostX, fTopY, trussDepth);

  // Foreground steel column (drawn OVER truss right joint so post caps cleanly at top)
  drawSteelLatticePost(fCtx, fPostX, fTopY - 0.04 * P, fBaseY, 0.25 * P, 53, true);

  // Perspective-tilted dark-green "ثبت زمان / CHECKPOINT" board suspended high beneath overhead truss
  const bridgeMidX = (rearSocketX + fPostX) * 0.5;
  const bridgeMidY = (rearSocketY + fTopY) * 0.5 + trussDepth * 0.78;
  const skewSlope = (fTopY - rearSocketY) / Math.max(1, fPostX - rearSocketX);
  const signW = 1.48 * P;
  const signH = 0.66 * P;

  const { lampLeft, lampRight } = drawPerspectiveCheckpointSign(
    fCtx,
    bridgeMidX,
    bridgeMidY,
    signW,
    signH,
    skewSlope
  );

  const toLocalMeters = (px: number, py: number) => ({
    x: (px - fPostX) / P,
    y: (py - fBaseY) / P,
  });

  return {
    rearTexture: canvasToTexture(rearCanvas),
    rearWidthMeters: rearW,
    rearHeightMeters: rearH,
    rearAnchorX,
    rearAnchorY,
    frontTexture: canvasToTexture(frontCanvas),
    frontWidthMeters: frontW,
    frontHeightMeters: frontH,
    frontAnchorX,
    frontAnchorY,
    lampsLocalMeters: [
      toLocalMeters(lampLeft.x, lampLeft.y),
      toLocalMeters(lampRight.x, lampRight.y),
    ],
  };
}
