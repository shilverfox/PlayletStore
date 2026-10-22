# Site deployment must resolve NODE_IMAGE to an approved immutable sha256 digest.
ARG NODE_IMAGE
FROM ${NODE_IMAGE}
WORKDIR /app
COPY package.json ./
COPY packages ./packages
COPY services ./services
RUN cd services/debug-api && npm ci --omit=dev --ignore-scripts && cd ../telemetry-api && npm ci --omit=dev --ignore-scripts
RUN node --input-type=module -e "await import('./packages/tooling/ops-supervisor.mjs'); await import('./packages/tooling/ops-health.mjs'); await import('./packages/tooling/ops-check.mjs');"
USER node
ENTRYPOINT ["node", "packages/tooling/ops-supervisor.mjs", "serve", "/state"]
