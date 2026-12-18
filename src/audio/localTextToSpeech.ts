import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";

// Text-to-speech that runs entirely on this machine: no text leaves the bot.
// A Finnish Piper voice (fi_FI-harri-medium) speaks the text, then ffmpeg
// pitches it down and adds bass, compression and a little echo for the
// "gigachad" sound.

const MODEL_DIR =
  process.env.ASR_MODEL_DIR || path.join(__dirname, "../../models");
const NUM_THREADS = Number(process.env.TTS_THREADS) || 1;

const VOICE_DIR = path.join(MODEL_DIR, "vits-piper-fi_FI-harri-medium");
const MODEL_FILES = {
  model: path.join(VOICE_DIR, "fi_FI-harri-medium.onnx"),
  tokens: path.join(VOICE_DIR, "tokens.txt"),
};

// Voice tuning, all can be overridden in .env
// TTS_PITCH: 1 = original voice, lower = deeper (0.75 is movie-trailer deep)
const PITCH = Number(process.env.TTS_PITCH) || 0.8;
// TTS_SPEED: 1 = normal, lower = slower and more deliberate
const SPEED = Number(process.env.TTS_SPEED) || 0.9;

const OUTPUT_SAMPLE_RATE = 48000; // what Discord plays

// sherpa-onnx-node ships no TypeScript types, so the parts used here are declared by hand.
interface OfflineTts {
  sampleRate: number;
  generateAsync(request: {
    text: string;
    generationConfig: {
      sid: number;
      speed: number;
      phonemeCodepoints: number[][];
    };
  }): Promise<{ samples: Float32Array; sampleRate: number }>;
}
interface Sherpa {
  OfflineTts: { createAsync(config: object): Promise<OfflineTts> };
}

let tts: OfflineTts;

/**
 * Loads the voice into memory. Must finish before the first call to speak().
 * Throws if the model files are missing; there is deliberately no online fallback.
 */
export const initTextToSpeech = async (): Promise<void> => {
  const missing = Object.values(MODEL_FILES).filter(
    (file) => !existsSync(file)
  );
  if (missing.length > 0) {
    throw new Error(
      "Text-to-speech model files are missing:\n  " +
        missing.join("\n  ") +
        '\nRun "yarn models" to download them, or set ASR_MODEL_DIR.'
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const sherpa: Sherpa = require("sherpa-onnx-node");
  tts = await sherpa.OfflineTts.createAsync({
    model: {
      vits: { model: MODEL_FILES.model, tokens: MODEL_FILES.tokens },
      numThreads: NUM_THREADS,
      provider: "cpu",
      debug: 0,
    },
    maxNumSentences: 1,
  });
};

// ---------------------------------------------------------------------------
// Finnish text -> phonemes
//
// sherpa-onnx 2.x no longer bundles espeak-ng, so Piper voices need their input
// already converted to phonemes. Finnish is spelled almost exactly as it is
// pronounced, so a handful of rules gives the same IPA espeak-ng would
// (which is what the voice was trained on):
//   - every letter maps to one sound, a doubled letter is the long version (ː)
//   - "ng" is a long ŋ, "nk" is ŋk
//   - the stress is always on the first syllable (ˈ before the first vowel)
// ---------------------------------------------------------------------------

const VOWELS: Record<string, string> = {
  a: "ɑ",
  e: "e",
  i: "i",
  o: "o",
  u: "u",
  y: "y",
  ä: "æ",
  ö: "ø",
};
const CONSONANTS: Record<string, string> = {
  b: "b",
  c: "k",
  d: "d",
  f: "f",
  g: "ɡ",
  h: "h",
  j: "j",
  k: "k",
  l: "l",
  m: "m",
  n: "n",
  p: "p",
  q: "k",
  r: "r",
  s: "s",
  š: "ʃ",
  t: "t",
  v: "ʋ",
  w: "ʋ",
  x: "ks",
  z: "ts",
  ž: "ʒ",
};

const ONES = [
  "",
  "yksi",
  "kaksi",
  "kolme",
  "neljä",
  "viisi",
  "kuusi",
  "seitsemän",
  "kahdeksan",
  "yhdeksän",
];

/** 0 - 999 999 as Finnish words, larger numbers are read digit by digit. */
const numberToFinnish = (n: number): string => {
  if (n === 0) return "nolla";
  if (n >= 1000000) {
    return String(n)
      .split("")
      .map((digit) => numberToFinnish(Number(digit)))
      .join(" ");
  }
  const parts: string[] = [];
  const thousands = Math.floor(n / 1000);
  const hundreds = Math.floor((n % 1000) / 100);
  const rest = n % 100;
  if (thousands === 1) parts.push("tuhat");
  else if (thousands > 1) parts.push(numberToFinnish(thousands) + "tuhatta");
  if (hundreds === 1) parts.push("sata");
  else if (hundreds > 1) parts.push(ONES[hundreds] + "sataa");
  if (rest === 10) parts.push("kymmenen");
  else if (rest > 10 && rest < 20) parts.push(ONES[rest - 10] + "toista");
  else if (rest >= 20)
    parts.push(ONES[Math.floor(rest / 10)] + "kymmentä" + ONES[rest % 10]);
  else if (rest > 0) parts.push(ONES[rest]);
  return parts.join("");
};

const wordToIpa = (word: string): string => {
  let ipa = "";
  let stressed = false;
  for (let i = 0; i < word.length; ) {
    const letter = word[i];
    const next = word[i + 1];

    if (letter === "n" && next === "g") {
      ipa += "ŋː";
      i += 2;
      continue;
    }
    if (letter === "n" && next === "k") {
      ipa += "ŋ";
      i += 1;
      continue;
    }

    const sound = VOWELS[letter] ?? CONSONANTS[letter];
    if (!sound) {
      i += 1; // not a letter we know how to say
      continue;
    }
    if (VOWELS[letter] && !stressed) {
      ipa += "ˈ";
      stressed = true;
    }
    ipa += sound;
    if (next === letter) {
      ipa += "ː";
      i += 2;
    } else {
      i += 1;
    }
  }
  return ipa;
};

/** Splits the text into sentences and converts each to phonemes. */
export const finnishToPhonemes = (text: string): string[] => {
  const normalized = text
    .toLowerCase()
    .replace(/\d+/g, (digits) => " " + numberToFinnish(Number(digits)) + " ")
    .replace(/å/g, "o")
    // drop accents from foreign letters (é -> e, ü -> u) but keep ä, ö, š and ž
    .normalize("NFD")
    .replace(/ä/g, "ä")
    .replace(/ö/g, "ö")
    .replace(/š/g, "š")
    .replace(/ž/g, "ž")
    .replace(/[̀-ͯ]/g, "")
    .normalize("NFC");

  const sentences = normalized.match(/[^.!?]+[.!?]*/g) ?? [];
  return sentences
    .map((sentence) =>
      sentence
        // keep the punctuation the voice understands, attached to the word before it
        .split(/([,.!?;:])|[\s\-–—]+/)
        .filter((piece) => piece)
        .map((piece) => (/^[,.!?;:]$/.test(piece) ? piece : wordToIpa(piece)))
        .filter((piece) => piece)
        .join(" ")
        .replace(/ ([,.!?;:])/g, "$1")
        // the voice only knows single punctuation marks: "!!" -> "!"
        .replace(/([,.!?;:])[,.!?;:]+/g, "$1")
        .trim()
    )
    .filter((sentence) => /[^\s,.!?;:]/.test(sentence));
};

// ---------------------------------------------------------------------------
// Synthesis and the gigachad filter
// ---------------------------------------------------------------------------

/**
 * Lower the pitch without slowing down (asetrate + atempo), boost the low end,
 * squash the dynamics so it sounds loud and confident, add a short echo, and
 * make sure nothing clips.
 */
const chadFilter = (inputRate: number): string =>
  [
    `asetrate=${Math.round(inputRate * PITCH)}`,
    `atempo=${(1 / PITCH).toFixed(4)}`,
    `aresample=${OUTPUT_SAMPLE_RATE}`,
    "bass=g=9:f=110:w=0.6",
    "acompressor=threshold=0.125:ratio=4:attack=5:release=120:makeup=2",
    "aecho=0.8:0.6:40:0.2",
    "alimiter=limit=0.9",
  ].join(",");

/** Float samples -> 48 kHz stereo 16-bit PCM (what @discordjs/voice calls StreamType.Raw). */
const applyFilter = (
  samples: Float32Array,
  sampleRate: number
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const ffmpeg = spawn(
      ffmpegPath as string,
      [
        "-v",
        "error",
        "-f",
        "f32le",
        "-ar",
        String(sampleRate),
        "-ac",
        "1",
        "-i",
        "pipe:0",
        "-af",
        chadFilter(sampleRate),
        "-f",
        "s16le",
        "-ar",
        String(OUTPUT_SAMPLE_RATE),
        "-ac",
        "2",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] }
    );

    const output: Buffer[] = [];
    let errors = "";
    ffmpeg.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    ffmpeg.stderr.on("data", (chunk: Buffer) => (errors += chunk.toString()));
    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(output));
      else
        reject(new Error(`ffmpeg exited with code ${code}: ${errors.trim()}`));
    });

    ffmpeg.stdin.on("error", reject);
    ffmpeg.stdin.end(
      Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
    );
  });

const synthesize = async (text: string): Promise<Buffer | null> => {
  const sentences = finnishToPhonemes(text);
  if (sentences.length === 0) return null;

  const audio = await tts.generateAsync({
    text,
    generationConfig: {
      sid: 0,
      speed: SPEED,
      phonemeCodepoints: sentences.map((sentence) =>
        Array.from(sentence, (char) => char.codePointAt(0) as number)
      ),
    },
  });
  if (audio.samples.length === 0) return null;

  return applyFilter(audio.samples, audio.sampleRate);
};

// One text is spoken at a time so the voice model is never used from two
// places at once, and replies come out in the order they were asked for.
let queue: Promise<unknown> = Promise.resolve();

/**
 * Turns text into gigachad speech.
 * @returns 48 kHz, stereo, 16-bit little-endian PCM, or null if there was nothing to say
 */
export const speak = (text: string): Promise<Buffer | null> => {
  const result = queue.then(() => synthesize(text));
  queue = result.catch(() => undefined);
  return result;
};
