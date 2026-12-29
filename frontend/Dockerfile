FROM oven/bun:1.5.0

WORKDIR /app

COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile

COPY . .

ENV NODE_ENV=production

# Bun.serve() with an HTML import (see index.ts) bundles and serves the SPA
# directly — no separate static file server needed. NODE_ENV=production just
# disables hot-reload/dev console-forwarding.
EXPOSE 3000

CMD ["bun", "run", "index.ts"]
