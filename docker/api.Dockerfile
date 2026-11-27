# syntax=docker/dockerfile:1
# Builds one image that runs both the API and the worker.
FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache openssl

COPY package.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN npm install --no-audit --no-fund \
    -w @freezer/api -w @freezer/worker -w @freezer/db -w @freezer/shared \
    --include-workspace-root

COPY packages ./packages
COPY apps/api ./apps/api
COPY apps/worker ./apps/worker

RUN npm run build -w @freezer/shared \
 && npm run generate -w @freezer/db \
 && npm run build -w @freezer/db \
 && npm run build -w @freezer/api \
 && npm run build -w @freezer/worker

ENV NODE_ENV=production
EXPOSE 4000

CMD ["node", "apps/api/dist/main.js"]
