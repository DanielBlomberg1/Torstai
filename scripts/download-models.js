// Downloads the speech recognition and text-to-speech models into ./models (about 710 MB).
// All files come from the official sherpa-onnx releases on GitHub.
// Needs the "curl" and "tar" commands, which ship with Windows 10+, macOS and Linux.
/* eslint-env node */
/* eslint-disable @typescript-eslint/no-var-requires */
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const RELEASES =
  "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models";
const TTS_RELEASES =
  "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models";
const PARAKEET = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8";
const VAD = "silero_vad.onnx";
// Finnish Piper voice, converted for sherpa-onnx
const PIPER_VOICE = "vits-piper-fi_FI-harri-medium";

const modelDir = path.join(__dirname, "..", "models");
fs.mkdirSync(modelDir, { recursive: true });

const run = (command, args) =>
  execFileSync(command, args, { cwd: modelDir, stdio: "inherit" });

if (fs.existsSync(path.join(modelDir, VAD))) {
  console.log(`${VAD} already downloaded`);
} else {
  run("curl", ["-fL", "-o", VAD, `${RELEASES}/${VAD}`]);
}

if (fs.existsSync(path.join(modelDir, PARAKEET, "encoder.int8.onnx"))) {
  console.log(`${PARAKEET} already downloaded`);
} else {
  const archive = `${PARAKEET}.tar.bz2`;
  run("curl", ["-fL", "-o", archive, `${RELEASES}/${archive}`]);
  run("tar", ["-xjf", archive]);
  fs.rmSync(path.join(modelDir, archive));
}

if (fs.existsSync(path.join(modelDir, PIPER_VOICE, "tokens.txt"))) {
  console.log(`${PIPER_VOICE} already downloaded`);
} else {
  const archive = `${PIPER_VOICE}.tar.bz2`;
  run("curl", ["-fL", "-o", archive, `${TTS_RELEASES}/${archive}`]);
  run("tar", ["-xjf", archive]);
  fs.rmSync(path.join(modelDir, archive));
}

console.log(`Models are ready in ${modelDir}`);
