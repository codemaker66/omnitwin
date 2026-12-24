import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { build, type PluginOption, type Rollup } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { releaseMetaPlugin, settingsThatNameARelease } from "../release-meta-plugin.js";
import { sentryUploadOptions } from "../sentry-upload.js";
import { isOwnSource, modulesSharedWithTheEntry, type GraphModule, type ModuleGraph } from "../shared-chunk.js";

// ---------------------------------------------------------------------------
// What somebody who has been here before downloads after a release (T-1058).
//
// A script is kept for a year under a name made from its contents, so a
// visitor downloads again only the scripts whose names changed. Three things
// used to change them at every release, and none can be read off a source: the
// release's own name in each script, the same name among the settings that a
// library takes whole, and every page importing the entry. So a small site is built here with the real bundler, the real
// error reporter's plugin and the two rules the app's build uses, and the
// names of its files are compared.
// ---------------------------------------------------------------------------

const ENTRY = "/site/src/main.tsx";

const SITE: Readonly<Record<string, string>> = {
  "index.html": '<!doctype html><html><head><title>Site</title></head><body><script type="module" src="/src/main.tsx"></script></body></html>',
  "src/main.tsx": 'import { say } from "./say.js";\nimport { pages } from "./router.js";\nsay("the entry");\nvoid pages[location.pathname]?.();\n',
  "src/router.ts": 'export const pages: Record<string, () => Promise<unknown>> = {\n  "/first": () => import("./first.js"),\n  "/second": () => import("./second.js"),\n};\n',
  "src/say.ts": 'import { stamp } from "./stamp.js";\nexport function say(words: string): void { document.title = stamp(words); }\n',
  "src/stamp.ts": 'export function stamp(words: string): string { return `${words} at ${String(Date.now())}`; }\n',
  "src/first.ts": 'import { say } from "./say.js";\nsay("the first page");\n',
  "src/second.ts": 'import { say } from "./say.js";\nimport { setting } from "./library.js";\nsay(`the second page ${String(setting(location.hash))}`);\n',
  // As the sign-in library looks its settings up.
  "src/library.ts": 'export function setting(name: string): unknown { return import.meta.env[name]; }\n',
};

let site = "";

async function put(file: string, text: string): Promise<void> {
  const path = join(site, file);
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
  readonly scripts: ReadonlyMap<string, Rollup.OutputChunk>;
  readonly page: string;
}

/** The error reporter's plugin exactly as the build uses it, but with no token, and nothing sent or deleted. */
function reporter(release: string, inject: boolean | undefined): PluginOption[] {
  const options = sentryUploadOptions({ authToken: "", org: "org", project: "project", release });
  return sentryVitePlugin({
    ...options,
    silent: true,
    release: { ...options.release, create: false, finalize: false, ...(inject === undefined ? {} : { inject }) },
    sourcemaps: { disable: "disable-upload" },
  });
}

interface Rules { readonly inject?: boolean; readonly shared?: boolean; readonly settings?: boolean }

async function buildSite(release: string, rules: Rules = {}): Promise<Built> {
  // What Vercel gives each build under the app's own prefix.
  vi.stubEnv("VITE_VERCEL_GIT_COMMIT_SHA", release);
  const known = new WeakMap<ModuleGraph, ReadonlySet<string>>();
  const result = await build({
    configFile: false,
    root: site,
    logLevel: "silent",
    define: rules.settings === false ? {} : settingsThatNameARelease(process.env),
    plugins: [releaseMetaPlugin(release), ...reporter(release, rules.inject)],
    build: {
      write: false,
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
  const scripts = new Map<string, Rollup.OutputChunk>();
  let page = "";
  for (const file of result.output) {
    if (file.type === "chunk") scripts.set(file.name, file);
    else if (file.fileName === "index.html") page = String(file.source);
  }
  return { scripts, page };
}

function names(built: Built): Readonly<Record<string, string>> {
  return Object.fromEntries([...built.scripts].map(([name, chunk]) => [name, chunk.fileName]));
}

describe("a release that changed no code", () => {
  it("leaves every script its name, and names the release in the page alone", async () => {
    const before = await buildSite("release-one");
    const after = await buildSite("release-two");
    expect(Object.keys(names(before)).sort()).toEqual(["app-shared", "first", "index", "second"]);
    expect(names(after)).toEqual(names(before));
    expect(after.page).toContain('<meta name="venviewer-release" content="release-two">');
    for (const [name, chunk] of after.scripts) expect(chunk.code, name).not.toContain("release-two");
  });

  it("still marks each script for its source map, which is how a report finds its line", async () => {
    const { scripts } = await buildSite("release-one");
    for (const [name, chunk] of scripts) expect(chunk.code, name).toContain("sentry-dbid-");
  });

  it("would rename every one of them if the reporter wrote the release in, as it does unless told", async () => {
    const before = names(await buildSite("release-one", { inject: true }));
    const after = names(await buildSite("release-two", { inject: true }));
    for (const name of Object.keys(before)) expect(after[name], name).not.toBe(before[name]);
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
