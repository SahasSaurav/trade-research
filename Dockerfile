# syntax=docker/dockerfile:1

# Dependency stage: the full install, dev dependencies included, so the build
# stage can run tsc without an install of its own.
FROM node:26-alpine3.24 AS deps
WORKDIR /app
# better-sqlite3 has no prebuilt binary for this Node ABI on musl, so node-gyp
# compiles it from source and needs Python plus a C++ toolchain. That toolchain
# stays in this stage; only node_modules is copied into the later stages.
RUN apk add --no-cache --virtual .build-deps python3 make g++
COPY package.json package-lock.json ./
# Cache mount keeps the npm cache across rebuilds without adding an image layer.
RUN --mount=type=cache,target=/root/.npm \
	npm ci --no-audit --no-fund

# Build stage: compile the TypeScript. `npm run build` also rewrites the @src/*
# specifiers tsc leaves behind, so the emitted JavaScript runs on plain Node
# without tsx and without the TypeScript sources.
FROM node:26-alpine3.24 AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build

# Production dependencies only. Resolved in its own stage so the compiler and
# the test tooling never reach the runtime image.
FROM node:26-alpine3.24 AS prod-deps
WORKDIR /app
# Same reason as `deps`: the production install still has to compile the native
# addon, but this stage is not the final image, so the toolchain is discarded.
RUN apk add --no-cache --virtual .build-deps python3 make g++
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
	npm ci --omit=dev --no-audit --no-fund

# Development stage: the full install (tsx lives in devDependencies) plus the
# sources. Compose bind-mounts the tree over /app and runs tsx in watch mode, so
# a save re-runs the pipeline without a rebuild. Kept before the runtime stage so
# a plain `docker build` still targets production.
FROM node:26-alpine3.24 AS dev
WORKDIR /app
ENV NODE_ENV=development
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# The dev entry point: tsx watches the bind-mounted sources and re-runs on save.
ENTRYPOINT ["./node_modules/.bin/tsx", "watch", "src/index.ts"]

FROM node:26-alpine3.24 AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.json ./
# The job never shells out to npm, so drop the package manager from the image.
RUN rm -rf /usr/local/lib/node_modules/npm \
		/usr/local/bin/npm /usr/local/bin/npx \
		/usr/local/lib/node_modules/corepack /usr/local/bin/corepack \
		/opt/yarn*

# Compiled code only; the sources and the compiler stay in the build stage.
COPY --from=build /app/dist/src ./dist/src
# The research agents read their skills from disk at runtime.
COPY skills ./skills

# The only writable path is the context-store volume mounted at /data. Create it
# owned by node so the unprivileged process can write, and so a fresh named volume
# inherits that ownership when Docker seeds it.
RUN mkdir -p /data && chown node:node /data

# Run unprivileged. The job writes nothing to disk unless CONTEXT_DB_PATH points
# at /data; /app itself is not writable.
USER node

# Plain Node: the build already resolved the aliases, so no loader is needed.
# ENTRYPOINT, not CMD, so `docker run`/compose cannot replace the job; extra
# arguments are appended to it instead (e.g. `docker run trade-research --help`).
ENTRYPOINT ["node", "dist/src/index.js"]
