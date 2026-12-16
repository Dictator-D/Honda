import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GARAGE_SAVE,
  DEFAULT_LIVE_PHYSICS,
  GARAGE_SAVE_KEY,
  LAUNCH_COUNTDOWN_SECONDS,
  UPGRADE_COSTS,
  buildEngineAudioProfileForUpgrade,
  computeEffectiveAudioVolumes,
  computeEffectivePhysicsTuning,
  computeGarageStats,
  computeStageClearBonusCoins,
  computeStuntBonusCoins,
  evaluateLaunchCountdownStep,
  formatPersianCoins,
  getUpgradeCost,
  hasAffordableUpgrade,
  loadGarageSave,
  purchaseUpgrade,
  resetPhysicsAndSettingsPreservingEconomy,
  saveGarageSave,
  serializeGarageJson,
  validateGarageSave,
} from './garageStore';
import { START_X } from './terrain';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

test('garageStore seeds first-time players with 2,500 coins and validates persisted saves cleanly', () => {
  const storage = createMemoryStorage();
  const initial = loadGarageSave(storage);

  assert.equal(initial.version, 1);
  assert.equal(initial.playerName, 'حسین');
  assert.equal(initial.coins, 2500);
  assert.deepEqual(initial.upgrades, { engine: 1, suspension: 1, tires: 1, exhaust: 1 });
  assert.deepEqual(initial.livePhysics, DEFAULT_LIVE_PHYSICS);
  assert.equal(formatPersianCoins(initial.coins), '۲,۵۰۰ سکه');
  assert.ok(storage.getItem(GARAGE_SAVE_KEY) !== null);

  // Corrupted values clamp cleanly
  const clamped = validateGarageSave({
    playerName: '   ',
    coins: -999,
    upgrades: { engine: 99, suspension: 0, tires: 3, exhaust: -2 },
    livePhysics: { motorTorque: 900, springFrequency: 0.2, tireFriction: 9, airControl: 10 },
    settings: { hudScale: 3.0, hudOpacity: 0.1, muted: true },
  });
  assert.equal(clamped.playerName, 'حسین');
  assert.equal(clamped.coins, 0);
  assert.equal(clamped.upgrades.engine, 5);
  assert.equal(clamped.upgrades.suspension, 1);
  assert.equal(clamped.upgrades.tires, 3);
  assert.equal(clamped.upgrades.exhaust, 1);
  assert.equal(clamped.livePhysics.motorTorque, 400);
  assert.equal(clamped.livePhysics.springFrequency, 2.0);
  assert.equal(clamped.livePhysics.tireFriction, 2.5);
  assert.equal(clamped.livePhysics.airControl, 50);
  assert.equal(clamped.settings.hudScale, 1.2);
  assert.equal(clamped.settings.hudOpacity, 0.55);
  assert.equal(clamped.settings.muted, true);
});

test('garageStore purchaseUpgrade deducts exact coins, blocks insufficient funds, and respects Lv 5 cap', () => {
  const storage = createMemoryStorage();
  let save = loadGarageSave(storage);
  assert.equal(hasAffordableUpgrade(save), true);

  // Lv1 -> Lv2 engine costs 600
  assert.equal(getUpgradeCost('engine', 1), UPGRADE_COSTS.engine[0]);
  const r1 = purchaseUpgrade(save, 'engine');
  assert.equal(r1.ok, true);
  assert.equal(r1.cost, 600);
  assert.equal(r1.newLevel, 2);
  assert.equal(r1.nextSave.coins, 1900);
  assert.equal(r1.nextSave.upgrades.engine, 2);
  save = saveGarageSave(r1.nextSave, storage);

  // Lv2 -> Lv3 engine costs 1200 -> leaves 700
  const r2 = purchaseUpgrade(save, 'engine');
  assert.equal(r2.ok, true);
  assert.equal(r2.nextSave.coins, 700);
  assert.equal(r2.nextSave.upgrades.engine, 3);
  save = saveGarageSave(r2.nextSave, storage);

  // Lv3 -> Lv4 engine costs 2200 -> insufficient!
  const rFail = purchaseUpgrade(save, 'engine');
  assert.equal(rFail.ok, false);
  assert.equal(rFail.reason, 'insufficient_coins');
  assert.equal(rFail.nextSave.coins, 700);
  assert.equal(rFail.nextSave.upgrades.engine, 3);

  // Reloading from storage restores exact updated coins & level
  const reloaded = loadGarageSave(storage);
  assert.equal(reloaded.coins, 700);
  assert.equal(reloaded.upgrades.engine, 3);

  // Max level guard
  reloaded.upgrades.engine = 5;
  reloaded.coins = 99999;
  const rMax = purchaseUpgrade(reloaded, 'engine');
  assert.equal(rMax.ok, false);
  assert.equal(rMax.reason, 'max_level');
  assert.equal(getUpgradeCost('engine', 5), null);
});

test('part upgrades and live physics sliders measurably update Planck tuning, exhaust profile, and stat bars', () => {
  const base = validateGarageSave(DEFAULT_GARAGE_SAVE);
  const baseTuning = computeEffectivePhysicsTuning(base);
  const baseStats = computeGarageStats(base);

  const upgraded = validateGarageSave({
    ...base,
    upgrades: { engine: 4, suspension: 3, tires: 4, exhaust: 5 },
    livePhysics: { motorTorque: 320, springFrequency: 6.2, tireFriction: 2.1, airControl: 380 },
  });
  const nextTuning = computeEffectivePhysicsTuning(upgraded);
  const nextStats = computeGarageStats(upgraded);

  assert.ok(nextTuning.engineTorque > baseTuning.engineTorque * 1.4);
  assert.ok(nextTuning.maxWheelSpeed > baseTuning.maxWheelSpeed * 1.15);
  assert.ok(nextTuning.frontSpringHz > baseTuning.frontSpringHz);
  assert.ok(nextTuning.rearDamping > baseTuning.rearDamping);
  assert.ok(nextTuning.tireFriction > baseTuning.tireFriction);
  assert.ok(nextTuning.airControlTorque > baseTuning.airControlTorque);

  assert.ok(nextStats.speed > baseStats.speed);
  assert.ok(nextStats.acceleration > baseStats.acceleration);
  assert.ok(nextStats.balance > baseStats.balance);
  assert.equal(nextStats.totalPower, 16);

  const lv1Exhaust = buildEngineAudioProfileForUpgrade(1);
  const lv5Exhaust = buildEngineAudioProfileForUpgrade(5);
  assert.ok(lv5Exhaust.gritMix > lv1Exhaust.gritMix);
  assert.ok(lv5Exhaust.decelPopGain > lv1Exhaust.decelPopGain);
});

test('resetPhysicsAndSettingsPreservingEconomy restores defaults without wiping coins or upgrades', () => {
  const dirty = validateGarageSave({
    ...DEFAULT_GARAGE_SAVE,
    coins: 4320,
    upgrades: { engine: 4, suspension: 2, tires: 3, exhaust: 2 },
    livePhysics: { motorTorque: 360, springFrequency: 7.1, tireFriction: 2.2, airControl: 420 },
    settings: { masterVolume: 0.4, hudScale: 1.15, showFps: false },
  });
  const reset = resetPhysicsAndSettingsPreservingEconomy(dirty);
  assert.equal(reset.coins, 4320);
  assert.deepEqual(reset.upgrades, { engine: 4, suspension: 2, tires: 3, exhaust: 2 });
  assert.deepEqual(reset.livePhysics, DEFAULT_LIVE_PHYSICS);
  assert.equal(reset.settings.hudScale, 1.0);
  assert.equal(reset.settings.showFps, true);

  const parsedJson = JSON.parse(serializeGarageJson(reset));
  assert.equal(parsedJson.upgrades.engine, 4);
  assert.equal(parsedJson.livePhysics.motorTorque, 210);
  assert.ok(parsedJson.effectivePhysicsTuning.engineTorque > 300);

  const vols = computeEffectiveAudioVolumes(reset.settings);
  assert.equal(vols.muted, false);
  assert.ok(vols.music > 0 && vols.sfx > 0 && vols.voice > 0);
});

test('3-second launch countdown state machine enforces valid launch vs timeout failure cleanly', () => {
  // Stationary without gas ticks timer down smoothly and expires at <= 0
  let timer = LAUNCH_COUNTDOWN_SECONDS;
  for (let i = 0; i < 29; i++) {
    const step = evaluateLaunchCountdownStep({
      launchTimer: timer,
      dt: 0.1,
      throttleActive: false,
      bikeX: START_X,
      forwardSpeedMs: 0,
    });
    assert.equal(step.status, 'counting');
    timer = step.nextTimer;
  }
  const timeoutStep = evaluateLaunchCountdownStep({
    launchTimer: timer,
    dt: 0.2,
    throttleActive: false,
    bikeX: START_X,
    forwardSpeedMs: 0,
  });
  assert.equal(timeoutStep.status, 'timeout');
  assert.equal(timeoutStep.nextTimer, 0);

  // Pressing gas without yet rolling >=0.8m or >=1.8m/s keeps counting briefly
  const earlyGas = evaluateLaunchCountdownStep({
    launchTimer: 2.2,
    dt: 0.05,
    throttleActive: true,
    bikeX: START_X + 0.1,
    forwardSpeedMs: 0.6,
  });
  assert.equal(earlyGas.status, 'counting');

  // Releasing gas while creeping forward is NOT enough; active gas + roll launches cleanly
  const coastWithoutGas = evaluateLaunchCountdownStep({
    launchTimer: 1.8,
    dt: 0.05,
    throttleActive: false,
    bikeX: START_X + 1.0,
    forwardSpeedMs: 2.5,
  });
  assert.equal(coastWithoutGas.status, 'counting');

  const validLaunch = evaluateLaunchCountdownStep({
    launchTimer: 1.8,
    dt: 0.016,
    throttleActive: true,
    bikeX: START_X + 0.85,
    forwardSpeedMs: 2.1,
  });
  assert.equal(validLaunch.status, 'launched');

  // Bonus coins
  assert.equal(computeStageClearBonusCoins(0), 0);
  assert.equal(computeStageClearBonusCoins(1), 150);
  assert.equal(computeStageClearBonusCoins(2), 300);
  assert.equal(computeStageClearBonusCoins(3), 500);
  assert.ok(computeStuntBonusCoins(10, 4) > 0);
});
