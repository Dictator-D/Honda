import { DEFAULT_TUNING, PhysicsTuning } from '../config/tuning';
import { getEngineAudioProfile, EngineAudioProfile } from './engineProfiles';
import { START_X } from './terrain';

export type UpgradePartId = 'engine' | 'suspension' | 'tires' | 'exhaust';

export interface GarageUpgrades {
  engine: number; // 1..5
  suspension: number; // 1..5
  tires: number; // 1..5
  exhaust: number; // 1..5
}

export interface LivePhysicsSettings {
  motorTorque: number; // 100..400 (default 210)
  springFrequency: number; // 2.0..8.0 (default 4.4)
  tireFriction: number; // 0.8..2.5 (default 1.50)
  airControl: number; // 50..500 (default 240)
}

export interface GarageGameSettings {
  masterVolume: number; // 0..1
  musicVolume: number; // 0..1
  sfxVolume: number; // 0..1
  voiceVolume: number; // 0..1
  muted: boolean;
  hudScale: number; // 0.8..1.2
  hudOpacity: number; // 0.55..1.0
  showFps: boolean;
  cameraShake: boolean;
  haptics: boolean;
}

export interface GarageSaveData {
  version: 1;
  playerName: string;
  coins: number;
  bestStage1TimeMs: number | null;
  bestWheelieMeters: number;
  upgrades: GarageUpgrades;
  livePhysics: LivePhysicsSettings;
  settings: GarageGameSettings;
}

export interface GarageStatBars {
  speed: number; // 0..100
  acceleration: number; // 0..100
  balance: number; // 0..100
  totalPower: number; // 4..20
  maxPower: 20;
}

export const GARAGE_SAVE_KEY = 'cg125_garage_save_v1';
export const LEGACY_COINS_KEY = 'cg125_total_coins';

export const UPGRADE_COSTS: Readonly<Record<UpgradePartId, readonly [number, number, number, number]>> = {
  engine: [600, 1200, 2200, 3800],
  suspension: [450, 800, 1600, 2800],
  tires: [550, 1100, 1900, 3200],
  exhaust: [500, 900, 1700, 3000],
};

export const LIVE_PHYSICS_LIMITS = {
  motorTorque: { min: 100, max: 400, step: 5, defaultVal: 210 },
  springFrequency: { min: 2.0, max: 8.0, step: 0.1, defaultVal: 4.4 },
  tireFriction: { min: 0.8, max: 2.5, step: 0.05, defaultVal: 1.5 },
  airControl: { min: 50, max: 500, step: 10, defaultVal: 240 },
} as const;

export const DEFAULT_LIVE_PHYSICS: Readonly<LivePhysicsSettings> = {
  motorTorque: 210,
  springFrequency: 4.4,
  tireFriction: 1.5,
  airControl: 240,
};

export const DEFAULT_GAME_SETTINGS: Readonly<GarageGameSettings> = {
  masterVolume: 0.85,
  musicVolume: 0.7,
  sfxVolume: 0.9,
  voiceVolume: 1.0,
  muted: false,
  hudScale: 1.0,
  hudOpacity: 0.92,
  showFps: true,
  cameraShake: true,
  haptics: true,
};

export const DEFAULT_GARAGE_SAVE: Readonly<GarageSaveData> = {
  version: 1,
  playerName: 'حسین',
  coins: 2500,
  bestStage1TimeMs: null,
  bestWheelieMeters: 0,
  upgrades: {
    engine: 1,
    suspension: 1,
    tires: 1,
    exhaust: 1,
  },
  livePhysics: { ...DEFAULT_LIVE_PHYSICS },
  settings: { ...DEFAULT_GAME_SETTINGS },
};

export const LAUNCH_COUNTDOWN_SECONDS = 3.0;
export const LAUNCH_MIN_DISPLACEMENT_M = 0.8;
export const LAUNCH_MIN_SPEED_MS = 1.8;

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'] as const;

export function toPersianDigits(input: number | string): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
}

export function formatPersianNumber(n: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(n) ? n : 0));
  const grouped = safe.toLocaleString('en-US');
  return toPersianDigits(grouped);
}

export function formatPersianCoins(n: number): string {
  return `${formatPersianNumber(n)} سکه`;
}

function clamp(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function clampInt(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, Math.round(v)));
}

export function cloneGarageSave(save: GarageSaveData): GarageSaveData {
  return {
    version: 1,
    playerName: save.playerName,
    coins: save.coins,
    bestStage1TimeMs: save.bestStage1TimeMs,
    bestWheelieMeters: save.bestWheelieMeters,
    upgrades: { ...save.upgrades },
    livePhysics: { ...save.livePhysics },
    settings: { ...save.settings },
  };
}

export function validateGarageSave(raw: unknown): GarageSaveData {
  const base = cloneGarageSave(DEFAULT_GARAGE_SAVE as GarageSaveData);
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  const rawName = typeof obj.playerName === 'string' ? obj.playerName.trim() : '';
  base.playerName = rawName.length > 0 ? rawName.slice(0, 24) : DEFAULT_GARAGE_SAVE.playerName;

  base.coins = clampInt(Number(obj.coins), 0, 99_999_999, DEFAULT_GARAGE_SAVE.coins);

  if (obj.bestStage1TimeMs === null || obj.bestStage1TimeMs === undefined) {
    base.bestStage1TimeMs = null;
  } else {
    const t = Number(obj.bestStage1TimeMs);
    base.bestStage1TimeMs = Number.isFinite(t) && t > 1000 ? Math.round(t) : null;
  }

  base.bestWheelieMeters = clamp(
    Number(obj.bestWheelieMeters),
    0,
    5000,
    DEFAULT_GARAGE_SAVE.bestWheelieMeters
  );

  const upg = (obj.upgrades && typeof obj.upgrades === 'object' ? obj.upgrades : {}) as Record<
    string,
    unknown
  >;
  base.upgrades = {
    engine: clampInt(Number(upg.engine), 1, 5, 1),
    suspension: clampInt(Number(upg.suspension), 1, 5, 1),
    tires: clampInt(Number(upg.tires), 1, 5, 1),
    exhaust: clampInt(Number(upg.exhaust), 1, 5, 1),
  };

  const lp = (obj.livePhysics && typeof obj.livePhysics === 'object'
    ? obj.livePhysics
    : {}) as Record<string, unknown>;
  base.livePhysics = {
    motorTorque: clamp(
      Number(lp.motorTorque),
      LIVE_PHYSICS_LIMITS.motorTorque.min,
      LIVE_PHYSICS_LIMITS.motorTorque.max,
      DEFAULT_LIVE_PHYSICS.motorTorque
    ),
    springFrequency: Number(
      clamp(
        Number(lp.springFrequency),
        LIVE_PHYSICS_LIMITS.springFrequency.min,
        LIVE_PHYSICS_LIMITS.springFrequency.max,
        DEFAULT_LIVE_PHYSICS.springFrequency
      ).toFixed(1)
    ),
    tireFriction: Number(
      clamp(
        Number(lp.tireFriction),
        LIVE_PHYSICS_LIMITS.tireFriction.min,
        LIVE_PHYSICS_LIMITS.tireFriction.max,
        DEFAULT_LIVE_PHYSICS.tireFriction
      ).toFixed(2)
    ),
    airControl: clampInt(
      Number(lp.airControl),
      LIVE_PHYSICS_LIMITS.airControl.min,
      LIVE_PHYSICS_LIMITS.airControl.max,
      DEFAULT_LIVE_PHYSICS.airControl
    ),
  };

  const st = (obj.settings && typeof obj.settings === 'object' ? obj.settings : {}) as Record<
    string,
    unknown
  >;
  base.settings = {
    masterVolume: clamp(Number(st.masterVolume), 0, 1, DEFAULT_GAME_SETTINGS.masterVolume),
    musicVolume: clamp(Number(st.musicVolume), 0, 1, DEFAULT_GAME_SETTINGS.musicVolume),
    sfxVolume: clamp(Number(st.sfxVolume), 0, 1, DEFAULT_GAME_SETTINGS.sfxVolume),
    voiceVolume: clamp(Number(st.voiceVolume), 0, 1, DEFAULT_GAME_SETTINGS.voiceVolume),
    muted: typeof st.muted === 'boolean' ? st.muted : DEFAULT_GAME_SETTINGS.muted,
    hudScale: Number(clamp(Number(st.hudScale), 0.8, 1.2, DEFAULT_GAME_SETTINGS.hudScale).toFixed(2)),
    hudOpacity: Number(
      clamp(Number(st.hudOpacity), 0.55, 1.0, DEFAULT_GAME_SETTINGS.hudOpacity).toFixed(2)
    ),
    showFps: typeof st.showFps === 'boolean' ? st.showFps : DEFAULT_GAME_SETTINGS.showFps,
    cameraShake:
      typeof st.cameraShake === 'boolean' ? st.cameraShake : DEFAULT_GAME_SETTINGS.cameraShake,
    haptics: typeof st.haptics === 'boolean' ? st.haptics : DEFAULT_GAME_SETTINGS.haptics,
  };

  return base;
}

export function loadGarageSave(storage?: Pick<Storage, 'getItem' | 'setItem'> | null): GarageSaveData {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;

  if (!store) {
    return cloneGarageSave(DEFAULT_GARAGE_SAVE as GarageSaveData);
  }

  try {
    const raw = store.getItem(GARAGE_SAVE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return validateGarageSave(parsed);
    }

    // First-time load of versioned garage save: preserve any prior earned coins above 2,500
    const initial = cloneGarageSave(DEFAULT_GARAGE_SAVE as GarageSaveData);
    const legacyRaw = store.getItem(LEGACY_COINS_KEY);
    if (legacyRaw !== null) {
      const legacyCoins = parseInt(legacyRaw, 10);
      if (Number.isFinite(legacyCoins) && legacyCoins > initial.coins) {
        initial.coins = legacyCoins;
      }
    }
    saveGarageSave(initial, store);
    return initial;
  } catch {
    return cloneGarageSave(DEFAULT_GARAGE_SAVE as GarageSaveData);
  }
}

export function saveGarageSave(
  save: GarageSaveData,
  storage?: Pick<Storage, 'setItem'> | null
): GarageSaveData {
  const validated = validateGarageSave(save);
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;

  if (store) {
    try {
      store.setItem(GARAGE_SAVE_KEY, JSON.stringify(validated));
      store.setItem(LEGACY_COINS_KEY, String(validated.coins));
    } catch {
      // Ignore storage quota / restricted iframe errors gracefully
    }
  }
  return validated;
}

export function getUpgradeCost(part: UpgradePartId, currentLevel: number): number | null {
  const lvl = clampInt(currentLevel, 1, 5, 1);
  if (lvl >= 5) return null;
  return UPGRADE_COSTS[part][lvl - 1];
}

export function hasAffordableUpgrade(save: GarageSaveData): boolean {
  const parts: UpgradePartId[] = ['engine', 'suspension', 'tires', 'exhaust'];
  for (const part of parts) {
    const cost = getUpgradeCost(part, save.upgrades[part]);
    if (cost !== null && save.coins >= cost) {
      return true;
    }
  }
  return false;
}

export interface UpgradePurchaseResult {
  ok: boolean;
  reason?: 'max_level' | 'insufficient_coins';
  cost: number;
  newLevel: number;
  nextSave: GarageSaveData;
}

export function purchaseUpgrade(
  save: GarageSaveData,
  part: UpgradePartId
): UpgradePurchaseResult {
  const currentLevel = clampInt(save.upgrades[part], 1, 5, 1);
  const cost = getUpgradeCost(part, currentLevel);
  if (cost === null) {
    return {
      ok: false,
      reason: 'max_level',
      cost: 0,
      newLevel: 5,
      nextSave: save,
    };
  }
  if (save.coins < cost) {
    return {
      ok: false,
      reason: 'insufficient_coins',
      cost,
      newLevel: currentLevel,
      nextSave: save,
    };
  }

  const nextSave = cloneGarageSave(save);
  nextSave.coins -= cost;
  nextSave.upgrades[part] = currentLevel + 1;
  return {
    ok: true,
    cost,
    newLevel: currentLevel + 1,
    nextSave,
  };
}

/**
 * Computes real Planck.js motorcycle physics parameters from the player's
 * permanent Part Upgrades AND Live Physics sliders.
 * - At Lv 1 + default sliders (210, 4.4, 1.50, 240), matches the calibrated Stage 1 baseline cleanly.
 * - Upgrading any part or dragging any slider produces immediate, measurable physics changes.
 */
export function computeEffectivePhysicsTuning(save: Pick<GarageSaveData, 'upgrades' | 'livePhysics'>): PhysicsTuning {
  const u = save.upgrades;
  const lp = save.livePhysics;

  const engineBonus = (clampInt(u.engine, 1, 5, 1) - 1) * 0.1; // +10% torque ceiling / lvl
  const speedBonus = (clampInt(u.engine, 1, 5, 1) - 1) * 0.07; // +7% top speed / lvl
  const exhaustBonus = (clampInt(u.exhaust, 1, 5, 1) - 1) * 0.09; // +9% low-end launch & snappiness / lvl
  const suspensionBonus = (clampInt(u.suspension, 1, 5, 1) - 1) * 0.12; // +12% damping / lvl
  const tireBonus = (clampInt(u.tires, 1, 5, 1) - 1) * 0.12; // +0.12 friction / lvl

  const motorRatio = lp.motorTorque / DEFAULT_LIVE_PHYSICS.motorTorque;
  const springRatio = lp.springFrequency / DEFAULT_LIVE_PHYSICS.springFrequency;
  const airRatio = lp.airControl / DEFAULT_LIVE_PHYSICS.airControl;

  const engineTorque = Number(
    (DEFAULT_TUNING.engineTorque * motorRatio * (1 + engineBonus + exhaustBonus * 0.72)).toFixed(1)
  );
  const maxWheelSpeed = Number(
    (DEFAULT_TUNING.maxWheelSpeed * (0.86 + 0.14 * motorRatio) * (1 + speedBonus)).toFixed(2)
  );
  const frontSpringHz = Number((DEFAULT_TUNING.frontSpringHz * springRatio).toFixed(2));
  const rearSpringHz = Number((DEFAULT_TUNING.rearSpringHz * springRatio).toFixed(2));
  const frontDamping = Number(
    Math.min(1.24, DEFAULT_TUNING.frontDamping * (1 + suspensionBonus)).toFixed(3)
  );
  const rearDamping = Number(
    Math.min(1.26, DEFAULT_TUNING.rearDamping * (1 + suspensionBonus)).toFixed(3)
  );
  const tireFriction = Number(
    Math.max(0.75, DEFAULT_TUNING.tireFriction + (lp.tireFriction - DEFAULT_LIVE_PHYSICS.tireFriction) + tireBonus).toFixed(2)
  );
  const airControlTorque = Number((DEFAULT_TUNING.airControlTorque * airRatio).toFixed(1));
  const leanTorque = Number(
    (
      DEFAULT_TUNING.leanTorque *
      (0.92 + 0.08 * motorRatio) *
      (1 + (clampInt(u.suspension, 1, 5, 1) - 1) * 0.03)
    ).toFixed(1)
  );

  return {
    ...DEFAULT_TUNING,
    engineTorque,
    maxWheelSpeed,
    frontSpringHz,
    frontDamping,
    rearSpringHz,
    rearDamping,
    leanTorque,
    airControlTorque,
    tireFriction,
  };
}

/**
 * Modulates the Honda CG 125 audio profile based on the player's Exhaust upgrade level (1..5),
 * adding richer low-end warmth, crisp harmonic rasp, and lively deceleration pops at higher levels.
 */
export function buildEngineAudioProfileForUpgrade(exhaustLevel: number): EngineAudioProfile {
  const base = getEngineAudioProfile('honda_cg125');
  const lvl = clampInt(exhaustLevel, 1, 5, 1) - 1;
  if (lvl === 0) return base;
  return {
    ...base,
    subMix: Math.min(0.98, base.subMix + lvl * 0.045),
    gritMix: Math.min(0.30, base.gritMix + lvl * 0.032),
    filterIdleHz: base.filterIdleHz + lvl * 28,
    filterRedlineHz: base.filterRedlineHz + lvl * 95,
    filterThrottleBoostHz: base.filterThrottleBoostHz + lvl * 55,
    decelPopBaseHz: base.decelPopBaseHz + lvl * 12,
    decelPopGain: Math.min(0.22, base.decelPopGain + lvl * 0.024),
  };
}

export function computeGarageStats(
  save: Pick<GarageSaveData, 'upgrades' | 'livePhysics'>
): GarageStatBars {
  const u = save.upgrades;
  const lp = save.livePhysics;

  const totalPower =
    clampInt(u.engine, 1, 5, 1) +
    clampInt(u.suspension, 1, 5, 1) +
    clampInt(u.tires, 1, 5, 1) +
    clampInt(u.exhaust, 1, 5, 1);

  const motorNorm = (lp.motorTorque - 100) / 300;
  const springNorm = (lp.springFrequency - 2.0) / 6.0;
  const frictionNorm = (lp.tireFriction - 0.8) / 1.7;
  const airNorm = (lp.airControl - 50) / 450;

  const speed = Math.round(
    clamp(38 + (u.engine - 1) * 9.5 + (u.exhaust - 1) * 2.5 + motorNorm * 16, 20, 99, 52)
  );
  const acceleration = Math.round(
    clamp(
      34 +
        (u.exhaust - 1) * 7.5 +
        (u.engine - 1) * 5.0 +
        (u.tires - 1) * 3.0 +
        motorNorm * 12 +
        frictionNorm * 10,
      20,
      99,
      50
    )
  );
  const balance = Math.round(
    clamp(
      36 +
        (u.suspension - 1) * 8.5 +
        (u.tires - 1) * 3.5 +
        airNorm * 14 +
        springNorm * 6 +
        frictionNorm * 4,
      20,
      99,
      54
    )
  );

  return {
    speed,
    acceleration,
    balance,
    totalPower,
    maxPower: 20,
  };
}

export function computeStageClearBonusCoins(stars: 0 | 1 | 2 | 3): number {
  if (stars === 3) return 500;
  if (stars === 2) return 300;
  if (stars === 1) return 150;
  return 0;
}

export function computeStuntBonusCoins(
  bestRearWheelieDist: number,
  bestFrontWheelieDist: number
): number {
  const combined = Math.max(0, bestRearWheelieDist) + Math.max(0, bestFrontWheelieDist);
  if (combined < 2) return 0;
  return Math.min(250, Math.round(combined * 2.5));
}

export function resetPhysicsAndSettingsPreservingEconomy(save: GarageSaveData): GarageSaveData {
  const next = cloneGarageSave(save);
  next.livePhysics = { ...DEFAULT_LIVE_PHYSICS };
  next.settings = { ...DEFAULT_GAME_SETTINGS };
  return next;
}

export function serializeGarageJson(save: GarageSaveData): string {
  return JSON.stringify(
    {
      version: save.version,
      playerName: save.playerName,
      upgrades: save.upgrades,
      livePhysics: save.livePhysics,
      settings: save.settings,
      effectivePhysicsTuning: computeEffectivePhysicsTuning(save),
    },
    null,
    2
  );
}

export function computeEffectiveAudioVolumes(settings: GarageGameSettings): {
  muted: boolean;
  music: number;
  sfx: number;
  voice: number;
} {
  const master = clamp(settings.masterVolume, 0, 1, 0.85);
  return {
    muted: settings.muted,
    music: Number((settings.musicVolume * master * 0.65).toFixed(3)),
    sfx: Number((settings.sfxVolume * master).toFixed(3)),
    voice: Number((settings.voiceVolume * master).toFixed(3)),
  };
}

export function isValidLaunchMovement(params: {
  throttleActive: boolean;
  bikeX: number;
  forwardSpeedMs: number;
}): boolean {
  if (!params.throttleActive) return false;
  const displacement = params.bikeX - START_X;
  return displacement >= LAUNCH_MIN_DISPLACEMENT_M || params.forwardSpeedMs >= LAUNCH_MIN_SPEED_MS;
}

export function evaluateLaunchCountdownStep(params: {
  launchTimer: number;
  dt: number;
  throttleActive: boolean;
  bikeX: number;
  forwardSpeedMs: number;
}): {
  nextTimer: number;
  status: 'counting' | 'launched' | 'timeout';
} {
  if (
    isValidLaunchMovement({
      throttleActive: params.throttleActive,
      bikeX: params.bikeX,
      forwardSpeedMs: params.forwardSpeedMs,
    })
  ) {
    return {
      nextTimer: Math.max(0, params.launchTimer),
      status: 'launched',
    };
  }
  const nextTimer = Math.max(0, params.launchTimer - Math.max(0, params.dt));
  if (nextTimer <= 0) {
    return {
      nextTimer: 0,
      status: 'timeout',
    };
  }
  return {
    nextTimer,
    status: 'counting',
  };
}
