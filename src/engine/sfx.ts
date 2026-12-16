import { EngineAudioProfile, HONDA_CG125_AUDIO_PROFILE } from './engineProfiles';

/**
 * Pure Web Audio API procedural sound-effects & modular motorcycle engine synthesizer.
 * Zero external dependencies:
 * - Warm single-cylinder 4-stroke Honda CG 125 engine profile (swappable via `setProfile`)
 * - Crisp, visceral bone-crack crunch layered with heavy body thud and metallic bike scrape on crash
 * - Subtle suspension compression thud on hard landings
 * - Gravel tire skid noise on heavy braking while grounded and moving
 */
export class SoundEffectsEngine {
  private profile: EngineAudioProfile = HONDA_CG125_AUDIO_PROFILE;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private mainOsc: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private subGainNode: GainNode | null = null;
  private gritOsc: OscillatorNode | null = null;
  private gritGainNode: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private pulseLfo: OscillatorNode | null = null;
  private pulseDepth: GainNode | null = null;

  // Continuous gravel brake-skid voice
  private skidSource: AudioBufferSourceNode | null = null;
  private skidFilter: BiquadFilterNode | null = null;
  private skidGain: GainNode | null = null;

  // Pre-generated white noise buffer reused for transients & continuous skid
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private channelVolume = 1.0;
  private engineGainScale = 1.0;
  private engineActive = false;
  private smoothedRpm = 0.08;
  private prevThrottle = 0;
  private decelPopCooldown = 0;

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      try {
        const ctx = new AudioCtx();
        this.ctx = ctx;

        // Shared 1.5s white noise buffer
        const sampleCount = Math.floor(ctx.sampleRate * 1.5);
        const buf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < sampleCount; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        this.noiseBuffer = buf;

        const p = this.profile;

        this.masterGain = ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : p.masterScale * this.channelVolume;
        this.masterGain.connect(ctx.destination);

        // --- Modular Motorcycle Engine Synth (defaults to classic Honda CG 125) ---
        this.engineFilter = ctx.createBiquadFilter();
        this.engineFilter.type = 'lowpass';
        this.engineFilter.frequency.value = p.filterIdleHz + 80;
        this.engineFilter.Q.value = p.filterQ;

        this.engineGain = ctx.createGain();
        this.engineGain.gain.value = 0;

        this.mainOsc = ctx.createOscillator();
        this.mainOsc.type = p.mainWaveform;
        this.mainOsc.frequency.value = p.idleHz + 4;

        this.subOsc = ctx.createOscillator();
        this.subOsc.type = p.subWaveform;
        this.subOsc.frequency.value = (p.idleHz + 4) * p.subRatio;
        const subGain = ctx.createGain();
        subGain.gain.value = p.subMix;
        this.subGainNode = subGain;

        this.gritOsc = ctx.createOscillator();
        this.gritOsc.type = p.gritWaveform;
        this.gritOsc.frequency.value = (p.idleHz + 4) * p.gritRatio;
        const gritGain = ctx.createGain();
        gritGain.gain.value = p.gritMix;
        this.gritGainNode = gritGain;

        this.pulseLfo = ctx.createOscillator();
        this.pulseLfo.type = 'sine';
        this.pulseLfo.frequency.value = p.lfoIdleHz + 1;
        this.pulseDepth = ctx.createGain();
        this.pulseDepth.gain.value = p.lfoDepth;

        this.mainOsc.connect(this.engineFilter);
        this.subOsc.connect(subGain);
        subGain.connect(this.engineFilter);
        this.gritOsc.connect(gritGain);
        gritGain.connect(this.engineFilter);

        this.engineFilter.connect(this.engineGain);
        this.pulseLfo.connect(this.pulseDepth);
        this.pulseDepth.connect(this.engineGain.gain);
        this.engineGain.connect(this.masterGain);

        this.mainOsc.start();
        this.subOsc.start();
        this.gritOsc.start();
        this.pulseLfo.start();

        // --- Continuous Gravel Brake-Skid Layer ---
        this.skidSource = ctx.createBufferSource();
        this.skidSource.buffer = buf;
        this.skidSource.loop = true;

        this.skidFilter = ctx.createBiquadFilter();
        this.skidFilter.type = 'bandpass';
        this.skidFilter.frequency.value = 1350;
        this.skidFilter.Q.value = 1.4;

        this.skidGain = ctx.createGain();
        this.skidGain.gain.value = 0;

        this.skidSource.connect(this.skidFilter);
        this.skidFilter.connect(this.skidGain);
        this.skidGain.connect(this.masterGain);
        this.skidSource.start();
      } catch {
        this.ctx = null;
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public setProfile(next: EngineAudioProfile): void {
    this.profile = next;
    if (this.ctx) {
      const now = this.ctx.currentTime;
      if (this.mainOsc) this.mainOsc.type = next.mainWaveform;
      if (this.subOsc) this.subOsc.type = next.subWaveform;
      if (this.gritOsc) this.gritOsc.type = next.gritWaveform;
      if (this.subGainNode) this.subGainNode.gain.setTargetAtTime(next.subMix, now, 0.04);
      if (this.gritGainNode) this.gritGainNode.gain.setTargetAtTime(next.gritMix, now, 0.04);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(next.filterQ, now, 0.04);
      if (this.pulseDepth) this.pulseDepth.gain.setTargetAtTime(next.lfoDepth, now, 0.04);
      if (this.masterGain && !this.muted) {
        this.masterGain.gain.setTargetAtTime(next.masterScale * this.channelVolume, now, 0.04);
      }
    }
  }

  public getProfile(): EngineAudioProfile {
    return this.profile;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : this.profile.masterScale * this.channelVolume,
        this.ctx.currentTime,
        0.03
      );
    }
  }

  public setVolume(volume: number): void {
    this.channelVolume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(
        this.profile.masterScale * this.channelVolume,
        this.ctx.currentTime,
        0.03
      );
    }
  }

  public setEngineGainScale(scale: number): void {
    this.engineGainScale = Math.max(0.1, Math.min(1.2, scale));
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setEngineActive(active: boolean): void {
    this.engineActive = active;
    if (!active && this.ctx) {
      if (this.engineGain) {
        this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06);
      }
      if (this.skidGain) {
        this.skidGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      }
    }
  }

  public updateEngine(
    wheelSpeedRatio: number,
    throttle: number,
    brake: number,
    brakingSkidIntensity: number,
    dt: number
  ): void {
    if (!this.ctx || !this.engineGain || !this.mainOsc || !this.subOsc || !this.gritOsc || !this.engineFilter || !this.pulseLfo) {
      return;
    }

    const now = this.ctx.currentTime;
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.decelPopCooldown = Math.max(0, this.decelPopCooldown - safeDt);

    if (!this.engineActive) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.06);
      this.skidGain?.gain.setTargetAtTime(0, now, 0.04);
      this.prevThrottle = throttle;
      return;
    }

    const p = this.profile;

    // Subtle deceleration exhaust pop when snapping off throttle at speed
    if (
      p.decelPopEnabled &&
      !this.muted &&
      this.prevThrottle > 0.5 &&
      throttle < 0.1 &&
      wheelSpeedRatio > 0.28 &&
      this.decelPopCooldown <= 0
    ) {
      this.playExhaustPop(0.35 + wheelSpeedRatio * 0.4);
      this.decelPopCooldown = 0.55;
    }
    this.prevThrottle = throttle;

    const targetRpm = Math.min(
      1,
      Math.max(0.08, wheelSpeedRatio * 0.78 + throttle * 0.34 - brake * 0.12)
    );
    this.smoothedRpm += (targetRpm - this.smoothedRpm) * Math.min(1, safeDt * 9);

    const fundamental = p.idleHz + this.smoothedRpm * (p.redlineHz - p.idleHz);
    const filterCutoff =
      p.filterIdleHz +
      this.smoothedRpm * (p.filterRedlineHz - p.filterIdleHz) +
      throttle * p.filterThrottleBoostHz;
    const gainLevel =
      (p.idleGain + throttle * p.throttleGain + this.smoothedRpm * p.rpmGain) *
      this.engineGainScale;

    this.mainOsc.frequency.setTargetAtTime(fundamental, now, 0.03);
    this.subOsc.frequency.setTargetAtTime(fundamental * p.subRatio, now, 0.03);
    this.gritOsc.frequency.setTargetAtTime(fundamental * p.gritRatio, now, 0.03);
    this.engineFilter.frequency.setTargetAtTime(filterCutoff, now, 0.04);
    this.pulseLfo.frequency.setTargetAtTime(
      p.lfoIdleHz + this.smoothedRpm * (p.lfoRedlineHz - p.lfoIdleHz),
      now,
      0.04
    );
    this.engineGain.gain.setTargetAtTime(gainLevel, now, 0.04);

    // Subtle gravel tire skid layer on heavy braking
    if (this.skidGain && this.skidFilter) {
      const skidVol = Math.max(0, Math.min(1, brakingSkidIntensity)) * 0.16;
      this.skidGain.gain.setTargetAtTime(skidVol, now, 0.03);
      this.skidFilter.frequency.setTargetAtTime(
        1050 + brakingSkidIntensity * 850 + wheelSpeedRatio * 420,
        now,
        0.04
      );
    }
  }

  private playExhaustPop(intensity: number): void {
    if (!this.ctx || !this.masterGain || this.muted || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const p = this.profile;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(p.decelPopBaseHz + Math.random() * 40, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.075);

    gain.gain.setValueAtTime(p.decelPopGain * intensity, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  /** Subtle hydraulic suspension compression thud on hard landings */
  public playLandingThud(intensity: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.15, Math.min(1, intensity));

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(108 + clamped * 44, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.16);

    gain.gain.setValueAtTime(0.24 * clamped, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);

    // Soft dusty gravel crunch accent
    if (this.noiseBuffer) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 520 + clamped * 320;
      filter.Q.value = 1.2;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.12 * clamped, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now, Math.random() * 0.4, 0.12);
    }
  }

  /**
   * Crisp, visceral bone-crack crunch layered with heavy body thud and metallic bike scrape.
   * Fires immediately on crash impact (before the rider's crash voice line).
   */
  public playCrash(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Heavy body impact thud (deep chest-hitting low-end drop)
    const bodyOsc = this.ctx.createOscillator();
    const bodyGain = this.ctx.createGain();
    bodyOsc.type = 'sine';
    bodyOsc.frequency.setValueAtTime(128, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(28, now + 0.24);
    bodyGain.gain.setValueAtTime(0.46, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    bodyOsc.connect(bodyGain);
    bodyGain.connect(this.masterGain);
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.27);

    // 2. Crisp visceral multi-transient bone-crack crunch (3 micro-staggered brittle snaps!)
    if (this.noiseBuffer) {
      const snapOffsets = [0.008, 0.042, 0.078];
      const snapFreqs = [1750, 2650, 1420];
      const snapGains = [0.68, 0.56, 0.44];

      for (let i = 0; i < snapOffsets.length; i++) {
        const t = now + snapOffsets[i];
        const snapSrc = this.ctx.createBufferSource();
        snapSrc.buffer = this.noiseBuffer;

        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(snapFreqs[i], t);
        bp.frequency.exponentialRampToValueAtTime(snapFreqs[i] * 0.52, t + 0.048);
        bp.Q.value = 3.6;

        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 720;

        const sGain = this.ctx.createGain();
        sGain.gain.setValueAtTime(0.001, t);
        sGain.gain.linearRampToValueAtTime(snapGains[i], t + 0.004);
        sGain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

        snapSrc.connect(bp);
        bp.connect(hp);
        hp.connect(sGain);
        sGain.connect(this.masterGain);
        snapSrc.start(t, (i * 0.27) % 1.0, 0.065);
      }

      // 3. Dry brittle wood/bone mid-snap resonant pop
      const crackPop = this.ctx.createOscillator();
      const crackPopGain = this.ctx.createGain();
      crackPop.type = 'sawtooth';
      crackPop.frequency.setValueAtTime(420, now + 0.015);
      crackPop.frequency.exponentialRampToValueAtTime(115, now + 0.075);
      crackPopGain.gain.setValueAtTime(0.26, now + 0.015);
      crackPopGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      crackPop.connect(crackPopGain);
      crackPopGain.connect(this.masterGain);
      crackPop.start(now + 0.015);
      crackPop.stop(now + 0.085);

      // 4. Metallic Honda chassis/chrome scrape sliding across cracked asphalt
      const scrapeSrc = this.ctx.createBufferSource();
      scrapeSrc.buffer = this.noiseBuffer;
      const scrapeBp = this.ctx.createBiquadFilter();
      scrapeBp.type = 'bandpass';
      scrapeBp.frequency.setValueAtTime(2150, now + 0.05);
      scrapeBp.frequency.exponentialRampToValueAtTime(760, now + 0.62);
      scrapeBp.Q.value = 2.8;

      const scrapeGain = this.ctx.createGain();
      scrapeGain.gain.setValueAtTime(0.001, now + 0.04);
      scrapeGain.gain.linearRampToValueAtTime(0.32, now + 0.09);
      scrapeGain.gain.exponentialRampToValueAtTime(0.001, now + 0.66);

      scrapeSrc.connect(scrapeBp);
      scrapeBp.connect(scrapeGain);
      scrapeGain.connect(this.masterGain);
      scrapeSrc.start(now + 0.04, 0.15, 0.65);

      // Subtle metallic clang overtones (exhaust/fender hit)
      const clangFreqs = [690, 1140];
      for (const freq of clangFreqs) {
        const ring = this.ctx.createOscillator();
        const rGain = this.ctx.createGain();
        ring.type = 'triangle';
        ring.frequency.setValueAtTime(freq, now + 0.02);
        ring.frequency.exponentialRampToValueAtTime(freq * 0.86, now + 0.28);
        rGain.gain.setValueAtTime(0.11, now + 0.02);
        rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.29);
        ring.connect(rGain);
        rGain.connect(this.masterGain);
        ring.start(now + 0.02);
        ring.stop(now + 0.3);
      }
    }
  }

  /** Crisp metallic gold coin chime with rising pitch on rapid collection streaks */
  public playCoinChime(streak = 1): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const semitoneBoost = Math.min(9, Math.max(0, streak - 1));
    const pitchMult = Math.pow(2, semitoneBoost / 12);
    const f1 = 1046.5 * pitchMult; // C6 upward
    const f2 = 1567.98 * pitchMult; // G6 shimmer

    const osc1 = this.ctx.createOscillator();
    const g1 = this.ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(f1, now);
    osc1.frequency.setValueAtTime(f2, now + 0.045);
    g1.gain.setValueAtTime(0.001, now);
    g1.gain.linearRampToValueAtTime(0.18, now + 0.008);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc1.connect(g1);
    g1.connect(this.masterGain);
    osc1.start(now);
    osc1.stop(now + 0.26);

    // Metallic sparkle harmonic
    const osc2 = this.ctx.createOscillator();
    const g2 = this.ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(f2 * 1.5, now + 0.035);
    g2.gain.setValueAtTime(0.08, now + 0.035);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    osc2.connect(g2);
    g2.connect(this.masterGain);
    osc2.start(now + 0.035);
    osc2.stop(now + 0.2);
  }

  /** Satisfying fuel jerrycan refill: warm glug-glug + bright mechanical tank-cap latch chime */
  public playFuelRefill(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const glugFreqs = [220, 290, 380];
    glugFreqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.065;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 1.48, t + 0.055);
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.068);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.075);
    });

    const chime = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    chime.type = 'triangle';
    chime.frequency.setValueAtTime(659.25, now + 0.18);
    chime.frequency.setValueAtTime(880, now + 0.25);
    cg.gain.setValueAtTime(0.14, now + 0.18);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
    chime.connect(cg);
    cg.connect(this.masterGain);
    chime.start(now + 0.18);
    chime.stop(now + 0.46);
  }

  /** Mechanical ratchet wrench clicks + bright restoration chime for mid-track repair toolbox */
  public playRepairWrench(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // 3 quick metallic socket-wrench ratchet clicks
    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.055;
      const click = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      click.type = 'square';
      click.frequency.setValueAtTime(1450 + i * 180, t);
      click.frequency.exponentialRampToValueAtTime(540, t + 0.028);
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
      click.connect(g);
      g.connect(this.masterGain);
      click.start(t);
      click.stop(t + 0.04);
    }
    // Restored chord
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + 0.18 + i * 0.04;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.28);
    });
  }

  /** Clean upbeat two-tone checkpoint gate chime */
  public playCheckpointChime(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [587.33, 880.0, 1174.66];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.07;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  /** Realistic Honda CG 125 coughing & sputtering stall when tank hits 0% fuel */
  public playFuelSputter(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const coughOffsets = [0, 0.16, 0.36, 0.62];
    coughOffsets.forEach((off, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + off;
      const osc = this.ctx.createOscillator();
      const flt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      const baseHz = 82 - idx * 12;
      osc.frequency.setValueAtTime(baseHz, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(26, baseHz * 0.55), t + 0.13);
      flt.type = 'lowpass';
      flt.frequency.value = 340 - idx * 45;
      g.gain.setValueAtTime(0.24 * (1 - idx * 0.18), t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(flt);
      flt.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  public playFinishChime(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.085);
      gain.gain.setValueAtTime(0.16, now + idx * 0.085);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.085 + 0.38);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + idx * 0.085);
      osc.stop(now + idx * 0.085 + 0.4);
    });
  }

  /** Heavy arcade metallic slam-down thud synced to Victory / Defeat overlay impact frame */
  public playPanelSlamImpact(isVictory: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Sub-bass heavy plate slam thud
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(isVictory ? 118 : 96, now);
    subOsc.frequency.exponentialRampToValueAtTime(28, now + 0.22);
    subGain.gain.setValueAtTime(0.42, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    subOsc.connect(subGain);
    subGain.connect(this.masterGain);
    subOsc.start(now);
    subOsc.stop(now + 0.25);

    // 2. Crisp steel anvil/chassis lock punch
    const clank = this.ctx.createOscillator();
    const clankGain = this.ctx.createGain();
    clank.type = 'triangle';
    clank.frequency.setValueAtTime(isVictory ? 540 : 380, now);
    clank.frequency.exponentialRampToValueAtTime(isVictory ? 210 : 140, now + 0.11);
    clankGain.gain.setValueAtTime(0.18, now);
    clankGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    clank.connect(clankGain);
    clankGain.connect(this.masterGain);
    clank.start(now);
    clank.stop(now + 0.13);

    // 3. Dust impact burst
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(980, now);
      lp.frequency.exponentialRampToValueAtTime(220, now + 0.14);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.24, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.08, 0.16);
    }
  }

  /** Crisp subtle UI click for Garage buttons & tabs */
  public playUiClick(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.035);
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  /** Crisp cash/wrench mechanical upgrade confirmation */
  public playWrenchUpgrade(): void {
    this.playRepairWrench();
  }

  /** Short dull error buzz when insufficient coins */
  public playErrorBuzz(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.linearRampToValueAtTime(105, now + 0.16);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  /** Playful CG 125 throttle blip when tapping the hero bike in the Garage */
  public playThrottleBlip(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const p = this.profile;
    const osc = this.ctx.createOscillator();
    const flt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(p.idleHz * 1.15, now);
    osc.frequency.exponentialRampToValueAtTime(p.redlineHz * 0.78, now + 0.14);
    osc.frequency.exponentialRampToValueAtTime(p.idleHz * 1.05, now + 0.42);

    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(340, now);
    flt.frequency.exponentialRampToValueAtTime(1180, now + 0.14);
    flt.frequency.exponentialRampToValueAtTime(280, now + 0.42);
    flt.Q.value = 2.4;

    g.gain.setValueAtTime(0.02, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.44);

    osc.connect(flt);
    flt.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.45);
  }

  /** Punchy Honda CG 125 kick-start crank + rev-up when leaving the Garage */
  public playKickstartRev(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const p = this.profile;

    // Mechanical kickstart spring crank
    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.042;
      const click = this.ctx.createOscillator();
      const cg = this.ctx.createGain();
      click.type = 'square';
      click.frequency.setValueAtTime(760 - i * 110, t);
      cg.gain.setValueAtTime(0.11, t);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.032);
      click.connect(cg);
      cg.connect(this.masterGain);
      click.start(t);
      click.stop(t + 0.036);
    }

    // Engine roar catching cleanly
    const osc = this.ctx.createOscillator();
    const flt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(p.idleHz, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(p.redlineHz * 0.88, now + 0.42);
    osc.frequency.exponentialRampToValueAtTime(p.idleHz * 1.45, now + 0.78);

    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(280, now + 0.09);
    flt.frequency.exponentialRampToValueAtTime(1420, now + 0.42);
    flt.frequency.exponentialRampToValueAtTime(620, now + 0.78);
    flt.Q.value = 2.6;

    g.gain.setValueAtTime(0.01, now + 0.09);
    g.gain.linearRampToValueAtTime(0.28, now + 0.22);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.82);

    osc.connect(flt);
    flt.connect(g);
    g.connect(this.masterGain);
    osc.start(now + 0.09);
    osc.stop(now + 0.85);
  }

  /** Crisp urgency countdown tick at 3, 2, 1 */
  public playCountdownBeep(count: 3 | 2 | 1): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const freq = count === 1 ? 987.77 : count === 2 ? 739.99 : 587.33;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = count === 1 ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(count === 1 ? 0.22 : 0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (count === 1 ? 0.22 : 0.14));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  /** Upbeat start-line launch chime when rider hits Gas in time */
  public playLaunchWhistleChime(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [659.25, 987.77, 1318.51];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.045;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  /** Comedic engine sputter & metallic ignition shutoff clunk on 3s launch timeout */
  public playStallTimeout(): void {
    this.playFuelSputter();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime + 0.56;
    const clunk = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    clunk.type = 'triangle';
    clunk.frequency.setValueAtTime(280, now);
    clunk.frequency.exponentialRampToValueAtTime(75, now + 0.12);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    clunk.connect(g);
    g.connect(this.masterGain);
    clunk.start(now);
    clunk.stop(now + 0.15);
  }

  public destroy(): void {
    try {
      this.mainOsc?.stop();
      this.subOsc?.stop();
      this.gritOsc?.stop();
      this.pulseLfo?.stop();
      this.skidSource?.stop();
      this.ctx?.close();
    } catch {
      // ignore audio teardown errors
    }
    this.ctx = null;
    this.masterGain = null;
    this.engineGain = null;
    this.skidGain = null;
    this.noiseBuffer = null;
  }
}
