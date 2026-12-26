# Owner: VSA
# Discord: ._vsa
# GitHub: https://github.com/VSA-codin
# VSA Core (vsa-idle) as a container. NOT BUILT OR RUN by the author yet: see docs/VERIFY.md.
FROM node:22-bookworm-slim

# One explicit folder per kind of data (src/paths.js reads these; backups use the same ones):
#   /data/vsa-idle config and state, /data/r4r-data bot database, /data/r4r-control R4R control files,
#   /data/r4r-secrets 2FA secrets (all in the volume mounted at /data), /keys the Vault keys (a second volume, never in a backup).
ENV NODE_ENV=production \
    VSA_IDLE_DIR=/data/vsa-idle \
    VSA_KEY_DIR=/keys \
    R4R_DATA_DIR=/data/r4r-data \
    R4R_CONTROL_DIR=/data/r4r-control \
    R4R_2FA_DIR=/data/r4r-secrets \
    VSA_IDLE_WEB=1 \
    VSA_IDLE_WEB_HOST=0.0.0.0 \
    VSA_IDLE_WEB_INSECURE_HTTP=1

WORKDIR /app
COPY package.json package-lock.json ./
COPY r4r/package.json ./r4r/package.json
RUN npm ci --omit=dev && npm cache clean --force

COPY bin ./bin
COPY src ./src
COPY r4r ./r4r
COPY twofa ./twofa

# Everything that must survive a rebuilt container is in a volume. The program runs as the unprivileged "node" user.
RUN mkdir -p /data/vsa-idle /data/r4r-data /data/r4r-control /data/r4r-secrets /keys \
    && chown -R node:node /data /keys && chmod 700 /keys /data/vsa-idle /data/r4r-secrets
VOLUME ["/data", "/keys"]
USER node

EXPOSE 8787
# The panel answers /api/auth without signing in; this only says "the process serves HTTP", nothing about accounts.
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8787/api/auth').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "bin/vsa-idle.js", "run"]
