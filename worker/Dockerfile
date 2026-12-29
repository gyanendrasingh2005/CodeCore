FROM oven/bun:1.5.0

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

# Create a dedicated unprivileged user ("runner") for compiling and executing
# untrusted user submissions so they cannot read /app source/secrets, list
# other users' job directories, or signal PID 1.
# - /app and /app/code use mode 0711 (traverse-only for non-root, no listing)
# - all worker source files and internal folders are restricted to root
RUN (id -u runner >/dev/null 2>&1 || useradd -m -u 10001 -s /bin/false runner) \
    && mkdir -p code \
    && chmod 0711 /app /app/code \
    && find /app -maxdepth 1 -type f -exec chmod 0600 {} + \
    && chmod 0700 /app/prisma /app/generated /app/node_modules

CMD ["bun", "run", "index.ts"]
