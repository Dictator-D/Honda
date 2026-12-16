#!/usr/bin/env node
/**
 * High-DPI Sprite Isolation & Cleanup Pipeline
 * Extracts pixel-clean, anti-aliased, transparent PNG assets from the 4 exact attached images:
 * 1. Standalone Chrome Honda Speedometer -> removes white background AND cleanly removes/inpaints
 *    the baked-in orange needle so ONLY our live rotating needle renders at runtime.
 * 2. Five-Element Control Sheet -> isolates ONLY the 4 primary circular controls (Gas, Brake,
 *    Lean-Back, Lean-Forward) and explicitly excludes the Foot Brake pedal & faint top labels.
 * 3. Dark Blueprint Pickups Sheet -> isolates ONLY fuel jerrycan, gold coins, coin stack,
 *    repair toolbox, checkpoint gate, and stone distance marker (no cards, grid, or labels).
 * 4. Photorealistic Desert Sunset Finish Line -> isolates rear arch/banner/booth and foreground
 *    truss/tires/cones/sandbags/flags so the Honda physically rides right through the arch!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const AISTUDIO = path.join(ROOT, 'public/assets/aistudio');
const HUD_OUT = path.join(ROOT, 'public/assets/hud');
const WORLD_OUT = path.join(ROOT, 'public/assets/world');
const RIDER_OUT = path.join(ROOT, 'public/assets/rider');
const PREVIEW_OUT = path.join(ROOT, '.playwright-cli/sprite-check.png');
const PREVIEW_V2_OUT = path.join(ROOT, '.playwright-cli/sprite-check-v2.png');

const SRC_PICKUPS = path.join(AISTUDIO, '1797369068652_35b9c917.png'); // 2720x1530
const SRC_CONTROLS = path.join(AISTUDIO, '1797354808444_2da2b9fd.png'); // 2336x1752
const SRC_SPEEDO = path.join(AISTUDIO, '1797354815388_5f28b3af.png'); // 2048x2048
const SRC_FINISH = path.join(AISTUDIO, '1797353876251_99622f3e.png'); // 2720x1530
const SRC_SHEET_V2 = path.join(AISTUDIO, '1797404694697_c491f94e.png'); // 2720x1530
const SRC_COMP_V2 = path.join(AISTUDIO, '1797405037337_da789f00.png'); // 2720x1530

function decodeRgba(filePath, targetW, targetH, crop = null) {
  const vf = [];
  if (crop) {
    vf.push(`crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`);
  }
  if (targetW && targetH) {
    vf.push(`scale=${targetW}:${targetH}:flags=lanczos`);
  }
  const args = ['-v', 'error', '-i', filePath];
  if (vf.length > 0) {
    args.push('-vf', vf.join(','));
  }
  args.push('-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1');
  const buf = execFileSync('ffmpeg', args, { maxBuffer: 120 * 1024 * 1024 });
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function encodePng(rgba, w, h, outPath) {
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${w}x${h}`,
      '-i',
      'pipe:0',
      '-compression_level',
      '9',
      outPath,
    ],
    { input: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength) }
  );
}

function trimAndScaleRgba(rgba, w, h, pad = 6, maxSide = 0) {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rgba[(y * w + x) * 4 + 3] > 10) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) return { rgba, w, h };

  const x0 = Math.max(0, minX - pad);
  const y0 = Math.max(0, minY - pad);
  const x1 = Math.min(w - 1, maxX + pad);
  const y1 = Math.min(h - 1, maxY + pad);
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const cropped = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const srcOff = ((y0 + y) * w + x0) * 4;
    const dstOff = y * cw * 4;
    cropped.set(rgba.subarray(srcOff, srcOff + cw * 4), dstOff);
  }

  if (maxSide > 0 && Math.max(cw, ch) > maxSide) {
    const scale = maxSide / Math.max(cw, ch);
    const nw = Math.max(16, Math.round(cw * scale));
    const nh = Math.max(16, Math.round(ch * scale));
    const scaledBuf = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        '-s',
        `${cw}x${ch}`,
        '-i',
        'pipe:0',
        '-vf',
        `scale=${nw}:${nh}:flags=lanczos`,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        'pipe:1',
      ],
      {
        input: Buffer.from(cropped.buffer, cropped.byteOffset, cropped.byteLength),
        maxBuffer: 60 * 1024 * 1024,
      }
    );
    return {
      rgba: new Uint8Array(scaledBuf.buffer, scaledBuf.byteOffset, scaledBuf.byteLength),
      w: nw,
      h: nh,
      cropX: x0,
      cropY: y0,
      cropW: cw,
      cropH: ch,
    };
  }
  return { rgba: cropped, w: cw, h: ch, cropX: x0, cropY: y0, cropW: cw, cropH: ch };
}

/**
 * Flood-fill removes outer white/near-white background + smooth anti-aliased fringe un-premultiply
 * so circular metallic controls and chrome bezels have ZERO white halos on dark sunset backdrops.
 */
function removeWhiteBg(rgba, w, h, extraSeeds = []) {
  const visited = new Uint8Array(w * h);
  const bgMask = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const isBg = (idx) => {
    const o = idx * 4;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    const lum = r * 0.299 + g * 0.587 + b * 0.114;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return lum >= 214 && chroma <= 30;
  };

  const seed = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const idx = y * w + x;
    if (!visited[idx] && isBg(idx)) {
      visited[idx] = 1;
      bgMask[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    seed(x, 0);
    seed(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    seed(0, y);
    seed(w - 1, y);
  }
  for (const [sx, sy] of extraSeeds) {
    seed(sx, sy);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) seed(x - 1, y);
    if (x + 1 < w) seed(x + 1, y);
    if (y > 0) seed(x, y - 1);
    if (y + 1 < h) seed(x, y + 1);
  }

  // Zero out confirmed background
  for (let i = 0; i < w * h; i++) {
    if (bgMask[i]) {
      rgba[i * 4 + 3] = 0;
    }
  }

  // Aggressive 3-pass anti-aliased fringe & white-halo removal on outer boundary pixels
  // so chrome bezels, rubber grips, and circular button rims blend seamlessly over sunset terrain
  for (let pass = 0; pass < 3; pass++) {
    const edgeIdx = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (rgba[idx * 4 + 3] === 0) continue;
        const adjZero =
          rgba[(idx - 1) * 4 + 3] < 40 ||
          rgba[(idx + 1) * 4 + 3] < 40 ||
          rgba[(idx - w) * 4 + 3] < 40 ||
          rgba[(idx + w) * 4 + 3] < 40;
        if (adjZero) {
          edgeIdx.push(idx);
        }
      }
    }
    for (const idx of edgeIdx) {
      const o = idx * 4;
      const r = rgba[o];
      const g = rgba[o + 1];
      const b = rgba[o + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      // Erase very bright neutral white fringe immediately on first pass
      if (pass === 0 && lum > 198 && chroma < 32) {
        rgba[o + 3] = 0;
        continue;
      }
      if (lum > 142 && chroma < 38) {
        const alphaFrac = Math.max(0, Math.min(1, (224 - lum) / 88));
        rgba[o + 3] = Math.round(rgba[o + 3] * alphaFrac);
        if (alphaFrac > 0.06 && alphaFrac < 0.98) {
          // Un-premultiply white halo contamination from semi-transparent rim pixels
          const nr = (r - 252 * (1 - alphaFrac)) / alphaFrac;
          const ng = (g - 252 * (1 - alphaFrac)) / alphaFrac;
          const nb = (b - 252 * (1 - alphaFrac)) / alphaFrac;
          rgba[o] = Math.max(0, Math.min(255, Math.round(nr)));
          rgba[o + 1] = Math.max(0, Math.min(255, Math.round(ng)));
          rgba[o + 2] = Math.max(0, Math.min(255, Math.round(nb)));
        }
      }
    }
  }
}

/**
 * 1. ISOLATE STANDALONE HONDA SPEEDOMETER + CLEANLY ERASE & RECONSTRUCT UNDER BAKED-IN ORANGE NEEDLE!
 */
function processSpeedometer() {
  const S = 1024;
  const rgba = decodeRgba(SRC_SPEEDO, S, S);

  // Zero out corner watermark artifact in bottom-right before trimming so the dial trims symmetrically!
  for (let y = Math.round(S * 0.88); y < S; y++) {
    for (let x = Math.round(S * 0.88); x < S; x++) {
      rgba[(y * S + x) * 4 + 3] = 0;
    }
  }

  // Also seed inside the two bottom mounting lug holes
  removeWhiteBg(rgba, S, S, [
    [Math.round(S * 0.308), Math.round(S * 0.812)],
    [Math.round(S * 0.692), Math.round(S * 0.812)],
  ]);

  const cx = S * 0.5;
  const cy = S * 0.498;
  const capRadius = S * 0.032; // Tighter cap radius so zero orange sliver remains around the hub
  const innerGlassR = S * 0.245;

  // Baked-in needle axis: goes from tip (0.440*S, 0.310*S) through center (0.500*S, 0.498*S) to tail (0.520*S, 0.562*S)
  const tx = S * 0.440;
  const ty = S * 0.310;
  const bx = S * 0.522;
  const by = S * 0.568;
  const segDx = bx - tx;
  const segDy = by - ty;
  const segLenSq = segDx * segDx + segDy * segDy;

  const distToNeedleAxis = (x, y) => {
    const t = Math.max(0, Math.min(1, ((x - tx) * segDx + (y - ty) * segDy) / segLenSq));
    const px = tx + t * segDx;
    const py = ty + t * segDy;
    return { dist: Math.hypot(x - px, y - py), t };
  };

  // Mask EVERY pixel along the baked-in needle blade + its dark cast shadow slightly to the right
  const mask = new Uint8Array(S * S);
  for (let y = Math.round(S * 0.28); y < Math.round(S * 0.60); y++) {
    for (let x = Math.round(S * 0.41); x < Math.round(S * 0.56); x++) {
      const distCenter = Math.hypot(x - cx, y - cy);
      if (distCenter <= capRadius * 0.88 || distCenter > innerGlassR) continue;
      const o = (y * S + x) * 4;
      const r = rgba[o];
      const g = rgba[o + 1];
      const b = rgba[o + 2];
      const isOrange = r > 110 && r - g > 22 && r - b > 28;
      const { dist, t } = distToNeedleAxis(x, y);
      // Needle width tapers from 6px at tip to 12px near hub; shadow extends ~10px to the right
      const halfW = 6 + t * 6.5;
      const inShadow = distToNeedleAxis(x - 7, y - 2).dist < halfW * 0.92;
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      if (isOrange || dist < halfW || (inShadow && lum < 82)) {
        mask[y * S + x] = 1;
      }
    }
  }

  // Smooth horizontal reconstruction from clean non-masked pixels outside the needle corridor
  const orig = new Uint8Array(rgba);
  for (let y = Math.round(S * 0.28); y < Math.round(S * 0.60); y++) {
    for (let x = Math.round(S * 0.41); x < Math.round(S * 0.56); x++) {
      const idx = y * S + x;
      if (!mask[idx]) continue;

      let lx = x - 1;
      while (lx > Math.round(S * 0.36) && mask[y * S + lx]) lx--;
      let rx = x + 1;
      while (rx < Math.round(S * 0.60) && mask[y * S + rx]) rx++;

      const slx = Math.max(0, lx - 3);
      const srx = Math.min(S - 1, rx + 3);
      const dL = Math.max(1, x - lx);
      const dR = Math.max(1, rx - x);
      const wL = dR / (dL + dR);
      const wR = dL / (dL + dR);

      const oL = (y * S + slx) * 4;
      const oR = (y * S + srx) * 4;
      const o = idx * 4;

      rgba[o] = Math.round(orig[oL] * wL + orig[oR] * wR);
      rgba[o + 1] = Math.round(orig[oL + 1] * wL + orig[oR + 1] * wR);
      rgba[o + 2] = Math.round(orig[oL + 2] * wL + orig[oR + 2] * wR);
    }
  }

  // Restore clean mint-white inner scale arc where the needle crossed
  const arcR = S * 0.1525;
  for (let y = Math.round(S * 0.34); y < Math.round(S * 0.385); y++) {
    for (let x = Math.round(S * 0.435); x < Math.round(S * 0.495); x++) {
      if (!mask[y * S + x]) continue;
      const r = Math.hypot(x - cx, y - cy);
      const dArc = Math.abs(r - arcR);
      if (dArc < 2.2) {
        const blend = Math.max(0, 1 - dArc / 2.2);
        const o = (y * S + x) * 4;
        rgba[o] = Math.round(rgba[o] * (1 - blend) + 194 * blend);
        rgba[o + 1] = Math.round(rgba[o + 1] * (1 - blend) + 214 * blend);
        rgba[o + 2] = Math.round(rgba[o + 2] * (1 - blend) + 198 * blend);
      }
    }
  }

  // Cleanly refinish the matte black center pivot cap with subtle upper-left lighting bevel
  const capOutR = S * 0.036;
  for (let y = Math.round(cy - capOutR - 3); y <= Math.round(cy + capOutR + 3); y++) {
    for (let x = Math.round(cx - capOutR - 3); x <= Math.round(cx + capOutR + 3); x++) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d <= capOutR + 1.5) {
        const aa = Math.max(0, Math.min(1, (capOutR + 1.2 - d) / 1.8));
        const light = Math.max(-1, Math.min(1, (-dx * 0.6 - dy * 0.8) / capOutR));
        const base = Math.round(34 + light * 16 + (d > capOutR * 0.8 ? -8 : 0));
        const o = (y * S + x) * 4;
        rgba[o] = Math.round(rgba[o] * (1 - aa) + base * aa);
        rgba[o + 1] = Math.round(rgba[o + 1] * (1 - aa) + (base + 1) * aa);
        rgba[o + 2] = Math.round(rgba[o + 2] * (1 - aa) + (base + 2) * aa);
      }
    }
  }

  const res = trimAndScaleRgba(rgba, S, S, 8, 512);
  const hubNx = ((cx - res.cropX) / res.cropW).toFixed(4);
  const hubNy = ((cy - res.cropY) / res.cropH).toFixed(4);
  const odoNy = ((S * 0.618 - res.cropY) / res.cropH).toFixed(4);
  const lampNx = ((S * 0.498 - res.cropX) / res.cropW).toFixed(4);
  const lampNy = ((S * 0.694 - res.cropY) / res.cropH).toFixed(4);
  encodePng(res.rgba, res.w, res.h, path.join(HUD_OUT, 'speedometer-dial.png'));
  console.log(
    `[Sprite] speedometer-dial.png (${res.w}x${res.h}) hub=(${hubNx},${hubNy}) odoY=${odoNy} lamp=(${lampNx},${lampNy})`
  );
  return res;
}

/**
 * 2. ISOLATE ONLY THE 4 PRIMARY CIRCULAR CONTROLS FROM THE FIVE-ELEMENT SHEET
 *    (EXPLICITLY EXCLUDING THE BOTTOM-RIGHT FOOT BRAKE PEDAL & FAINT TOP TEXT!)
 */
function processControlButtons() {
  const W = 2336;
  const H = 1752;
  const specs = [
    { name: 'btn-throttle.png', x: 0.04, y: 0.132, w: 0.43, h: 0.39, maxSide: 340 },
    { name: 'btn-brake.png', x: 0.495, y: 0.125, w: 0.465, h: 0.40, maxSide: 340 },
    { name: 'btn-lean-back.png', x: 0.06, y: 0.628, w: 0.275, h: 0.335, maxSide: 280 },
    { name: 'btn-lean-forward.png', x: 0.36, y: 0.628, w: 0.275, h: 0.335, maxSide: 280 },
  ];

  const out = {};
  for (const s of specs) {
    const cx = Math.round(W * s.x);
    const cy = Math.round(H * s.y);
    const cw = Math.round(W * s.w);
    const ch = Math.round(H * s.h);
    const rgba = decodeRgba(SRC_CONTROLS, cw, ch, { x: cx, y: cy, w: cw, h: ch });
    removeWhiteBg(rgba, cw, ch);
    const res = trimAndScaleRgba(rgba, cw, ch, 6, s.maxSide);
    encodePng(res.rgba, res.w, res.h, path.join(HUD_OUT, s.name));
    console.log(`[Sprite] ${s.name} (${res.w}x${res.h})`);
    out[s.name] = res;
  }
  return out;
}

function removeDarkBlueprintBg(rgba, w, h, opts = {}) {
  const { distHard = 26, distSoft = 52, keepWarmGlow = false } = opts;
  const samples = [
    [3, 3],
    [w - 4, 3],
    [3, h - 4],
    [w - 4, h - 4],
  ];
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  for (const [sx, sy] of samples) {
    const o = (sy * w + sx) * 4;
    bgR += rgba[o];
    bgG += rgba[o + 1];
    bgB += rgba[o + 2];
  }
  bgR /= samples.length;
  bgG /= samples.length;
  bgB /= samples.length;

  const colorDist = (idx) => {
    const o = idx * 4;
    const dr = rgba[o] - bgR;
    const dg = rgba[o + 1] - bgG;
    const db = rgba[o + 2] - bgB;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };

  const visited = new Uint8Array(w * h);
  const bg = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const canEnter = (idx) => {
    const d = colorDist(idx);
    if (d <= distHard) return true;
    if (keepWarmGlow && d <= distSoft) {
      const o = idx * 4;
      const lum = rgba[o] * 0.299 + rgba[o + 1] * 0.587 + rgba[o + 2] * 0.114;
      return lum < 96;
    }
    return false;
  };

  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const idx = y * w + x;
    if (!visited[idx] && canEnter(idx)) {
      visited[idx] = 1;
      bg[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) push(x - 1, y);
    if (x + 1 < w) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y + 1 < h) push(x, y + 1);
  }

  for (let i = 0; i < w * h; i++) {
    if (!bg[i]) continue;
    const d = colorDist(i);
    if (d <= distHard * 0.85) {
      rgba[i * 4 + 3] = 0;
    } else if (keepWarmGlow && d < distSoft) {
      const t = (d - distHard * 0.85) / (distSoft - distHard * 0.85);
      rgba[i * 4 + 3] = Math.round(255 * Math.pow(Math.max(0, Math.min(1, t)), 1.6));
    } else {
      rgba[i * 4 + 3] = 0;
    }
  }

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (rgba[idx * 4 + 3] < 200) continue;
      const adjZero =
        rgba[(idx - 1) * 4 + 3] === 0 ||
        rgba[(idx + 1) * 4 + 3] === 0 ||
        rgba[(idx - w) * 4 + 3] === 0 ||
        rgba[(idx + w) * 4 + 3] === 0;
      if (adjZero) {
        const d = colorDist(idx);
        if (d < distSoft) {
          const frac = Math.max(0.15, Math.min(1, (d - distHard * 0.7) / (distSoft - distHard * 0.7)));
          rgba[idx * 4 + 3] = Math.round(255 * frac);
        }
      }
    }
  }
}

function processPickupsSheet() {
  const W = 2720;
  const H = 1530;
  const specs = [
    { name: 'pickup-fuel.png', x: 0.140, y: 0.242, w: 0.104, h: 0.205, maxSide: 220, keepWarmGlow: true, distHard: 24, distSoft: 62 },
    { name: 'pickup-coin-1.png', x: 0.344, y: 0.220, w: 0.068, h: 0.112, maxSide: 140, keepWarmGlow: true, distHard: 24, distSoft: 54 },
    { name: 'pickup-coin-2.png', x: 0.278, y: 0.224, w: 0.062, h: 0.105, maxSide: 140, keepWarmGlow: false, distHard: 26, distSoft: 48 },
    { name: 'pickup-coin-stack.png', x: 0.276, y: 0.365, w: 0.064, h: 0.095, maxSide: 160, keepWarmGlow: false, distHard: 26, distSoft: 48 },
    { name: 'pickup-toolbox.png', x: 0.638, y: 0.258, w: 0.096, h: 0.168, maxSide: 210, keepWarmGlow: false, distHard: 24, distSoft: 46 },
    { name: 'checkpoint-gate.png', x: 0.553, y: 0.630, w: 0.174, h: 0.272, maxSide: 420, keepWarmGlow: true, distHard: 25, distSoft: 54 },
    { name: 'stone-marker.png', x: 0.838, y: 0.748, w: 0.100, h: 0.152, maxSide: 200, keepWarmGlow: false, distHard: 24, distSoft: 46 },
  ];

  const out = {};
  for (const s of specs) {
    const cx = Math.round(W * s.x);
    const cy = Math.round(H * s.y);
    const cw = Math.round(W * s.w);
    const ch = Math.round(H * s.h);
    const rgba = decodeRgba(SRC_PICKUPS, cw, ch, { x: cx, y: cy, w: cw, h: ch });
    removeDarkBlueprintBg(rgba, cw, ch, s);
    const res = trimAndScaleRgba(rgba, cw, ch, 4, s.maxSide);
    encodePng(res.rgba, res.w, res.h, path.join(WORLD_OUT, s.name));
    console.log(`[Sprite] ${s.name} (${res.w}x${res.h})`);
    out[s.name] = res;
  }
  return out;
}

/**
 * 4. ISOLATE PHOTOREALISTIC DESERT SUNSET FINISH LINE INTO TWO DEPTH LAYERS
 *    Cleanly removes all sky & desert mesa cliffs while preserving the two waving Iranian flags
 *    (all 3 stripes: green, white+emblem, red!), weathered steel truss canopy, canvas roof,
 *    "خط پایان / پایان مرحله" banner, guard booths, checkered side banners, tires, cones & sandbags!
 */
function processFinishLine() {
  const W = 2720;
  const H = 1530;
  // Crop tightly around the Finish Line architecture (`x: 65.5%..100%, y: 17.5%..94%`)
  const rx = Math.round(W * 0.655);
  const ry = Math.round(H * 0.175);
  const rw = W - rx;
  const rh = Math.round(H * 0.765);

  const raw = decodeRgba(SRC_FINISH, rw, rh, { x: rx, y: ry, w: rw, h: rh });
  const rear = new Uint8Array(rw * rh * 4);
  const front = new Uint8Array(rw * rh * 4);

  // Structural silhouettes measured precisely on SRC_FINISH (nx = 0..1 across x:[0.655..1.0], ny = 0..1 across y:[0.175..0.94])
  for (let y = 0; y < rh; y++) {
    const ny = y / rh;
    for (let x = 0; x < rw; x++) {
      const nx = x / rw;
      const o = (y * rw + x) * 4;
      const r = raw[o];
      const g = raw[o + 1];
      const b = raw[o + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const warmOchre = r - b;

      // Classify exact structural components of the Finish Line arch
      // 1. Rear waving Iranian flag + pole (strictly flag stripes + dark pole)
      const inRearFlagPole = nx >= 0.180 && nx <= 0.193 && ny >= 0.172 && ny <= 0.405 && lum < 126;
      const inRearFlagCloth =
        nx >= 0.188 &&
        nx <= 0.326 &&
        ny >= 0.184 &&
        ny <= 0.280 &&
        (g > r + 8 || (r > g + 30 && lum < 165) || (lum > 135 && warmOchre < 56));

      // 2. Front tall waving Iranian flag + pole
      const inFrontFlagPole = nx >= 0.686 && nx <= 0.701 && ny >= 0.008 && ny <= 0.345 && lum < 126;
      const inFrontFlagCloth =
        nx >= 0.694 &&
        nx <= 0.905 &&
        ny >= 0.028 &&
        ny <= 0.180 &&
        (g > r + 6 || (r > g + 30 && lum < 165) || (lum > 135 && warmOchre < 56));

      // 3. Curved canvas canopy roof + overhead metal truss arch (clean arched silhouette, zero stray tabs)
      const roofArchY = 0.246 + Math.pow((nx - 0.50) / 0.38, 2) * 0.145;
      const canopyBottomY = nx < 0.62 ? 0.425 : 0.422;
      const inCanopyArch =
        nx >= 0.172 &&
        nx <= 0.945 &&
        ny >= roofArchY &&
        ny <= canopyBottomY &&
        !(nx > 0.72 && ny < 0.262) &&
        !(nx > 0.72 && ny > 0.414 && lum > 155);

      // 4. Hanging Persian "خط پایان / پایان مرحله" banner (clean tilted quad)
      const bannerTopY = 0.405 - (nx - 0.224) * 0.115;
      const bannerBotY = 0.504 - (nx - 0.224) * 0.015;
      const inMainBanner =
        nx >= 0.224 &&
        nx <= 0.596 &&
        ny >= bannerTopY &&
        ny <= bannerBotY;

      // 5. Rear left steel truss pillar + far checkered banner (strictly metal lattice + checkered cloth, ZERO brown mesa rock left of pillar!)
      const isWarmRock = warmOchre > 24 && r > 96 && g > 64 && lum > 82;
      const inRearPillar =
        ((nx >= 0.168 && nx <= 0.244 && ny >= 0.375 && ny <= 0.768 && !isWarmRock) ||
          (nx >= 0.146 && nx <= 0.174 && ny >= 0.466 && ny <= 0.626 && (lum < 95 || (lum > 145 && warmOchre < 54))));

      // 6. Front right steel truss pillar + hanging checkered side banner (key out brown mesa/sky gaps inside lattice!)
      const inFrontCheckeredBanner =
        nx >= 0.702 &&
        nx <= 0.802 &&
        ny >= 0.428 &&
        ny <= 0.692 &&
        (lum < 96 || (lum > 142 && warmOchre < 58));
      const inFrontPillar =
        inFrontCheckeredBanner ||
        (nx >= 0.630 &&
          nx <= 0.772 &&
          ny >= 0.335 &&
          ny <= 0.930 &&
          !isWarmRock &&
          !(nx < 0.642 && ny > 0.50 && lum > 110));

      // 7. Rear guard booth + raised striped barrier arm + back tires + rear sandbags (tight silhouette, zero background rock!)
      const inRearBooth =
        nx >= 0.272 &&
        nx <= 0.440 &&
        ny >= 0.598 &&
        ny <= 0.772 &&
        !(nx < 0.285 && ny < 0.635 && isWarmRock) &&
        !(nx > 0.426 && ny < 0.725 && isWarmRock);
      const inRearBarrierArm =
        nx >= 0.248 && nx <= 0.405 && ny >= 0.702 && ny <= 0.776 && (lum < 120 || r > 155 || (lum > 175 && warmOchre < 26));
      const inRearTiresLeft =
        nx >= 0.025 &&
        nx <= 0.172 &&
        ny >= 0.706 &&
        ny <= 0.774 &&
        lum < 98;
      const inRearSandbags =
        nx >= 0.436 &&
        nx <= 0.618 &&
        ny >= 0.712 &&
        ny <= 0.776 &&
        (lum < 118 || r - g > 28 || ny > 0.725);
      const inRearBoothAndTires =
        inRearBooth || inRearBarrierArm || inRearTiresLeft || inRearSandbags;

      // 8. Front right guard booth + sandbags (clean bevels)
      const inFrontBoothAndSandbags =
        (nx >= 0.795 && nx <= 0.998 && ny >= 0.645 && ny <= 0.945) ||
        (nx >= 0.715 && nx <= 0.998 && ny >= 0.855 && ny <= 0.952 && lum < 150);

      // 9. Foreground stacked black rubber tires + orange traffic cone (ZERO asphalt road slab above the tires!)
      const inFrontOrangeCone =
        nx >= 0.032 &&
        nx <= 0.092 &&
        ny >= 0.862 &&
        ny <= 0.952 &&
        // Cone triangle silhouette: narrower at top, wider at base
        Math.abs(nx - 0.062) <= 0.008 + Math.max(0, ny - 0.862) * 0.28 &&
        (r - g > 20 || (lum > 165 && warmOchre < 26) || lum < 92);
      const inFrontTireStack =
        nx >= 0.106 &&
        nx <= 0.654 &&
        ny >= 0.840 &&
        ny <= 0.948 &&
        // Tire stacks are dark charcoal rubber (lum < 118) — completely rejects light/mid-grey asphalt & white stripes!
        lum < 118 &&
        !(ny < 0.855 && nx < 0.42 && lum > 76);
      const inFrontTiresAndCone = inFrontOrangeCone || inFrontTireStack;

      const keepAny =
        inRearFlagPole ||
        inRearFlagCloth ||
        inFrontFlagPole ||
        inFrontFlagCloth ||
        inCanopyArch ||
        inMainBanner ||
        inRearPillar ||
        inFrontPillar ||
        inRearBoothAndTires ||
        inFrontBoothAndSandbags ||
        inFrontTiresAndCone;

      if (!keepAny) continue;

      let alpha = 255;
      // Soft feather along bottom ground edge so tires & sandbags ground naturally on the asphalt/earth
      if (ny > 0.922) {
        alpha = Math.round(255 * Math.max(0, (0.955 - ny) / 0.033));
      }
      if (nx < 0.04) {
        alpha = Math.round(alpha * Math.max(0, (nx - 0.022) / 0.018));
      }

      const isForeground =
        (inFrontFlagPole && !inCanopyArch) ||
        inFrontFlagCloth ||
        (inFrontPillar && (!inCanopyArch || ny >= 0.425)) ||
        inFrontBoothAndSandbags ||
        inFrontTiresAndCone;

      if (isForeground) {
        front[o] = r;
        front[o + 1] = g;
        front[o + 2] = b;
        front[o + 3] = alpha;
      } else {
        rear[o] = r;
        rear[o + 1] = g;
        rear[o + 2] = b;
        rear[o + 3] = alpha;
      }
    }
  }

  const outW = 680;
  const outH = Math.round((rh / rw) * outW);
  const scaleLayer = (layer) => {
    const buf = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        '-s',
        `${rw}x${rh}`,
        '-i',
        'pipe:0',
        '-vf',
        `scale=${outW}:${outH}:flags=lanczos`,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        'pipe:1',
      ],
      {
        input: Buffer.from(layer.buffer, layer.byteOffset, layer.byteLength),
        maxBuffer: 80 * 1024 * 1024,
      }
    );
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  };

  const rearScaled = scaleLayer(rear);
  const frontScaled = scaleLayer(front);
  encodePng(rearScaled, outW, outH, path.join(WORLD_OUT, 'finish-rear.png'));
  encodePng(frontScaled, outW, outH, path.join(WORLD_OUT, 'finish-front.png'));
  console.log(`[Sprite] finish-rear.png & finish-front.png (${outW}x${outH})`);
  return {
    rear: { rgba: rearScaled, w: outW, h: outH },
    front: { rgba: frontScaled, w: outW, h: outH },
  };
}

/**
 * Generates a single visual verification contact sheet on a warm sunset/checkerboard backdrop
 * so we can inspect EVERY isolated sprite in one `view_file` call!
 */
function buildPreviewSheet(items) {
  const W = 1280;
  const H = 820;
  const canvas = new Uint8Array(W * H * 4);
  // Checkerboard mid-tone dark slate/amber backdrop so BOTH white halos AND dark boxes stand out instantly!
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const chk = ((x >> 4) + (y >> 4)) & 1;
      const o = (y * W + x) * 4;
      canvas[o] = chk ? 56 : 74;
      canvas[o + 1] = chk ? 62 : 78;
      canvas[o + 2] = chk ? 70 : 86;
      canvas[o + 3] = 255;
    }
  }

  const blit = (src, dx, dy, maxW, maxH) => {
    const scale = Math.min(maxW / src.w, maxH / src.h, 1);
    const dw = Math.max(1, Math.round(src.w * scale));
    const dh = Math.max(1, Math.round(src.h * scale));
    const ox = dx + Math.floor((maxW - dw) / 2);
    const oy = dy + Math.floor((maxH - dh) / 2);
    for (let y = 0; y < dh; y++) {
      const sy = Math.min(src.h - 1, Math.floor(y / scale));
      for (let x = 0; x < dw; x++) {
        const sx = Math.min(src.w - 1, Math.floor(x / scale));
        const so = (sy * src.w + sx) * 4;
        const sa = src.rgba[so + 3] / 255;
        if (sa <= 0.005) continue;
        const tx = ox + x;
        const ty = oy + y;
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
        const to = (ty * W + tx) * 4;
        canvas[to] = Math.round(src.rgba[so] * sa + canvas[to] * (1 - sa));
        canvas[to + 1] = Math.round(src.rgba[so + 1] * sa + canvas[to + 1] * (1 - sa));
        canvas[to + 2] = Math.round(src.rgba[so + 2] * sa + canvas[to + 2] * (1 - sa));
      }
    }
  };

  // Row 1: Speedometer + 4 Controls
  blit(items.speedo, 16, 16, 260, 260);
  blit(items.controls['btn-throttle.png'], 296, 24, 220, 220);
  blit(items.controls['btn-brake.png'], 536, 24, 220, 220);
  blit(items.controls['btn-lean-back.png'], 776, 36, 200, 200);
  blit(items.controls['btn-lean-forward.png'], 996, 36, 200, 200);

  // Row 2: 7 Pickups & Checkpoint
  const pNames = [
    'pickup-fuel.png',
    'pickup-coin-1.png',
    'pickup-coin-2.png',
    'pickup-coin-stack.png',
    'pickup-toolbox.png',
    'checkpoint-gate.png',
    'stone-marker.png',
  ];
  pNames.forEach((n, idx) => {
    blit(items.pickups[n], 16 + idx * 176, 300, 166, 180);
  });

  // Row 3: Finish Rear & Finish Front side by side
  blit(items.finish.rear, 30, 500, 580, 300);
  blit(items.finish.front, 650, 500, 580, 300);

  encodePng(canvas, W, H, PREVIEW_OUT);
  console.log(`[Sprite] Preview contact sheet saved to ${PREVIEW_OUT}`);
}

/**
 * Local-vignette-aware dark blueprint remover for `1797404694697_c491f94e.png`:
 * - Bilinearly interpolates the 4 corner navy colors to adapt smoothly across the radial dark vignette.
 * - Flood-fills from all borders & optional interior seed holes (e.g. between legs, under arm, frame gaps).
 * - When `purgeInteriorNavyMesh` is enabled (for Chain-Link Fence diamond mesh & Security Cage iron bars),
 *   detects enclosed cool slate-navy background openings without eating warm/neutral silver wire or dark charcoal tires!
 * - Applies smooth 2-pass anti-halo edge feathering so sprites composite cleanly on bright sunset desert scenes.
 */
function removeLocalNavyBlueprintBg(rgba, w, h, opts = {}) {
  const {
    distHard = 24,
    distSoft = 42,
    extraSeeds = [],
    purgeInteriorNavyMesh = false,
  } = opts;

  const avgCorner = (x0, y0, x1, y1) => {
    let r = 0, g = 0, b = 0, c = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const o = (y * w + x) * 4;
        r += rgba[o];
        g += rgba[o + 1];
        b += rgba[o + 2];
        c++;
      }
    }
    return [r / c, g / c, b / c];
  };

  const cTL = avgCorner(2, 2, 7, 7);
  const cTR = avgCorner(w - 8, 2, w - 3, 7);
  const cBL = avgCorner(2, h - 8, 7, h - 3);
  const cBR = avgCorner(w - 8, h - 8, w - 3, h - 3);

  const localBgAt = (x, y) => {
    const u = x / Math.max(1, w - 1);
    const v = y / Math.max(1, h - 1);
    const br = (cTL[0] * (1 - u) + cTR[0] * u) * (1 - v) + (cBL[0] * (1 - u) + cBR[0] * u) * v;
    const bg = (cTL[1] * (1 - u) + cTR[1] * u) * (1 - v) + (cBL[1] * (1 - u) + cBR[1] * u) * v;
    const bb = (cTL[2] * (1 - u) + cTR[2] * u) * (1 - v) + (cBL[2] * (1 - u) + cBR[2] * u) * v;
    return [br, bg, bb];
  };

  const localDist = (idx) => {
    const x = idx % w;
    const y = (idx - x) / w;
    const [br, bg, bb] = localBgAt(x, y);
    const o = idx * 4;
    return Math.hypot(rgba[o] - br, rgba[o + 1] - bg, rgba[o + 2] - bb);
  };

  const isNavyPixel = (idx, strictDist) => {
    const o = idx * 4;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    const lum = r * 0.299 + g * 0.587 + b * 0.114;
    const d = localDist(idx);
    // Cool dark blueprint tone: blue exceeds red, low luminance
    return d <= strictDist && b >= r + 2 && lum < 68;
  };

  const visited = new Uint8Array(w * h);
  const bg = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const idx = y * w + x;
    if (!visited[idx] && localDist(idx) <= distHard) {
      visited[idx] = 1;
      bg[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }
  for (const [nx, ny] of extraSeeds) {
    push(Math.round(nx * (w - 1)), Math.round(ny * (h - 1)));
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) push(x - 1, y);
    if (x + 1 < w) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y + 1 < h) push(x, y + 1);
  }

  // Open wire grids (chain-link fence, security cage) also need enclosed diamond/bar holes removed cleanly
  if (purgeInteriorNavyMesh) {
    for (let i = 0; i < w * h; i++) {
      if (!bg[i] && isNavyPixel(i, distHard + 8)) {
        bg[i] = 1;
      }
    }
  }

  // Zero confirmed background
  for (let i = 0; i < w * h; i++) {
    if (bg[i]) {
      rgba[i * 4 + 3] = 0;
    }
  }

  // Clean 2-pass dark blueprint halo defringe on foreground borders
  for (let pass = 0; pass < 2; pass++) {
    const edgeIdx = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (rgba[idx * 4 + 3] < 30) continue;
        const adjZero =
          rgba[(idx - 1) * 4 + 3] < 40 ||
          rgba[(idx + 1) * 4 + 3] < 40 ||
          rgba[(idx - w) * 4 + 3] < 40 ||
          rgba[(idx + w) * 4 + 3] < 40;
        if (adjZero) edgeIdx.push(idx);
      }
    }
    for (const idx of edgeIdx) {
      const o = idx * 4;
      const d = localDist(idx);
      const r = rgba[o];
      const g = rgba[o + 1];
      const b = rgba[o + 2];
      const isCoolNavyFringe = b >= r + 2 && g >= r;
      if (d < distSoft && isCoolNavyFringe) {
        const frac = Math.max(0, Math.min(1, (d - distHard * 0.72) / (distSoft - distHard * 0.72)));
        rgba[o + 3] = Math.round(rgba[o + 3] * frac);
        if (rgba[o + 3] > 20 && rgba[o + 3] < 245) {
          // Gently neutralize cool blue halo tint on edges
          const targetLum = (r * 0.35 + g * 0.45 + b * 0.2);
          rgba[o + 2] = Math.min(b, Math.round(targetLum + 4));
        }
      }
    }
  }
}

/**
 * 5. ISOLATE ALL 5 CURLY-HAIRED RIDER POSES FROM MIDDLE ROW OF `1797404694697_c491f94e.png`
 *    (Victory Stand, Relaxed Lean, Riding Posture, Wheelie Stunt, Resting & Repair)
 */
function processRiderPosesV2() {
  const specs = [
    {
      name: 'pose-victory.png',
      crop: { x: 215, y: 758, w: 222, h: 274 },
      maxSide: 440,
      distHard: 24,
      distSoft: 44,
      purgeInteriorNavyMesh: true,
      extraSeeds: [[0.50, 0.72]],
    },
    {
      name: 'pose-relaxed.png',
      crop: { x: 632, y: 766, w: 392, h: 278 },
      maxSide: 540,
      distHard: 22,
      distSoft: 40,
      purgeInteriorNavyMesh: true,
      extraSeeds: [[0.52, 0.28], [0.22, 0.68]],
    },
    {
      name: 'pose-riding.png',
      crop: { x: 1118, y: 766, w: 486, h: 278 },
      maxSide: 560,
      distHard: 22,
      distSoft: 40,
      purgeInteriorNavyMesh: true,
      extraSeeds: [],
    },
    {
      name: 'pose-wheelie.png',
      crop: { x: 1698, y: 764, w: 382, h: 280 },
      maxSide: 540,
      distHard: 22,
      distSoft: 40,
      purgeInteriorNavyMesh: true,
      extraSeeds: [],
    },
    {
      name: 'pose-repair.png',
      crop: { x: 2248, y: 830, w: 284, h: 212 },
      maxSide: 440,
      distHard: 24,
      distSoft: 42,
      purgeInteriorNavyMesh: true,
      extraSeeds: [],
    },
  ];

  const out = {};
  for (const s of specs) {
    const rgba = decodeRgba(SRC_SHEET_V2, s.crop.w, s.crop.h, s.crop);
    removeLocalNavyBlueprintBg(rgba, s.crop.w, s.crop.h, s);
    // Cleanly trim any residual caption dots along very bottom edge (<14px tall detached islands)
    const clean = trimAndScaleRgba(rgba, s.crop.w, s.crop.h, 4, s.maxSide);
    encodePng(clean.rgba, clean.w, clean.h, path.join(RIDER_OUT, s.name));
    console.log(`[Sprite] ${s.name} (${clean.w}x${clean.h})`);
    out[s.name] = clean;
  }
  return out;
}

/**
 * 6. ISOLATE ALL 5 MODULAR FENCE, CAGE & CHECKPOINT PROPS FROM BOTTOM ROW OF `1797404694697_c491f94e.png`
 *    (Chain-Link Security Fence, Heavy Security Cage, Sandbag & Tire Barrier, Concrete Jersey Barrier, Stop/Checkpoint Sign)
 */
function processModularPropsV2() {
  const specs = [
    {
      name: 'prop-chainlink-fence.png',
      crop: { x: 126, y: 1222, w: 446, h: 162 },
      maxSide: 560,
      distHard: 22,
      distSoft: 40,
      purgeInteriorNavyMesh: true,
      extraSeeds: [],
    },
    {
      name: 'prop-security-cage.png',
      crop: { x: 700, y: 1236, w: 416, h: 148 },
      maxSide: 540,
      distHard: 22,
      distSoft: 40,
      purgeInteriorNavyMesh: true,
      extraSeeds: [],
    },
    {
      name: 'prop-sandbag-tire.png',
      crop: { x: 1268, y: 1236, w: 418, h: 150 },
      maxSide: 460,
      distHard: 24,
      distSoft: 44,
      purgeInteriorNavyMesh: true,
      extraSeeds: [],
    },
    {
      name: 'prop-jersey-barrier.png',
      crop: { x: 1840, y: 1252, w: 338, h: 132 },
      maxSide: 440,
      distHard: 24,
      distSoft: 44,
      purgeInteriorNavyMesh: false,
      extraSeeds: [],
    },
    {
      name: 'prop-stop-sign.png',
      crop: { x: 2376, y: 1216, w: 138, h: 168 },
      maxSide: 260,
      distHard: 24,
      distSoft: 42,
      purgeInteriorNavyMesh: false,
      extraSeeds: [],
    },
  ];

  const out = {};
  for (const s of specs) {
    const rgba = decodeRgba(SRC_SHEET_V2, s.crop.w, s.crop.h, s.crop);
    removeLocalNavyBlueprintBg(rgba, s.crop.w, s.crop.h, s);
    const res = trimAndScaleRgba(rgba, s.crop.w, s.crop.h, 4, s.maxSide);
    encodePng(res.rgba, res.w, res.h, path.join(WORLD_OUT, s.name));
    console.log(`[Sprite] ${s.name} (${res.w}x${res.h})`);
    out[s.name] = res;
  }
  return out;
}

/**
 * 7. EXTRACT LAYERED WIDE COVERED EDGE-TO-EDGE FINISH GATE COMPLEX FROM `1797405037337_da789f00.png`
 *    Splits cleanly into:
 *    - `finish-rear-wide.png`: rear steel truss, left vertical checkered banner, weathered guard booth + CCTV +
 *       raised striped barrier arm + sandbags + orange cone, corrugated/canvas interior ceiling + warm string lights,
 *       overhead timing gantry with glowing red/green lamps & "13" scoreboards (ZERO sky/mountain/grey fence boxes!).
 *    - `finish-front-wide.png`: crisp sky-keyed dual waving Iranian flags (short left + tall right), curved steel
 *       canopy arch & roof, massive "خط پایان / پایان مرحله" banner, front heavy weathered steel truss column +
 *       right vertical checkered banner + leaning loose tire.
 *    - `finish-roof-ext.png`: seamless horizontally feathered corrugated/canvas roof + string-lights extension tile
 *       so ultra-wide 21:9 screens extend seamlessly flush to the far right edge with ZERO gap!
 */
function processWideFinishGateV2() {
  const W = 2720;
  const H = 1530;
  const rx = 955;
  const ry = 115;
  const rw = W - rx; // 1765
  const rh = 1135;

  const raw = decodeRgba(SRC_COMP_V2, rw, rh, { x: rx, y: ry, w: rw, h: rh });
  const rear = new Uint8Array(rw * rh * 4);
  const front = new Uint8Array(rw * rh * 4);

  const inSolidRect = (ox, oy) => {
    // Main "خط پایان / پایان مرحله" banner + checkered end caps
    if (ox >= 1110 && ox <= 1558 && oy >= 425 && oy <= 650) {
      const top = 472 - (ox - 1110) * 0.105;
      const bot = 650 - (ox - 1110) * 0.068;
      if (oy >= top && oy <= bot) return true;
    }
    // Exterior corrugated + canvas roof canopy
    const roofTop =
      ox < 1765
        ? 304 + Math.pow((ox - 1765) / 760, 2) * 142
        : 304 + (ox - 1765) * 0.014;
    if (ox >= 1002 && oy >= roofTop && oy <= 448) return true;
    // Left vertical checkered banner
    if (ox >= 975 && ox <= 1030 && oy >= 642 && oy <= 838) return true;
    // Right vertical checkered banner
    if (ox >= 1765 && ox <= 1865 && oy >= 532 && oy <= 808) return true;
    // Guard booth concrete/metal cabin ONLY (excludes sky/mountain above roof & right!)
    if (ox >= 1155 && ox <= 1362 && oy >= 746 && oy <= 972) return true;
    // Guard booth CCTV cam + bracket
    if (ox >= 1158 && ox <= 1222 && oy >= 696 && oy <= 752) return true;
    // Guard booth orange pedestal + raised red/white arm
    if (ox >= 1106 && ox <= 1165 && oy >= 878 && oy <= 974) return true;
    // Sandbags + orange traffic cone cleanly sculpted beside booth
    if (ox >= 1362 && ox <= 1568 && oy >= 886 && oy <= 976) return true;
    // Overhead digital gantry timing displays + signal lamps (separate boxes so center sky gap clears cleanly)
    if (ox >= 1995 && ox <= 2395 && oy >= 570 && oy <= 618) return true;
    if (ox >= 1995 && ox <= 2165 && oy >= 605 && oy <= 708) return true;
    if (ox >= 2255 && ox <= 2385 && oy >= 605 && oy <= 708) return true;
    return false;
  };

  const visited = new Uint8Array(rw * rh);
  const skyMask = new Uint8Array(rw * rh);
  const queue = new Int32Array(rw * rh);
  let head = 0;
  let tail = 0;

  const isSkyOrHorizon = (idx) => {
    const px = idx % rw;
    const py = (idx - px) / rw;
    const ox = rx + px;
    const oy = ry + py;
    if (inSolidRect(ox, oy)) return false;

    const o = idx * 4;
    const r = raw[o];
    const g = raw[o + 1];
    const b = raw[o + 2];
    const lum = r * 0.299 + g * 0.587 + b * 0.114;
    const warmOchre = r - b;

    if (oy < 972) {
      // Remove top HUD edge sliver above right flag
      if (oy < 133 && ox >= 1740 && ox <= 2000) return true;

      // Flag stripes: strong saturated green (g > r + 8), deep crimson red (g < 126 && r > g + 46), or dark flagpole
      const isFlagGreen = g > r + 8 && lum < 175;
      const isFlagRed = r > g + 46 && g < 126 && b < 126 && r > 105;
      if (isFlagGreen || isFlagRed) return false;

      // Clean white/cream middle stripe inside waving Iranian flags vs warm golden-orange sunset sky outside
      const inLeftFlagBox = ox >= 1030 && ox <= 1192 && oy >= 278 && oy <= 406;
      const inRightFlagBox = ox >= 1742 && ox <= 1988 && oy >= 133 && oy <= 286;
      if (inLeftFlagBox || inRightFlagBox) {
        const isDarkPole = lum < 92 && ox < (inLeftFlagBox ? 1046 : 1762);
        if (isDarkPole) return false;
        const isFlagWhiteBand = inLeftFlagBox
          ? warmOchre < 64 && r - g < 44 && lum > 138
          : warmOchre < 44 && r - g < 26 && lum > 158;
        if (isFlagWhiteBand) return false;
        return true;
      }

      // Sunset sky & sunlit desert mountains behind pillars, booth, and gantry
      if (warmOchre > 20 && lum > 82) return true;
      if (lum > 140 && warmOchre > 12) return true;
      // Distant hazy twilight ridge left of rear pillar
      if (ox < 995 && oy < 720) return true;
    }
    return false;
  };

  const pushSky = (px, py) => {
    if (px < 0 || py < 0 || px >= rw || py >= rh) return;
    const idx = py * rw + px;
    if (!visited[idx] && isSkyOrHorizon(idx)) {
      visited[idx] = 1;
      skyMask[idx] = 1;
      queue[tail++] = idx;
    }
  };

  // Seed sky flood-fill along borders + flag corners + guard booth sky/mountain gaps + gantry openings
  for (let px = 0; px < rw; px++) pushSky(px, 0);
  for (let py = 0; py < Math.round(rh * 0.72); py++) pushSky(0, py);
  for (let py = 0; py < 210; py++) pushSky(rw - 1, py);
  for (const [sx, sy] of [
    [1045, 580],
    [1380, 680],
    [1590, 520],
    [1640, 465],
    [1720, 480],
    [1720, 650],
    [1720, 820],
    [1720, 1020],
    [1020, 470],
    [1070, 560],
    [1100, 720],
    [1440, 760],
    [1490, 840],
    [1890, 650],
    [2200, 740],
    [2550, 720],
    [1055, 290],
    [1180, 290],
    [1760, 128],
    [1975, 130],
  ]) {
    pushSky(sx - rx, sy - ry);
  }

  while (head < tail) {
    const idx = queue[head++];
    const px = idx % rw;
    const py = (idx - px) / rw;
    if (px > 0) pushSky(px - 1, py);
    if (px + 1 < rw) pushSky(px + 1, py);
    if (py > 0) pushSky(px, py - 1);
    if (py + 1 < rh) pushSky(px, py + 1);
  }

  // Purge enclosed sky/mountain openings inside roof truss web, rear-right booth gap & front pillar lattice
  for (let py = 0; py < rh; py++) {
    const oy = ry + py;
    if (oy >= 965) continue;
    for (let px = 0; px < rw; px++) {
      const ox = rx + px;
      if (inSolidRect(ox, oy)) continue;
      const idx = py * rw + px;
      if (skyMask[idx]) continue;

      const inTrussOrBehindBooth =
        (oy < 580 && ox >= 995 && ox <= 1765 && !(ox >= 1030 && ox <= 1192 && oy >= 278 && oy <= 430)) ||
        (ox >= 1675 && ox <= 1775 && oy >= 340 && oy <= 965) ||
        (ox >= 1865 && oy >= 420 && oy <= 770) ||
        (ox >= 1085 && ox <= 1605 && oy >= 640 && oy <= 920);
      if (!inTrussOrBehindBooth) continue;

      const o = idx * 4;
      const r = raw[o], g = raw[o + 1], b = raw[o + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const warmOchre = r - b;
      const isStringBulb = oy >= 475 && oy <= 620 && ox >= 1520 && lum > 218;
      if (!isStringBulb && warmOchre > 20 && lum > 84) {
        skyMask[idx] = 1;
      }
    }
  }

  // Paint Rear and Front layers cleanly
  for (let py = 0; py < rh; py++) {
    const oy = ry + py;
    for (let px = 0; px < rw; px++) {
      const ox = rx + px;
      const idx = py * rw + px;
      if (skyMask[idx]) continue;

      const o = idx * 4;
      const r = raw[o], g = raw[o + 1], b = raw[o + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;

      // 1. FRONT LAYER COMPONENTS
      const isLeftFlag = ox >= 1028 && ox <= 1192 && oy >= 278 && oy <= 462;
      const isRightFlag = ox >= 1740 && ox <= 1988 && oy >= 134 && oy <= 325;
      const isRoofExterior =
        ox >= 992 &&
        oy >= 298 &&
        oy <= 488 &&
        !(oy > 446 && ox > 1545);
      const isBanner = ox >= 1106 && ox <= 1562 && oy >= 422 && oy <= 655;
      const isFrontPillar =
        (ox >= 1666 && ox <= 1870 && oy >= 340 && oy <= 1228) ||
        (ox >= 1720 && ox <= 1848 && oy >= 1085 && oy <= 1228);

      if (isLeftFlag || isRightFlag || isRoofExterior || isBanner || isFrontPillar) {
        // Trim any tiny warm sky halo sliver on upper-right edge of right vertical checkered banner
        if (ox >= 1848 && oy >= 530 && oy <= 810 && r - b > 26 && lum > 95) continue;
        let a = 255;
        if (oy > 1212) {
          a = Math.round(255 * Math.max(0, (1232 - oy) / 20));
        }
        front[o] = r;
        front[o + 1] = g;
        front[o + 2] = b;
        front[o + 3] = a;
        continue;
      }

      // 2. REAR LAYER COMPONENTS
      const isRearLeftPillar = ox >= 968 && ox <= 1108 && oy >= 435 && oy <= 975;
      const isGuardBoothAndSandbags =
        ox >= 1096 && ox <= 1582 && oy >= 685 && oy <= 978;
      // Interior ceiling + glowing string lights cleanly from behind front pillar rightwards
      const isInteriorCeilingAndLights =
        ox >= 1780 && oy >= 438 && oy <= 616;
      // Overhead digital timing gantry stops cleanly above chain-link/cage zone (oy <= 740)
      const isInteriorGantry =
        ox >= 1868 && ox <= 2495 && oy >= 540 && oy <= 742;
      const isRearRightSteelFrame =
        ox >= 2410 && ox <= 2580 && oy >= 445 && oy <= 742 && lum < 110;

      if (
        isRearLeftPillar ||
        isGuardBoothAndSandbags ||
        isInteriorCeilingAndLights ||
        isInteriorGantry ||
        isRearRightSteelFrame
      ) {
        let a = 255;
        if (oy > 964) {
          a = Math.round(a * Math.max(0, (980 - oy) / 16));
        }
        rear[o] = r;
        rear[o + 1] = g;
        rear[o + 2] = b;
        rear[o + 3] = a;
      }
    }
  }

  const outW = 1040;
  const outH = Math.round((rh / rw) * outW);
  const scaleLayer = (layer, sw, sh, tw, th) => {
    const buf = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        '-s',
        `${sw}x${sh}`,
        '-i',
        'pipe:0',
        '-vf',
        `scale=${tw}:${th}:flags=lanczos`,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        'pipe:1',
      ],
      {
        input: Buffer.from(layer.buffer, layer.byteOffset, layer.byteLength),
        maxBuffer: 90 * 1024 * 1024,
      }
    );
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  };

  const rearScaled = scaleLayer(rear, rw, rh, outW, outH);
  const frontScaled = scaleLayer(front, rw, rh, outW, outH);
  encodePng(rearScaled, outW, outH, path.join(WORLD_OUT, 'finish-rear-wide.png'));
  encodePng(frontScaled, outW, outH, path.join(WORLD_OUT, 'finish-front-wide.png'));

  // 3. Seamless Roof + String Lights Rightward Extension Tile (`ox: 2050..2720, oy: 298..620`)
  const extX0 = 2050 - rx;
  const extW = rw - extX0;
  const extY0 = 298 - ry;
  const extH = 324;
  const extRaw = new Uint8Array(extW * extH * 4);
  for (let y = 0; y < extH; y++) {
    const sy = extY0 + y;
    for (let x = 0; x < extW; x++) {
      const sx = extX0 + x;
      const so = (sy * rw + sx) * 4;
      const doff = (y * extW + x) * 4;
      const frA = front[so + 3];
      const rrA = rear[so + 3];
      if (frA > 0) {
        extRaw[doff] = front[so];
        extRaw[doff + 1] = front[so + 1];
        extRaw[doff + 2] = front[so + 2];
        extRaw[doff + 3] = frA;
      } else if (rrA > 0) {
        extRaw[doff] = rear[so];
        extRaw[doff + 1] = rear[so + 1];
        extRaw[doff + 2] = rear[so + 2];
        extRaw[doff + 3] = rrA;
      }
      if (x < 18 && extRaw[doff + 3] > 0) {
        extRaw[doff + 3] = Math.round(extRaw[doff + 3] * (x / 18));
      }
    }
  }
  const extOutW = 420;
  const extOutH = Math.round((extH / extW) * extOutW);
  const extScaled = scaleLayer(extRaw, extW, extH, extOutW, extOutH);
  encodePng(extScaled, extOutW, extOutH, path.join(WORLD_OUT, 'finish-roof-ext.png'));

  console.log(
    `[Sprite] finish-rear-wide.png & finish-front-wide.png (${outW}x${outH}) + finish-roof-ext.png (${extOutW}x${extOutH})`
  );
  return {
    rearWide: { rgba: rearScaled, w: outW, h: outH },
    frontWide: { rgba: frontScaled, w: outW, h: outH },
    roofExt: { rgba: extScaled, w: extOutW, h: extOutH },
  };
}

/** Visual Contact Sheet V2 so we inspect ALL 5 Poses, ALL 5 Props, and BOTH Finish Gate Layers on checkerboard */
function buildPreviewSheetV2(poses, props, wideGate) {
  const W = 1400;
  const H = 960;
  const canvas = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const chk = ((x >> 4) + (y >> 4)) & 1;
      const o = (y * W + x) * 4;
      canvas[o] = chk ? 58 : 78;
      canvas[o + 1] = chk ? 64 : 84;
      canvas[o + 2] = chk ? 74 : 94;
      canvas[o + 3] = 255;
    }
  }

  const blit = (src, dx, dy, maxW, maxH) => {
    const scale = Math.min(maxW / src.w, maxH / src.h, 1);
    const dw = Math.max(1, Math.round(src.w * scale));
    const dh = Math.max(1, Math.round(src.h * scale));
    const ox = dx + Math.floor((maxW - dw) / 2);
    const oy = dy + Math.floor((maxH - dh) / 2);
    for (let y = 0; y < dh; y++) {
      const sy = Math.min(src.h - 1, Math.floor(y / scale));
      for (let x = 0; x < dw; x++) {
        const sx = Math.min(src.w - 1, Math.floor(x / scale));
        const so = (sy * src.w + sx) * 4;
        const sa = src.rgba[so + 3] / 255;
        if (sa <= 0.005) continue;
        const tx = ox + x;
        const ty = oy + y;
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
        const to = (ty * W + tx) * 4;
        canvas[to] = Math.round(src.rgba[so] * sa + canvas[to] * (1 - sa));
        canvas[to + 1] = Math.round(src.rgba[so + 1] * sa + canvas[to + 1] * (1 - sa));
        canvas[to + 2] = Math.round(src.rgba[so + 2] * sa + canvas[to + 2] * (1 - sa));
      }
    }
  };

  // Row 1: 5 Rider Poses
  const poseNames = [
    'pose-victory.png',
    'pose-relaxed.png',
    'pose-riding.png',
    'pose-wheelie.png',
    'pose-repair.png',
  ];
  poseNames.forEach((n, i) => blit(poses[n], 20 + i * 272, 18, 256, 220));

  // Row 2: 5 Modular Checkpoint & Fence Props
  const propNames = [
    'prop-chainlink-fence.png',
    'prop-security-cage.png',
    'prop-sandbag-tire.png',
    'prop-jersey-barrier.png',
    'prop-stop-sign.png',
  ];
  propNames.forEach((n, i) => blit(props[n], 20 + i * 272, 260, 256, 170));

  // Row 3: Wide Covered Finish Gate Rear + Front + Extension
  blit(wideGate.rearWide, 20, 460, 620, 470);
  blit(wideGate.frontWide, 660, 460, 620, 470);
  blit(wideGate.roofExt, 1280, 460, 110, 200);

  encodePng(canvas, W, H, PREVIEW_V2_OUT);
  console.log(`[Sprite] V2 Preview contact sheet saved to ${PREVIEW_V2_OUT}`);
}

async function main() {
  await fs.mkdir(HUD_OUT, { recursive: true });
  await fs.mkdir(WORLD_OUT, { recursive: true });
  await fs.mkdir(RIDER_OUT, { recursive: true });
  await fs.mkdir(path.dirname(PREVIEW_OUT), { recursive: true });

  const speedo = processSpeedometer();
  const controls = processControlButtons();
  const pickups = processPickupsSheet();
  const finish = processFinishLine();
  buildPreviewSheet({ speedo, controls, pickups, finish });

  const poses = processRiderPosesV2();
  const props = processModularPropsV2();
  const wideGate = processWideFinishGateV2();
  buildPreviewSheetV2(poses, props, wideGate);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
