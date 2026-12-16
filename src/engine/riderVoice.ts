import { START_X } from './terrain';

export type RiderVoiceEvent =
  | 'launch'
  | 'launchImpatient'
  | 'stallTimeout'
  | 'wheelie'
  | 'jumpSmall'
  | 'jumpHigh'
  | 'jumpExtreme'
  | 'highJump'
  | 'cleanLanding'
  | 'crash'
  | 'highSpeed'
  | 'idle'
  | 'victory';

export interface RiderVoiceLine {
  id: string;
  event: RiderVoiceEvent;
  text: string;
  src: string;
}

export interface ActiveDialogueState {
  id: string;
  event: RiderVoiceEvent;
  text: string;
}

export interface VoiceShapingConfig {
  /** Playback rate < 1.0 shifts both fundamental pitch & vocal formants downward for a mature older-man voice */
  playbackRate: number;
  lowShelfFreqHz: number;
  lowShelfGainDb: number;
  throatPeakFreqHz: number;
  throatPeakGainDb: number;
  throatPeakQ: number;
  presenceCutFreqHz: number;
  presenceCutGainDb: number;
  lowPassFreqHz: number;
  /** Subtle warm gravelly harmonic saturation amount (0..0.3) */
  gravelDrive: number;
  outputGain: number;
}

/**
 * Local Web Audio acoustic shaping that transforms the existing 20 static Persian WAV clips
 * into a noticeably deeper, warmer, slightly gravelly mature/elderly voice ("پیرمردانه‌تر و بم‌تر")
 * without re-generating any TTS audio files!
 */
export const VOICE_SHAPING_CONFIG: Readonly<VoiceShapingConfig> = {
  playbackRate: 0.83, // ~ -3.2 semitones + formant lowering
  lowShelfFreqHz: 230,
  lowShelfGainDb: 6.8,
  throatPeakFreqHz: 760,
  throatPeakGainDb: 2.6,
  throatPeakQ: 1.1,
  presenceCutFreqHz: 2650,
  presenceCutGainDb: -3.2,
  lowPassFreqHz: 3350,
  gravelDrive: 0.14,
  outputGain: 1.06,
};

/**
 * Exact 27 Persian rider dialogue lines pre-generated offline via Gemini TTS
 * and served statically from `/assets/audio/voice_01.wav` .. `voice_27.wav`.
 * Zero runtime API calls and zero browser speechSynthesis fallback.
 */
export const RIDER_DIALOGUE_CATALOG: readonly RiderVoiceLine[] = [
  // Launch / Start (4)
  { id: 'voice_01', event: 'launch', text: 'بسم‌الله، بزن بریم!', src: '/assets/audio/voice_01.wav' },
  { id: 'voice_02', event: 'launch', text: 'ببین هوندا چیکار می‌کنه!', src: '/assets/audio/voice_02.wav' },
  { id: 'voice_03', event: 'launch', text: 'جاده مال ماست رفیق!', src: '/assets/audio/voice_03.wav' },
  { id: 'voice_04', event: 'launch', text: 'گاز بده که غروب شد!', src: '/assets/audio/voice_04.wav' },

  // Sustained Wheelie (4)
  { id: 'voice_05', event: 'wheelie', text: 'ایول! اینم یه تک‌چرخ مشتی!', src: '/assets/audio/voice_05.wav' },
  { id: 'voice_06', event: 'wheelie', text: 'چرخ جلو رو ولش کن، هواشو داشته باش!', src: '/assets/audio/voice_06.wav' },
  { id: 'voice_07', event: 'wheelie', text: 'نگاه کن، رو هوا دارم می‌رم!', src: '/assets/audio/voice_07.wav' },
  { id: 'voice_08', event: 'wheelie', text: 'سلطان تک‌چرخ کی بود؟', src: '/assets/audio/voice_08.wav' },

  // Tier 1: Small-to-Medium Crisp Hop (2)
  { id: 'voice_21', event: 'jumpSmall', text: 'اوه! چه پرشی!', src: '/assets/audio/voice_21.wav' },
  { id: 'voice_22', event: 'jumpSmall', text: 'بزن بریم بالا!', src: '/assets/audio/voice_22.wav' },

  // Tier 2: High Extended Flight (5)
  { id: 'voice_09', event: 'jumpHigh', text: 'یا علی! رفتیم تو آسمون!', src: '/assets/audio/voice_09.wav' },
  { id: 'voice_10', event: 'jumpHigh', text: 'خدا بخیر کنه این فرود رو!', src: '/assets/audio/voice_10.wav' },
  { id: 'voice_11', event: 'jumpHigh', text: 'پرواز کردیم حاجی!', src: '/assets/audio/voice_11.wav' },
  { id: 'voice_12', event: 'jumpHigh', text: 'کمک‌فنر، الان وقت غیرتته!', src: '/assets/audio/voice_12.wav' },
  { id: 'voice_23', event: 'jumpHigh', text: 'هواپیما شدیم رفت!', src: '/assets/audio/voice_23.wav' },

  // Tier 3: Massive Extreme Hang-Time (2)
  { id: 'voice_24', event: 'jumpExtreme', text: 'یا حضرت عباس، کی می‌رسیم زمین؟!', src: '/assets/audio/voice_24.wav' },
  { id: 'voice_25', event: 'jumpExtreme', text: 'این دیگه هوندا نیست، موشکه!', src: '/assets/audio/voice_25.wav' },

  // Clean Hard Landing (3)
  { id: 'voice_13', event: 'cleanLanding', text: 'آخیش، چه فرود نرمی!', src: '/assets/audio/voice_13.wav' },
  { id: 'voice_14', event: 'cleanLanding', text: 'دمش گرم، آخ نگفت!', src: '/assets/audio/voice_14.wav' },
  { id: 'voice_15', event: 'cleanLanding', text: 'هنوز رو زینیم، حله!', src: '/assets/audio/voice_15.wav' },

  // Crash / Fall (3)
  { id: 'voice_16', event: 'crash', text: 'آخ کمرم! این چاله از کجا اومد؟', src: '/assets/audio/voice_16.wav' },
  { id: 'voice_17', event: 'crash', text: 'عیب نداره، هوندا چیزیش نمی‌شه!', src: '/assets/audio/voice_17.wav' },
  { id: 'voice_18', event: 'crash', text: 'پاشو دوباره بریم، کم نمیاریم!', src: '/assets/audio/voice_18.wav' },

  // High Speed & Idle (2)
  { id: 'voice_19', event: 'highSpeed', text: 'باد تو موهام پیچید، عجب حالیه!', src: '/assets/audio/voice_19.wav' },
  { id: 'voice_20', event: 'idle', text: 'چرا وایسادی؟ گازو بچسبون دیگه!', src: '/assets/audio/voice_20.wav' },

  // Stage Clear / Finish Gate Victory (2)
  { id: 'voice_26', event: 'victory', text: 'دمت گرم حاجی، قورتش دادیم!', src: '/assets/audio/voice_26.wav' },
  { id: 'voice_27', event: 'victory', text: 'ماشینا برن کنار، سلطان رسید!', src: '/assets/audio/voice_27.wav' },
];

export const VICTORY_APPROACH_TRIGGER_X = START_X + 276;

const GLOBAL_COOLDOWN_MS = 3800;

const EVENT_COOLDOWN_MS: Record<RiderVoiceEvent, number> = {
  launch: 1200,
  launchImpatient: 1800,
  stallTimeout: 800,
  wheelie: 8500,
  jumpSmall: 4800,
  jumpHigh: 5500,
  highJump: 5500,
  jumpExtreme: 6500,
  cleanLanding: 7500,
  crash: 1200,
  highSpeed: 16000,
  idle: 14000,
  victory: 1500,
};

export interface RiderVoiceManagerOptions {
  onDialogueChange?: (dialogue: ActiveDialogueState | null) => void;
  onVoiceAudioActiveChange?: (active: boolean) => void;
  nowFn?: () => number;
  disableAudioPlayback?: boolean;
}

function buildWarmGravelCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 512;
  const buf = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buf);
  const k = 1 + drive * 8;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    // Gentle asymmetric warm tube/vocal-grit saturation
    const shaped = ((1 + k) * x) / (1 + k * Math.abs(x));
    curve[i] = Math.max(-1, Math.min(1, shaped * 0.96 + x * x * 0.04 * drive));
  }
  return curve;
}

function applyUnpreservedPitchRate(audio: HTMLAudioElement, rate: number): void {
  const extended = audio as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  extended.preservesPitch = false;
  extended.mozPreservesPitch = false;
  extended.webkitPreservesPitch = false;
  audio.playbackRate = rate;
}

/**
 * Offline pre-generated rider voice manager with local Web Audio mature/deeper voice shaping:
 * - Decodes & caches static `/assets/audio/voice_*.wav` clips into AudioBuffers (no TTS regeneration!)
 * - Shapes playback through deeper playbackRate (0.83) + warm low-shelf + throat warmth +
 *   presence softening + warm low-pass + subtle gravel shaper + compressor
 * - Strictly event-driven non-sequential playback with global & per-event cooldowns
 * - High-priority crash lines cleanly interrupt ongoing non-crash speech
 */
export class RiderVoiceManager {
  private readonly onDialogueChange?: (dialogue: ActiveDialogueState | null) => void;
  private readonly onVoiceAudioActiveChange?: (active: boolean) => void;
  private readonly nowFn: () => number;
  private readonly disableAudioPlayback: boolean;

  private ctx: AudioContext | null = null;
  private voiceBusInput: GainNode | null = null;
  private voiceMasterGain: GainNode | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private decodingInFlight = new Map<string, Promise<AudioBuffer | null>>();
  private currentBufferSource: AudioBufferSourceNode | null = null;

  private audioPool = new Map<string, HTMLAudioElement>();
  private currentAudio: HTMLAudioElement | null = null;
  private activeDialogue: ActiveDialogueState | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  private muted = false;
  private channelVolume = 1.0;
  private destroyed = false;
  private victoryApproachLocked = false;
  private voiceAudioActive = false;
  private lastGlobalPlayMs = -Infinity;
  private lastEventPlayMs = new Map<RiderVoiceEvent, number>();
  private lastLineIdByEvent = new Map<RiderVoiceEvent, string>();

  constructor(options: RiderVoiceManagerOptions = {}) {
    this.onDialogueChange = options.onDialogueChange;
    this.onVoiceAudioActiveChange = options.onVoiceAudioActiveChange;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.disableAudioPlayback =
      options.disableAudioPlayback ?? (typeof Audio === 'undefined');
  }

  public getShapingConfig(): Readonly<VoiceShapingConfig> {
    return VOICE_SHAPING_CONFIG;
  }

  /** Lazily initializes and resumes the local Web Audio voice shaping chain on user gesture */
  public unlock(): void {
    if (this.disableAudioPlayback || this.destroyed || typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      try {
        const ctx = new AudioCtx();
        this.ctx = ctx;

        const cfg = VOICE_SHAPING_CONFIG;

        const input = ctx.createGain();
        input.gain.value = 1.0;

        // 1. Warm chesty low-shelf boost ("بم‌تر")
        const lowShelf = ctx.createBiquadFilter();
        lowShelf.type = 'lowshelf';
        lowShelf.frequency.value = cfg.lowShelfFreqHz;
        lowShelf.gain.value = cfg.lowShelfGainDb;

        // 2. Mature throat-body peaking filter
        const throatPeak = ctx.createBiquadFilter();
        throatPeak.type = 'peaking';
        throatPeak.frequency.value = cfg.throatPeakFreqHz;
        throatPeak.Q.value = cfg.throatPeakQ;
        throatPeak.gain.value = cfg.throatPeakGainDb;

        // 3. Soften youthful bright upper-mid edge
        const presenceCut = ctx.createBiquadFilter();
        presenceCut.type = 'peaking';
        presenceCut.frequency.value = cfg.presenceCutFreqHz;
        presenceCut.Q.value = 0.9;
        presenceCut.gain.value = cfg.presenceCutGainDb;

        // 4. Warm mature low-pass roll-off
        const lowPass = ctx.createBiquadFilter();
        lowPass.type = 'lowpass';
        lowPass.frequency.value = cfg.lowPassFreqHz;
        lowPass.Q.value = 0.7;

        // 5. Subtle warm gravelly harmonic saturation
        const shaper = ctx.createWaveShaper();
        shaper.curve = buildWarmGravelCurve(cfg.gravelDrive);
        shaper.oversample = '2x';

        // 6. Clean broadcast dynamics compressor so voice reads clearly over CG 125 engine
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -18;
        comp.knee.value = 12;
        comp.ratio.value = 3.5;
        comp.attack.value = 0.008;
        comp.release.value = 0.16;

        const master = ctx.createGain();
        master.gain.value = this.muted ? 0 : VOICE_SHAPING_CONFIG.outputGain * this.channelVolume;

        input.connect(lowShelf);
        lowShelf.connect(throatPeak);
        throatPeak.connect(presenceCut);
        presenceCut.connect(lowPass);
        lowPass.connect(shaper);
        shaper.connect(comp);
        comp.connect(master);
        master.connect(ctx.destination);

        this.voiceBusInput = input;
        this.voiceMasterGain = master;

        // Warm-decode high-priority clips (including BOTH standalone victory lines) immediately
        const priorityIds = new Set(['voice_01', 'voice_09', 'voice_16', 'voice_21', 'voice_26', 'voice_27']);
        for (const entry of RIDER_DIALOGUE_CATALOG) {
          if (priorityIds.has(entry.id)) {
            this.decodeClipAsync(entry);
          }
        }
        // Gently warm-decode remaining clips sequentially in the background so every clip plays cleanly from AudioBuffer
        void (async () => {
          for (const entry of RIDER_DIALOGUE_CATALOG) {
            if (this.destroyed || !this.ctx) break;
            if (!priorityIds.has(entry.id) && !this.bufferCache.has(entry.id)) {
              await this.decodeClipAsync(entry);
            }
          }
        })();
      } catch {
        this.ctx = null;
        this.voiceBusInput = null;
        this.voiceMasterGain = null;
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private padTrailingSilence(ctx: AudioContext, buffer: AudioBuffer, tailSec = 0.08): AudioBuffer {
    const padSamples = Math.max(0, Math.round(tailSec * buffer.sampleRate));
    if (padSamples <= 0) return buffer;
    try {
      const padded = ctx.createBuffer(
        buffer.numberOfChannels,
        buffer.length + padSamples,
        buffer.sampleRate
      );
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        padded.getChannelData(ch).set(buffer.getChannelData(ch), 0);
      }
      return padded;
    } catch {
      return buffer;
    }
  }

  private decodeClipAsync(line: RiderVoiceLine): Promise<AudioBuffer | null> {
    if (!this.ctx || this.destroyed) return Promise.resolve(null);
    const cached = this.bufferCache.get(line.id);
    if (cached) return Promise.resolve(cached);

    const existing = this.decodingInFlight.get(line.id);
    if (existing) return existing;

    const ctx = this.ctx;
    const promise = fetch(line.src)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error('HTTP error'))))
      .then((arr) => ctx.decodeAudioData(arr))
      .then((decoded) => {
        const padded = this.padTrailingSilence(ctx, decoded, 0.08);
        if (!this.destroyed) {
          this.bufferCache.set(line.id, padded);
        }
        this.decodingInFlight.delete(line.id);
        return padded;
      })
      .catch(() => {
        this.decodingInFlight.delete(line.id);
        return null;
      });

    this.decodingInFlight.set(line.id, promise);
    return promise;
  }

  /** Preload static WAV clips in browser background so triggers play with zero latency */
  public preload(): void {
    if (this.disableAudioPlayback) return;
    for (const line of RIDER_DIALOGUE_CATALOG) {
      if (!this.audioPool.has(line.id)) {
        const el = new Audio(line.src);
        el.preload = 'auto';
        el.volume = 0.94;
        applyUnpreservedPitchRate(el, VOICE_SHAPING_CONFIG.playbackRate);
        this.audioPool.set(line.id, el);
      }
    }
  }

  private setVoiceAudioActive(active: boolean): void {
    if (this.voiceAudioActive === active) return;
    this.voiceAudioActive = active;
    this.onVoiceAudioActiveChange?.(active);
  }

  public setVictoryApproachLocked(locked: boolean): void {
    this.victoryApproachLocked = locked;
  }

  public isVictoryApproachLocked(): boolean {
    return this.victoryApproachLocked;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.voiceMasterGain && this.ctx) {
      this.voiceMasterGain.gain.setTargetAtTime(
        muted ? 0 : VOICE_SHAPING_CONFIG.outputGain * this.channelVolume,
        this.ctx.currentTime,
        0.025
      );
    }
    if (muted) {
      this.interruptActivePlayback();
    } else if (this.currentAudio) {
      this.currentAudio.muted = false;
    }
  }

  public setVolume(volume: number): void {
    this.channelVolume = Math.max(0, Math.min(1, volume));
    if (this.voiceMasterGain && this.ctx && !this.muted) {
      this.voiceMasterGain.gain.setTargetAtTime(
        VOICE_SHAPING_CONFIG.outputGain * this.channelVolume,
        this.ctx.currentTime,
        0.025
      );
    }
    if (this.currentAudio) {
      this.currentAudio.volume = Math.max(0, Math.min(1, 0.94 * this.channelVolume));
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public isSpeaking(): boolean {
    return this.activeDialogue !== null;
  }

  public getActiveDialogue(): ActiveDialogueState | null {
    return this.activeDialogue;
  }

  private stopActivePlaybackNodes(): void {
    if (this.currentBufferSource) {
      try {
        this.currentBufferSource.onended = null;
        this.currentBufferSource.stop();
        this.currentBufferSource.disconnect();
      } catch {
        // ignore already stopped
      }
      this.currentBufferSource = null;
    }
    if (this.currentAudio) {
      try {
        this.currentAudio.onended = null;
        this.currentAudio.onerror = null;
        this.currentAudio.pause();
        this.currentAudio.currentTime = 0;
      } catch {
        // ignore
      }
      this.currentAudio = null;
    }
  }

  private interruptActivePlayback(): void {
    this.stopActivePlaybackNodes();
    this.setVoiceAudioActive(false);
    this.clearActive();
  }

  public stop(): void {
    this.victoryApproachLocked = false;
    this.interruptActivePlayback();
  }

  private clearActive(): void {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.activeDialogue !== null) {
      this.activeDialogue = null;
      this.onDialogueChange?.(null);
    }
  }

  private normalizeEvent(event: RiderVoiceEvent): RiderVoiceEvent {
    return event === 'highJump' ? 'jumpHigh' : event;
  }

  private pickLineForEvent(event: RiderVoiceEvent): RiderVoiceLine | null {
    const normalized = this.normalizeEvent(event);
    if (normalized === 'launchImpatient') {
      const voice20 = RIDER_DIALOGUE_CATALOG.find((l) => l.id === 'voice_20');
      if (voice20) {
        return {
          ...voice20,
          event: 'launchImpatient',
          text: 'چرا وایسادی حاجی؟ گاز بده!',
        };
      }
    }
    const candidates = RIDER_DIALOGUE_CATALOG.filter((l) => l.event === normalized);
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];

    const lastId = this.lastLineIdByEvent.get(normalized);
    const filtered = candidates.filter((l) => l.id !== lastId);
    const pool = filtered.length > 0 ? filtered : candidates;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    this.lastLineIdByEvent.set(normalized, chosen.id);
    return chosen;
  }

  /** Shows a custom non-cutoff rider dialogue bubble (with optional voice-duck window) */
  public triggerBannerLine(event: RiderVoiceEvent, text: string, durationMs = 3400): void {
    this.interruptActivePlayback();
    this.activeDialogue = {
      id: `${event}_banner`,
      event,
      text,
    };
    this.onDialogueChange?.(this.activeDialogue);
    this.setVoiceAudioActive(true);
    if (this.hideTimer !== null) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      this.setVoiceAudioActive(false);
      if (this.activeDialogue?.id === `${event}_banner`) {
        this.clearActive();
      }
    }, durationMs);
  }

  private playDecodedBuffer(line: RiderVoiceLine, buffer: AudioBuffer, finishPlayback: () => void): boolean {
    if (!this.ctx || !this.voiceBusInput || this.destroyed || this.muted) return false;
    try {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = VOICE_SHAPING_CONFIG.playbackRate;
      src.connect(this.voiceBusInput);
      src.onended = () => {
        if (this.currentBufferSource === src) {
          this.currentBufferSource = null;
        }
        try {
          src.disconnect();
        } catch {
          // ignore
        }
        finishPlayback();
      };
      this.currentBufferSource = src;
      src.start(0);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Attempts to trigger a voice line for the given gameplay event.
   * Returns the selected line if played, or `null` if suppressed by cooldown / active speech / mute / victory lock.
   */
  public trigger(event: RiderVoiceEvent): RiderVoiceLine | null {
    const normalized = this.normalizeEvent(event);
    const now = this.nowFn();

    // Once finish approach begins (or victory shout is speaking), NEVER allow any other event to override it!
    if ((this.victoryApproachLocked || this.activeDialogue?.event === 'victory') && normalized !== 'victory') {
      return null;
    }
    // Never interrupt or restart an active victory shout
    if (normalized === 'victory' && this.activeDialogue?.event === 'victory') {
      return null;
    }

      const isPriority =
      normalized === 'crash' ||
      normalized === 'launch' ||
      normalized === 'launchImpatient' ||
      normalized === 'victory';
    const isJumpEscalation =
      normalized === 'jumpExtreme' &&
      this.activeDialogue !== null &&
      (this.activeDialogue.event === 'jumpSmall' ||
        this.activeDialogue.event === 'highSpeed' ||
        this.activeDialogue.event === 'wheelie');

    // Never overlap two lines (except priority crash/launch/victory or extreme jump escalation)
    if (this.activeDialogue !== null) {
      if ((!isPriority && !isJumpEscalation) || this.activeDialogue.event === normalized) {
        return null;
      }
      this.interruptActivePlayback();
    }

    // Cooldown checks
    const lastEv = this.lastEventPlayMs.get(normalized) ?? -Infinity;
    if (!isPriority && !isJumpEscalation && now - this.lastGlobalPlayMs < GLOBAL_COOLDOWN_MS) {
      return null;
    }
    if (now - lastEv < EVENT_COOLDOWN_MS[normalized]) {
      return null;
    }

    const line = this.pickLineForEvent(normalized);
    if (!line) return null;

    this.lastGlobalPlayMs = now;
    this.lastEventPlayMs.set(normalized, now);

    if (this.muted) {
      return null;
    }

    this.activeDialogue = {
      id: line.id,
      event: line.event,
      text: line.text,
    };
    this.onDialogueChange?.(this.activeDialogue);

    // Account for slower deeper playbackRate (~1.20x longer duration) without premature length caps
    const rateScale = 1 / VOICE_SHAPING_CONFIG.playbackRate;
    const estimatedDurationMs = Math.round(
      Math.max(2400, 1450 + line.text.length * 64) * rateScale
    );

    if (!this.disableAudioPlayback) {
      this.unlock();
      this.setVoiceAudioActive(true);

      const expectedId = line.id;
      let playbackFinished = false;

      const onPlaybackEndedNaturally = () => {
        if (playbackFinished || this.activeDialogue?.id !== expectedId) return;
        playbackFinished = true;
        this.currentAudio = null;
        // Release music ducking immediately at natural clip completion!
        this.setVoiceAudioActive(false);
        if (this.hideTimer !== null) clearTimeout(this.hideTimer);
        this.hideTimer = setTimeout(() => {
          if (this.activeDialogue?.id === expectedId) {
            this.clearActive();
          }
        }, 320);
      };

      const cachedBuffer = this.bufferCache.get(line.id);
      if (cachedBuffer && this.playDecodedBuffer(line, cachedBuffer, onPlaybackEndedNaturally)) {
        const bufferDurationMs = Math.ceil(
          (cachedBuffer.duration / VOICE_SHAPING_CONFIG.playbackRate) * 1000
        );
        if (this.hideTimer !== null) clearTimeout(this.hideTimer);
        // Generous safety watchdog strictly beyond natural buffer duration (never cuts off speech)
        this.hideTimer = setTimeout(() => {
          if (this.activeDialogue?.id === expectedId) {
            this.interruptActivePlayback();
          }
        }, bufferDurationMs + 3500);
        return line;
      }

      if (this.ctx) {
        this.decodeClipAsync(line);
      }

      let audio = this.audioPool.get(line.id);
      if (!audio) {
        audio = new Audio(line.src);
        audio.preload = 'auto';
        audio.volume = Math.max(0, Math.min(1, 0.94 * this.channelVolume));
        this.audioPool.set(line.id, audio);
      }

      this.currentAudio = audio;
      audio.volume = Math.max(0, Math.min(1, 0.94 * this.channelVolume));
      audio.muted = this.muted;
      applyUnpreservedPitchRate(audio, VOICE_SHAPING_CONFIG.playbackRate);
      try {
        audio.currentTime = 0;
      } catch {
        // ignore seek error before metadata load
      }

      audio.onended = onPlaybackEndedNaturally;
      audio.onerror = () => {
        if (this.activeDialogue?.id === expectedId) {
          this.currentAudio = null;
          this.setVoiceAudioActive(false);
        }
      };

      const scheduleSafeFallbackWatchdog = (delayMs: number) => {
        if (this.hideTimer !== null) clearTimeout(this.hideTimer);
        this.hideTimer = setTimeout(() => {
          if (this.activeDialogue?.id !== expectedId) return;
          // NEVER kill an active HTMLAudioElement while it is still playing!
          if (this.currentAudio === audio && !audio.paused && !audio.ended) {
            const remainingSec =
              Number.isFinite(audio.duration) && audio.duration > audio.currentTime
                ? (audio.duration - audio.currentTime) / VOICE_SHAPING_CONFIG.playbackRate
                : 1.5;
            scheduleSafeFallbackWatchdog(Math.max(1200, Math.ceil(remainingSec * 1000) + 1200));
            return;
          }
          this.interruptActivePlayback();
        }, delayMs);
      };

      scheduleSafeFallbackWatchdog(Math.max(estimatedDurationMs + 3500, 8000));

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // Autoplay policy blocked before gesture — allow caption fallback timer to clear cleanly
          this.setVoiceAudioActive(false);
          scheduleSafeFallbackWatchdog(estimatedDurationMs);
        });
      }
    } else {
      this.setVoiceAudioActive(true);
      if (this.hideTimer !== null) clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => {
        if (this.activeDialogue?.id === line.id) {
          this.setVoiceAudioActive(false);
          this.clearActive();
        }
      }, estimatedDurationMs);
    }

    return line;
  }

  public destroy(): void {
    this.destroyed = true;
    this.stop();
    this.audioPool.clear();
    this.bufferCache.clear();
    this.decodingInFlight.clear();
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {
        // ignore teardown errors
      }
      this.ctx = null;
    }
    this.voiceBusInput = null;
    this.voiceMasterGain = null;
  }
}
