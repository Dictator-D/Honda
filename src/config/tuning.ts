export interface PhysicsTuning {
  gravity: number;
  engineTorque: number;
  maxWheelSpeed: number;
  frontSpringHz: number;
  frontDamping: number;
  rearSpringHz: number;
  rearDamping: number;
  leanTorque: number;
  airControlTorque: number;
  tireFriction: number;
  cameraZoom: number;
  cameraZoomSpeed: number;
}

export interface BikeAlignment {
  chassisScale: number;
  chassisOffsetX: number;
  chassisOffsetY: number;
  chassisRotationDeg: number;
  wheelVisualScale: number;
}

export interface RiderAlignment {
  riderScale: number;
  riderOffsetX: number;
  riderOffsetY: number;
  riderAngleDeg: number;
}

/**
 * Locked production physics calibration for the classic Honda CG 125:
 * - Authentic punchy low-end torque paired with realistic CG 125 top speed (~56–62 km/h)
 *   so ramps, crests, wheelies, and stoppies stay readable and controllable
 * - Weighty hang-time gravity (-11.4) + high-damping suspension rebound for silky landings
 * - Slightly wider hero camera zoom (1.24) paired with aerial downward visibility
 */
export const DEFAULT_TUNING: PhysicsTuning = {
  gravity: -11.4,
  engineTorque: 286,
  maxWheelSpeed: 56,
  frontSpringHz: 4.9,
  frontDamping: 0.78,
  rearSpringHz: 4.5,
  rearDamping: 0.80,
  leanTorque: 486,
  airControlTorque: 245,
  tireFriction: 1.72,
  cameraZoom: 1.24,
  cameraZoomSpeed: 2.6,
};

/** Locked visual alignment for `/assets/bike-chassis.png` & `/assets/bike-wheel.png` */
export const DEFAULT_ALIGNMENT: BikeAlignment = {
  chassisScale: 1.0,
  chassisOffsetX: 0.0,
  chassisOffsetY: 0.0,
  chassisRotationDeg: 0.0,
  wheelVisualScale: 1.0,
};

/** Locked visual seat-pivot alignment for `/assets/rider.png` */
export const DEFAULT_RIDER_ALIGNMENT: RiderAlignment = {
  riderScale: 1.0,
  riderOffsetX: 0.01,
  riderOffsetY: -0.015,
  riderAngleDeg: -3.0,
};

export function cloneTuning(tuning: PhysicsTuning = DEFAULT_TUNING): PhysicsTuning {
  return { ...tuning };
}

export function cloneAlignment(alignment: BikeAlignment = DEFAULT_ALIGNMENT): BikeAlignment {
  return { ...alignment };
}

export function cloneRiderAlignment(
  riderAlignment: RiderAlignment = DEFAULT_RIDER_ALIGNMENT
): RiderAlignment {
  return { ...riderAlignment };
}

export function serializeTuning(
  tuning: PhysicsTuning,
  alignment?: BikeAlignment,
  riderAlignment?: RiderAlignment
): string {
  if (!alignment && !riderAlignment) {
    return JSON.stringify(tuning, null, 2);
  }
  const payload: Record<string, unknown> = { ...tuning };
  if (alignment) {
    payload.alignment = { ...alignment };
  }
  if (riderAlignment) {
    payload.riderAlignment = { ...riderAlignment };
  }
  return JSON.stringify(payload, null, 2);
}
