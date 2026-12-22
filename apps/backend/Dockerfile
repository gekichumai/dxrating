# Build stage
# Pin digest for reproducibility — update periodically
FROM node:26.15.1-bookworm-slim@sha256:7aca44a7e957ff8170d0ea1fcfdc4c5828cd31927abd829007d4e5b668ad207e AS builder

# Reproducibility: SOURCE_DATE_EPOCH makes timestamps deterministic
ARG SOURCE_DATE_EPOCH=0
ENV SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH}

# Install dependencies needed for native modules (sharp, etc.)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    libcairo2-dev \
    libjpeg-dev \
    libpango1.0-dev \
    libgif-dev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy root workspace files
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# The pnpm of packageManager in package.json, the only place its version is written
RUN npm install -g "$(node -p "require('./package.json').packageManager")"
COPY patches ./patches

# Copy workspace package.json files
COPY packages/tsconfig/package.json ./packages/tsconfig/
COPY packages/api-contract/package.json ./packages/api-contract/
COPY packages/dxdata/package.json ./packages/dxdata/
COPY packages/maimai-domain/package.json ./packages/maimai-domain/
COPY packages/oneshot-renderer/package.json ./packages/oneshot-renderer/
COPY apps/backend/package.json ./apps/backend/

# Install dependencies (--frozen-lockfile ensures reproducible deps)
RUN pnpm install --frozen-lockfile

# Copy workspace source files
COPY packages/tsconfig ./packages/tsconfig
COPY packages/api-contract ./packages/api-contract
COPY packages/dxdata ./packages/dxdata
COPY packages/maimai-domain ./packages/maimai-domain
COPY packages/oneshot-renderer ./packages/oneshot-renderer
COPY apps/backend ./apps/backend

# Bundle the backend with esbuild (fast transpilation, type-checking done in CI)
# esbuild is deterministic for the same inputs
WORKDIR /app/apps/backend
RUN pnpm --filter @gekichumai/oneshot-renderer build
RUN pnpm build:bundle

# Production stage
FROM node:26.15.1-bookworm-slim@sha256:7aca44a7e957ff8170d0ea1fcfdc4c5828cd31927abd829007d4e5b668ad207e AS runner

# Install runtime dependencies for sharp and other native modules
RUN apt-get update && apt-get install -y --no-install-recommends \
    libcairo2 \
    libjpeg62-turbo \
    libpango-1.0-0 \
    libpangocairo-1.0-0 \
    libgif7 \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy root workspace files
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# The pnpm of packageManager in package.json, the only place its version is written
RUN npm install -g "$(node -p "require('./package.json').packageManager")"
COPY patches ./patches

# Copy workspace package.json files
COPY packages/tsconfig/package.json ./packages/tsconfig/
COPY packages/api-contract/package.json ./packages/api-contract/
COPY packages/dxdata/package.json ./packages/dxdata/
COPY packages/maimai-domain/package.json ./packages/maimai-domain/
COPY packages/oneshot-renderer/package.json ./packages/oneshot-renderer/
COPY apps/backend/package.json ./apps/backend/

# Install production dependencies only (include workspace deps such as @gekichumai/oneshot-renderer)
RUN pnpm install --filter @gekichumai/backend... --prod --frozen-lockfile

# Copy built application from builder
COPY --from=builder /app/apps/backend/dist ./apps/backend/dist
# Node maps stack frames to these paths; Sentry reads the files for source snippets.
COPY --from=builder /app/apps/backend/src ./apps/backend/src
COPY --from=builder /app/packages ./packages

# Copy necessary runtime files
COPY apps/backend/drizzle ./apps/backend/drizzle

WORKDIR /app/apps/backend

# Expose port
EXPOSE 3000

# Build metadata — injected by CI, used by /version endpoint
ARG GIT_COMMIT=unknown
ARG BUILD_URL=unknown
ARG REPO_URL=unknown
ARG BUILT_AT=unknown
ARG VERSION=unknown
ENV NODE_ENV=production
ENV GIT_COMMIT=${GIT_COMMIT}
ENV SENTRY_RELEASE=dxrating-backend@${GIT_COMMIT}
ENV BUILD_URL=${BUILD_URL}
ENV REPO_URL=${REPO_URL}
ENV BUILT_AT=${BUILT_AT}
ENV VERSION=${VERSION}

# Copy entrypoint script
COPY apps/backend/docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x docker-entrypoint.sh

# Start the application with native Node TypeScript stripping for source packages
CMD ["./docker-entrypoint.sh"]
