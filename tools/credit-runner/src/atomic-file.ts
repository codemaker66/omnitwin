import { randomBytes } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";

const RETRYABLE = new Set(["EPERM", "EBUSY", "EACCES"]);
const RENAME_ATTEMPTS = 6;

function errorCode(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

/**
 * Rename over `to`. On Windows a scanner or an indexer can hold either file
 * for a moment, so a few short waits are worth it before giving up.
 */
export async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = errorCode(error);
      if (attempt >= RENAME_ATTEMPTS || typeof code !== "string" || !RETRYABLE.has(code)) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, 25 * attempt));
    }
  }
}

/**
 * Writes `text` next to `target` and renames it into place, so a reader sees
 * the old file or the new one, never half of either. The folder must exist.
 * The temporary file never survives a failure.
 */
export async function replaceFile(target: string, text: string): Promise<void> {
  const temp = `${target}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    await writeFile(temp, text, "utf8");
    await renameWithRetry(temp, target);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
