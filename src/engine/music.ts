export type MusicTrackId = 'lobby' | 'cruise' | 'intense' | 'victory';

export interface AudioChannelVolumes {
  music: number; // 0..1
  sfx: number; // 0..1
  voice: number; // 0..1
}

export const MUSIC_TRACK_URLS: Readonly<Record<MusicTrackId, string>> = {
  lobby: '/assets/audio/music_lobby.mp3',
  cruise: '/assets/audio/music_gameplay_cruise.mp3',
  intense: '/assets/audio/music_gameplay_intense.mp3',
  victory: '/assets/audio/music_victory.mp3',
};

export interface GameplayMusicContext {
  gameState: 'title' | 'playing' | 'paused' | 'gameover';
  finished: boolean;
  crashed: boolean;
  outOfFuel: boolean;
  distanceMeters: number;
  speedKmh: number;
  wheelieTime: number;
}

/**
 * Pure deterministic selector deciding which of the 4 offline retro 1980s Iranian ("Dahe Shasti")
 * tracks should play right now:
 * - Title / Paused -> Track A (`lobby`)
 * - Stage Clear / Finished -> Track D (`victory`)
 * - Active gameplay second half (>145m), high speed (>72 km/h), or sustained wheelie (>1.35s) -> Track C (`intense`)
 * - Standard cruising / launch / rolling hills -> Track B (`cruise`)
 */
export function selectDesiredMusicTrack(ctx: GameplayMusicContext): MusicTrackId {
  if (ctx.finished) return 'victory';
  if (ctx.gameState === 'title' || ctx.gameState === 'paused') return 'lobby';
  if (ctx.crashed || ctx.outOfFuel) return 'cruise';
  if (ctx.distanceMeters >= 145 || ctx.speedKmh >= 72 || ctx.wheelieTime >= 1.35) {
    return 'intense';
  }
  return 'cruise';
}

interface PlayingDeck {
  trackId: MusicTrackId;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export interface MusicManagerOptions {
  disableAudioPlayback?: boolean;
  initialMusicVolume?: number;
}

/**
 * Web Audio dynamic music director for the 4 offline bundled retro 1980s Iranian tracks:
 * - Zero runtime AI/API calls; decodes static MP3 assets once into AudioBuffers for gapless looping
 * - Smooth crossfades between Track A (lobby/pause), Track B (cruise), Track C (intense), Track D (victory)
 * - Automatic smooth ducking during Persian rider voice dialogues and heavy crashes
 * - Independent volume channels ready for future Settings sliders
 * - Single-stream clean reset on Retry so tracks NEVER overlap or double-play
 */
export class MusicManager {
  private readonly disableAudioPlayback: boolean;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private duckGain: GainNode | null = null;

  private bufferCache = new Map<MusicTrackId, AudioBuffer>();
  private loadingInFlight = new Map<MusicTrackId, Promise<AudioBuffer | null>>();

  private activeDeck: PlayingDeck | null = null;
  private fadingOutDecks: PlayingDeck[] = [];

  private currentTrackId: MusicTrackId | null = null;
  private desiredTrackId: MusicTrackId = 'lobby';
  private muted = false;
  private unlocked = false;
  private destroyed = false;

  // Independent volume channels (music applies directly here; sfx/voice synced via App)
  private volumes: AudioChannelVolumes;

  // Ducking reasons (e.g., 'voice' while Persian dialogue plays, 'crash' brief dip on impact)
  private duckReasons = new Map<string, number>();
  private crashDuckTimer: ReturnType<typeof setTimeout> | null = null;
  private requestSerial = 0;

  constructor(options: MusicManagerOptions = {}) {
    this.disableAudioPlayback =
      options.disableAudioPlayback ?? (typeof window === 'undefined');
    this.volumes = {
      music: options.initialMusicVolume ?? 0.42,
      sfx: 1.0,
      voice: 1.0,
    };
  }

  public getDesiredTrack(): MusicTrackId {
    return this.desiredTrackId;
  }

  public getCurrentTrack(): MusicTrackId | null {
    return this.currentTrackId;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolumes(): Readonly<AudioChannelVolumes> {
    return { ...this.volumes };
  }

  public getEffectiveDuckFactor(): number {
    let factor = 1.0;
    this.duckReasons.forEach((v) => {
      if (v < factor) factor = v;
    });
    return factor;
  }

  public setChannelVolume(channel: keyof AudioChannelVolumes, value: number): void {
    const clamped = Math.max(0, Math.min(1, value));
    this.volumes[channel] = clamped;
    if (channel === 'music') {
      this.applyMasterGain(0.06);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterGain(0.04);
  }

  /** Smoothly ducks music volume for a named reason (e.g. 'voice' -> 0.28x, 'crash' -> 0.20x) */
  public setDucking(reason: string, active: boolean, factor = 0.28): void {
    if (active) {
      this.duckReasons.set(reason, Math.max(0.08, Math.min(1, factor)));
    } else {
      this.duckReasons.delete(reason);
    }
    this.applyDuckGain(active ? 0.08 : 0.28);
  }

  /** Brief timed music dip on heavy crash impact before restoring smoothly */
  public triggerCrashDuck(durationMs = 1500): void {
    this.setDucking('crash', true, 0.2);
    if (this.crashDuckTimer !== null) {
      clearTimeout(this.crashDuckTimer);
    }
    this.crashDuckTimer = setTimeout(() => {
      this.crashDuckTimer = null;
      this.setDucking('crash', false);
    }, durationMs);
  }

  private applyMasterGain(timeConstant: number): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted ? 0 : this.volumes.music;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, timeConstant);
  }

  private applyDuckGain(timeConstant: number): void {
    if (!this.ctx || !this.duckGain) return;
    this.duckGain.gain.setTargetAtTime(
      this.getEffectiveDuckFactor(),
      this.ctx.currentTime,
      timeConstant
    );
  }

  /** Unlocks Web Audio immediately on first touch / tap / keypress and starts desired track */
  public unlock(): void {
    if (this.disableAudioPlayback || this.destroyed || typeof window === 'undefined') {
      this.unlocked = true;
      return;
    }

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      try {
        const ctx = new AudioCtx();
        this.ctx = ctx;

        this.duckGain = ctx.createGain();
        this.duckGain.gain.value = this.getEffectiveDuckFactor();

        this.masterGain = ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : this.volumes.music;

        this.duckGain.connect(this.masterGain);
        this.masterGain.connect(ctx.destination);
      } catch {
        this.ctx = null;
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    const wasUnlocked = this.unlocked;
    this.unlocked = true;

    // Warm-preload gameplay tracks quietly in background
    if (!wasUnlocked) {
      this.loadTrackBuffer('cruise');
      this.loadTrackBuffer('intense');
      this.loadTrackBuffer('victory');
    }

    if (this.currentTrackId !== this.desiredTrackId || !this.activeDeck) {
      void this.crossfadeTo(this.desiredTrackId, wasUnlocked ? 0.9 : 0.45);
    }
  }

  /** Requests a smooth transition to the target track (debounced if already active) */
  public setTrack(trackId: MusicTrackId, fadeSeconds = 1.05): void {
    this.desiredTrackId = trackId;
    if (this.disableAudioPlayback) {
      this.currentTrackId = trackId;
      return;
    }
    if (!this.unlocked || !this.ctx) {
      return;
    }
    if (this.currentTrackId === trackId && this.activeDeck) {
      return;
    }
    void this.crossfadeTo(trackId, fadeSeconds);
  }

  /**
   * Clean single-stream reset for Retry: stops all active & fading sources immediately,
   * clears crash ducking, and starts the target track cleanly from bar 1 without overlap.
   */
  public resetForRetry(startTrack: MusicTrackId = 'cruise'): void {
    this.requestSerial++;
    if (this.crashDuckTimer !== null) {
      clearTimeout(this.crashDuckTimer);
      this.crashDuckTimer = null;
    }
    this.duckReasons.delete('crash');
    this.applyDuckGain(0.12);

    this.stopAllDecksImmediately();
    this.currentTrackId = null;
    this.desiredTrackId = startTrack;

    if (this.disableAudioPlayback) {
      this.currentTrackId = startTrack;
      return;
    }
    if (this.unlocked && this.ctx) {
      void this.crossfadeTo(startTrack, 0.35);
    }
  }

  private loadTrackBuffer(trackId: MusicTrackId): Promise<AudioBuffer | null> {
    if (!this.ctx || this.destroyed) return Promise.resolve(null);
    const cached = this.bufferCache.get(trackId);
    if (cached) return Promise.resolve(cached);

    const existing = this.loadingInFlight.get(trackId);
    if (existing) return existing;

    const ctx = this.ctx;
    const url = MUSIC_TRACK_URLS[trackId];
    const promise = fetch(url)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((arr) => ctx.decodeAudioData(arr))
      .then((decoded) => {
        if (!this.destroyed) {
          this.bufferCache.set(trackId, decoded);
        }
        this.loadingInFlight.delete(trackId);
        return decoded;
      })
      .catch(() => {
        this.loadingInFlight.delete(trackId);
        return null;
      });

    this.loadingInFlight.set(trackId, promise);
    return promise;
  }

  private async crossfadeTo(trackId: MusicTrackId, fadeSeconds: number): Promise<void> {
    const serial = ++this.requestSerial;
    const buffer = await this.loadTrackBuffer(trackId);
    if (!buffer || this.destroyed || !this.ctx || !this.duckGain) return;
    if (serial !== this.requestSerial || this.desiredTrackId !== trackId) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const fade = Math.max(0.08, fadeSeconds);

    // Fade out current active deck cleanly
    if (this.activeDeck) {
      const oldDeck = this.activeDeck;
      this.activeDeck = null;
      try {
        oldDeck.gain.gain.cancelScheduledValues(now);
        oldDeck.gain.gain.setValueAtTime(oldDeck.gain.gain.value, now);
        oldDeck.gain.gain.linearRampToValueAtTime(0.0001, now + fade);
        oldDeck.source.stop(now + fade + 0.05);
      } catch {
        // ignore already stopped
      }
      this.fadingOutDecks.push(oldDeck);
      oldDeck.source.onended = () => {
        try {
          oldDeck.source.disconnect();
          oldDeck.gain.disconnect();
        } catch {
          // ignore
        }
        const idx = this.fadingOutDecks.indexOf(oldDeck);
        if (idx >= 0) this.fadingOutDecks.splice(idx, 1);
      };
    }

    // Create new gaplessly looping deck
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(1.0, now + fade);

    source.connect(gain);
    gain.connect(this.duckGain);
    source.start(now);

    this.activeDeck = { trackId, source, gain };
    this.currentTrackId = trackId;
  }

  private stopAllDecksImmediately(): void {
    const all: PlayingDeck[] = [];
    if (this.activeDeck) {
      all.push(this.activeDeck);
      this.activeDeck = null;
    }
    while (this.fadingOutDecks.length > 0) {
      const d = this.fadingOutDecks.pop();
      if (d) all.push(d);
    }
    for (const deck of all) {
      try {
        deck.source.onended = null;
        deck.source.stop();
        deck.source.disconnect();
        deck.gain.disconnect();
      } catch {
        // ignore
      }
    }
  }

  public destroy(): void {
    this.destroyed = true;
    this.requestSerial++;
    if (this.crashDuckTimer !== null) {
      clearTimeout(this.crashDuckTimer);
      this.crashDuckTimer = null;
    }
    this.stopAllDecksImmediately();
    this.bufferCache.clear();
    this.loadingInFlight.clear();
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {
        // ignore
      }
      this.ctx = null;
    }
    this.masterGain = null;
    this.duckGain = null;
  }
}
