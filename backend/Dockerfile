FROM oven/bun:1.5.0

WORKDIR /app

# Install dependencies first (better layer caching)
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile

# Copy the rest of the source
COPY . .

# Generates the typed Prisma client into ./generated/prisma.
# Requires internet access to fetch Prisma's engine binaries.
RUN bunx prisma generate

EXPOSE 8080

# Applies any pending migrations, then starts the API.
# Safe to run on every start: prisma migrate deploy is a no-op if the DB is
# already up to date.
CMD ["sh", "-c", "bunx prisma migrate deploy && bun run index.ts"]
