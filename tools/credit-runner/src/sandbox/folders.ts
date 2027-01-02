import { rename } from "node:fs/promises";
import path from "node:path";

/** Whether `child` is `parent` or inside it (both whole paths of one kind, real or as written; Windows compares without case). */
export function isInsideFolder(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  // A child named "..keys" is inside; ".." and "..\x" are not, and neither is another drive (an absolute relative path).
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** What Windows answers while a virus scanner or an editor, say, has the file open for a moment. */
const HELD: ReadonlySet<unknown> = new Set(["EPERM", "EACCES", "EBUSY"]);

/** Renames `from` to `to`, trying for about three seconds while another program holds it. */
export async function renameHeld(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (attempt === 8 || !(error instanceof Error && "code" in error && HELD.has(error.code))) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}
