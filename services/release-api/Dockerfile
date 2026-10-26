FROM node:24.19.0-bookworm-slim AS contracts
WORKDIR /build/contracts
COPY packages/module-contracts/package.json packages/module-contracts/README.md packages/module-contracts/CHANGELOG.md ./
COPY packages/module-contracts/artifact-manifest.mjs packages/module-contracts/artifact-manifest.d.mts ./
COPY packages/module-contracts/platform-artifact-policy.mjs packages/module-contracts/platform-artifact-policy.d.mts ./
RUN npm pack --pack-destination /tmp

FROM node:24.19.0-bookworm-slim
WORKDIR /workspace/services/release-api
COPY services/release-api/package.json ./
COPY --from=contracts /tmp/foundation-module-contracts-0.1.0-next.0.tgz /tmp/contracts.tgz
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund /tmp/contracts.tgz && rm /tmp/contracts.tgz
COPY services/release-api/*.mjs ./
USER node
ENV BIND_HOST=0.0.0.0 PORT=9500 RELEASE_DATA_DIR=/data RELEASE_CONFIG_FILE=/config/release.json
EXPOSE 9500
CMD ["node", "server.mjs"]
