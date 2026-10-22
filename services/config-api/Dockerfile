FROM node:24.19.0-bookworm-slim
WORKDIR /workspace
COPY services/config-api services/config-api
COPY packages/foundation-config packages/foundation-config
USER node
ENV CONFIG_API_CONFIG_FILE=/config/config.json BIND_HOST=0.0.0.0 PORT=9800
EXPOSE 9800
CMD ["node", "services/config-api/server.mjs"]
