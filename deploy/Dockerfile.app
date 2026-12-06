# API and worker (same image, different command). Build from the repository root:
#   docker build -f deploy/Dockerfile.app .
FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production

# Manifests first, so dependencies are cached until one of them changes.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/chain/package.json packages/chain/
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/mail/package.json packages/mail/
COPY tools/migrate-bot/package.json tools/migrate-bot/
COPY e2e/package.json e2e/
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY tsconfig.base.json ./
COPY packages packages
COPY apps/api apps/api
COPY apps/worker apps/worker
COPY tools tools

# Uploaded images and reports live in a volume mounted here.
RUN mkdir -p /data/uploads && chown node:node /data/uploads
USER node
EXPOSE 3000
CMD ["node_modules/.bin/tsx", "apps/api/src/index.ts"]
