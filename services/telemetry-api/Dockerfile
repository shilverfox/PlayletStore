# Build from repository root: docker build -f services/telemetry-api/Dockerfile .
FROM node:24-bookworm-slim
WORKDIR /app
COPY services/telemetry-api/package*.json services/telemetry-api/
RUN cd services/telemetry-api && npm ci --omit=dev --ignore-scripts
COPY services/telemetry-api/server.mjs services/telemetry-api/service.mjs services/telemetry-api/native-symbols.mjs services/telemetry-api/
COPY packages/foundation-observability/src/index.ts packages/foundation-observability/src/diagnostics.ts packages/foundation-observability/src/
RUN mkdir -p /data && chown node:node /data
USER node
ENV HOST=0.0.0.0 PORT=9400 TELEMETRY_DATABASE=/data/telemetry.sqlite
EXPOSE 9400
CMD ["node","services/telemetry-api/server.mjs"]
