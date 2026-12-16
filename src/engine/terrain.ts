export interface Vec2Point {
  x: number;
  y: number;
}

export interface TrackSection {
  id: 'launch' | 'hills' | 'valley_jumps' | 'hero_jump' | 'finish_straight';
  labelEn: string;
  labelFa: string;
  startX: number;
  endX: number;
}

export interface TrackData {
  points: Vec2Point[];
  lengthMeters: number;
  startX: number;
  endX: number;
  sections: TrackSection[];
}

export const START_X = 6;
export const TRACK_LENGTH_METERS = 300;
export const FINISH_X = START_X + TRACK_LENGTH_METERS;
export const TRACK_MIN_X = -18;
export const TRACK_MAX_X = 366;

export const TRACK_SECTIONS: TrackSection[] = [
  {
    id: 'launch',
    labelEn: 'LAUNCH STRIP',
    labelFa: 'خط شروع',
    startX: 0,
    endX: 42,
  },
  {
    id: 'hills',
    labelEn: 'DESERT CRESTS',
    labelFa: 'تپه‌های کویری',
    startX: 42,
    endX: 118,
  },
  {
    id: 'valley_jumps',
    labelEn: 'JUMP VALLEYS',
    labelFa: 'دره‌های پرش',
    startX: 118,
    endX: 195,
  },
  {
    id: 'hero_jump',
    labelEn: 'HERO JUMP',
    labelFa: 'پرش بزرگ',
    startX: 195,
    endX: 258,
  },
  {
    id: 'finish_straight',
    labelEn: 'FINISH STRAIGHT',
    labelFa: 'خط پایان',
    startX: 258,
    endX: 300,
  },
];

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Analytic height profile y(x) in Box2D Y-up meters across our rebalanced 300m Stage One course.
 * Continuous C1 transitions across every section — engaging, fair, and rewarding throttle + pitch balance:
 *  - [-18, -8): rear containment backstop
 *  - [-8, 22]: flat clean launch strip at y = 0
 *  - (22, 42]: gentle warm-up undulations for suspension & wheelie rhythm
 *  - (42, 118]: rhythmic desert crests & moderate climbs (rewards throttle feathering, punishes blind full gas)
 *  - (118, 195]: dynamic jump valley & double-crest rhythm rollers with forgiving sloped catch ramps
 *  - (195, 258]: signature Hero Jump (speed dip -> steep +3.65m kicker -> deep valley pocket -> smooth catch ramp)
 *  - (258, 330]: dead-level straightaway at y = 0.80m leading straight through the 300m Finish Gate + run-out
 *  - (330, 345]: gentle uphill arrestor beyond finish tunnel
 */
export function evaluateTrackProfile(x: number): number {
  // Rear containment wall behind start
  if (x < -8) {
    const t = (-8 - x) / 10;
    return 5.5 * t * t;
  }

  // 1a. Flat launch strip: [-8, 22]
  if (x <= 22) {
    return 0;
  }

  // 1b. Gentle warm-up undulations: (22, 42] (y: 0 -> 0.42m)
  if (x <= 42) {
    const local = x - 22;
    const env = smoothstep(0, 6, local);
    const wave = Math.sin((local / 20) * Math.PI * 2) * 0.34 * env;
    const rise = smootherstep(0, 20, local) * 0.42;
    return rise + wave;
  }

  // 2. Rhythmic desert crests & moderate climbs: (42, 118] (length 76m, y: 0.42m -> 0.65m)
  if (x <= 118) {
    const local = x - 42;
    if (local < 22) {
      // Crest #1: crisp lift up to +2.05m then rolling trough down to +0.55m
      const t = local / 22;
      return 0.42 + 0.13 * smoothstep(0, 1, t) + Math.sin(t * Math.PI) * 1.58;
    }
    if (local < 42) {
      // Moderate desert climb (+0.55m -> +2.85m) with subtle suspension swell
      const t = (local - 22) / 20;
      return 0.55 + 2.3 * smootherstep(0, 1, t) + Math.sin(t * Math.PI * 2) * 0.18;
    }
    if (local < 60) {
      // Sweeping crest #2 & fun descent (+2.85m -> +0.25m)
      const t = (local - 42) / 18;
      return 2.85 - 2.6 * smootherstep(0, 1, t) + Math.sin(t * Math.PI) * 0.45;
    }
    // Rhythm roller leading cleanly into Jump Valleys (+0.25m -> +0.65m)
    const t = (local - 60) / 16;
    return 0.25 + 0.4 * smootherstep(0, 1, t) + Math.sin(t * Math.PI) * 0.52;
  }

  // 3. Jump Valleys & technical double-crest rhythm: (118, 195] (length 77m, y: 0.65m -> 0.45m)
  if (x <= 195) {
    const local = x - 118;
    if (local < 14) {
      // Jump #1 takeoff kicker (+0.65m -> +2.65m)
      const t = local / 14;
      return 0.65 + 2.0 * Math.pow(t, 1.32);
    }
    if (local < 28) {
      // Valley dip below flight arc (+2.65m -> -0.35m)
      const t = (local - 14) / 14;
      return 2.65 - 3.0 * smootherstep(0, 1, t);
    }
    if (local < 44) {
      // Smooth sloped catch landing & recovery rise (-0.35m -> +1.55m)
      const t = (local - 28) / 16;
      return -0.35 + 1.9 * smootherstep(0, 1, t);
    }
    if (local < 60) {
      // Playful desert camel-back double bump (+1.55m -> +0.95m)
      const t = (local - 44) / 16;
      const base = 1.55 - 0.6 * smootherstep(0, 1, t);
      const bumps = Math.sin(t * Math.PI * 2) * 0.42 * (1 - smoothstep(0.82, 1, t));
      return base + bumps;
    }
    // High-speed run-in shelf (+0.95m -> +0.45m) before Hero Jump dip
    const t = (local - 60) / 17;
    return 0.95 - 0.5 * smootherstep(0, 1, t);
  }

  // 4. Signature Hero Jump: (195, 262] (length 67m, y: 0.45m -> 0.80m)
  //    Speed-gathering dip -> progressive +2.95m launch kicker -> soaring valley pocket -> wide silky catch ramp!
  if (x <= 262) {
    const local = x - 195;
    if (local < 10) {
      // Speed-building compression dip (+0.45m -> -0.05m)
      const t = local / 10;
      return 0.45 - 0.5 * smootherstep(0, 1, t);
    }
    if (local < 25) {
      // Smooth Hero Jump kicker (-0.05m -> +2.95m)
      const t = (local - 10) / 15;
      const curve = Math.pow(t, 1.32);
      return -0.05 + curve * 3.0;
    }
    if (local < 37) {
      // Dramatic valley drop beneath peak hang-time (+2.95m -> -0.45m)
      const t = (local - 25) / 12;
      return 2.95 - 3.4 * smootherstep(0, 1, t);
    }
    if (local < 48) {
      // Far crest & generous sloped landing entrance (-0.45m -> +2.05m)
      const t = (local - 37) / 11;
      return -0.45 + 2.5 * smootherstep(0, 1, t);
    }
    // Wide silky downhill landing slope settling dead-level onto finish straight (+2.05m -> +0.80m)
    const t = (local - 48) / 19;
    return 2.05 - 1.25 * smootherstep(0, 1, t);
  }

  // 5. Flat Finish Straight & wide covered bay run-out: (262, 354]
  if (x <= 354) {
    return 0.8;
  }

  // Gentle uphill arrestor far beyond the covered finish bay: (354, 366]
  const t = (x - 354) / 12;
  return 0.8 + 4.8 * t * t;
}

/**
 * Generates the single source-of-truth terrain polyline used by BOTH
 * Planck.js Chain collision and PixiJS v8 rendering.
 * High vertex resolution (<= 0.30m) across every hill, jump, and descent
 * ensures step-free tire contact with zero polygon snagging or jitter.
 */
export function generateTestTrack(): TrackData {
  const points: Vec2Point[] = [];

  let x = TRACK_MIN_X;
  while (x < TRACK_MAX_X) {
    const y = evaluateTrackProfile(x);
    points.push({ x: Number(x.toFixed(3)), y: Number(y.toFixed(4)) });

    let step = 0.45;
    if (x >= 21 && x <= 262) {
      step = 0.28; // Ultra-smooth step-free curves across all crests, jump valleys & Hero Jump
    } else if (x >= 0 && x < 21) {
      step = 0.85; // Clean flat launch strip
    } else if (x > 262 && x <= 354) {
      step = 0.85; // Clean flat finish straight & wide covered enclosure run-out
    } else {
      step = 0.4;
    }

    x += step;
  }

  points.push({
    x: TRACK_MAX_X,
    y: Number(evaluateTrackProfile(TRACK_MAX_X).toFixed(4)),
  });

  return {
    points,
    lengthMeters: TRACK_LENGTH_METERS,
    startX: START_X,
    endX: FINISH_X,
    sections: TRACK_SECTIONS,
  };
}

/**
 * Exact piecewise-linear interpolation on the generated Chain points.
 * Matches Planck.js Chain segment geometry 1:1.
 */
export function sampleTerrainHeight(points: Vec2Point[], x: number): number {
  if (points.length === 0) return 0;
  if (x <= points[0].x) return points[0].y;
  const last = points[points.length - 1];
  if (x >= last.x) return last.y;

  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].x <= x) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const p0 = points[lo];
  const p1 = points[lo + 1];
  const span = p1.x - p0.x;
  if (span <= 1e-6) return p0.y;
  const t = (x - p0.x) / span;
  return p0.y + (p1.y - p0.y) * t;
}

/**
 * Computes exact local terrain slope angle in radians (CCW positive = uphill to +X)
 * directly from the single-source-of-truth terrain points.
 */
export function sampleTerrainSlope(points: Vec2Point[], x: number): number {
  const dx = 0.45;
  const y0 = sampleTerrainHeight(points, x - dx);
  const y1 = sampleTerrainHeight(points, x + dx);
  return Math.atan2(y1 - y0, dx * 2);
}

/**
 * Computes the upward unit surface normal (Y-up Box2D) at world X.
 */
export function sampleTerrainNormal(points: Vec2Point[], x: number): Vec2Point {
  const slope = sampleTerrainSlope(points, x);
  return {
    x: -Math.sin(slope),
    y: Math.cos(slope),
  };
}

export function getSectionAtDistance(x: number): TrackSection {
  for (let i = TRACK_SECTIONS.length - 1; i >= 0; i--) {
    if (x >= TRACK_SECTIONS[i].startX) {
      return TRACK_SECTIONS[i];
    }
  }
  return TRACK_SECTIONS[0];
}
