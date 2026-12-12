import { afterEach, describe, expect, it, vi } from "vitest";
import type { Rollup } from "vite";
import {
  HOME_ROUTE_PRELOAD_MARKER,
  PLANNER_PATH_PATTERN,
  homeRoutePreload,
  homeRoutePreloadScript,
  injectHomeRoutePreload,
  plannerRoutePreload,
  plannerRoutePreloadScript,
} from "../home-route-preload-plugin.js";

// A chunk graph in miniature: the entry loads react-vendor; the home route adds
// its own page, two data chunks and a stylesheet, and also imports react-vendor.
function chunk(fileName: string, imports: string[], extra: Partial<Rollup.OutputChunk> = {}): Rollup.OutputChunk {
  return {
    type: "chunk", fileName, name: fileName, imports, dynamicImports: [], isEntry: false, isDynamicEntry: false,
    isImplicitEntry: false, facadeModuleId: null, exports: [], importedBindings: {}, implicitlyLoadedBefore: [],
    moduleIds: [], modules: {}, referencedFiles: [], code: "", map: null, sourcemapFileName: null, preliminaryFileName: fileName,
    viteMetadata: { importedAssets: new Set(), importedCss: new Set() },
    ...extra,
  } as Rollup.OutputChunk;
}

function graph(): { readonly bundle: Rollup.OutputBundle; readonly entry: Rollup.OutputChunk } {
  const vendor = chunk("assets/react-vendor-a.js", []);
  const entry = chunk("assets/index-b.js", [vendor.fileName], { isEntry: true });
  const copy = chunk("assets/home-copy-c.js", [vendor.fileName]);
  const data = chunk("assets/fresh-copy-d.js", [copy.fileName]);
  const page = chunk("assets/RoomsHomePage-e.js", [vendor.fileName, copy.fileName, data.fileName], {
    facadeModuleId: "C:\\repo\\packages\\web\\src\\pages\\RoomsHomePage.tsx",
    isDynamicEntry: true,
    viteMetadata: { importedAssets: new Set(), importedCss: new Set(["assets/RoomsHomePage-f.css"]) },
  });
  const other = chunk("assets/EditorPage-g.js", [vendor.fileName], { facadeModuleId: "/repo/packages/web/src/pages/EditorPage.tsx" });
  const bundle: Rollup.OutputBundle = {};
  for (const item of [vendor, entry, copy, data, page, other]) bundle[item.fileName] = item;
  return { bundle, entry };
}

describe("homeRoutePreload", () => {
  it("lists the home route's static closure less what the entry already loads", () => {
    const { bundle, entry } = graph();
    const preload = homeRoutePreload(bundle, entry);
    expect(preload.modules).toEqual(["assets/RoomsHomePage-e.js", "assets/home-copy-c.js", "assets/fresh-copy-d.js"]);
    expect(preload.styles).toEqual(["assets/RoomsHomePage-f.css"]);
  });

  it("never lists another route's chunks", () => {
    const { bundle, entry } = graph();
    expect(homeRoutePreload(bundle, entry).modules).not.toContain("assets/EditorPage-g.js");
  });

  it("fails the build when the home page has no chunk, rather than shipping no preload", () => {
    const { bundle, entry } = graph();
    delete bundle["assets/RoomsHomePage-e.js"];
    expect(() => homeRoutePreload(bundle, entry)).toThrow(/no chunk for \/src\/pages\/RoomsHomePage\.tsx/u);
  });

  it.each([
    ["Clerk", "C:\\repo\\node_modules\\.pnpm\\@clerk+react@6\\node_modules\\@clerk\\react\\dist\\hooks.mjs"],
    ["the splat tile manifest", "/repo/packages/web/src/data/generated/trades-hall-splat-bundles.ts"],
    ["its re-export", "/repo/packages/web/src/data/room-splat-bundles.ts"],
  ])("fails the build when the home route reaches %s", (_name, moduleId) => {
    const { bundle, entry } = graph();
    const heavy = chunk("assets/heavy-h.js", [], { moduleIds: [moduleId] });
    bundle[heavy.fileName] = heavy;
    (bundle["assets/fresh-copy-d.js"] as Rollup.OutputChunk).imports.push(heavy.fileName);
    expect(() => homeRoutePreload(bundle, entry)).toThrow(/the home route loads assets\/heavy-h\.js/u);
  });

  it("fails the build when the entry itself reaches Clerk", () => {
    const { bundle, entry } = graph();
    const clerk = chunk("assets/clerk-i.js", [], { moduleIds: ["/repo/node_modules/@clerk/react/dist/index.mjs"] });
    bundle[clerk.fileName] = clerk;
    entry.imports.push(clerk.fileName);
    expect(() => homeRoutePreload(bundle, entry)).toThrow(/the entry loads assets\/clerk-i\.js/u);
  });

  it("allows heavy modules in chunks only other routes load", () => {
    const { bundle, entry } = graph();
    const clerk = chunk("assets/clerk-i.js", [], { moduleIds: ["/repo/node_modules/@clerk/react/dist/index.mjs"] });
    bundle[clerk.fileName] = clerk;
    (bundle["assets/EditorPage-g.js"] as Rollup.OutputChunk).imports.push(clerk.fileName);
    expect(homeRoutePreload(bundle, entry).modules).not.toContain(clerk.fileName);
  });
});

describe("injectHomeRoutePreload", () => {
  const preload = { modules: ["assets/a.js"], styles: [] };

  it("writes the script where the marker is", () => {
    const html = injectHomeRoutePreload(`<head>${HOME_ROUTE_PRELOAD_MARKER}<link rel="stylesheet" href="/x.css"></head>`, preload, "/");
    expect(html).toMatch(/^<head><script>\nif \(location\.pathname === "\/"\)/u);
    expect(html.indexOf("<script>")).toBeLessThan(html.indexOf('rel="stylesheet"'));
    expect(html).not.toContain(HOME_ROUTE_PRELOAD_MARKER);
  });

  it("fails the build when index.html has lost the marker, rather than shipping no preload", () => {
    expect(() => injectHomeRoutePreload("<head></head>", preload, "/")).toThrow(/no <!-- home-route-preload -->/u);
  });
});

describe("homeRoutePreloadScript", () => {
  const script = homeRoutePreloadScript({ modules: ["assets/a.js"], styles: ["assets/a.css"] }, "/");

  it("runs on the front door only", () => {
    expect(script.startsWith('if (location.pathname === "/") {')).toBe(true);
  });

  it("preloads modules and styles from the site root with the credentials mode the loader uses", () => {
    expect(script).toContain('["/assets/a.js"]');
    expect(script).toContain('["/assets/a.css"]');
    expect(script).toContain('link.rel = modulepreload ? "modulepreload" : "preload"');
    expect(script).toContain('link.rel = "preload"; link.as = "style"');
    expect(script.match(/link\.crossOrigin = ""/gu)).toHaveLength(2);
  });

  it("falls back to preload as=script where the browser has no modulepreload, as Vite's helper does", () => {
    expect(script).toContain('relList.supports("modulepreload")');
    expect(script).toContain('if (!modulepreload) link.as = "script";');
  });

  it("preloads no fonts", () => {
    expect(script).not.toMatch(/woff2?|as = "font"/u);
  });

  it("joins a base without a trailing slash", () => {
    expect(homeRoutePreloadScript({ modules: ["assets/a.js"], styles: [] }, "/app")).toContain('["/app/assets/a.js"]');
  });
});

// T-685: the planner's chunks start with the entry's on a planner address, and
// the front door's Plan links can fetch them for the next page.
describe("plannerRoutePreload", () => {
  it("lists the planner's closure less what the entry loads, tile manifest included", () => {
    const { bundle, entry } = graph();
    const manifest = chunk("assets/room-splat-bundles-j.js", [], { moduleIds: ["/repo/packages/web/src/data/room-splat-bundles.ts"] });
    bundle[manifest.fileName] = manifest;
    (bundle["assets/EditorPage-g.js"] as Rollup.OutputChunk).imports.push(manifest.fileName);
    expect(plannerRoutePreload(bundle, entry).modules).toEqual(["assets/EditorPage-g.js", "assets/room-splat-bundles-j.js"]);
  });

  it("fails the build when the planner has no chunk, rather than shipping no preload", () => {
    const { bundle, entry } = graph();
    delete bundle["assets/EditorPage-g.js"];
    expect(() => plannerRoutePreload(bundle, entry)).toThrow(/no chunk for \/src\/pages\/EditorPage\.tsx/u);
  });

  // The real build: other pages import some of the planner's modules, so
  // EditorPage.tsx is a module in a shared chunk with no facade of its own
  // (the router's import reads its export, `.then((m) => m.Y)`).
  it("finds the planner inside a shared chunk, as the real build has it", () => {
    const { bundle, entry } = graph();
    delete bundle["assets/EditorPage-g.js"];
    const shared = chunk("assets/EditorPage-m.js", ["assets/react-vendor-a.js"], {
      moduleIds: ["C:\\repo\\packages\\web\\src\\pages\\BlueprintParts.tsx", "C:\\repo\\packages\\web\\src\\pages\\EditorPage.tsx"],
    });
    bundle[shared.fileName] = shared;
    expect(plannerRoutePreload(bundle, entry).modules).toEqual(["assets/EditorPage-m.js"]);
  });
});

describe("plannerRoutePreloadScript", () => {
  const planner = { modules: ["assets/EditorPage-g.js", "assets/three-k.js"], styles: ["assets/EditorPage-l.css"] };
  const script = plannerRoutePreloadScript(planner, "/");

  /** Runs the inline script as the browser does, at an address, and returns the links it added. */
  function run(path: string): HTMLLinkElement[] {
    window.history.replaceState({}, "", path);
    document.head.innerHTML = "";
    Reflect.deleteProperty(window, "__vvPlannerPrefetch");
    // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func -- the inline script, as index.html runs it
    new Function(script)();
    return [...document.head.querySelectorAll("link")];
  }

  /**
   * What the script reads to tell engines apart: modulepreload support, and the
   * brands in navigator.userAgentData (null: no userAgentData, as outside Blink).
   */
  function asEngine(engine: { readonly modulepreload: boolean; readonly brands: readonly string[] | null }): void {
    const tokenList = Object.getPrototypeOf(document.createElement("link").relList) as DOMTokenList;
    vi.spyOn(tokenList, "supports").mockImplementation((token: string) => engine.modulepreload && token === "modulepreload");
    if (engine.brands === null) Reflect.deleteProperty(navigator, "userAgentData");
    else {
      const brands = engine.brands.map((brand) => ({ brand, version: "147" }));
      Object.defineProperty(navigator, "userAgentData", { value: { brands, mobile: true, platform: "Android" }, configurable: true });
    }
  }

  /** Chrome's own brand list: Chromium is the brand every Blink browser reports. */
  const CHROME_BRANDS = ["Chromium", "Google Chrome", "Not=A?Brand"] as const;

  /** [rel, as] of each link, then the attributes every planner link carries. */
  function expectPlannerLinks(links: readonly HTMLLinkElement[], kinds: readonly (readonly [string, string | null])[]): void {
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/assets/EditorPage-g.js", "/assets/three-k.js", "/assets/EditorPage-l.css"]);
    expect(links.map((link) => [link.rel, link.getAttribute("as")])).toEqual(kinds);
    for (const link of links) {
      expect(link.getAttribute("fetchpriority")).toBe("low");
      expect(link.getAttribute("crossorigin")).toBe("");
    }
  }

  afterEach(() => {
    window.history.replaceState({}, "", "/");
    document.head.innerHTML = "";
    Reflect.deleteProperty(window, "__vvPlannerPrefetch");
    Reflect.deleteProperty(navigator, "userAgentData");
    vi.restoreAllMocks();
  });

  // Chromium fetches every modulepreload at High whatever fetchpriority says
  // (8 Nov 2026), so Blink gets script preloads, which it fetches at Low and
  // its module loader takes (crossorigin="" matches the router's requests).
  it.each(["/plan", "/plan/", "/plan/TH-4K2Q", "/plan/0b9a6a52-61f4-4a0e-9f0c-0d6a2f1c6e11", "/v/trades-hall-glasgow/plan"])(
    "starts the planner's files on %s in Chromium as script and style preloads at fetchpriority low",
    (path) => {
      asEngine({ modulepreload: true, brands: CHROME_BRANDS });
      expectPlannerLinks(run(path), [["preload", "script"], ["preload", "script"], ["preload", "style"]]);
    },
  );

  // Firefox's module loader does not take a script preload (each chunk was
  // fetched twice), and it honours fetchpriority on modulepreload.
  it("keeps low-priority modulepreloads in Firefox and Safari", () => {
    asEngine({ modulepreload: true, brands: null });
    expectPlannerLinks(run("/plan"), [["modulepreload", null], ["modulepreload", null], ["preload", "style"]]);
  });

  it("treats other Blink browsers by their Chromium brand, as Edge reports it", () => {
    asEngine({ modulepreload: true, brands: ["Not=A?Brand", "Microsoft Edge", "Chromium"] });
    expectPlannerLinks(run("/plan"), [["preload", "script"], ["preload", "script"], ["preload", "style"]]);
  });

  it("keeps modulepreloads where userAgentData names no Chromium brand", () => {
    asEngine({ modulepreload: true, brands: ["Not=A?Brand"] });
    expectPlannerLinks(run("/plan"), [["modulepreload", null], ["modulepreload", null], ["preload", "style"]]);
  });

  it("falls back to script preloads where modulepreload is unsupported, as Vite's helper does", () => {
    asEngine({ modulepreload: false, brands: null });
    expectPlannerLinks(run("/plan"), [["preload", "script"], ["preload", "script"], ["preload", "style"]]);
  });

  it.each(["/", "/planner", "/plan/TH-4K2Q/extra", "/plan-view/abc", "/v/trades-hall-glasgow", "/room/grand-hall"])(
    "fetches nothing on %s until someone reaches for a Plan link",
    (path) => {
      expect(run(path)).toHaveLength(0);
      expect(new RegExp(PLANNER_PATH_PATTERN, "u").test(path)).toBe(false);
    },
  );

  it("fetches the planner's files for the next page when the front door asks, once", () => {
    run("/");
    window.__vvPlannerPrefetch?.();
    window.__vvPlannerPrefetch?.();
    const links = [...document.head.querySelectorAll("link")];
    expect(links.map((link) => link.rel)).toEqual(["prefetch", "prefetch", "prefetch"]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/assets/EditorPage-g.js", "/assets/three-k.js", "/assets/EditorPage-l.css"]);
  });

  it("is written after the home route's script, at the same marker", () => {
    const html = injectHomeRoutePreload(`<head>${HOME_ROUTE_PRELOAD_MARKER}</head>`, { modules: ["assets/a.js"], styles: [] }, "/", planner);
    expect(html.indexOf('if (location.pathname === "/")')).toBeLessThan(html.indexOf("__vvPlannerPrefetch"));
    expect(html.match(/<script>/gu)).toHaveLength(2);
  });
});
