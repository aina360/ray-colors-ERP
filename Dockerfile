# The whole ERP in one container: screens and API on one port ($PORT), PostgreSQL outside it.
FROM node:24-slim
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

COPY . .
RUN pnpm install --frozen-lockfile && npm run build

ENV NODE_ENV=production PORT=10000
EXPOSE 10000
CMD ["node", "scripts/start.mjs"]
