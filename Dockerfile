# L'image du hub. compose.yaml la lance, docs/INSTALLATION-DOCKER.md dit comment.
# Étage exécuté sur la machine qui construit, même pour l'image du Raspberry Pi : npm choisit les paquets du processeur visé.
FROM --platform=$BUILDPLATFORM node:26-slim AS dependencies
ARG TARGETARCH
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts : « prepare » appelle git, et better-sqlite3 livre déjà ses binaires (amd64 et arm64).
RUN case "$TARGETARCH" in amd64) cpu=x64 ;; *) cpu="$TARGETARCH" ;; esac \
    && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --os=linux --cpu="$cpu" \
    && mkdir /data

# Aucun RUN ici : l'image du Raspberry Pi se construit sans émuler son processeur.
FROM node:26-slim
LABEL org.opencontainers.image.source="https://github.com/ODehel/quiz-live-server"
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
# Le hub écrit quiz.db, uploads/, tls/ et logs/ dans son dossier courant, et y lit .env.
COPY --from=dependencies --chown=node:node /data /data
USER node
WORKDIR /data
VOLUME /data
EXPOSE 3000/tcp 47000/udp
ENTRYPOINT ["node", "--import", "file:///app/node_modules/tsx/dist/loader.mjs"]
CMD ["/app/src/index.ts"]
