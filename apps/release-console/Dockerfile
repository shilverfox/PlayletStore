FROM node:24-bookworm-slim
WORKDIR /app
COPY apps/release-console/*.mjs apps/release-console/*.html apps/release-console/*.css ./
USER node
ENV HOST=0.0.0.0 PORT=9600 RELEASE_UPSTREAM=http://release-api:9500
EXPOSE 9600
CMD ["node","server.mjs"]
