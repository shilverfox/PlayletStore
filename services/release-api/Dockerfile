FROM node:24.19.0-bookworm-slim
WORKDIR /workspace/services/release-api
COPY services/release-api/*.mjs services/release-api/package*.json ./
COPY packages/module-contracts/artifact-manifest.mjs /workspace/packages/module-contracts/artifact-manifest.mjs
USER node
ENV BIND_HOST=0.0.0.0 PORT=9500 RELEASE_DATA_DIR=/data RELEASE_CONFIG_FILE=/config/release.json
EXPOSE 9500
CMD ["node", "server.mjs"]
