import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// ---------------------------------------------------------------------------
// The packages this one stands beside, for the cases that hold it to their own
// code and not to a copy of it. They are read and run where they stand; none of
// them is imported by the package itself.
// ---------------------------------------------------------------------------

export const PACKAGES = join(import.meta.dirname, "../../../..");

/** A module of a neighbouring package, run as it stands. */
export async function beside<Module>(file: string): Promise<Module> {
  const loaded: unknown = await import(new URL(`../../../../${file}`, import.meta.url).href);
  return loaded as Module;
}

/** Every code file under a neighbouring package's folder, tests and built files left out: its path from the packages' folder, and its text. */
export function codeOf(folder: string): readonly { readonly file: string; readonly text: string }[] {
  return readdirSync(join(PACKAGES, folder), { withFileTypes: true }).flatMap((entry) => {
    const file = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return ["node_modules", "dist", "__tests__", "assets"].includes(entry.name) ? [] : codeOf(file);
    return /\.(?:ts|tsx|js|mjs|html)$/u.test(entry.name) && !entry.name.includes(".test.") ? [{ file, text: readFileSync(join(PACKAGES, file), "utf8") }] : [];
  });
}

/** The browser's lasting storage, as far as the neighbours use it. */
export function storageOver(kept: Map<string, string>): Storage {
  return {
    get length() { return kept.size; },
    key: (index) => [...kept.keys()][index] ?? null,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, text) => { kept.set(key, text); },
    removeItem: (key) => { kept.delete(key); },
    clear: () => { kept.clear(); },
  };
}

/** What a module meets as the browser's global while the act runs, and nothing of it afterwards. */
export function withGlobals<Result>(globals: Readonly<Record<string, unknown>>, act: () => Result): Result {
  const before = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  try {
    return act();
  } finally {
    for (const [name, was] of before) if (was === undefined) Reflect.deleteProperty(globalThis, name); else Object.defineProperty(globalThis, name, was);
  }
}
