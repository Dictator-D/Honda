import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ALIGNMENT,
  DEFAULT_RIDER_ALIGNMENT,
  DEFAULT_TUNING,
  serializeTuning,
} from '../config/tuning';
import { FollowCamera } from './camera';
import { cleanupImageBackground, computeOpaqueBounds } from './imageCleanup';
import {
  FINISH_X,
  START_X,
  TRACK_LENGTH_METERS,
  generateTestTrack,
  sampleTerrainHeight,
} from './terrain';
import { ArticulatedRiderIK, CG125_ANCHORS, RIDER_BONES, solveTwoBoneIK } from './riderIK';
import { BIKE_GEOMETRY, MotorcyclePhysics, SUSPENSION_LIMITS } from './physics';
import {
  ActiveDialogueState,
  RIDER_DIALOGUE_CATALOG,
  RiderVoiceManager,
  VICTORY_APPROACH_TRIGGER_X,
  VOICE_SHAPING_CONFIG,
} from './riderVoice';
import {
  CRASH_OUTCOMES,
  classifyCrashImpactMode,
  resolveCrashOutcome,
} from './crashCatalog';
import { RIDER_MOTION_STATES, resolveRiderMotionState } from './riderMotionCatalog';
import { HONDA_CG125_AUDIO_PROFILE } from './engineProfiles';
import { SoundEffectsEngine } from './sfx';
import {
  evaluateDepthShadeAlpha,
  evaluateStrataField,
  generateJitteredPatchPlan,
  generateRockInclusionPlan,
  periodicFbm2D,
  periodicValueNoise2D,
} from './subsurfaceTexture';
import {
  CHECKPOINT_DISTANCES,
  FUEL_CONFIG,
  STONE_MARKER_DISTANCES,
  WorldItemsSystem,
  computeStageStars,
} from './worldItems';
import {
  MUSIC_TRACK_URLS,
  MusicManager,
  selectDesiredMusicTrack,
} from './music';

test('terrain generates a continuous 300m Stage One track with high-resolution smooth curves, Hero Jump, and flat finish straight', () => {
  const track = generateTestTrack();
  assert.equal(track.lengthMeters, 300);
  assert.equal(track.lengthMeters, TRACK_LENGTH_METERS);
  assert.ok(track.points.length > 900, `curved terrain should have high vertex density (got ${track.points.length})`);

  let maxCurvedSegmentStep = 0;
  for (let i = 1; i < track.points.length; i++) {
    const dx = track.points[i].x - track.points[i - 1].x;
    assert.ok(dx > 0, 'x must strictly increase');
    assert.ok(Number.isFinite(track.points[i].y), 'y must be finite');
    if (track.points[i - 1].x >= 22 && track.points[i].x <= 260) {
      maxCurvedSegmentStep = Math.max(maxCurvedSegmentStep, dx);
    }
  }
  assert.ok(
    maxCurvedSegmentStep <= 0.34,
    `curved terrain polyline chords must stay <= 0.34m for silky step-free descents (got ${maxCurvedSegmentStep.toFixed(3)}m)`
  );

  // Clean flat launch strip
  assert.equal(sampleTerrainHeight(track.points, 5), 0);
  assert.equal(sampleTerrainHeight(track.points, 20), 0);

  // Desert crests elevation variation
  let minHill = Infinity;
  let maxHill = -Infinity;
  for (let x = 42; x <= 118; x += 1) {
    const y = sampleTerrainHeight(track.points, x);
    minHill = Math.min(minHill, y);
    maxHill = Math.max(maxHill, y);
  }
  assert.ok(maxHill - minHill > 2.0, 'desert crests must have clear rhythmic elevation swings');

  // Signature Hero Jump (195..262m) has steep kicker crest and dramatic valley dip
  let minHero = Infinity;
  let maxHero = -Infinity;
  for (let x = 195; x <= 262; x += 0.5) {
    const y = sampleTerrainHeight(track.points, x);
    minHero = Math.min(minHero, y);
    maxHero = Math.max(maxHero, y);
  }
  assert.ok(maxHero > 2.8, `Hero Jump kicker should peak above +2.8m (got ${maxHero.toFixed(2)}m)`);
  assert.ok(minHero < -0.35, `Hero Jump valley should dip below -0.35m (got ${minHero.toFixed(2)}m)`);

  // Dead-level finish straightaway & post-gate tunnel run-out (262..330m)
  for (const fx of [264, 285, 300, 315, 328]) {
    assert.ok(
      Math.abs(sampleTerrainHeight(track.points, fx) - 0.8) < 0.01,
      `finish straight at x=${fx}m must be dead-level at y=0.8m`
    );
  }
});

test('subsurface geological texture math is strictly seamless, non-mirrored, jittered, and smoothly depth-shaded', () => {
  // 1. Exact toroidal periodic wrap continuity at u=0/1 and v=0/1
  for (let i = 0; i < 12; i++) {
    const t = i / 12;
    const nU0 = periodicValueNoise2D(0, t, 8, 8, 101);
    const nU1 = periodicValueNoise2D(1, t, 8, 8, 101);
    assert.ok(Math.abs(nU0 - nU1) < 1e-9, 'periodic noise must wrap seamlessly horizontally');

    const nV0 = periodicValueNoise2D(t, 0, 8, 8, 101);
    const nV1 = periodicValueNoise2D(t, 1, 8, 8, 101);
    assert.ok(Math.abs(nV0 - nV1) < 1e-9, 'periodic noise must wrap seamlessly vertically');

    const fU0 = periodicFbm2D(0, t, 4, 4, 3, 521);
    const fU1 = periodicFbm2D(1, t, 4, 4, 3, 521);
    assert.ok(Math.abs(fU0 - fU1) < 1e-9, 'periodic fBm must wrap seamlessly horizontally');

    const sTop = evaluateStrataField(t, 0);
    const sBot = evaluateStrataField(t, 1);
    assert.ok(Math.abs(sTop.strataWave - sBot.strataWave) < 1e-9, 'strata field must wrap seamlessly vertically');
    assert.ok(Math.abs(sTop.clayMix - sBot.clayMix) < 1e-9, 'clayMix must wrap seamlessly vertically');
  }

  // 2. Anti-mirroring proof: left/right and top/bottom reflections must NOT be mirror-symmetric!
  let mirrorDiffX = 0;
  let mirrorDiffY = 0;
  let samples = 0;
  for (let y = 0; y < 16; y++) {
    const v = (y + 0.5) / 16;
    for (let x = 0; x < 16; x++) {
      const u = (x + 0.5) / 16;
      const a = evaluateStrataField(u, v);
      const bMirrorX = evaluateStrataField(1 - u, v);
      const bMirrorY = evaluateStrataField(u, 1 - v);
      mirrorDiffX += Math.abs(a.strataWave - bMirrorX.strataWave) + Math.abs(a.clayMix - bMirrorX.clayMix);
      mirrorDiffY += Math.abs(a.strataWave - bMirrorY.strataWave) + Math.abs(a.clayMix - bMirrorY.clayMix);
      samples++;
    }
  }
  assert.ok(mirrorDiffX / samples > 0.14, 'horizontal reflection must NOT exhibit mirror symmetry');
  assert.ok(mirrorDiffY / samples > 0.14, 'vertical reflection must NOT exhibit mirror symmetry');

  // 3. Stratified jittered patch placement & rock inclusions stay organic and bounded
  const patches = generateJitteredPatchPlan(10, 10, 1024, 1024, 4099);
  assert.equal(patches.length, 100);
  const uniqueRotations = new Set(patches.map((p) => p.rotation.toFixed(3)));
  assert.ok(uniqueRotations.size > 60, 'patches must have diverse organic rotations');
  assert.ok(patches.some((p) => p.regionIndex === 0) && patches.some((p) => p.regionIndex === 1));

  const rocks = generateRockInclusionPlan(200, 1024, 1024, 8191);
  assert.equal(rocks.length, 200);
  assert.ok(rocks.every((r) => r.rx >= 3 && r.vertexRadii.length >= 6));

  // 4. Smooth continuous depth shading increases progressively without flat step cliffs
  const topLip = evaluateDepthShadeAlpha(0);
  const shallow = evaluateDepthShadeAlpha(0.08);
  const mid = evaluateDepthShadeAlpha(0.45);
  const deep = evaluateDepthShadeAlpha(0.95);
  assert.ok(topLip > shallow, 'thin contact lip shadow directly beneath asphalt should provide crisp edge definition');
  assert.ok(mid > shallow + 0.18 && deep > mid + 0.25, 'subsurface depth shading must deepen smoothly with depth');

  let maxStep = 0;
  for (let i = 12; i < 200; i++) {
    const a0 = evaluateDepthShadeAlpha((i - 1) / 200);
    const a1 = evaluateDepthShadeAlpha(i / 200);
    maxStep = Math.max(maxStep, Math.abs(a1 - a0));
  }
  assert.ok(maxStep < 0.015, `depth shading gradient must be smooth without step bands (maxStep=${maxStep.toFixed(4)})`);
});

test('2-bone analytic IK preserves bone lengths and reacts dynamically to lean, accel, brake, and 32 rider motion states', () => {
  assert.equal(RIDER_MOTION_STATES.length, 32, 'must expose all 32 expressive rider motion states');
  const uniqueMotionIds = new Set(RIDER_MOTION_STATES.map((m) => m.id));
  assert.equal(uniqueMotionIds.size, 32, 'all 32 rider motion state IDs must be unique');

  const root = { x: 0, y: 1 };
  const target = { x: 0.45, y: 0.85 };
  const l1 = RIDER_BONES.upperArm;
  const l2 = RIDER_BONES.forearm;
  const solved = solveTwoBoneIK(root, target, l1, l2, -1);

  const d1 = Math.hypot(solved.joint.x - root.x, solved.joint.y - root.y);
  const d2 = Math.hypot(solved.end.x - solved.joint.x, solved.end.y - solved.joint.y);
  assert.ok(Math.abs(d1 - l1) < 1e-4);
  assert.ok(Math.abs(d2 - l2) < 1e-4);
  assert.ok(Math.hypot(solved.end.x - target.x, solved.end.y - target.y) < 1e-4);

  const far = solveTwoBoneIK(root, { x: 5, y: 5 }, l1, l2, -1);
  assert.ok(Number.isFinite(far.joint.x) && Number.isFinite(far.end.x));

  const wheelieProfile = resolveRiderMotionState({
    speedKmh: 42,
    throttle: 1,
    brake: 0,
    lean: -1,
    longitudinalAccel: 5,
    chassisAngle: 0.46,
    terrainSlopeRad: 0,
    compressionAmount: 0.02,
    compressionVelocity: 0,
    airborne: false,
    verticalVelocity: 0,
    wheelieActive: true,
    brakingSkidIntensity: 0,
    justLandedTimer: 0,
    justEndedWheelieTimer: 0,
    crashed: false,
    detachedRiderSpeedMs: 0,
    crashTrajectoryId: null,
  });
  assert.equal(wheelieProfile.id, 'wheelie_sweetspot_cruise');

  const rider = new ArticulatedRiderIK(CG125_ANCHORS);
  let poseBack = rider.update({
    chassisPos: { x: 6, y: 0.6 },
    chassisAngle: 0,
    leanInput: -1,
    throttleInput: 1,
    brakeInput: 0,
    longitudinalAccel: 6,
    compressionVelocity: 0,
    compressionAmount: 0,
    airborne: false,
    motionProfile: wheelieProfile,
    dt: 1 / 60,
  });
  for (let i = 0; i < 40; i++) {
    poseBack = rider.update({
      chassisPos: { x: 6, y: 0.6 },
      chassisAngle: 0,
      leanInput: -1,
      throttleInput: 1,
      brakeInput: 0,
      longitudinalAccel: 6,
      compressionVelocity: 0,
      compressionAmount: 0,
      airborne: false,
      motionProfile: wheelieProfile,
      dt: 1 / 60,
    });
  }
  assert.equal(poseBack.motionStateId, 'wheelie_sweetspot_cruise');

  const riderForward = new ArticulatedRiderIK(CG125_ANCHORS);
  let poseFwd = poseBack;
  for (let i = 0; i < 40; i++) {
    poseFwd = riderForward.update({
      chassisPos: { x: 6, y: 0.6 },
      chassisAngle: 0,
      leanInput: 1,
      throttleInput: 0,
      brakeInput: 1,
      longitudinalAccel: -4,
      compressionVelocity: 0,
      compressionAmount: 0,
      airborne: false,
      dt: 1 / 60,
    });
  }

  assert.ok(poseFwd.shoulder.x > poseBack.shoulder.x + 0.15);
  assert.ok(poseFwd.pelvis.x > poseBack.pelvis.x + 0.1);
  assert.ok(poseBack.pivotLeanRad > poseFwd.pivotLeanRad + 0.2, 'lean-back pivot must exceed brake/forward lean');
});

test('balanced wheelie physics lifts smoothly on Lean Back + Throttle without brake tap and holds sweet spot cleanly', () => {
  const physics = new MotorcyclePhysics(DEFAULT_TUNING);

  // 1. Settles idle for 2 seconds without crashing
  for (let i = 0; i < 120; i++) {
    physics.stepFixed(1 / 60, { throttle: 0, brake: 0, lean: 0 }, true);
  }
  const idleSnap = physics.getSnapshot();
  assert.equal(idleSnap.crashed, false);
  assert.equal(idleSnap.rearGrounded, true);
  assert.equal(idleSnap.frontGrounded, true);

  const rearGroundY = sampleTerrainHeight(physics.track.points, idleSnap.rearWheelPos.x);
  const rearBottomGap = (idleSnap.rearWheelPos.y - BIKE_GEOMETRY.wheelRadius) - rearGroundY;
  assert.ok(Math.abs(rearBottomGap) < 0.04, `rear tire must rest cleanly on terrain (gap=${rearBottomGap.toFixed(4)}m)`);

  // 2. Pressing Lean Back + Throttle directly (ZERO brake tap!) smoothly lifts front wheel
  //    AND stays controllable inside the wheelie sweet-spot instead of violently backflipping!
  let sawWheelie = false;
  let maxPitch = 0;
  for (let i = 0; i < 95; i++) {
    physics.stepFixed(1 / 60, { throttle: 1, brake: 0, lean: -1 }, true);
    const snap = physics.getSnapshot();
    maxPitch = Math.max(maxPitch, snap.chassisAngle);
    if (snap.wheelieActive) {
      sawWheelie = true;
    }
  }
  const heldSnap = physics.getSnapshot();
  assert.ok(maxPitch > 0.34, `Lean Back + Throttle must smoothly lift front wheel (maxPitch=${maxPitch.toFixed(2)})`);
  assert.equal(sawWheelie, true, 'wheelie tracker must activate cleanly');
  assert.equal(
    heldSnap.crashed,
    false,
    `progressive sweet-spot damping must prevent instant uncontrolled backflip on flat asphalt (angle=${heldSnap.chassisAngle.toFixed(2)})`
  );
  assert.ok(
    heldSnap.wheelieTime > 0.5,
    `player should sustain a smooth controlled wheelie (got ${heldSnap.wheelieTime.toFixed(2)}s)`
  );

  // 3. Pressing Lean Forward brings front wheel smoothly back down WITHOUT violent nose-dive or endo!
  for (let i = 0; i < 65; i++) {
    physics.stepFixed(1 / 60, { throttle: 0.4, brake: 0, lean: 1 }, true);
    const s = physics.getSnapshot();
    assert.ok(
      s.chassisAngle > -0.45,
      `Lean Forward must NEVER cause a violent nose-dive / endo (angle=${s.chassisAngle.toFixed(2)})`
    );
  }
  const settledSnap = physics.getSnapshot();
  assert.equal(settledSnap.crashed, false);
  assert.equal(settledSnap.wheelieActive, false, 'front wheel down must immediately clear wheelie');

  // 4. Hard braking + Lean Forward initiates a controllable Front Wheelie / Stoppie ("تک‌چرخ جلو")
  //    without falsely triggering Rear Wheelie or instant uncontrolled endo!
  physics.reset();
  for (let i = 0; i < 110; i++) {
    physics.stepFixed(1 / 60, { throttle: 1, brake: 0, lean: 0 }, true);
  }
  let sawStoppie = false;
  let minStoppiePitch = 0;
  for (let i = 0; i < 65; i++) {
    physics.stepFixed(1 / 60, { throttle: 0, brake: 1, lean: 1 }, true);
    const s = physics.getSnapshot();
    assert.notEqual(s.wheelieType, 'rear', 'stoppie must NEVER register as a rear wheelie');
    minStoppiePitch = Math.min(minStoppiePitch, s.chassisAngle);
    if (s.stoppieActive && s.wheelieType === 'front') {
      sawStoppie = true;
    }
  }
  const stoppieSnap = physics.getSnapshot();
  assert.equal(sawStoppie, true, `Brake + Lean Forward with momentum must activate Front Wheelie / Stoppie (minPitch=${minStoppiePitch.toFixed(2)})`);
  assert.equal(stoppieSnap.crashed, false, `sweet-spot cushion must keep stoppie controllable (angle=${stoppieSnap.chassisAngle.toFixed(2)})`);
  assert.ok(stoppieSnap.bestFrontWheelieDistance > 0.3, 'bestFrontWheelieDistance must track stoppie travel');
});

test('strict suspension hard-stops prevent wheel clipping on extreme drop impacts and balanced CG 125 top speed stays realistic', () => {
  // 1. Balanced CG 125 top speed (~50..68 km/h instead of unrealistic ~100 km/h)
  const flatTrack = generateTestTrack();
  const speedPhysics = new MotorcyclePhysics(DEFAULT_TUNING, flatTrack, 6);
  let maxFlatSpeed = 0;
  for (let i = 0; i < 360; i++) {
    const s = speedPhysics.update(1 / 60, { throttle: 1, brake: 0, lean: 0 }, true);
    maxFlatSpeed = Math.max(maxFlatSpeed, s.speedKmh);
    if (s.chassisPos.x > 115) break;
  }
  assert.ok(
    maxFlatSpeed >= 48 && maxFlatSpeed <= 68,
    `authentic CG 125 top speed must stay balanced 48..68 km/h (got ${maxFlatSpeed.toFixed(1)} km/h)`
  );

  // 2. Extreme aerial drop impact: suspension compression must NEVER exceed physical fender clearance limits!
  const heroDropPhysics = new MotorcyclePhysics(DEFAULT_TUNING, flatTrack, 184);
  let peakRearComp = -Infinity;
  let peakFrontComp = -Infinity;
  let peakRearLoad = 0;
  let peakFrontLoad = 0;
  for (let i = 0; i < 420; i++) {
    const pre = heroDropPhysics.getSnapshot();
    const lean = pre.airborne ? (pre.chassisAngle > 0.08 ? 0.45 : pre.chassisAngle < -0.16 ? -0.4 : 0) : 0;
    const s = heroDropPhysics.update(1 / 60, { throttle: pre.airborne ? 0.25 : 1, brake: 0, lean }, true);
    peakRearComp = Math.max(peakRearComp, s.rearCompression);
    peakFrontComp = Math.max(peakFrontComp, s.frontCompression);
    peakRearLoad = Math.max(peakRearLoad, s.rearTireLoad);
    peakFrontLoad = Math.max(peakFrontLoad, s.frontTireLoad);
  }
  assert.ok(
    peakRearComp <= SUSPENSION_LIMITS.rearMaxComp + 0.002,
    `rear suspension compression must strictly obey hard-stop limit (got ${peakRearComp.toFixed(4)}m > ${SUSPENSION_LIMITS.rearMaxComp}m)`
  );
  assert.ok(
    peakFrontComp <= SUSPENSION_LIMITS.frontMaxComp + 0.002,
    `front suspension compression must strictly obey hard-stop limit (got ${peakFrontComp.toFixed(4)}m > ${SUSPENSION_LIMITS.frontMaxComp}m)`
  );
  assert.ok(peakRearLoad > 0.25 && peakFrontLoad > 0.25, 'grounded tire load must activate smoothly for tire squash');
});

test('32 deterministic crash outcomes vary deformation, detachment, and wheel breakage with unconditional rider separation and clean reset', () => {
  assert.ok(CRASH_OUTCOMES.length >= 10, 'must support at least 10 distinct crash outcomes');
  assert.equal(CRASH_OUTCOMES.length, 32, 'crash catalog should provide all 32 distinct physical outcomes');
  const uniqueCrashIds = new Set(CRASH_OUTCOMES.map((c) => c.id));
  assert.equal(uniqueCrashIds.size, 32, 'every crash outcome must have a unique ID');

  // Verify deterministic mode classification and severity differentiation across real impact states
  const mildLoopMode = classifyCrashImpactMode({
    impactImpulse: 0.25,
    relativePitchRad: 1.75,
    surfaceSlopeRad: 0,
    speedMs: 5,
    downwardSpeedMs: 1.5,
    contactPart: 'tail',
    airborneTime: 0,
    wasWheelie: true,
  });
  assert.equal(mildLoopMode, 'wheelie_loopout');
  const mildLoop = resolveCrashOutcome({
    impactImpulse: 0.25,
    relativePitchRad: 1.75,
    surfaceSlopeRad: 0,
    speedMs: 5,
    downwardSpeedMs: 1.5,
    impactMode: mildLoopMode,
    contactPart: 'tail',
    airborneTime: 0,
    wasWheelie: true,
  });

  const canyonCatMode = classifyCrashImpactMode({
    impactImpulse: 1.4,
    relativePitchRad: -0.9,
    surfaceSlopeRad: -0.2,
    speedMs: 22,
    downwardSpeedMs: 12,
    contactPart: 'chassis',
    airborneTime: 1.3,
    wasWheelie: false,
  });
  assert.equal(canyonCatMode, 'canyon_drop');
  const canyonCat = resolveCrashOutcome({
    impactImpulse: 1.4,
    relativePitchRad: -0.9,
    surfaceSlopeRad: -0.2,
    speedMs: 22,
    downwardSpeedMs: 12,
    impactMode: canyonCatMode,
    contactPart: 'chassis',
    airborneTime: 1.3,
    wasWheelie: false,
  });

  assert.notEqual(mildLoop.id, canyonCat.id);
  assert.equal(mildLoop.severity, 'mild');
  assert.equal(canyonCat.severity, 'catastrophic');
  assert.ok(
    canyonCat.chassisCrumple.dentIntensity > mildLoop.chassisCrumple.dentIntensity + 0.4,
    'catastrophic crash must visibly crumple/dent chassis more severely than mild loop-out'
  );
  assert.ok(canyonCat.detachFrontWheel || canyonCat.detachRearWheel, 'catastrophic crash should detach wheel(s)');

  // Now simulate real Planck crash + unconditional detachment + wheel joint breakage + clean reset
  const physics = new MotorcyclePhysics(DEFAULT_TUNING);
  for (let i = 0; i < 75; i++) {
    physics.stepFixed(1 / 60, { throttle: 1, brake: 0, lean: 0 }, true);
  }
  assert.equal(physics.getSnapshot().riderDetached, false);

  physics.triggerCrash({
    impactImpulse: 1.35,
    relativePitchRad: -1.1,
    surfaceSlopeRad: -0.25,
    speedMs: 20,
    downwardSpeedMs: 11,
    impactMode: 'canyon_drop',
    contactPart: 'chassis',
    airborneTime: 1.2,
    wasWheelie: false,
  });
  for (let i = 0; i < 45; i++) {
    physics.stepFixed(1 / 60, { throttle: 0, brake: 0, lean: 0 }, true);
  }

  const crashedSnap = physics.getSnapshot();
  assert.equal(crashedSnap.crashed, true);
  assert.equal(crashedSnap.riderDetached, true, 'rider must unconditionally detach into a dynamic Planck body on crash');
  assert.ok(crashedSnap.crashOutcome !== null && crashedSnap.crashOutcome.mode === 'canyon_drop');
  assert.ok(
    crashedSnap.frontWheelDetached || crashedSnap.rearWheelDetached,
    'catastrophic crash should actually break Planck wheel suspension joint(s)'
  );

  const sepDist = Math.hypot(
    crashedSnap.detachedRiderPos.x - crashedSnap.chassisPos.x,
    crashedSnap.detachedRiderPos.y - crashedSnap.chassisPos.y
  );
  assert.ok(sepDist > 0.35, `detached rider should tumble away from bike (sep=${sepDist.toFixed(2)}m)`);
  assert.ok(Math.abs(crashedSnap.detachedRiderAngle) > 0.4, 'detached rider must rotate/tumble dynamically');

  // Reset cleanly destroys detached body, rebuilds wheel joints, and re-anchors rider on Honda
  physics.reset();
  const resetSnap = physics.getSnapshot();
  assert.equal(resetSnap.crashed, false);
  assert.equal(resetSnap.riderDetached, false);
  assert.equal(resetSnap.crashOutcome, null);
  assert.equal(resetSnap.frontWheelDetached, false);
  assert.equal(resetSnap.rearWheelDetached, false);
  assert.ok(Math.abs(resetSnap.chassisPos.x - BIKE_GEOMETRY.spawnX) < 0.05);
});

test('120Hz fixed-timestep accumulator interpolation and hill descent stay fluid with zero rider lag', () => {
  const physics = new MotorcyclePhysics(DEFAULT_TUNING);
  // Use a non-harmonic display refresh step (90Hz vs 120Hz physics) so fractional alpha is actively exercised
  const subDt = 1 / 90;
  let prevX = physics.getSnapshot().chassisPos.x;
  let sawFractionalAlpha = false;
  let monotonicCount = 0;

  for (let i = 0; i < 160; i++) {
    const snap = physics.update(subDt, { throttle: 1, brake: 0, lean: 0 }, true);
    if (snap.interpolationAlpha > 0.1 && snap.interpolationAlpha < 0.9) {
      sawFractionalAlpha = true;
    }
    if (i > 40) {
      if (snap.chassisPos.x > prevX + 0.001) {
        monotonicCount++;
      }
      const c = Math.cos(snap.chassisAngle);
      const s = Math.sin(snap.chassisAngle);
      const expectedGripX = snap.chassisPos.x + CG125_ANCHORS.grip.x * c - CG125_ANCHORS.grip.y * s;
      const expectedGripY = snap.chassisPos.y + CG125_ANCHORS.grip.x * s + CG125_ANCHORS.grip.y * c;
      const handDrift = Math.hypot(
        snap.riderPose.hand.x - expectedGripX,
        snap.riderPose.hand.y - expectedGripY
      );
      assert.ok(handDrift < 0.025, `rider hand must remain anchored to grip (drift=${handDrift.toFixed(4)}m)`);
    }
    prevX = snap.chassisPos.x;
  }

  assert.equal(sawFractionalAlpha, true);
  assert.ok(monotonicCount > 110);

  // Continue driving over the rolling hills (60m..140m) and verify smooth, step-free descent motion
  let maxSingleFramePitchJump = 0;
  let prevPitch = physics.getSnapshot().chassisAngle;
  let sawDownhill = false;
  for (let i = 0; i < 650; i++) {
    const snap = physics.update(1 / 60, { throttle: 0.72, brake: 0, lean: 0 }, true);
    const pitchDelta = Math.abs(snap.chassisAngle - prevPitch);
    maxSingleFramePitchJump = Math.max(maxSingleFramePitchJump, pitchDelta);
    prevPitch = snap.chassisAngle;
    if (snap.chassisPos.x > 70 && snap.chassisVel.y < -0.6 && !snap.airborne) {
      sawDownhill = true;
    }
  }
  assert.equal(sawDownhill, true, 'bike should traverse and descend hills smoothly');
  assert.ok(
    maxSingleFramePitchJump < 0.22,
    `hill crests & descents must stay fluid without stepped pitch snaps (maxJump=${maxSingleFramePitchJump.toFixed(3)} rad)`
  );
});

test('crash camera framing NEVER triggers while airborne or on normal landings, and syncs strictly on real crash impact', () => {
  const cam = new FollowCamera();
  cam.snapTo(270, 4.5, 1280, 720, false, DEFAULT_TUNING);

  // 1. High airborne arc over jump — crash framing must stay strictly false!
  let state = cam.update(
    {
      bikeX: 292,
      bikeY: 7.4,
      vx: 18,
      vy: -3.5,
      altitudeAboveTerrain: 4.1,
      groundYBelow: 2.6,
      landingGroundY: 1.2,
      airborne: true,
      crashMode: false,
      viewportWidth: 1280,
      viewportHeight: 720,
      titleMode: false,
    },
    DEFAULT_TUNING,
    1 / 60
  );
  for (let i = 0; i < 30; i++) {
    state = cam.update(
      {
        bikeX: 292 + i * 0.25,
        bikeY: 7.4 - i * 0.12,
        vx: 18,
        vy: -5.5,
        altitudeAboveTerrain: Math.max(0.2, 4.1 - i * 0.12),
        groundYBelow: 2.2,
        landingGroundY: 1.0,
        airborne: true,
        crashMode: false,
        viewportWidth: 1280,
        viewportHeight: 720,
        titleMode: false,
      },
      DEFAULT_TUNING,
      1 / 60
    );
    assert.equal(state.inCrashFraming, false, 'camera must NEVER enter crash framing while airborne');
  }

  // 2. Normal grounded landing — still strictly false!
  state = cam.update(
    {
      bikeX: 304,
      bikeY: 1.7,
      vx: 17,
      vy: -0.2,
      altitudeAboveTerrain: 0,
      groundYBelow: 1.1,
      landingGroundY: 0.4,
      airborne: false,
      crashMode: false,
      viewportWidth: 1280,
      viewportHeight: 720,
      titleMode: false,
    },
    DEFAULT_TUNING,
    1 / 60
  );
  assert.equal(state.inCrashFraming, false, 'normal landing must NOT trigger crash framing');

  // 3. Actual post-impact crash — now camera engages crash framing cleanly!
  for (let i = 0; i < 15; i++) {
    state = cam.update(
      {
        bikeX: 308,
        bikeY: 1.3,
        vx: 8,
        vy: 0,
        altitudeAboveTerrain: 0,
        groundYBelow: 0.8,
        landingGroundY: 0.8,
        airborne: false,
        crashMode: true,
        detachedRiderX: 312.5,
        detachedRiderY: 1.8,
        viewportWidth: 1280,
        viewportHeight: 720,
        titleMode: false,
      },
      DEFAULT_TUNING,
      1 / 60
    );
  }
  assert.equal(state.inCrashFraming, true, 'camera must engage crash framing strictly after actual crash impact');

  // 4. Locked Victory Camera stays stationary on the 300m Finish Gate while ONLY the Honda rolls forward!
  const victoryCam = new FollowCamera();
  victoryCam.snapTo(298, 1.4, 844, 390, false, DEFAULT_TUNING);
  let lockedState = victoryCam.update(
    {
      bikeX: 300.5,
      bikeY: 1.4,
      vx: 10,
      vy: 0,
      altitudeAboveTerrain: 0,
      finishLockX: 300.65,
      finishLockY: 2.05,
      viewportWidth: 844,
      viewportHeight: 390,
      titleMode: false,
    },
    DEFAULT_TUNING,
    1 / 60
  );
  for (let i = 1; i <= 90; i++) {
    lockedState = victoryCam.update(
      {
        bikeX: 300.5 + i * 0.25, // Bike rolls far past 322m through the tunnel
        bikeY: 1.4,
        vx: 10,
        vy: 0,
        altitudeAboveTerrain: 0,
        finishLockX: 300.65,
        finishLockY: 2.05,
        viewportWidth: 844,
        viewportHeight: 390,
        titleMode: false,
      },
      DEFAULT_TUNING,
      1 / 60
    );
  }
  assert.equal(lockedState.inFinishLock, true);
  assert.ok(
    Math.abs(lockedState.x - 300.65) < 0.25,
    `Victory Camera must remain locked on the Finish Gate (got x=${lockedState.x.toFixed(2)})`
  );
});

test('offline RiderVoiceManager uses deeper older-man acoustic shaping on existing 20 WAV clips, enforces event triggers & cooldowns, and SoundEffectsEngine keeps Honda CG 125 profile', () => {
  // Deeper mature/elderly voice shaping verified without regenerating WAV files
  assert.ok(
    VOICE_SHAPING_CONFIG.playbackRate <= 0.86 && VOICE_SHAPING_CONFIG.playbackRate >= 0.76,
    `older-man deeper voice playbackRate should sit around 0.83 (got ${VOICE_SHAPING_CONFIG.playbackRate})`
  );
  assert.ok(VOICE_SHAPING_CONFIG.lowShelfGainDb >= 5, 'warm chest-bass low-shelf boost must be active');
  assert.ok(VOICE_SHAPING_CONFIG.lowPassFreqHz <= 3600, 'mature warm high-frequency rolloff must be active');

  // Modular Honda CG 125 engine profile verified intact
  const sfx = new SoundEffectsEngine();
  assert.equal(sfx.getProfile().id, HONDA_CG125_AUDIO_PROFILE.id);
  assert.equal(sfx.getProfile().id, 'honda_cg125');

  assert.equal(RIDER_DIALOGUE_CATALOG.length, 27);
  assert.equal(RIDER_DIALOGUE_CATALOG.filter((l) => l.event === 'launch').length, 4);
  assert.equal(RIDER_DIALOGUE_CATALOG.filter((l) => l.event === 'wheelie').length, 4);
  assert.equal(RIDER_DIALOGUE_CATALOG.filter((l) => l.event === 'jumpSmall').length, 2);
  assert.equal(RIDER_DIALOGUE_CATALOG.filter((l) => l.event === 'jumpHigh').length, 5);
  assert.equal(RIDER_DIALOGUE_CATALOG.filter((l) => l.event === 'jumpExtreme').length, 2);
  assert.equal(RIDER_DIALOGUE_CATALOG.filter((l) => l.event === 'cleanLanding').length, 3);
  assert.equal(RIDER_DIALOGUE_CATALOG.filter((l) => l.event === 'crash').length, 3);
  assert.equal(RIDER_DIALOGUE_CATALOG.filter((l) => l.event === 'highSpeed').length, 1);
  assert.equal(RIDER_DIALOGUE_CATALOG.filter((l) => l.event === 'idle').length, 1);
  assert.equal(RIDER_DIALOGUE_CATALOG.filter((l) => l.event === 'victory').length, 2);

  let clock = 10_000;
  const captionBox: { current: ActiveDialogueState | null } = { current: null };
  const audioActiveHistory: boolean[] = [];
  const vm = new RiderVoiceManager({
    nowFn: () => clock,
    disableAudioPlayback: true,
    onDialogueChange: (d) => {
      captionBox.current = d;
    },
    onVoiceAudioActiveChange: (active) => {
      audioActiveHistory.push(active);
    },
  });

  // Launch speaks immediately and activates voice audio ducking signal
  const first = vm.trigger('launch');
  assert.ok(first !== null);
  assert.equal(captionBox.current?.id, first.id);
  assert.equal(audioActiveHistory[audioActiveHistory.length - 1], true);

  // Non-priority wheelie cannot overlap active launch line
  const blockedOverlap = vm.trigger('wheelie');
  assert.equal(blockedOverlap, null);

  // High-priority crash cleanly interrupts ongoing line
  clock += 1500;
  const crashLine = vm.trigger('crash');
  assert.ok(crashLine !== null && crashLine.event === 'crash');
  assert.equal(captionBox.current?.id, crashLine.id);

  // Stopping clears active caption, releases voice audio ducking, and respects global cooldown
  vm.stop();
  assert.equal(captionBox.current, null);
  assert.equal(audioActiveHistory[audioActiveHistory.length - 1], false);
  clock += 1000;
  assert.equal(vm.trigger('highSpeed'), null, 'must respect global cooldown');

  // After cooldown elapses, tiered jump lines work cleanly & extreme jump escalates cleanly
  clock += 5000;
  const smallJump = vm.trigger('jumpSmall');
  assert.ok(smallJump !== null && smallJump.event === 'jumpSmall');
  clock += 400;
  const extremeJump = vm.trigger('jumpExtreme');
  assert.ok(extremeJump !== null && extremeJump.event === 'jumpExtreme');

  // Priority victory shout on finish approach cleanly interrupts ongoing air chatter
  // and locks out any other voice triggers until reset/stop!
  clock += 400;
  vm.setVictoryApproachLocked(true);
  const victoryLine = vm.trigger('victory');
  assert.ok(victoryLine !== null && victoryLine.event === 'victory');
  assert.ok(!victoryLine.text.includes('\n'), 'victory line must be one punchy single sentence');

  clock += 2000;
  assert.equal(vm.trigger('crash'), null, 'other events must never interrupt/override victory approach');
  assert.equal(vm.trigger('highSpeed'), null, 'non-victory events remain locked during finish approach');
  assert.equal(vm.trigger('victory'), null, 'active victory shout must never restart/interrupt itself');

  // Mute silences & clears active caption
  vm.setMuted(true);
  assert.equal(captionBox.current, null);
  assert.equal(audioActiveHistory[audioActiveHistory.length - 1], false);
  clock += 20_000;
  assert.equal(vm.trigger('idle'), null);

  vm.destroy();
});

test('smart background cleanup, locked cameraZoom framing, and tuning serialization remain valid', () => {
  const w = 16;
  const h = 16;
  const whiteBg = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const onRing =
        (x >= 4 && x <= 11 && (y === 4 || y === 11)) ||
        (y >= 4 && y <= 11 && (x === 4 || x === 11));
      whiteBg[idx] = onRing ? 25 : 255;
      whiteBg[idx + 1] = onRing ? 25 : 255;
      whiteBg[idx + 2] = onRing ? 28 : 255;
      whiteBg[idx + 3] = 255;
    }
  }
  const res = cleanupImageBackground(whiteBg, w, h);
  assert.equal(res.modified, true);
  assert.equal(whiteBg[3], 0);
  assert.equal(whiteBg[(8 * w + 8) * 4 + 3], 255);

  const bounds = computeOpaqueBounds(whiteBg, w, h, 24);
  assert.equal(bounds.width, 8);
  assert.equal(bounds.height, 8);

  const parsed = JSON.parse(
    serializeTuning(DEFAULT_TUNING, DEFAULT_ALIGNMENT, DEFAULT_RIDER_ALIGNMENT)
  );
  assert.equal(parsed.cameraZoom, 1.24);

  const cam = new FollowCamera();
  cam.snapTo(6, 0.6, 1280, 720, false, DEFAULT_TUNING);
  assert.ok(
    cam.pixelsPerMeter > 95 && cam.pixelsPerMeter < 145,
    `slightly wider hero cameraZoom (1.24) should frame bike boldly with clear upcoming terrain (got ${cam.pixelsPerMeter.toFixed(1)} px/m)`
  );
});

test('WorldItemsSystem manages fuel burn/refill/stall, coin arcs & streaks, repair toolbox, checkpoints, finish slow-mo, and clean reset', () => {
  const track = generateTestTrack();
  const system = new WorldItemsSystem(track.points, {
    disablePersistence: true,
    initialTotalCoins: 10,
  });

  // Curated 300m layout excludes nitro & extra-time stopwatches, has zero pickups on flat spawn asphalt (x < 40m)
  const kinds = new Set(system.pickups.map((p) => p.kind));
  assert.equal(kinds.has('fuel'), true);
  assert.equal(kinds.has('coin'), true);
  assert.equal(kinds.has('coinStack'), true);
  assert.equal(kinds.has('toolbox'), true);
  assert.equal(system.checkpoints.length, CHECKPOINT_DISTANCES.length);
  assert.deepEqual(
    system.stoneMarkers.map((s) => s.meters),
    [50, 100, 150, 200, 250],
    'all 5 milestone stones (50m..250m) must be present'
  );
  assert.equal(STONE_MARKER_DISTANCES.length, 5);
  for (const cp of system.checkpoints) {
    assert.ok(Math.abs(cp.slopeRad) < 0.14, `checkpoint ${cp.id} must sit on smooth non-kinked ground`);
    for (const sm of system.stoneMarkers) {
      assert.ok(
        Math.abs(sm.x - cp.x) >= 3.0,
        `stone ${sm.meters}m (x=${sm.x}) must not collide visually with checkpoint ${cp.id} (x=${cp.x})`
      );
    }
  }
  assert.equal(
    system.pickups.every((p) => p.x >= 40),
    true,
    'no pickups should float over the flat launch spawn asphalt'
  );

  // 1. Fuel drains smoothly under throttle
  const startFuel = system.getFuel();
  assert.equal(startFuel, FUEL_CONFIG.maxFuel);
  for (let i = 0; i < 60; i++) {
    system.update({
      dt: 0.05,
      bikeX: 6,
      bikeY: 0.6,
      speedKmh: 35,
      throttle: 1,
      runTime: i * 0.05,
      activeRun: true,
      crashed: false,
      finished: false,
    });
  }
  assert.ok(system.getFuel() < 93 && system.getFuel() > 86, `expected ~8.5% drain over 3s full throttle (got ${system.getFuel().toFixed(2)})`);

  // 2. Collecting consecutive gold coins increments runCoins, totalCoins bank, and streak pitch
  const firstTwoCoins = system.pickups.filter((p) => p.kind === 'coin').slice(0, 2);
  const ev1 = system.update({
    dt: 0.016,
    bikeX: firstTwoCoins[0].x,
    bikeY: firstTwoCoins[0].y - 0.35,
    speedKmh: 40,
    throttle: 1,
    runTime: 3.1,
    activeRun: true,
    crashed: false,
    finished: false,
  });
  const ev2 = system.update({
    dt: 0.016,
    bikeX: firstTwoCoins[1].x,
    bikeY: firstTwoCoins[1].y - 0.35,
    speedKmh: 42,
    throttle: 1,
    runTime: 3.3,
    activeRun: true,
    crashed: false,
    finished: false,
  });
  assert.equal(ev1.coinsCollected, 1);
  assert.equal(ev1.coinStreak, 1);
  assert.equal(ev2.coinsCollected, 1);
  assert.equal(ev2.coinStreak, 2);
  assert.equal(system.getRunCoins(), 2);
  assert.equal(system.getTotalCoins(), 12);

  // 3. Collecting fuel jerrycan refills tank up to maxFuel
  const firstFuel = system.pickups.find((p) => p.kind === 'fuel')!;
  const fuelBefore = system.getFuel();
  const fuelEv = system.update({
    dt: 0.016,
    bikeX: firstFuel.x,
    bikeY: firstFuel.y - 0.35,
    speedKmh: 45,
    throttle: 0,
    runTime: 4.0,
    activeRun: true,
    crashed: false,
    finished: false,
  });
  assert.equal(fuelEv.fuelRefilled, true);
  assert.ok(system.getFuel() > fuelBefore);

  // 4. Crossing 100m checkpoint (at START_X + 100) records split time and emits checkpoint event
  const cp1X = system.checkpoints[0].x;
  assert.equal(cp1X, START_X + 100);
  const cpEv = system.update({
    dt: 0.016,
    bikeX: cp1X + 1,
    bikeY: 1.0,
    speedKmh: 55,
    throttle: 1,
    runTime: 10.4,
    activeRun: true,
    crashed: false,
    finished: false,
  });
  assert.ok(cpEv.checkpointPassed !== null && cpEv.checkpointPassed.index === 1);
  assert.equal(cpEv.checkpointPassed?.splitTimeSec, 10.4);

  // 5. Collecting mid-track repair toolbox (184m) restores visual damage cleanly
  const toolbox = system.pickups.find((p) => p.kind === 'toolbox')!;
  const repairEv = system.update({
    dt: 0.016,
    bikeX: toolbox.x,
    bikeY: toolbox.y - 0.35,
    speedKmh: 50,
    throttle: 0,
    runTime: 15.5,
    activeRun: true,
    crashed: false,
    finished: false,
  });
  assert.equal(repairEv.toolboxCollected, true);
  assert.equal(system.isVisualDamageRepaired(), true);

  // 6. Draining tank to 0% triggers outOfFuel stall & coast-to-stop, and physics cuts drive torque
  let sawOutOfFuelTrigger = false;
  let sawStopped = false;
  for (let i = 0; i < 900; i++) {
    const ev = system.update({
      dt: 0.05,
      bikeX: 6,
      bikeY: 0.6,
      speedKmh: system.isOutOfFuel() ? 1.0 : 40,
      throttle: 1,
      runTime: 20 + i * 0.05,
      activeRun: true,
      crashed: false,
      finished: false,
    });
    if (ev.outOfFuelJustTriggered) sawOutOfFuelTrigger = true;
    if (ev.outOfFuelStopped) {
      sawStopped = true;
      break;
    }
  }
  assert.equal(sawOutOfFuelTrigger, true);
  assert.equal(sawStopped, true);

  const physics = new MotorcyclePhysics(DEFAULT_TUNING, track);
  for (let i = 0; i < 40; i++) {
    physics.stepFixed(1 / 60, { throttle: 1, brake: 0, lean: 0, outOfFuel: true }, true);
  }
  assert.ok(physics.getSnapshot().speedKmh < 1.5, 'outOfFuel must cleanly cut engine drive torque');

  // 7. Finish easing lowers timeScale smoothly, and reset() restores run state while preserving totalCoins bank
  system.triggerFinishSlowMo();
  assert.ok(system.getTimeScale() < 0.85, 'finish gate easing should briefly slow timeScale below 0.85x');
  system.reset();
  assert.equal(system.getFuel(), FUEL_CONFIG.maxFuel);
  assert.equal(system.isOutOfFuel(), false);
  assert.equal(system.getRunCoins(), 0);
  assert.equal(system.getTotalCoins(), 12, 'persistent total coin bank must survive Retry reset');
  assert.equal(system.pickups.every((p) => !p.collected), true);
  assert.equal(system.checkpoints.every((c) => !c.passed), true);
});

test('MusicManager selects retro 1980s Iranian tracks dynamically, ducks for voice & crash, and resets cleanly', () => {
  assert.equal(Object.keys(MUSIC_TRACK_URLS).length, 4);
  assert.equal(
    selectDesiredMusicTrack({
      gameState: 'title',
      finished: false,
      crashed: false,
      outOfFuel: false,
      distanceMeters: 0,
      speedKmh: 0,
      wheelieTime: 0,
    }),
    'lobby'
  );
  assert.equal(
    selectDesiredMusicTrack({
      gameState: 'playing',
      finished: false,
      crashed: false,
      outOfFuel: false,
      distanceMeters: 80,
      speedKmh: 48,
      wheelieTime: 0,
    }),
    'cruise'
  );
  assert.equal(
    selectDesiredMusicTrack({
      gameState: 'playing',
      finished: false,
      crashed: false,
      outOfFuel: false,
      distanceMeters: 165,
      speedKmh: 58,
      wheelieTime: 0,
    }),
    'intense'
  );
  assert.equal(
    selectDesiredMusicTrack({
      gameState: 'gameover',
      finished: true,
      crashed: false,
      outOfFuel: false,
      distanceMeters: 300,
      speedKmh: 62,
      wheelieTime: 0,
    }),
    'victory'
  );

  const mm = new MusicManager({ disableAudioPlayback: true });
  mm.setTrack('cruise');
  assert.equal(mm.getCurrentTrack(), 'cruise');

  // Voice ducking & independent channel volume
  assert.equal(mm.getEffectiveDuckFactor(), 1.0);
  mm.setDucking('voice', true, 0.28);
  assert.equal(mm.getEffectiveDuckFactor(), 0.28);
  mm.setDucking('voice', false);
  assert.equal(mm.getEffectiveDuckFactor(), 1.0);

  mm.setChannelVolume('music', 0.6);
  assert.equal(mm.getVolumes().music, 0.6);

  mm.setMuted(true);
  assert.equal(mm.isMuted(), true);
  mm.setMuted(false);

  mm.resetForRetry('cruise');
  assert.equal(mm.getCurrentTrack(), 'cruise');
  mm.destroy();
});

test('Hero Jump triggers smooth airborne slow-motion & tiered air voice, and 300m Finish Gate smoothly rolls bike through tunnel', () => {
  const track = generateTestTrack();

  // 1. Launch into the signature Hero Jump (spawn at 184m, accelerate over the +2.95m kicker with light pitch control)
  const jumpPhysics = new MotorcyclePhysics(DEFAULT_TUNING, track, 184);
  let minAirScale = 1.0;
  let maxAirAlt = 0;
  let sawAirSlowMo = false;
  let recoveredAfterLanding = false;
  const airVoices: string[] = [];

  for (let i = 0; i < 520; i++) {
    const scale = jumpPhysics.getAirSlowMoScale();
    const pre = jumpPhysics.getSnapshot();
    const lean = pre.airborne ? (pre.chassisAngle > 0.1 ? 0.55 : pre.chassisAngle < -0.2 ? -0.45 : 0) : 0;
    const snap = jumpPhysics.update(1 / 60, { throttle: pre.airborne ? 0.3 : 1, brake: 0, lean }, true, scale);
    if (jumpPhysics.pendingVoiceEvents.length > 0) {
      airVoices.push(...jumpPhysics.pendingVoiceEvents);
      jumpPhysics.pendingVoiceEvents.length = 0;
    }
    maxAirAlt = Math.max(maxAirAlt, snap.altitudeAboveTerrain);
    minAirScale = Math.min(minAirScale, snap.airSlowMoScale);
    if (snap.airborne && snap.airSlowMoScale < 0.85) {
      sawAirSlowMo = true;
    }
    if (sawAirSlowMo && !snap.airborne && !snap.crashed && snap.airSlowMoScale > 0.9) {
      recoveredAfterLanding = true;
      break;
    }
  }
  assert.ok(maxAirAlt > 1.35, `Hero Jump must achieve significant altitude (got ${maxAirAlt.toFixed(2)}m)`);
  assert.equal(sawAirSlowMo, true, `significant jump must engage smooth airborne slow-motion (minScale=${minAirScale.toFixed(2)})`);
  assert.ok(minAirScale >= 0.42 && minAirScale < 0.82, `air slow-mo scale should stay cinematic 0.44..0.82 (got ${minAirScale.toFixed(2)})`);
  assert.equal(recoveredAfterLanding, true, 'air slow-motion must smoothly return to 1.0x on clean landing');
  assert.ok(
    airVoices.some((v) => v === 'jumpSmall' || v === 'jumpHigh' || v === 'jumpExtreme'),
    `Hero Jump should emit a tiered Persian air dialogue event (got ${JSON.stringify(airVoices)})`
  );

  // 1b. Exact 0m start & Retry calibration relative to START_X
  const zeroPhysics = new MotorcyclePhysics(DEFAULT_TUNING, track);
  assert.equal(Math.floor(zeroPhysics.getSnapshot().distanceMeters), 0, 'fresh spawn must read strictly 0m');
  for (let i = 0; i < 45; i++) {
    zeroPhysics.update(1 / 60, { throttle: 0, brake: 0, lean: 0 }, false, 1);
  }
  assert.equal(Math.floor(zeroPhysics.getSnapshot().distanceMeters), 0, 'idle title settle must remain strictly 0m');
  for (let i = 0; i < 90; i++) {
    zeroPhysics.update(1 / 60, { throttle: 1, brake: 0, lean: 0 }, true, 1);
  }
  assert.ok(zeroPhysics.getSnapshot().distanceMeters > 3, 'riding forward must advance relative distanceMeters');
  zeroPhysics.reset();
  assert.equal(Math.floor(zeroPhysics.getSnapshot().distanceMeters), 0, 'Retry reset must restore distanceMeters to 0m');

  // 2. Front-tire FINISH_X (START_X + 300m) crossing triggers finish, locks out crash triggers, and gently brakes inside the bay
  const finishPhysics = new MotorcyclePhysics(DEFAULT_TUNING, track, FINISH_X - 14);
  let finishChassisXAtTrigger = 0;
  let finishFrontXAtTrigger = 0;
  for (let i = 0; i < 420; i++) {
    const snap = finishPhysics.update(1 / 60, { throttle: 1, brake: 0, lean: 0 }, true, 1);
    if (finishPhysics.pendingFinishTriggered) {
      finishPhysics.pendingFinishTriggered = false;
      finishChassisXAtTrigger = snap.chassisPos.x;
      finishFrontXAtTrigger = snap.frontWheelPos.x;
    }
  }
  const finSnap = finishPhysics.getSnapshot();
  assert.equal(finSnap.finished, true, 'front tire crossing FINISH_X must trigger finished state');
  assert.equal(finSnap.distanceMeters, 300, 'finishing must report full 300m stage distance');
  assert.ok(
    finishFrontXAtTrigger >= FINISH_X - 0.15 && finSnap.frontWheelPos.x >= FINISH_X,
    `front tire must cross FINISH_X when finish fires (trigger=${finishFrontXAtTrigger.toFixed(3)})`
  );
  assert.ok(finishChassisXAtTrigger < FINISH_X + 0.2, 'finish must trigger on front tire entry rather than waiting far past the line');

  // Calling triggerCrash after finish must be locked out cleanly
  finishPhysics.triggerCrash();
  assert.equal(finishPhysics.getSnapshot().crashed, false, 'finish must permanently lock out late crash states');
  assert.ok(
    finSnap.chassisPos.x > FINISH_X + 4 && finSnap.chassisPos.x < FINISH_X + 16,
    `Honda must settle inside covered bay (x=${finSnap.chassisPos.x.toFixed(2)}m)`
  );
  assert.ok(finSnap.speedKmh < 12, `Honda must smoothly decelerate to calm speed inside bay (speed=${finSnap.speedKmh.toFixed(1)} km/h)`);

  // 3. Single-sentence standalone victory lines, early approach trigger inside fenced zone, & Stage Clear star rating
  assert.ok(
    VICTORY_APPROACH_TRIGGER_X >= START_X + 266 && VICTORY_APPROACH_TRIGGER_X <= START_X + 290,
    `victory trigger X must sit inside early fenced finish approach (got ${VICTORY_APPROACH_TRIGGER_X}m)`
  );
  let capturedVictoryText = '';
  let clockV = 1000;
  const vm = new RiderVoiceManager({
    nowFn: () => clockV,
    disableAudioPlayback: true,
    onDialogueChange: (d) => {
      if (d) capturedVictoryText = d.text;
    },
  });
  const v1 = vm.trigger('victory');
  assert.ok(v1 !== null && (v1.id === 'voice_26' || v1.id === 'voice_27'));
  assert.equal(capturedVictoryText, v1.text);
  assert.equal(capturedVictoryText.includes('\n'), false, 'never stitch two victory lines together');

  vm.stop();
  clockV += 5000;
  const v2 = vm.trigger('victory');
  assert.ok(v2 !== null && (v2.id === 'voice_26' || v2.id === 'voice_27'));
  assert.notEqual(v2.id, v1.id, 'standalone victory lines should alternate cleanly without consecutive repeats');
  vm.destroy();

  assert.equal(computeStageStars({ finished: false, runTime: 10, runCoins: 20, bestWheelieDistance: 10 }), 0);
  assert.equal(computeStageStars({ finished: true, runTime: 45, runCoins: 2, bestWheelieDistance: 0 }), 1);
  assert.equal(computeStageStars({ finished: true, runTime: 30, runCoins: 4, bestWheelieDistance: 1 }), 2);
  assert.equal(computeStageStars({ finished: true, runTime: 22, runCoins: 14, bestWheelieDistance: 8 }), 3);
});

