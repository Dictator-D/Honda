#!/usr/bin/env node
/**
 * Offline Retro Iranian 1980s ("Dahe Shasti") Instrumental Soundtrack Renderer
 * Renders 4 distinct, 100%-instrumental, seamlessly loopable analog-synth + Persian Dastgah
 * tracks mastered with warm dusty cassette coloration into `public/assets/audio/music_*.mp3`.
 * Zero runtime API calls; identical file contract as `scripts/generateMusic.mjs` (Lyria).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SAMPLE_RATE = 44100;
const OUT_DIR = path.resolve(process.cwd(), 'public/assets/audio');

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Deterministic pseudo-random for warm analog noise / snare / hi-hat / tape hiss
function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

function softClip(x, drive = 1.2) {
  return Math.tanh(x * drive) / Math.tanh(drive);
}

/**
 * Generates a rich stereo PCM buffer for a multi-bar seamless loop with:
 * - Warm Juno-style detuned analog synth pads (Persian modal voicings)
 * - Plucked vintage Persian electric guitar / setar-inflected analog lead with microtonal vibrato
 * - Punchy round 80s analog bassline (high-passed cleanly so Honda CG 125 rumble stays clear)
 * - Retro 80s drum machine + Iranian tombak-inspired rhythmic hand percussion
 */
function renderDaheShastiTrack(spec) {
  const {
    bpm,
    bars,
    beatsPerBar = 4,
    subdivisions = 4,
    rootMidi,
    melodyNotes,
    bassNotes,
    chords,
    leadBright = 0.6,
    padLevel = 0.24,
    drumEnergy = 0.7,
    brassStabs = false,
    swing = 0.08,
    seed = 1365,
  } = spec;

  const totalBeats = bars * beatsPerBar;
  const totalSec = (totalBeats * 60) / bpm;
  const numSamples = Math.round(totalSec * SAMPLE_RATE);
  const left = new Float32Array(numSamples);
  const right = new Float32Array(numSamples);
  const rng = createRng(seed);

  const stepSec = 60 / bpm / subdivisions;
  const totalSteps = totalBeats * subdivisions;

  // Helper to wrap index cleanly around the loop so reverb/tails wrap seamlessly!
  const addStereo = (sampleIdx, lVal, rVal) => {
    const idx = ((sampleIdx % numSamples) + numSamples) % numSamples;
    left[idx] += lVal;
    right[idx] += rVal;
  };

  // 1. Warm Analog Sunset Pads (detuned saw + triangle choir through slow LFO)
  const chordStepSamples = Math.floor(numSamples / chords.length);
  for (let c = 0; c < chords.length; c++) {
    const chord = chords[c];
    const startSample = c * chordStepSamples;
    const durSamples = Math.floor(chordStepSamples * 1.15);
    for (let n = 0; n < chord.length; n++) {
      const baseHz = midiToHz(rootMidi + chord[n]);
      const pan = -0.35 + (n / Math.max(1, chord.length - 1)) * 0.7;
      const gL = Math.cos(((pan + 1) * Math.PI) / 4);
      const gR = Math.sin(((pan + 1) * Math.PI) / 4);

      let lp = 0;
      for (let i = 0; i < durSamples; i++) {
        const t = i / SAMPLE_RATE;
        const env =
          Math.min(1, i / (SAMPLE_RATE * 0.28)) *
          Math.min(1, (durSamples - i) / (SAMPLE_RATE * 0.42));
        const detune1 = Math.sin(2 * Math.PI * baseHz * 0.996 * t);
        const detune2 = Math.sin(2 * Math.PI * baseHz * 1.004 * t);
        const harm = 0.32 * Math.sin(2 * Math.PI * baseHz * 2 * t + 0.5);
        const warmSaw = ((t * baseHz) % 1) * 2 - 1;
        const raw = (detune1 * 0.4 + detune2 * 0.4 + harm + warmSaw * 0.25) * env;
        const cutoff = 0.035 + 0.015 * Math.sin(2 * Math.PI * 0.25 * t);
        lp += (raw - lp) * cutoff;
        const amp = (padLevel / chord.length) * lp;
        addStereo(startSample + i, amp * gL, amp * gR);
      }
    }
  }

  // 2. Retro Analog Bassline (warm, tight, clean mid-bass above 65Hz)
  for (let s = 0; s < totalSteps; s++) {
    const semi = bassNotes[s % bassNotes.length];
    if (semi === null || semi === undefined) continue;
    const swingOffset = s % 2 === 1 ? stepSec * swing : 0;
    const startSample = Math.round((s * stepSec + swingOffset) * SAMPLE_RATE);
    const durSamples = Math.round(stepSec * 1.65 * SAMPLE_RATE);
    const hz = midiToHz(rootMidi - 12 + semi);

    let lp = 0;
    for (let i = 0; i < durSamples; i++) {
      const t = i / SAMPLE_RATE;
      const env = Math.min(1, i / 180) * Math.exp(-t * 6.5);
      const sq = Math.sin(2 * Math.PI * hz * t) >= 0 ? 0.5 : -0.5;
      const tri = Math.sin(2 * Math.PI * hz * t);
      const sub = Math.sin(2 * Math.PI * hz * 2 * t) * 0.22;
      const raw = (tri * 0.65 + sq * 0.35 + sub) * env;
      const cutoff = 0.08 + 0.14 * Math.exp(-t * 14);
      lp += (raw - lp) * cutoff;
      const v = lp * 0.34;
      addStereo(startSample + i, v, v);
    }
  }

  // 3. Soulful Nostalgic Iranian 80s Lead (vintage electric organ / plucked guitar-setar + Persian bend)
  for (let s = 0; s < totalSteps; s++) {
    const entry = melodyNotes[s % melodyNotes.length];
    if (entry === null || entry === undefined) continue;
    const semi = typeof entry === 'number' ? entry : entry.n;
    const lenSteps = typeof entry === 'number' ? 1.8 : entry.len ?? 1.8;
    const bend = typeof entry === 'number' ? 0 : entry.bend ?? 0;

    const swingOffset = s % 2 === 1 ? stepSec * swing : 0;
    const startSample = Math.round((s * stepSec + swingOffset) * SAMPLE_RATE);
    const durSamples = Math.round(stepSec * lenSteps * SAMPLE_RATE);
    const baseHz = midiToHz(rootMidi + 12 + semi);

    let phase = 0;
    let lp = 0;
    for (let i = 0; i < durSamples; i++) {
      const t = i / SAMPLE_RATE;
      const atk = Math.min(1, i / 220);
      const rel = Math.min(1, (durSamples - i) / 900);
      const dec = 0.45 + 0.55 * Math.exp(-t * 3.8);
      const env = atk * rel * dec;

      // Expressive Persian quarter-tone slide + vintage tape vibrato
      const bendSemi = bend * Math.exp(-t * 11);
      const vib = Math.sin(2 * Math.PI * 5.6 * t) * 0.09 * Math.min(1, t * 4);
      const curHz = baseHz * Math.pow(2, (bendSemi + vib) / 12);
      phase += (2 * Math.PI * curHz) / SAMPLE_RATE;

      // Classic 80s Persian Farfisa/organ + plucked string overtones
      const osc =
        Math.sin(phase) * 0.55 +
        Math.sin(phase * 2) * (0.28 * leadBright) +
        Math.sin(phase * 3) * (0.14 * leadBright) +
        Math.sin(phase * 4) * (0.06 * leadBright * Math.exp(-t * 9));

      const cutoff = 0.14 + 0.25 * leadBright * Math.exp(-t * 7);
      lp += (osc * env - lp) * cutoff;
      const sig = softClip(lp * 1.45, 1.4) * 0.28;

      // Subtle stereo analog echo (dotted eighth)
      addStereo(startSample + i, sig * 0.85, sig * 1.0);
      const delaySamples = Math.round(stepSec * 3 * SAMPLE_RATE);
      addStereo(startSample + i + delaySamples, sig * 0.34, sig * 0.2);
    }
  }

  // Optional 80s Synth Brass Stabs for Intense / Victory tracks
  if (brassStabs) {
    for (let b = 0; b < bars; b++) {
      const chord = chords[b % chords.length];
      for (const hitBeat of [0, 2.5]) {
        const startSample = Math.round(((b * beatsPerBar + hitBeat) * 60 / bpm) * SAMPLE_RATE);
        const durSamples = Math.round((0.36 * 60 / bpm) * SAMPLE_RATE);
        for (const semi of chord) {
          const hz = midiToHz(rootMidi + 12 + semi);
          let lp = 0;
          for (let i = 0; i < durSamples; i++) {
            const t = i / SAMPLE_RATE;
            const env = Math.min(1, i / 300) * Math.exp(-t * 7.2);
            const saw1 = ((t * hz * 1.003) % 1) * 2 - 1;
            const saw2 = ((t * hz * 0.997) % 1) * 2 - 1;
            const raw = (saw1 + saw2) * 0.5 * env;
            const cutoff = 0.09 + 0.26 * Math.exp(-t * 9);
            lp += (raw - lp) * cutoff;
            const amp = (0.14 / chord.length) * lp;
            addStereo(startSample + i, amp * 1.05, amp * 0.95);
          }
        }
      }
    }
  }

  // 4. Retro 80s Drum Machine + Iranian Tombak / Darbuka Hand Percussion Groove
  for (let s = 0; s < totalSteps; s++) {
    const stepInBar = s % (beatsPerBar * subdivisions);
    const swingOffset = s % 2 === 1 ? stepSec * swing : 0;
    const startSample = Math.round((s * stepSec + swingOffset) * SAMPLE_RATE);

    // Punchy 80s Kick (beats 1, and syncopated 2.75 / 3)
    const isKick =
      stepInBar === 0 ||
      stepInBar === 10 ||
      (drumEnergy > 0.75 && stepInBar === 8);
    if (isKick) {
      const dur = Math.round(0.18 * SAMPLE_RATE);
      for (let i = 0; i < dur; i++) {
        const t = i / SAMPLE_RATE;
        const freq = 58 + 95 * Math.exp(-t * 32);
        const env = Math.exp(-t * 18);
        const v = Math.sin(2 * Math.PI * freq * t) * env * 0.42 * drumEnergy;
        addStereo(startSample + i, v, v);
      }
    }

    // Crisp Retro Snare + Clap (beats 2 and 4 -> steps 4, 12)
    const isSnare = stepInBar === 4 || stepInBar === 12;
    if (isSnare) {
      const dur = Math.round(0.16 * SAMPLE_RATE);
      let bp = 0;
      for (let i = 0; i < dur; i++) {
        const t = i / SAMPLE_RATE;
        const env = Math.exp(-t * 22);
        const body = Math.sin(2 * Math.PI * (195 * Math.exp(-t * 8)) * t) * 0.35;
        const noise = rng();
        bp += (noise - bp) * 0.35;
        const v = (body + bp * 0.75) * env * 0.32 * drumEnergy;
        addStereo(startSample + i, v * 0.96, v * 1.04);
      }
    }

    // Authentic Iranian Tombak "Tom" & "Bak" accents on syncopated 16ths (steps 3, 6, 9, 14)
    const isTombak =
      stepInBar === 3 || stepInBar === 6 || stepInBar === 9 || stepInBar === 14;
    if (isTombak) {
      const isBak = stepInBar === 6 || stepInBar === 14;
      const dur = Math.round(0.11 * SAMPLE_RATE);
      for (let i = 0; i < dur; i++) {
        const t = i / SAMPLE_RATE;
        const baseF = isBak ? 420 : 155;
        const pitch = baseF * (1 + 0.42 * Math.exp(-t * 45));
        const env = Math.exp(-t * (isBak ? 32 : 20));
        const snap = isBak ? rng() * Math.exp(-t * 80) * 0.25 : 0;
        const v = (Math.sin(2 * Math.PI * pitch * t) * 0.7 + snap) * env * 0.24 * drumEnergy;
        addStereo(startSample + i, isBak ? v * 0.7 : v * 1.1, isBak ? v * 1.1 : v * 0.75);
      }
    }

    // Warm Vintage Closed Hi-Hat on 8ths/16ths
    const isHat = drumEnergy > 0.75 ? true : stepInBar % 2 === 0;
    if (isHat) {
      const dur = Math.round(0.045 * SAMPLE_RATE);
      let prevN = 0;
      for (let i = 0; i < dur; i++) {
        const t = i / SAMPLE_RATE;
        const n = rng();
        const hp = n - prevN;
        prevN = n;
        const accent = stepInBar % 4 === 2 ? 1.0 : 0.55;
        const v = hp * Math.exp(-t * 68) * 0.1 * accent * drumEnergy;
        addStereo(startSample + i, v * 1.08, v * 0.92);
      }
    }
  }

  // 5. Subtle analog cassette tape warmth & soft bus glue
  const pcm = Buffer.alloc(numSamples * 4);
  for (let i = 0; i < numSamples; i++) {
    const hiss = rng() * 0.0022;
    const l = Math.max(-0.98, Math.min(0.98, softClip(left[i] + hiss, 1.18) * 0.88));
    const r = Math.max(-0.98, Math.min(0.98, softClip(right[i] + hiss, 1.18) * 0.88));
    pcm.writeInt16LE(Math.round(l * 32767), i * 4);
    pcm.writeInt16LE(Math.round(r * 32767), i * 4 + 2);
  }
  return pcm;
}

// Persian Dastgah Shur / Bayat / Hijaz / Mahur inspired retro 80s Iranian melodies (semitones from root)
const TRACK_SPECS = [
  {
    // Track A: Warm laid-back nostalgic Iranian 80s sunset lobby/pause theme (D Shur / Dorian nostalgia)
    id: 'music_lobby',
    bpm: 94,
    bars: 8,
    rootMidi: 50, // D3
    padLevel: 0.30,
    leadBright: 0.48,
    drumEnergy: 0.46,
    swing: 0.1,
    seed: 1362,
    chords: [
      [0, 3, 7, 10], // Dm7
      [0, 3, 7, 10],
      [-2, 2, 5, 10], // C/Bb nostalgic sunset
      [0, 3, 7, 10],
      [5, 8, 12, 15], // Gm7
      [3, 7, 10, 14], // Fmaj7
      [1, 5, 8, 12], // EbM7 (Persian phrygian-shur warmth)
      [0, 4, 7, 10], // D7 turn-around
    ],
    bassNotes: [
      0, null, null, 0, null, null, 7, null, 5, null, null, 3, null, 2, null, 0,
      -2, null, null, -2, null, null, 5, null, 3, null, null, 1, null, 0, null, -2,
    ],
    melodyNotes: [
      { n: 7, len: 2.8, bend: -0.5 }, null, null, { n: 8, len: 1.4 },
      { n: 7, len: 1.6 }, null, { n: 5, len: 2.2, bend: -0.4 }, null,
      { n: 3, len: 2.4 }, null, { n: 5, len: 1.4 }, null,
      { n: 2, len: 2.8, bend: -0.6 }, null, null, null,
      { n: 5, len: 2.4 }, null, { n: 7, len: 1.6 }, null,
      { n: 10, len: 2.6, bend: -0.4 }, null, { n: 8, len: 1.6 }, null,
      { n: 7, len: 2.2 }, null, { n: 5, len: 1.6, bend: -0.5 }, null,
      { n: 3, len: 1.8 }, null, { n: 1, len: 2.6, bend: -0.4 }, null,
    ],
  },
  {
    // Track B: Gritty confident Iranian 80s street-motorcycle cruising groove (E Hijaz / Minor road-movie)
    id: 'music_gameplay_cruise',
    bpm: 114,
    bars: 8,
    rootMidi: 52, // E3
    padLevel: 0.22,
    leadBright: 0.72,
    drumEnergy: 0.76,
    swing: 0.08,
    seed: 1365,
    chords: [
      [0, 3, 7], // Em
      [0, 3, 7],
      [5, 8, 12], // Am
      [7, 11, 14], // B
      [0, 3, 7], // Em
      [1, 5, 8], // F (Hijaz color)
      [3, 7, 10], // G
      [7, 11, 14], // B7
    ],
    bassNotes: [
      0, null, 0, null, 7, null, 0, 3, 5, null, 5, null, 7, null, 5, 3,
      0, null, 0, null, 1, null, 3, null, 5, null, 7, null, 11, null, 7, null,
    ],
    melodyNotes: [
      { n: 0, len: 1.5 }, null, { n: 3, len: 1.2 }, { n: 5, len: 1.2 },
      { n: 7, len: 2.4, bend: -0.5 }, null, { n: 8, len: 1.4 }, null,
      { n: 7, len: 1.6 }, null, { n: 5, len: 1.4, bend: -0.4 }, null,
      { n: 4, len: 2.2 }, null, { n: 1, len: 1.8, bend: -0.4 }, null,
      { n: 0, len: 1.4 }, null, { n: 7, len: 1.6 }, null,
      { n: 10, len: 1.8 }, null, { n: 8, len: 1.4 }, { n: 7, len: 1.2 },
      { n: 5, len: 1.8, bend: -0.5 }, null, { n: 4, len: 1.6 }, null,
      { n: 7, len: 2.6, bend: -0.3 }, null, null, null,
    ],
  },
  {
    // Track C: Energetic high-speed Iranian 80s retro stunt & chase groove (F# Hijaz / Chahargah drive)
    id: 'music_gameplay_intense',
    bpm: 136,
    bars: 8,
    rootMidi: 54, // F#3
    padLevel: 0.18,
    leadBright: 0.92,
    drumEnergy: 0.96,
    brassStabs: true,
    swing: 0.05,
    seed: 1368,
    chords: [
      [0, 4, 7], // F# Hijaz
      [1, 5, 8], // G
      [0, 4, 7],
      [10, 14, 17], // Em
      [5, 8, 12], // Bm
      [1, 5, 8],
      [7, 10, 14], // C#m
      [0, 4, 7],
    ],
    bassNotes: [
      0, 0, null, 0, 7, null, 1, 0, 0, 0, null, 4, 5, null, 7, 5,
      1, 1, null, 1, 8, null, 7, 5, 4, null, 1, null, 0, null, 7, null,
    ],
    melodyNotes: [
      { n: 0, len: 1.0 }, { n: 1, len: 1.0 }, { n: 4, len: 1.4 }, null,
      { n: 5, len: 1.2 }, { n: 7, len: 1.6, bend: -0.4 }, null, { n: 8, len: 1.0 },
      { n: 7, len: 1.2 }, { n: 5, len: 1.0 }, { n: 4, len: 1.4 }, null,
      { n: 1, len: 1.4, bend: -0.5 }, null, { n: 0, len: 1.8 }, null,
      { n: 7, len: 1.0 }, { n: 8, len: 1.0 }, { n: 12, len: 1.8 }, null,
      { n: 11, len: 1.2 }, { n: 8, len: 1.2 }, { n: 7, len: 1.4 }, null,
      { n: 5, len: 1.2 }, { n: 4, len: 1.2 }, { n: 1, len: 1.2 }, { n: 4, len: 1.2 },
      { n: 7, len: 2.2, bend: -0.3 }, null, null, null,
    ],
  },
  {
    // Track D: Triumphant heartwarming 1980s Iranian victory anthem (G Mahur / celebratory sunset groove)
    id: 'music_victory',
    bpm: 118,
    bars: 8,
    rootMidi: 55, // G3
    padLevel: 0.28,
    leadBright: 0.85,
    drumEnergy: 0.82,
    brassStabs: true,
    swing: 0.08,
    seed: 1369,
    chords: [
      [0, 4, 7, 11], // Gmaj7
      [5, 9, 12, 16], // Cmaj7
      [7, 11, 14, 17], // D7
      [0, 4, 7, 12], // G
      [9, 12, 16, 19], // Em7
      [5, 9, 12, 16], // Cmaj7
      [2, 5, 9, 12], // Am7
      [7, 11, 14, 19], // D
    ],
    bassNotes: [
      0, null, 4, null, 7, null, 0, null, 5, null, 9, null, 7, null, 2, null,
      9, null, 7, null, 5, null, 4, null, 2, null, 5, null, 7, null, 11, null,
    ],
    melodyNotes: [
      { n: 7, len: 1.8 }, null, { n: 9, len: 1.4 }, null,
      { n: 12, len: 2.6, bend: -0.3 }, null, { n: 11, len: 1.4 }, null,
      { n: 9, len: 1.8 }, null, { n: 7, len: 1.6 }, null,
      { n: 4, len: 2.4 }, null, { n: 7, len: 1.6 }, null,
      { n: 12, len: 1.6 }, null, { n: 14, len: 1.8 }, null,
      { n: 16, len: 2.8, bend: -0.25 }, null, { n: 14, len: 1.4 }, null,
      { n: 12, len: 1.8 }, null, { n: 11, len: 1.6 }, null,
      { n: 12, len: 3.2 }, null, null, null,
    ],
  },
];

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  for (const spec of TRACK_SPECS) {
    const pcm = renderDaheShastiTrack(spec);
    const outPath = path.join(OUT_DIR, `${spec.id}.mp3`);
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-f',
        's16le',
        '-ar',
        String(SAMPLE_RATE),
        '-ac',
        '2',
        '-i',
        'pipe:0',
        '-af',
        'highpass=f=48,lowpass=f=13500,loudnorm=I=-16:TP=-1.5:LRA=8',
        '-b:a',
        '96k',
        '-codec:a',
        'libmp3lame',
        outPath,
      ],
      { input: pcm, stdio: ['pipe', 'pipe', 'pipe'] }
    );
    const st = await fs.stat(outPath);
    console.log(`[OfflineMusic] Rendered ${spec.id}.mp3 (${Math.round(st.size / 1024)} KB)`);
  }
  await fs.writeFile(
    path.join(OUT_DIR, 'music_manifest.json'),
    JSON.stringify(
      {
        source: 'offline-retro-dahe-shasti-synth',
        lyriaStatus: 'quota_429_paid_key_declined',
        tracks: TRACK_SPECS.map((t) => ({ id: t.id, file: `/assets/audio/${t.id}.mp3`, bpm: t.bpm })),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
