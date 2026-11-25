# One node_modules, built on node:22-slim from the spike's own lock, copied into every runtime.
# Build: see run.sh (needs the named context "contracts" = packages/contracts, unmodified).
ARG BASE=node:22-slim
ARG OMIT=--omit=dev
# @discordjs/opus finds its binary by a directory named after the runtime's ABI number. The binary
# is N-API, so on other runtimes it is copied to the name they look for (a workaround, reported).
ARG OPUS_ALIAS=

FROM node:22-slim AS deps
ARG OMIT
WORKDIR /repo/bench/runtime-spike/app
COPY --from=contracts package.json /repo/packages/contracts/package.json
COPY --from=contracts src /repo/packages/contracts/src
COPY --from=contracts schema /repo/packages/contracts/schema
COPY --from=contracts examples /repo/packages/contracts/examples
COPY app/package.json app/package-lock.json ./
RUN npm ci $OMIT --install-links --onnxruntime-node-install-cuda=skip --no-audit --no-fund

FROM ${BASE}
WORKDIR /repo/bench/runtime-spike/app
COPY --from=deps /repo/bench/runtime-spike/app/node_modules ./node_modules
COPY app/package.json app/deno.json app/tsconfig.json ./
COPY app/src ./src
COPY app/test ./test
ARG OPUS_ALIAS
RUN if [ -n "$OPUS_ALIAS" ]; then cd node_modules/@discordjs/opus/prebuild && \
    cp -r node-v127-napi-v3-linux-x64-glibc-2.36 "$OPUS_ALIAS"; fi
