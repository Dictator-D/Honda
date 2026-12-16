import { RiderMotionProfile, RiderMotionStateId } from './riderMotionCatalog';

export interface Vec2 {
  x: number;
  y: number;
}

export interface BikeAnchorsLocal {
  seat: Vec2;
  footpeg: Vec2;
  grip: Vec2;
}

export interface RiderIKInput {
  /** Chassis world position (meters, Box2D Y-up) */
  chassisPos: Vec2;
  /** Chassis rotation angle (radians, CCW positive) */
  chassisAngle: number;
  /** Player lean input: -1 (lean back) to +1 (lean forward) */
  leanInput: number;
  /** Throttle input: 0 to 1 */
  throttleInput: number;
  /** Brake input: 0 to 1 */
  brakeInput: number;
  /** Longitudinal acceleration of bike in local X (m/s²) */
  longitudinalAccel: number;
  /** Average suspension compression velocity (m/s, positive = compressing upward) */
  compressionVelocity: number;
  /** Normalized suspension compression (0 = relaxed, 1 = bottomed out) */
  compressionAmount: number;
  /** Whether bike is airborne */
  airborne: boolean;
  /** Normalized rear wheel speed ratio (0..1) for subtle engine vibration scaling */
  wheelSpeedRatio?: number;
  /** Optional deterministic rider motion profile from riderMotionCatalog */
  motionProfile?: RiderMotionProfile;
  /** Fixed timestep dt (seconds) */
  dt: number;
}

export interface RiderPoseLocal {
  pelvis: Vec2;
  torsoMid: Vec2;
  shoulder: Vec2;
  neck: Vec2;
  head: Vec2;
  torsoPitch: number;
  headPitch: number;
  elbow: Vec2;
  hand: Vec2;
  knee: Vec2;
  foot: Vec2;
  farElbow: Vec2;
  farKnee: Vec2;
}

export interface RiderPoseWorld {
  pelvis: Vec2;
  torsoMid: Vec2;
  shoulder: Vec2;
  neck: Vec2;
  head: Vec2;
  headAngle: number;
  torsoAngle: number;
  /** Interpolated local chassis-space horizontal seat spring offset (meters) */
  localSeatOffsetX: number;
  /** Interpolated local chassis-space vertical seat compression/bounce (meters) */
  localSeatOffsetY: number;
  /** Interpolated spring-damped pivot lean angle around seat (radians, + = lean back CCW, - = lean forward CW) */
  pivotLeanRad: number;
  elbow: Vec2;
  hand: Vec2;
  knee: Vec2;
  foot: Vec2;
  /** Far-side limbs subtly offset for depth clarity in 2D profile */
  farElbow: Vec2;
  farKnee: Vec2;
  farHand: Vec2;
  farFoot: Vec2;
  /** Active deterministic rider motion state ID */
  motionStateId: RiderMotionStateId;
  motionLabelFa: string;
}

/**
 * Calibrated Honda CG 125 rider ergonomics in chassis-local meters (Y-up, bike faces +X).
 */
export const CG125_ANCHORS: BikeAnchorsLocal = {
  seat: { x: -0.34, y: 0.30 },
  footpeg: { x: -0.11, y: -0.19 },
  grip: { x: 0.19, y: 0.55 },
};

export const RIDER_BONES = {
  torsoLength: 0.47,
  neckLength: 0.08,
  headOffset: 0.14,
  upperArm: 0.325,
  forearm: 0.305,
  thigh: 0.40,
  shin: 0.39,
};

/**
 * Analytic 2-bone Inverse Kinematics solver in 2D (Y-up).
 * Guarantees exact bone lengths when target is within reach and smooth
 * clamping with zero NaNs when stretched or collapsed.
 */
export function solveTwoBoneIK(
  root: Vec2,
  target: Vec2,
  len1: number,
  len2: number,
  bendSign: 1 | -1
): { joint: Vec2; end: Vec2 } {
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const rawDist = Math.hypot(dx, dy);

  const minReach = Math.abs(len1 - len2) + 0.005;
  const maxReach = len1 + len2 - 0.002;

  if (rawDist < 1e-6) {
    return {
      joint: { x: root.x + len1 * 0.5, y: root.y + bendSign * len1 * 0.5 },
      end: { x: target.x, y: target.y },
    };
  }

  const clampedDist = Math.max(minReach, Math.min(maxReach, rawDist));
  const ux = dx / rawDist;
  const uy = dy / rawDist;

  const cosAlpha =
    (len1 * len1 + clampedDist * clampedDist - len2 * len2) /
    (2 * len1 * clampedDist);
  const clampedCos = Math.max(-1, Math.min(1, cosAlpha));
  const sinAlpha = Math.sqrt(Math.max(0, 1 - clampedCos * clampedCos));

  const px = -uy * bendSign;
  const py = ux * bendSign;

  const jointX = root.x + (ux * clampedCos + px * sinAlpha) * len1;
  const jointY = root.y + (uy * clampedCos + py * sinAlpha) * len1;

  const endX = rawDist > maxReach ? root.x + ux * maxReach : target.x;
  const endY = rawDist > maxReach ? root.y + uy * maxReach : target.y;

  return {
    joint: { x: jointX, y: jointY },
    end: { x: endX, y: endY },
  };
}

function localToWorld(origin: Vec2, angle: number, local: Vec2): Vec2 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: origin.x + local.x * c - local.y * s,
    y: origin.y + local.x * s + local.y * c,
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Multi-axis spring-damped articulated rider anchored directly in local chassis space:
 * - Vertical saddle bounce & compression on bumps and landings
 * - Backward torso shift under hard acceleration
 * - Forward weight compression under braking
 * - Dynamic lean tilt during wheelies and mid-air jumps
 * - Subtle single-cylinder engine idle vibration micro-oscillation
 * Supports accumulator-alpha interpolation against the interpolated bike transform for zero lag.
 */
export class ArticulatedRiderIK {
  private pelvisX = 0;
  private pelvisY = 0.035;
  private pelvisVx = 0;
  private pelvisVy = 0;

  private torsoPitch = 0.24;
  private torsoPitchVel = 0;

  private headPitch = 0;
  private headPitchVel = 0;

  private pivotLeanRad = 0;
  private pivotLeanVel = 0;

  // Previous & current local state for smooth sub-frame interpolation
  private prevPelvisX = 0;
  private prevPelvisY = 0.035;
  private prevTorsoPitch = 0.24;
  private prevHeadPitch = 0;
  private prevPivotLeanRad = 0;

  private engineVibPhase = 0;
  private prevEngineVibY = 0;
  private currEngineVibY = 0;
  private rhythmPhase = 0;
  private activeMotionStateId: RiderMotionStateId = 'idle_relaxed_breathe';
  private activeMotionLabelFa = 'استراحت روی زین';

  private anchors: BikeAnchorsLocal;

  constructor(anchors: BikeAnchorsLocal = CG125_ANCHORS) {
    this.anchors = anchors;
    this.reset();
  }

  public reset(): void {
    this.pelvisX = 0;
    this.pelvisY = 0.035;
    this.pelvisVx = 0;
    this.pelvisVy = 0;
    this.torsoPitch = 0.24;
    this.torsoPitchVel = 0;
    this.headPitch = 0;
    this.headPitchVel = 0;
    this.pivotLeanRad = 0;
    this.pivotLeanVel = 0;
    this.engineVibPhase = 0;
    this.prevEngineVibY = 0;
    this.currEngineVibY = 0;
    this.rhythmPhase = 0;
    this.activeMotionStateId = 'idle_relaxed_breathe';
    this.activeMotionLabelFa = 'استراحت روی زین';

    this.prevPelvisX = this.pelvisX;
    this.prevPelvisY = this.pelvisY;
    this.prevTorsoPitch = this.torsoPitch;
    this.prevHeadPitch = this.headPitch;
    this.prevPivotLeanRad = this.pivotLeanRad;
  }

  private buildLocalPose(
    pelvisX: number,
    pelvisY: number,
    torsoPitch: number,
    headPitch: number
  ): RiderPoseLocal {
    const pelvis: Vec2 = {
      x: this.anchors.seat.x + pelvisX,
      y: this.anchors.seat.y + pelvisY,
    };

    const sinT = Math.sin(torsoPitch);
    const cosT = Math.cos(torsoPitch);

    const torsoMid: Vec2 = {
      x: pelvis.x + sinT * (RIDER_BONES.torsoLength * 0.52),
      y: pelvis.y + cosT * (RIDER_BONES.torsoLength * 0.52),
    };

    const shoulder: Vec2 = {
      x: pelvis.x + sinT * RIDER_BONES.torsoLength,
      y: pelvis.y + cosT * RIDER_BONES.torsoLength,
    };

    const neck: Vec2 = {
      x: shoulder.x + sinT * RIDER_BONES.neckLength,
      y: shoulder.y + cosT * RIDER_BONES.neckLength,
    };

    const headDir = torsoPitch * 0.52 + headPitch * 0.48;
    const head: Vec2 = {
      x: neck.x + Math.sin(headDir) * RIDER_BONES.headOffset,
      y: neck.y + Math.cos(headDir) * RIDER_BONES.headOffset,
    };

    const armIK = solveTwoBoneIK(
      shoulder,
      this.anchors.grip,
      RIDER_BONES.upperArm,
      RIDER_BONES.forearm,
      -1
    );

    const legIK = solveTwoBoneIK(
      pelvis,
      this.anchors.footpeg,
      RIDER_BONES.thigh,
      RIDER_BONES.shin,
      1
    );

    const farElbow: Vec2 = {
      x: armIK.joint.x + 0.032,
      y: armIK.joint.y + 0.014,
    };
    const farKnee: Vec2 = {
      x: legIK.joint.x + 0.032,
      y: legIK.joint.y + 0.014,
    };

    return {
      pelvis,
      torsoMid,
      shoulder,
      neck,
      head,
      torsoPitch,
      headPitch,
      elbow: armIK.joint,
      hand: armIK.end,
      knee: legIK.joint,
      foot: legIK.end,
      farElbow,
      farKnee,
    };
  }

  private transformLocalToWorld(
    local: RiderPoseLocal,
    chassisPos: Vec2,
    chassisAngle: number,
    localSeatOffsetX: number,
    localSeatOffsetY: number,
    pivotLeanRad: number
  ): RiderPoseWorld {
    return {
      pelvis: localToWorld(chassisPos, chassisAngle, local.pelvis),
      torsoMid: localToWorld(chassisPos, chassisAngle, local.torsoMid),
      shoulder: localToWorld(chassisPos, chassisAngle, local.shoulder),
      neck: localToWorld(chassisPos, chassisAngle, local.neck),
      head: localToWorld(chassisPos, chassisAngle, local.head),
      headAngle: chassisAngle - local.headPitch * 0.32,
      torsoAngle: chassisAngle - local.torsoPitch,
      localSeatOffsetX,
      localSeatOffsetY,
      pivotLeanRad,
      elbow: localToWorld(chassisPos, chassisAngle, local.elbow),
      hand: localToWorld(chassisPos, chassisAngle, local.hand),
      knee: localToWorld(chassisPos, chassisAngle, local.knee),
      foot: localToWorld(chassisPos, chassisAngle, local.foot),
      farElbow: localToWorld(chassisPos, chassisAngle, local.farElbow),
      farKnee: localToWorld(chassisPos, chassisAngle, local.farKnee),
      farHand: localToWorld(chassisPos, chassisAngle, {
        x: local.hand.x + 0.018,
        y: local.hand.y + 0.008,
      }),
      farFoot: localToWorld(chassisPos, chassisAngle, {
        x: local.foot.x + 0.018,
        y: local.foot.y + 0.006,
      }),
      motionStateId: this.activeMotionStateId,
      motionLabelFa: this.activeMotionLabelFa,
    };
  }

  public update(input: RiderIKInput): RiderPoseWorld {
    const dt = Math.min(Math.max(input.dt, 0.001), 0.05);

    // Snapshot previous local pose for smooth fixed-timestep interpolation
    this.prevPelvisX = this.pelvisX;
    this.prevPelvisY = this.pelvisY;
    this.prevTorsoPitch = this.torsoPitch;
    this.prevHeadPitch = this.headPitch;
    this.prevPivotLeanRad = this.pivotLeanRad;
    this.prevEngineVibY = this.currEngineVibY;

    // Subtle single-cylinder Honda CG 125 engine idle/rev vibration micro-oscillation
    const rpmRatio = Math.max(0, Math.min(1, input.wheelSpeedRatio ?? 0));
    const vibFreqHz = 13.5 + rpmRatio * 14 + input.throttleInput * 5;
    this.engineVibPhase = (this.engineVibPhase + dt * vibFreqHz * Math.PI * 2) % (Math.PI * 2);
    const vibAmp = input.airborne ? 0.0008 : 0.0032 + input.throttleInput * 0.0018;
    this.currEngineVibY = Math.sin(this.engineVibPhase) * vibAmp;

    const mp = input.motionProfile;
    if (mp) {
      this.activeMotionStateId = mp.id;
      this.activeMotionLabelFa = mp.labelFa;
    }

    // Subtle breathing / whoops rhythm bob
    const rhythmHz = mp?.rhythmBobHz ?? 0.45;
    const rhythmAmp = mp?.rhythmBobAmp ?? 0.006;
    this.rhythmPhase = (this.rhythmPhase + dt * rhythmHz * Math.PI * 2) % (Math.PI * 2);
    const rhythmBobY = Math.sin(this.rhythmPhase) * rhythmAmp;

    // Multi-axis spring-damper targets
    const accelClamped = Math.max(-1, Math.min(1, input.longitudinalAccel / 15));
    const standLift =
      (input.airborne ? 0.068 : 0) +
      Math.abs(input.leanInput) * 0.022 +
      input.throttleInput * 0.012;

    const compressionDip = Math.max(
      -0.06,
      Math.min(0.135, input.compressionAmount * 0.115 + input.compressionVelocity * 0.036)
    );

    const mpPelvisX = (mp?.pelvisXOffset ?? 0) * 0.45;
    const mpPelvisY = (mp?.pelvisYOffset ?? 0) * 0.68 + rhythmBobY;
    const mpTorsoPitch = (mp?.torsoPitchOffset ?? 0) * 0.48;
    const mpPivotLean = (mp?.pivotLeanOffset ?? 0) * 0.68;
    const kScale = mp?.stiffnessScale ?? 1;
    const cScale = mp?.dampingScale ?? 1;

    // Backward shift under hard acceleration, forward weight shift under braking
    const targetPelvisX =
      input.leanInput * 0.125 -
      accelClamped * 0.042 -
      input.throttleInput * 0.016 +
      input.brakeInput * 0.056 +
      mpPelvisX;
    const targetPelvisY = 0.035 + standLift - compressionDip + mpPelvisY;

    const targetTorsoPitch =
      0.27 +
      input.leanInput * 0.36 -
      accelClamped * 0.09 +
      input.brakeInput * 0.15 +
      compressionDip * 0.68 +
      mpTorsoPitch;

    // Expressive seat-pivot lean angle (+ = lean back CCW, - = lean forward CW)
    const climbTuck =
      !input.airborne && input.leanInput >= 0 && input.chassisAngle > 0.12
        ? -Math.min(0.095, (input.chassisAngle - 0.12) * 0.3)
        : 0;
    const wheeliePull =
      input.chassisAngle > 0.18
        ? Math.min(0.105, (input.chassisAngle - 0.18) * 0.14) * (input.leanInput < 0 ? 1.15 : 0.45)
        : 0;
    const jumpBalance = input.airborne ? -input.chassisAngle * 0.18 : 0;
    const landingNod = -Math.max(0, compressionDip - 0.015) * 0.92;

    const targetPivotLean =
      -input.leanInput * 0.21 +
      accelClamped * 0.075 +
      input.throttleInput * 0.025 -
      input.brakeInput * 0.115 +
      climbTuck +
      wheeliePull +
      jumpBalance +
      landingNod +
      mpPivotLean;

    // Responsive multi-axis spring-dampers (snappy horizontally so zero lag, lively bounce vertically)
    const kPelvisX = 215 * kScale;
    const cPelvisX = 25 * cScale;
    const kPelvisY = 155 * kScale;
    const cPelvisY = 17.5 * cScale;

    const ax = (targetPelvisX - this.pelvisX) * kPelvisX - this.pelvisVx * cPelvisX;
    const ay = (targetPelvisY - this.pelvisY) * kPelvisY - this.pelvisVy * cPelvisY;
    this.pelvisVx += ax * dt;
    this.pelvisVy += ay * dt;
    this.pelvisX = Math.max(-0.165, Math.min(0.175, this.pelvisX + this.pelvisVx * dt));
    this.pelvisY = Math.max(-0.09, Math.min(0.21, this.pelvisY + this.pelvisVy * dt));

    const kTorso = 115 * kScale;
    const cTorso = 17.5 * cScale;
    const aTorso = (targetTorsoPitch - this.torsoPitch) * kTorso - this.torsoPitchVel * cTorso;
    this.torsoPitchVel += aTorso * dt;
    this.torsoPitch = Math.max(-0.28, Math.min(0.92, this.torsoPitch + this.torsoPitchVel * dt));

    const kPivot = 104 * kScale;
    const cPivot = 15.2 * cScale;
    const aPivot = (targetPivotLean - this.pivotLeanRad) * kPivot - this.pivotLeanVel * cPivot;
    this.pivotLeanVel += aPivot * dt;
    this.pivotLeanRad = Math.max(-0.38, Math.min(0.38, this.pivotLeanRad + this.pivotLeanVel * dt));

    const targetHeadPitch = -input.chassisAngle * 0.4 + this.torsoPitch * 0.24;
    const kHead = 85;
    const cHead = 16;
    const aHead = (targetHeadPitch - this.headPitch) * kHead - this.headPitchVel * cHead;
    this.headPitchVel += aHead * dt;
    this.headPitch = Math.max(-0.5, Math.min(0.5, this.headPitch + this.headPitchVel * dt));

    const currLocal = this.buildLocalPose(
      this.pelvisX,
      this.pelvisY,
      this.torsoPitch,
      this.headPitch
    );
    const localSeatOffsetX = Math.max(-0.055, Math.min(0.055, this.pelvisX * 0.42));
    const localSeatOffsetY =
      Math.max(-0.072, Math.min(0.075, (this.pelvisY - 0.035) * 0.78)) + this.currEngineVibY;

    return this.transformLocalToWorld(
      currLocal,
      input.chassisPos,
      input.chassisAngle,
      localSeatOffsetX,
      localSeatOffsetY,
      this.pivotLeanRad
    );
  }

  public getInterpolatedWorldPose(
    interpolatedChassisPos: Vec2,
    interpolatedChassisAngle: number,
    alpha: number
  ): RiderPoseWorld {
    const t = Math.max(0, Math.min(1, alpha));
    const px = lerp(this.prevPelvisX, this.pelvisX, t);
    const py = lerp(this.prevPelvisY, this.pelvisY, t);
    const tp = lerp(this.prevTorsoPitch, this.torsoPitch, t);
    const hp = lerp(this.prevHeadPitch, this.headPitch, t);
    const pl = lerp(this.prevPivotLeanRad, this.pivotLeanRad, t);
    const vibY = lerp(this.prevEngineVibY, this.currEngineVibY, t);

    const local = this.buildLocalPose(px, py, tp, hp);
    const localSeatOffsetX = Math.max(-0.055, Math.min(0.055, px * 0.42));
    const localSeatOffsetY = Math.max(-0.072, Math.min(0.075, (py - 0.035) * 0.78)) + vibY;

    return this.transformLocalToWorld(
      local,
      interpolatedChassisPos,
      interpolatedChassisAngle,
      localSeatOffsetX,
      localSeatOffsetY,
      pl
    );
  }
}
