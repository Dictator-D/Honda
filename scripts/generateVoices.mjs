#!/usr/bin/env node
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';

const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) {
  console.error('Missing GEMINI_API_KEY in environment.');
  process.exit(1);
}

const audioAi = new GoogleGenAI({
  apiKey: API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const OUT_DIR = path.resolve(process.cwd(), 'public/assets/audio');

const BASE_PERSONA =
  'Energetic, warm, street-smart, playful young Iranian male motorcyclist speaking natural conversational Tehrani Persian (Farsi) with clear pronunciation and lively emotion';

export const RIDER_VOICE_LINES = [
  // Launch / Start (4)
  {
    id: 'voice_01',
    event: 'launch',
    text: 'بسم‌الله، بزن بریم!',
    style: `${BASE_PERSONA}; upbeat, pumped-up launch energy`,
  },
  {
    id: 'voice_02',
    event: 'launch',
    text: 'ببین هوندا چیکار می‌کنه!',
    style: `${BASE_PERSONA}; proud, cheeky confidence`,
  },
  {
    id: 'voice_03',
    event: 'launch',
    text: 'جاده مال ماست رفیق!',
    style: `${BASE_PERSONA}; friendly, adventurous excitement`,
  },
  {
    id: 'voice_04',
    event: 'launch',
    text: 'گاز بده که غروب شد!',
    style: `${BASE_PERSONA}; lively, playful urgency`,
  },

  // Sustained Wheelie (4)
  {
    id: 'voice_05',
    event: 'wheelie',
    text: 'ایول! اینم یه تک‌چرخ مشتی!',
    style: `${BASE_PERSONA}; thrilled, cheering mid-wheelie`,
  },
  {
    id: 'voice_06',
    event: 'wheelie',
    text: 'چرخ جلو رو ولش کن، هواشو داشته باش!',
    style: `${BASE_PERSONA}; playful, cocky grin while balancing a wheelie`,
  },
  {
    id: 'voice_07',
    event: 'wheelie',
    text: 'نگاه کن، رو هوا دارم می‌رم!',
    style: `${BASE_PERSONA}; delighted, showing off joyfully`,
  },
  {
    id: 'voice_08',
    event: 'wheelie',
    text: 'سلطان تک‌چرخ کی بود؟',
    style: `${BASE_PERSONA}; playful bragging with a warm laugh`,
  },

  // High Jump (4)
  {
    id: 'voice_09',
    event: 'highJump',
    text: 'یا علی! رفتیم تو آسمون!',
    style: `${BASE_PERSONA}; thrilled, breathless mid-air rush`,
  },
  {
    id: 'voice_10',
    event: 'highJump',
    text: 'خدا بخیر کنه این فرود رو!',
    style: `${BASE_PERSONA}; amused nervous excitement in mid-air`,
  },
  {
    id: 'voice_11',
    event: 'highJump',
    text: 'پرواز کردیم حاجی!',
    style: `${BASE_PERSONA}; exhilarated, laughing in flight`,
  },
  {
    id: 'voice_12',
    event: 'highJump',
    text: 'کمک‌فنر، الان وقت غیرتته!',
    style: `${BASE_PERSONA}; humorous, dramatic mid-air shout`,
  },

  // Clean Hard Landing (3)
  {
    id: 'voice_13',
    event: 'cleanLanding',
    text: 'آخیش، چه فرود نرمی!',
    style: `${BASE_PERSONA}; relieved, smooth satisfaction`,
  },
  {
    id: 'voice_14',
    event: 'cleanLanding',
    text: 'دمش گرم، آخ نگفت!',
    style: `${BASE_PERSONA}; impressed, admiring the Honda`,
  },
  {
    id: 'voice_15',
    event: 'cleanLanding',
    text: 'هنوز رو زینیم، حله!',
    style: `${BASE_PERSONA}; upbeat, confident relief`,
  },

  // Crash / Fall (3)
  {
    id: 'voice_16',
    event: 'crash',
    text: 'آخ کمرم! این چاله از کجا اومد؟',
    style: `${BASE_PERSONA}; wincing in comedic pain and disbelief after falling`,
  },
  {
    id: 'voice_17',
    event: 'crash',
    text: 'عیب نداره، هوندا چیزیش نمی‌شه!',
    style: `${BASE_PERSONA}; dusting himself off, optimistic street humor`,
  },
  {
    id: 'voice_18',
    event: 'crash',
    text: 'پاشو دوباره بریم، کم نمیاریم!',
    style: `${BASE_PERSONA}; determined, resilient comeback spirit`,
  },

  // High Speed & Idle (2)
  {
    id: 'voice_19',
    event: 'highSpeed',
    text: 'باد تو موهام پیچید، عجب حالیه!',
    style: `${BASE_PERSONA}; carefree joy riding fast at sunset`,
  },
  {
    id: 'voice_20',
    event: 'idle',
    text: 'چرا وایسادی؟ گازو بچسبون دیگه!',
    style: `${BASE_PERSONA}; playful teasing, impatient to ride`,
  },

  // Tiered Air Reactions: Small-to-Medium Crisp Hop (2)
  {
    id: 'voice_21',
    event: 'jumpSmall',
    text: 'اوه! چه پرشی!',
    style: `${BASE_PERSONA}; punchy casual excitement on a crisp little hop`,
  },
  {
    id: 'voice_22',
    event: 'jumpSmall',
    text: 'بزن بریم بالا!',
    style: `${BASE_PERSONA}; playful upbeat shout launching over a desert crest`,
  },

  // Tiered Air Reactions: High Extended Flight (1 new + existing voice_09, voice_11)
  {
    id: 'voice_23',
    event: 'jumpHigh',
    text: 'هواپیما شدیم رفت!',
    style: `${BASE_PERSONA}; thrilled laughing stunt shout high in mid-air`,
  },

  // Tiered Air Reactions: Massive Extreme Hang-Time Flight (2)
  {
    id: 'voice_24',
    event: 'jumpExtreme',
    text: 'یا حضرت عباس، کی می‌رسیم زمین؟!',
    style: `${BASE_PERSONA}; hilarious dramatic mock-panic while soaring crazy high in slow-motion`,
  },
  {
    id: 'voice_25',
    event: 'jumpExtreme',
    text: 'این دیگه هوندا نیست، موشکه!',
    style: `${BASE_PERSONA}; ecstatic booming awe during massive hang-time`,
  },

  // Bold Celebratory Victory Finish Lines (2)
  {
    id: 'voice_26',
    event: 'victory',
    text: 'دمت گرم حاجی، قورتش دادیم!',
    style: `${BASE_PERSONA}; bold, gritty, triumphant celebration crossing the finish line`,
  },
  {
    id: 'voice_27',
    event: 'victory',
    text: 'ماشینا برن کنار، سلطان رسید!',
    style: `${BASE_PERSONA}; swaggering, victorious street-king celebration through the finish gate`,
  },
];

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

let modelTier = process.argv.includes('--lite') ? 1 : 0;

function pcm16ToWav(pcmBuffer, sampleRate = 24000, channels = 1) {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * 2;
  const blockAlign = channels * 2;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

async function synthesizeVia25Preview(item) {
  const resp = await audioAi.models.generateContent({
    model: 'gemini-2.5-flash-preview-tts',
    contents: [
      {
        parts: [
          {
            text: `Speak the following Persian line as an ${item.style}:\n${item.text}`,
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: 'Puck',
          },
        },
      },
    },
  });
  const part = resp.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part?.inlineData?.data) {
    throw new Error(`No inlineData audio returned for ${item.id} from gemini-2.5-flash-preview-tts`);
  }
  const raw = Buffer.from(part.inlineData.data, 'base64');
  return raw.subarray(0, 4).toString('ascii') === 'RIFF' ? raw : pcm16ToWav(raw, 24000, 1);
}

async function synthesizeLine(item, attempt = 1) {
  const outPath = path.join(OUT_DIR, `${item.id}.wav`);
  try {
    const stat = await fs.stat(outPath);
    if (stat.size > 4000 && !process.argv.includes('--force')) {
      console.log(`[skip] ${item.id}.wav (${stat.size} bytes)`);
      return;
    }
  } catch {
    // file does not exist yet
  }

  const models = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts'];
  const model = models[Math.min(modelTier, models.length - 1)];

  try {
    let wavBuffer;
    if (model === 'gemini-2.5-flash-preview-tts') {
      wavBuffer = await synthesizeVia25Preview(item);
    } else {
      const interaction = await audioAi.interactions.create({
        model,
        input: [
          {
            type: 'text',
            text: item.text,
            annotations: [
              {
                type: 'speech_metadata',
                style: item.style,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'fa-IR',
              voice: 'Puck',
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        throw new Error(`No output_audio returned for ${item.id}`);
      }

      wavBuffer = Buffer.from(audio.data, 'base64');
    }

    if (wavBuffer.length < 1000 || wavBuffer.subarray(0, 4).toString('ascii') !== 'RIFF') {
      throw new Error(
        `Unexpected audio buffer for ${item.id}: len=${wavBuffer.length}, head=${wavBuffer.subarray(0, 4).toString('ascii')}`
      );
    }

    await fs.writeFile(outPath, wavBuffer);
    console.log(`[ok] ${item.id}.wav (${wavBuffer.length} bytes, ${model}) -> ${item.text}`);
  } catch (err) {
    const msg = String(err?.message || err);
    if (err?.status === 429 && modelTier < models.length - 1) {
      modelTier++;
      console.warn(`[fallback] ${model} hit quota -> switching to ${models[modelTier]}`);
      return synthesizeLine(item, attempt);
    }
    if (attempt < 4) {
      const waitMs = 1500 * attempt;
      console.warn(`[retry ${attempt}] ${item.id}: ${msg} (waiting ${waitMs}ms)`);
      await sleep(waitMs);
      return synthesizeLine(item, attempt + 1);
    }
    throw err;
  }
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const testOnly = process.argv.includes('--test-one');
  const queue = testOnly ? RIDER_VOICE_LINES.slice(0, 1) : [...RIDER_VOICE_LINES];
  const concurrency = testOnly ? 1 : 3;

  let cursor = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (cursor < queue.length) {
      const idx = cursor++;
      await synthesizeLine(queue[idx]);
    }
  });

  await Promise.all(workers);
  console.log(`Done! Generated ${queue.length} Gemini TTS voice clip(s) in ${OUT_DIR}`);
}

main().catch((err) => {
  console.error('Voice generation failed:', err);
  process.exit(1);
});
