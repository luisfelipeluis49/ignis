# The backend image: one image, three services (AGENTS.md 10.10, D-008).
# Build from the repository root:
#   docker build -f infra/docker/Dockerfile -t ignis-core .
# It holds no secrets and no .env files (see .dockerignore): configuration comes from the
# environment at run time.
#
# The default command is the gateway. The other services override it:
#   bun --no-env-file --no-install src/workers/main.ts
#   bun --no-env-file --no-install src/practice/main.ts

# The pnpm workspace is installed with real Node and pnpm (version from packageManager).
FROM node:22.24.0-slim AS install
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/contracts/package.json packages/contracts/
COPY services/core/package.json services/core/
# Production dependencies only. This also leaves out the npm "bun" package: the runtime
# image brings its own Bun.
RUN corepack enable && pnpm install --frozen-lockfile --prod
COPY packages/contracts/src packages/contracts/src
COPY packages/contracts/schema packages/contracts/schema
COPY services/core/src services/core/src

FROM oven/bun:1.5.0
# No crash reports or telemetry from Bun.
ENV NODE_ENV=production DO_NOT_TRACK=1 PORT=8080
# Copied whole: pnpm's node_modules are relative symlinks across the tree.
# Owned by root, so the service cannot modify its own code.
COPY --from=install /app /app
# The certificate authorities of RDS (public), for sslmode=verify-full in a database URL.
ADD --chmod=0444 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/rds-global-bundle.pem
WORKDIR /app/services/core
# The voice models of the practice service (src/practice/models.json): downloaded here, and the
# build fails unless each has its recorded sha256.
RUN ["bun", "--no-env-file", "--no-install", "src/practice/fetch-models.ts"]
USER 1000:1000
EXPOSE 8080
# No shell wrapper: Bun is PID 1 and receives SIGTERM itself.
ENTRYPOINT []
CMD ["bun", "--no-env-file", "--no-install", "src/gateway/main.ts"]
