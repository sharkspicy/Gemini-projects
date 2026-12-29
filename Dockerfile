# 兼容 Oracle Cloud ARM64 (VM.Standard.A1.Flex) 与 AMD64 (E2.1.Micro)
# 注意：必须使用基于 glibc 的 Debian Bookworm 镜像（onnxruntime-node 不兼容 Alpine musl）
FROM node:24-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN ONNXRUNTIME_NODE_INSTALL=skip npm ci

COPY index.html postcss.config.js tailwind.config.js tsconfig.json tsconfig.server.json vite.config.ts ./
COPY src ./src
COPY server ./server
COPY shared ./shared

RUN npm run build && npm run build:server
RUN npm prune --omit=dev

FROM node:24-bookworm-slim AS runner

WORKDIR /app

# libgomp1 为 onnxruntime-node 在 Linux ARM64/AMD64 运行离线 PaddleOCR 的必需动态库
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates libgomp1 \
  && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

RUN mkdir -p /app/data/uploads /app/data/backups

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3100
ENV XTOOLS_DATA_DIR=/app/data
ENV XTOOLS_DIST_DIR=/app/dist

VOLUME ["/app/data"]
EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3100/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist-server/server/index.js"]
