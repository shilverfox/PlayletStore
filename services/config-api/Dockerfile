FROM node:24.19.0-bookworm-slim
WORKDIR /workspace
COPY services/config-api services/config-api
COPY packages/foundation-config/package.json packages/foundation-config/package.json
COPY packages/foundation-config/dist packages/foundation-config/dist
# Normal local package installation consumes only the compiled public delivery.
# No workspace source alias or registry dependency is required by Config.
RUN npm install --offline --install-links --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund --no-save --package-lock=false ./packages/foundation-config
USER node
ENV CONFIG_API_CONFIG_FILE=/config/config.json BIND_HOST=0.0.0.0 PORT=9800
EXPOSE 9800
CMD ["node", "services/config-api/server.mjs"]
