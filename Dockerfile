# Owner: VSA
# Discord: ._vsa
# GitHub: https://github.com/VSA-codin
# VSA Core (vsa-idle) as a container. NOT BUILT OR RUN by the author yet: see docs/VERIFY.md.
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    VSA_IDLE_DIR=/data \
    VSA_IDLE_WEB=1 \
    VSA_IDLE_WEB_HOST=0.0.0.0

WORKDIR /app
COPY package.json package-lock.json ./
COPY r4r/package.json ./r4r/package.json
RUN npm ci --omit=dev && npm cache clean --force

COPY bin ./bin
COPY src ./src
COPY r4r ./r4r
COPY twofa ./twofa

# Tokens, config and statistics live in /data (a volume). The program runs as the unprivileged "node" user.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node

EXPOSE 8787
CMD ["node", "bin/vsa-idle.js", "run"]
