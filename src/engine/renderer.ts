import {
  Application,
  Container,
  Graphics,
  Matrix,
  Mesh,
  MeshGeometry,
  Sprite,
  Text,
  TextStyle,
  Texture,
  TilingSprite,
} from 'pixi.js';
import {
  BikeAlignment,
  DEFAULT_ALIGNMENT,
  DEFAULT_RIDER_ALIGNMENT,
  RiderAlignment,
} from '../config/tuning';
import { BakedBikeAssets, BakedSpriteSpec, loadBikeAssets } from './bikeAssets';
import { CameraState } from './camera';
import { CrashOutcome, DetachableBikePart } from './crashCatalog';
import { BIKE_GEOMETRY, DustEvent, PhysicsSnapshot } from './physics';
import { CG125_ANCHORS, Vec2 } from './riderIK';
import {
  FINISH_X,
  START_X,
  TrackData,
  sampleTerrainHeight,
  sampleTerrainSlope,
} from './terrain';
import {
  WorldCheckpoint,
  WorldItemsSystem,
  WorldPickup,
  WorldPopupEvent,
} from './worldItems';

interface PooledDustParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
  life: number;
  color: number;
  baseAlpha: number;
}

interface PooledDebrisPart {
  active: boolean;
  part: DetachableBikePart;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  omega: number;
  age: number;
  life: number;
}

interface PooledSpark {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  colorStart: number;
  colorEnd: number;
}

interface PooledPopup {
  active: boolean;
  textObj: Text;
  x: number;
  y: number;
  vy: number;
  age: number;
  life: number;
}

interface PickupRenderNode {
  pickup: WorldPickup;
  sprite: Sprite;
  glow: Graphics | null;
  baseScaleX: number;
  baseScaleY: number;
}

interface CheckpointLampNode {
  pivot: Container;
  amberGlow: Graphics;
  greenGlow: Graphics;
}

interface CheckpointRenderNode {
  checkpoint: WorldCheckpoint;
  lamps: CheckpointLampNode[];
}

const MAX_DUST_PARTICLES = 128;
const MAX_DEBRIS_PARTS = 16;
const MAX_SPARKS = 64;
const MAX_POPUPS = 12;
const S = 100;

/** Subtle warm golden sunset light tint applied to bike & rider sprites so they blend naturally into the dusk sky */
const SUNSET_SPRITE_TINT = 0xfff0dc;
const CRASH_RIDER_TINT = 0xffcfc2;

function localToWorld(origin: Vec2, angle: number, lx: number, ly: number): Vec2 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: origin.x + lx * c - ly * s,
    y: origin.y + lx * s + ly * c,
  };
}

function createSizedSprite(spec: BakedSpriteSpec, tint?: number): Sprite {
  const sp = new Sprite(spec.texture);
  sp.anchor.set(spec.anchorX, spec.anchorY);
  sp.width = spec.widthMeters * S;
  sp.height = spec.heightMeters * S;
  if (tint !== undefined) {
    sp.tint = tint;
  }
  return sp;
}

function computeSlopeComp(pts: Vec2[], i: number): number {
  const prev = pts[Math.max(0, i - 1)];
  const next = pts[Math.min(pts.length - 1, i + 1)];
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-5) return 1;
  const cosSlope = Math.abs(dx / len);
  return 1 / Math.max(0.76, cosSlope);
}

/**
 * Builds a GPU UV-mapped triangle-strip Mesh hugging the exact Planck terrain curve.
 * - Uses exact arc-length `u` so textures never stretch or compress on steep slopes or jumps.
 * - Applies smooth slope-thickness compensation (`1 / max(0.76, cos(slope))`) while keeping X strictly
 *   monotonic so concave canyon pockets never self-intersect and ribbon thickness stays uniform on slopes.
 * - Clamps `v` slightly inside `[0.004, 0.996]` to prevent vertical bilinear wrap bleed on repeated textures.
 */
function buildCurvedTerrainRibbonMesh(
  pts: Vec2[],
  texture: Texture,
  topOffsetMeters: number,
  bottomOffsetMeters: number,
  metersPerTileU: number,
  compensateSlope = true
): Mesh<MeshGeometry> {
  const n = pts.length;
  const positions = new Float32Array(n * 2 * 2);
  const uvs = new Float32Array(n * 2 * 2);
  const indices = new Uint32Array((n - 1) * 6);

  let arcLen = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      arcLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    }
    const u = metersPerTileU > 0 ? arcLen / metersPerTileU : 0.5;
    const thicknessComp = compensateSlope ? computeSlopeComp(pts, i) : 1;

    const sx = pts[i].x * S;
    const sy = -pts[i].y * S;

    const topIdx = i * 2;
    const botIdx = topIdx + 1;

    positions[topIdx * 2] = sx;
    positions[topIdx * 2 + 1] = sy + topOffsetMeters * thicknessComp * S;
    uvs[topIdx * 2] = u;
    uvs[topIdx * 2 + 1] = 0.004;

    positions[botIdx * 2] = sx;
    positions[botIdx * 2 + 1] = sy + bottomOffsetMeters * thicknessComp * S;
    uvs[botIdx * 2] = u;
    uvs[botIdx * 2 + 1] = 0.996;

    if (i < n - 1) {
      const tri = i * 6;
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices[tri] = a;
      indices[tri + 1] = b;
      indices[tri + 2] = c;
      indices[tri + 3] = c;
      indices[tri + 4] = b;
      indices[tri + 5] = d;
    }
  }

  const geometry = new MeshGeometry({
    positions,
    uvs,
    indices,
  });

  return new Mesh({
    geometry,
    texture,
  });
}

const PART_LOCAL_ANCHORS: Record<DetachableBikePart, { lx: number; ly: number }> = {
  exhaust: { lx: -0.45, ly: -0.18 },
  front_fender: { lx: 0.62, ly: 0.14 },
  rear_fender: { lx: -0.78, ly: 0.14 },
  handlebar: { lx: 0.28, ly: 0.58 },
  headlight: { lx: 0.56, ly: 0.44 },
  side_panel: { lx: -0.18, ly: 0.04 },
  mirror: { lx: 0.22, ly: 0.72 },
};

/**
 * PixiJS v8 photorealistic sunset renderer:
 * - Seamless golden sunset mountain/sky backdrop spatially bridged to the terrain horizon via
 *   dynamic atmospheric foothill dust mist.
 * - Dead-center cracked asphalt road alignment with slope-aligned tire contact shadows.
 * - Seamless non-mirrored geological/excavation subsurface earth with compacted gravel top crust
 *   and smooth continuous depth shading.
 * - Photorealistic Honda CG 125 & rider with visual crash deformation ("مچاله شدن"), dent creases,
 *   buckled/detached wheels, physical bouncing debris parts, sparks, and true detached tumbling rider.
 */
export class MotorcycleRenderer {
  private app: Application | null = null;
  private containerEl: HTMLElement;
  private track: TrackData;
  private alignment: BikeAlignment;
  private riderAlignment: RiderAlignment;
  private destroyed = false;
  private initialized = false;

  private assets: BakedBikeAssets | null = null;

  // Scene layers (multi-layer seamless sunset sky + continuous mountain ridge + desert midground bridge)
  private bgSkySprite!: TilingSprite;
  private bgMountainsSprite!: TilingSprite;
  private sunHazeSprite!: Sprite;
  private hazeGraphics!: Graphics;
  private worldContainer!: Container;
  private terrainContainer!: Container;
  private terrainGraphics!: Graphics;
  private subBaseCrustMesh: Mesh<MeshGeometry> | null = null;
  private depthShadeMesh: Mesh<MeshGeometry> | null = null;
  private shoulderMesh: Mesh<MeshGeometry> | null = null;
  private asphaltMesh: Mesh<MeshGeometry> | null = null;
  private terrainOverlayGraphics!: Graphics;
  private markersContainer!: Container;
  private checkpointsBackContainer!: Container;
  private checkpointsFrontContainer!: Container;
  private finishBackContainer: Container | null = null;
  private garageBayBackContainer: Container | null = null;
  private worldPickupsContainer!: Container;
  private dustGraphics!: Graphics;
  private debrisGraphics!: Graphics;
  private bikeContainer!: Container;
  private garageBayFrontContainer: Container | null = null;
  private finishFrontContainer: Container | null = null;
  private popupsContainer!: Container;
  private damageOverlayGraphics!: Graphics;
  private headlightBeamGraphics!: Graphics;
  private headlightLit = true;

  // Interactive world item nodes
  private pickupNodes: PickupRenderNode[] = [];
  private checkpointNodes: CheckpointRenderNode[] = [];
  private worldAnimTime = 0;
  private repairShineTimer = 0;

  // Motorcycle & photorealistic rider sprites
  private rearShadowSprite!: Sprite;
  private frontShadowSprite!: Sprite;
  private riderCrashShadowSprite!: Sprite;
  private rearWheelSquashContainer!: Container;
  private frontWheelSquashContainer!: Container;
  private rearWheelSprite!: Sprite;
  private frontWheelSprite!: Sprite;
  private chassisSprite!: Sprite;
  private riderSprite!: Sprite;

  // Crash deformation state
  private activeCrashOutcome: CrashOutcome | null = null;
  private crumpleProgress = 0;

  // Pooled zero-GC buffers
  private particles: PooledDustParticle[] = [];
  private particleCursor = 0;
  private debrisParts: PooledDebrisPart[] = [];
  private sparks: PooledSpark[] = [];
  private sparkCursor = 0;
  private popups: PooledPopup[] = [];
  private popupCursor = 0;
  private exhaustTimer = 0;

  constructor(
    containerEl: HTMLElement,
    track: TrackData,
    initialAlignment: BikeAlignment = DEFAULT_ALIGNMENT,
    initialRiderAlignment: RiderAlignment = DEFAULT_RIDER_ALIGNMENT
  ) {
    this.containerEl = containerEl;
    this.track = track;
    this.alignment = { ...initialAlignment };
    this.riderAlignment = { ...initialRiderAlignment };

    for (let i = 0; i < MAX_DUST_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        radius: 0.06,
        age: 0,
        life: 0.45,
        color: 0xd9b382,
        baseAlpha: 0.35,
      });
    }
    for (let i = 0; i < MAX_DEBRIS_PARTS; i++) {
      this.debrisParts.push({
        active: false,
        part: 'mirror',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        angle: 0,
        omega: 0,
        age: 0,
        life: 3.5,
      });
    }
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparks.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        age: 0,
        life: 0.4,
        colorStart: 0xffe49e,
        colorEnd: 0xff7b1c,
      });
    }
  }

  public setAlignment(next: BikeAlignment): void {
    this.alignment = { ...next };
  }

  public setRiderAlignment(next: RiderAlignment): void {
    this.riderAlignment = { ...next };
  }

  public async init(): Promise<boolean> {
    if (this.destroyed) return false;

    const app = new Application();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    let loadedAssets: BakedBikeAssets | null = null;
    try {
      const [, assets] = await Promise.all([
        app.init({
          resizeTo: this.containerEl,
          background: 0x3b281c,
          antialias: true,
          resolution: dpr,
          autoDensity: true,
          powerPreference: 'high-performance',
        }),
        loadBikeAssets(),
      ]);
      loadedAssets = assets;
    } catch {
      try {
        app.destroy(true, { children: true });
      } catch {
        // ignore cleanup error if init failed before canvas creation
      }
      return false;
    }

    if (this.destroyed) {
      loadedAssets?.destroy();
      app.destroy(true, { children: true });
      return false;
    }

    this.app = app;
    this.assets = loadedAssets;

    const canvas = app.canvas;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.setAttribute('data-testid', 'game-canvas');

    this.containerEl.innerHTML = '';
    this.containerEl.appendChild(canvas);

    this.buildSceneGraph();

    // Warm up PixiJS v8 GPU textures before interactive reveal so zero upload stutter occurs on
    // first frame, crash, or Finish Gate approach
    try {
      const preparePlugin = (app.renderer as unknown as {
        prepare?: { upload?: (target: unknown) => Promise<void> };
      }).prepare;
      if (preparePlugin?.upload) {
        await preparePlugin.upload(this.app.stage);
      }
      this.app.render();
    } catch {
      // Safe fallback if prepare plugin isn't supported in headless context
    }

    this.initialized = true;
    return true;
  }

  public isReady(): boolean {
    return this.initialized && !this.destroyed && this.app !== null && this.assets !== null;
  }

  public getViewportSize(): { width: number; height: number } {
    if (this.app) {
      return { width: this.app.screen.width, height: this.app.screen.height };
    }
    const rect = this.containerEl.getBoundingClientRect();
    return {
      width: Math.max(320, rect.width),
      height: Math.max(200, rect.height),
    };
  }

  public resize(): void {
    if (this.app && !this.destroyed) {
      this.app.resize();
    }
  }

  private buildSceneGraph(): void {
    if (!this.app || !this.assets) return;

    const w = Math.max(320, this.app.screen.width);
    const h = Math.max(200, this.app.screen.height);

    this.bgSkySprite = new TilingSprite({
      texture: this.assets.bgSkySunset,
      width: w,
      height: h,
    });

    this.bgMountainsSprite = new TilingSprite({
      texture: this.assets.bgMountainsFar,
      width: w,
      height: Math.round(h * 0.72),
    });

    this.sunHazeSprite = new Sprite(this.assets.sunHazeTexture);
    this.sunHazeSprite.width = w;
    this.sunHazeSprite.height = h;
    this.hazeGraphics = new Graphics();

    this.worldContainer = new Container();
    this.terrainContainer = new Container();
    this.terrainGraphics = new Graphics();
    this.terrainOverlayGraphics = new Graphics();
    this.markersContainer = new Container();
    this.checkpointsBackContainer = new Container();
    this.checkpointsFrontContainer = new Container();
    this.worldPickupsContainer = new Container();
    this.dustGraphics = new Graphics();
    this.debrisGraphics = new Graphics();
    this.bikeContainer = new Container();
    this.popupsContainer = new Container();
    this.damageOverlayGraphics = new Graphics();

    this.app.stage.addChild(this.bgSkySprite);
    this.app.stage.addChild(this.bgMountainsSprite);
    this.app.stage.addChild(this.sunHazeSprite);
    this.app.stage.addChild(this.hazeGraphics);
    this.app.stage.addChild(this.worldContainer);

    this.buildPhotographicTerrain();
    this.buildGarageBaySprites(this.assets);
    this.buildFinishLineSprites(this.assets);
    this.buildDistanceMarkers();
    this.buildBikeAndRiderSprites(this.assets);
    this.buildPopupPool();

    // Strict 2.5D depth sandwich:
    // Terrain -> Carved Stone Markers -> Exterior Garage Bay Back (interior drums, kettle, concrete ramp) ->
    // Checkpoint Back -> Finish Back Layer -> World Pickups -> Dust -> Honda & Rider -> Sparks/Debris ->
    // Checkpoint Front -> Exterior Garage Bay Front (outer concrete doorframe pier & shutter hood) ->
    // Finish Front Layer -> Popups
    this.worldContainer.addChild(this.terrainContainer);
    this.worldContainer.addChild(this.markersContainer);
    if (this.garageBayBackContainer) {
      this.worldContainer.addChild(this.garageBayBackContainer);
    }
    this.worldContainer.addChild(this.checkpointsBackContainer);
    if (this.finishBackContainer) {
      this.worldContainer.addChild(this.finishBackContainer);
    }
    this.worldContainer.addChild(this.worldPickupsContainer);
    this.worldContainer.addChild(this.dustGraphics);
    this.worldContainer.addChild(this.bikeContainer);
    this.worldContainer.addChild(this.debrisGraphics);
    this.worldContainer.addChild(this.checkpointsFrontContainer);
    if (this.garageBayFrontContainer) {
      this.worldContainer.addChild(this.garageBayFrontContainer);
    }
    if (this.finishFrontContainer) {
      this.worldContainer.addChild(this.finishFrontContainer);
    }
    this.worldContainer.addChild(this.popupsContainer);
  }

  private buildGarageBaySprites(a: BakedBikeAssets): void {
    const bay = a.world.garageBay;
    const pts = this.track.points;
    const groundY = sampleTerrainHeight(pts, START_X);
    const posX = START_X * S;
    const posY = -(groundY + 0.04) * S;

    const backLayer = new Container();
    const backSp = new Sprite(bay.backTexture);
    backSp.anchor.set(bay.anchorX, bay.anchorY);
    backSp.width = bay.widthMeters * S;
    backSp.height = bay.heightMeters * S;
    backSp.position.set(posX, posY);
    backSp.tint = SUNSET_SPRITE_TINT;
    backLayer.addChild(backSp);

    const frontLayer = new Container();
    const frontSp = new Sprite(bay.frontTexture);
    frontSp.anchor.set(bay.anchorX, bay.anchorY);
    frontSp.width = bay.widthMeters * S;
    frontSp.height = bay.heightMeters * S;
    frontSp.position.set(posX, posY);
    frontSp.tint = SUNSET_SPRITE_TINT;
    frontLayer.addChild(frontSp);

    this.garageBayBackContainer = backLayer;
    this.garageBayFrontContainer = frontLayer;
  }

  /**
   * Builds the full wide covered edge-to-edge 300m Finish Gate complex & modular perimeter props
   * matching the reference composition 1:1 in strict 2.5D depth layers:
   * - Checkered finish line across the asphalt at x = 300m
   * - Approach background (`266m..298.8m`): Concrete Jersey barriers + Chain-Link fences + Stop Sign + rear tires
   * - Covered Finish Gate (`298.8m..346m`): split into `finishBackContainer` (rear pillar, guard booth,
   *   sandbags, interior string lights & overhead timing gantry, continuous rear chain-link/Jersey perimeter)
   *   and `finishFrontContainer` (dual Iranian flags, curved arch roof + seamless roof extension,
   *   "خط پایان / پایان مرحله" banner, front pillar, plus continuous foreground Heavy Security Cages
   *   seated atop Concrete Jersey Barriers & foreground tire stack extending flush past ultra-wide screens).
   */
  private buildFinishLineSprites(a: BakedBikeAssets): void {
    const pts = this.track.points;
    const finishX = FINISH_X;
    const farRightX = finishX + 46.0;
    const groundY = sampleTerrainHeight(pts, finishX);
    const slope = sampleTerrainSlope(pts, finishX);
    const w = a.world;

    // 1. Checkered finish stripe painted cleanly across the flat asphalt gate entrance (finishX..finishX+2.5m)
    const stripe = new Graphics();
    const cols = 5;
    const rows = 5;
    const cellW = 0.42 * S;
    const cellH = 0.108 * S;
    const startY = -0.26 * S;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const isLight = (r + c) % 2 === 0;
        stripe.rect((c - cols * 0.5) * cellW, startY + r * cellH, cellW, cellH);
        stripe.fill({ color: isLight ? 0xf6eedf : 0x1a1410, alpha: isLight ? 0.92 : 0.84 });
      }
    }
    stripe.position.set((finishX + 0.85) * S, -groundY * S);
    stripe.rotation = -slope;
    this.terrainContainer.addChild(stripe);

    const backLayer = new Container();
    const frontLayer = new Container();

    const addTiledRow = (
      parent: Container,
      tex: Texture,
      startX: number,
      endX: number,
      heightMeters: number,
      yOffsetAboveGround: number,
      overlapMeters = 0.05
    ) => {
      const aspect = tex.width / Math.max(1, tex.height);
      const tileW = heightMeters * aspect;
      const step = Math.max(0.4, tileW - overlapMeters);
      for (let x = startX; x < endX; x += step) {
        const gy = sampleTerrainHeight(pts, Math.min(endX, x + tileW * 0.5));
        const sp = new Sprite(tex);
        sp.anchor.set(0, 1);
        sp.width = tileW * S;
        sp.height = heightMeters * S;
        sp.position.set(x * S, -(gy + yOffsetAboveGround) * S);
        sp.tint = SUNSET_SPRITE_TINT;
        parent.addChild(sp);
      }
    };

    // 2. Approach Background (finishX-34 -> finishX-1.2): Jersey barriers + Chain-link fences + Stop sign + rear tires
    addTiledRow(backLayer, w.propJerseyBarrier, finishX - 34.0, finishX - 1.2, 0.62, 0.23, 0.06);
    addTiledRow(backLayer, w.propChainlinkFence, finishX - 34.0, finishX - 1.2, 1.06, 0.78, 0.08);

    const stopX = finishX - 5.5;
    const stopGy = sampleTerrainHeight(pts, stopX);
    const stopH = 1.48;
    const stopSp = new Sprite(w.propStopSign);
    stopSp.anchor.set(0.5, 0.97);
    stopSp.width = stopH * (w.propStopSign.width / Math.max(1, w.propStopSign.height)) * S;
    stopSp.height = stopH * S;
    stopSp.position.set(stopX * S, -(stopGy + 0.24) * S);
    stopSp.tint = SUNSET_SPRITE_TINT;
    backLayer.addChild(stopSp);

    const rearTireX = finishX - 2.4;
    const rearTireH = 0.68;
    const rearTireSp = new Sprite(w.propSandbagTire);
    rearTireSp.anchor.set(0.5, 0.95);
    rearTireSp.width = rearTireH * (w.propSandbagTire.width / Math.max(1, w.propSandbagTire.height)) * S;
    rearTireSp.height = rearTireH * S;
    rearTireSp.position.set(rearTireX * S, -(sampleTerrainHeight(pts, rearTireX) + 0.22) * S);
    rearTireSp.tint = SUNSET_SPRITE_TINT;
    backLayer.addChild(rearTireSp);

    // 3. Rear Perimeter Inside/Right of Finish Complex (finishX+1.2 -> farRightX flush past ultra-wide right edge)
    addTiledRow(backLayer, w.propJerseyBarrier, finishX + 1.2, farRightX, 0.62, 0.23, 0.06);
    addTiledRow(backLayer, w.propChainlinkFence, finishX + 1.2, farRightX, 1.06, 0.78, 0.08);

    // 4. Wide Covered Gate Background & Foreground Anchored at Exact FINISH_X Alignment
    const wideH = 6.95;
    const wideW = wideH * (w.finishRearWide.width / Math.max(1, w.finishRearWide.height));
    const anchorX = 0.155;
    const anchorY = 0.758;
    const gatePosY = -(groundY + 0.25) * S;

    const rearWide = new Sprite(w.finishRearWide);
    rearWide.anchor.set(anchorX, anchorY);
    rearWide.width = wideW * S;
    rearWide.height = wideH * S;
    rearWide.position.set(finishX * S, gatePosY);
    rearWide.tint = SUNSET_SPRITE_TINT;
    backLayer.addChild(rearWide);

    const frontWide = new Sprite(w.finishFrontWide);
    frontWide.anchor.set(anchorX, anchorY);
    frontWide.width = wideW * S;
    frontWide.height = wideH * S;
    frontWide.position.set(finishX * S, gatePosY);
    frontWide.tint = SUNSET_SPRITE_TINT;
    frontLayer.addChild(frontWide);

    // 5. Seamless Roof Canopy + String Lights Extension Continuing Flush Past Far-Right Screen Edge
    const gateRightEdgeX = finishX + (1 - anchorX) * wideW - 0.03;
    const roofExtTopY = groundY + 0.25 + (anchorY - 183 / 1135) * wideH;
    const roofExtH = (324 / 1135) * wideH;
    const roofExtW = roofExtH * (w.finishRoofExt.width / Math.max(1, w.finishRoofExt.height));
    const roofExtStep = Math.max(0.8, roofExtW - 0.04);
    let tileIdx = 0;
    for (let x = gateRightEdgeX; x < farRightX; x += roofExtStep) {
      const extSp = new Sprite(w.finishRoofExt);
      const mirror = tileIdx % 2 === 0;
      extSp.width = roofExtW * S;
      extSp.height = roofExtH * S;
      if (mirror) {
        extSp.anchor.set(1, 0);
        extSp.scale.x = -Math.abs(extSp.scale.x);
      } else {
        extSp.anchor.set(0, 0);
      }
      extSp.position.set(x * S, -roofExtTopY * S);
      extSp.tint = SUNSET_SPRITE_TINT;
      frontLayer.addChild(extSp);
      tileIdx++;
    }

    // 6. Foreground Heavy Security Cages Atop Concrete Jersey Barriers + Foreground Tires (finishX+.. -> farRightX)
    const fgStartX = finishX + (0.462 - anchorX) * wideW + 0.36;
    addTiledRow(frontLayer, w.propJerseyBarrier, fgStartX, farRightX, 0.80, -1.26, 0.06);
    addTiledRow(frontLayer, w.propSecurityCage, fgStartX, farRightX, 1.16, -0.52, 0.08);

    const fgBarrierPropsX = fgStartX + 3.05;
    const fgTireH = 0.72;
    const fgTireSp = new Sprite(w.propSandbagTire);
    fgTireSp.anchor.set(0.5, 0.96);
    fgTireSp.width = fgTireH * (w.propSandbagTire.width / Math.max(1, w.propSandbagTire.height)) * S;
    fgTireSp.height = fgTireH * S;
    fgTireSp.position.set(fgBarrierPropsX * S, -(groundY - 1.30) * S);
    fgTireSp.tint = SUNSET_SPRITE_TINT;
    frontLayer.addChild(fgTireSp);

    this.finishBackContainer = backLayer;
    this.finishFrontContainer = frontLayer;
  }

  private buildPopupPool(): void {
    const style = new TextStyle({
      fontFamily: 'Vazirmatn, sans-serif',
      fontSize: 34,
      fontWeight: '800',
      fill: 0xffd24c,
      stroke: { color: 0x1a1410, width: 6 },
    });
    this.popups = [];
    for (let i = 0; i < MAX_POPUPS; i++) {
      const textObj = new Text({ text: '', style: style.clone() });
      textObj.anchor.set(0.5, 0.5);
      textObj.visible = false;
      this.popupsContainer.addChild(textObj);
      this.popups.push({
        active: false,
        textObj,
        x: 0,
        y: 0,
        vy: 1.5,
        age: 0,
        life: 0.9,
      });
    }
  }

  /**
   * Populates PixiJS sprites once from the curated WorldItemsSystem layout so zero sprites
   * are ever allocated during gameplay frames.
   */
  public bindWorldItems(system: WorldItemsSystem): void {
    if (
      !this.assets ||
      !this.worldPickupsContainer ||
      !this.checkpointsBackContainer ||
      !this.checkpointsFrontContainer ||
      !this.markersContainer
    ) {
      return;
    }

    // Clear previous bindings cleanly if re-bound
    this.markersContainer.removeChildren();
    this.worldPickupsContainer.removeChildren();
    this.checkpointsBackContainer.removeChildren();
    this.checkpointsFrontContainer.removeChildren();
    this.pickupNodes = [];
    this.checkpointNodes = [];

    const w = this.assets.world;
    const pts = this.track.points;

    // 1. Pre-Baked Weathered Carved/Painted Milestone Stones (50m, 100m, 150m, 200m, 250m)
    //    Planted solidly into upper dirt shoulder with soft grounded contact shadow (zero flat sticker labels!)
    for (const sm of system.stoneMarkers) {
      const stoneTex = w.stoneMarkersByDist[sm.meters] ?? w.stoneMarker;
      const stoneHolder = new Container();

      const stoneH = 0.90;
      const stoneW = stoneH * (stoneTex.width / Math.max(1, stoneTex.height));
      const slopeAtStone = sampleTerrainSlope(pts, sm.x);

      // Grounded shoulder shadow tucked right under stone pedestal base
      const shadow = new Sprite(this.assets.contactShadow.texture);
      shadow.anchor.set(0.5, 0.5);
      shadow.width = stoneW * 0.88 * S;
      shadow.height = 0.14 * S;
      shadow.alpha = 0.55;
      shadow.position.set(0.02 * S, 0.01 * S);
      stoneHolder.addChild(shadow);

      const sp = new Sprite(stoneTex);
      sp.anchor.set(0.5, 0.91);
      sp.width = stoneW * S;
      sp.height = stoneH * S;
      sp.tint = SUNSET_SPRITE_TINT;
      stoneHolder.addChild(sp);

      stoneHolder.position.set(sm.x * S, -(sm.y + 0.24) * S);
      stoneHolder.rotation = -slopeAtStone * 0.24;
      this.markersContainer.addChild(stoneHolder);
    }

    // 2. True 2.5D Layered Pass-Through Checkpoint Gantries (100m, 200m):
    //    - Back Layer (`checkpointsBackContainer`, BEHIND bike): asphalt timing sensor strip +
    //      rear steel column & left checkered flag planted firmly on upper dirt shoulder
    //    - Front Layer (`checkpointsFrontContainer`, IN FRONT OF bike): front steel column anchored
    //      below bottom asphalt edge (`+0.50m`) + angled 3/4 overhead steel truss + dark-green
    //      "ثبت زمان / CHECKPOINT" sign + right flag + dual amber/green timing beacon lamps
    const gantry = w.checkpointGantry;
    for (const cp of system.checkpoints) {
      const rearX = cp.x - 0.58;
      const frontX = cp.x + 1.08;
      const rearGy = sampleTerrainHeight(pts, rearX);
      const frontGy = sampleTerrainHeight(pts, frontX);

      // A. Road-Surface Timing Sensor Strip spanning diagonally across asphalt between post bases
      const stripG = new Graphics();
      const topX = rearX + 0.04;
      const botX = frontX - 0.04;
      const topY = -(rearGy + 0.25) * S;
      const botY = -(frontGy - 0.33) * S;
      const halfPad = 0.16 * S;

      // Dark recessed induction cable groove across tarmac
      stripG.poly([
        (topX - 0.16) * S,
        topY,
        (topX + 0.16) * S,
        topY,
        (botX + 0.16) * S,
        botY,
        (botX - 0.16) * S,
        botY,
      ]);
      stripG.fill({ color: 0x1c1510, alpha: 0.58 });

      // Crisp weathered painted amber-white threshold stripes along both edges of the sensor strip
      for (const edgeSign of [-1, 1]) {
        stripG.moveTo(topX * S + edgeSign * halfPad, topY);
        stripG.lineTo(botX * S + edgeSign * halfPad, botY);
        stripG.stroke({ width: 0.065 * S, color: 0xf4dfba, alpha: 0.78 });
      }
      // Subtle center sensor glow strip
      stripG.moveTo(topX * S, topY);
      stripG.lineTo(botX * S, botY);
      stripG.stroke({ width: 0.04 * S, color: 0x6b7268, alpha: 0.65 });
      this.checkpointsBackContainer.addChild(stripG);

      // B. Rear Column & Left Checkered Flag (plumb vertical on upper dirt shoulder, behind bike)
      const rearSp = new Sprite(gantry.rearTexture);
      rearSp.anchor.set(gantry.rearAnchorX, gantry.rearAnchorY);
      rearSp.width = gantry.rearWidthMeters * S;
      const neededRearSpan = Math.max(2.55, 2.92 + (frontGy - rearGy));
      rearSp.height = gantry.rearHeightMeters * (neededRearSpan / 2.92) * S;
      rearSp.position.set(rearX * S, -(rearGy + 0.27) * S);
      rearSp.tint = SUNSET_SPRITE_TINT;
      this.checkpointsBackContainer.addChild(rearSp);

      // C. Front Column (plumb vertical in near lower dirt shoulder below +0.34m) + Overhead 3/4 Truss + Sign
      const frontHolder = new Container();
      frontHolder.position.set(frontX * S, -(frontGy - 0.50) * S);

      const frontSp = new Sprite(gantry.frontTexture);
      frontSp.anchor.set(gantry.frontAnchorX, gantry.frontAnchorY);
      frontSp.width = gantry.frontWidthMeters * S;
      frontSp.height = gantry.frontHeightMeters * S;
      frontSp.tint = SUNSET_SPRITE_TINT;
      frontHolder.addChild(frontSp);

      // D. Dual Overhead Timing Beacons pinned dead-center on lamp domes (amber standby -> flashing green pass!)
      const lamps: CheckpointLampNode[] = gantry.lampsLocalMeters.map((lampPos) => {
        const pivot = new Container();
        pivot.position.set(lampPos.x * S, lampPos.y * S);

        const amberGlow = new Graphics();
        amberGlow.circle(0, 0, 0.16 * S);
        amberGlow.fill({ color: 0xf59e0b, alpha: 0.26 });
        amberGlow.circle(0, 0, 0.085 * S);
        amberGlow.fill({ color: 0xfde68a, alpha: 0.80 });

        const greenGlow = new Graphics();
        greenGlow.circle(0, 0, 0.22 * S);
        greenGlow.fill({ color: 0x22c55e, alpha: 0.22 });
        greenGlow.circle(0, 0, 0.125 * S);
        greenGlow.fill({ color: 0x4ade80, alpha: 0.54 });
        greenGlow.circle(0, 0, 0.075 * S);
        greenGlow.fill({ color: 0xdcfce7, alpha: 0.94 });
        greenGlow.visible = false;

        pivot.addChild(amberGlow, greenGlow);
        frontHolder.addChild(pivot);
        return { pivot, amberGlow, greenGlow };
      });

      this.checkpointsFrontContainer.addChild(frontHolder);
      this.checkpointNodes.push({ checkpoint: cp, lamps });
    }

    // 3. Interactive Track Pickups (fuel jerrycans, spinning gold coins, coin stacks, repair toolbox)
    for (const p of system.pickups) {
      let tex = w.pickupCoin1;
      let targetH = 0.58;
      let glowColor: number | null = null;
      let glowRadius = 0.42;

      if (p.kind === 'fuel') {
        tex = w.pickupFuel;
        targetH = 0.94;
        glowColor = 0xff6e30;
        glowRadius = 0.62;
      } else if (p.kind === 'toolbox') {
        tex = w.pickupToolbox;
        targetH = 0.84;
        glowColor = 0x38d9c0;
        glowRadius = 0.58;
      } else if (p.kind === 'coinStack') {
        tex = w.pickupCoinStack;
        targetH = 0.70;
        glowColor = 0xffd24c;
        glowRadius = 0.48;
      } else {
        tex = p.variant === 0 ? w.pickupCoin1 : w.pickupCoin2;
        targetH = 0.56;
        glowColor = 0xffd452;
        glowRadius = 0.36;
      }

      let glow: Graphics | null = null;
      if (glowColor !== null) {
        glow = new Graphics();
        glow.circle(0, 0, glowRadius * S);
        glow.fill({ color: glowColor, alpha: p.kind === 'fuel' ? 0.24 : 0.16 });
        glow.circle(0, 0, glowRadius * 0.58 * S);
        glow.fill({ color: glowColor, alpha: p.kind === 'fuel' ? 0.22 : 0.14 });
        glow.position.set(p.x * S, -p.y * S);
        this.worldPickupsContainer.addChild(glow);
      }

      const sp = new Sprite(tex);
      sp.anchor.set(0.5, 0.5);
      const aspect = tex.width / Math.max(1, tex.height);
      const targetW = targetH * aspect;
      sp.width = targetW * S;
      sp.height = targetH * S;
      sp.position.set(p.x * S, -p.y * S);
      this.worldPickupsContainer.addChild(sp);

      this.pickupNodes.push({
        pickup: p,
        sprite: sp,
        glow,
        baseScaleX: sp.scale.x,
        baseScaleY: sp.scale.y,
      });
    }
  }

  public spawnCoinSparks(x: number, y: number, value: number): void {
    const count = value >= 5 ? 14 : 8;
    for (let i = 0; i < count; i++) {
      const sp = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 2.0 + Math.random() * 2.6;
      sp.active = true;
      sp.x = x;
      sp.y = y;
      sp.vx = Math.cos(a) * spd;
      sp.vy = Math.sin(a) * spd + 1.4;
      sp.age = 0;
      sp.life = 0.28 + Math.random() * 0.18;
      sp.colorStart = 0xfff3b0;
      sp.colorEnd = 0xf59e0b;
    }
  }

  public spawnPopups(events: WorldPopupEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const slot = this.popups[this.popupCursor];
      if (!slot) continue;
      this.popupCursor = (this.popupCursor + 1) % MAX_POPUPS;
      slot.active = true;
      slot.x = ev.x;
      slot.y = ev.y;
      slot.vy = ev.kind === 'checkpoint' ? 1.45 : 1.7;
      slot.age = 0;
      slot.life = ev.kind === 'coin' ? 0.72 : 1.15;
      slot.textObj.text = ev.text;
      slot.textObj.style.fill = ev.color;
      slot.textObj.style.fontSize = ev.kind === 'coin' ? 30 : ev.kind === 'stunt' ? 34 : 36;
      slot.textObj.position.set(ev.x * S, -ev.y * S);
      slot.textObj.alpha = 1;
      slot.textObj.scale.set(0.85);
      slot.textObj.visible = true;
    }
  }

  /** Visually clears minor scratches/dents & flashes a crisp restoration gleam when collecting the toolbox */
  public triggerRepairVisuals(): void {
    this.repairShineTimer = 0.95;
    if (this.damageOverlayGraphics) {
      this.damageOverlayGraphics.clear();
    }
    if (this.chassisSprite) {
      this.chassisSprite.skew.set(0, 0);
      this.chassisSprite.tint = 0xffffff;
    }
  }

  public clearPopups(): void {
    for (let i = 0; i < this.popups.length; i++) {
      this.popups[i].active = false;
      this.popups[i].textObj.visible = false;
    }
    this.repairShineTimer = 0;
  }

  private buildBikeAndRiderSprites(a: BakedBikeAssets): void {
    this.rearShadowSprite = createSizedSprite(a.contactShadow);
    this.frontShadowSprite = createSizedSprite(a.contactShadow);
    this.riderCrashShadowSprite = createSizedSprite(a.contactShadow);
    this.riderCrashShadowSprite.visible = false;

    this.rearWheelSquashContainer = new Container();
    this.frontWheelSquashContainer = new Container();

    this.rearWheelSprite = createSizedSprite(a.wheel, SUNSET_SPRITE_TINT);
    this.frontWheelSprite = createSizedSprite(a.wheel, SUNSET_SPRITE_TINT);
    this.rearWheelSquashContainer.addChild(this.rearWheelSprite);
    this.frontWheelSquashContainer.addChild(this.frontWheelSprite);

    this.chassisSprite = createSizedSprite(a.chassis, SUNSET_SPRITE_TINT);
    this.headlightBeamGraphics = new Graphics();
    this.riderSprite = createSizedSprite(a.rider, SUNSET_SPRITE_TINT);

    this.bikeContainer.addChild(
      this.rearShadowSprite,
      this.frontShadowSprite,
      this.riderCrashShadowSprite,
      this.rearWheelSquashContainer,
      this.frontWheelSquashContainer,
      this.chassisSprite,
      this.headlightBeamGraphics,
      this.damageOverlayGraphics,
      this.riderSprite
    );
  }

  public setHeadlightLit(lit: boolean): void {
    this.headlightLit = lit;
  }

  public spawnStallSmokePuff(snapshot: PhysicsSnapshot): void {
    const tipLocalX = -0.905 * this.alignment.chassisScale + this.alignment.chassisOffsetX;
    const tipLocalY = -0.201 * this.alignment.chassisScale + this.alignment.chassisOffsetY;
    const tip = localToWorld(snapshot.chassisPos, snapshot.chassisAngle, tipLocalX, tipLocalY);
    for (let i = 0; i < 12; i++) {
      this.emitParticle(
        tip.x - Math.random() * 0.14,
        tip.y + (Math.random() - 0.3) * 0.08,
        -0.9 - Math.random() * 1.4,
        0.45 + Math.random() * 0.9,
        0.055 + Math.random() * 0.045,
        0.45 + Math.random() * 0.25,
        0x9ca3af,
        0.44
      );
    }
  }

  /**
   * Builds the spatially grounded, dead-center asphalt road + non-mirrored geological subsurface:
   * - Asphalt road ribbon spans `[-0.26m, +0.34m]` around the exact Planck collision surface (`0.0m`)
   *   so Honda tires sit DEAD-CENTER on the weathered cracked tarmac across flats, climbs, descents, and wheelies!
   * - Upper feathered golden-dust shoulder (`[-0.58m, -0.18m]`) blends the far road edge seamlessly
   *   into the sunset desert foothills and atmospheric haze behind it.
   * - World-space non-mirrored geological earth (`1024×1024`) + coprime tilted macro strata +
   *   curve-hugging compacted gravel top crust + smooth continuous depth shading below `+0.30m`.
   */
  private buildPhotographicTerrain(): void {
    if (!this.assets) return;
    const pts = this.track.points;
    if (pts.length < 2) return;

    const g = this.terrainGraphics;
    const deepBottomY = 82 * S;
    const depthRibbonEndMeters = 13.8;

    // 1. Primary world-space non-mirrored geological/excavation subsurface fill
    const earthMatrix = new Matrix();
    earthMatrix.scale(0.86, 0.86);
    g.moveTo(pts[0].x * S, deepBottomY);
    for (let i = 0; i < pts.length; i++) {
      g.lineTo(pts[i].x * S, (-pts[i].y + 0.30 * computeSlopeComp(pts, i)) * S);
    }
    g.lineTo(pts[pts.length - 1].x * S, deepBottomY);
    g.closePath();
    g.fill({ texture: this.assets.earthTexture, textureSpace: 'global', matrix: earthMatrix });

    // 2. Coprime-scale macro geological strata & rock-pocket variation (gentle natural bedding dip)
    const macroMatrix = new Matrix();
    macroMatrix.scale(2.85, 2.55);
    macroMatrix.rotate(-0.065);
    g.moveTo(pts[0].x * S, deepBottomY);
    for (let i = 0; i < pts.length; i++) {
      g.lineTo(pts[i].x * S, (-pts[i].y + 0.30 * computeSlopeComp(pts, i)) * S);
    }
    g.lineTo(pts[pts.length - 1].x * S, deepBottomY);
    g.closePath();
    g.fill({
      texture: this.assets.earthMacroTexture,
      textureSpace: 'global',
      matrix: macroMatrix,
      alpha: 0.72,
    });

    // Deep bedrock shadow skirt seamlessly continuing below depthShadeMesh (13.8m -> 82m)
    g.moveTo(pts[0].x * S, deepBottomY);
    for (let i = 0; i < pts.length; i++) {
      g.lineTo(pts[i].x * S, (-pts[i].y + depthRibbonEndMeters - 0.15) * S);
    }
    g.lineTo(pts[pts.length - 1].x * S, deepBottomY);
    g.closePath();
    g.fill({ color: 0x0e0907, alpha: 0.84 });

    // 3. Curve-hugging top crust / weathered dusty gravel & compacted roadbed sub-base transition
    this.subBaseCrustMesh = buildCurvedTerrainRibbonMesh(
      pts,
      this.assets.subBaseCrustTexture,
      0.31,
      1.38,
      7.8,
      true
    );

    // 4. Smooth continuous curve-following subsurface depth & atmospheric shading (zero stepped bands!)
    this.depthShadeMesh = buildCurvedTerrainRibbonMesh(
      pts,
      this.assets.depthShadeTexture,
      0.32,
      depthRibbonEndMeters,
      0,
      false
    );

    // 5. Wide feathered golden-dust desert shoulder seamlessly dissolving the far road edge into desert dunes
    this.shoulderMesh = buildCurvedTerrainRibbonMesh(
      pts,
      this.assets.shoulderTexture,
      -0.88,
      -0.16,
      5.2,
      true
    );

    // 6. Dead-center cracked asphalt road ribbon spanning [-0.26m, +0.34m] around exact Planck surface (0.0m)
    //    so tires ride squarely down the middle of the tarmac across flat roads, climbs, descents, and wheelies!
    this.asphaltMesh = buildCurvedTerrainRibbonMesh(
      pts,
      this.assets.asphaltTexture,
      -0.26,
      0.34,
      5.8,
      true
    );

    // 7. Crisp grounded contact edge where the asphalt slab meets the compacted gravel top crust
    const ov = this.terrainOverlayGraphics;
    ov.moveTo(pts[0].x * S, (-pts[0].y + 0.335 * computeSlopeComp(pts, 0)) * S);
    for (let i = 1; i < pts.length; i++) {
      ov.lineTo(pts[i].x * S, (-pts[i].y + 0.335 * computeSlopeComp(pts, i)) * S);
    }
    ov.stroke({ width: 0.048 * S, color: 0x1d120a, alpha: 0.7 });

    // 8. Crisp weathered white Start Line strip painted directly under Honda's 0m origin (`START_X`)
    const startGy = sampleTerrainHeight(pts, START_X);
    const startSlope = sampleTerrainSlope(pts, START_X);
    const startLineG = new Graphics();
    const slW = 0.28 * S;
    startLineG.rect(-slW * 0.5, -0.24 * S, slW, 0.54 * S);
    startLineG.fill({ color: 0xf4ead8, alpha: 0.84 });
    // Subtle sun-cracked tarmac break notches across the painted Start Line
    startLineG.rect(-slW * 0.5, -0.06 * S, slW, 0.03 * S);
    startLineG.fill({ color: 0x3b2c20, alpha: 0.36 });
    startLineG.rect(-slW * 0.5, 0.14 * S, slW, 0.025 * S);
    startLineG.fill({ color: 0x3b2c20, alpha: 0.32 });
    // Crisp trailing lead ticks before the Start Line
    for (const tickOff of [-0.55, -0.95]) {
      startLineG.rect(tickOff * S, -0.03 * S, 0.22 * S, 0.06 * S);
      startLineG.fill({ color: 0xf2e5cf, alpha: 0.56 });
    }
    startLineG.position.set((START_X + 0.64) * S, -startGy * S);
    startLineG.rotation = -startSlope;

    this.terrainContainer.addChild(
      this.terrainGraphics,
      this.subBaseCrustMesh,
      this.depthShadeMesh,
      this.shoulderMesh,
      this.asphaltMesh,
      this.terrainOverlayGraphics,
      startLineG
    );
  }

  private buildDistanceMarkers(): void {
    // Weathered carved milestone stones (50m, 100m, 150m, 200m, 250m), 2.5D Checkpoint Gantries
    // (100m, 200m), and the edge-to-edge Finish Gate (FINISH_X) are mounted in bindWorldItems() & buildFinishLineSprites().
  }

  /**
   * Triggers visual crash crumpling, detached flying physical bike debris parts, and metallic impact sparks
   * driven deterministically by the active CrashOutcome.
   */
  public triggerCrashVisuals(outcome: CrashOutcome | null, snapshot: PhysicsSnapshot): void {
    if (!outcome) return;
    this.activeCrashOutcome = outcome;
    this.crumpleProgress = 0.15;

    const cp = snapshot.chassisPos;
    const ca = snapshot.chassisAngle;
    const cv = snapshot.chassisVel;

    // Spawn bouncing detached motorcycle parts from their exact local positions on the Honda
    let partSlot = 0;
    for (let i = 0; i < outcome.detachedParts.length && partSlot < MAX_DEBRIS_PARTS; i++) {
      const partName = outcome.detachedParts[i];
      const anchor = PART_LOCAL_ANCHORS[partName] ?? { lx: 0, ly: 0.2 };
      const worldPos = localToWorld(cp, ca, anchor.lx, anchor.ly);
      const slot = this.debrisParts[partSlot++];
      const spreadSign = i % 2 === 0 ? 1 : -1;
      const spreadMag = 1.4 + (i % 4) * 0.95;

      slot.active = true;
      slot.part = partName;
      slot.x = worldPos.x;
      slot.y = Math.max(sampleTerrainHeight(this.track.points, worldPos.x) + 0.08, worldPos.y);
      slot.vx = cv.x * 0.72 + spreadSign * spreadMag + (anchor.lx > 0 ? 1.6 : -1.1);
      slot.vy = Math.max(1.6, Math.abs(cv.y) * 0.35 + 2.4 + (i % 3) * 1.15);
      slot.angle = ca + spreadSign * 0.4;
      slot.omega = spreadSign * (6.5 + (i % 3) * 3.8);
      slot.age = 0;
      slot.life = 3.8;
    }

    // Spawn bright hot orange metallic impact sparks
    const sparkCount = Math.min(MAX_SPARKS, outcome.sparkCount);
    for (let i = 0; i < sparkCount; i++) {
      const sp = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      const a = -0.1 + (i / Math.max(1, sparkCount)) * Math.PI * 1.15;
      const spd = 2.8 + ((i * 37) % 10) * 0.62;
      sp.active = true;
      sp.x = cp.x + Math.cos(a) * 0.25;
      sp.y = Math.max(sampleTerrainHeight(this.track.points, cp.x) + 0.06, cp.y - 0.12);
      sp.vx = cv.x * 0.35 + Math.cos(a) * spd;
      sp.vy = Math.abs(Math.sin(a)) * spd + 1.2;
      sp.age = 0;
      sp.life = 0.24 + ((i * 19) % 7) * 0.045;
      sp.colorStart = 0xffe49e;
      sp.colorEnd = 0xff7b1c;
    }
  }

  /** Cleanly resets all visual crash crumpling, dents, flying bike parts, and sparks on restart */
  public clearCrashVisuals(): void {
    this.activeCrashOutcome = null;
    this.crumpleProgress = 0;
    for (let i = 0; i < this.debrisParts.length; i++) {
      this.debrisParts[i].active = false;
    }
    for (let i = 0; i < this.sparks.length; i++) {
      this.sparks[i].active = false;
    }
    if (this.chassisSprite) {
      this.chassisSprite.skew.set(0, 0);
      this.chassisSprite.tint = SUNSET_SPRITE_TINT;
    }
    if (this.damageOverlayGraphics) {
      this.damageOverlayGraphics.clear();
    }
    if (this.debrisGraphics) {
      this.debrisGraphics.clear();
    }
  }

  private emitParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    radius: number,
    life: number,
    color: number,
    baseAlpha: number
  ): void {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_DUST_PARTICLES;
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.radius = radius;
    p.age = 0;
    p.life = life;
    p.color = color;
    p.baseAlpha = baseAlpha;
  }

  public spawnDustEvents(events: DustEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const count =
        ev.kind === 'crash'
          ? 20
          : ev.kind === 'landing'
            ? Math.round(6 + ev.intensity * 8)
            : 3;
      for (let c = 0; c < count; c++) {
        const spreadX = (Math.random() - 0.5) * (ev.kind === 'wheelspin' ? 1.5 : 2.8);
        const spreadY = Math.random() * (ev.kind === 'crash' ? 2.6 : 1.35);
        const radius = 0.045 + Math.random() * (0.062 + ev.intensity * 0.038);
        const life = 0.3 + Math.random() * 0.34;
        const color =
          ev.kind === 'crash'
            ? 0xc48b5c
            : Math.random() > 0.45
              ? 0xdcb889
              : 0xc49768;
        const baseAlpha = ev.kind === 'wheelspin' ? 0.38 : 0.44;

        this.emitParticle(
          ev.x + (Math.random() - 0.5) * 0.14,
          ev.y + Math.random() * 0.05,
          ev.vx + spreadX,
          ev.vy + spreadY,
          radius,
          life,
          color,
          baseAlpha
        );
      }
    }
  }

  public clearDust(): void {
    for (let i = 0; i < this.particles.length; i++) {
      this.particles[i].active = false;
    }
  }

  public render(
    snapshot: PhysicsSnapshot,
    camera: CameraState,
    dt: number,
    titleMode = false
  ): void {
    if (!this.isReady() || !this.app) return;

    const width = this.app.screen.width;
    const height = this.app.screen.height;
    const ppm = camera.pixelsPerMeter;

    // Elevated vertical anchor (0.49) keeps asphalt & Honda comfortably above the compact bottom HUD strip!
    const containerScale = ppm / S;
    this.worldContainer.scale.set(containerScale, containerScale);
    this.worldContainer.position.set(
      width * 0.5 - camera.x * ppm + camera.shakeX,
      height * 0.49 + camera.y * ppm + camera.shakeY
    );

    // Keep track pickups completely off-screen/hidden during the clean Title overlay
    this.worldPickupsContainer.visible = !titleMode;

    if (snapshot.crashed && snapshot.crashOutcome && !this.activeCrashOutcome) {
      this.triggerCrashVisuals(snapshot.crashOutcome, snapshot);
    } else if (!snapshot.crashed && this.activeCrashOutcome) {
      this.clearCrashVisuals();
    }

    if (this.activeCrashOutcome && dt > 0) {
      this.crumpleProgress = Math.min(1, this.crumpleProgress + dt * 13.5);
    }
    if (this.repairShineTimer > 0 && dt > 0) {
      this.repairShineTimer = Math.max(0, this.repairShineTimer - dt);
    }

    this.updateSunsetParallaxBackdrop(width, height, camera);
    if (!titleMode) {
      this.updateWorldPickupsAndCheckpoints(camera, dt);
    }
    this.emitSubtleExhaustPuffs(snapshot, dt);
    this.updateAndDrawDust(dt);
    this.updateAndDrawDebrisAndSparks(dt);
    this.updateMotorcycleAndRiderSprites(snapshot);
    this.updatePopups(dt);
  }

  private updateWorldPickupsAndCheckpoints(camera: CameraState, dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.worldAnimTime += safeDt;
    const t = this.worldAnimTime;

    // Gentle hover bob + warm aura + 3D coin spin illusion (culled cleanly outside viewport bounds!)
    const visMinX = camera.x - 26;
    const visMaxX = camera.x + 34;

    for (let i = 0; i < this.pickupNodes.length; i++) {
      const node = this.pickupNodes[i];
      const p = node.pickup;
      const show = !p.collected && p.x >= visMinX && p.x <= visMaxX;
      node.sprite.visible = show;
      if (node.glow) node.glow.visible = show;
      if (!show) continue;

      const phase = t * 3.1 + p.phase;
      const bob = Math.sin(phase) * (p.kind === 'fuel' ? 0.095 : 0.075);
      const py = -(p.y + bob) * S;
      node.sprite.y = py;

      if (p.kind === 'coin') {
        // Lightweight horizontal 3D coin spin illusion
        const spin = Math.cos(t * 4.2 + p.phase);
        const absSpin = Math.max(0.18, Math.abs(spin));
        node.sprite.scale.set(node.baseScaleX * absSpin, node.baseScaleY);
      } else if (p.kind === 'fuel' || p.kind === 'toolbox') {
        node.sprite.rotation = Math.sin(phase * 0.7) * 0.055;
      }

      if (node.glow) {
        node.glow.y = py;
        const pulse = 0.88 + 0.16 * Math.sin(t * 4.6 + p.phase);
        node.glow.scale.set(pulse, pulse);
      }
    }

    // Checkpoint dual overhead beacons: dim amber standby before crossing -> bright pulsing green on pass!
    for (let i = 0; i < this.checkpointNodes.length; i++) {
      const cn = this.checkpointNodes[i];
      const cp = cn.checkpoint;
      for (let l = 0; l < cn.lamps.length; l++) {
        const lamp = cn.lamps[l];
        if (cp.flashTimer > 0) {
          lamp.amberGlow.visible = false;
          lamp.greenGlow.visible = true;
          const flash = 0.68 + 0.32 * Math.sin(t * 22);
          lamp.greenGlow.alpha = flash;
          const sc = 1.02 + 0.14 * flash;
          lamp.pivot.scale.set(sc, sc);
        } else if (cp.passed) {
          lamp.amberGlow.visible = false;
          lamp.greenGlow.visible = true;
          lamp.greenGlow.alpha = 0.88;
          lamp.pivot.scale.set(1.0, 1.0);
        } else {
          lamp.amberGlow.visible = true;
          lamp.greenGlow.visible = false;
          lamp.amberGlow.alpha = 0.45 + 0.18 * Math.sin(t * 3.4 + cp.index);
          lamp.pivot.scale.set(1.0, 1.0);
        }
      }
    }
  }

  private updatePopups(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    for (let i = 0; i < this.popups.length; i++) {
      const p = this.popups[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        p.textObj.visible = false;
        continue;
      }
      p.y += p.vy * safeDt;
      const frac = p.age / p.life;
      p.textObj.position.set(p.x * S, -p.y * S);
      const popScale = frac < 0.18 ? 0.8 + (frac / 0.18) * 0.3 : 1.1 - frac * 0.12;
      p.textObj.scale.set(popScale);
      p.textObj.alpha = frac > 0.62 ? Math.max(0, 1 - (frac - 0.62) / 0.38) : 1;
    }
  }

  /**
   * Multi-layer seamless sunset desert parallax with ZERO abrupt mountain cutoffs and ZERO harsh horizon seam:
   * - Layer 0 (`bgSkySprite`): Warm golden sunset cloudscape drifting slowly behind everything.
   * - Layer 1 (`bgMountainsSprite`): Continuous horizontally wrapped Iranian mountain ridge (cropped strictly
   *   from the sculpted peaks of `bg-sunset.jpg` so peaks NEVER drop off into flat sky on the right!).
   * - Layer 2 (`hazeGraphics`): Multi-band feathered dust haze + rolling sunlit desert sand dunes + subtle
   *   distant desert scrub silhouette anchored smoothly along the live dynamic terrain curve!
   */
  private updateSunsetParallaxBackdrop(width: number, height: number, camera: CameraState): void {
    if (!this.assets) return;

    const worldAnchorY = height * 0.49;
    const terrainAtCam = sampleTerrainHeight(this.track.points, camera.x);
    const roadScreenY = worldAnchorY + (camera.y - terrainAtCam) * camera.pixelsPerMeter;

    // Layer 0: Cohesive continuous sunset sky + sculpted Iranian mountain range + desert foothills
    // (1600 x 1040, foothills at y ≈ 740, seamless horizontal wrap with zero right-side cutoff)
    const skyTex = this.assets.bgSkySunset;
    const horizonRefY = Math.max(height * 0.36, Math.min(height * 0.86, roadScreenY - 4));
    const desiredFoothillY = Math.max(height * 0.58, Math.min(height * 0.82, horizonRefY + 6));
    const skyScale = Math.max(desiredFoothillY / 705, (height * 1.04) / skyTex.height);
    const scaledH = skyTex.height * skyScale;
    const idealTileY = desiredFoothillY - 705 * skyScale;
    const clampedTileY = Math.max(height - scaledH, Math.min(0, idealTileY));

    this.bgSkySprite.width = width;
    this.bgSkySprite.height = height;
    this.bgSkySprite.tileScale.set(skyScale, skyScale);
    this.bgSkySprite.tilePosition.x = -camera.x * 16.5;
    this.bgSkySprite.tilePosition.y = clampedTileY;

    // Unused legacy sprite hidden (continuous mountains are baked cohesively into bgSkySunset)
    this.bgMountainsSprite.visible = false;

    this.sunHazeSprite.width = width;
    this.sunHazeSprite.height = height;

    // Layer 1: Organic desert horizon-to-road bridge (rolling sunlit sand dunes + subtle desert scrub)
    const g = this.hazeGraphics;
    g.clear();

    const step = 36;

    // Midground sunlit desert sand dunes undulating smoothly behind the playable terrain
    const farDuneScroll = camera.x * 36;
    g.moveTo(0, height);
    for (let sx = 0; sx <= width + step; sx += step) {
      const worldX = camera.x + (sx - width * 0.5) / Math.max(30, camera.pixelsPerMeter);
      const localY = sampleTerrainHeight(this.track.points, worldX);
      const localScreenY = worldAnchorY + (camera.y - localY) * camera.pixelsPerMeter;
      const wx = sx + farDuneScroll;
      const dune =
        Math.sin(wx * 0.0046) * 20 +
        Math.sin(wx * 0.0112 + 1.3) * 9 +
        Math.cos(wx * 0.0024) * 14;
      // Blend smoothly between average horizon and local road height for natural depth perspective
      const baseLine = horizonRefY * 0.42 + localScreenY * 0.58;
      g.lineTo(sx, baseLine - 28 - dune);
    }
    g.lineTo(width, height);
    g.closePath();
    g.fill({ color: 0x9b6b41, alpha: 0.34 });

    // Near desert verge apron & subtle scrub silhouettes hugging the upper shoulder of the dynamic road curve
    const nearScroll = camera.x * 58;
    g.moveTo(0, height);
    for (let sx = 0; sx <= width + step; sx += step) {
      const worldX = camera.x + (sx - width * 0.5) / Math.max(30, camera.pixelsPerMeter);
      const localTerrainY = sampleTerrainHeight(this.track.points, worldX);
      const localRoadScreenY = worldAnchorY + (camera.y - localTerrainY) * camera.pixelsPerMeter;
      const wx = sx + nearScroll;
      const mound =
        Math.sin(wx * 0.014 + 0.6) * 6.5 +
        Math.cos(wx * 0.0068) * 8.5 +
        Math.sin(wx * 0.031) * 2.5;
      g.lineTo(sx, localRoadScreenY - 24 - mound);
    }
    g.lineTo(width, height);
    g.closePath();
    g.fill({ color: 0x875d39, alpha: 0.44 });

    // Subtle organic desert scrub tufts along the upper verge (deterministic world-space placement, zero clutter)
    const ppm = Math.max(32, camera.pixelsPerMeter);
    const startScrubM = Math.floor((camera.x - width / ppm) / 4.5) * 4.5;
    const endScrubM = camera.x + width / ppm + 4.5;
    for (let mx = startScrubM; mx <= endScrubM; mx += 4.5) {
      const hash = Math.sin(mx * 12.9898) * 43758.5453;
      const frac = hash - Math.floor(hash);
      if (frac < 0.48) continue;
      const worldX = mx + (frac - 0.5) * 2.2;
      const sx = width * 0.5 + (worldX - camera.x) * ppm;
      if (sx < -24 || sx > width + 24) continue;
      const ty = sampleTerrainHeight(this.track.points, worldX);
      const sy = worldAnchorY + (camera.y - ty) * ppm - (0.34 + (frac - 0.48) * 0.45) * ppm;
      const r = (2.6 + (frac * 5) % 3.4) * Math.min(1.15, ppm / 72);
      g.ellipse(sx, sy, r * 1.45, r * 0.72);
      g.fill({ color: 0x5d4329, alpha: 0.38 });
      g.ellipse(sx + r * 0.55, sy - r * 0.18, r * 0.85, r * 0.55);
      g.fill({ color: 0x6f5132, alpha: 0.30 });
    }
  }

  private emitSubtleExhaustPuffs(s: PhysicsSnapshot, dt: number): void {
    if (dt <= 0 || s.crashed) return;
    this.exhaustTimer -= dt;
    const interval = s.wheelSpeedRatio > 0.15 ? 0.075 : 0.24;
    if (this.exhaustTimer <= 0) {
      this.exhaustTimer = interval;
      const tipLocalX = -0.905 * this.alignment.chassisScale + this.alignment.chassisOffsetX;
      const tipLocalY = -0.201 * this.alignment.chassisScale + this.alignment.chassisOffsetY;
      const tip = localToWorld(s.chassisPos, s.chassisAngle, tipLocalX, tipLocalY);
      const backDirX = -Math.cos(s.chassisAngle);
      const backDirY = -Math.sin(s.chassisAngle);
      this.emitParticle(
        tip.x,
        tip.y,
        s.chassisVel.x * 0.25 + backDirX * (1.2 + s.wheelSpeedRatio * 1.8),
        s.chassisVel.y * 0.2 + backDirY * 0.6 + 0.3,
        0.03 + s.wheelSpeedRatio * 0.016,
        0.24 + Math.random() * 0.12,
        0xcbb499,
        0.2
      );
    }
  }

  private updateAndDrawDust(dt: number): void {
    const g = this.dustGraphics;
    g.clear();

    const safeDt = Math.min(dt, 0.05);
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      p.vx *= Math.max(0, 1 - 3.2 * safeDt);
      p.vy += 0.32 * safeDt;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;

      const t = p.age / p.life;
      const alpha = (1 - t) * p.baseAlpha;
      const radius = p.radius * (1 + t * 1.35) * S;

      g.circle(p.x * S, -p.y * S, radius);
      g.fill({ color: p.color, alpha });
    }
  }

  private updateAndDrawDebrisAndSparks(dt: number): void {
    const g = this.debrisGraphics;
    g.clear();
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const pts = this.track.points;

    // 1. Physical bouncing detached bike parts
    for (let i = 0; i < this.debrisParts.length; i++) {
      const p = this.debrisParts[i];
      if (!p.active) continue;

      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      if (safeDt > 0) {
        p.vy -= 13.8 * safeDt;
        p.x += p.vx * safeDt;
        p.y += p.vy * safeDt;
        p.angle += p.omega * safeDt;

        const groundY = sampleTerrainHeight(pts, p.x);
        if (p.y < groundY + 0.05) {
          p.y = groundY + 0.05;
          if (Math.abs(p.vy) > 0.65) {
            p.vy = -p.vy * 0.42;
            p.vx *= 0.76;
            p.omega *= 0.72;
          } else {
            p.vy = 0;
            p.vx *= Math.max(0, 1 - 6.5 * safeDt);
            p.omega *= Math.max(0, 1 - 7.5 * safeDt);
          }
        }
      }

      const alpha = p.age > p.life - 0.6 ? Math.max(0, (p.life - p.age) / 0.6) : 1;
      this.drawDetachedPartShape(g, p.part, p.x * S, -p.y * S, -p.angle, alpha);
    }

    // 2. Glowing metallic impact sparks
    for (let i = 0; i < this.sparks.length; i++) {
      const sp = this.sparks[i];
      if (!sp.active) continue;

      sp.age += safeDt;
      if (sp.age >= sp.life) {
        sp.active = false;
        continue;
      }

      const prevX = sp.x;
      const prevY = sp.y;
      if (safeDt > 0) {
        sp.vy -= 14.2 * safeDt;
        sp.x += sp.vx * safeDt;
        sp.y += sp.vy * safeDt;
        const gy = sampleTerrainHeight(pts, sp.x);
        if (sp.y < gy + 0.02) {
          sp.y = gy + 0.02;
          sp.vy = Math.abs(sp.vy) * 0.45;
          sp.vx *= 0.72;
        }
      }

      const t = sp.age / sp.life;
      g.moveTo(prevX * S, -prevY * S);
      g.lineTo(sp.x * S, -sp.y * S);
      g.stroke({
        width: 2.6 * (1 - t * 0.5),
        color: t < 0.45 ? sp.colorStart : sp.colorEnd,
        alpha: 1 - t,
      });
    }
  }

  private drawDetachedPartShape(
    g: Graphics,
    part: DetachableBikePart,
    sx: number,
    sy: number,
    rot: number,
    alpha: number
  ): void {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const px = (lx: number, ly: number) => sx + (lx * c - ly * s) * S;
    const py = (lx: number, ly: number) => sy + (lx * s + ly * c) * S;

    if (part === 'exhaust') {
      g.moveTo(px(-0.28, 0), py(-0.28, 0));
      g.lineTo(px(0.28, 0), py(0.28, 0));
      g.stroke({ width: 0.075 * S, color: 0xcfd4d8, alpha });
      g.moveTo(px(-0.24, -0.02), py(-0.24, -0.02));
      g.lineTo(px(0.24, -0.02), py(0.24, -0.02));
      g.stroke({ width: 0.024 * S, color: 0x3b3835, alpha });
    } else if (part === 'front_fender' || part === 'rear_fender') {
      g.moveTo(px(-0.18, 0.04), py(-0.18, 0.04));
      g.quadraticCurveTo(px(0, -0.06), py(0, -0.06), px(0.18, 0.05), py(0.18, 0.05));
      g.stroke({ width: 0.055 * S, color: 0xd8dce0, alpha });
    } else if (part === 'side_panel') {
      g.poly([
        px(-0.14, -0.07),
        px(0.15, -0.09),
        px(0.12, 0.08),
        px(-0.12, 0.07),
      ]);
      g.fill({ color: 0xa81c22, alpha });
      g.stroke({ width: 0.018 * S, color: 0x261a16, alpha });
    } else if (part === 'headlight') {
      g.circle(sx, sy, 0.085 * S);
      g.fill({ color: 0x262422, alpha });
      g.circle(px(0.03, 0), py(0.03, 0), 0.058 * S);
      g.fill({ color: 0xefe3c8, alpha });
    } else if (part === 'handlebar') {
      g.moveTo(px(-0.16, 0.03), py(-0.16, 0.03));
      g.lineTo(px(0.0, -0.04), py(0.0, -0.04));
      g.lineTo(px(0.16, 0.03), py(0.16, 0.03));
      g.stroke({ width: 0.038 * S, color: 0x2a2826, alpha });
    } else {
      // mirror
      g.moveTo(px(-0.08, 0.04), py(-0.08, 0.04));
      g.lineTo(px(0.06, -0.03), py(0.06, -0.03));
      g.stroke({ width: 0.02 * S, color: 0xbec4ca, alpha });
      g.circle(px(0.07, -0.04), py(0.07, -0.04), 0.042 * S);
      g.fill({ color: 0xdce3e8, alpha });
    }
  }

  private drawChassisDamageOverlay(
    chassisWorldPos: Vec2,
    chassisWorldAngle: number,
    dentIntensity: number
  ): void {
    const g = this.damageOverlayGraphics;
    g.clear();
    if (dentIntensity <= 0.05) return;

    const alpha = Math.min(0.82, dentIntensity * 0.85);
    const drawCrease = (x0: number, y0: number, x1: number, y1: number, w: number) => {
      const p0 = localToWorld(chassisWorldPos, chassisWorldAngle, x0, y0);
      const p1 = localToWorld(chassisWorldPos, chassisWorldAngle, x1, y1);
      g.moveTo(p0.x * S, -p0.y * S);
      g.lineTo(p1.x * S, -p1.y * S);
      g.stroke({ width: w * S, color: 0x1b120e, alpha });
    };

    // Crumpled tank & frame crease scars
    drawCrease(-0.06, 0.28, 0.24, 0.16, 0.026);
    drawCrease(0.10, 0.34, 0.34, 0.18, 0.02);
    drawCrease(-0.34, 0.06, -0.08, -0.08, 0.022);
    if (dentIntensity > 0.55) {
      drawCrease(0.28, 0.42, 0.46, 0.05, 0.026);
      drawCrease(-0.56, 0.12, -0.28, -0.04, 0.022);
    }
  }

  private updateWheelShadowSprite(sprite: Sprite, wheelPos: Vec2, baseWidthMeters = 0.72): void {
    const groundY = sampleTerrainHeight(this.track.points, wheelPos.x);
    const slope = sampleTerrainSlope(this.track.points, wheelPos.x);
    const heightAbove = Math.max(0, wheelPos.y - BIKE_GEOMETRY.wheelRadius - groundY);
    if (heightAbove > 2.3) {
      sprite.visible = false;
      return;
    }
    sprite.visible = true;
    const factor = 1 - heightAbove / 2.3;
    // Plant shadow dead-center beneath tire contact point and align strictly to local terrain slope!
    sprite.position.set(wheelPos.x * S, (-groundY + 0.015) * S);
    sprite.rotation = -slope;
    sprite.width = baseWidthMeters * this.alignment.wheelVisualScale * factor * S;
    sprite.height = 0.13 * factor * S;
    sprite.alpha = 0.92 * factor;
  }

  private updateMotorcycleAndRiderSprites(s: PhysicsSnapshot): void {
    if (!this.assets) return;

    const cp = s.chassisPos;
    const ca = s.chassisAngle;
    const align = this.alignment;
    const rAlign = this.riderAlignment;
    const outcome = s.crashed ? this.activeCrashOutcome ?? s.crashOutcome : null;
    const k = outcome ? this.crumpleProgress : 0;

    // 1. Slope-aligned dark contact shadows directly beneath tires on the asphalt centerline
    this.updateWheelShadowSprite(this.rearShadowSprite, s.rearWheelPos);
    this.updateWheelShadowSprite(this.frontShadowSprite, s.frontWheelPos);

    // 2. Photorealistic rotating spoked wheels inside slope-aligned ground-contact squash containers
    //    (compressing along terrain contact normal & bulging horizontally without spoke wobble!)
    const wheelSize = this.assets.wheel.widthMeters * align.wheelVisualScale * S;
    const wheelVisualRadius = this.assets.wheel.widthMeters * align.wheelVisualScale * 0.5;
    const rearBuckle =
      outcome && !s.rearWheelDetached
        ? localToWorld(
            { x: 0, y: 0 },
            ca,
            outcome.rearWheelBuckleX * k,
            outcome.rearWheelBuckleY * k
          )
        : { x: 0, y: 0 };
    const frontBuckle =
      outcome && !s.frontWheelDetached
        ? localToWorld(
            { x: 0, y: 0 },
            ca,
            outcome.frontWheelBuckleX * k,
            outcome.frontWheelBuckleY * k
          )
        : { x: 0, y: 0 };

    const positionWheelWithNormalSquash = (
      squashBox: Container,
      wheelSprite: Sprite,
      wheelCenterX: number,
      wheelCenterY: number,
      wheelAngle: number,
      load: number,
      grounded: boolean,
      detached: boolean
    ) => {
      const slope = sampleTerrainSlope(this.track.points, wheelCenterX);
      const normalX = -Math.sin(slope);
      const normalY = Math.cos(slope);
      const contactX = wheelCenterX - normalX * wheelVisualRadius;
      const contactY = wheelCenterY - normalY * wheelVisualRadius;

      const squash = grounded && !detached ? Math.max(0, Math.min(0.11, load * 0.098)) : 0;
      squashBox.position.set(contactX * S, -contactY * S);
      squashBox.rotation = -slope;
      squashBox.scale.set(1 + squash * 0.44, 1 - squash);

      wheelSprite.width = wheelSize;
      wheelSprite.height = wheelSize;
      wheelSprite.position.set(0, -wheelVisualRadius * S);
      wheelSprite.rotation = -wheelAngle + slope;
    };

    positionWheelWithNormalSquash(
      this.rearWheelSquashContainer,
      this.rearWheelSprite,
      s.rearWheelPos.x + rearBuckle.x,
      s.rearWheelPos.y + rearBuckle.y,
      s.rearWheelAngle,
      s.rearTireLoad,
      s.rearGrounded,
      s.rearWheelDetached
    );

    positionWheelWithNormalSquash(
      this.frontWheelSquashContainer,
      this.frontWheelSprite,
      s.frontWheelPos.x + frontBuckle.x,
      s.frontWheelPos.y + frontBuckle.y,
      s.frontWheelAngle,
      s.frontTireLoad,
      s.frontGrounded,
      s.frontWheelDetached
    );

    // 3. Photorealistic Honda CG 125 chassis + smooth crash crumpling ("مچاله شدن")
    const chassisPos = localToWorld(cp, ca, align.chassisOffsetX, align.chassisOffsetY);
    const crumpleScaleX = outcome ? 1 + (outcome.chassisCrumple.scaleX - 1) * k : 1;
    const crumpleScaleY = outcome ? 1 + (outcome.chassisCrumple.scaleY - 1) * k : 1;
    const crumpleAngleOff = outcome ? outcome.chassisCrumple.angleOffsetRad * k : 0;

    this.chassisSprite.position.set(chassisPos.x * S, -chassisPos.y * S);
    this.chassisSprite.rotation = -ca - crumpleAngleOff - (align.chassisRotationDeg * Math.PI) / 180;
    this.chassisSprite.width = this.assets.chassis.widthMeters * align.chassisScale * crumpleScaleX * S;
    this.chassisSprite.height =
      this.assets.chassis.heightMeters * align.chassisScale * crumpleScaleY * S;

    if (outcome) {
      this.chassisSprite.skew.set(
        outcome.chassisCrumple.skewX * k,
        outcome.chassisCrumple.skewY * k
      );
      this.chassisSprite.tint = outcome.chassisCrumple.tint;
      this.drawChassisDamageOverlay(
        chassisPos,
        ca + crumpleAngleOff,
        outcome.chassisCrumple.dentIntensity * k
      );
    } else {
      this.chassisSprite.skew.set(0, 0);
      this.chassisSprite.tint = this.repairShineTimer > 0 ? 0xffffff : SUNSET_SPRITE_TINT;
      this.damageOverlayGraphics.clear();
    }

    if (this.headlightBeamGraphics) {
      this.headlightBeamGraphics.clear();
      if (this.headlightLit && !s.crashed) {
        const hlPos = localToWorld(
          cp,
          ca,
          0.59 * align.chassisScale + align.chassisOffsetX,
          0.42 * align.chassisScale + align.chassisOffsetY
        );
        const dirX = Math.cos(ca);
        const dirY = -Math.sin(ca);
        const perpX = -dirY;
        const perpY = dirX;
        const sx = hlPos.x * S;
        const sy = -hlPos.y * S;
        const reach = 1.45 * S;
        const spread = 0.38 * S;

        this.headlightBeamGraphics.poly([
          sx,
          sy,
          sx + dirX * reach + perpX * spread,
          sy + dirY * reach + perpY * spread,
          sx + dirX * reach - perpX * spread,
          sy + dirY * reach - perpY * spread,
        ]);
        this.headlightBeamGraphics.fill({ color: 0xffe49e, alpha: 0.14 });
        this.headlightBeamGraphics.circle(sx, sy, 0.075 * S);
        this.headlightBeamGraphics.fill({ color: 0xfff5d1, alpha: 0.48 });
      }
    }

    // 4. Photorealistic rider:
    //    - Riding: anchored in local chassis space with expressive spring-damper motion
    //    - Crashed: UNCONDITIONALLY detached onto the live tumbling independent Planck body!
    this.riderSprite.width = this.assets.rider.widthMeters * rAlign.riderScale * S;
    this.riderSprite.height = this.assets.rider.heightMeters * rAlign.riderScale * S;

    if (s.crashed || s.riderDetached) {
      this.riderSprite.position.set(s.detachedRiderPos.x * S, -s.detachedRiderPos.y * S);
      this.riderSprite.rotation = -s.detachedRiderAngle;
      this.riderSprite.tint = CRASH_RIDER_TINT;
      this.updateWheelShadowSprite(this.riderCrashShadowSprite, s.detachedRiderPos, 0.92);
    } else {
      this.riderCrashShadowSprite.visible = false;
      const rPose = s.riderPose;
      const seatLocalX =
        CG125_ANCHORS.seat.x * align.chassisScale +
        align.chassisOffsetX +
        rAlign.riderOffsetX +
        rPose.localSeatOffsetX;
      const seatLocalY =
        CG125_ANCHORS.seat.y * align.chassisScale +
        align.chassisOffsetY +
        rAlign.riderOffsetY +
        rPose.localSeatOffsetY;

      const riderWorldSeat = localToWorld(cp, ca, seatLocalX, seatLocalY);
      this.riderSprite.position.set(riderWorldSeat.x * S, -riderWorldSeat.y * S);
      this.riderSprite.rotation =
        -ca - rPose.pivotLeanRad - (rAlign.riderAngleDeg * Math.PI) / 180;
      this.riderSprite.tint = SUNSET_SPRITE_TINT;
    }
  }

  public destroy(): void {
    this.destroyed = true;
    this.initialized = false;
    const meshes = [
      this.subBaseCrustMesh,
      this.depthShadeMesh,
      this.shoulderMesh,
      this.asphaltMesh,
    ];
    for (const mesh of meshes) {
      if (mesh) {
        try {
          mesh.geometry.destroy();
        } catch {
          // ignore
        }
      }
    }
    this.subBaseCrustMesh = null;
    this.depthShadeMesh = null;
    this.shoulderMesh = null;
    this.asphaltMesh = null;
    if (this.assets) {
      this.assets.destroy();
      this.assets = null;
    }
    if (this.app) {
      try {
        this.app.destroy(true, { children: true });
      } catch {
        // ignore double-destroy
      }
      this.app = null;
    }
  }
}
