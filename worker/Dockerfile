FROM oven/bun:1

WORKDIR /app

# System toolchain needed to actually EXECUTE submitted code:
# - g++         -> compiles C++ submissions
# - python3     -> runs Python submissions
# - nodejs      -> runs JS submissions (spawned as a separate `node` process,
#                  independent of the Bun runtime this worker itself runs on)
# - default-jdk -> compiles/runs Java submissions (javac + java)
RUN apt-get update && apt-get install -y --no-install-recommends \
    g++ \
    python3 \
    nodejs \
    default-jdk \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile

COPY . .

# Generates the typed Prisma client into ./generated/prisma.
RUN bunx prisma generate

# The worker writes temp source files here per submission — created fresh
# each run, no need to persist it across container restarts.
RUN mkdir -p code

CMD ["bun", "run", "index.ts"]
