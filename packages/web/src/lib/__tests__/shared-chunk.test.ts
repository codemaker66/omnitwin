import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { SourceMap } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sentryVitePlugin, type SentryVitePluginOptions } from "@sentry/vite-plugin";
import { build, type PluginOption, type Rollup } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { releaseMetaPlugin, settingsThatNameARelease } from "../release-meta-plugin.js";
import { sentryPlugins, sentryUploadOptions } from "../sentry-upload.js";
import { isOwnSource, modulesSharedWithTheEntry, type GraphModule, type ModuleGraph } from "../shared-chunk.js";
import { steadyMark, whatEachHolds } from "../steady-marks-plugin.js";

// ---------------------------------------------------------------------------
// What somebody who has been here before downloads after a release (T-1058).
//
// A script is kept for a year under a name made from its contents, so a
// visitor downloads again only the scripts whose names changed. Four things
// changed names that need not change, and none can be read off a source: the
// release's own name in each script, the same name among the settings that a
// library takes whole, every page importing the entry, and the reporter's marks
// following Rollup's count of the scripts. So a small site is built here with
// the real bundler, the real error reporter's plugin and the rules the app's
// build uses, and the names of its files are compared.
// ---------------------------------------------------------------------------

const ENTRY = "/site/src/main.tsx";

const SITE: Readonly<Record<string, string>> = {
  "index.html": '<!doctype html><html><head><title>Site</title></head><body><script type="module" src="/src/main.tsx"></script></body></html>',
  "src/main.tsx": 'import { say } from "./say.js";\nimport { pages } from "./router.js";\nsay("the entry");\nvoid pages[location.pathname]?.();\n',
  "src/router.ts": 'export const pages: Record<string, () => Promise<unknown>> = {\n  "/first": () => import("./first.js"),\n  "/second": () => import("./second.js"),\n};\n',
  "src/say.ts": 'import { stamp } from "./stamp.js";\nexport function say(words: string): void { document.title = stamp(words); }\n',
  "src/stamp.ts": 'export function stamp(words: string): string { return `${words} at ${String(Date.now())}`; }\n',
  "src/first.ts": 'import { say } from "./say.js";\nsay("the first page");\n',
  "src/second.ts": 'import "./second.css";\nimport { say } from "./say.js";\nimport { setting } from "./library.js";\nsay(`the second page ${String(setting(location.hash))}`);\n',
  "src/second.css": "h1 { margin: 0; }\n",
  // As the sign-in library looks its settings up.
  "src/library.ts": 'export function setting(name: string): unknown { return import.meta.env[name]; }\n',
};

/** What Vercel gives each build under the app's own prefix, and new with every release whatever it changed. */
const THE_RELEASES_OWN = [
  "VITE_SENTRY_RELEASE", "VITE_VERCEL_URL", "VITE_VERCEL_BRANCH_URL", "VITE_VERCEL_DEPLOYMENT_ID",
  "VITE_VERCEL_GIT_COMMIT_SHA", "VITE_VERCEL_GIT_PREVIOUS_SHA", "VITE_VERCEL_GIT_COMMIT_MESSAGE",
  "VITE_VERCEL_GIT_COMMIT_AUTHOR_NAME", "VITE_VERCEL_GIT_COMMIT_AUTHOR_LOGIN", "VITE_VERCEL_GIT_PULL_REQUEST_ID",
] as const;

let site = "";

async function put(file: string, text: string, root = site): Promise<void> {
  const path = join(root, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, "utf-8");
}

beforeAll(async () => {
  site = join(await realpath(await mkdtemp(join(tmpdir(), "returning-visitor-"))), "site");
  for (const [file, text] of Object.entries(SITE)) await put(file, text);
});

afterAll(async () => {
  if (site !== "") await rm(dirname(site), { recursive: true, force: true });
});

afterEach(() => { vi.unstubAllEnvs(); });

interface Built {
  /** By name. Two scripts may have one name; `all` holds both. */
  readonly scripts: ReadonlyMap<string, Rollup.OutputChunk>;
  readonly all: readonly Rollup.OutputChunk[];
  /** The name of every file, the page's own and the source maps with it. */
  readonly files: readonly string[];
  readonly page: string;
  /** Each stylesheet's text, by its file's name. */
  readonly styles: ReadonlyMap<string, string>;
}

/** The error reporter's plugin exactly as the build uses it, but with no token, and nothing sent or deleted. */
function reporter(release: string, { inject, steady }: Rules): PluginOption[] {
  const options = sentryUploadOptions({ authToken: "", org: "org", project: "project", release });
  const quiet: SentryVitePluginOptions = {
    ...options,
    silent: true,
    release: { ...options.release, create: false, finalize: false, ...(inject === undefined ? {} : { inject }) },
    sourcemaps: { disable: "disable-upload" },
  };
  return steady === false ? sentryVitePlugin(quiet) : sentryPlugins(quiet);
}

/** Each of the build's rules, to be left out by a case that shows what it is for. */
interface Rules { readonly inject?: boolean; readonly shared?: boolean; readonly settings?: boolean; readonly steady?: boolean }

async function buildSite(release: string, rules: Rules = {}, root = site): Promise<Built> {
  for (const setting of THE_RELEASES_OWN) vi.stubEnv(setting, `${setting} of ${release}`);
  const known = new WeakMap<ModuleGraph, ReadonlySet<string>>();
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    define: rules.settings === false ? {} : settingsThatNameARelease(process.env),
    plugins: [releaseMetaPlugin(release), ...reporter(release, rules)],
    build: {
      write: false,
      sourcemap: "hidden",
      minify: "esbuild",
      rollupOptions: {
        output: {
          manualChunks(id, graph) {
            if (rules.shared === false) return undefined;
            const shared = known.get(graph) ?? modulesSharedWithTheEntry(ENTRY, graph);
            known.set(graph, shared);
            return shared.has(id) ? "app-shared" : undefined;
          },
        },
      },
    },
  });
  if (Array.isArray(result) || !("output" in result)) throw new Error("the site was not built once");
  const all = result.output.filter((file) => file.type === "chunk");
  const page = result.output.find((file) => file.type === "asset" && file.fileName === "index.html");
  return {
    scripts: new Map(all.map((chunk) => [chunk.name, chunk])),
    all,
    files: result.output.map((file) => file.fileName).sort(),
    page: page?.type === "asset" ? String(page.source) : "",
    styles: new Map(result.output.flatMap((file) => (file.type === "asset" && file.fileName.endsWith(".css") ? [[file.fileName, String(file.source)] as const] : []))),
  };
}

function names(built: Built): Readonly<Record<string, string>> {
  return Object.fromEntries([...built.scripts].map(([name, chunk]) => [name, chunk.fileName]));
}

describe("a release that changed no code", () => {
  it("leaves every file its name, whatever the host's settings say of it, and names the release in the page alone", async () => {
    const before = await buildSite("release-one");
    const after = await buildSite("release-two");
    expect(Object.keys(names(before)).sort()).toEqual(["app-shared", "first", "index", "second"]);
    expect(before.files.map((file) => file.replace(/-[\w-]{8}\./u, "."))).toEqual([
      "assets/app-shared.js", "assets/app-shared.js.map", "assets/first.js", "assets/first.js.map", "assets/index.js", "assets/index.js.map",
      "assets/second.css", "assets/second.js", "assets/second.js.map", "index.html",
    ]);
    expect(after.files).toEqual(before.files);
    expect(after.page).toContain('<meta name="venviewer-release" content="release-two">');
    for (const [name, chunk] of after.scripts) expect(chunk.code, name).not.toContain("release-two");
  });

  it("would rename every one of them if the reporter wrote the release in, as it does unless told", async () => {
    const before = names(await buildSite("release-one", { inject: true }));
    const after = names(await buildSite("release-two", { inject: true }));
    for (const name of Object.keys(before)) expect(after[name], name).not.toBe(before[name]);
  });
});

describe("the styles of the page as it opens", () => {
  const STYLED = {
    // The page names one itself, as ours names its letters.
    "index.html": (SITE["index.html"] ?? "").replace("</head>", '<link rel="stylesheet" href="/src/letters.css" /></head>'),
    "src/letters.css": "p { color: gold; }\n",
    "src/main.tsx": `import "./main.css";\n${SITE["src/main.tsx"] ?? ""}`,
    "src/main.css": "p { color: teal; }\n",
    // The entry and both pages load this one.
    "src/say.ts": `import "./say.css";\n${SITE["src/say.ts"] ?? ""}`,
    "src/say.css": "p { color: plum; }\n",
    // Its address is asked for, and the style itself is not the page's yet.
    "src/print.css": "p { color: navy; }\n",
    "src/router.ts": `import printHref from "./print.css?url";\ndocument.body.title = printHref;\n${SITE["src/router.ts"] ?? ""}`,
  };

  /** The stylesheets that the page waits for before it draws anything. */
  function waitedFor(built: Built): readonly string[] {
    return [...built.page.matchAll(/<link rel="stylesheet"[^>]*href="\/([^"]+)"/gu)].map((link) => link[1] ?? "");
  }

  it("are one file, in the order in which they are loaded", async () => {
    for (const [file, text] of Object.entries(STYLED)) await put(file, text);
    try {
      const built = await buildSite("release-one");
      const sheets = waitedFor(built);
      expect(sheets).toHaveLength(1);
      expect(sheets[0]).toMatch(/^assets\/app-shared-[\w-]{8}\.css$/u);
      const { styles } = built;
      expect(styles.get(sheets[0] ?? "")?.replace(/\s/gu, "")).toBe("p{color:gold}p{color:teal}p{color:plum}");
      // The pages still import no more of the entry than before.
      for (const name of ["first", "second"]) expect(built.scripts.get(name)?.imports.some((file) => file.includes("/index-")), name).toBe(false);
    } finally {
      for (const file of ["index.html", "src/main.tsx", "src/say.ts", "src/router.ts"]) await put(file, SITE[file] ?? "");
    }
  });
});

describe("the settings that name a release", () => {
  it("would rename the page whose library takes the settings whole, if they were left among them", async () => {
    const before = names(await buildSite("release-one", { settings: false }));
    const after = names(await buildSite("release-two", { settings: false }));
    expect(Object.keys(before).filter((name) => after[name] !== before[name]).sort()).toEqual(["index", "second"]);
  });

  it("are the release's and the deployment's, and no other", () => {
    expect(settingsThatNameARelease({
      VITE_SENTRY_RELEASE: "a", VITE_VERCEL_URL: "b", VITE_VERCEL_GIT_COMMIT_MESSAGE: "c",
      VITE_API_URL: "d", VITE_CLERK_PUBLISHABLE_KEY: "e", VERCEL_ENV: "f",
    })).toEqual({
      "import.meta.env.VITE_SENTRY_RELEASE": "undefined",
      "import.meta.env.VITE_VERCEL_URL": "undefined",
      "import.meta.env.VITE_VERCEL_GIT_COMMIT_MESSAGE": "undefined",
    });
  });
});

describe("a release that added a page", () => {
  /** The older scripts whose names changed when one more page came in before them. Both older pages use a part that the entry does not. */
  async function renamed(rules: Rules): Promise<readonly string[]> {
    await put("src/both.ts", 'export function both(words: string): string { return `${words}, as both say`; }\n');
    for (const page of ["src/first.ts", "src/second.ts"]) {
      await put(page, `import { both } from "./both.js";\n${SITE[page] ?? ""}document.body.title = both(location.href);\n`);
    }
    const before = names(await buildSite("release-one", rules));
    expect(Object.keys(before)).toContain("both");
    await put("src/another.ts", 'import { say } from "./say.js";\nsay("another page");\n');
    await put("src/router.ts", (SITE["src/router.ts"] ?? "").replace("= {\n", '= {\n  "/another": () => import("./another.js"),\n'));
    try {
      const after = names(await buildSite("release-one", rules));
      expect(Object.keys(after)).toContain("another");
      return Object.keys(before).filter((name) => after[name] !== before[name]).sort();
    } finally {
      for (const file of ["src/router.ts", "src/first.ts", "src/second.ts"]) await put(file, SITE[file] ?? "");
    }
  }

  it("renames the entry that names it, and no other", async () => {
    expect(await renamed({})).toEqual(["index"]);
  });

  it("would rename the older pages too with the reporter's own marks", async () => {
    expect(await renamed({ steady: false })).toEqual(["first", "index", "second"]);
  });
});

describe("the mark that leads a report to its source map", () => {
  /** Where a report reads it as it is made, and where the upload reads it for the source map. */
  const READ_IN_THE_BROWSER = /\._sentryDebugIds\[[\w$]+\]="([^"]+)"/u;
  const READ_AT_THE_UPLOAD = /sentry-dbid-([0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12})/u;

  function markOf(chunk: Rollup.OutputChunk): string {
    const mark = READ_IN_THE_BROWSER.exec(chunk.code)?.[1];
    if (mark === undefined) throw new Error(`${chunk.name} has no mark`);
    expect(READ_AT_THE_UPLOAD.exec(chunk.code)?.[1], chunk.name).toBe(mark);
    return mark;
  }

  it("is the same in both places, and is not the reporter's own", async () => {
    const steady = await buildSite("release-one");
    const theirs = await buildSite("release-one", { steady: false });
    for (const [name, chunk] of steady.scripts) {
      const other = theirs.scripts.get(name);
      if (other === undefined) throw new Error(`${name} was built once only`);
      expect(markOf(chunk), name).not.toBe(markOf(other));
    }
  });

  it("leads to a source map that still fits", async () => {
    const first = (await buildSite("release-one")).scripts.get("first");
    if (first === undefined || first.map === null) throw new Error("the first page has no source map");
    const { version, file, sources, sourcesContent, names: named, mappings } = first.map;
    const map = new SourceMap({ version, file, sources, sourcesContent: sourcesContent ?? [], names: named, mappings, sourceRoot: "" });
    const lines = first.code.slice(0, first.code.indexOf('"the first page"')).split("\n");
    const entry = map.findEntry(lines.length - 1, lines.at(-1)?.length ?? 0);
    if (!("originalSource" in entry)) throw new Error("the source map does not know the page's words");
    expect(entry.originalSource).toMatch(/src\/first\.ts$/u);
    // The second line of the page's source, counted from 0.
    expect(entry.originalLine).toBe(1);
  });

  it("is never shared by two scripts that differ only in the file they open, nor by two that are alike", async () => {
    const opens = 'export const open = (): Promise<unknown> => import("./note.js");\n';
    await put("src/left/page.ts", opens);
    await put("src/right/page.ts", opens);
    await put("src/left/note.ts", 'document.title = "a note";\n');
    await put("src/right/note.ts", 'document.title = "a note";\n');
    await put("src/router.ts", (SITE["src/router.ts"] ?? "").replace("= {\n", '= {\n  "/left": () => import("./left/page.js"),\n  "/right": () => import("./right/page.js"),\n'));
    try {
      const { all } = await buildSite("release-one");
      expect(all.map((chunk) => chunk.name).sort()).toEqual(["app-shared", "first", "index", "note", "note", "page", "page", "second"]);
      expect(new Set(all.map(markOf)).size).toBe(all.length);
    } finally {
      await put("src/router.ts", SITE["src/router.ts"] ?? "");
    }
  });

  /** The scripts whose names differ when the same site is built in another folder. Its routes open a style by its address, as the app's do. */
  async function renamedElsewhere(rules: Rules): Promise<readonly string[]> {
    const elsewhere = join(dirname(site), "another", "folder", "site");
    const opensAStyle = {
      ...SITE,
      "src/print.css": "body { color: black; }\n",
      "src/router.ts": `import printHref from "./print.css?url";\ndocument.body.title = printHref;\n${SITE["src/router.ts"] ?? ""}`,
    };
    for (const root of [site, elsewhere]) for (const [file, text] of Object.entries(opensAStyle)) await put(file, text, root);
    try {
      const here = await buildSite("release-one", rules);
      expect(here.scripts.get("index")?.code).toMatch(/\/assets\/print-[\w-]{8}\.css/u);
      const there = names(await buildSite("release-one", rules, elsewhere));
      return Object.entries(names(here)).filter(([name, file]) => there[name] !== file).map(([name]) => name);
    } finally {
      await put("src/router.ts", SITE["src/router.ts"] ?? "");
    }
  }

  it("does not follow the folder of the build", async () => {
    expect(await renamedElsewhere({})).toEqual([]);
  });

  it("would follow it with the reporter's own marks, in a script that opens a style: Vite writes the style's path first", async () => {
    expect(await renamedElsewhere({ steady: false })).toEqual(["index"]);
  });

  /** The mark of a page that opens a note, for a build that holds these modules. */
  function markFor(note: string, count: readonly [page: string, note: string] = ["001", "002"]): string {
    const page = `assets/page-!~{${count[0]}}~.js`;
    return steadyMark(page, `import("./note-!~{${count[1]}}~.js")`, whatEachHolds({
      [page]: { facadeModuleId: "/site/src/page.ts", moduleIds: ["/site/src/page.ts"] },
      [`assets/note-!~{${count[1]}}~.js`]: { facadeModuleId: null, moduleIds: [note] },
    }, "/site"));
  }

  it("changes when a page opens another file of the same name, and not when only the count does", () => {
    const mark = markFor("/site/src/left/note.ts");
    expect(markFor("/site/src/left/note.ts", ["00a", "00b"])).toBe(mark);
    expect(markFor("/site/src/right/note.ts")).not.toBe(mark);
  });

  it("follows a package's version, not what it was installed beside nor the digest of our patch", () => {
    const three = (folder: string): string => markFor(`/node_modules/.pnpm/${folder}/node_modules/three/build/three.module.js`);
    const mark = three("three@0.186.0_patch_hash=wvv6");
    expect(three("three@0.186.0_patch_hash=k2p7")).toBe(mark);
    expect(three("three@0.186.0")).toBe(mark);
    expect(three("three@0.187.0_patch_hash=wvv6")).not.toBe(mark);
    expect(three("@scope+three@0.186.0_react@18.3.1")).toBe(three("@scope+three@0.186.0_react@19.0.0"));
  });

  it("keeps the count for a stand-in that nothing is known of: rather a new name than a shared mark", () => {
    const nothing = new Map<string, string>();
    expect(steadyMark("page.js", 'import("./!~{001}~.js")', nothing)).not.toBe(steadyMark("page.js", 'import("./!~{002}~.js")', nothing));
  });
});

describe("a release that changed one page", () => {
  /** The names that changed when the first page's words did. */
  async function renamed(rules: { readonly shared?: boolean }): Promise<readonly string[]> {
    const before = names(await buildSite("release-one", rules));
    await put("src/first.ts", 'import { say } from "./say.js";\nsay("the first page, reworded");\n');
    try {
      const after = names(await buildSite("release-one", rules));
      return Object.keys(before).filter((name) => after[name] !== before[name]).sort();
    } finally {
      await put("src/first.ts", SITE["src/first.ts"] ?? "");
    }
  }

  it("renames that page and the entry that names it, and no other", async () => {
    expect(await renamed({})).toEqual(["first", "index"]);
  });

  it("would rename the other page too if both imported the entry, as they did", async () => {
    expect(await renamed({ shared: false })).toContain("second");
  });

  it("has no page import the entry", async () => {
    const { scripts } = await buildSite("release-one");
    const entry = scripts.get("index")?.fileName;
    expect(entry).toBeDefined();
    for (const [name, chunk] of scripts) expect(chunk.imports, name).not.toContain(entry);
  });
});

/** A module graph in miniature: what each module imports, and what it imports on demand. */
function graph(modules: Readonly<Record<string, readonly [outright: readonly string[], onDemand?: readonly string[]]>>): ModuleGraph {
  const infos = new Map<string, GraphModule>(Object.entries(modules)
    .map(([id, [outright, onDemand]]) => [id, { importedIds: outright, dynamicallyImportedIds: onDemand ?? [] }]));
  return { getModuleIds: () => infos.keys(), getModuleInfo: (id) => infos.get(id) ?? null };
}

const APP = "/work/site/src/";
const WINDOWS_APP = "\\work\\site\\src\\";

describe("modulesSharedWithTheEntry", () => {
  it("takes what the entry and a page both load, with all it brings, and leaves each its own", () => {
    const shared = modulesSharedWithTheEntry(ENTRY, graph({
      [`${APP}main.tsx`]: [[`${APP}router.tsx`, `${APP}store.ts`, `${APP}only-the-entry.ts`]],
      [`${APP}router.tsx`]: [[], [`${APP}page.tsx`]],
      [`${APP}store.ts`]: [[`${APP}clock.ts`, "/work/node_modules/zustand/index.js"]],
      [`${APP}clock.ts`]: [[]],
      [`${APP}only-the-entry.ts`]: [[]],
      [`${APP}page.tsx`]: [[`${APP}store.ts`, `${APP}only-the-page.ts`]],
      [`${APP}only-the-page.ts`]: [[]],
      "/work/node_modules/zustand/index.js": [[]],
    }));
    expect([...shared].sort()).toEqual([`${APP}clock.ts`, `${APP}store.ts`]);
  });

  it("follows a circle of imports once", () => {
    const shared = modulesSharedWithTheEntry(ENTRY, graph({
      [`${APP}main.tsx`]: [[`${APP}a.ts`], [`${APP}page.tsx`]],
      [`${APP}a.ts`]: [[`${APP}b.ts`]],
      [`${APP}b.ts`]: [[`${APP}a.ts`]],
      [`${APP}page.tsx`]: [[`${APP}b.ts`]],
    }));
    expect([...shared].sort()).toEqual([`${APP}a.ts`, `${APP}b.ts`]);
  });

  it("knows the entry by its Windows path too", () => {
    const shared = modulesSharedWithTheEntry(ENTRY, graph({
      [`${WINDOWS_APP}main.tsx`]: [[`${WINDOWS_APP}a.ts`], [`${WINDOWS_APP}page.tsx`]],
      [`${WINDOWS_APP}a.ts`]: [[]],
      [`${WINDOWS_APP}page.tsx`]: [[`${WINDOWS_APP}a.ts`]],
    }));
    expect([...shared]).toEqual([`${WINDOWS_APP}a.ts`]);
  });

  it("stops the build when the entry is not where it was, rather than share nothing", () => {
    expect(() => modulesSharedWithTheEntry(ENTRY, graph({ [`${APP}start.tsx`]: [[]] }))).toThrow(/0 modules end in/u);
  });
});

describe("isOwnSource", () => {
  it.each([
    [`${APP}lib/a.ts`, true],
    ["/work/shared-contracts/dist/user.js", true],
    [`${WINDOWS_APP}a.css`, true],
    ["/work/node_modules/.pnpm/react/site/src/index.js", false],
    ["\\work\\node_modules\\react\\index.js", false],
    ["\0vite/preload-helper.js", false],
    ["\0/work/site/src/a.ts?commonjs-proxy", false],
  ])("%s: %s", (id, own) => { expect(isOwnSource(id)).toBe(own); });
});
