export interface EngineAudioProfile {
  id: string;
  nameFa: string;
  nameEn: string;
  cylinders: 1 | 2 | 4;
  stroke: '2-stroke' | '4-stroke';
  mainWaveform: OscillatorType;
  subWaveform: OscillatorType;
  gritWaveform: OscillatorType;
  /** Frequency ratios relative to main fundamental */
  subRatio: number;
  gritRatio: number;
  /** Mix weights into engine lowpass filter */
  subMix: number;
  gritMix: number;
  /** Fundamental frequency curve (Hz) */
  idleHz: number;
  redlineHz: number;
  /** Single/multi-cylinder rhythmic pulse LFO */
  lfoIdleHz: number;
  lfoRedlineHz: number;
  lfoDepth: number;
  /** Low-pass resonant tone shaping */
  filterIdleHz: number;
  filterRedlineHz: number;
  filterThrottleBoostHz: number;
  filterQ: number;
  /** Output volume envelope */
  idleGain: number;
  throttleGain: number;
  rpmGain: number;
  masterScale: number;
  /** Exhaust deceleration pop settings */
  decelPopEnabled: boolean;
  decelPopBaseHz: number;
  decelPopGain: number;
}

/**
 * Dedicated active profile preserving the exact classic single-cylinder
 * 4-stroke Honda CG 125 engine sound (warm rhythmic thump, harmonic exhaust grit,
 * and subtle deceleration exhaust pops).
 */
export const HONDA_CG125_AUDIO_PROFILE: EngineAudioProfile = {
  id: 'honda_cg125',
  nameFa: 'هوندا CG 125 تک‌سیلندر',
  nameEn: 'Honda CG 125 Single',
  cylinders: 1,
  stroke: '4-stroke',
  mainWaveform: 'sawtooth',
  subWaveform: 'triangle',
  gritWaveform: 'square',
  subRatio: 0.5,
  gritRatio: 2.02,
  subMix: 0.78,
  gritMix: 0.14,
  idleHz: 42,
  redlineHz: 168,
  lfoIdleHz: 10.5,
  lfoRedlineHz: 34.5,
  lfoDepth: 0.032,
  filterIdleHz: 260,
  filterRedlineHz: 1380,
  filterThrottleBoostHz: 380,
  filterQ: 2.6,
  idleGain: 0.075,
  throttleGain: 0.088,
  rpmGain: 0.048,
  masterScale: 0.72,
  decelPopEnabled: true,
  decelPopBaseHz: 130,
  decelPopGain: 0.11,
};

/**
 * Registry of swappable per-motorcycle engine audio profiles.
 * Future garage motorcycles simply register an EngineAudioProfile here and pass it
 * into `sfx.setProfile(profile)` without modifying core Web Audio synthesis logic.
 */
export const ENGINE_AUDIO_PROFILES: Record<string, EngineAudioProfile> = {
  [HONDA_CG125_AUDIO_PROFILE.id]: HONDA_CG125_AUDIO_PROFILE,
};

export function getEngineAudioProfile(id: string): EngineAudioProfile {
  return ENGINE_AUDIO_PROFILES[id] ?? HONDA_CG125_AUDIO_PROFILE;
}
