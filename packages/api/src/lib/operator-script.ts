import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The arguments an operator typed. `pnpm <script> -- --flag` hands the "--" on
 * with the rest, and an argument reader takes everything after one for plain
 * words, so the first is dropped.
 */
export function operatorArguments(argv: readonly string[]): string[] {
  const typed = argv.slice(2);
  return typed[0] === "--" ? typed.slice(1) : typed;
}

/**
 * Whether node was started with this file, so that a script does its work when
 * it is run and nothing when a test imports it. Node names the main module by
 * its real path, so a start through a linked folder is compared by real path
 * too: taken for an import, the script would do nothing and still exit 0.
 */
export function startedWithThisFile(entry: string | undefined, moduleUrl: string): boolean {
  if (entry === undefined) return false;
  if (moduleUrl === pathToFileURL(resolve(entry)).href) return true;
  try {
    return moduleUrl === pathToFileURL(realpathSync(resolve(entry))).href;
  } catch {
    return false;
  }
}
