# RainyNest 生产镜像（Node 20 + Next.js 15 + SQLite）
# 构建：docker build -t rainynest .
# 运行：docker run -d -p 3000:3000 -v rainynest-data:/app/data rainynest
# 双进程（Web + 后台任务分离）：
#   1) Web：  docker run -d -p 3000:3000 -e RN_SCHEDULER_MODE=external -v rainynest-data:/app/data rainynest
#   2) Worker：docker run -d -e RN_SCHEDULER_MODE=external -v rainynest-data:/app/data rainynest npm run worker
# 全部运行时数据（db/uploads/emoji-library/plugins-db/plugins-json/cache/backups）都在 /app/data 下，只挂这一个卷

FROM node:20-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# 依赖层：保留 devDependencies，原因有两个
#   1) 启动时需要 prisma CLI 执行 migrate deploy（生产依赖里没有它，离线环境会失败）
#   2) 构建产物与运行时共用同一份依赖树，避免版本漂移
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci && npm cache clean --force

# 构建层（需要 devDependencies）
FROM base AS builder
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# 构建期仅需占位数据库；运行时挂载真实数据目录
ENV DATABASE_URL="file:../data/db/blog.db"
RUN mkdir -p data/db && npx prisma generate \
  && npx prisma generate --schema=prisma-analytics/analytics.prisma \
  && npm run build

# 运行层
FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV RN_DATA_DIR=/app/data
ENV DATABASE_URL="file:../data/db/blog.db"
ENV ANALYTICS_DATABASE_URL="file:../data/db/analytics.db"
COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma-analytics ./prisma-analytics
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.ts ./next.config.ts
RUN mkdir -p data/db data/uploads data/emoji-library data/plugins-db data/plugins-json data/upload-chunks data/cache data/backups \
  && chown -R node:node /app/data /app/.next
# 非 root 运行：数据卷里的文件属主与裸机部署的 1000 号用户一致，两种部署可互换
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# 启动前执行迁移与统计库初始化，再启动 Next
CMD ["sh", "-c", "npx prisma migrate deploy --schema=prisma/schema.prisma && node scripts/init-analytics-db.js && node node_modules/next/dist/bin/next start -p ${PORT}"]
