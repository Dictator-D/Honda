import { DEFAULT_TUNING, PhysicsTuning } from '../config/tuning';

export interface CameraState {
  /** World X center in meters (Box2D Y-up) */
  x: number;
  /** World Y center in meters (Box2D Y-up) */
  y: number;
  /** Scale in CSS pixels per world meter */
  pixelsPerMeter: number;
  /** Shake offset in CSS pixels */
  shakeX: number;
  /** Shake offset in CSS pixels */
  shakeY: number;
  /** True only when camera is actively framing a real post-impact crash */
  inCrashFraming: boolean;
  /** True when camera is locked stationary onto the Finish Gate while bike rolls through */
  inFinishLock: boolean;
}

export interface CameraTargetInput {
  bikeX: number;
  bikeY: number;
  vx: number;
  vy: number;
  altitudeAboveTerrain: number;
  /** Exact terrain Y directly beneath the bike (meters, Box2D Y-up) */
  groundYBelow?: number;
  /** Exact terrain Y at the upcoming landing zone ahead of the bike (meters, Box2D Y-up) */
  landingGroundY?: number;
  /** True when both wheels are off the terrain */
  airborne?: boolean;
  /** True ONLY after an actual crash impact has occurred (never while airborne or on normal landings) */
  crashMode?: boolean;
  /** Detached rider world coordinates (used strictly when crashMode is true) */
  detachedRiderX?: number;
  detachedRiderY?: number;
  /** When defined, smoothly glides and locks camera stationary on the Finish Gate */
  finishLockX?: number;
  finishLockY?: number;
  viewportWidth: number;
  viewportHeight: number;
  titleMode: boolean;
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Smooth critically-damped hero follow camera:
 * - Elevated non-obstructive vertical framing so the Honda & asphalt ride cleanly above the bottom HUD strip.
 * - Soft, spring-damped cinematic airborne tracking with wider zoom-out & landing slope look-ahead.
 * - Stationary Locked Victory Camera framing the 300m Finish Gate as ONLY the Honda rolls out through the tunnel.
 * - Strict crash camera sync: crash framing NEVER activates while airborne or on normal landings.
 */
export class FollowCamera {
  public x = 0;
  public y = 1.0;
  public pixelsPerMeter = 105;

  private vx = 0;
  private vy = 0;
  private smoothedTargetVy = 0;
  private smoothedAerialBlend = 0;
  private crashBlend = 0;
  private finishLockActive = false;
  private trauma = 0;
  private shakeTime = 0;
  private shakeX = 0;
  private shakeY = 0;

  constructor(initialX = 3.0, initialY = 1.0) {
    this.x = initialX;
    this.y = initialY;
  }

  public snapTo(
    bikeX: number,
    bikeY: number,
    viewportWidth: number,
    viewportHeight: number,
    titleMode = false,
    tuning: PhysicsTuning = DEFAULT_TUNING
  ): void {
    const baseScale = this.computeBaseScale(viewportWidth, viewportHeight, tuning.cameraZoom);
    if (titleMode) {
      const compactHeight = viewportHeight < 520;
      const zoomNorm = Math.max(0.7, tuning.cameraZoom);
      this.x = bikeX - (compactHeight ? 0.85 : 1.25) / Math.sqrt(zoomNorm);
      this.y = bikeY + (compactHeight ? 0.72 : 0.62) / Math.sqrt(zoomNorm);
      this.pixelsPerMeter = baseScale * (compactHeight ? 1.04 : 1.08);
    } else {
      const lookScale = Math.min(1.15, 1 / Math.sqrt(Math.max(0.7, tuning.cameraZoom)));
      this.x = bikeX + 2.4 * lookScale;
      this.y = bikeY + 0.44 * lookScale;
      this.pixelsPerMeter = baseScale;
    }
    this.vx = 0;
    this.vy = 0;
    this.smoothedTargetVy = 0;
    this.smoothedAerialBlend = 0;
    this.crashBlend = 0;
    this.finishLockActive = false;
    this.trauma = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  public addTrauma(amount: number): void {
    this.trauma = Math.min(1, this.trauma + Math.max(0, amount));
  }

  private computeBaseScale(
    viewportWidth: number,
    viewportHeight: number,
    cameraZoom = DEFAULT_TUNING.cameraZoom
  ): number {
    const widthScale = viewportWidth / 13.6;
    const heightScale = viewportHeight / 7.5;
    const base = Math.max(50, Math.min(112, Math.min(widthScale, heightScale)));
    const safeZoom = Math.max(0.65, Math.min(2.4, cameraZoom || DEFAULT_TUNING.cameraZoom));
    return Math.max(38, Math.min(235, base * safeZoom));
  }

  public update(target: CameraTargetInput, tuning: PhysicsTuning, dt: number): CameraState {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const zoomMultiplier = Math.max(
      0.65,
      Math.min(2.4, tuning.cameraZoom || DEFAULT_TUNING.cameraZoom)
    );
    const baseScale = this.computeBaseScale(
      target.viewportWidth,
      target.viewportHeight,
      zoomMultiplier
    );

    // Smoothly filter vertical velocity so cresting into descents produces zero camera kicks
    const vyAlpha = 1 - Math.exp(-5.0 * safeDt);
    this.smoothedTargetVy += (target.vy - this.smoothedTargetVy) * vyAlpha;

    // Stationary Victory Camera Lock on the 300m Finish Gate
    const isFinishLock =
      !target.titleMode &&
      target.finishLockX !== undefined &&
      target.finishLockY !== undefined;
    this.finishLockActive = isFinishLock;

    // Crash camera framing engages ONLY when crashMode is strictly true (never while airborne/landing)
    const isCrashActive = Boolean(target.crashMode) && !target.titleMode && !isFinishLock;
    const crashAlpha = 1 - Math.exp(-(isCrashActive ? 5.2 : 12.0) * safeDt);
    this.crashBlend += ((isCrashActive ? 1 : 0) - this.crashBlend) * crashAlpha;

    let desiredX: number;
    let desiredY: number;
    let desiredScale: number;

    if (target.titleMode) {
      const compactHeight = target.viewportHeight < 520;
      const invSqrt = 1 / Math.sqrt(zoomMultiplier);
      desiredX = target.bikeX - (compactHeight ? 0.85 : 1.25) * invSqrt;
      desiredY = target.bikeY + (compactHeight ? 0.72 : 0.62) * invSqrt;
      desiredScale = baseScale * (compactHeight ? 1.04 : 1.08);
      this.smoothedAerialBlend = 0;
    } else if (isFinishLock) {
      // Lock camera cleanly framed on the wide 300m Finish Gate complex edge-to-edge as ONLY the Honda rolls into the bay!
      desiredX = target.finishLockX!;
      desiredY = target.finishLockY!;
      desiredScale = baseScale * 0.73;
      this.smoothedAerialBlend *= Math.exp(-5.5 * safeDt);
    } else if (isCrashActive) {
      // Dedicated post-impact crash framing: smoothly keeps both crumpled Honda & tumbling rider in frame
      const riderX = target.detachedRiderX ?? target.bikeX;
      const riderY = target.detachedRiderY ?? target.bikeY;
      const midX = target.bikeX * 0.44 + riderX * 0.56;
      const midY = target.bikeY * 0.44 + riderY * 0.56;
      const separation = Math.hypot(riderX - target.bikeX, riderY - target.bikeY);
      const invSqrt = Math.min(1.15, 1 / Math.sqrt(zoomMultiplier));

      desiredX = midX + Math.max(-1.0, Math.min(2.2, target.vx * 0.14)) * invSqrt;
      desiredY = midY + 0.42 * invSqrt;

      const crashSpanZoom = Math.min(0.32, Math.max(0.06, separation / 18));
      desiredScale = baseScale * (1 - crashSpanZoom);
      this.smoothedAerialBlend *= Math.exp(-6 * safeDt);
    } else {
      const speed = Math.hypot(target.vx, target.vy);
      const forwardSpeed = Math.max(-4, target.vx);
      const invSqrt = Math.min(1.15, 1 / Math.sqrt(zoomMultiplier));

      const groundBelow = target.groundYBelow ?? target.bikeY - 0.6 - target.altitudeAboveTerrain;
      const landingGround = target.landingGroundY ?? groundBelow;
      const minVisibleGround = Math.min(groundBelow, landingGround);
      const effectiveAirHeight = Math.max(
        target.altitudeAboveTerrain,
        target.bikeY - 0.68 - minVisibleGround
      );

      // Smooth cinematic C1 aerial blend — softer entry & exit so jumping never snaps or whips the view
      const rawAerial =
        target.airborne || effectiveAirHeight > 0.95
          ? smoothstep01((effectiveAirHeight - 0.62) / 2.4)
          : 0;
      const aerialFilterRate = rawAerial > this.smoothedAerialBlend ? 2.8 : 2.3;
      this.smoothedAerialBlend +=
        (rawAerial - this.smoothedAerialBlend) * (1 - Math.exp(-aerialFilterRate * safeDt));
      const aerialBlend = this.smoothedAerialBlend;

      // Generous forward look-ahead during jumps so landing slope is always clearly readable
      const airLookAheadBonus = aerialBlend * Math.min(3.8, Math.max(1.1, forwardSpeed * 0.21));
      const lookAheadX =
        (2.35 + Math.max(-1.5, Math.min(6.2, forwardSpeed * 0.24)) + airLookAheadBonus) * invSqrt;

      // Grounded vertical framing keeps road & Honda comfortably ABOVE the bottom speedometer/controls strip
      const groundedY =
        target.bikeY +
        (0.44 + Math.max(-0.35, Math.min(0.68, this.smoothedTargetVy * 0.055))) * invSqrt;

      // Smooth aerial downward visibility framing both soaring Honda and upcoming landing slope
      const referenceGroundY = groundBelow * 0.38 + landingGround * 0.62;
      const aerialTargetY = target.bikeY * 0.50 + (referenceGroundY + 0.72) * 0.50;
      desiredY = groundedY * (1 - aerialBlend) + aerialTargetY * aerialBlend;

      const speedZoomFactor = Math.min(0.20, Math.max(0, (speed - 8) / 42) * 0.20);
      const altZoomFactor =
        aerialBlend * Math.min(0.42, Math.max(0, (effectiveAirHeight - 0.55) / 4.8) * 0.42);
      const totalZoomOut = Math.min(0.50, speedZoomFactor + altZoomFactor);

      const requiredVerticalSpan = Math.max(4.8, target.bikeY + 1.55 - (minVisibleGround - 0.9));
      const maxScaleForVerticalSpan = (target.viewportHeight * 0.80) / requiredVerticalSpan;
      const spanClampedScale = Math.max(baseScale * 0.46, maxScaleForVerticalSpan);

      const baseTargetScale = baseScale * (1 - totalZoomOut);
      desiredScale =
        baseTargetScale * (1 - aerialBlend) +
        Math.min(baseTargetScale, spanClampedScale) * aerialBlend;

      // Keep bike & rider comfortably below top HUD bar
      const minCamYForTopMargin =
        target.bikeY + 1.5 - (target.viewportHeight * 0.36) / Math.max(36, desiredScale);
      if (desiredY < minCamYForTopMargin) {
        desiredY = minCamYForTopMargin;
      }

      desiredX = target.bikeX + lookAheadX;
    }

    // Critically damped spring tracking:
    // Smoothly softens during airborne flight so aerial camera motion feels lush & cinematic, never snappy!
    const airEase = this.smoothedAerialBlend;
    const stiffnessX = target.titleMode
      ? 24
      : isFinishLock
        ? 18
        : isCrashActive
          ? 26
          : 40 - airEase * 20; // 40 grounded -> 20 silky airborne
    const dampingX = 2 * Math.sqrt(stiffnessX) * 1.02;

    const stiffnessY = target.titleMode
      ? 24
      : isFinishLock
        ? 18
        : isCrashActive
          ? 24
          : 32 - airEase * 17; // 32 grounded -> 15 silky airborne
    const dampingY = 2 * Math.sqrt(stiffnessY) * 1.04;

    const ax = (desiredX - this.x) * stiffnessX - this.vx * dampingX;
    const ay = (desiredY - this.y) * stiffnessY - this.vy * dampingY;

    this.vx += ax * safeDt;
    this.vy += ay * safeDt;
    this.x += this.vx * safeDt;
    this.y += this.vy * safeDt;

    // Silky zoom interpolation (smooth gradual airborne zoom-out and landing return)
    const baseZoomRate = Math.max(0.6, tuning.cameraZoomSpeed);
    const zoomRate = isFinishLock
      ? 2.8
      : baseZoomRate * (1 - airEase * 0.25);
    const zoomAlpha = 1 - Math.exp(-zoomRate * safeDt);
    this.pixelsPerMeter += (desiredScale - this.pixelsPerMeter) * zoomAlpha;

    // Decaying trauma^2 camera shake
    this.shakeTime += safeDt;
    if (this.trauma > 0.001) {
      this.trauma = Math.max(0, this.trauma - safeDt * 2.3);
      const mag = this.trauma * this.trauma * 13;
      this.shakeX = Math.sin(this.shakeTime * 57.3) * mag;
      this.shakeY = Math.cos(this.shakeTime * 71.1) * mag;
    } else {
      this.trauma = 0;
      this.shakeX = 0;
      this.shakeY = 0;
    }

    return {
      x: this.x,
      y: this.y,
      pixelsPerMeter: this.pixelsPerMeter,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      inCrashFraming: this.crashBlend > 0.05,
      inFinishLock: this.finishLockActive,
    };
  }
}
