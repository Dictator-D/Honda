import planck from 'planck';
import {
  DEFAULT_RIDER_ALIGNMENT,
  DEFAULT_TUNING,
  PhysicsTuning,
  cloneTuning,
} from '../config/tuning';
import {
  CrashContactPart,
  CrashImpactContext,
  CrashOutcome,
  classifyCrashImpactMode,
  resolveCrashOutcome,
} from './crashCatalog';
import {
  RiderMotionStateId,
  resolveRiderMotionState,
} from './riderMotionCatalog';
import {
  FINISH_X,
  START_X,
  TRACK_LENGTH_METERS,
  TrackData,
  generateTestTrack,
  getSectionAtDistance,
  sampleTerrainHeight,
  sampleTerrainSlope,
} from './terrain';
import { ArticulatedRiderIK, CG125_ANCHORS, RiderPoseWorld, Vec2 } from './riderIK';

export interface ControlInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  lean: number; // -1 (lean back / wheelie) to +1 (lean forward / nose down)
  /** When true, smoothly cuts engine drive torque so the Honda coasts naturally to a stop */
  outOfFuel?: boolean;
}

export interface DustEvent {
  x: number;
  y: number;
  vx: number;
  vy: number;
  intensity: number;
  kind: 'landing' | 'wheelspin' | 'crash';
}

export type GameplayVoiceEvent =
  | 'wheelie'
  | 'jumpSmall'
  | 'jumpHigh'
  | 'jumpExtreme'
  | 'cleanLanding'
  | 'highSpeed'
  | 'idle';

export interface StuntEvent {
  kind: 'rear' | 'front';
  distance: number;
  time: number;
  x: number;
  y: number;
}

export interface PhysicsSnapshot {
  chassisPos: Vec2;
  chassisAngle: number;
  chassisVel: Vec2;
  rearWheelPos: Vec2;
  rearWheelAngle: number;
  rearWheelOmega: number;
  frontWheelPos: Vec2;
  frontWheelAngle: number;
  frontWheelOmega: number;
  rearCompression: number;
  frontCompression: number;
  rearTireLoad: number;
  frontTireLoad: number;
  rearGrounded: boolean;
  frontGrounded: boolean;
  airborne: boolean;
  frontWheelDetached: boolean;
  rearWheelDetached: boolean;
  riderPose: RiderPoseWorld;
  riderMotionState: RiderMotionStateId;
  /** Always true whenever crashed === true; rider tumbles as an independent dynamic Planck body */
  riderDetached: boolean;
  detachedRiderPos: Vec2;
  detachedRiderAngle: number;
  crashOutcome: CrashOutcome | null;
  groundYBelow: number;
  landingGroundY: number;
  speedKmh: number;
  topSpeedKmh: number;
  distanceMeters: number;
  sectionLabelFa: string;
  sectionLabelEn: string;
  altitudeAboveTerrain: number;
  wheelieActive: boolean;
  wheelieType: 'rear' | 'front' | null;
  stoppieActive: boolean;
  wheelieTime: number;
  wheelieDistance: number;
  bestWheelieTime: number;
  bestWheelieDistance: number;
  bestRearWheelieTime: number;
  bestRearWheelieDistance: number;
  bestFrontWheelieTime: number;
  bestFrontWheelieDistance: number;
  brakingSkidIntensity: number;
  crashed: boolean;
  finished: boolean;
  runTime: number;
  wheelSpeedRatio: number;
  airSlowMoScale: number;
  interpolationAlpha: number;
}

interface BodyPoseSnapshot {
  chassisPos: Vec2;
  chassisAngle: number;
  chassisVel: Vec2;
  rearWheelPos: Vec2;
  rearWheelAngle: number;
  frontWheelPos: Vec2;
  frontWheelAngle: number;
  rearCompression: number;
  frontCompression: number;
  detachedRiderPos: Vec2;
  detachedRiderAngle: number;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec2(a: Vec2, b: Vec2, t: number): Vec2 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

function localToWorld(origin: Vec2, angle: number, lx: number, ly: number): Vec2 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: origin.x + lx * c - ly * s,
    y: origin.y + lx * s + ly * c,
  };
}

function normalizeAngleRad(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export const BIKE_GEOMETRY = {
  wheelRadius: 0.31,
  rearAxleLocal: { x: -0.64, y: -0.27 },
  frontAxleLocal: { x: 0.64, y: -0.27 },
  forkTopLocal: { x: 0.36, y: 0.44 },
  rearShockTopLocal: { x: -0.44, y: 0.24 },
  swingarmPivotLocal: { x: -0.14, y: -0.15 },
  headColliderLocal: { x: -0.10, y: 1.02 },
  headColliderRadius: 0.15,
  spawnX: START_X,
};

/**
 * Physical suspension travel hard-stops calibrated strictly within chassis fender/exhaust/fork
 * clearance so rigid parts NEVER clip inside either tire even on maximum-height landings.
 */
export const SUSPENSION_LIMITS = {
  rearMaxComp: 0.135,
  rearMinDroop: -0.095,
  frontMaxComp: 0.150,
  frontMinDroop: -0.105,
} as const;

/**
 * 120Hz internal Box2D step eliminates polygonal facet stepping & jitter on fast hill descents
 * and keeps suspension transitions razor-smooth across 60Hz/90Hz/120Hz displays.
 */
const FIXED_DT = 1 / 120;
const MAX_FRAME_DT = 0.05;
const MAX_SUBSTEPS = 8;

function normalize(x: number, y: number): Vec2 {
  const len = Math.hypot(x, y) || 1;
  return { x: x / len, y: y / len };
}

export class MotorcyclePhysics {
  public readonly track: TrackData;
  private tuning: PhysicsTuning;
  private world!: planck.World;
  private terrainBody!: planck.Body;
  private chassis!: planck.Body;
  private rearWheel!: planck.Body;
  private frontWheel!: planck.Body;
  private rearWheelFixture!: planck.Fixture;
  private frontWheelFixture!: planck.Fixture;
  private rearJoint: planck.WheelJoint | null = null;
  private frontJoint: planck.WheelJoint | null = null;
  private detachedRiderBody: planck.Body | null = null;
  private pendingDetachRider = false;
  private pendingDetachFrontWheel = false;
  private pendingDetachRearWheel = false;
  private inWorldStep = false;

  private riderIK: ArticulatedRiderIK;
  private riderPose: RiderPoseWorld;
  private activeRiderMotionState: RiderMotionStateId = 'idle_relaxed_breathe';
  private activeCrashOutcome: CrashOutcome | null = null;
  private frontWheelDetached = false;
  private rearWheelDetached = false;

  private prevPose!: BodyPoseSnapshot;
  private currPose!: BodyPoseSnapshot;
  private interpAlpha = 1;

  private accumulator = 0;
  private rearContactCount = 0;
  private frontContactCount = 0;
  private wasAirborne = false;
  private prevWasGrounded = true;
  private airTime = 0;
  private maxAirAltitude = 0;
  private prevVx = 0;
  private prevHeadY = 1.6;
  private justLandedTimer = 0;
  private justEndedWheelieTimer = 0;
  private riderBounceDustCooldown = 0;
  private brakingSkidIntensity = 0;
  private rearTireLoad = 0;
  private frontTireLoad = 0;

  // Telemetry & run stats
  private crashed = false;
  private finished = false;
  private runTime = 0;
  private topSpeedKmh = 0;
  private wheelieActive = false;
  private wheelieType: 'rear' | 'front' | null = null;
  private stoppieActive = false;
  private wheelieGrace = 0;
  private wheelieTime = 0;
  private wheelieDistance = 0;
  private bestWheelieTime = 0;
  private bestWheelieDistance = 0;
  private bestRearWheelieTime = 0;
  private bestRearWheelieDistance = 0;
  private bestFrontWheelieTime = 0;
  private bestFrontWheelieDistance = 0;
  private wheelSpinCooldown = 0;

  // Gameplay dialogue trigger guards & cinematic airborne slow-motion
  private wheelieVoiceFired = false;
  private airVoiceTierFired = 0;
  private idleDuration = 0;
  private airSlowMoScale = 1.0;

  // Events drained by renderer/audio
  public pendingDustEvents: DustEvent[] = [];
  public pendingVoiceEvents: GameplayVoiceEvent[] = [];
  public pendingStuntEvents: StuntEvent[] = [];
  public pendingLandingImpact = 0;
  public pendingCrashTriggered = false;
  public pendingFinishTriggered = false;

  private readonly initialSpawnX: number;
  private backstopEnabled = true;
  private suspensionLevel = 1;

  constructor(tuning: PhysicsTuning = DEFAULT_TUNING, track?: TrackData, initialSpawnX = BIKE_GEOMETRY.spawnX) {
    this.track = track ?? generateTestTrack();
    this.tuning = cloneTuning(tuning);
    this.initialSpawnX = initialSpawnX;
    this.riderIK = new ArticulatedRiderIK(CG125_ANCHORS);
    this.buildWorld(this.initialSpawnX);
    this.riderPose = this.computeRiderPose({ throttle: 0, brake: 0, lean: 0 }, FIXED_DT);
    this.syncPoseSnapshots(true);
  }

  public setBackstopEnabled(enabled: boolean): void {
    this.backstopEnabled = enabled;
  }

  public setSuspensionLevel(level: number): void {
    this.suspensionLevel = Math.max(1, Math.min(5, Math.round(level)));
  }

  public zeroRunClockForLaunch(): void {
    this.runTime = 0;
    this.topSpeedKmh = 0;
    this.wheelieTime = 0;
    this.wheelieDistance = 0;
    this.idleDuration = 0;
  }

  private getCurrentSeatWorldTransform(): { pos: Vec2; angle: number } {
    const cp = this.chassis.getPosition();
    const ca = this.chassis.getAngle();
    const seatLocalX =
      CG125_ANCHORS.seat.x +
      DEFAULT_RIDER_ALIGNMENT.riderOffsetX +
      (this.riderPose?.localSeatOffsetX ?? 0);
    const seatLocalY =
      CG125_ANCHORS.seat.y +
      DEFAULT_RIDER_ALIGNMENT.riderOffsetY +
      (this.riderPose?.localSeatOffsetY ?? 0);
    const pos = localToWorld({ x: cp.x, y: cp.y }, ca, seatLocalX, seatLocalY);
    const angle =
      ca +
      (this.riderPose?.pivotLeanRad ?? 0) +
      (DEFAULT_RIDER_ALIGNMENT.riderAngleDeg * Math.PI) / 180;
    return { pos, angle };
  }

  private captureCurrentPose(): BodyPoseSnapshot {
    const cp = this.chassis.getPosition();
    const cv = this.chassis.getLinearVelocity();
    const rp = this.rearWheel.getPosition();
    const fp = this.frontWheel.getPosition();
    let detachedPos: Vec2;
    let detachedAngle: number;
    if (this.detachedRiderBody) {
      const drp = this.detachedRiderBody.getPosition();
      detachedPos = { x: drp.x, y: drp.y };
      detachedAngle = this.detachedRiderBody.getAngle();
    } else {
      const seatTf = this.getCurrentSeatWorldTransform();
      detachedPos = seatTf.pos;
      detachedAngle = seatTf.angle;
    }

    return {
      chassisPos: { x: cp.x, y: cp.y },
      chassisAngle: this.chassis.getAngle(),
      chassisVel: { x: cv.x, y: cv.y },
      rearWheelPos: { x: rp.x, y: rp.y },
      rearWheelAngle: this.rearWheel.getAngle(),
      frontWheelPos: { x: fp.x, y: fp.y },
      frontWheelAngle: this.frontWheel.getAngle(),
      rearCompression: this.rearJoint ? this.rearJoint.getJointTranslation() : 0,
      frontCompression: this.frontJoint ? this.frontJoint.getJointTranslation() : 0,
      detachedRiderPos: detachedPos,
      detachedRiderAngle: detachedAngle,
    };
  }

  private syncPoseSnapshots(copyBoth: boolean): void {
    const now = this.captureCurrentPose();
    if (copyBoth || !this.currPose) {
      this.prevPose = now;
      this.currPose = {
        chassisPos: { ...now.chassisPos },
        chassisAngle: now.chassisAngle,
        chassisVel: { ...now.chassisVel },
        rearWheelPos: { ...now.rearWheelPos },
        rearWheelAngle: now.rearWheelAngle,
        frontWheelPos: { ...now.frontWheelPos },
        frontWheelAngle: now.frontWheelAngle,
        rearCompression: now.rearCompression,
        frontCompression: now.frontCompression,
        detachedRiderPos: { ...now.detachedRiderPos },
        detachedRiderAngle: now.detachedRiderAngle,
      };
    } else {
      this.prevPose = this.currPose;
      this.currPose = now;
    }
  }

  private buildWorld(spawnXOverride?: number): void {
    this.detachedRiderBody = null;
    this.pendingDetachRider = false;
    this.pendingDetachFrontWheel = false;
    this.pendingDetachRearWheel = false;
    this.frontWheelDetached = false;
    this.rearWheelDetached = false;
    this.activeCrashOutcome = null;

    this.world = new planck.World({
      gravity: planck.Vec2(0, this.tuning.gravity),
    });

    // 1. Continuous terrain Chain from single source-of-truth high-res points
    const chainVerts = this.track.points.map((p) => planck.Vec2(p.x, p.y));
    this.terrainBody = this.world.createBody({
      type: 'static',
      position: planck.Vec2(0, 0),
    });
    this.terrainBody.createFixture({
      shape: planck.Chain(chainVerts, false),
      friction: 1.0,
      restitution: 0.02,
      userData: { kind: 'terrain' },
    });

    // 2. Spawn Honda CG 125 calibrated motorcycle rig
    const spawnX = spawnXOverride ?? this.initialSpawnX;
    const groundY = sampleTerrainHeight(this.track.points, spawnX);
    const chassisY = groundY + BIKE_GEOMETRY.wheelRadius - BIKE_GEOMETRY.rearAxleLocal.y + 0.01;

    this.chassis = this.world.createDynamicBody({
      position: planck.Vec2(spawnX, chassisY),
      angle: 0,
      angularDamping: 0.82,
      linearDamping: 0.036,
    });

    // Low center-of-mass engine & lower cradle block (+1.5% solid wheelie weight balance)
    this.chassis.createFixture({
      shape: planck.Box(0.34, 0.12, planck.Vec2(-0.024, -0.11), 0),
      density: 259,
      friction: 0.4,
      restitution: 0.04,
      filterGroupIndex: -1,
      userData: { kind: 'chassis' },
    });

    // Upper frame, fuel tank & rider core mass
    this.chassis.createFixture({
      shape: planck.Box(0.35, 0.11, planck.Vec2(-0.11, 0.17), 0),
      density: 150,
      friction: 0.35,
      restitution: 0.04,
      filterGroupIndex: -1,
      userData: { kind: 'chassis' },
    });

    // Rider helmet impact collider
    this.chassis.createFixture({
      shape: planck.Circle(
        planck.Vec2(BIKE_GEOMETRY.headColliderLocal.x, BIKE_GEOMETRY.headColliderLocal.y),
        BIKE_GEOMETRY.headColliderRadius
      ),
      density: 0.5,
      friction: 0.25,
      restitution: 0.08,
      filterGroupIndex: -1,
      userData: { kind: 'riderHead' },
    });

    // Rear wheel body
    const rearPos = planck.Vec2(
      spawnX + BIKE_GEOMETRY.rearAxleLocal.x,
      chassisY + BIKE_GEOMETRY.rearAxleLocal.y
    );
    this.rearWheel = this.world.createDynamicBody({
      position: rearPos,
      angularDamping: 0.32,
      bullet: true,
    });
    this.rearWheelFixture = this.rearWheel.createFixture({
      shape: planck.Circle(BIKE_GEOMETRY.wheelRadius),
      density: 38,
      friction: this.tuning.tireFriction,
      restitution: 0.03,
      filterGroupIndex: -1,
      userData: { kind: 'rearWheel' },
    });

    // Front wheel body
    const frontPos = planck.Vec2(
      spawnX + BIKE_GEOMETRY.frontAxleLocal.x,
      chassisY + BIKE_GEOMETRY.frontAxleLocal.y
    );
    this.frontWheel = this.world.createDynamicBody({
      position: frontPos,
      angularDamping: 0.24,
      bullet: true,
    });
    this.frontWheelFixture = this.frontWheel.createFixture({
      shape: planck.Circle(BIKE_GEOMETRY.wheelRadius),
      density: 30,
      friction: this.tuning.tireFriction,
      restitution: 0.03,
      filterGroupIndex: -1,
      userData: { kind: 'frontWheel' },
    });

    const rearAxis = normalize(
      BIKE_GEOMETRY.rearShockTopLocal.x - BIKE_GEOMETRY.rearAxleLocal.x,
      BIKE_GEOMETRY.rearShockTopLocal.y - BIKE_GEOMETRY.rearAxleLocal.y
    );
    const frontAxis = normalize(
      BIKE_GEOMETRY.forkTopLocal.x - BIKE_GEOMETRY.frontAxleLocal.x,
      BIKE_GEOMETRY.forkTopLocal.y - BIKE_GEOMETRY.frontAxleLocal.y
    );

    this.rearJoint = this.world.createJoint(
      new planck.WheelJoint(
        {
          enableMotor: true,
          motorSpeed: 0,
          maxMotorTorque: this.tuning.engineTorque,
          frequencyHz: this.tuning.rearSpringHz,
          dampingRatio: this.tuning.rearDamping,
          collideConnected: false,
        },
        this.chassis,
        this.rearWheel,
        rearPos,
        planck.Vec2(rearAxis.x, rearAxis.y)
      )
    )!;

    this.frontJoint = this.world.createJoint(
      new planck.WheelJoint(
        {
          enableMotor: false,
          motorSpeed: 0,
          maxMotorTorque: 0,
          frequencyHz: this.tuning.frontSpringHz,
          dampingRatio: this.tuning.frontDamping,
          collideConnected: false,
        },
        this.chassis,
        this.frontWheel,
        frontPos,
        planck.Vec2(frontAxis.x, frontAxis.y)
      )
    )!;

    this.setupContactListeners();
  }

  /**
   * Spawns a true independent dynamic Planck body for the detached rider using the active
   * CrashOutcome's deterministic ejection vector, spin, and bounce restitution.
   */
  private spawnDetachedRiderBody(): void {
    if (this.detachedRiderBody) return;
    const seatTf = this.getCurrentSeatWorldTransform();
    const vel = this.chassis.getLinearVelocity();
    const angVel = this.chassis.getAngularVelocity();
    const ej = this.activeCrashOutcome?.riderEjection;

    const groundY = sampleTerrainHeight(this.track.points, seatTf.pos.x);
    const spawnY = Math.max(groundY + 0.42, seatTf.pos.y + 0.12);
    const restitution = ej?.restitution ?? 0.3;

    const body = this.world.createDynamicBody({
      position: planck.Vec2(seatTf.pos.x, spawnY),
      angle: seatTf.angle,
      angularDamping: 0.48,
      linearDamping: 0.11,
      bullet: true,
    });

    // Core torso/pelvis capsule collider (filterGroupIndex: -1 prevents snagging inside bike fixtures)
    body.createFixture({
      shape: planck.Box(0.24, 0.34, planck.Vec2(0.06, 0.24), -0.25),
      density: 55,
      friction: 0.48,
      restitution,
      filterGroupIndex: -1,
      userData: { kind: 'detachedRider' },
    });

    // Head bounce dome
    body.createFixture({
      shape: planck.Circle(planck.Vec2(0.14, 0.62), 0.16),
      density: 28,
      friction: 0.38,
      restitution: Math.min(0.45, restitution + 0.06),
      filterGroupIndex: -1,
      userData: { kind: 'detachedRider' },
    });

    // Lower legs counterweight for lively ragdoll-like tumbling across asphalt
    body.createFixture({
      shape: planck.Circle(planck.Vec2(0.12, -0.18), 0.17),
      density: 32,
      friction: 0.54,
      restitution: Math.max(0.16, restitution - 0.05),
      filterGroupIndex: -1,
      userData: { kind: 'detachedRider' },
    });

    const forwardSign = vel.x >= -0.25 ? 1 : -1;
    const vxScale = ej?.vxScale ?? 1.08;
    const vxAdd = ej?.vxAdd ?? forwardSign * 2.4;
    const vyAdd = ej?.vyAdd ?? 3.2;
    const spin = ej?.spinRadPerSec ?? -forwardSign * 5.8;

    const launchVx = vel.x * vxScale + vxAdd;
    const launchVy = Math.max(vel.y * 0.4, 0) + vyAdd;
    body.setLinearVelocity(planck.Vec2(launchVx, launchVy));
    body.setAngularVelocity(angVel * 0.45 + spin);

    // Distinct counter-impulse on the Honda so motorcycle and detached rider cleanly part ways
    this.chassis.applyLinearImpulse(
      planck.Vec2(-Math.sign(vxAdd || 1) * 52, 28),
      this.chassis.getWorldCenter(),
      true
    );
    this.chassis.applyAngularImpulse((ej?.spinRadPerSec ?? -4) * -6.5, true);

    this.detachedRiderBody = body;

    // Seed prev/curr pose cleanly to avoid any 1-frame jump
    if (this.prevPose && this.currPose) {
      this.prevPose.detachedRiderPos = { x: seatTf.pos.x, y: spawnY };
      this.prevPose.detachedRiderAngle = seatTf.angle;
      this.currPose.detachedRiderPos = { x: seatTf.pos.x, y: spawnY };
      this.currPose.detachedRiderAngle = seatTf.angle;
    }
  }

  /** Breaks front and/or rear Planck WheelJoints on severe/catastrophic crashes so wheels roll away */
  private flushPendingCrashDetachments(): void {
    if (this.pendingDetachRider) {
      this.pendingDetachRider = false;
      this.spawnDetachedRiderBody();
    }

    if (this.pendingDetachFrontWheel && this.frontJoint) {
      this.pendingDetachFrontWheel = false;
      this.world.destroyJoint(this.frontJoint);
      this.frontJoint = null;
      this.frontWheelDetached = true;
      const cv = this.chassis.getLinearVelocity();
      this.frontWheel.setLinearVelocity(planck.Vec2(cv.x * 1.18 + 3.2, Math.max(1.8, cv.y + 2.4)));
      this.frontWheel.setAngularVelocity(-14);
    }

    if (this.pendingDetachRearWheel && this.rearJoint) {
      this.pendingDetachRearWheel = false;
      this.world.destroyJoint(this.rearJoint);
      this.rearJoint = null;
      this.rearWheelDetached = true;
      const cv = this.chassis.getLinearVelocity();
      this.rearWheel.setLinearVelocity(planck.Vec2(cv.x * 0.72 - 2.6, Math.max(1.6, cv.y + 2.1)));
      this.rearWheel.setAngularVelocity(10);
    }
  }

  private buildImpactContext(
    contactPart: CrashContactPart,
    normalizedImpulse: number
  ): CrashImpactContext {
    const pos = this.chassis.getPosition();
    const vel = this.chassis.getLinearVelocity();
    const slope = sampleTerrainSlope(this.track.points, pos.x);
    const relativePitchRad = normalizeAngleRad(this.chassis.getAngle() - slope);
    const speedMs = Math.hypot(vel.x, vel.y);
    const downwardSpeedMs = Math.max(0, -vel.y);

    const baseCtx: Omit<CrashImpactContext, 'impactMode'> = {
      impactImpulse: normalizedImpulse,
      relativePitchRad,
      surfaceSlopeRad: slope,
      speedMs,
      downwardSpeedMs,
      contactPart,
      airborneTime: this.airTime,
      wasWheelie: this.wheelieActive || this.justEndedWheelieTimer > 0,
    };
    const impactMode = classifyCrashImpactMode(baseCtx);
    return {
      ...baseCtx,
      impactMode,
    };
  }

  private setupContactListeners(): void {
    this.rearContactCount = 0;
    this.frontContactCount = 0;

    this.world.on('begin-contact', (contact) => {
      const a = contact.getFixtureA().getUserData() as { kind?: string } | null;
      const b = contact.getFixtureB().getUserData() as { kind?: string } | null;
      const kindA = a?.kind;
      const kindB = b?.kind;

      if (
        (kindA === 'rearWheel' && kindB === 'terrain') ||
        (kindB === 'rearWheel' && kindA === 'terrain')
      ) {
        this.rearContactCount++;
      }
      if (
        (kindA === 'frontWheel' && kindB === 'terrain') ||
        (kindB === 'frontWheel' && kindA === 'terrain')
      ) {
        this.frontContactCount++;
      }
    });

    this.world.on('end-contact', (contact) => {
      const a = contact.getFixtureA().getUserData() as { kind?: string } | null;
      const b = contact.getFixtureB().getUserData() as { kind?: string } | null;
      const kindA = a?.kind;
      const kindB = b?.kind;

      if (
        (kindA === 'rearWheel' && kindB === 'terrain') ||
        (kindB === 'rearWheel' && kindA === 'terrain')
      ) {
        this.rearContactCount = Math.max(0, this.rearContactCount - 1);
      }
      if (
        (kindA === 'frontWheel' && kindB === 'terrain') ||
        (kindB === 'frontWheel' && kindA === 'terrain')
      ) {
        this.frontContactCount = Math.max(0, this.frontContactCount - 1);
      }
    });

    this.world.on('post-solve', (contact, impulse) => {
      const a = contact.getFixtureA().getUserData() as { kind?: string } | null;
      const b = contact.getFixtureB().getUserData() as { kind?: string } | null;
      const kindA = a?.kind;
      const kindB = b?.kind;
      const normalImpulse = impulse.normalImpulses[0] ?? 0;

      // Ground-bounce dust bursts when detached rider tumbles across asphalt
      const isDetachedRiderTerrain =
        (kindA === 'detachedRider' && kindB === 'terrain') ||
        (kindB === 'detachedRider' && kindA === 'terrain');
      if (isDetachedRiderTerrain && normalImpulse > 22 && this.riderBounceDustCooldown <= 0 && this.detachedRiderBody) {
        const dp = this.detachedRiderBody.getPosition();
        const dv = this.detachedRiderBody.getLinearVelocity();
        this.pendingDustEvents.push({
          x: dp.x,
          y: sampleTerrainHeight(this.track.points, dp.x) + 0.04,
          vx: dv.x * 0.25,
          vy: 1.15,
          intensity: Math.min(1, normalImpulse / 140),
          kind: 'landing',
        });
        this.riderBounceDustCooldown = 0.14;
      }

      if (this.crashed || this.finished) return;

      const involvesTerrain = kindA === 'terrain' || kindB === 'terrain';
      if (!involvesTerrain) return;
      const otherKind = kindA === 'terrain' ? kindB : kindA;

      const angle = this.chassis.getAngle();
      const vel = this.chassis.getLinearVelocity();
      const downSpeed = Math.max(0, -vel.y);
      const pos = this.chassis.getPosition();
      const slope = sampleTerrainSlope(this.track.points, pos.x);
      const relPitch = normalizeAngleRad(angle - slope);

      // 1. Direct helmet / head ground slam
      if (otherKind === 'riderHead' && normalImpulse > 34) {
        const ctx = this.buildImpactContext('head', Math.min(1.5, normalImpulse / 95));
        this.triggerCrash(ctx);
        return;
      }

      // 2. Chassis ground slam: inverted crash, steep wheelie loop-out, or catastrophic flat belly slam
      if (otherKind === 'chassis') {
        const isInvertedOrSide = Math.cos(angle) < 0.28;
        const isWheelieLoopOut = angle > 1.72;
        const isCatastrophicFlatSlam =
          this.airTime > 0.78 && downSpeed > 9.6 && normalImpulse > 290;

        if (
          (isInvertedOrSide && normalImpulse > 54) ||
          (isWheelieLoopOut && normalImpulse > 42) ||
          isCatastrophicFlatSlam
        ) {
          const part: CrashContactPart = isWheelieLoopOut ? 'tail' : 'chassis';
          const ctx = this.buildImpactContext(part, Math.min(1.6, normalImpulse / 260));
          this.triggerCrash(ctx);
          return;
        }
      }

      // 3. Extreme nose-dive or uphill wall face-plant on front wheel
      if (
        otherKind === 'frontWheel' &&
        relPitch < -0.96 &&
        downSpeed > 7.4 &&
        normalImpulse > 180
      ) {
        const ctx = this.buildImpactContext('front_wheel', Math.min(1.6, normalImpulse / 260));
        this.triggerCrash(ctx);
      }
    });
  }

  /**
   * Triggers a genuine physical crash using deterministic context-driven CrashOutcome resolution.
   * Unconditionally detaches the rider (immediately if called outside Box2D step, or on the exact
   * same tick right after `world.step()` if triggered during `post-solve`).
   */
  public triggerCrash(explicitContext?: CrashImpactContext): void {
    if (this.crashed || this.finished) return;
    const ctx = explicitContext ?? this.buildImpactContext('head', 0.65);
    const outcome = resolveCrashOutcome(ctx);

    this.crashed = true;
    this.activeCrashOutcome = outcome;
    this.wheelieActive = false;
    this.wheelieType = null;
    this.stoppieActive = false;
    this.airSlowMoScale = 1.0;
    this.pendingDetachRider = true;
    this.pendingDetachFrontWheel = outcome.detachFrontWheel;
    this.pendingDetachRearWheel = outcome.detachRearWheel;
    this.pendingCrashTriggered = true;

    const head = this.riderPose.head;
    const vel = this.chassis.getLinearVelocity();
    this.pendingDustEvents.push({
      x: head.x,
      y: Math.max(sampleTerrainHeight(this.track.points, head.x) + 0.05, head.y),
      vx: vel.x * 0.25,
      vy: 2.4,
      intensity: 1.0,
      kind: 'crash',
    });

    // If invoked outside Box2D step lock, spawn detached rider & break wheel joints immediately!
    if (!this.inWorldStep) {
      this.flushPendingCrashDetachments();
    }
  }

  public applyTuning(next: PhysicsTuning): void {
    this.tuning = cloneTuning(next);
    this.world.setGravity(planck.Vec2(0, this.tuning.gravity));

    if (this.frontJoint) {
      this.frontJoint.setSpringFrequencyHz(this.tuning.frontSpringHz);
      this.frontJoint.setSpringDampingRatio(this.tuning.frontDamping);
    }
    if (this.rearJoint) {
      this.rearJoint.setSpringFrequencyHz(this.tuning.rearSpringHz);
      this.rearJoint.setSpringDampingRatio(this.tuning.rearDamping);
    }

    this.rearWheelFixture.setFriction(this.tuning.tireFriction);
    this.frontWheelFixture.setFriction(this.tuning.tireFriction);

    this.chassis.setAwake(true);
    this.rearWheel.setAwake(true);
    this.frontWheel.setAwake(true);
  }

  public getTuning(): PhysicsTuning {
    return cloneTuning(this.tuning);
  }

  public reset(spawnXOverride?: number): void {
    this.accumulator = 0;
    this.crashed = false;
    this.finished = false;
    this.runTime = 0;
    this.topSpeedKmh = 0;
    this.wheelieActive = false;
    this.wheelieType = null;
    this.stoppieActive = false;
    this.wheelieGrace = 0;
    this.wheelieTime = 0;
    this.wheelieDistance = 0;
    this.bestWheelieTime = 0;
    this.bestWheelieDistance = 0;
    this.bestRearWheelieTime = 0;
    this.bestRearWheelieDistance = 0;
    this.bestFrontWheelieTime = 0;
    this.bestFrontWheelieDistance = 0;
    this.wasAirborne = false;
    this.prevWasGrounded = true;
    this.airTime = 0;
    this.maxAirAltitude = 0;
    this.prevVx = 0;
    this.justLandedTimer = 0;
    this.justEndedWheelieTimer = 0;
    this.riderBounceDustCooldown = 0;
    this.wheelSpinCooldown = 0;
    this.brakingSkidIntensity = 0;
    this.rearTireLoad = 0;
    this.frontTireLoad = 0;
    this.wheelieVoiceFired = false;
    this.airVoiceTierFired = 0;
    this.idleDuration = 0;
    this.airSlowMoScale = 1.0;
    this.activeRiderMotionState = 'idle_relaxed_breathe';
    this.activeCrashOutcome = null;
    this.frontWheelDetached = false;
    this.rearWheelDetached = false;
    this.pendingDustEvents = [];
    this.pendingVoiceEvents = [];
    this.pendingStuntEvents = [];
    this.pendingLandingImpact = 0;
    this.pendingCrashTriggered = false;
    this.pendingFinishTriggered = false;

    this.riderIK.reset();
    this.buildWorld(spawnXOverride);
    this.interpAlpha = 1;
    this.riderPose = this.computeRiderPose({ throttle: 0, brake: 0, lean: 0 }, FIXED_DT);
    this.syncPoseSnapshots(true);
    this.prevHeadY = this.riderPose.head.y;
  }

  public getAirSlowMoScale(): number {
    return this.airSlowMoScale;
  }

  /**
   * Computes smooth dynamic hang-time slow-motion scale during significant jumps:
   * - Eases smoothly down to ~0.46x–0.52x once the bike clears meaningful altitude & airtime
   * - Smoothly ramps back to 1.0x right before tire touchdown so landings feel crisp and responsive
   */
  private updateAirSlowMoScale(realDt: number, activeRun: boolean): void {
    const rearGrounded = this.rearContactCount > 0 && !this.rearWheelDetached;
    const frontGrounded = this.frontContactCount > 0 && !this.frontWheelDetached;
    const airborne = !rearGrounded && !frontGrounded;

    let targetScale = 1.0;
    if (activeRun && !this.crashed && !this.finished && airborne) {
      const pos = this.chassis.getPosition();
      const vel = this.chassis.getLinearVelocity();
      const terrainY = sampleTerrainHeight(this.track.points, pos.x);
      const lookAheadX = pos.x + Math.max(1.2, Math.min(4.5, vel.x * 0.24));
      const upcomingGroundY = Math.max(terrainY, sampleTerrainHeight(this.track.points, lookAheadX));
      const altitude = Math.max(0, pos.y - 0.58 - terrainY);
      const upcomingClearance = Math.max(0, pos.y - 0.58 - upcomingGroundY);
      const timeToLand = vel.y < -0.6 ? upcomingClearance / Math.abs(vel.y) : 99;

      const approachingTouchdown = vel.y < -1.1 && (upcomingClearance < 0.95 || timeToLand <= 0.28);
      if (!approachingTouchdown && altitude >= 1.05 && this.airTime >= 0.14) {
        const extraHeight = Math.max(0, Math.min(1, (altitude - 1.05) / 1.85));
        targetScale = 0.54 - extraHeight * 0.1; // smoothly eases between 0.54x and 0.44x
      }
    }

    const rate = targetScale < this.airSlowMoScale ? 6.2 : 10.5;
    const alpha = 1 - Math.exp(-rate * Math.max(0, realDt));
    this.airSlowMoScale += (targetScale - this.airSlowMoScale) * alpha;
    if (Math.abs(1 - this.airSlowMoScale) < 0.005 && targetScale === 1) {
      this.airSlowMoScale = 1;
    }
  }

  public update(
    rawDt: number,
    input: ControlInput,
    activeRun = true,
    timeScale = 1
  ): PhysicsSnapshot {
    const clampedRealDt = Math.min(Math.max(rawDt, 0), MAX_FRAME_DT);
    this.updateAirSlowMoScale(clampedRealDt, activeRun);
    const safeScale = Math.max(0.1, Math.min(1, timeScale));
    const dt = clampedRealDt * safeScale;

    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
      this.stepFixed(FIXED_DT, input, activeRun);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    // Cap leftover accumulator cleanly if container lagged to prevent burst-stepping
    if (this.accumulator > FIXED_DT) {
      this.accumulator = FIXED_DT * 0.5;
    }

    this.interpAlpha = Math.max(0, Math.min(1, this.accumulator / FIXED_DT));
    return this.getSnapshot();
  }

  public stepFixed(dt: number, input: ControlInput, activeRun = true): void {
    this.flushPendingCrashDetachments();

    this.justLandedTimer = Math.max(0, this.justLandedTimer - dt);
    this.justEndedWheelieTimer = Math.max(0, this.justEndedWheelieTimer - dt);
    this.riderBounceDustCooldown = Math.max(0, this.riderBounceDustCooldown - dt);

    const vel = this.chassis.getLinearVelocity();
    const posBeforeStep = this.chassis.getPosition();
    const outOfFuel = Boolean(input.outOfFuel);
    // Once the front tire crosses FINISH_X (START_X + 300m), smoothly drive into the covered bay & gently brake to a calm upright halt
    const finishAutoCruise = this.finished && !this.crashed;
    const pastBayRollIn = finishAutoCruise && posBeforeStep.x >= FINISH_X + 5.2;
    const throttle = this.crashed
      ? 0
      : finishAutoCruise
        ? pastBayRollIn
          ? 0
          : vel.x < 9.5
            ? 0.34
            : 0.08
        : outOfFuel
          ? 0
          : Math.max(0, Math.min(1, input.throttle));
    const finishBrake = pastBayRollIn
      ? vel.x > 0.35
        ? Math.min(0.85, 0.22 + vel.x * 0.045)
        : 0.35
      : 0;
    const brake = this.crashed
      ? 0
      : finishAutoCruise
        ? finishBrake
        : Math.max(0, Math.min(1, input.brake));
    const lean = this.crashed || finishAutoCruise ? 0 : Math.max(-1, Math.min(1, input.lean));

    const rearGrounded = this.rearContactCount > 0 && !this.rearWheelDetached;
    const frontGrounded = this.frontContactCount > 0 && !this.frontWheelDetached;
    const anyGrounded = rearGrounded || frontGrounded;

    const prePos = this.chassis.getPosition();
    const preAngle = this.chassis.getAngle();
    const preAngVel = this.chassis.getAngularVelocity();
    const preSlope = sampleTerrainSlope(this.track.points, prePos.x);
    const relPitchPre = normalizeAngleRad(preAngle - preSlope);

    const isDeliberateStoppie =
      !finishAutoCruise && brake > 0.18 && lean > 0.18 && frontGrounded && vel.x > 1.2;
    const isActiveStoppie =
      !finishAutoCruise &&
      brake > 0.12 &&
      lean > 0.04 &&
      frontGrounded &&
      !rearGrounded &&
      relPitchPre < -0.14 &&
      vel.x > 0.7;
    const stoppieControl = isDeliberateStoppie || isActiveStoppie;

    // 1. Rear wheel drive motor (authentic CG 125 upper-gear torque taper) & dual brakes (stoppie-modulated)
    if (this.crashed) {
      this.rearJoint?.enableMotor(false);
      this.frontJoint?.enableMotor(false);
    } else if (brake > 0.05) {
      if (this.rearJoint) {
        this.rearJoint.enableMotor(true);
        this.rearJoint.setMotorSpeed(0);
        this.rearJoint.setMaxMotorTorque(
          stoppieControl ? this.tuning.engineTorque * 0.25 * brake : this.tuning.engineTorque * 1.1 * brake
        );
      }
      // Progressive front brake modulation once pitched into a rolling stoppie so the bike tracks
      // smoothly on its front tire instead of violently locking and flipping over the bars
      const frontBrakeScale = stoppieControl
        ? relPitchPre < -0.44
          ? Math.max(0.32, 0.94 - (-relPitchPre - 0.44) * 1.45)
          : 1.08
        : 0.85;
      if (this.frontJoint) {
        this.frontJoint.enableMotor(true);
        this.frontJoint.setMotorSpeed(0);
        this.frontJoint.setMaxMotorTorque(this.tuning.engineTorque * frontBrakeScale * brake);
      }
      if (!finishAutoCruise && frontGrounded && vel.x > 2.0 && !stoppieControl) {
        this.chassis.applyTorque(-this.tuning.leanTorque * 0.24 * brake, true);
      }
    } else if (throttle > 0.02) {
      const wheelOmega = Math.abs(this.rearWheel.getAngularVelocity());
      const speedRatio = Math.min(1, wheelOmega / Math.max(1, this.tuning.maxWheelSpeed));
      // Strong low-end pull tapering smoothly in upper gears (~56–62 km/h authentic CG 125 speed)
      const torqueScale = 1.0 - 0.64 * Math.pow(speedRatio, 1.35);
      const targetOmega = -this.tuning.maxWheelSpeed * throttle;
      if (this.rearJoint) {
        this.rearJoint.enableMotor(true);
        this.rearJoint.setMotorSpeed(targetOmega);
        this.rearJoint.setMaxMotorTorque(this.tuning.engineTorque * throttle * torqueScale);
      }
      if (this.frontJoint) {
        this.frontJoint.enableMotor(false);
        this.frontJoint.setMaxMotorTorque(0);
      }
    } else {
      if (this.rearJoint) {
        this.rearJoint.enableMotor(true);
        this.rearJoint.setMotorSpeed(0);
        this.rearJoint.setMaxMotorTorque(14);
      }
      if (this.frontJoint) {
        this.frontJoint.enableMotor(false);
        this.frontJoint.setMaxMotorTorque(0);
      }
    }

    // 2. Dual Stunt Pitch Control: Rear Wheelie ("تک‌چرخ عقب") & Front Wheelie / Stoppie ("تک‌چرخ جلو")
    if (!this.crashed) {
      const angle = preAngle;
      const angVel = preAngVel;
      const relPitch = relPitchPre;

      if (finishAutoCruise) {
        // Gently level the Honda upright as it rolls cleanly out through the finish tunnel
        const levelTorque = -relPitch * 420 - angVel * 95;
        this.chassis.applyTorque(levelTorque, true);
      } else if (anyGrounded) {
        if (lean < -0.01) {
          if (frontGrounded && relPitch < -0.12) {
            // Smooth recovery bringing rear wheel back down from a stoppie
            this.chassis.applyTorque(-lean * this.tuning.leanTorque * 0.96, true);
            if (angVel > 1.8) {
              this.chassis.applyTorque(-angVel * 28, true);
            }
          } else {
            // Rear Wheelie: smooth progressive lift + sweet-spot balance cushion (0.42..1.12 rad)
            const liftTaper =
              relPitch <= 0.34
                ? 1.0
                : relPitch < 0.78
                  ? Math.max(0, 1.0 - (relPitch - 0.34) / 0.44)
                  : 0;

            const driveLiftAssist =
              rearGrounded && throttle > 0.15 && relPitch < 0.44
                ? throttle * 140 * Math.max(0, 1 - Math.max(0, relPitch) / 0.46)
                : 0;

            this.chassis.applyTorque(
              -lean * this.tuning.leanTorque * liftTaper + driveLiftAssist,
              true
            );

            if (rearGrounded && relPitch > 0.42 && relPitch < 1.12) {
              const overIdeal = Math.max(0, relPitch - 0.5);
              const pastPeakFade = relPitch > 0.94 ? Math.max(0.18, 1 - (relPitch - 0.94) * 4.8) : 1;
              const cushionTorque = Math.min(760, overIdeal * 1620) * pastPeakFade;
              const upwardDamp = angVel > 0 ? angVel * (145 + overIdeal * 290) : angVel * 32;
              this.chassis.applyTorque(-(cushionTorque + upwardDamp), true);
            } else if (rearGrounded && relPitch >= 1.12) {
              this.chassis.applyTorque(-lean * this.tuning.leanTorque * 0.34, true);
            }
          }
        } else if (lean > 0.01) {
          if (stoppieControl) {
            // Front Wheelie / Stoppie: smooth progressive rear lift + sweet-spot cushion (-0.42..-1.06 rad)
            const stoppieLiftTaper =
              relPitch >= -0.34
                ? 1.0
                : relPitch > -0.78
                  ? Math.max(0, 1.0 - (-relPitch - 0.34) / 0.44)
                  : 0;

            const stoppieBrakeAssist =
              frontGrounded && vel.x > 1.8 && relPitch > -0.44
                ? brake * 175 * Math.max(0, 1 - Math.max(0, -relPitch) / 0.46)
                : 0;

            this.chassis.applyTorque(
              -lean * this.tuning.leanTorque * 0.96 * stoppieLiftTaper - stoppieBrakeAssist,
              true
            );

            if (frontGrounded && relPitch < -0.42 && relPitch > -1.06) {
              const overIdeal = Math.max(0, -relPitch - 0.48);
              const pastPeakFade = -relPitch > 0.90 ? Math.max(0.18, 1 - (-relPitch - 0.90) * 4.6) : 1;
              const cushionTorque = Math.min(760, overIdeal * 1640) * pastPeakFade;
              const noseDamp = angVel < 0 ? -angVel * (148 + overIdeal * 290) : -angVel * 32;
              this.chassis.applyTorque(cushionTorque + noseDamp, true);
            } else if (frontGrounded && relPitch <= -1.06) {
              // Allows genuine endo loop-over if pushed hard well past tipping point
              this.chassis.applyTorque(-lean * this.tuning.leanTorque * 0.36, true);
            }
          } else {
            // Lean Forward WITHOUT brake: crisp wheelie recovery & anti-endo guard (never nose-dives!)
            if (relPitch > 0.06 || !frontGrounded) {
              this.chassis.applyTorque(-lean * this.tuning.leanTorque * 0.9, true);
            } else {
              const forwardTaper = Math.max(0.18, Math.min(0.62, 0.55 + relPitch * 1.4));
              this.chassis.applyTorque(-lean * this.tuning.leanTorque * forwardTaper, true);
            }

            if (relPitch < 0.08 && angVel < 0) {
              const antiNoseDiveDamp = -angVel * (58 + Math.max(0, -relPitch) * 185);
              this.chassis.applyTorque(antiNoseDiveDamp, true);
            }
          }
        }

        // Subtle sweet-spot pitch stability while balancing either rear or front wheelie (scales gently with Suspension upgrade)
        const suspStabMult = 1 + (this.suspensionLevel - 1) * 0.08;
        if (rearGrounded && !frontGrounded && relPitch > 0.16 && relPitch < 1.12) {
          const baseDamp = (angVel > 0 ? 58 : 28) * suspStabMult;
          this.chassis.applyTorque(-angVel * baseDamp, true);
        } else if (frontGrounded && !rearGrounded && relPitch < -0.15 && relPitch > -1.06) {
          const baseDamp = (angVel < 0 ? 58 : 28) * suspStabMult;
          this.chassis.applyTorque(-angVel * baseDamp, true);
        }
      } else {
        // Mid-air pitch control (smooth, responsive, gently self-damped when neutral)
        if (Math.abs(lean) > 0.01) {
          this.chassis.applyTorque(-lean * this.tuning.airControlTorque, true);
        } else {
          this.chassis.applyTorque(-angVel * 14, true);
        }
        if (Math.abs(angVel) > 3.2) {
          this.chassis.applyTorque(-angVel * 22, true);
        }
      }
    }

    // 3. Smooth quadratic progressive hydraulic bump-stops inside strict physical clearance limits
    if (this.rearJoint) {
      this.applySuspensionBumpStop(
        this.rearJoint,
        this.rearWheel,
        SUSPENSION_LIMITS.rearMaxComp * 0.68,
        SUSPENSION_LIMITS.rearMinDroop * 0.78
      );
    }
    if (this.frontJoint) {
      this.applySuspensionBumpStop(
        this.frontJoint,
        this.frontWheel,
        SUSPENSION_LIMITS.frontMaxComp * 0.68,
        SUSPENSION_LIMITS.frontMinDroop * 0.78
      );
    }

    // 4. Progressive aerodynamic drag (caps realistic CG 125 top end cleanly)
    const speedSq = vel.x * vel.x + vel.y * vel.y;
    if (speedSq > 4) {
      const speed = Math.sqrt(speedSq);
      const dragCoeff = speed > 13.5 ? 0.068 : 0.046;
      this.chassis.applyForceToCenter(
        planck.Vec2(-vel.x * speed * dragCoeff, -vel.y * speed * dragCoeff),
        true
      );
    }

    // 5. Advance Box2D world by fixed timestep (120Hz)
    this.inWorldStep = true;
    this.world.step(dt, 10, 4);
    this.inWorldStep = false;

    // Enforce strict post-step suspension travel hard-stops so rigid chassis/fenders NEVER clip into tires
    this.enforceSuspensionHardLimits();

    // Soft garage-doorway backstop barrier (START_X - 1.5m) during LAUNCH_COUNTDOWN & PLAYING
    const minBackstopX = START_X - 1.5;
    if (this.backstopEnabled && !this.crashed && !this.finished) {
      const bPos = this.chassis.getPosition();
      const bVel = this.chassis.getLinearVelocity();
      if (bPos.x < minBackstopX) {
        const dx = minBackstopX - bPos.x;
        this.chassis.setPosition(planck.Vec2(minBackstopX, bPos.y));
        const rp = this.rearWheel.getPosition();
        const fp = this.frontWheel.getPosition();
        this.rearWheel.setPosition(planck.Vec2(rp.x + dx, rp.y));
        this.frontWheel.setPosition(planck.Vec2(fp.x + dx, fp.y));
        if (bVel.x < 0) {
          this.chassis.setLinearVelocity(planck.Vec2(0, bVel.y));
          this.rearWheel.setLinearVelocity(planck.Vec2(0, this.rearWheel.getLinearVelocity().y));
          this.frontWheel.setLinearVelocity(planck.Vec2(0, this.frontWheel.getLinearVelocity().y));
          this.rearWheel.setAngularVelocity(0);
          this.frontWheel.setAngularVelocity(0);
        }
      }
    }

    // Immediately detach rider & break wheel joints on the exact crash tick outside step lock!
    this.flushPendingCrashDetachments();

    // Smooth ramp-exit launch feathering for predictable, weighty aerial arcs
    const postRearGrounded = this.rearContactCount > 0 && !this.rearWheelDetached;
    const postFrontGrounded = this.frontContactCount > 0 && !this.frontWheelDetached;
    const postAnyGrounded = postRearGrounded || postFrontGrounded;
    if (!this.crashed && !this.finished && this.prevWasGrounded && !postAnyGrounded) {
      const launchVel = this.chassis.getLinearVelocity();
      if (launchVel.y > 7.4) {
        const cappedVy = 7.4 + (launchVel.y - 7.4) * 0.45;
        this.chassis.setLinearVelocity(planck.Vec2(launchVel.x, cappedVy));
      }
    }
    this.prevWasGrounded = postAnyGrounded;

    this.syncPoseSnapshots(false);
    this.interpAlpha = 1;

    // 6. Post-step kinematics, tire load, landing detection, dust, braking skid & voice triggers
    const postPos = this.chassis.getPosition();
    const postVel = this.chassis.getLinearVelocity();
    const speedMs = Math.hypot(postVel.x, postVel.y);
    const speedKmh = speedMs * 3.6;

    const computeTireLoad = (
      grounded: boolean,
      joint: planck.WheelJoint | null,
      maxComp: number
    ): number => {
      if (!grounded || !joint) return 0;
      const comp = Math.max(0, joint.getJointTranslation());
      const compSpeed = Math.max(0, joint.getJointSpeed());
      return Math.min(1, 0.16 + (comp / maxComp) * 0.74 + Math.min(0.25, compSpeed * 0.11));
    };
    const loadAlpha = 1 - Math.exp(-26 * dt);
    this.rearTireLoad +=
      (computeTireLoad(postRearGrounded, this.rearJoint, SUSPENSION_LIMITS.rearMaxComp) -
        this.rearTireLoad) *
      loadAlpha;
    this.frontTireLoad +=
      (computeTireLoad(postFrontGrounded, this.frontJoint, SUSPENSION_LIMITS.frontMaxComp) -
        this.frontTireLoad) *
      loadAlpha;

    this.brakingSkidIntensity =
      !this.crashed && brake > 0.35 && postAnyGrounded && speedKmh > 12
        ? Math.min(1, ((speedKmh - 12) / 38) * brake)
        : 0;

    const terrainY = sampleTerrainHeight(this.track.points, postPos.x);
    const altitude = Math.max(0, postPos.y - 0.58 - terrainY);

    if (!postAnyGrounded && !this.crashed && !this.finished) {
      this.airTime += dt;
      if (altitude > this.maxAirAltitude) {
        this.maxAirAltitude = altitude;
      }
      if (activeRun) {
        if (
          this.airVoiceTierFired < 3 &&
          (this.maxAirAltitude >= 2.85 || (this.airTime >= 0.92 && this.maxAirAltitude >= 2.05))
        ) {
          this.airVoiceTierFired = 3;
          this.pendingVoiceEvents.push('jumpExtreme');
        } else if (
          this.airVoiceTierFired < 2 &&
          (this.maxAirAltitude >= 1.75 || (this.airTime >= 0.52 && this.maxAirAltitude >= 1.32))
        ) {
          this.airVoiceTierFired = 2;
          this.pendingVoiceEvents.push('jumpHigh');
        } else if (
          this.airVoiceTierFired < 1 &&
          this.maxAirAltitude >= 0.88 &&
          this.airTime >= 0.22
        ) {
          this.airVoiceTierFired = 1;
          this.pendingVoiceEvents.push('jumpSmall');
        }
      }
    }

    // Detect normal landing from air
    if (this.wasAirborne && postAnyGrounded) {
      const downImpact = Math.max(0, -postVel.y);
      const compSpeed =
        Math.max(0, this.rearJoint?.getJointSpeed() ?? 0) +
        Math.max(0, this.frontJoint?.getJointSpeed() ?? 0);
      const impactScore = Math.min(1, downImpact * 0.12 + compSpeed * 0.09);

      if (impactScore > 0.16) {
        this.justLandedTimer = Math.max(this.justLandedTimer, 0.28);
        this.pendingLandingImpact = Math.max(this.pendingLandingImpact, impactScore);
        const contactWheel = postRearGrounded ? this.rearWheel : this.frontWheel;
        const wp = contactWheel.getPosition();
        this.pendingDustEvents.push({
          x: wp.x,
          y: wp.y - BIKE_GEOMETRY.wheelRadius * 0.92,
          vx: postVel.x * 0.3,
          vy: 0.9 + impactScore * 1.4,
          intensity: impactScore,
          kind: 'landing',
        });

        const upright = Math.cos(this.chassis.getAngle()) > 0.52;
        if (
          activeRun &&
          !this.crashed &&
          !this.finished &&
          upright &&
          impactScore >= 0.32 &&
          (this.airTime >= 0.42 || this.maxAirAltitude >= 1.05)
        ) {
          this.pendingVoiceEvents.push('cleanLanding');
        }
      }

      this.airTime = 0;
      this.maxAirAltitude = 0;
      this.airVoiceTierFired = 0;
    }
    this.wasAirborne = !postAnyGrounded;

    // Rear tire wheelspin & braking dust puffs
    this.wheelSpinCooldown = Math.max(0, this.wheelSpinCooldown - dt);
    if (!this.crashed && postRearGrounded && this.wheelSpinCooldown <= 0) {
      const rwOmega = this.rearWheel.getAngularVelocity();
      const rimSpeed = -rwOmega * BIKE_GEOMETRY.wheelRadius;
      const slip = rimSpeed - postVel.x;
      if (
        (throttle > 0.45 && (slip > 2.2 || (throttle > 0.7 && postVel.x < 10))) ||
        this.brakingSkidIntensity > 0.35
      ) {
        const rp = this.rearWheel.getPosition();
        this.pendingDustEvents.push({
          x: rp.x - 0.12,
          y: rp.y - BIKE_GEOMETRY.wheelRadius * 0.94,
          vx: postVel.x - 2.2 - Math.min(4, Math.abs(slip) * 0.45),
          vy: 0.65,
          intensity: Math.min(1, 0.35 + Math.max(slip * 0.12, this.brakingSkidIntensity * 0.65)),
          kind: 'wheelspin',
        });
        this.wheelSpinCooldown = 0.055;
      }
    }

    // Update articulated rider spring-dampers + 32-state motion catalog
    this.riderPose = this.computeRiderPose(input, dt);

    // Secondary ground-penetration head guard ONLY when truly hitting terrain (never prematurely airborne or after finish!)
    if (!this.crashed && !this.finished) {
      const head = this.riderPose.head;
      const headVy = (head.y - this.prevHeadY) / Math.max(dt, 0.001);
      const terrainUnderHead = sampleTerrainHeight(this.track.points, head.x);
      const isInverted = Math.cos(this.chassis.getAngle()) < 0.08;
      if (isInverted && head.y - terrainUnderHead <= 0.06 && headVy < -2.4) {
        const ctx = this.buildImpactContext('head', Math.min(1.3, Math.abs(headVy) / 7.5));
        this.triggerCrash(ctx);
      }
    }
    this.prevHeadY = this.riderPose.head.y;

    // Update telemetry, wheelie tracker & high-speed/idle voice events
    if (activeRun && !this.crashed) {
      this.runTime += dt;
      if (speedKmh > this.topSpeedKmh) {
        this.topSpeedKmh = speedKmh;
      }

      if (postAnyGrounded && speedKmh >= 54) {
        this.pendingVoiceEvents.push('highSpeed');
      }

      if (speedKmh < 1.8 && throttle < 0.05 && this.runTime > 1.5) {
        this.idleDuration += dt;
        if (this.idleDuration >= 6.5) {
          this.idleDuration = 0;
          this.pendingVoiceEvents.push('idle');
        }
      } else {
        this.idleDuration = 0;
      }
    }

    const angle = this.chassis.getAngle();
    const postSlope = sampleTerrainSlope(this.track.points, postPos.x);
    const relPitchPost = normalizeAngleRad(angle - postSlope);
    const rearWheelPosPost = this.rearWheel.getPosition();
    const frontWheelPosPost = this.frontWheel.getPosition();
    const frontRaisedAboveRear = frontWheelPosPost.y - rearWheelPosPost.y > 0.14;
    const rearRaisedAboveFront = rearWheelPosPost.y - frontWheelPosPost.y > 0.13;

    // Dual Stunt Recognition:
    // - Rear Wheelie ("تک‌چرخ عقب"): rear wheel grounded, front wheel lifted above rear, positive pitch
    // - Front Wheelie / Stoppie ("تک‌چرخ جلو"): front wheel grounded, rear wheel lifted above front, negative pitch
    const isRearWheelie =
      !this.crashed &&
      !this.finished &&
      postRearGrounded &&
      !postFrontGrounded &&
      Math.cos(angle) > 0.25 &&
      relPitchPost > 0.16 &&
      relPitchPost < 1.32 &&
      frontRaisedAboveRear &&
      postVel.x > 1.2;

    const isFrontWheelie =
      !this.crashed &&
      !this.finished &&
      postFrontGrounded &&
      !postRearGrounded &&
      Math.cos(angle) > 0.22 &&
      relPitchPost < -0.15 &&
      relPitchPost > -1.25 &&
      rearRaisedAboveFront &&
      postVel.x > 0.85;

    const finalizeStuntIfEnded = () => {
      if (
        !this.crashed &&
        !this.finished &&
        (this.wheelieDistance >= 1.8 || this.wheelieTime >= 0.45)
      ) {
        this.pendingStuntEvents.push({
          kind: this.wheelieType ?? 'rear',
          distance: this.wheelieDistance,
          time: this.wheelieTime,
          x: postPos.x,
          y: postPos.y + 1.35,
        });
      }
      this.wheelieTime = 0;
      this.wheelieDistance = 0;
      this.wheelieVoiceFired = false;
    };

    if (isRearWheelie || isFrontWheelie) {
      const activeKind: 'rear' | 'front' = isRearWheelie ? 'rear' : 'front';
      if (this.wheelieActive && this.wheelieType && this.wheelieType !== activeKind) {
        finalizeStuntIfEnded();
      }
      this.wheelieActive = true;
      this.wheelieType = activeKind;
      this.stoppieActive = activeKind === 'front';
      this.wheelieGrace = activeKind === 'front' ? 0.2 : 0.18;
      this.wheelieTime += dt;
      this.wheelieDistance += Math.max(0, postVel.x * dt);

      if (this.wheelieTime > this.bestWheelieTime) {
        this.bestWheelieTime = this.wheelieTime;
      }
      if (this.wheelieDistance > this.bestWheelieDistance) {
        this.bestWheelieDistance = this.wheelieDistance;
      }
      if (activeKind === 'rear') {
        if (this.wheelieTime > this.bestRearWheelieTime) {
          this.bestRearWheelieTime = this.wheelieTime;
        }
        if (this.wheelieDistance > this.bestRearWheelieDistance) {
          this.bestRearWheelieDistance = this.wheelieDistance;
        }
      } else {
        if (this.wheelieTime > this.bestFrontWheelieTime) {
          this.bestFrontWheelieTime = this.wheelieTime;
        }
        if (this.wheelieDistance > this.bestFrontWheelieDistance) {
          this.bestFrontWheelieDistance = this.wheelieDistance;
        }
      }

      if (activeRun && !this.wheelieVoiceFired && this.wheelieTime >= 1.1) {
        this.wheelieVoiceFired = true;
        this.pendingVoiceEvents.push('wheelie');
      }
    } else if (this.wheelieActive) {
      this.wheelieGrace -= dt;
      const landedOrFlat =
        this.wheelieType === 'front'
          ? postRearGrounded || relPitchPost >= -0.06 || !rearRaisedAboveFront
          : postFrontGrounded || relPitchPost <= 0.08 || !frontRaisedAboveRear;
      if (this.wheelieGrace <= 0 || landedOrFlat || this.crashed || this.finished) {
        finalizeStuntIfEnded();
        this.wheelieActive = false;
        this.wheelieType = null;
        this.stoppieActive = false;
        this.justEndedWheelieTimer = 0.28;
      }
    }

    // Trigger 300m finish the exact moment the front tire crosses FINISH_X
    if (activeRun && !this.finished && !this.crashed && frontWheelPosPost.x >= FINISH_X) {
      this.finished = true;
      this.wheelieActive = false;
      this.wheelieType = null;
      this.stoppieActive = false;
      this.pendingFinishTriggered = true;
    }

    this.prevVx = postVel.x;
  }

  /**
   * Enforces strict post-step physical suspension travel hard-stops on both joints so tires
   * NEVER clip into fenders, forks, swingarm, or exhaust even after massive airborne landings.
   */
  private enforceSuspensionHardLimits(): void {
    const clampJoint = (
      joint: planck.WheelJoint | null,
      wheel: planck.Body,
      grounded: boolean,
      maxComp: number,
      minDroop: number
    ) => {
      if (!joint) return;
      const tr = joint.getJointTranslation();
      if (tr <= maxComp && tr >= minDroop) return;

      const worldAxis = this.chassis.getWorldVector(joint.getLocalAxisA());
      const cp = this.chassis.getPosition();
      const wp = wheel.getPosition();

      if (tr > maxComp) {
        const excess = tr - maxComp;
        const chassisLift = grounded ? 0.9 : 0.6;
        const wheelDrop = 1 - chassisLift;
        this.chassis.setPosition(
          planck.Vec2(
            cp.x + worldAxis.x * excess * chassisLift,
            cp.y + worldAxis.y * excess * chassisLift
          )
        );
        wheel.setPosition(
          planck.Vec2(
            wp.x - worldAxis.x * excess * wheelDrop,
            wp.y - worldAxis.y * excess * wheelDrop
          )
        );
        const cv = this.chassis.getLinearVelocityFromWorldPoint(wp);
        const wv = wheel.getLinearVelocity();
        const closingSpd = (wv.x - cv.x) * worldAxis.x + (wv.y - cv.y) * worldAxis.y;
        if (closingSpd > 0) {
          const cVel = this.chassis.getLinearVelocity();
          this.chassis.setLinearVelocity(
            planck.Vec2(
              cVel.x + worldAxis.x * closingSpd * chassisLift * 0.85,
              cVel.y + worldAxis.y * closingSpd * chassisLift * 0.85
            )
          );
          wheel.setLinearVelocity(
            planck.Vec2(
              wv.x - worldAxis.x * closingSpd * wheelDrop * 0.85,
              wv.y - worldAxis.y * closingSpd * wheelDrop * 0.85
            )
          );
        }
      } else {
        const excess = minDroop - tr;
        this.chassis.setPosition(
          planck.Vec2(cp.x - worldAxis.x * excess * 0.35, cp.y - worldAxis.y * excess * 0.35)
        );
        wheel.setPosition(
          planck.Vec2(wp.x + worldAxis.x * excess * 0.65, wp.y + worldAxis.y * excess * 0.65)
        );
        const cv = this.chassis.getLinearVelocityFromWorldPoint(wp);
        const wv = wheel.getLinearVelocity();
        const openingSpd = -((wv.x - cv.x) * worldAxis.x + (wv.y - cv.y) * worldAxis.y);
        if (openingSpd > 0) {
          const cVel = this.chassis.getLinearVelocity();
          this.chassis.setLinearVelocity(
            planck.Vec2(
              cVel.x - worldAxis.x * openingSpd * 0.25,
              cVel.y - worldAxis.y * openingSpd * 0.25
            )
          );
          wheel.setLinearVelocity(
            planck.Vec2(
              wv.x + worldAxis.x * openingSpd * 0.55,
              wv.y + worldAxis.y * openingSpd * 0.55
            )
          );
        }
      }
    };

    clampJoint(
      this.rearJoint,
      this.rearWheel,
      this.rearContactCount > 0,
      SUSPENSION_LIMITS.rearMaxComp,
      SUSPENSION_LIMITS.rearMinDroop
    );
    clampJoint(
      this.frontJoint,
      this.frontWheel,
      this.frontContactCount > 0,
      SUSPENSION_LIMITS.frontMaxComp,
      SUSPENSION_LIMITS.frontMinDroop
    );
  }

  /**
   * Smooth quadratic progressive bump-stop & top-out cushion:
   * Eliminates abrupt linear force steps when descending steep slopes or cresting hills!
   */
  private applySuspensionBumpStop(
    joint: planck.WheelJoint,
    wheel: planck.Body,
    maxCompression: number,
    minDroop: number
  ): void {
    const tr = joint.getJointTranslation();
    const spd = joint.getJointSpeed();
    let forceMag = 0;

    if (tr > maxCompression) {
      const excess = tr - maxCompression;
      forceMag = -(excess * 4200 + excess * excess * 22000 + Math.max(0, spd) * 185);
    } else if (tr < minDroop) {
      const excess = minDroop - tr;
      // Progressive soft top-out cushion prevents stepped bouncing while rolling down steep hills
      forceMag = excess * 950 + excess * excess * 14500 - Math.min(0, spd) * 75;
    }

    if (Math.abs(forceMag) > 0.01) {
      const axisLocal = joint.getLocalAxisA();
      const worldAxis = this.chassis.getWorldVector(axisLocal);
      const fx = worldAxis.x * forceMag;
      const fy = worldAxis.y * forceMag;
      wheel.applyForceToCenter(planck.Vec2(fx, fy), true);
      this.chassis.applyForce(planck.Vec2(-fx, -fy), wheel.getPosition(), true);
    }
  }

  private computeRiderPose(input: ControlInput, dt: number): RiderPoseWorld {
    const pos = this.chassis.getPosition();
    const vel = this.chassis.getLinearVelocity();
    const angle = this.chassis.getAngle();

    const accelX = (vel.x - this.prevVx) / Math.max(dt, 0.001);
    const rearComp = Math.max(0, this.rearJoint?.getJointTranslation() ?? 0);
    const frontComp = Math.max(0, this.frontJoint?.getJointTranslation() ?? 0);
    const avgComp = Math.min(1, ((rearComp + frontComp) * 0.5) / 0.22);
    const avgCompVel =
      ((this.rearJoint?.getJointSpeed() ?? 0) + (this.frontJoint?.getJointSpeed() ?? 0)) * 0.5;
    const wheelSpeedRatio = Math.min(
      1,
      Math.abs(this.rearWheel.getAngularVelocity()) / Math.max(1, this.tuning.maxWheelSpeed)
    );
    const airborne =
      (this.rearContactCount === 0 || this.rearWheelDetached) &&
      (this.frontContactCount === 0 || this.frontWheelDetached);
    const slope = sampleTerrainSlope(this.track.points, pos.x);
    const detachedSpeed = this.detachedRiderBody
      ? Math.hypot(
          this.detachedRiderBody.getLinearVelocity().x,
          this.detachedRiderBody.getLinearVelocity().y
        )
      : 0;

    const motionProfile = resolveRiderMotionState({
      speedKmh: Math.hypot(vel.x, vel.y) * 3.6,
      throttle: this.crashed ? 0 : input.throttle,
      brake: this.crashed ? 0 : input.brake,
      lean: this.crashed ? 0 : input.lean,
      longitudinalAccel: accelX,
      chassisAngle: angle,
      terrainSlopeRad: slope,
      compressionAmount: avgComp,
      compressionVelocity: avgCompVel,
      airborne,
      verticalVelocity: vel.y,
      wheelieActive: this.wheelieActive && this.wheelieType === 'rear',
      stoppieActive: this.stoppieActive,
      brakingSkidIntensity: this.brakingSkidIntensity,
      justLandedTimer: this.justLandedTimer,
      justEndedWheelieTimer: this.justEndedWheelieTimer,
      crashed: this.crashed,
      detachedRiderSpeedMs: detachedSpeed,
      crashTrajectoryId: this.activeCrashOutcome?.riderEjection.trajectoryStateId ?? null,
    });
    this.activeRiderMotionState = motionProfile.id;

    return this.riderIK.update({
      chassisPos: { x: pos.x, y: pos.y },
      chassisAngle: angle,
      leanInput: this.crashed ? 0 : input.lean,
      throttleInput: this.crashed ? 0 : input.throttle,
      brakeInput: this.crashed ? 0 : input.brake,
      longitudinalAccel: accelX,
      compressionVelocity: avgCompVel,
      compressionAmount: avgComp,
      airborne,
      wheelSpeedRatio,
      motionProfile,
      dt,
    });
  }

  public getSnapshot(): PhysicsSnapshot {
    const alpha = this.interpAlpha;
    const cp = lerpVec2(this.prevPose.chassisPos, this.currPose.chassisPos, alpha);
    const ca = lerpNum(this.prevPose.chassisAngle, this.currPose.chassisAngle, alpha);
    const cv = lerpVec2(this.prevPose.chassisVel, this.currPose.chassisVel, alpha);
    const rp = lerpVec2(this.prevPose.rearWheelPos, this.currPose.rearWheelPos, alpha);
    const ra = lerpNum(this.prevPose.rearWheelAngle, this.currPose.rearWheelAngle, alpha);
    const fp = lerpVec2(this.prevPose.frontWheelPos, this.currPose.frontWheelPos, alpha);
    const fa = lerpNum(this.prevPose.frontWheelAngle, this.currPose.frontWheelAngle, alpha);
    const rearComp = lerpNum(this.prevPose.rearCompression, this.currPose.rearCompression, alpha);
    const frontComp = lerpNum(this.prevPose.frontCompression, this.currPose.frontCompression, alpha);
    const detachedRiderPos = lerpVec2(
      this.prevPose.detachedRiderPos,
      this.currPose.detachedRiderPos,
      alpha
    );
    const detachedRiderAngle = lerpNum(
      this.prevPose.detachedRiderAngle,
      this.currPose.detachedRiderAngle,
      alpha
    );

    const interpolatedRiderPose = this.riderIK.getInterpolatedWorldPose(cp, ca, alpha);

    const groundYBelow = sampleTerrainHeight(this.track.points, cp.x);
    const lookAheadLandingX = cp.x + Math.max(4.5, Math.min(14, cv.x * 0.65));
    const landingGroundY = sampleTerrainHeight(this.track.points, lookAheadLandingX);
    const altitude = Math.max(0, cp.y - 0.58 - groundYBelow);
    const speedKmh = Math.hypot(cv.x, cv.y) * 3.6;
    const rawRelativeDist = cp.x - START_X;
    const distanceMeters = this.finished
      ? TRACK_LENGTH_METERS
      : Math.max(0, Math.min(TRACK_LENGTH_METERS, rawRelativeDist));
    const section = getSectionAtDistance(distanceMeters);
    const wheelSpeedRatio = Math.min(
      1,
      Math.abs(this.rearWheel.getAngularVelocity()) / Math.max(1, this.tuning.maxWheelSpeed)
    );
    const rearGrounded = this.rearContactCount > 0 && !this.rearWheelDetached;
    const frontGrounded = this.frontContactCount > 0 && !this.frontWheelDetached;

    return {
      chassisPos: cp,
      chassisAngle: ca,
      chassisVel: cv,
      rearWheelPos: rp,
      rearWheelAngle: ra,
      rearWheelOmega: this.rearWheel.getAngularVelocity(),
      frontWheelPos: fp,
      frontWheelAngle: fa,
      frontWheelOmega: this.frontWheel.getAngularVelocity(),
      rearCompression: rearComp,
      frontCompression: frontComp,
      rearTireLoad: this.rearTireLoad,
      frontTireLoad: this.frontTireLoad,
      rearGrounded,
      frontGrounded,
      airborne: !rearGrounded && !frontGrounded,
      frontWheelDetached: this.frontWheelDetached,
      rearWheelDetached: this.rearWheelDetached,
      riderPose: interpolatedRiderPose,
      riderMotionState: this.activeRiderMotionState,
      riderDetached: this.crashed || this.detachedRiderBody !== null,
      detachedRiderPos,
      detachedRiderAngle,
      crashOutcome: this.activeCrashOutcome,
      groundYBelow,
      landingGroundY,
      speedKmh,
      topSpeedKmh: this.topSpeedKmh,
      distanceMeters,
      sectionLabelFa: section.labelFa,
      sectionLabelEn: section.labelEn,
      altitudeAboveTerrain: altitude,
      wheelieActive: this.wheelieActive,
      wheelieType: this.wheelieType,
      stoppieActive: this.stoppieActive,
      wheelieTime: this.wheelieTime,
      wheelieDistance: this.wheelieDistance,
      bestWheelieTime: this.bestWheelieTime,
      bestWheelieDistance: this.bestWheelieDistance,
      bestRearWheelieTime: this.bestRearWheelieTime,
      bestRearWheelieDistance: this.bestRearWheelieDistance,
      bestFrontWheelieTime: this.bestFrontWheelieTime,
      bestFrontWheelieDistance: this.bestFrontWheelieDistance,
      brakingSkidIntensity: this.brakingSkidIntensity,
      crashed: this.crashed,
      finished: this.finished,
      runTime: this.runTime,
      wheelSpeedRatio,
      airSlowMoScale: this.airSlowMoScale,
      interpolationAlpha: alpha,
    };
  }
}
