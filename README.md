# Online Compiler

A minimal online code runner: submit C++, Java, JavaScript or Python code
from the browser, a worker executes it in a sandboxed subprocess, and the
result — success, compile error, runtime error, or timeout — is polled back
to the UI.

## Architecture

```
frontend/  React + Bun + Tailwind v4 SPA (the UI)
backend/   Express API — accepts submissions, writes to Postgres, queues to Redis
worker/    Long-running process — pops jobs from Redis, compiles/runs the code,
           writes the result back to Postgres
```

Both `backend` and `worker` talk to the **same** Postgres database (via Prisma)
and the **same** Redis instance (as a job queue, list key `"problems"`).

## Features

A CodeChef-IDE-style feature set, scoped to the four supported languages:

- **Real code editor** (CodeMirror) with syntax highlighting, line numbers,
  bracket matching, and auto-closing brackets for C++, Java, JavaScript, and
  Python.
- **Custom Input (stdin)** — type input your program reads via `cin`,
  `Scanner`, `input()`, etc. If left empty, your program still gets an
  immediate EOF on stdin rather than hanging.
- **Execution time & memory usage** shown next to the result, sampled per
  run (via `/proc/<pid>/status` on Linux — an approximation via periodic
  polling, not exact peak accounting).
- **Distinct result statuses**: Success, Compile Error, Runtime Error, Time
  Limit Exceeded (see table below) — not just a generic pass/fail.
- **Ctrl+Enter / Cmd+Enter** to run from the editor.
- **Light/dark theme toggle**, persisted across visits.
- **Font size control** for the editor.
- **Download** your code as a file, **upload** an existing file into the
  editor (confirmed before it overwrites anything), and **reset** to the
  default starter snippet (also confirmed).
- **Work is saved locally** (code per language, custom input, theme, font
  size) via `localStorage`, so a page refresh doesn't lose anything.

**Explicitly not included, and why:**
- **"Wrong Answer" / expected-output comparison** — there's no
  expected-answer field anywhere in this app; it runs your code and shows
  you stdout, it doesn't grade it against a reference.
- **Contest-style "Submit" against hidden test cases** — that needs a
  problem bank (statements, test cases, scoring) this app has no model for.
  What exists is the equivalent of CodeChef's "Run" button only.

If you want real grading (`expectedOutput` field + comparison step in the
worker + a pass/fail indicator), that's a well-defined follow-up — ask and
it can be added.

## Prerequisites

- [Bun](https://bun.com) v1.1+
- A PostgreSQL database
- A Redis instance
- `g++`, `node`, `python3`, and a JDK (`javac`/`java`) available on PATH
  wherever the **worker** runs (it shells out to these to compile/run
  submitted code — not needed if you use Docker, since the worker's
  Dockerfile installs all of these already)

## Supported languages

| Language   | How it runs                                    |
|------------|-------------------------------------------------|
| C++        | `g++` compile, then run the binary               |
| Java       | `javac`/`java` — submission **must** declare `public class Main` |
| JavaScript | `node`                                           |
| Python     | `python3`                                        |

## Submission result statuses

Each submission ends up in exactly one of these states:

| Status                | Meaning                                                  |
|------------------------|-----------------------------------------------------------|
| `success`              | Ran to completion with a zero exit code                  |
| `compile_error`        | Failed to compile (C++/Java), or an interpreter reported a syntax/indentation error (JS/Python) |
| `runtime_error`        | Compiled/parsed fine but crashed or exited non-zero while running |
| `time_limit_exceeded`  | Didn't finish within `EXECUTION_TIMEOUT_MS` (default 10s) and was killed |
| `failure`              | Catch-all for unexpected worker-side errors (e.g. malformed job, DB error) — not something a normal code submission should ever produce |

**What this does *not* do: detect "wrong output."** See the Features section
above — there is no expected-answer field anywhere in the schema.

JS/Python syntax-error detection works by pattern-matching the interpreter's
own error output (`SyntaxError`, `IndentationError`) since those languages
have no separate compile phase — a syntax error and a runtime error are both
just "the process exited non-zero" until you look at *what* it printed.

## Setup

### Option A — Docker (recommended, one command)

Requires only Docker installed. This spins up Postgres, Redis, the backend,
the worker, and the frontend together, fully networked.

```bash
docker compose up --build
```

Then open **http://localhost:3000**. The backend is on `:8080`, Postgres on
`:5432`, Redis on `:6379` (the last two are exposed to the host only for
optional local inspection with `psql`/`redis-cli`).

The backend container automatically runs `prisma migrate deploy` on startup,
so the database schema is created for you — no manual migration step needed.

To stop everything: `docker compose down` (add `-v` to also wipe the Postgres
volume and start fresh next time).

To rebuild after changing code: `docker compose up --build`.

**Note:** building the images requires internet access to download Prisma's
engine binaries (`bunx prisma generate` runs during the backend/worker image
build). This could not be executed in the review sandbox used to prepare this
project (its network policy blocks that download), so the Docker build itself
has not been run end-to-end — the Dockerfiles and compose file are correct by
inspection and match the same commands verified working locally, but please
run `docker compose up --build` yourself and let me know if anything surfaces.

### Option B — Run each service locally with Bun

1. **Backend**
   ```bash
   cd backend
   bun install
   cp .env.example .env   # fill in DATABASE_URL, REDIS_URL, PORT, FRONTEND_URL
   bunx prisma generate
   bunx prisma migrate deploy
   bun run dev
   ```

2. **Worker** (in a separate terminal)
   ```bash
   cd worker
   bun install
   cp .env.example .env   # DATABASE_URL and REDIS_URL must match backend's
   bunx prisma generate
   bun run dev
   ```

3. **Frontend** (in a separate terminal)
   ```bash
   cd frontend
   bun install
   bun run dev
   ```
   By default the UI expects the backend at `http://localhost:8080` — see
   `frontend/src/lib/config.ts` if you deploy the backend elsewhere.

## What this review covered

This project went through a full bug-fix + redesign pass, Docker support, and
a CodeChef-IDE-style feature pass (custom stdin, execution time/memory,
distinct error statuses, real code editor, theme/font/persistence). Notably
fixed, in roughly chronological order:

- The backend was constructing its own `PrismaClient` with the **Neon**
  driver adapter while `db.ts` (unused) and the worker both used the plain
  **Postgres** adapter — now unified on `@prisma/adapter-pg` everywhere.
- Frontend was pointed at the wrong backend port (mismatch would have made
  every request fail).
- The DB migration was missing the `createdAt`/`updatedAt` columns that
  `schema.prisma` declared — added a follow-up migration.
- The worker had no execution timeout, so an infinite-looping submission
  would hang the whole queue forever — added a hard timeout + output cap.
- Missing CORS, missing input validation, and a handful of frontend files
  (`lib/utils.ts`, `components.json`, `styles/globals.css`, real
  `package.json`/`tsconfig.json`) that were referenced but never actually
  provided — these were reconstructed to the standard shadcn/Tailwind v4
  conventions the rest of the code already assumed.
- The frontend's own stylesheet was never actually imported anywhere, so
  none of its styles were ever loading — fixed.
- Removed dead template boilerplate (`APITester.tsx`, an unrelated
  `/api/hello` demo route) left over from the Bun React scaffold.
- Added stdin ("Custom Input") support end-to-end: the old worker never
  piped any input to spawned processes, so any submitted program that tried
  to read stdin would hang until the timeout killed it.
- The original execution timeout only killed the direct child process, not
  any processes it might spawn — switched to POSIX process-group kill
  (`detached: true` + `process.kill(-pid)`), verified against a real
  infinite loop in this sandbox (killed cleanly at the configured timeout,
  not the default 10s).
- Added execution time and peak-memory tracking (sampled via
  `/proc/<pid>/status`), verified against a real ~50MB allocation in this
  sandbox (measured ~59MB peak RSS, consistent with expectations).

**What could not be verified in this review sandbox:** `prisma generate`,
`prisma migrate deploy`, and building the Docker images all require
downloading files from the internet (Prisma's engine binaries, apt packages,
Docker Hub base images) that this sandbox's network policy blocks. Backend
and worker code were typechecked against a local stub of the generated
client and pass cleanly, and the frontend was fully installed, built, and
smoke-tested with the real Bun CLI — but the actual database round-trip
(create/query a submission through Docker) and the Docker build itself have
not been executed. Run `docker compose up --build` with your own Docker
installation to complete that verification, and let me know what you see.
