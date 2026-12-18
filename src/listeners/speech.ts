import { fetchPrefix, fetchTextChannel } from "./../Database/Mongoose";
import { VoiceMessage } from "discord-speech-recognition";
import { Client, Guild, TextChannel, User } from "discord.js";

import { PlaySoundEffect, player } from "../audio/SoundEffectPlayer";

import { Print } from "../utils/Print";
import { audioclips } from "../utils/audioclips";
import CheckForBadWords from "../utils/CheckForBadWords";
import { OffenceEnum } from "../Database/schemas/offencesmodel.types";
import CheckForGoodWords from "../utils/CheckForGoodWords";
import { Readable } from "node:stream";
import {
  AudioPlayerStatus,
  createAudioResource,
  getVoiceConnection,
  StreamType,
} from "@discordjs/voice";

import { speak } from "../audio/localTextToSpeech";
import socket from "../utils/socket";

// What the bot says when the text backend doesn't answer in time.
const DEFAULT_REPLY = "Hyvä fiilis, onko sulla hyvä fiilis!!";
const BACKEND_TIMEOUT_MS = 10_000;

// Spoken replies waiting for their turn, as 48 kHz stereo PCM.
// The player is shared with the sound effects, so a reply also waits for an
// effect to finish instead of cutting it off.
const speechQueue: Buffer[] = [];

const playNextSpeech = () => {
  if (player.state.status !== AudioPlayerStatus.Idle) return;
  const next = speechQueue.shift();
  if (next) {
    player.play(
      createAudioResource(Readable.from([next]), { inputType: StreamType.Raw })
    );
  }
};

// Stays registered for the bot's whole lifetime, so the queue keeps moving
// even after it has been empty.
player.on(AudioPlayerStatus.Idle, playNextSpeech);

const say = async (text: string) => {
  try {
    const pcm = await speak(text);
    if (!pcm) return;
    speechQueue.push(pcm);
    playNextSpeech();
  } catch (error) {
    Print("Text-to-speech failed: " + error);
  }
};

const tryToSend = async (channel: TextChannel, msg: string, author: User) => {
  const name = channel.guild.name;

  if (typeof channel !== "undefined") {
    channel.send(msg);
  } else {
    Print(
      "On server: " +
        name +
        " : error writing to text channel please register channel first with /configure command"
    );
    author.send(
      "On server: " +
        name +
        " : error please register channel first with /configure command"
    );
  }
};

const runCommand = async (
  client: Client,
  word: string,
  getsReplacedBy: string,
  msg: string,
  guild: Guild,
  author: User
) => {
  if (msg.toLowerCase().startsWith(word.toLowerCase())) {
    const whatWrite = msg?.replace(
      word,
      (await fetchPrefix(guild.id)) + " " + getsReplacedBy
    );
    const chatChannel = await fetchTextChannel(guild.id);

    if (chatChannel) {
      const channel = client.channels.cache.get(chatChannel) as TextChannel;
      tryToSend(channel, whatWrite, author);
    }
  }
};
const runCommandSimple = async (
  client: Client,
  word: string,
  printsCommand: string,
  msg: string,
  guild: Guild,
  author: User
) => {
  if (msg.toLowerCase().startsWith(word.toLowerCase())) {
    const whatWrite = (await fetchPrefix(guild.id)) + " " + printsCommand;
    const chatChannel = await fetchTextChannel(guild.id);

    if (chatChannel) {
      const channel = client.channels.cache.get(chatChannel) as TextChannel;
      tryToSend(channel, whatWrite, author);
    }
  }
};

const audioCommands = (msg: VoiceMessage) => {
  audioclips.forEach((clip: string) => {
    if (msg.content?.toLowerCase().includes(clip)) {
      PlaySoundEffect(msg.guild, "./public/" + clip + ".mp3");
    }
  });
};

export default (client: Client): void => {
  client.on("speech", async (msg: VoiceMessage) => {
    // If bot didn't recognize speech, content will be empty
    if (!msg.content) return;

    const guild = msg.guild;
    const message = msg.content[0].toUpperCase() + msg.content.substring(1);
    const author = msg.author;

    CheckForBadWords(
      msg.content.toLowerCase(),
      msg.author,
      msg.guild,
      OffenceEnum.oral
    );
    CheckForGoodWords(msg.content, msg.author, msg.guild);

    if (msg.content.toLowerCase().startsWith("perjantai")) {
      const connection = getVoiceConnection(guild.id);

      if (connection) {
        connection.subscribe(player);
      }

      // Ask the text backend for a reply; if it doesn't answer in time
      // (down, disconnected, or empty reply), say the default line instead.
      socket
        .timeout(BACKEND_TIMEOUT_MS)
        .emit(
          "backend_generate_text",
          msg.content.replace(/^perjantai/i, "").trimStart() + "\n",
          (err: Error | null, text: string) => {
            if (err || typeof text !== "string" || !text.trim()) {
              Print("Backend didn't answer, playing default reply");
              say(DEFAULT_REPLY);
              return;
            }
            Print("Received text from backend: " + text);
            say(text.substring(0, 200));
          }
        );
      Print("tried to emit a message to backend");
    }

    // do some loop here idk its been too long
    runCommand(client, "Soita", "play", message, guild, author);
    runCommandSimple(client, "Banaani on", "skip", message, guild, author);
    runCommandSimple(client, "Skippaa", "skip", message, guild, author);
    runCommandSimple(client, "Tyhjennä", "clear", message, guild, author);

    audioCommands(msg);

    //implement jail for badwords

    Print(msg.author.username + ": " + msg.content);
  });
};
