import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The text of a run stored before version 2, as it was written (README.md). */
function stored(name: string): unknown {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), "utf8"));
}

/** Given as text to be read: a case reads it through today's schemas, as the server does. */
export interface StoredLayoutCheck { readonly context: unknown; readonly snapshot: unknown; readonly run: unknown }
export interface StoredEventArchitectRun { readonly request: unknown; readonly run: unknown }

export const storedLayoutCheck = (): StoredLayoutCheck => stored("layout-check-version-1.json") as StoredLayoutCheck;
export const storedEventArchitectRun = (): StoredEventArchitectRun => stored("event-architect-run-version-1.json") as StoredEventArchitectRun;
