# The region directory (D-095, services/directory). Build from the repository root:
#   docker build -f infra/docker/directory.Dockerfile -t ignis-directory .
# No dependencies to install: only its own sources are copied (its imports of the contracts are
# types, erased at run time). No list is baked in: IGNIS_DIRECTORY_FILE names it at run time.
# The image needs /bin/sh, which Terraform uses to write that file (modules/directory).
FROM oven/bun:1.4.5
# No crash reports or telemetry from Bun.
ENV NODE_ENV=production DO_NOT_TRACK=1 PORT=8080
# Owned by root, so the service cannot modify its own code.
WORKDIR /app/services/directory
COPY services/directory/package.json ./
COPY services/directory/src src
USER 1000:1000
EXPOSE 8080
# No shell wrapper: Bun is PID 1 and receives SIGTERM itself.
ENTRYPOINT []
CMD ["bun", "--no-env-file", "--no-install", "src/main.ts"]
