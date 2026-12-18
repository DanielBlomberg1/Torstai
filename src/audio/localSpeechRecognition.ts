import { existsSync } from "node:fs";
import path from "node:path";

// Speech recognition that runs entirely on this machine: no audio leaves the bot.
// A voice filter (Silero VAD) first cuts out everything that is not speech, then
// NVIDIA Parakeet TDT 0.6b v3 turns the speech into text.

const MODEL_DIR =
  process.env.ASR_MODEL_DIR || path.join(__dirname, "../../models");
const NUM_THREADS = Number(process.env.ASR_THREADS) || 2;

const PARAKEET_DIR = path.join(
  MODEL_DIR,
  "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8"
);
const MODEL_FILES = {
  encoder: path.join(PARAKEET_DIR, "encoder.int8.onnx"),
  decoder: path.join(PARAKEET_DIR, "decoder.int8.onnx"),
  joiner: path.join(PARAKEET_DIR, "joiner.int8.onnx"),
  tokens: path.join(PARAKEET_DIR, "tokens.txt"),
  vad: path.join(MODEL_DIR, "silero_vad.onnx"),
};

const INPUT_SAMPLE_RATE = 48000; // Discord audio, as handed over by the capture code
const MODEL_SAMPLE_RATE = 16000; // what both models expect
const VAD_WINDOW_SIZE = 512; // samples per VAD step at 16 kHz
const MIN_SPEECH_SECONDS = 0.3; // clips with less speech than this are ignored
const MAX_WAITING_CLIPS = 5; // new clips are skipped while this many are waiting

// sherpa-onnx-node ships no TypeScript types, so the parts used here are declared by hand.
interface SpeechSegment {
  start: number;
  samples: Float32Array;
}
interface Vad {
  acceptWaveform(samples: Float32Array): void;
  isEmpty(): boolean;
  front(): SpeechSegment;
  pop(): void;
  flush(): void;
  reset(): void;
}
interface OfflineStream {
  acceptWaveform(wave: { samples: Float32Array; sampleRate: number }): void;
}
interface OfflineRecognizer {
  createStream(): OfflineStream;
  decodeAsync(stream: OfflineStream): Promise<{ text: string }>;
}
interface LinearResampler {
  flush(samples: Float32Array): Float32Array;
}
interface Sherpa {
  OfflineRecognizer: {
    createAsync(config: object): Promise<OfflineRecognizer>;
  };
  Vad: new (config: object, bufferSizeInSeconds: number) => Vad;
  LinearResampler: new (inputRate: number, outputRate: number) => LinearResampler;
}

let sherpa: Sherpa;
let recognizer: OfflineRecognizer;
let vad: Vad;

/**
 * Loads the models into memory. Must finish before the first call to transcribe().
 * Throws if the model files are missing; there is deliberately no online fallback.
 */
export const initSpeechRecognition = async (): Promise<void> => {
  const missing = Object.values(MODEL_FILES).filter((file) => !existsSync(file));
  if (missing.length > 0) {
    throw new Error(
      "Speech recognition model files are missing:\n  " +
        missing.join("\n  ") +
        '\nRun "yarn models" to download them, or set ASR_MODEL_DIR.'
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  sherpa = require("sherpa-onnx-node");

  recognizer = await sherpa.OfflineRecognizer.createAsync({
    featConfig: { sampleRate: MODEL_SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: MODEL_FILES.encoder,
        decoder: MODEL_FILES.decoder,
        joiner: MODEL_FILES.joiner,
      },
      tokens: MODEL_FILES.tokens,
      modelType: "nemo_transducer",
      numThreads: NUM_THREADS,
      provider: "cpu",
      debug: 0,
    },
  });

  vad = new sherpa.Vad(
    {
      sileroVad: {
        model: MODEL_FILES.vad,
        threshold: 0.5,
        minSpeechDuration: 0.25,
        minSilenceDuration: 0.5,
        windowSize: VAD_WINDOW_SIZE,
      },
      sampleRate: MODEL_SAMPLE_RATE,
      numThreads: 1,
      debug: 0,
    },
    30
  );
};

/** 16-bit PCM bytes -> samples between -1 and 1. */
const pcm16ToFloat32 = (pcm: Buffer): Float32Array => {
  const samples = new Float32Array(Math.floor(pcm.length / 2));
  for (let i = 0; i < samples.length; i++) {
    samples[i] = pcm.readInt16LE(i * 2) / 32768;
  }
  return samples;
};

/** Runs the voice filter and returns only the parts of the clip that contain speech. */
const extractSpeech = (samples: Float32Array): Float32Array => {
  const segments: Float32Array[] = [];
  const collect = () => {
    while (!vad.isEmpty()) {
      segments.push(Float32Array.from(vad.front().samples));
      vad.pop();
    }
  };

  vad.reset();
  for (let i = 0; i < samples.length; i += VAD_WINDOW_SIZE) {
    vad.acceptWaveform(samples.subarray(i, i + VAD_WINDOW_SIZE));
    collect();
  }
  vad.flush();
  collect();

  const total = segments.reduce((sum, segment) => sum + segment.length, 0);
  const speech = new Float32Array(total);
  let offset = 0;
  for (const segment of segments) {
    speech.set(segment, offset);
    offset += segment.length;
  }
  return speech;
};

/**
 * Makes the model's output look like what the rest of the bot expects:
 * lowercase words separated by single spaces, without punctuation.
 * "Perjantai, soita jotain!" -> "perjantai soita jotain"
 */
export const normalizeTranscript = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    // keep hyphens and apostrophes only inside words
    .replace(/(?<![\p{L}\p{N}])['-]+|['-]+(?![\p{L}\p{N}])/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

// Clips are transcribed one at a time so several people talking at once
// cannot use more CPU than ASR_THREADS allows.
let waitingClips = 0;
let queue: Promise<unknown> = Promise.resolve();

const recognize = async (pcm: Buffer): Promise<string> => {
  const resampler = new sherpa.LinearResampler(
    INPUT_SAMPLE_RATE,
    MODEL_SAMPLE_RATE
  );
  const samples = resampler.flush(pcm16ToFloat32(pcm));

  const speech = extractSpeech(samples);
  if (speech.length < MIN_SPEECH_SECONDS * MODEL_SAMPLE_RATE) return "";

  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples: speech, sampleRate: MODEL_SAMPLE_RATE });
  const result = await recognizer.decodeAsync(stream);
  return normalizeTranscript(result.text);
};

/**
 * Turns one clip of speech into text.
 * @param pcm 48 kHz, mono, 16-bit little-endian PCM
 * @returns the recognised text, or "" if the clip contains no speech
 */
export const transcribe = (pcm: Buffer): Promise<string> => {
  if (waitingClips >= MAX_WAITING_CLIPS) {
    console.warn("Speech recognition is falling behind, skipping a clip");
    return Promise.resolve("");
  }

  waitingClips++;
  const result = queue.then(() => recognize(pcm));
  queue = result
    .catch((error) => console.error("Speech recognition failed:", error))
    .finally(() => waitingClips--);
  return result;
};
