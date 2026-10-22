FROM node:24-bookworm-slim
WORKDIR /workspace/services/debug-api
COPY services/debug-api/package*.json ./
RUN npm ci --omit=dev
COPY services/debug-api/*.mjs ./
COPY packages/foundation-debug/src /workspace/packages/foundation-debug/src
USER node
ENV BIND_HOST=0.0.0.0 PORT=9300 DEBUG_DATA_DIR=/data DEBUG_HOSTS_FILE=/config/hosts.json
EXPOSE 9300
CMD ["node", "server.mjs"]
