#!/usr/bin/env node
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GoogleGenAI } from '@google/genai';

const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) {
  console.error('Missing GEMINI_API_KEY in environment.');
  process.exit(1);
}

const mediaBetaAi = new GoogleGenAI({
  apiKey: API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    timeout: 300_000,
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const MODEL_CHAIN = ['lyria-4', 'lyria-3.5', 'lyria-3-pro-preview'];
const OUT_DIR = path.resolve(process.cwd(), 'public/assets/audio');

const TRACKS = [
  {
    id: 'music_lobby',
    targetSeconds: 28,
    prompt:
      'Purely instrumental 1980s retro Iranian Dahe Shasti sunset road-movie theme, strictly NO vocals, NO singing, NO lyrics, NO voices. Warm nostalgic vintage analog synth pads, soulful Persian Dastgah electric guitar and subtle setar-inflected lead melody, warm round analog bassline, gentle laid-back retro drum machine and soft tombak groove, dusty analog cassette tape warmth, relaxed golden-hour Tehran desert highway mood, seamless loopable structure, 92 BPM.',
  },
  {
    id: 'music_gameplay_cruise',
    targetSeconds: 32,
    prompt:
      'Purely instrumental 1980s retro Iranian Dahe Shasti street-motorcycle cruising groove, strictly NO vocals, NO singing, NO lyrics, NO voices. Gritty confident driving rhythm, punchy vintage analog snare and tombak percussion, clean warm retro bassline with space in the sub-bass, iconic nostalgic Iranian vintage organ and fuzz-tinted electric guitar riff in Persian minor scale, dusty analog cassette warmth, sunset highway cruising energy, seamless loopable groove, 112 BPM.',
  },
  {
    id: 'music_gameplay_intense',
    targetSeconds: 32,
    prompt:
      'Purely instrumental 1980s retro Iranian Dahe Shasti high-speed stunt and chase groove, strictly NO vocals, NO singing, NO lyrics, NO voices. Energetic adrenaline-fueled fast driving tempo, sharp nostalgic 80s analog synth brass stabs, rapid propulsive retro percussion with tombak and driving hi-hats, urgent heroic Persian-scale synth lead and electric guitar hooks, warm vintage cassette saturation, seamless loopable chase loop, 134 BPM.',
  },
  {
    id: 'music_victory',
    targetSeconds: 24,
    prompt:
      'Purely instrumental 1980s retro Iranian Dahe Shasti triumphant finish-line celebration anthem, strictly NO vocals, NO singing, NO lyrics, NO voices. Heartwarming uplifting nostalgic Persian major/bayat melody on soaring vintage analog synth lead and bright electric guitar, celebratory warm brass chords, punchy joyous retro 80s drum and clapping groove, golden sunset victory nostalgia, seamless loopable anthem, 118 BPM.',
  },
];

async function generateTrackWithFallback(track, preferredModel) {
  const candidates = preferredModel
    ? [preferredModel, ...MODEL_CHAIN.filter((m) => m !== preferredModel)]
    : MODEL_CHAIN;

  for (const model of candidates) {
    console.log(`[Lyria] Generating ${track.id} with ${model} ...`);
    try {
      const stream = await mediaBetaAi.models.generateContentStream({
        model,
        contents: track.prompt,
      });

      const chunks = [];
      let mimeType = 'audio/mpeg';
      for await (const chunk of stream) {
        const parts = chunk.candidates?.[0]?.content?.parts;
        if (!parts) continue;
        for (const part of parts) {
          if (part.inlineData?.data) {
            if (chunks.length === 0 && part.inlineData.mimeType) {
              mimeType = part.inlineData.mimeType;
            }
            chunks.push(Buffer.from(part.inlineData.data, 'base64'));
          }
        }
      }

      const rawBuf = Buffer.concat(chunks);
      if (rawBuf.length < 8000) {
        console.warn(`[Lyria] Model ${model} returned empty audio for ${track.id}, trying next fallback.`);
        continue;
      }

      const ext = mimeType.includes('wav') ? 'wav' : mimeType.includes('ogg') ? 'ogg' : 'mp3';
      const rawPath = path.join(OUT_DIR, `${track.id}.raw.${ext}`);
      const finalPath = path.join(OUT_DIR, `${track.id}.mp3`);
      await fs.writeFile(rawPath, rawBuf);

      // Trim cleanly to target loop length with gentle seamless edge crossfade and lean 96kbps stereo MP3
      const fadeOutStart = Math.max(4, track.targetSeconds - 1.0);
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-i',
          rawPath,
          '-t',
          String(track.targetSeconds),
          '-af',
          `highpass=f=48,loudnorm=I=-16:TP=-1.5:LRA=9,afade=t=in:st=0:d=0.14,afade=t=out:st=${fadeOutStart.toFixed(2)}:d=1.0`,
          '-ar',
          '44100',
          '-ac',
          '2',
          '-b:a',
          '96k',
          '-codec:a',
          'libmp3lame',
          finalPath,
        ],
        { stdio: 'pipe' }
      );

      await fs.unlink(rawPath);
      const stat = await fs.stat(finalPath);
      console.log(`[Lyria] Saved ${track.id}.mp3 (${Math.round(stat.size / 1024)} KB) via ${model}`);
      return model;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[Lyria] Model ${model} failed on ${track.id}: ${msg.slice(0, 240)}`);
    }
  }
  throw new Error(`All Lyria models failed for ${track.id}`);
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  let activeModel = null;
  const usedModels = {};

  for (const track of TRACKS) {
    const used = await generateTrackWithFallback(track, activeModel);
    activeModel = used;
    usedModels[track.id] = used;
  }

  await fs.writeFile(
    path.join(OUT_DIR, 'music_manifest.json'),
    JSON.stringify(
      {
        model: activeModel,
        trackModels: usedModels,
        generatedAt: new Date().toISOString(),
        tracks: TRACKS.map((t) => ({
          id: t.id,
          file: `/assets/audio/${t.id}.mp3`,
          durationSec: t.targetSeconds,
        })),
      },
      null,
      2
    )
  );
  console.log(`[Lyria] ALL 4 TRACKS GENERATED SUCCESSFULLY WITH MODEL: ${activeModel}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
