// Where the bench keeps its things, and which copy of the project it measures. Runs on any machine: nothing here names a folder of one.
//   TENX_HOME  the folder that holds bench/, sql/, results/ (this file's parent unless given)
//   TENX_TREE  a checkout of the project with its packages installed (TENX_HOME/wt/base unless given)
//   TENX_QUIET a file that means "start nothing now" while it exists (optional)
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const HOME = (process.env.TENX_HOME ?? resolve(dirname(fileURLToPath(import.meta.url)), "..")).replaceAll("\\", "/");
export const TREE = (process.env.TENX_TREE ?? `${HOME}/wt/base`).replaceAll("\\", "/");
export const RESULTS = `${HOME}/results`;
mkdirSync(RESULTS, { recursive: true });
export function waitForNoQuiet() {
  if (process.env.TENX_QUIET !== undefined && existsSync(process.env.TENX_QUIET)) { console.log("not now: the quiet flag stands"); process.exit(4); }
}
