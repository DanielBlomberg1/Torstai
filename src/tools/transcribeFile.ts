// Runs audio files through the same local speech recognition the bot uses,
// so accuracy and speed can be checked without Discord.
// usage: yarn transcribe <audio file> [more files...]
import { execFileSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import {
  initSpeechRecognition,
  transcribe,
} from "../audio/localSpeechRecognition";

// Converts any audio file to what the bot receives from Discord: 48 kHz mono 16-bit PCM.
const decode = (file: string): Buffer =>
  execFileSync(
    ffmpegPath as string,
    ["-v", "error", "-i", file, "-ac", "1", "-ar", "48000", "-f", "s16le", "-"],
    { maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }
  );

(async () => {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error("usage: yarn transcribe <audio file> [more files...]");
    process.exit(1);
  }

  const loadStart = Date.now();
  await initSpeechRecognition();
  console.log(`models loaded in ${Date.now() - loadStart} ms`);

  // Measures the longest time the rest of the program had to wait; while
  // recognition blocks the event loop, the bot's audio playback would stutter.
  let lastTick = Date.now();
  let longestPause = 0;
  const ticker = setInterval(() => {
    const now = Date.now();
    longestPause = Math.max(longestPause, now - lastTick);
    lastTick = now;
  }, 5);

  for (const file of files) {
    let pcm: Buffer;
    try {
      pcm = decode(file);
    } catch {
      console.log(`\n${file}\n  could not be read as audio, skipped`);
      continue;
    }
    const seconds = pcm.length / 2 / 48000;
    lastTick = Date.now();
    longestPause = 0;
    const start = Date.now();
    const text = await transcribe(pcm);
    const elapsed = Date.now() - start;
    longestPause = Math.max(longestPause, Date.now() - lastTick);
    console.log(`\n${file}`);
    console.log(`  audio: ${seconds.toFixed(1)} s, recognised in ${elapsed} ms`);
    console.log(`  longest pause of the event loop: ${longestPause} ms`);
    console.log(`  text: ${text ? `"${text}"` : "(no speech)"}`);
  }

  clearInterval(ticker);
  const memoryMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
  console.log(`\nmemory in use: ${memoryMb} MB`);
})();
