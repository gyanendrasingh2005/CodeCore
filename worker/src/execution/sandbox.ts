import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

export interface RunnerIdentity {
    uid: number;
    gid: number;
}

let cachedRunnerIdentity: RunnerIdentity | null | undefined;

/**
 * Resolves the dedicated unprivileged "runner" user created in the worker
 * Dockerfile so user code never executes as root or reads worker secrets.
 */
export function getRunnerIdentity(): RunnerIdentity | null {
    if (cachedRunnerIdentity !== undefined) return cachedRunnerIdentity;
    if (
        process.platform === "win32" ||
        typeof process.getuid !== "function" ||
        process.getuid() !== 0
    ) {
        cachedRunnerIdentity = null;
        return null;
    }

    try {
        const uid = Number(execFileSync("id", ["-u", "runner"], { encoding: "utf8" }).trim());
        const gid = Number(execFileSync("id", ["-g", "runner"], { encoding: "utf8" }).trim());
        if (Number.isInteger(uid) && Number.isInteger(gid) && uid > 0) {
            cachedRunnerIdentity = { uid, gid };
            return cachedRunnerIdentity;
        }
    } catch {
        // Unprivileged runner user not present (e.g. local dev outside Docker).
    }

    cachedRunnerIdentity = null;
    return null;
}

/**
 * Builds a minimal environment for untrusted code so worker secrets
 * (DATABASE_URL, REDIS_URL, etc.) are never exposed to submitted programs.
 */
export function buildSandboxEnv(runDir: string): NodeJS.ProcessEnv {
    if (process.platform === "win32") {
        return {
            PATH: process.env.PATH ?? "",
            SYSTEMROOT: process.env.SYSTEMROOT ?? "",
            TEMP: runDir,
            TMP: runDir,
        };
    }

    return {
        PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        HOME: runDir,
        TMPDIR: runDir,
        LANG: "C.UTF-8",
    };
}

export function createIsolatedRunDir(codeRootDir: string): string {
    fs.mkdirSync(codeRootDir, { recursive: true });
    const runDir = fs.mkdtempSync(path.join(codeRootDir, "job-"));
    const runner = getRunnerIdentity();
    if (runner) {
        fs.chownSync(runDir, runner.uid, runner.gid);
        fs.chmodSync(runDir, 0o700);
    }
    return runDir;
}

export function writeUserSourceFile(filepath: string, code: string): void {
    fs.writeFileSync(filepath, code);
    const runner = getRunnerIdentity();
    if (runner) {
        fs.chownSync(filepath, runner.uid, runner.gid);
    }
}

export function cleanupRunDir(runDir: string): void {
    fs.rmSync(runDir, { recursive: true, force: true });
}
