import { createRequire } from "node:module";

/** The part of Testing Library that says how long `findBy…` and `waitFor` wait. */
interface Waits {
  readonly configure: (settings: { readonly asyncUtilTimeout: number }) => void;
}

function hasWaits(settings: unknown): settings is Waits {
  return typeof settings === "object" && settings !== null && "configure" in settings && typeof settings.configure === "function";
}

/** As long as a browser test waits for what it expects. */
export const PAGE_WAIT_MS = 5_000;

/**
 * What a page test waits for has five seconds to come, not the library's one: on a machine at half speed a whole page
 * needed that second for itself (27 December 2026). A wait is over as soon as the thing is there, so only a test that
 * fails takes longer for it. Its settings alone are read here: the library as a whole, for every test file, made the
 * suite a tenth slower.
 */
export function waitsHaveTime(): void {
  const settings: unknown = createRequire(createRequire(import.meta.url).resolve("@testing-library/react"))("@testing-library/dom/dist/config.js");
  if (!hasWaits(settings)) throw new Error("Testing Library no longer takes how long to wait (src/test/page-waits.ts)");
  settings.configure({ asyncUtilTimeout: PAGE_WAIT_MS });
}
