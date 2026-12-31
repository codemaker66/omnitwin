import type { Rollup } from "vite";

// ---------------------------------------------------------------------------
// Has Chrome compile the scripts that matter while they come, not in the press.
//
// A page's code is asked for before anybody presses (route-ahead.ts). But a
// browser only skims a script that comes: it compiles a function when that is
// first called, and drawing a page calls about all of its functions at once, on
// the page's own thread. A script that begins with the line below is compiled
// whole as it comes, on another thread (Chrome 136 and later; to every other
// browser the line is a comment).
//
// Measured on 27 December 2026 with Chrome 147 and a phone's line of 9 Mbit/s, on
// a machine on which every thread was slowed about four times, compiling included,
// without the line and with it, middle / 90th of 16 presses: Enquiries to the Day
// Board 513 / 540 to 434 / 481 ms, a sheet to the Day Board 633 / 670 to 549 / 595.
// Opened by its address, the front page stood after 1,407 / 1,438 ms instead of
// 1,482 / 1,595, the Day Board after 2,724 / 2,848 instead of 2,907 / 3,067. On the
// four pages' own files alone it brought next to nothing: most of what they run is
// in files that they share. Compiled code takes memory, about 1 MB on every page
// and 2.5 on the staff's, so it is for scripts that are used as soon as they are
// there, and not for the whole site. On the planner's files it brought nothing:
// what the planner waits for is the line and the graphics card's programs.
//
// The line counts only where it comes first, and at the very end of a build
// Vite puts a line of its own at the top of a page that opens others
// (`__vite__mapDeps`). So this stands behind that. A script has its name by
// then, and names are made from contents and kept for a year: the name is told
// of the line beforehand. Its source map moves down with it, or every error
// from these scripts would be read one line off.
// ---------------------------------------------------------------------------

export const COMPILE_HINT = "//# allFunctionsCalledOnLoad\n";

/** The pages that staff move between all day, and the header above them. */
export const COMPILED_AS_THEY_COME: readonly string[] = [
  "/src/pages/hallkeeper/DayBoardRoute.tsx",
  "/src/pages/diary/DiaryBoardPage.tsx",
  "/src/pages/HallkeeperPage.tsx",
  "/src/components/dashboard/DashboardLayout.tsx",
];

type Script = Pick<Rollup.RenderedChunk, "fileName" | "imports" | "isEntry" | "moduleIds">;

/**
 * The scripts that begin with the line: what every page loads first, and all that the pages above are made of.
 * A page that has none is an error, not a silent loss.
 */
export function compiledAsTheyCome(scripts: readonly Script[]): ReadonlySet<string> {
  const byName = new Map(scripts.map((script) => [script.fileName, script]));
  const found = new Set<string>();
  const take = (script: Script | undefined): void => {
    if (script === undefined || found.has(script.fileName)) return;
    found.add(script.fileName);
    for (const name of script.imports) take(byName.get(name));
  };
  for (const script of scripts) if (script.isEntry) take(script);
  for (const source of COMPILED_AS_THEY_COME) {
    const page = scripts.find(({ moduleIds }) => moduleIds.some((id) => id.replace(/\\/gu, "/").endsWith(source)));
    if (page === undefined) throw new Error(`compile-hint: no chunk for ${source}; was the page renamed or inlined?`);
    take(page);
  }
  return found;
}

/** Writes the line into the finished scripts. */
export function writeCompileHints(bundle: Rollup.OutputBundle): void {
  const scripts = Object.values(bundle).filter((file) => file.type === "chunk");
  const chosen = compiledAsTheyCome(scripts);
  for (const script of scripts) {
    if (!chosen.has(script.fileName)) continue;
    script.code = COMPILE_HINT + script.code;
    if (script.map !== null) script.map.mappings = oneLineDown(script.map.mappings);
    const map = bundle[`${script.fileName}.map`];
    if (map?.type !== "asset") continue;
    const written = JSON.parse(typeof map.source === "string" ? map.source : new TextDecoder().decode(map.source)) as { mappings: string };
    map.source = JSON.stringify({ ...written, mappings: oneLineDown(written.mappings) });
  }
}

/** In a source map each line of the script ends in a semicolon. */
function oneLineDown(mappings: string): string {
  return `;${mappings}`;
}
