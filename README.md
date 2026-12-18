# Torstai
DiscordJS bot, intended to be used with voice commands

# How to install

###### 1 create .env file from .env.example with your discord api token
###### 2 create mongodb cluster and get a connection token for .env file
###### 3 npm install
###### 4 npm run models (downloads the speech recognition models, about 640 MB, into ./models)
###### 5 npm start

# Speech recognition

###### Voice is recognised on the machine running the bot, no audio is sent to any online service.
###### It uses the NVIDIA Parakeet TDT 0.6b v3 model through sherpa-onnx, with a Silero voice filter in front of it.
###### It needs about 2 CPU threads (ASR_THREADS in .env).
###### To try it on an audio file without Discord: npm run transcribe path/to/file.ogg

# Usage In your server

###### First of all you should configure the bot with /configure, 
###### if you want the bot to communicate with your music bot make sure to add command prefix that it uses.
###### The bot should now follow you around the server.

# Words that it currently Knows

## Soita
###### calls the play command of the music bot

## Skippaa / Banaani on
###### calls the skip command of the music bot

## tyhjennä
###### calls the clear command of the music bot

# Language Settings

###### The speech model detects the spoken language by itself, it understands Finnish, English and 23 other European languages
###### Almost all commands are made with finnish in mind but some ones might with other languages too use with discretion
