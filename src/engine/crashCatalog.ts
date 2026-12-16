export type CrashSeverity = 'mild' | 'moderate' | 'severe' | 'catastrophic';

export type CrashImpactMode =
  | 'wheelie_loopout'
  | 'nose_dive'
  | 'flat_slam'
  | 'rear_impact'
  | 'inverted_head'
  | 'uphill_wall'
  | 'downhill_endo'
  | 'canyon_drop';

export type CrashContactPart =
  | 'head'
  | 'chassis'
  | 'front_wheel'
  | 'rear_wheel'
  | 'tail';

export type DetachableBikePart =
  | 'exhaust'
  | 'front_fender'
  | 'rear_fender'
  | 'handlebar'
  | 'headlight'
  | 'side_panel'
  | 'mirror';

export interface CrashImpactContext {
  /** Normalized impact impulse / severity energy (0..1+) */
  impactImpulse: number;
  /** Bike world pitch angle relative to local terrain slope (radians) */
  relativePitchRad: number;
  /** Local terrain slope angle (radians, positive = uphill) */
  surfaceSlopeRad: number;
  /** Impact speed magnitude (m/s) */
  speedMs: number;
  /** Downward vertical velocity magnitude at impact (m/s) */
  downwardSpeedMs: number;
  /** Primary physical impact mode */
  impactMode: CrashImpactMode;
  /** Primary colliding body/part */
  contactPart: CrashContactPart;
  /** Time spent airborne immediately prior to impact (seconds) */
  airborneTime: number;
  /** Whether bike was in an active wheelie right before impact */
  wasWheelie: boolean;
}

export interface ChassisCrumpleProfile {
  /** Horizontal scale squash (<1 compresses front/rear like a crumpled frame) */
  scaleX: number;
  /** Vertical scale squash (<1 flattens tank/frame) */
  scaleY: number;
  /** Diagonal shear X (radians) for visual frame twist ("مچاله شدن") */
  skewX: number;
  /** Diagonal shear Y (radians) */
  skewY: number;
  /** Additional permanent bent chassis angle offset (radians) */
  angleOffsetRad: number;
  /** 0..1 intensity of painted dent creases & metallic scuff marks */
  dentIntensity: number;
  /** Subtle scorched/scratched damage tint */
  tint: number;
}

export interface RiderEjectionVector {
  /** Multiplier on inherited bike horizontal velocity */
  vxScale: number;
  /** Additive forward/backward launch velocity (m/s) */
  vxAdd: number;
  /** Additive upward separation launch velocity (m/s) */
  vyAdd: number;
  /** Angular tumble speed (rad/s) */
  spinRadPerSec: number;
  /** Ground bounce restitution */
  restitution: number;
  /** Linked rider motion trajectory ID */
  trajectoryStateId:
    | 'eject_highside_catapult'
    | 'eject_wheelie_loopout_back'
    | 'eject_lowside_asphalt_slide'
    | 'eject_head_impact_crumple'
    | 'eject_canyon_mega_arc';
}

export interface CrashOutcome {
  id: string;
  index: number;
  labelFa: string;
  labelEn: string;
  severity: CrashSeverity;
  mode: CrashImpactMode;
  chassisCrumple: ChassisCrumpleProfile;
  /** Front fork bend/buckle inward shift in chassis-local meters */
  frontWheelBuckleX: number;
  frontWheelBuckleY: number;
  /** Rear swingarm twist/buckle shift in chassis-local meters */
  rearWheelBuckleX: number;
  rearWheelBuckleY: number;
  /** Breaks Planck front WheelJoint so front spoked wheel detaches and rolls away! */
  detachFrontWheel: boolean;
  /** Breaks Planck rear WheelJoint so rear spoked wheel detaches and rolls away! */
  detachRearWheel: boolean;
  /** Loose visual bike parts ejected with physics bounce & spin */
  detachedParts: DetachableBikePart[];
  /** Deterministic rider ejection trajectory driven by impact mechanics */
  riderEjection: RiderEjectionVector;
  sparkCount: number;
  dustCount: number;
}

interface OutcomeSeed {
  id: string;
  labelFa: string;
  labelEn: string;
  severity: CrashSeverity;
  mode: CrashImpactMode;
  scaleX: number;
  scaleY: number;
  skewX: number;
  skewY: number;
  angleOff: number;
  dent: number;
  tint: number;
  fBx: number;
  fBy: number;
  rBx: number;
  rBy: number;
  detFront: boolean;
  detRear: boolean;
  parts: DetachableBikePart[];
  ej: RiderEjectionVector;
  sparks: number;
  dust: number;
}

function makeOutcome(seed: OutcomeSeed, index: number): CrashOutcome {
  return {
    id: seed.id,
    index,
    labelFa: seed.labelFa,
    labelEn: seed.labelEn,
    severity: seed.severity,
    mode: seed.mode,
    chassisCrumple: {
      scaleX: seed.scaleX,
      scaleY: seed.scaleY,
      skewX: seed.skewX,
      skewY: seed.skewY,
      angleOffsetRad: seed.angleOff,
      dentIntensity: seed.dent,
      tint: seed.tint,
    },
    frontWheelBuckleX: seed.fBx,
    frontWheelBuckleY: seed.fBy,
    rearWheelBuckleX: seed.rBx,
    rearWheelBuckleY: seed.rBy,
    detachFrontWheel: seed.detFront,
    detachRearWheel: seed.detRear,
    detachedParts: seed.parts,
    riderEjection: seed.ej,
    sparkCount: seed.sparks,
    dustCount: seed.dust,
  };
}

/**
 * 32 deterministic, context-driven crash/damage outcomes covering 8 physical impact modes
 * × 4 severity tiers (mild -> moderate -> severe -> catastrophic).
 * Zero randomness: identical physical impact conditions always resolve to the exact same outcome.
 */
const RAW_OUTCOMES: OutcomeSeed[] = [
  // --- 1. WHEELIE LOOP-OUT (4 tiers) ---
  {
    id: 'wheelie_tail_scrape',
    labelFa: 'خراش گلگیر عقب و سقوط تک‌چرخ',
    labelEn: 'Wheelie Tail Scrape',
    severity: 'mild',
    mode: 'wheelie_loopout',
    scaleX: 0.98, scaleY: 0.96, skewX: -0.05, skewY: 0.02, angleOff: -0.04, dent: 0.25, tint: 0xf7e3cf,
    fBx: 0, fBy: 0, rBx: 0.02, rBy: 0.02, detFront: false, detRear: false,
    parts: ['rear_fender'],
    ej: { vxScale: 0.65, vxAdd: -2.2, vyAdd: 2.5, spinRadPerSec: 4.8, restitution: 0.28, trajectoryStateId: 'eject_wheelie_loopout_back' },
    sparks: 8, dust: 14,
  },
  {
    id: 'wheelie_exhaust_snap',
    labelFa: 'کنده شدن اگزوز در واژگونی تک‌چرخ',
    labelEn: 'Wheelie Exhaust Snap',
    severity: 'moderate',
    mode: 'wheelie_loopout',
    scaleX: 0.95, scaleY: 0.91, skewX: -0.10, skewY: 0.04, angleOff: -0.08, dent: 0.48, tint: 0xf0d6be,
    fBx: -0.02, fBy: 0.02, rBx: 0.05, rBy: 0.05, detFront: false, detRear: false,
    parts: ['exhaust', 'rear_fender'],
    ej: { vxScale: 0.58, vxAdd: -2.9, vyAdd: 3.1, spinRadPerSec: 5.9, restitution: 0.30, trajectoryStateId: 'eject_wheelie_loopout_back' },
    sparks: 14, dust: 18,
  },
  {
    id: 'wheelie_subframe_crush',
    labelFa: 'مچاله شدن شاسی عقب و شکستگی زین',
    labelEn: 'Wheelie Subframe Crush',
    severity: 'severe',
    mode: 'wheelie_loopout',
    scaleX: 0.90, scaleY: 0.85, skewX: -0.16, skewY: 0.07, angleOff: -0.13, dent: 0.74, tint: 0xe6c4a8,
    fBx: -0.03, fBy: 0.04, rBx: 0.09, rBy: 0.09, detFront: false, detRear: false,
    parts: ['exhaust', 'rear_fender', 'side_panel', 'mirror'],
    ej: { vxScale: 0.48, vxAdd: -3.6, vyAdd: 3.8, spinRadPerSec: 7.2, restitution: 0.34, trajectoryStateId: 'eject_wheelie_loopout_back' },
    sparks: 20, dust: 22,
  },
  {
    id: 'wheelie_rear_axle_shear',
    labelFa: 'بریدن اکسل عقب و متلاشی شدن دم موتور',
    labelEn: 'Wheelie Rear Axle Shear',
    severity: 'catastrophic',
    mode: 'wheelie_loopout',
    scaleX: 0.85, scaleY: 0.79, skewX: -0.22, skewY: 0.09, angleOff: -0.18, dent: 0.95, tint: 0xd9b092,
    fBx: -0.05, fBy: 0.06, rBx: 0.12, rBy: 0.12, detFront: false, detRear: true,
    parts: ['exhaust', 'rear_fender', 'side_panel', 'handlebar', 'mirror'],
    ej: { vxScale: 0.42, vxAdd: -4.2, vyAdd: 4.4, spinRadPerSec: 8.6, restitution: 0.36, trajectoryStateId: 'eject_wheelie_loopout_back' },
    sparks: 28, dust: 26,
  },

  // --- 2. NOSE-DIVE IMPACT (4 tiers) ---
  {
    id: 'nosedive_fender_bend',
    labelFa: 'خم شدن گلگیر جلو و پرتاب به جلو',
    labelEn: 'Nose-Dive Fender Bend',
    severity: 'mild',
    mode: 'nose_dive',
    scaleX: 0.96, scaleY: 0.96, skewX: 0.06, skewY: -0.02, angleOff: 0.04, dent: 0.28, tint: 0xf7e3cf,
    fBx: -0.04, fBy: 0.03, rBx: 0, rBy: 0, detFront: false, detRear: false,
    parts: ['front_fender', 'mirror'],
    ej: { vxScale: 1.15, vxAdd: 2.8, vyAdd: 3.1, spinRadPerSec: -5.4, restitution: 0.30, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 10, dust: 16,
  },
  {
    id: 'nosedive_fork_buckle',
    labelFa: 'کج شدن کمک‌فنر جلو و شکستن چراغ',
    labelEn: 'Nose-Dive Fork Buckle',
    severity: 'moderate',
    mode: 'nose_dive',
    scaleX: 0.91, scaleY: 0.92, skewX: 0.13, skewY: -0.05, angleOff: 0.09, dent: 0.56, tint: 0xeed1b8,
    fBx: -0.09, fBy: 0.07, rBx: 0.01, rBy: 0.02, detFront: false, detRear: false,
    parts: ['front_fender', 'headlight', 'mirror'],
    ej: { vxScale: 1.22, vxAdd: 3.6, vyAdd: 3.9, spinRadPerSec: -6.8, restitution: 0.32, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 16, dust: 20,
  },
  {
    id: 'nosedive_bar_snap_crumple',
    labelFa: 'شکستن فرمان و مچاله شدن باک جلو',
    labelEn: 'Nose-Dive Handlebar Snap',
    severity: 'severe',
    mode: 'nose_dive',
    scaleX: 0.85, scaleY: 0.87, skewX: 0.20, skewY: -0.08, angleOff: 0.14, dent: 0.82, tint: 0xe3bca0,
    fBx: -0.14, fBy: 0.11, rBx: 0.03, rBy: 0.04, detFront: false, detRear: false,
    parts: ['front_fender', 'headlight', 'handlebar', 'mirror'],
    ej: { vxScale: 1.28, vxAdd: 4.5, vyAdd: 4.7, spinRadPerSec: -8.2, restitution: 0.35, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 24, dust: 24,
  },
  {
    id: 'nosedive_front_wheel_rip',
    labelFa: 'کنده شدن چرخ جلو و له شدن شاسی',
    labelEn: 'Nose-Dive Front Wheel Rip',
    severity: 'catastrophic',
    mode: 'nose_dive',
    scaleX: 0.79, scaleY: 0.83, skewX: 0.26, skewY: -0.10, angleOff: 0.19, dent: 1.0, tint: 0xd6a88a,
    fBx: -0.18, fBy: 0.13, rBx: 0.05, rBy: 0.06, detFront: true, detRear: false,
    parts: ['front_fender', 'headlight', 'handlebar', 'exhaust', 'mirror'],
    ej: { vxScale: 1.35, vxAdd: 5.4, vyAdd: 5.4, spinRadPerSec: -9.8, restitution: 0.38, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 32, dust: 28,
  },

  // --- 3. FLAT / BELLY SLAM (4 tiers) ---
  {
    id: 'flat_belly_dent',
    labelFa: 'فرورفتگی بدنه و سر خوردن روی آسفالت',
    labelEn: 'Flat Belly Dent',
    severity: 'mild',
    mode: 'flat_slam',
    scaleX: 1.02, scaleY: 0.92, skewX: 0.04, skewY: 0.03, angleOff: 0.02, dent: 0.28, tint: 0xf7e3cf,
    fBx: -0.02, fBy: 0.04, rBx: 0.02, rBy: 0.04, detFront: false, detRear: false,
    parts: ['side_panel'],
    ej: { vxScale: 1.08, vxAdd: 2.2, vyAdd: 2.4, spinRadPerSec: -4.2, restitution: 0.26, trajectoryStateId: 'eject_lowside_asphalt_slide' },
    sparks: 10, dust: 16,
  },
  {
    id: 'flat_exhaust_flatten',
    labelFa: 'له شدن اگزوز و شکستگی قاب بغل',
    labelEn: 'Flat Exhaust Flatten',
    severity: 'moderate',
    mode: 'flat_slam',
    scaleX: 1.04, scaleY: 0.86, skewX: 0.08, skewY: 0.05, angleOff: 0.05, dent: 0.54, tint: 0xedd0b6,
    fBx: -0.04, fBy: 0.08, rBx: 0.04, rBy: 0.08, detFront: false, detRear: false,
    parts: ['exhaust', 'side_panel', 'mirror'],
    ej: { vxScale: 1.12, vxAdd: 3.0, vyAdd: 3.0, spinRadPerSec: -5.4, restitution: 0.29, trajectoryStateId: 'eject_lowside_asphalt_slide' },
    sparks: 16, dust: 20,
  },
  {
    id: 'flat_suspension_collapse',
    labelFa: 'خوابیدن کامل کمک‌ها و مچاله شدن شاسی',
    labelEn: 'Flat Suspension Collapse',
    severity: 'severe',
    mode: 'flat_slam',
    scaleX: 1.07, scaleY: 0.78, skewX: 0.12, skewY: 0.07, angleOff: 0.08, dent: 0.78, tint: 0xe3baa0,
    fBx: -0.07, fBy: 0.12, rBx: 0.07, rBy: 0.12, detFront: false, detRear: false,
    parts: ['exhaust', 'side_panel', 'front_fender', 'headlight'],
    ej: { vxScale: 1.16, vxAdd: 3.8, vyAdd: 3.8, spinRadPerSec: -6.8, restitution: 0.33, trajectoryStateId: 'eject_lowside_asphalt_slide' },
    sparks: 22, dust: 24,
  },
  {
    id: 'flat_chassis_pancake',
    labelFa: 'پهن شدن کامل شاسی و کنده شدن چرخ‌ها',
    labelEn: 'Flat Chassis Pancake',
    severity: 'catastrophic',
    mode: 'flat_slam',
    scaleX: 1.10, scaleY: 0.72, skewX: 0.16, skewY: 0.09, angleOff: 0.11, dent: 1.0, tint: 0xd4a488,
    fBx: -0.10, fBy: 0.15, rBx: 0.10, rBy: 0.15, detFront: true, detRear: true,
    parts: ['exhaust', 'side_panel', 'front_fender', 'rear_fender', 'headlight', 'handlebar'],
    ej: { vxScale: 1.22, vxAdd: 4.5, vyAdd: 4.6, spinRadPerSec: -8.0, restitution: 0.36, trajectoryStateId: 'eject_lowside_asphalt_slide' },
    sparks: 30, dust: 28,
  },

  // --- 4. INVERTED HEAD / ROOF SLAM (4 tiers) ---
  {
    id: 'inverted_bar_scrape',
    labelFa: 'واژگونی و خم شدن فرمان و آینه',
    labelEn: 'Inverted Bar Scrape',
    severity: 'mild',
    mode: 'inverted_head',
    scaleX: 0.97, scaleY: 0.91, skewX: -0.06, skewY: -0.04, angleOff: -0.05, dent: 0.34, tint: 0xf4dec8,
    fBx: -0.02, fBy: 0.03, rBx: 0.02, rBy: 0.02, detFront: false, detRear: false,
    parts: ['mirror', 'handlebar'],
    ej: { vxScale: 0.92, vxAdd: 1.8, vyAdd: 2.9, spinRadPerSec: -5.8, restitution: 0.30, trajectoryStateId: 'eject_head_impact_crumple' },
    sparks: 12, dust: 16,
  },
  {
    id: 'inverted_tank_crush',
    labelFa: 'مچاله شدن باک و شکستن چراغ جلو',
    labelEn: 'Inverted Tank Crush',
    severity: 'moderate',
    mode: 'inverted_head',
    scaleX: 0.94, scaleY: 0.84, skewX: -0.11, skewY: -0.07, angleOff: -0.09, dent: 0.60, tint: 0xe9cab0,
    fBx: -0.05, fBy: 0.06, rBx: 0.04, rBy: 0.05, detFront: false, detRear: false,
    parts: ['handlebar', 'headlight', 'mirror'],
    ej: { vxScale: 0.96, vxAdd: 2.5, vyAdd: 3.6, spinRadPerSec: -7.1, restitution: 0.33, trajectoryStateId: 'eject_head_impact_crumple' },
    sparks: 18, dust: 20,
  },
  {
    id: 'inverted_frame_twist',
    labelFa: 'پیچ خوردن تنه و کنده شدن گلگیرها',
    labelEn: 'Inverted Frame Twist',
    severity: 'severe',
    mode: 'inverted_head',
    scaleX: 0.89, scaleY: 0.78, skewX: -0.18, skewY: -0.10, angleOff: -0.14, dent: 0.84, tint: 0xdfb699,
    fBx: -0.09, fBy: 0.09, rBx: 0.07, rBy: 0.08, detFront: false, detRear: false,
    parts: ['handlebar', 'headlight', 'front_fender', 'rear_fender', 'exhaust'],
    ej: { vxScale: 1.02, vxAdd: 3.2, vyAdd: 4.3, spinRadPerSec: -8.4, restitution: 0.35, trajectoryStateId: 'eject_head_impact_crumple' },
    sparks: 25, dust: 24,
  },
  {
    id: 'inverted_total_wreck',
    labelFa: 'واژگونی سنگین و متلاشی شدن کامل موتور',
    labelEn: 'Inverted Total Wreck',
    severity: 'catastrophic',
    mode: 'inverted_head',
    scaleX: 0.83, scaleY: 0.72, skewX: -0.24, skewY: -0.13, angleOff: -0.20, dent: 1.0, tint: 0xd19f82,
    fBx: -0.13, fBy: 0.12, rBx: 0.11, rBy: 0.10, detFront: true, detRear: false,
    parts: ['handlebar', 'headlight', 'front_fender', 'rear_fender', 'exhaust', 'side_panel', 'mirror'],
    ej: { vxScale: 1.08, vxAdd: 4.0, vyAdd: 5.0, spinRadPerSec: -9.6, restitution: 0.38, trajectoryStateId: 'eject_head_impact_crumple' },
    sparks: 34, dust: 28,
  },

  // --- 5. REAR-END IMPACT (4 tiers) ---
  {
    id: 'rear_shock_jolt',
    labelFa: 'ضربه شدید کمک عقب و افتادن راننده',
    labelEn: 'Rear Shock Jolt',
    severity: 'mild',
    mode: 'rear_impact',
    scaleX: 0.97, scaleY: 0.95, skewX: -0.04, skewY: 0.03, angleOff: -0.03, dent: 0.24, tint: 0xf6e2ce,
    fBx: 0, fBy: 0, rBx: 0.04, rBy: 0.04, detFront: false, detRear: false,
    parts: ['rear_fender'],
    ej: { vxScale: 0.85, vxAdd: -1.4, vyAdd: 2.8, spinRadPerSec: 4.2, restitution: 0.28, trajectoryStateId: 'eject_wheelie_loopout_back' },
    sparks: 8, dust: 14,
  },
  {
    id: 'rear_swingarm_warp',
    labelFa: 'کج شدن دوشاخ عقب و جدا شدن اگزوز',
    labelEn: 'Rear Swingarm Warp',
    severity: 'moderate',
    mode: 'rear_impact',
    scaleX: 0.94, scaleY: 0.90, skewX: -0.09, skewY: 0.06, angleOff: -0.07, dent: 0.50, tint: 0xeecfb7,
    fBx: -0.01, fBy: 0.02, rBx: 0.08, rBy: 0.07, detFront: false, detRear: false,
    parts: ['exhaust', 'rear_fender', 'side_panel'],
    ej: { vxScale: 0.78, vxAdd: -2.0, vyAdd: 3.4, spinRadPerSec: 5.6, restitution: 0.31, trajectoryStateId: 'eject_wheelie_loopout_back' },
    sparks: 15, dust: 18,
  },
  {
    id: 'rear_tail_fold',
    labelFa: 'تا شدن دم موتور و شکستن زین عقب',
    labelEn: 'Rear Tail Fold',
    severity: 'severe',
    mode: 'rear_impact',
    scaleX: 0.88, scaleY: 0.84, skewX: -0.15, skewY: 0.09, angleOff: -0.12, dent: 0.76, tint: 0xe2b99e,
    fBx: -0.03, fBy: 0.04, rBx: 0.12, rBy: 0.11, detFront: false, detRear: false,
    parts: ['exhaust', 'rear_fender', 'side_panel', 'mirror'],
    ej: { vxScale: 0.72, vxAdd: -2.8, vyAdd: 4.1, spinRadPerSec: 6.9, restitution: 0.34, trajectoryStateId: 'eject_wheelie_loopout_back' },
    sparks: 22, dust: 22,
  },
  {
    id: 'rear_wheel_blowout',
    labelFa: 'کنده شدن چرخ عقب و مچاله شدن کامل عقب',
    labelEn: 'Rear Wheel Blowout',
    severity: 'catastrophic',
    mode: 'rear_impact',
    scaleX: 0.82, scaleY: 0.79, skewX: -0.21, skewY: 0.12, angleOff: -0.17, dent: 0.96, tint: 0xd5a689,
    fBx: -0.05, fBy: 0.05, rBx: 0.16, rBy: 0.13, detFront: false, detRear: true,
    parts: ['exhaust', 'rear_fender', 'side_panel', 'handlebar'],
    ej: { vxScale: 0.65, vxAdd: -3.5, vyAdd: 4.8, spinRadPerSec: 8.2, restitution: 0.36, trajectoryStateId: 'eject_wheelie_loopout_back' },
    sparks: 29, dust: 26,
  },

  // --- 6. UPHILL WALL / FACE SLAM (4 tiers) ---
  {
    id: 'uphill_nose_stub',
    labelFa: 'برخورد جلو با دیواره سربالایی',
    labelEn: 'Uphill Face Stub',
    severity: 'mild',
    mode: 'uphill_wall',
    scaleX: 0.94, scaleY: 0.98, skewX: 0.07, skewY: -0.03, angleOff: 0.05, dent: 0.30, tint: 0xf5e0cb,
    fBx: -0.05, fBy: 0.02, rBx: 0, rBy: 0, detFront: false, detRear: false,
    parts: ['front_fender'],
    ej: { vxScale: 0.75, vxAdd: 2.6, vyAdd: 3.4, spinRadPerSec: -5.2, restitution: 0.29, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 10, dust: 15,
  },
  {
    id: 'uphill_fork_fold',
    labelFa: 'تا شدن دوشاخ جلو روی شیب تند',
    labelEn: 'Uphill Fork Fold',
    severity: 'moderate',
    mode: 'uphill_wall',
    scaleX: 0.88, scaleY: 0.95, skewX: 0.14, skewY: -0.06, angleOff: 0.10, dent: 0.58, tint: 0xebccb2,
    fBx: -0.11, fBy: 0.06, rBx: 0.02, rBy: 0.02, detFront: false, detRear: false,
    parts: ['front_fender', 'headlight', 'mirror'],
    ej: { vxScale: 0.68, vxAdd: 3.4, vyAdd: 4.2, spinRadPerSec: -6.7, restitution: 0.32, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 17, dust: 19,
  },
  {
    id: 'uphill_accordion_front',
    labelFa: 'مچاله شدن آکاردئونی جلوی موتور',
    labelEn: 'Uphill Accordion Front',
    severity: 'severe',
    mode: 'uphill_wall',
    scaleX: 0.81, scaleY: 0.92, skewX: 0.21, skewY: -0.09, angleOff: 0.15, dent: 0.84, tint: 0xe0b79b,
    fBx: -0.16, fBy: 0.10, rBx: 0.04, rBy: 0.04, detFront: false, detRear: false,
    parts: ['front_fender', 'headlight', 'handlebar', 'side_panel'],
    ej: { vxScale: 0.62, vxAdd: 4.1, vyAdd: 5.0, spinRadPerSec: -8.1, restitution: 0.35, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 25, dust: 24,
  },
  {
    id: 'uphill_headtube_snap',
    labelFa: 'شکستن گردن شاسی و جدا شدن چرخ جلو',
    labelEn: 'Uphill Headtube Snap',
    severity: 'catastrophic',
    mode: 'uphill_wall',
    scaleX: 0.75, scaleY: 0.88, skewX: 0.27, skewY: -0.12, angleOff: 0.21, dent: 1.0, tint: 0xd3a386,
    fBx: -0.20, fBy: 0.12, rBx: 0.06, rBy: 0.06, detFront: true, detRear: false,
    parts: ['front_fender', 'headlight', 'handlebar', 'exhaust', 'mirror'],
    ej: { vxScale: 0.55, vxAdd: 4.8, vyAdd: 5.6, spinRadPerSec: -9.5, restitution: 0.38, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 33, dust: 28,
  },

  // --- 7. DOWNHILL ENDO / OVER-THE-BARS (4 tiers) ---
  {
    id: 'downhill_endo_tumble',
    labelFa: 'ملق زدن از سر در سرازیری تند',
    labelEn: 'Downhill Endo Tumble',
    severity: 'mild',
    mode: 'downhill_endo',
    scaleX: 0.96, scaleY: 0.94, skewX: 0.08, skewY: 0.04, angleOff: 0.06, dent: 0.32, tint: 0xf5e0cb,
    fBx: -0.04, fBy: 0.04, rBx: 0.01, rBy: 0.01, detFront: false, detRear: false,
    parts: ['mirror', 'front_fender'],
    ej: { vxScale: 1.24, vxAdd: 3.1, vyAdd: 2.9, spinRadPerSec: -6.4, restitution: 0.32, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 11, dust: 16,
  },
  {
    id: 'downhill_endo_cartwheel',
    labelFa: 'چرخ‌وفلک شدن موتور در سرازیری',
    labelEn: 'Downhill Endo Cartwheel',
    severity: 'moderate',
    mode: 'downhill_endo',
    scaleX: 0.91, scaleY: 0.88, skewX: 0.15, skewY: 0.07, angleOff: 0.11, dent: 0.59, tint: 0xeacbb1,
    fBx: -0.08, fBy: 0.08, rBx: 0.04, rBy: 0.04, detFront: false, detRear: false,
    parts: ['front_fender', 'headlight', 'handlebar'],
    ej: { vxScale: 1.30, vxAdd: 4.0, vyAdd: 3.6, spinRadPerSec: -7.8, restitution: 0.34, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 19, dust: 21,
  },
  {
    id: 'downhill_endo_wreck',
    labelFa: 'مچاله شدن سنگین و پرتاب بلند در شیب',
    labelEn: 'Downhill Endo Wreck',
    severity: 'severe',
    mode: 'downhill_endo',
    scaleX: 0.85, scaleY: 0.82, skewX: 0.21, skewY: 0.10, angleOff: 0.16, dent: 0.85, tint: 0xdfb69a,
    fBx: -0.13, fBy: 0.11, rBx: 0.07, rBy: 0.07, detFront: false, detRear: false,
    parts: ['front_fender', 'headlight', 'handlebar', 'exhaust', 'side_panel'],
    ej: { vxScale: 1.36, vxAdd: 4.9, vyAdd: 4.4, spinRadPerSec: -9.0, restitution: 0.36, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 27, dust: 25,
  },
  {
    id: 'downhill_endo_disintegrate',
    labelFa: 'متلاشی شدن هوندا در سقوط سرازیری',
    labelEn: 'Downhill Endo Disintegrate',
    severity: 'catastrophic',
    mode: 'downhill_endo',
    scaleX: 0.78, scaleY: 0.75, skewX: 0.27, skewY: 0.13, angleOff: 0.22, dent: 1.0, tint: 0xd09e81,
    fBx: -0.17, fBy: 0.14, rBx: 0.11, rBy: 0.10, detFront: true, detRear: true,
    parts: ['front_fender', 'rear_fender', 'headlight', 'handlebar', 'exhaust', 'side_panel', 'mirror'],
    ej: { vxScale: 1.42, vxAdd: 5.8, vyAdd: 5.1, spinRadPerSec: -10.4, restitution: 0.39, trajectoryStateId: 'eject_highside_catapult' },
    sparks: 36, dust: 30,
  },

  // --- 8. CANYON / HIGH-AIR DROP IMPACT (4 tiers) ---
  {
    id: 'canyon_hard_bottomout',
    labelFa: 'فرود سنگین از ارتفاع و له شدن فنرها',
    labelEn: 'Canyon Hard Bottom-Out',
    severity: 'mild',
    mode: 'canyon_drop',
    scaleX: 1.03, scaleY: 0.89, skewX: 0.05, skewY: 0.04, angleOff: 0.04, dent: 0.35, tint: 0xf4dec9,
    fBx: -0.03, fBy: 0.06, rBx: 0.03, rBy: 0.06, detFront: false, detRear: false,
    parts: ['exhaust', 'mirror'],
    ej: { vxScale: 1.05, vxAdd: 2.5, vyAdd: 3.8, spinRadPerSec: -6.0, restitution: 0.34, trajectoryStateId: 'eject_canyon_mega_arc' },
    sparks: 14, dust: 20,
  },
  {
    id: 'canyon_frame_buckle',
    labelFa: 'خم شدن تنه در کف دره و کنده شدن گلگیر',
    labelEn: 'Canyon Frame Buckle',
    severity: 'moderate',
    mode: 'canyon_drop',
    scaleX: 1.06, scaleY: 0.82, skewX: 0.12, skewY: 0.07, angleOff: 0.09, dent: 0.64, tint: 0xe8c7ad,
    fBx: -0.07, fBy: 0.10, rBx: 0.07, rBy: 0.10, detFront: false, detRear: false,
    parts: ['exhaust', 'front_fender', 'side_panel', 'headlight'],
    ej: { vxScale: 1.12, vxAdd: 3.4, vyAdd: 4.6, spinRadPerSec: -7.6, restitution: 0.36, trajectoryStateId: 'eject_canyon_mega_arc' },
    sparks: 22, dust: 24,
  },
  {
    id: 'canyon_mega_crumple',
    labelFa: 'مچاله شدن شدید شاسی در سقوط دره',
    labelEn: 'Canyon Mega Crumple',
    severity: 'severe',
    mode: 'canyon_drop',
    scaleX: 1.09, scaleY: 0.75, skewX: 0.19, skewY: 0.11, angleOff: 0.15, dent: 0.88, tint: 0xdcb195,
    fBx: -0.12, fBy: 0.14, rBx: 0.11, rBy: 0.13, detFront: true, detRear: false,
    parts: ['exhaust', 'front_fender', 'rear_fender', 'handlebar', 'headlight', 'side_panel'],
    ej: { vxScale: 1.18, vxAdd: 4.3, vyAdd: 5.4, spinRadPerSec: -9.2, restitution: 0.38, trajectoryStateId: 'eject_canyon_mega_arc' },
    sparks: 30, dust: 28,
  },
  {
    id: 'canyon_total_shatter',
    labelFa: 'سقوط سهمگین دره و متلاشی شدن کامل',
    labelEn: 'Canyon Total Shatter',
    severity: 'catastrophic',
    mode: 'canyon_drop',
    scaleX: 1.13, scaleY: 0.69, skewX: 0.25, skewY: 0.14, angleOff: 0.21, dent: 1.0, tint: 0xcc977a,
    fBx: -0.16, fBy: 0.16, rBx: 0.15, rBy: 0.15, detFront: true, detRear: true,
    parts: ['exhaust', 'front_fender', 'rear_fender', 'handlebar', 'headlight', 'side_panel', 'mirror'],
    ej: { vxScale: 1.25, vxAdd: 5.2, vyAdd: 6.2, spinRadPerSec: -10.8, restitution: 0.40, trajectoryStateId: 'eject_canyon_mega_arc' },
    sparks: 40, dust: 34,
  },
];

export const CRASH_OUTCOMES: readonly CrashOutcome[] = RAW_OUTCOMES.map((seed, idx) =>
  makeOutcome(seed, idx)
);

const OUTCOME_BY_MODE_AND_SEVERITY = new Map<string, CrashOutcome>();
for (const outcome of CRASH_OUTCOMES) {
  OUTCOME_BY_MODE_AND_SEVERITY.set(`${outcome.mode}:${outcome.severity}`, outcome);
}

/**
 * Classifies physical impact mode strictly from kinematic & geometric contact state.
 */
export function classifyCrashImpactMode(ctx: Omit<CrashImpactContext, 'impactMode'>): CrashImpactMode {
  const pitch = ctx.relativePitchRad;
  const absPitch = Math.abs(pitch);

  // High-air canyon or drop slam
  if (ctx.airborneTime >= 0.72 && ctx.downwardSpeedMs >= 7.2) {
    return 'canyon_drop';
  }

  // Inverted head/roof impact (upside down)
  if (ctx.contactPart === 'head' && absPitch > 2.05) {
    return 'inverted_head';
  }

  // Wheelie loop-out onto tail/back
  if (ctx.wasWheelie || (pitch > 1.25 && (ctx.contactPart === 'tail' || ctx.contactPart === 'head'))) {
    return 'wheelie_loopout';
  }

  // Steep downhill over-the-bars endo
  if (ctx.surfaceSlopeRad < -0.16 && pitch < -0.58) {
    return 'downhill_endo';
  }

  // Steep uphill face impact
  if (ctx.surfaceSlopeRad > 0.18 && (ctx.contactPart === 'front_wheel' || pitch < -0.25)) {
    return 'uphill_wall';
  }

  // Nose-dive impact
  if (pitch < -0.62 || ctx.contactPart === 'front_wheel') {
    return 'nose_dive';
  }

  // Rear-end impact
  if (pitch > 0.68 || ctx.contactPart === 'rear_wheel' || ctx.contactPart === 'tail') {
    return 'rear_impact';
  }

  // Heavy flat belly/chassis slam
  return 'flat_slam';
}

/**
 * Deterministically resolves one of the 32 crash outcomes strictly from physical impact conditions
 * (impact energy, speed, airborne drop height, pitch angle, slope, and colliding part).
 */
export function resolveCrashOutcome(ctx: CrashImpactContext): CrashOutcome {
  // Combine physical energy metrics into a repeatable deterministic severity score
  const energyScore =
    ctx.impactImpulse * 0.42 +
    Math.min(1.2, ctx.speedMs / 18) * 0.28 +
    Math.min(1.2, ctx.downwardSpeedMs / 11) * 0.22 +
    Math.min(0.6, ctx.airborneTime * 0.35) * 0.16;

  let severity: CrashSeverity;
  if (energyScore >= 0.92) {
    severity = 'catastrophic';
  } else if (energyScore >= 0.66) {
    severity = 'severe';
  } else if (energyScore >= 0.42) {
    severity = 'moderate';
  } else {
    severity = 'mild';
  }

  return (
    OUTCOME_BY_MODE_AND_SEVERITY.get(`${ctx.impactMode}:${severity}`) ??
    CRASH_OUTCOMES[0]
  );
}
