# The web app (apps/web, SPA). Build from the repository root:
#   docker build -f infra/docker/web.Dockerfile --build-arg VITE_API_URL=http://localhost:8080 -t ignis-web .
FROM node:22.23.5-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/ui/package.json packages/ui/
COPY apps/web/package.json apps/web/
RUN corepack enable && pnpm install --frozen-lockfile --filter @ignis/web...

COPY packages/contracts/src packages/contracts/src
COPY packages/contracts/schema packages/contracts/schema
COPY packages/ui/src packages/ui/src
COPY apps/web/tsconfig.json apps/web/vite.config.ts apps/web/index.html apps/web/
COPY apps/web/public apps/web/public
COPY apps/web/src apps/web/src

ARG VITE_API_URL=http://localhost:8080
ARG VITE_DIRECTORY_URL=""
ARG VITE_API_HOST_SUFFIXES=""
ARG VITE_DEMO_LOGIN=""
ARG VITE_DOWNLOAD_URL=""
ENV VITE_API_URL=$VITE_API_URL \
    VITE_DIRECTORY_URL=$VITE_DIRECTORY_URL \
    VITE_API_HOST_SUFFIXES=$VITE_API_HOST_SUFFIXES \
    VITE_DEMO_LOGIN=$VITE_DEMO_LOGIN \
    VITE_DOWNLOAD_URL=$VITE_DOWNLOAD_URL

RUN pnpm --filter @ignis/web build

FROM nginx:1.27-alpine
COPY infra/docker/web.nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
