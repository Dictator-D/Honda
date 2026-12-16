import { FINISH_X, START_X, Vec2Point, sampleTerrainHeight, sampleTerrainSlope } from './terrain';

export type WorldPickupKind = 'fuel' | 'coin' | 'coinStack' | 'toolbox';

export interface WorldPickup {
  id: string;
  kind: WorldPickupKind;
  x: number;
  y: number;
  /** Height offset above local terrain surface (meters) */
  hoverHeight: number;
  value: number;
  radius: number;
  collected: boolean;
  /** Animation phase offset so neighboring pickups don't bob in rigid lockstep */
  phase: number;
  /** Visual variant index (0 or 1 for single spinning coin art) */
  variant: 0 | 1;
}

export interface WorldCheckpoint {
  id: string;
  index: number;
  x: number;
  y: number;
  slopeRad: number;
  labelFa: string;
  passed: boolean;
  splitTimeSec: number | null;
  flashTimer: number;
}

export interface WorldStoneMarker {
  id: string;
  x: number;
  y: number;
  labelFa: string;
  meters: number;
}

export interface WorldPopupEvent {
  x: number;
  y: number;
  text: string;
  color: number;
  kind: 'coin' | 'fuel' | 'repair' | 'checkpoint' | 'stunt';
}

export interface WorldItemsStepEvents {
  coinsCollected: number;
  coinStreak: number;
  coinPositions: Array<{ x: number; y: number; value: number }>;
  fuelRefilled: boolean;
  toolboxCollected: boolean;
  checkpointPassed: WorldCheckpoint | null;
  outOfFuelJustTriggered: boolean;
  outOfFuelStopped: boolean;
  popups: WorldPopupEvent[];
}

export interface WorldItemsHudSnapshot {
  fuel: number; // 0..100
  isLowFuel: boolean;
  outOfFuel: boolean;
  runCoins: number;
  totalCoins: number;
  checkpointsPassed: number;
  totalCheckpoints: number;
  lastCheckpointToast: { labelFa: string; splitTimeSec: number } | null;
  repairToastActive: boolean;
  finishSlowMoScale: number;
}

const STORAGE_COINS_KEY = 'cg125_total_coins';

export const CHECKPOINT_DISTANCES = [100, 200] as const;
export const STONE_MARKER_DISTANCES = [50, 100, 150, 200, 250] as const;

export const FUEL_CONFIG = {
  maxFuel: 100,
  /** Idle drain per second (minimal so waiting at start never unfairly empties tank) */
  idleDrainPerSec: 0.3,
  /** Additional drain per second under full throttle */
  throttleDrainPerSec: 2.55,
  /** Fuel restored by collecting a red jerrycan */
  jerrycanRefillAmount: 50,
  lowFuelThreshold: 22,
};

function readPersistedCoins(): number {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_COINS_KEY);
      if (raw !== null) {
        const parsed = parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed >= 0) {
          return parsed;
        }
      }
    }
  } catch {
    // ignore storage access issues in restricted iframes / unit tests
  }
  return 0;
}

function writePersistedCoins(total: number): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_COINS_KEY, String(Math.max(0, Math.floor(total))));
    }
  } catch {
    // ignore storage quota / private mode issues
  }
}

function toPersianDigits(num: number | string): string {
  const map = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return String(num).replace(/\d/g, (d) => map[Number(d)] ?? d);
}

/**
 * Generates the curated 300m Stage One interactive layout strictly aligned to the single-source-of-truth
 * Planck terrain heights:
 * - Zero pickups floating awkwardly on flat spawn asphalt (all start past the launch stretch at x >= 44m!)
 * - 3 strategic red fuel jerrycans (68m, 156m, 254m)
 * - Gold coin arcs placed naturally along real hill crests & genuine jump flight trajectories
 * - 1 mid-course repair toolbox (184m) right before the Hero Jump
 * - 2 checkpoint gates (100m, 200m) + 3 weathered stone distance markers (50m, 150m, 250m)
 */
export function buildTrackWorldLayout(points: Vec2Point[]): {
  pickups: WorldPickup[];
  checkpoints: WorldCheckpoint[];
  stoneMarkers: WorldStoneMarker[];
} {
  const pickups: WorldPickup[] = [];
  let seq = 0;

  const addPickup = (
    kind: WorldPickupKind,
    x: number,
    hoverHeight: number,
    value: number,
    variant: 0 | 1 = 0,
    absoluteY?: number
  ) => {
    const groundY = sampleTerrainHeight(points, x);
    const y = absoluteY !== undefined ? Math.max(groundY + 0.72, absoluteY) : groundY + hoverHeight;
    const radius =
      kind === 'fuel'
        ? 1.15
        : kind === 'toolbox'
          ? 1.15
          : kind === 'coinStack'
            ? 1.05
            : 0.95;
    pickups.push({
      id: `${kind}_${seq++}`,
      kind,
      x,
      y,
      hoverHeight: y - groundY,
      value,
      radius,
      collected: false,
      phase: (seq * 0.85) % (Math.PI * 2),
      variant,
    });
  };

  const addCoinArc = (
    startX: number,
    endX: number,
    count: number,
    baseHover: number,
    arcLift: number,
    apexStack = false
  ) => {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const x = startX + (endX - startX) * t;
      const arc = Math.sin(t * Math.PI) * arcLift;
      const isApex = apexStack && i === Math.floor(count / 2);
      addPickup(isApex ? 'coinStack' : 'coin', x, baseHover + arc, isApex ? 5 : 1, (i % 2) as 0 | 1);
    }
  };

  const addBallisticCoinArc = (
    startX: number,
    endX: number,
    startY: number,
    endY: number,
    peakLift: number,
    count: number,
    apexStack = true
  ) => {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const x = startX + (endX - startX) * t;
      const linearY = startY + (endY - startY) * t;
      const y = linearY + Math.sin(t * Math.PI) * peakLift;
      const isApex = apexStack && i === Math.floor(count / 2);
      addPickup(isApex ? 'coinStack' : 'coin', x, 1.0, isApex ? 5 : 1, (i % 2) as 0 | 1, y);
    }
  };

  // --- 1. Strategic Red Fuel Jerrycans (spaced cleanly across the 300m stage without hiding stone markers) ---
  const fuelLocations = [
    { x: 68, hover: 0.72 },    // Exiting Crest #1 climbing into the desert ridge
    { x: 159.5, hover: 0.74 }, // Catch landing after Jump Valley #1 (clear of 150m stone at 156m)
    { x: 259.5, hover: 0.72 }, // Landing rollout after the Hero Jump (clear of 250m stone at 256m)
  ];
  for (const loc of fuelLocations) {
    addPickup('fuel', loc.x, loc.hover, FUEL_CONFIG.jerrycanRefillAmount, 0);
  }

  // --- 2. Mid-Course Repair Toolbox (on the calm shelf right before the Hero Jump) ---
  addPickup('toolbox', 184, 0.7, 1, 0);

  // --- 3. Gold Coin Arcs along real crests & genuine ballistic jump trajectories ---
  // Crest #1 arch (46..60m)
  addCoinArc(46, 60, 5, 0.85, 0.55, false);

  // Desert Ridge Crest #2 arch (82..96m)
  addCoinArc(82, 96, 5, 0.86, 0.62, true);

  // Jump Valley #1 true airborne trajectory arc (128..148m)
  const j1StartY = sampleTerrainHeight(points, 130) + 1.05;
  const j1EndY = sampleTerrainHeight(points, 148) + 0.95;
  addBallisticCoinArc(128, 148, j1StartY, j1EndY, 1.65, 5, true);

  // Camel-back rhythm rollers (166..178m)
  addCoinArc(166, 178, 4, 0.86, 0.36, false);

  // Signature Hero Jump soaring flight arc (217..244m)
  const heroStartY = sampleTerrainHeight(points, 219) + 1.15;
  const heroEndY = sampleTerrainHeight(points, 244) + 1.05;
  addBallisticCoinArc(217, 244, heroStartY, heroEndY, 2.25, 6, true);

  // Finish Straight lead-in line pulling eyes directly through the FINISH_X Finish Gate
  addCoinArc(START_X + 272, START_X + 292, 4, 0.82, 0.14, false);

  // --- 4. Checkpoint Gates (START_X + 100m, START_X + 200m) anchored to exact terrain slope ---
  const checkpoints: WorldCheckpoint[] = CHECKPOINT_DISTANCES.map((dist, idx) => {
    const worldX = START_X + dist;
    return {
      id: `cp_${idx + 1}`,
      index: idx + 1,
      x: worldX,
      y: sampleTerrainHeight(points, worldX),
      slopeRad: sampleTerrainSlope(points, worldX),
      labelFa: `چک‌پوینت ${toPersianDigits(idx + 1)}`,
      passed: false,
      splitTimeSec: null,
      flashTimer: 0,
    };
  });

  // --- 5. Weathered Stone Distance Markers on upper roadside shoulder (ALL 50m, 100m, 150m, 200m, 250m) ---
  //     100m & 200m stones sit 3.4m ahead of the Checkpoint Gantry so they never overlap the rear column
  const checkpointSet = new Set<number>(CHECKPOINT_DISTANCES);
  const stoneMarkers: WorldStoneMarker[] = STONE_MARKER_DISTANCES.map((meters) => {
    const worldX = START_X + meters - (checkpointSet.has(meters) ? 3.4 : 0);
    return {
      id: `stone_${meters}`,
      x: worldX,
      y: sampleTerrainHeight(points, worldX),
      labelFa: `${toPersianDigits(meters)} متر`,
      meters,
    };
  });

  return { pickups, checkpoints, stoneMarkers };
}

export interface WorldItemsOptions {
  disablePersistence?: boolean;
  initialTotalCoins?: number;
}

/**
 * Pure, decoupled gameplay loop controller for:
 * - Real-time fuel burn, jerrycan pickups, and natural Out-of-Fuel coast-to-stop
 * - Gold coin arcs, streak pitch counter, and persistent localStorage coin bank
 * - Mid-course repair toolbox
 * - Checkpoint gates with split times & lamp flash timers
 * - 300m Finish Gate subtle celebratory easing
 */
export class WorldItemsSystem {
  public readonly pickups: WorldPickup[];
  public readonly checkpoints: WorldCheckpoint[];
  public readonly stoneMarkers: WorldStoneMarker[];

  private readonly disablePersistence: boolean;
  private fuel = FUEL_CONFIG.maxFuel;
  private outOfFuel = false;
  private outOfFuelCoastTimer = 0;
  private outOfFuelStoppedEmitted = false;

  private runCoins = 0;
  private totalCoins = 0;
  private coinStreak = 0;
  private coinStreakTimer = 0;

  private lastCheckpointToast: { labelFa: string; splitTimeSec: number } | null = null;
  private checkpointToastTimer = 0;
  private repairToastTimer = 0;
  private finishSlowMoTimer = 0;
  private visualDamageRepaired = false;

  constructor(points: Vec2Point[], options: WorldItemsOptions = {}) {
    this.disablePersistence = options.disablePersistence ?? false;
    const layout = buildTrackWorldLayout(points);
    this.pickups = layout.pickups;
    this.checkpoints = layout.checkpoints;
    this.stoneMarkers = layout.stoneMarkers;
    this.totalCoins =
      options.initialTotalCoins ??
      (this.disablePersistence ? 0 : readPersistedCoins());
  }

  public getFuel(): number {
    return this.fuel;
  }

  public isOutOfFuel(): boolean {
    return this.outOfFuel;
  }

  public getRunCoins(): number {
    return this.runCoins;
  }

  public getTotalCoins(): number {
    return this.totalCoins;
  }

  public setTotalCoins(total: number): void {
    this.totalCoins = Math.max(0, Math.floor(Number.isFinite(total) ? total : 0));
  }

  public isVisualDamageRepaired(): boolean {
    return this.visualDamageRepaired;
  }

  public triggerFinishSlowMo(): void {
    this.finishSlowMoTimer = 0.65;
  }

  public getTimeScale(): number {
    if (this.finishSlowMoTimer <= 0) return 1;
    // Gentle cinematic ease (0.76x -> 1.0x) so Honda rolls briskly & smoothly through the locked finish tunnel
    const t = Math.min(1, this.finishSlowMoTimer / 0.65);
    return 0.76 + (1 - t) * 0.24;
  }

  public reset(): void {
    this.fuel = FUEL_CONFIG.maxFuel;
    this.outOfFuel = false;
    this.outOfFuelCoastTimer = 0;
    this.outOfFuelStoppedEmitted = false;
    this.runCoins = 0;
    this.coinStreak = 0;
    this.coinStreakTimer = 0;
    this.lastCheckpointToast = null;
    this.checkpointToastTimer = 0;
    this.repairToastTimer = 0;
    this.finishSlowMoTimer = 0;
    this.visualDamageRepaired = false;

    for (let i = 0; i < this.pickups.length; i++) {
      this.pickups[i].collected = false;
    }
    for (let i = 0; i < this.checkpoints.length; i++) {
      this.checkpoints[i].passed = false;
      this.checkpoints[i].splitTimeSec = null;
      this.checkpoints[i].flashTimer = 0;
    }
  }

  /**
   * Advances fuel economy, pickup collisions, checkpoints, and timers by `dt` seconds.
   * Uses the Honda chassis center + wheel bounds for forgiving, responsive mobile pickup feel.
   */
  public update(params: {
    dt: number;
    bikeX: number;
    bikeY: number;
    speedKmh: number;
    throttle: number;
    runTime: number;
    activeRun: boolean;
    crashed: boolean;
    finished: boolean;
  }): WorldItemsStepEvents {
    const dt = Math.max(0, Math.min(params.dt, 0.05));
    const events: WorldItemsStepEvents = {
      coinsCollected: 0,
      coinStreak: this.coinStreak,
      coinPositions: [],
      fuelRefilled: false,
      toolboxCollected: false,
      checkpointPassed: null,
      outOfFuelJustTriggered: false,
      outOfFuelStopped: false,
      popups: [],
    };

    if (this.finishSlowMoTimer > 0) {
      this.finishSlowMoTimer = Math.max(0, this.finishSlowMoTimer - dt);
    }

    if (this.checkpointToastTimer > 0) {
      this.checkpointToastTimer = Math.max(0, this.checkpointToastTimer - dt);
      if (this.checkpointToastTimer === 0) {
        this.lastCheckpointToast = null;
      }
    }
    if (this.repairToastTimer > 0) {
      this.repairToastTimer = Math.max(0, this.repairToastTimer - dt);
    }
    if (this.coinStreakTimer > 0) {
      this.coinStreakTimer = Math.max(0, this.coinStreakTimer - dt);
      if (this.coinStreakTimer === 0) {
        this.coinStreak = 0;
      }
    }

    for (let i = 0; i < this.checkpoints.length; i++) {
      if (this.checkpoints[i].flashTimer > 0) {
        this.checkpoints[i].flashTimer = Math.max(0, this.checkpoints[i].flashTimer - dt);
      }
    }

    if (!params.activeRun || params.crashed || params.finished) {
      return events;
    }

    // 1. Real-time Fuel Economy
    if (!this.outOfFuel) {
      const clampedThrottle = Math.max(0, Math.min(1, params.throttle));
      const burnRate =
        FUEL_CONFIG.idleDrainPerSec + clampedThrottle * FUEL_CONFIG.throttleDrainPerSec;
      this.fuel = Math.max(0, this.fuel - burnRate * dt);
      if (this.fuel <= 0.001) {
        this.fuel = 0;
        this.outOfFuel = true;
        this.outOfFuelCoastTimer = 0;
        events.outOfFuelJustTriggered = true;
      }
    } else if (!this.outOfFuelStoppedEmitted) {
      this.outOfFuelCoastTimer += dt;
      // Let bike coast naturally to a stop (or max 2.8s if rolling down a long slope)
      if ((params.speedKmh < 2.2 && this.outOfFuelCoastTimer > 0.65) || this.outOfFuelCoastTimer >= 2.8) {
        this.outOfFuelStoppedEmitted = true;
        events.outOfFuelStopped = true;
      }
    }

    // 2. Pickup Collision Checks (slightly generous hitbox centered over bike + rider silhouette)
    const riderCenterX = params.bikeX + 0.05;
    const riderCenterY = params.bikeY + 0.35;

    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (p.collected) continue;
      // Fast horizontal reject
      if (Math.abs(p.x - riderCenterX) > p.radius + 1.05) continue;

      const dx = p.x - riderCenterX;
      const dy = p.y - riderCenterY;
      // Elliptical hitbox matching motorcycle length (wider in X, tall enough for wheelies)
      const hitDistSq = (dx / (p.radius * 1.18)) ** 2 + (dy / (p.radius * 1.12)) ** 2;
      if (hitDistSq <= 1.0) {
        p.collected = true;

        if (p.kind === 'fuel') {
          this.fuel = Math.min(FUEL_CONFIG.maxFuel, this.fuel + p.value);
          this.outOfFuel = false;
          this.outOfFuelCoastTimer = 0;
          this.outOfFuelStoppedEmitted = false;
          events.fuelRefilled = true;
          events.popups.push({
            x: p.x,
            y: p.y + 0.45,
            text: '+سوخت',
            color: 0xff6b3d,
            kind: 'fuel',
          });
        } else if (p.kind === 'coin' || p.kind === 'coinStack') {
          this.runCoins += p.value;
          this.totalCoins += p.value;
          if (!this.disablePersistence) {
            writePersistedCoins(this.totalCoins);
          }
          this.coinStreak = Math.min(10, this.coinStreak + 1);
          this.coinStreakTimer = 1.45;
          events.coinsCollected += p.value;
          events.coinStreak = this.coinStreak;
          events.coinPositions.push({ x: p.x, y: p.y, value: p.value });
          events.popups.push({
            x: p.x,
            y: p.y + 0.35,
            text: `+${toPersianDigits(p.value)}`,
            color: 0xffd24c,
            kind: 'coin',
          });
        } else if (p.kind === 'toolbox') {
          this.visualDamageRepaired = true;
          this.repairToastTimer = 2.6;
          events.toolboxCollected = true;
          events.popups.push({
            x: p.x,
            y: p.y + 0.48,
            text: 'موتور تعمیر شد!',
            color: 0x5eead4,
            kind: 'repair',
          });
        }
      }
    }

    // 3. Checkpoint Gates (START_X + 100m, START_X + 200m)
    for (let i = 0; i < this.checkpoints.length; i++) {
      const cp = this.checkpoints[i];
      if (!cp.passed && params.bikeX >= cp.x && params.bikeX <= cp.x + 8 && params.bikeX < FINISH_X) {
        cp.passed = true;
        cp.splitTimeSec = params.runTime;
        cp.flashTimer = 2.6;
        this.lastCheckpointToast = {
          labelFa: cp.labelFa,
          splitTimeSec: params.runTime,
        };
        this.checkpointToastTimer = 2.8;
        events.checkpointPassed = cp;
        events.popups.push({
          x: cp.x,
          y: cp.y + 2.4,
          text: `${cp.labelFa} ✓`,
          color: 0x4ade80,
          kind: 'checkpoint',
        });
      }
    }

    return events;
  }

  public getHudSnapshot(): WorldItemsHudSnapshot {
    let passedCount = 0;
    for (let i = 0; i < this.checkpoints.length; i++) {
      if (this.checkpoints[i].passed) passedCount++;
    }
    return {
      fuel: this.fuel,
      isLowFuel: this.fuel <= FUEL_CONFIG.lowFuelThreshold,
      outOfFuel: this.outOfFuel,
      runCoins: this.runCoins,
      totalCoins: this.totalCoins,
      checkpointsPassed: passedCount,
      totalCheckpoints: this.checkpoints.length,
      lastCheckpointToast: this.lastCheckpointToast,
      repairToastActive: this.repairToastTimer > 0,
      finishSlowMoScale: this.getTimeScale(),
    };
  }
}

export function computeStageStars(params: {
  finished: boolean;
  runTime: number;
  runCoins: number;
  bestWheelieDistance: number;
}): 0 | 1 | 2 | 3 {
  if (!params.finished) return 0;
  let stars: 1 | 2 | 3 = 1;
  if (params.runTime > 0 && params.runTime <= 34) {
    stars = 2;
  }
  if (
    stars === 2 &&
    (params.runCoins >= 12 || params.bestWheelieDistance >= 5 || params.runTime <= 24)
  ) {
    stars = 3;
  } else if (stars === 1 && (params.runCoins >= 12 || params.bestWheelieDistance >= 5)) {
    stars = 2;
  }
  return stars;
}
