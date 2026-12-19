# Persistent Market Worker Dockerfile (for standalone VM / Docker deployment, NOT Vercel)
# Build from repository root:
#   docker build -f worker/worker.Dockerfile -t candlepulse-worker .

FROM node:22-alpine AS builder
WORKDIR /app

# Copy workspace manifests
COPY package.json package-lock.json* ./
COPY packages/core/package.json ./packages/core/
COPY worker/package.json ./worker/

# Install workspace dependencies (core + worker)
RUN npm ci --workspace=@candlepulse/core --workspace=@candlepulse/worker --include-workspace-root

# Copy source files
COPY packages/core ./packages/core
COPY worker ./worker

# Build worker TypeScript to dist/
RUN npm --workspace=@candlepulse/worker run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Run as non-root user
RUN addgroup -g 1001 -S candlepulse && adduser -S candlepulse -u 1001

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/core ./packages/core
COPY --from=builder /app/worker/package.json ./worker/package.json
COPY --from=builder /app/worker/dist ./worker/dist

USER candlepulse
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/health || exit 1

CMD ["node", "worker/dist/index.js"]
