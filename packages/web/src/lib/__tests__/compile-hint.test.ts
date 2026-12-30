import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { SourceMap } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build, type Plugin, type Rollup } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COMPILED_AS_THEY_COME, COMPILE_HINT, compiledAsTheyCome } from "../compile-hint.js";
import { homeRoutePreloadPlugin } from "../home-route-preload-plugin.js";

// ---------------------------------------------------------------------------
// Chrome compiles a script while it comes only if the script begins with one
// certain line. Whether it does cannot be read off a source: Vite writes a line
// of its own at the top at the very end of a build. So a small site with the
// app's own file names is built here for real.
// ---------------------------------------------------------------------------

const PAGES = [
  "/src/pages/RoomsHomePage.tsx",
  "/src/pages/EditorPage.tsx",
  "/src/lib/planner-route-start.ts",
  ...COMPILED_AS_THEY_COME,
] as const;
const MAIN = "/src/main.ts";
const DAY_BOARD = "/src/pages/hallkeeper/DayBoardRoute.tsx";
const DIARY = "/src/pages/diary/DiaryBoardPage.tsx";
/** What two staff pages share gets a script of its own. */
const SHARED = "/src/components/venue-hours.ts";
const ON_PAPER = "/src/pages/hallkeeper/print.ts";

const SITE: Readonly<Record<string, string>> = {
  "/index.html": '<!doctype html><html><head><title>Site</title><!-- home-route-preload --></head><body><script type="module" src="/src/main.ts"></script></body></html>',
  // With a style sheet of its own, as the app's page has: the plugin may count on one.
  [MAIN]: `import "./main.css";\nconst pages: Record<string, () => Promise<unknown>> = {\n${PAGES.map((page) => `  "${page}": () => import(".${page.slice("/src".length)}"),`).join("\n")}\n};\nvoid pages[location.hash]?.();\n`,
  "/src/main.css": "body { margin: 0; }\n",
  ...Object.fromEntries(PAGES.map((page) => [page, `document.title = "${page}";\n`])),
  [SHARED]: 'export function hours(): string {\n  return document.title + " is open from nine";\n}\n',
  // A page that opens something with a style of its own: at the top of this one Vite writes its line.
  [DAY_BOARD]: '\nimport { hours } from "../../components/venue-hours.js";\nexport function board(): never {\n  void import("./print.js");\n  throw new Error("no board today: " + hours());\n}\nboard();\n',
  [DIARY]: 'import { hours } from "../../components/venue-hours.js";\ndocument.title = hours();\n',
  [ON_PAPER]: 'import "./print.css";\ndocument.title = "on paper";\n',
  "/src/pages/hallkeeper/print.css": "h1 { margin: 0; }\n",
};

let site = "";

async function put(file: string, text: string): Promise<void> {
  const path = join(site, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, "utf-8");
}

interface Built {
  readonly scripts: readonly Rollup.OutputChunk[];
  readonly output: Rollup.RollupOutput["output"];
}

async function built(plugin: Plugin): Promise<Built> {
  const result = await build({
    root: site, configFile: false, logLevel: "silent", plugins: [plugin],
    build: { write: false, sourcemap: "hidden", target: "es2022" },
  });
  const { output } = (Array.isArray(result) ? result[0] : result) as Rollup.RollupOutput;
  return { output, scripts: output.filter((file) => file.type === "chunk") };
}

/** The script that a source ended up in. */
function script({ scripts }: Built, source: string): Rollup.OutputChunk {
  const found = scripts.filter(({ moduleIds }) => moduleIds.some((id) => id.replace(/\\/gu, "/").endsWith(source)));
  const [only] = found;
  if (only === undefined || found.length > 1) throw new Error(`${String(found.length)} scripts for ${source}`);
  return only;
}

/** A script names others by their contents: "./index-Cy0sqekP.js". */
function withoutMarks(code: string): string {
  return code.replace(/-[\w-]{8}\.(?=js|css)/gu, ".");
}

/** Where the source map says that a word of a script was written. */
function writtenAt(one: Built, source: string, word: string): { readonly file: string; readonly line: number } {
  const { fileName, code } = script(one, source);
  const map = one.output.find((file) => file.fileName === `${fileName}.map`);
  if (map?.type !== "asset") throw new Error(`no source map for ${fileName}`);
  const lines = code.split("\n");
  const line = lines.findIndex((text) => text.includes(word));
  const entry = new SourceMap(JSON.parse(String(map.source)) as ConstructorParameters<typeof SourceMap>[0]).findEntry(line, lines[line]?.indexOf(word) ?? 0);
  if (!("originalLine" in entry)) throw new Error(`the source map knows nothing of ${word}`);
  return { file: entry.originalSource, line: entry.originalLine + 1 };
}

const HAVE_IT = [MAIN, SHARED, ...COMPILED_AS_THEY_COME] as const;
const HAVE_NONE = ["/src/pages/RoomsHomePage.tsx", "/src/pages/EditorPage.tsx", "/src/lib/planner-route-start.ts", ON_PAPER] as const;

let withTheLine: Built;
let without: Built;

beforeAll(async () => {
  site = join(await realpath(await mkdtemp(join(tmpdir(), "compile-hint-"))), "site");
  for (const [file, text] of Object.entries(SITE)) await put(file, text);
  withTheLine = await built(homeRoutePreloadPlugin());
  without = await built({ ...homeRoutePreloadPlugin(), renderChunk: undefined, augmentChunkHash: undefined, generateBundle: undefined });
}, 60_000);

afterAll(async () => {
  if (site !== "") await rm(dirname(site), { recursive: true, force: true });
});

describe("the line that has Chrome compile a script while it comes", () => {
  it.each(HAVE_IT)("comes first in %s", (source) => {
    expect(script(withTheLine, source).code.startsWith(COMPILE_HINT)).toBe(true);
    expect(withoutMarks(script(withTheLine, source).code.slice(COMPILE_HINT.length))).toBe(withoutMarks(script(without, source).code));
  });

  // In the small site a staff page imports the entry, as they do in the app today. Nothing holds them to it.
  it("comes first in all that every page loads, also when no staff page imports it", () => {
    const made = (fileName: string, source: string, more: { readonly isEntry?: boolean; readonly imports?: string[] } = {}) => (
      { fileName, moduleIds: [source], isEntry: more.isEntry ?? false, imports: more.imports ?? [] });
    expect([...compiledAsTheyCome([
      made("index.js", MAIN, { isEntry: true, imports: ["react.js"] }),
      made("react.js", "/node_modules/react/index.js"),
      made("about.js", "/src/pages/fresh/FreshPage.tsx"),
      ...COMPILED_AS_THEY_COME.map((page, i) => made(`staff-${String(i)}.js`, page)),
    ])].sort()).toEqual(["index.js", "react.js", ...COMPILED_AS_THEY_COME.map((_page, i) => `staff-${String(i)}.js`)].sort());
  });

  it("comes first even where Vite puts a line of its own on top", () => {
    expect(script(without, DAY_BOARD).code).toMatch(/^const __vite__mapDeps=/u);
    expect(script(withTheLine, DAY_BOARD).code.split("\n")[1]).toMatch(/^const __vite__mapDeps=/u);
  });

  it.each(HAVE_NONE)("is not in %s, which nobody may need", (source) => {
    expect(script(withTheLine, source).code).not.toContain(COMPILE_HINT.trim());
  });

  // Scripts are kept for a year under their names.
  it.each(HAVE_IT)("gives %s another name than without it", (source) => {
    expect(script(withTheLine, source).fileName).not.toBe(script(without, source).fileName);
  });

  it("leaves an error's own line where it was written", () => {
    const written = { file: expect.stringMatching(/hallkeeper\/DayBoardRoute\.tsx$/u) as string, line: 5 };
    expect(writtenAt(without, DAY_BOARD, "no board today")).toEqual(written);
    expect(writtenAt(withTheLine, DAY_BOARD, "no board today")).toEqual(written);
  });

  it("fails the build when one of the pages has no script of its own, rather than leaving the line out", async () => {
    await put(MAIN, (SITE[MAIN] ?? "").replace(/^.*DiaryBoardPage.*$/mu, ""));
    await expect(built(homeRoutePreloadPlugin())).rejects.toThrow(/no chunk for \/src\/pages\/diary\/DiaryBoardPage\.tsx/u);
  }, 60_000);
});
