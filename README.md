# CodeCore (Online Compiler)

A modular online code compiler and execution platform supporting **C++**, **Java**, **JavaScript**, and **Python**. Code is submitted from a browser editor, persisted in PostgreSQL, queued in Redis, compiled and executed by an isolated background worker, and polled back to the UI with separated `stdout`/`stderr`, exit code, signal, execution time, and memory metrics.

## Tech Stack

- **Frontend:** React 19, TypeScript, Bun, Tailwind CSS v4, CodeMirror 6, Axios
- **Backend:** Express 5, TypeScript, Bun, Prisma ORM (`@prisma/adapter-pg` + `pg.Pool`), Redis client
- **Worker:** Bun, TypeScript, Prisma ORM, Redis (`BLMOVE` queue + heartbeat), `g++`, `javac`/`java`, `node`, `python3`
- **Infrastructure:** PostgreSQL 16, Redis 7 (AOF persistence), Docker Compose

## Architecture

```
Browser (frontend :3000)
   │  POST /submission, GET /submission/:id, GET /health
   ▼
Express API (backend :8080) ──► PostgreSQL (Submission table via Prisma)
   │  LPUSH "problems"
   ▼
Redis Queue (redis :6379)
   │  BLMOVE "problems" -> "problems:processing"
   ▼
Worker (unprivileged "runner" user, isolated per-job temp dirs)
   │  compile & run (timeout / RSS memory / output caps)
   │  update Submission row (status, stdout, stderr, exitCode, signal, metrics)
   ▼
PostgreSQL
```

## Project Structure

```
CodeCore/
├── docker-compose.yml              # Full stack orchestration, resource caps & healthchecks
├── README.md
├── backend/
│   ├── index.ts                    # Slim Express entrypoint, security headers, graceful shutdown
│   ├── db.ts                       # Centralized pg.Pool + Prisma client
│   ├── Dockerfile
│   ├── .env.example                # Placeholder env configuration
│   ├── prisma/
│   │   ├── schema.prisma           # Submission model & SubmissionStatus enum
│   │   └── migrations/             # 5 incremental Prisma migrations
│   └── src/
│       ├── config.ts               # Centralized env vars, queue keys, validation limits
│       ├── lib/redis.ts            # Shared Redis client with exponential reconnect backoff
│       ├── middleware/rateLimit.ts # Redis-backed per-IP rate limiter for POST /submission
│       ├── validators/submission.ts# UUID & request payload validation (incl. NUL byte check)
│       └── services/
│           ├── health.ts           # Deep health check (backend, DB, Redis, worker, queue)
│           └── submissions.ts      # DB persistence + enqueue with failure rollback
├── worker/
│   ├── index.ts                    # Worker loop, heartbeat, retry, DLQ, crash recovery, shutdown
│   ├── db.ts                       # Centralized pg.Pool + Prisma client
│   ├── execution.ts                # Re-export barrel for src/execution/
│   ├── execution.test.ts           # 25 automated unit & integration tests (bun:test)
│   ├── Dockerfile                  # Installs toolchains & unprivileged runner user (uid 10001)
│   ├── .env.example
│   ├── prisma/schema.prisma        # Matches backend schema
│   └── src/
│       ├── config.ts               # Worker env config, queue keys, execution limits
│       └── execution/
│           ├── types.ts            # Execution/outcome types
│           ├── sandbox.ts          # runner uid/gid drop, sanitized env, isolated temp dirs
│           ├── classify.ts         # Status classification & human-readable error messages
│           ├── process.ts          # Spawn, timeout, RSS memory polling, OLE cap, NUL stripping
│           └── index.ts            # runSubmission orchestrator per language
└── frontend/
    ├── index.ts                    # Bun SPA server (default port 3000)
    ├── build.ts                    # Minified production bundler
    ├── Dockerfile
    └── src/
        ├── App.tsx                 # Main editor/input/output layout
        ├── frontend.tsx            # React root mount
        ├── index.html
        ├── components/
        │   ├── CodeEditor.tsx      # CodeMirror wrapper with Ctrl/Cmd+Enter shortcut
        │   ├── StatusBadge.tsx     # Status pill, icon, and label mapping
        │   └── ui/                 # shadcn UI primitives
        ├── hooks/
        │   └── useSubmission.ts    # Submission state, polling lifecycle & cleanup
        ├── lib/
        │   ├── api.ts              # Typed Axios client & error extractor
        │   ├── config.ts           # Backend URL, snippets, polling & editor limits
        │   ├── storage.ts          # Safe localStorage helpers + schema validation
        │   └── utils.ts            # Tailwind class-merging utility
        └── types/
            └── submission.ts       # Shared Submission types
```

## Quick Start (Docker Compose)

```bash
docker compose up -d --build
```

- **Frontend:** http://localhost:3000
- **Backend API:** http://localhost:8080
- **Health Check:** http://localhost:8080/health
- **PostgreSQL:** `localhost:5432` (volume `codecore_postgres_data`)
- **Redis:** `localhost:6379` (AOF enabled, volume `codecore_redis_data`)

Migrations run automatically when the `backend` container starts (`bunx prisma migrate deploy`).

To stop the stack: `docker compose down` (add `-v` only if you want to wipe database and Redis volumes).

## Local Development (Without Docker)

1. Start PostgreSQL and Redis locally.
2. **Backend:**
   ```bash
   cd backend
   bun install
   cp .env.example .env
   bunx prisma generate
   bunx prisma migrate deploy
   bun run dev
   ```
3. **Worker:**
   ```bash
   cd worker
   bun install
   cp .env.example .env   # DATABASE_URL and REDIS_URL must match backend/.env
   bunx prisma generate
   bun run dev
   ```
4. **Frontend:**
   ```bash
   cd frontend
   bun install
   bun run dev
   ```

## Environment Variables

### Backend (`backend/.env.example`)

| Variable | Example | Description |
|---|---|---|
| `DATABASE_URL` | `postgresql://user:password@localhost:5432/coderunner?schema=public` | PostgreSQL connection string |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection string |
| `PORT` | `8080` | Express API port |
| `FRONTEND_URL` | `http://localhost:3000` | Allowed CORS origin |
| `RATE_LIMIT_MAX` | `30` | Max `POST /submission` requests per window per IP |
| `RATE_LIMIT_WINDOW_SEC` | `60` | Rate limit window in seconds |

### Worker (`worker/.env.example`)

| Variable | Example | Description |
|---|---|---|
| `DATABASE_URL` | `postgresql://user:password@localhost:5432/coderunner?schema=public` | Same PostgreSQL DB as backend |
| `REDIS_URL` | `redis://localhost:6379` | Same Redis instance as backend |
| `EXECUTION_TIMEOUT_MS` | `10000` | Per-run wall-clock timeout (ms) |
| `MEMORY_LIMIT_MB` | `256` | Per-run RSS memory limit (MB) |
| `MAX_OUTPUT_LENGTH` | `50000` | Max combined output bytes before OLE termination |
| `MAX_JOB_ATTEMPTS` | `3` | Retry limit for transient infrastructure errors |
| `PYTHON_BIN` | `python3` | Python executable name |

## API Overview

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Returns `HEALTHY` / `DEGRADED` (`200`) or `UNHEALTHY` (`503`) with per-service status for `backend`, `database`, `redis`, `worker`, and `queue`. |
| `POST` | `/submission` | Validates `{ code, language, input?, userId?, questionId? }`, enforces rate limits, persists in PostgreSQL, enqueues to Redis. Returns `201 { message: "processing", id }`, `400`, `413`, `429`, or `503`. |
| `GET` | `/submission/:id` | Validates UUID format, returns `200 { submission }` (including `status`, `output`, `stdout`, `stderr`, `exitCode`, `signal`, `executionTimeMs`, `memoryKb`), `400`, or `404`. |

## Submission Statuses

| Status | Meaning |
|---|---|
| `processing` | Persisted and queued/executing |
| `success` | Completed with exit code `0` and no signal |
| `compile_error` | C++/Java compilation failed, or JS/Python raised syntax/indentation error on `stderr` |
| `runtime_error` | Killed by OS signal (`SIGFPE`, `SIGSEGV`, `SIGABRT`, etc.) or uncaught interpreter/JVM exception |
| `time_limit_exceeded` | Exceeded `EXECUTION_TIMEOUT_MS` and process group was killed |
| `memory_limit_exceeded` | Exceeded `MEMORY_LIMIT_MB` (RSS polling + container cap) and was killed |
| `output_limit_exceeded` | Exceeded `MAX_OUTPUT_LENGTH` bytes and was killed |
| `non_zero_exit` | Exited cleanly (no signal/crash traceback) with a non-zero exit code |
| `failure` | Internal worker/enqueue/unsupported-language failure |

## Testing & Verification

```bash
# Typecheck all services
docker exec codecore-frontend-1 bunx tsc --noEmit
docker exec codecore-backend-1 bunx tsc --noEmit
docker exec codecore-worker-1 bunx tsc --noEmit

# Production frontend build
docker exec codecore-frontend-1 bun run build

# Worker unit & integration tests (25 tests)
docker exec codecore-worker-1 bun test execution.test.ts

# Validate Docker Compose config
docker compose config --quiet
```

## Known Limitations

- **No authentication / authorization:** The app is an open IDE without user accounts, RBAC, or a submission-history list page.
- **Public multi-tenant isolation:** Worker execution drops privileges to `runner` (`uid 10001`), strips secrets from `env`, uses `0700` per-job dirs, and enforces container `mem_limit`/`cpus`/`pids_limit`/`no-new-privileges`. For public untrusted traffic, add network-disabled runner isolation (`network_mode: none`) or a kernel sandbox (`nsjail`/`isolate`/Firecracker).
- **Single-worker recovery:** Startup recovery of `problems:processing` assumes a single worker replica.
