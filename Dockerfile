FROM node:22

WORKDIR /usr/src/app

# Speech recognition models (about 640 MB), in their own layer so they are
# only downloaded again when the download script changes.
COPY scripts/download-models.js scripts/
RUN node scripts/download-models.js

COPY package*.json ./

RUN yarn global add ts-node
RUN yarn

# Lets the speech recognition addon find its bundled libraries.
ENV LD_LIBRARY_PATH=/usr/src/app/node_modules/sherpa-onnx-linux-x64

COPY . .

CMD [ "ts-node", "src/Bot.ts" ]
