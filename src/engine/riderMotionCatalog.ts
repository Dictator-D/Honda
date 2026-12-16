export type RiderMotionStateId =
  // Ground & speed states
  | 'idle_relaxed_breathe'
  | 'idle_rev_anticipation'
  | 'launch_hard_pull'
  | 'cruise_upright'
  | 'sprint_aero_tuck'
  | 'top_speed_full_tuck'
  // Braking states
  | 'brake_light_shift'
  | 'brake_hard_brace'
  | 'brake_skid_counter'
  // Wheelie states
  | 'wheelie_initiate_yank'
  | 'wheelie_low_balance'
  | 'wheelie_sweetspot_cruise'
  | 'wheelie_high_danger_counter'
  | 'wheelie_touchdown_absorb'
  // Terrain & suspension reaction states
  | 'climb_steep_attack'
  | 'descent_steep_rear_weight'
  | 'whoops_rhythm_pump'
  | 'bump_compression_squat'
  | 'bump_rebound_lift'
  | 'near_miss_nose_save'
  | 'near_miss_tail_save'
  | 'landing_heavy_cushion'
  // Airborne states
  | 'air_launch_pop'
  | 'air_apex_float'
  | 'air_pitch_back_whip'
  | 'air_pitch_forward_spot'
  // Crash & ejection trajectory states
  | 'eject_highside_catapult'
  | 'eject_wheelie_loopout_back'
  | 'eject_lowside_asphalt_slide'
  | 'eject_head_impact_crumple'
  | 'eject_canyon_mega_arc'
  | 'crash_ground_roll_settle';

export interface RiderMotionProfile {
  id: RiderMotionStateId;
  labelFa: string;
  category: 'ground' | 'brake' | 'wheelie' | 'terrain' | 'air' | 'crash';
  /** Additive local-space pelvis X shift (meters, + = forward toward tank, - = back on seat) */
  pelvisXOffset: number;
  /** Additive local-space pelvis Y shift (meters, + = standing/unweighted, - = squatting/compressed) */
  pelvisYOffset: number;
  /** Additive torso forward lean pitch (radians) */
  torsoPitchOffset: number;
  /** Additive photorealistic seat-pivot lean angle (radians, + = lean back CCW, - = lean forward CW) */
  pivotLeanOffset: number;
  /** Spring stiffness multiplier so aggressive reactions feel snappy & expressive */
  stiffnessScale: number;
  /** Damping multiplier */
  dampingScale: number;
  /** Breathing / rhythm bob amplitude (meters) */
  rhythmBobAmp: number;
  /** Breathing / rhythm frequency (Hz) */
  rhythmBobHz: number;
}

export interface RiderMotionContext {
  speedKmh: number;
  throttle: number;
  brake: number;
  lean: number;
  longitudinalAccel: number;
  chassisAngle: number;
  terrainSlopeRad: number;
  compressionAmount: number;
  compressionVelocity: number;
  airborne: boolean;
  verticalVelocity: number;
  wheelieActive: boolean;
  stoppieActive?: boolean;
  brakingSkidIntensity: number;
  justLandedTimer: number;
  justEndedWheelieTimer: number;
  crashed: boolean;
  detachedRiderSpeedMs: number;
  crashTrajectoryId:
    | 'eject_highside_catapult'
    | 'eject_wheelie_loopout_back'
    | 'eject_lowside_asphalt_slide'
    | 'eject_head_impact_crumple'
    | 'eject_canyon_mega_arc'
    | null;
}

/**
 * 32 distinct, deterministically selected rider motion states giving visibly alive,
 * expressive body reactions across every riding phase, terrain slope, wheelie, jump, and crash.
 */
export const RIDER_MOTION_STATES: readonly RiderMotionProfile[] = [
  // 1-6: Ground & speed
  { id: 'idle_relaxed_breathe', labelFa: 'استراحت روی زین', category: 'ground', pelvisXOffset: 0.0, pelvisYOffset: 0.0, torsoPitchOffset: 0.0, pivotLeanOffset: 0.0, stiffnessScale: 0.9, dampingScale: 1.0, rhythmBobAmp: 0.009, rhythmBobHz: 0.45 },
  { id: 'idle_rev_anticipation', labelFa: 'گاز درجا و آماده‌باش', category: 'ground', pelvisXOffset: 0.025, pelvisYOffset: 0.015, torsoPitchOffset: 0.06, pivotLeanOffset: -0.045, stiffnessScale: 1.15, dampingScale: 0.95, rhythmBobAmp: 0.008, rhythmBobHz: 3.2 },
  { id: 'launch_hard_pull', labelFa: 'کنده شدن پرشتاب', category: 'ground', pelvisXOffset: -0.055, pelvisYOffset: 0.018, torsoPitchOffset: -0.08, pivotLeanOffset: 0.14, stiffnessScale: 1.25, dampingScale: 0.9, rhythmBobAmp: 0.005, rhythmBobHz: 4.0 },
  { id: 'cruise_upright', labelFa: 'سواری عادی و متعادل', category: 'ground', pelvisXOffset: 0.005, pelvisYOffset: 0.005, torsoPitchOffset: 0.02, pivotLeanOffset: -0.015, stiffnessScale: 1.0, dampingScale: 1.0, rhythmBobAmp: 0.006, rhythmBobHz: 1.8 },
  { id: 'sprint_aero_tuck', labelFa: 'خم شدن آیرودینامیک', category: 'ground', pelvisXOffset: 0.048, pelvisYOffset: -0.022, torsoPitchOffset: 0.15, pivotLeanOffset: -0.11, stiffnessScale: 1.1, dampingScale: 1.0, rhythmBobAmp: 0.005, rhythmBobHz: 2.8 },
  { id: 'top_speed_full_tuck', labelFa: 'خوابیدن روی باک در سرعت بالا', category: 'ground', pelvisXOffset: 0.068, pelvisYOffset: -0.036, torsoPitchOffset: 0.22, pivotLeanOffset: -0.165, stiffnessScale: 1.2, dampingScale: 1.05, rhythmBobAmp: 0.006, rhythmBobHz: 4.5 },

  // 7-9: Braking
  { id: 'brake_light_shift', labelFa: 'انتقال وزن ترمز ملایم', category: 'brake', pelvisXOffset: 0.032, pelvisYOffset: -0.012, torsoPitchOffset: 0.09, pivotLeanOffset: -0.08, stiffnessScale: 1.1, dampingScale: 1.0, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },
  { id: 'brake_hard_brace', labelFa: 'مقاومت شدید در ترمز سنگین', category: 'brake', pelvisXOffset: 0.065, pelvisYOffset: -0.032, torsoPitchOffset: 0.18, pivotLeanOffset: -0.175, stiffnessScale: 1.35, dampingScale: 0.92, rhythmBobAmp: 0.005, rhythmBobHz: 6.0 },
  { id: 'brake_skid_counter', labelFa: 'کنترل لیز خوردن عقب در ترمز', category: 'brake', pelvisXOffset: -0.045, pelvisYOffset: 0.024, torsoPitchOffset: 0.04, pivotLeanOffset: 0.06, stiffnessScale: 1.3, dampingScale: 0.88, rhythmBobAmp: 0.012, rhythmBobHz: 8.5 },

  // 10-14: Wheelie
  { id: 'wheelie_initiate_yank', labelFa: 'کشیدن فرمان برای شروع تک‌چرخ', category: 'wheelie', pelvisXOffset: -0.075, pelvisYOffset: 0.028, torsoPitchOffset: -0.14, pivotLeanOffset: 0.21, stiffnessScale: 1.35, dampingScale: 0.86, rhythmBobAmp: 0.006, rhythmBobHz: 3.0 },
  { id: 'wheelie_low_balance', labelFa: 'تنظیم تعادل ابتدای تک‌چرخ', category: 'wheelie', pelvisXOffset: -0.052, pelvisYOffset: 0.02, torsoPitchOffset: -0.09, pivotLeanOffset: 0.15, stiffnessScale: 1.15, dampingScale: 0.94, rhythmBobAmp: 0.006, rhythmBobHz: 2.2 },
  { id: 'wheelie_sweetspot_cruise', labelFa: 'سواری مسلط روی تک‌چرخ', category: 'wheelie', pelvisXOffset: -0.044, pelvisYOffset: 0.018, torsoPitchOffset: -0.07, pivotLeanOffset: 0.125, stiffnessScale: 1.05, dampingScale: 1.02, rhythmBobAmp: 0.008, rhythmBobHz: 1.9 },
  { id: 'wheelie_high_danger_counter', labelFa: 'خم شدن اضطراری برای جلوگیری از واژگونی', category: 'wheelie', pelvisXOffset: 0.064, pelvisYOffset: -0.018, torsoPitchOffset: 0.19, pivotLeanOffset: -0.16, stiffnessScale: 1.4, dampingScale: 0.85, rhythmBobAmp: 0.01, rhythmBobHz: 6.5 },
  { id: 'wheelie_touchdown_absorb', labelFa: 'جذب ضربه فرود چرخ جلو', category: 'wheelie', pelvisXOffset: 0.036, pelvisYOffset: -0.048, torsoPitchOffset: 0.14, pivotLeanOffset: -0.125, stiffnessScale: 1.3, dampingScale: 0.82, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },

  // 15-22: Terrain & suspension reactions
  { id: 'climb_steep_attack', labelFa: 'حالت تهاجمی روی سربالایی تند', category: 'terrain', pelvisXOffset: 0.072, pelvisYOffset: 0.036, torsoPitchOffset: 0.21, pivotLeanOffset: -0.185, stiffnessScale: 1.2, dampingScale: 0.95, rhythmBobAmp: 0.008, rhythmBobHz: 2.5 },
  { id: 'descent_steep_rear_weight', labelFa: 'انتقال وزن به عقب در سرازیری تند', category: 'terrain', pelvisXOffset: -0.078, pelvisYOffset: 0.032, torsoPitchOffset: -0.13, pivotLeanOffset: 0.195, stiffnessScale: 1.2, dampingScale: 0.95, rhythmBobAmp: 0.008, rhythmBobHz: 2.5 },
  { id: 'whoops_rhythm_pump', labelFa: 'پمپاژ موزون روی دست‌اندازها', category: 'terrain', pelvisXOffset: -0.022, pelvisYOffset: 0.045, torsoPitchOffset: 0.06, pivotLeanOffset: 0.05, stiffnessScale: 1.35, dampingScale: 0.8, rhythmBobAmp: 0.016, rhythmBobHz: 5.5 },
  { id: 'bump_compression_squat', labelFa: 'فشردگی و جذب ضربه چاله', category: 'terrain', pelvisXOffset: 0.018, pelvisYOffset: -0.068, torsoPitchOffset: 0.16, pivotLeanOffset: -0.11, stiffnessScale: 1.4, dampingScale: 0.78, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },
  { id: 'bump_rebound_lift', labelFa: 'بلند شدن از روی زین در پرتاب دست‌انداز', category: 'terrain', pelvisXOffset: -0.015, pelvisYOffset: 0.072, torsoPitchOffset: -0.05, pivotLeanOffset: 0.075, stiffnessScale: 1.25, dampingScale: 0.82, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },
  { id: 'near_miss_nose_save', labelFa: 'نجات لحظه آخری از کله شدن', category: 'terrain', pelvisXOffset: -0.082, pelvisYOffset: 0.042, torsoPitchOffset: -0.17, pivotLeanOffset: 0.23, stiffnessScale: 1.45, dampingScale: 0.84, rhythmBobAmp: 0.006, rhythmBobHz: 5.0 },
  { id: 'near_miss_tail_save', labelFa: 'نجات لحظه آخری از چپ شدن به عقب', category: 'terrain', pelvisXOffset: 0.082, pelvisYOffset: 0.025, torsoPitchOffset: 0.22, pivotLeanOffset: -0.21, stiffnessScale: 1.45, dampingScale: 0.84, rhythmBobAmp: 0.006, rhythmBobHz: 5.0 },
  { id: 'landing_heavy_cushion', labelFa: 'فشردگی عمیق فرود پرش بلند', category: 'terrain', pelvisXOffset: 0.024, pelvisYOffset: -0.084, torsoPitchOffset: 0.19, pivotLeanOffset: -0.155, stiffnessScale: 1.38, dampingScale: 0.76, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },

  // 23-26: Airborne
  { id: 'air_launch_pop', labelFa: 'جهش و باز شدن بدن در آغاز پرش', category: 'air', pelvisXOffset: -0.025, pelvisYOffset: 0.086, torsoPitchOffset: -0.06, pivotLeanOffset: 0.095, stiffnessScale: 1.2, dampingScale: 0.85, rhythmBobAmp: 0.005, rhythmBobHz: 2.0 },
  { id: 'air_apex_float', labelFa: 'شناوری در اوج پرواز', category: 'air', pelvisXOffset: 0.0, pelvisYOffset: 0.092, torsoPitchOffset: 0.04, pivotLeanOffset: 0.02, stiffnessScale: 0.95, dampingScale: 0.92, rhythmBobAmp: 0.01, rhythmBobHz: 1.5 },
  { id: 'air_pitch_back_whip', labelFa: 'کشیدن موتور به عقب در هوا', category: 'air', pelvisXOffset: -0.072, pelvisYOffset: 0.074, torsoPitchOffset: -0.15, pivotLeanOffset: 0.22, stiffnessScale: 1.3, dampingScale: 0.88, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },
  { id: 'air_pitch_forward_spot', labelFa: 'نشانه گرفتن شیب فرود در هوا', category: 'air', pelvisXOffset: 0.068, pelvisYOffset: 0.056, torsoPitchOffset: 0.18, pivotLeanOffset: -0.195, stiffnessScale: 1.3, dampingScale: 0.88, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },

  // 27-32: Crash & ejection trajectory states
  { id: 'eject_highside_catapult', labelFa: 'پرتاب از روی فرمان به جلو', category: 'crash', pelvisXOffset: 0.09, pelvisYOffset: 0.11, torsoPitchOffset: 0.25, pivotLeanOffset: -0.28, stiffnessScale: 1.5, dampingScale: 0.7, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },
  { id: 'eject_wheelie_loopout_back', labelFa: 'پرتاب به عقب در واژگونی تک‌چرخ', category: 'crash', pelvisXOffset: -0.09, pelvisYOffset: 0.08, torsoPitchOffset: -0.22, pivotLeanOffset: 0.28, stiffnessScale: 1.5, dampingScale: 0.7, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },
  { id: 'eject_lowside_asphalt_slide', labelFa: 'جدا شدن و سر خوردن روی آسفالت', category: 'crash', pelvisXOffset: 0.04, pelvisYOffset: -0.04, torsoPitchOffset: 0.14, pivotLeanOffset: -0.16, stiffnessScale: 1.4, dampingScale: 0.75, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },
  { id: 'eject_head_impact_crumple', labelFa: 'برخورد شدید و غلت زدن راننده', category: 'crash', pelvisXOffset: -0.04, pelvisYOffset: -0.06, torsoPitchOffset: 0.20, pivotLeanOffset: -0.22, stiffnessScale: 1.5, dampingScale: 0.72, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },
  { id: 'eject_canyon_mega_arc', labelFa: 'پرتاب بلند از سقوط دره', category: 'crash', pelvisXOffset: 0.06, pelvisYOffset: 0.12, torsoPitchOffset: -0.18, pivotLeanOffset: 0.24, stiffnessScale: 1.5, dampingScale: 0.68, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },
  { id: 'crash_ground_roll_settle', labelFa: 'غلت خوردن و توقف روی جاده', category: 'crash', pelvisXOffset: 0.0, pelvisYOffset: -0.05, torsoPitchOffset: 0.08, pivotLeanOffset: -0.08, stiffnessScale: 0.85, dampingScale: 1.15, rhythmBobAmp: 0.0, rhythmBobHz: 1.0 },
];

const MOTION_STATE_MAP = new Map<RiderMotionStateId, RiderMotionProfile>();
for (const st of RIDER_MOTION_STATES) {
  MOTION_STATE_MAP.set(st.id, st);
}

export function getRiderMotionProfile(id: RiderMotionStateId): RiderMotionProfile {
  return MOTION_STATE_MAP.get(id) ?? RIDER_MOTION_STATES[0];
}

/**
 * Deterministically resolves the active rider motion state (out of 32 distinct states)
 * strictly from live physical bike, terrain, suspension, airborne, and crash context.
 */
export function resolveRiderMotionState(ctx: RiderMotionContext): RiderMotionProfile {
  // 1. Crash / detached ejection trajectories
  if (ctx.crashed) {
    if (ctx.detachedRiderSpeedMs < 1.35) {
      return getRiderMotionProfile('crash_ground_roll_settle');
    }
    return getRiderMotionProfile(ctx.crashTrajectoryId ?? 'eject_lowside_asphalt_slide');
  }

  // 2. Airborne states
  if (ctx.airborne) {
    if (ctx.lean < -0.3) return getRiderMotionProfile('air_pitch_back_whip');
    if (ctx.lean > 0.3) return getRiderMotionProfile('air_pitch_forward_spot');
    if (ctx.verticalVelocity > 2.1) return getRiderMotionProfile('air_launch_pop');
    return getRiderMotionProfile('air_apex_float');
  }

  // 3. Immediate landing & near-miss recovery reactions
  if (ctx.justLandedTimer > 0) {
    if (ctx.chassisAngle - ctx.terrainSlopeRad < -0.38 && ctx.lean < -0.2) {
      return getRiderMotionProfile('near_miss_nose_save');
    }
    if (ctx.chassisAngle - ctx.terrainSlopeRad > 0.58 && ctx.lean > 0.2) {
      return getRiderMotionProfile('near_miss_tail_save');
    }
    return getRiderMotionProfile('landing_heavy_cushion');
  }

  if (ctx.justEndedWheelieTimer > 0 && ctx.compressionAmount > 0.35) {
    return getRiderMotionProfile('wheelie_touchdown_absorb');
  }

  // 4. Wheelie & Stoppie (Front Wheelie) states
  if (ctx.stoppieActive) {
    if (ctx.chassisAngle - ctx.terrainSlopeRad < -0.68) {
      return getRiderMotionProfile('near_miss_nose_save');
    }
    return getRiderMotionProfile('brake_hard_brace');
  }
  if (ctx.wheelieActive) {
    if (ctx.chassisAngle > 0.82) return getRiderMotionProfile('wheelie_high_danger_counter');
    if (ctx.lean < -0.4 && ctx.chassisAngle < 0.38) return getRiderMotionProfile('wheelie_initiate_yank');
    if (ctx.chassisAngle < 0.44) return getRiderMotionProfile('wheelie_low_balance');
    return getRiderMotionProfile('wheelie_sweetspot_cruise');
  }
  if (ctx.lean < -0.5 && ctx.throttle > 0.4 && ctx.chassisAngle > 0.08) {
    return getRiderMotionProfile('wheelie_initiate_yank');
  }

  // 5. Heavy suspension bump / whoops reactions
  if (ctx.compressionAmount > 0.58 || ctx.compressionVelocity > 1.35) {
    return getRiderMotionProfile('bump_compression_squat');
  }
  if (ctx.compressionVelocity < -1.25 && ctx.speedKmh > 18) {
    return getRiderMotionProfile('bump_rebound_lift');
  }
  if (Math.abs(ctx.compressionVelocity) > 0.72 && ctx.speedKmh > 22) {
    return getRiderMotionProfile('whoops_rhythm_pump');
  }

  // 6. Braking states
  if (ctx.brake > 0.25 && ctx.speedKmh > 5) {
    if (ctx.brakingSkidIntensity > 0.45) return getRiderMotionProfile('brake_skid_counter');
    if (ctx.brake > 0.65 && ctx.speedKmh > 20) return getRiderMotionProfile('brake_hard_brace');
    return getRiderMotionProfile('brake_light_shift');
  }

  // 7. Steep mountain climb / descent posture
  if (ctx.terrainSlopeRad > 0.16 && ctx.speedKmh > 8) {
    return getRiderMotionProfile('climb_steep_attack');
  }
  if (ctx.terrainSlopeRad < -0.16 && ctx.speedKmh > 10) {
    return getRiderMotionProfile('descent_steep_rear_weight');
  }

  // 8. Acceleration, speed & idle states
  if (ctx.speedKmh < 3.5) {
    if (ctx.throttle > 0.2) return getRiderMotionProfile('idle_rev_anticipation');
    return getRiderMotionProfile('idle_relaxed_breathe');
  }
  if (ctx.longitudinalAccel > 5.2 && ctx.throttle > 0.6 && ctx.speedKmh < 42) {
    return getRiderMotionProfile('launch_hard_pull');
  }
  if (ctx.speedKmh >= 72) {
    return getRiderMotionProfile('top_speed_full_tuck');
  }
  if (ctx.speedKmh >= 54) {
    return getRiderMotionProfile('sprint_aero_tuck');
  }
  return getRiderMotionProfile('cruise_upright');
}
