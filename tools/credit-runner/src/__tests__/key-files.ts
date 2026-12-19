import { execFileSync } from "node:child_process";
import { chmod } from "node:fs/promises";
import { userInfo } from "node:os";

// A test's own key and token files, made private or open on purpose, the way
// each platform's CI reads them (keyFileExposure: icacls on Windows, the mode
// elsewhere). A temporary folder can grant more than its owner, so a file the
// code must accept is made private first, as setup-keys.ps1 leaves a key.

/** Only its owner may open it: inherited grants removed, the owner as keyFileExposure names it. */
export async function makePrivate(file: string): Promise<void> {
  if (process.platform === "win32") {
    const owner = `${process.env.USERDOMAIN ?? ""}\\${userInfo().username}`;
    execFileSync("icacls", [file, "/inheritance:r", "/grant:r", `${owner}:F`], { windowsHide: true });
  } else {
    await chmod(file, 0o600);
  }
}

/** Everyone may read it (on Windows, Everyone by its well-known SID). */
export async function exposeToEveryone(file: string): Promise<void> {
  if (process.platform === "win32") execFileSync("icacls", [file, "/grant", "*S-1-1-0:R"], { windowsHide: true });
  else await chmod(file, 0o644);
}
