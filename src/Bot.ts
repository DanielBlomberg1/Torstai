import dotenv from "dotenv";

dotenv.config({ path: __dirname + "/../.env" });

import { Client, GatewayIntentBits } from "discord.js";
import {
  addSpeechEvent,
  speechRecognition as SpeechRecognition,
} from "discord-speech-recognition";

// listeners
import ready from "./listeners/ready";
import interaction from "./listeners/interaction";
import voiceState from "./listeners/voiceState";
import speech from "./listeners/speech";
import onMessage from "./listeners/onMessage";
import onGuildUpdate from "./listeners/onGuildUpdate";

// speech recognition
import {
  initSpeechRecognition,
  transcribe,
} from "./audio/localSpeechRecognition";
import { initTextToSpeech } from "./audio/localTextToSpeech";

// db
import { connect } from "mongoose";
import { installIfNotInstalled } from "./utils/ytdlp";

const token = process.env.BOT_TOKEN;
const dbToken = process.env.DB_TOKEN as string;

console.log("----------------------");
console.log("-- Torstai Starting --");
console.log("----------------------\n");

const client = new Client({
  intents: [
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.Guilds,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildPresences,
  ],
});

ready(client);
interaction(client);
voiceState(client);
// Voice is recognised on this machine; no audio is sent to any online service.
addSpeechEvent<SpeechRecognition>(client, {
  speechRecognition: (audio) => transcribe(audio),
});
speech(client);
onMessage(client);
onGuildUpdate(client);

// The bot only goes online once the speech models are loaded.
// Text-to-speech also runs locally; no text is sent to any online service.
Promise.all([initSpeechRecognition(), initTextToSpeech()])
  .then(() => client.login(token))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
// connect to database
(async () => {
  await connect(dbToken).catch(console.error);
  installIfNotInstalled();
})();
