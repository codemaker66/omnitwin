import { spawn, spawnSync } from "node:child_process";

/**
 * The delivery's child runner. Delivery needs a child's whole output (gh's
 * JSON, git's lists), not a tail. It never waits on a grandchild: once the
 * child has exited, its pipes get a short grace to drain, then the runner stops
 * waiting, so a process that inherited them cannot hang the tick. A child that
 * runs past its time is killed with everything it started.
 */

export interface ChildOutput {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ChildOptions {
  readonly timeoutMs?: number;
  /** After the child exits, how long its pipes may stay open before the runner stops waiting. */
  readonly exitGraceMs?: number;
}

const TIMEOUT_MS = 10 * 60_000;
const EXIT_GRACE_MS = 5_000;

/**
 * The environment variable names a child may inherit, compared case-insensitively
 * (Windows variable names are): what Windows, git, node and gh need, and nothing
 * the launching shell may also hold (session tokens, hosted-service tokens,
 * database URLs, GIT_* settings that would point git at another repository).
 */
const PASSED = new Set(
  [
    // Windows system
    "PATH",
    "PATHEXT",
    "SystemRoot",
    "SystemDrive",
    "windir",
    "ComSpec",
    "OS",
    "PROCESSOR_ARCHITECTURE",
    "PROCESSOR_IDENTIFIER",
    "NUMBER_OF_PROCESSORS",
    "ProgramData",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramW6432",
    "CommonProgramFiles",
    "CommonProgramFiles(x86)",
    "CommonProgramW6432",
    "ALLUSERSPROFILE",
    "PUBLIC",
    // The user's folders and identity (git and node look these up)
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "HOME",
    "APPDATA",
    "LOCALAPPDATA",
    "TEMP",
    "TMP",
    "TMPDIR",
    "USERNAME",
    "USERDOMAIN",
    "COMPUTERNAME",
    "USER",
    "LOGNAME",
    "SHELL",
    // Locale and terminal
    "LANG",
    "LANGUAGE",
    "LC_ALL",
    "LC_CTYPE",
    "TERM",
    "TZ",
    // Toolchain locations
    "PNPM_HOME",
    "NVM_HOME",
    "NVM_SYMLINK",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
    "XDG_DATA_HOME",
    "XDG_RUNTIME_DIR",
    // Network plumbing (no credentials)
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
  ].map((name) => name.toLowerCase()),
);

/** The allow-listed part of a parent environment (PASSED); nothing else reaches a child. */
export function allowListedEnv(parent: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(parent)) {
    if (value !== undefined && PASSED.has(name.toLowerCase())) env[name] = value;
  }
  return env;
}

/** Kills a process and everything it started (git spawns helpers, gh spawns git). */
function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // The group is already gone.
  }
}

/** A child with explicit arguments and no shell; its whole output is kept. -1 is the code of a child killed or lost. */
export function runChild(cmd: string, args: readonly string[], cwd: string, env: Readonly<Record<string, string>>, options: ChildOptions = {}): Promise<ChildOutput> {
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const graceMs = options.exitGraceMs ?? EXIT_GRACE_MS;
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, [...args], {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      // On POSIX a new process group lets killTree take the whole tree down.
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let exitCode: number | null = null;
    let exited = false;
    let timedOut = false;
    let settled = false;
    let graceTimer: NodeJS.Timeout | undefined;

    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      const err = Buffer.concat(stderr).toString("utf8");
      resolve({
        code: exitCode ?? -1,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: timedOut ? `${err}\n(stopped after ${String(Math.round(timeoutMs / 60_000))} minutes)` : err,
      });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      // Once the process has exited its pid may already belong to something else.
      if (!exited) killTree(child.pid);
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr.push(chunk);
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      reject(error);
    });
    child.on("exit", (code) => {
      exited = true;
      exitCode = code;
      graceTimer = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish();
      }, graceMs);
    });
    child.on("close", (code) => {
      exitCode ??= code;
      finish();
    });
  });
}
