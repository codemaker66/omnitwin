import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { planShortCode } from "../plan-short-code.js";
import { askStudio } from "../studio-open.js";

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
  const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response()));

  /**
   * Runs the inline script as the browser does, at an address, in a browser
   * whose links support the `supported` rels, and returns the links it added.
   */
  function run(path: string, supported: ReadonlySet<string> = new Set(["modulepreload", "prefetch"]), isFirstVisit = false): HTMLLinkElement[] {
    window.history.replaceState({}, "", path);
    document.head.innerHTML = "";
    Reflect.deleteProperty(window, "__vvPlannerPrefetch");
    const createElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const element = createElement(tag);
      if (tag === "link") Object.defineProperty(element, "relList", { value: { supports: (rel: string) => supported.has(rel) } });
      return element;
    });
    vi.stubGlobal("fetch", fetchMock);
    // Somebody who has been here before, but for the first visits below.
    if (isFirstVisit) localStorage.clear();
    else localStorage.setItem("omnitwin_my_configs", "[]");
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the inline script, as index.html runs it
    new Function(script)();
    return [...document.head.querySelectorAll("link")];
  }

  /**
   * The brands in navigator.userAgentData, which the script reads to tell Blink
   * apart (null: no userAgentData, as in Firefox and Safari). Modulepreload
   * support comes from run()'s `supported` rels.
   */
  function withBrands(brands: readonly string[] | null): void {
    if (brands === null) Reflect.deleteProperty(navigator, "userAgentData");
    else {
      const list = brands.map((brand) => ({ brand, version: "147" }));
      Object.defineProperty(navigator, "userAgentData", { value: { brands: list, mobile: true, platform: "Android" }, configurable: true });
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

  /** A file's address as the prefetch writes it: absolute, against the page. */
  const absolute = (path: string): string => new URL(path, document.baseURI).href;

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    Reflect.deleteProperty(navigator, "connection");
    Reflect.deleteProperty(navigator, "userAgentData");
    localStorage.clear();
    document.cookie = "__client_uat_T3st=; max-age=0";
    window.history.replaceState({}, "", "/");
    document.head.innerHTML = "";
    Reflect.deleteProperty(window, "__vvPlannerPrefetch");
  });

  // Chromium fetches every modulepreload at High whatever fetchpriority says
  // (8 Nov 2026), so Blink gets script preloads, which it fetches at Low and
  // its module loader takes (crossorigin="" matches the router's requests).
  it.each(["/plan", "/plan/", "/plan/TH-4K2Q", "/plan/0b9a6a52-61f4-4a0e-9f0c-0d6a2f1c6e11", "/v/trades-hall-glasgow/plan"])(
    "starts the planner's files on %s in Chromium as script and style preloads at fetchpriority low",
    (path) => {
      withBrands(CHROME_BRANDS);
      expectPlannerLinks(run(path), [["preload", "script"], ["preload", "script"], ["preload", "style"]]);
    },
  );

  // Firefox's module loader does not take a script preload (each chunk was
  // fetched twice), and it honours fetchpriority on modulepreload.
  it("keeps low-priority modulepreloads in Firefox and Safari", () => {
    withBrands(null);
    expectPlannerLinks(run("/plan"), [["modulepreload", null], ["modulepreload", null], ["preload", "style"]]);
  });

  it("treats other Blink browsers by their Chromium brand, as Edge reports it", () => {
    withBrands(["Not=A?Brand", "Microsoft Edge", "Chromium"]);
    expectPlannerLinks(run("/plan"), [["preload", "script"], ["preload", "script"], ["preload", "style"]]);
  });

  it("keeps modulepreloads where userAgentData names no Chromium brand", () => {
    withBrands(["Not=A?Brand"]);
    expectPlannerLinks(run("/plan"), [["modulepreload", null], ["modulepreload", null], ["preload", "style"]]);
  });

  it("falls back to script preloads where modulepreload is unsupported, as Vite's helper does", () => {
    withBrands(null);
    expectPlannerLinks(run("/plan", new Set(["prefetch"])), [["preload", "script"], ["preload", "script"], ["preload", "style"]]);
  });

  it.each(["/", "/planner", "/plan/TH-4K2Q/extra", "/plan-view/abc", "/v/trades-hall-glasgow", "/room/grand-hall"])(
    "fetches nothing on %s until someone reaches for a Plan link",
    (path) => {
      expect(run(path)).toHaveLength(0);
      expect(new RegExp(PLANNER_PATH_PATTERN, "u").test(path)).toBe(false);
    },
  );

  // Six characters of a plan's code lead to Trades Hall Studio (T-1089): this planner is not opened there.
  it.each(["/plan/k7m2pq", "/plan/K7M2PQ/"])("fetches nothing on %s, a plan's own code", (path) => {
    withBrands(CHROME_BRANDS);
    expect(run(path)).toHaveLength(0);
  });
  it.each(["/plan/k7m2p", "/plan/k7m2pqr", "/plan/k0m2pq", "/v/k7m2pq/plan"])("still starts the planner's files on %s, which is no such code", (path) => {
    withBrands(CHROME_BRANDS);
    expect(run(path)).toHaveLength(3);
  });
  it("leaves out just what the page itself takes for a code", () => {
    const pattern = new RegExp(PLANNER_PATH_PATTERN, "u");
    for (let sign = 33; sign < 127; sign += 1) {
      const one = String.fromCharCode(sign);
      if (one === "/") continue;
      expect([one, pattern.test(`/plan/k7m2p${one}`)]).toEqual([one, planShortCode(`k7m2p${one}`) === null]);
    }
  });

  it("fetches the planner's files for the next page when the front door asks, once, by absolute address", () => {
    run("/");
    window.__vvPlannerPrefetch?.();
    window.__vvPlannerPrefetch?.();
    const links = [...document.head.querySelectorAll("link")];
    expect(links.map((link) => link.rel)).toEqual(["prefetch", "prefetch", "prefetch"]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(
      ["/assets/EditorPage-g.js", "/assets/three-k.js", "/assets/EditorPage-l.css"].map(absolute));
    // Vite's preload helper looks for link[href="<written path>"]. It must find
    // none, so a later in-page route (the tour) still preloads the files it
    // shares with the planner (T-685 review F3).
    expect(document.querySelector('link[href="/assets/three-k.js"]')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks for the files instead where the browser has no rel=prefetch, as Safari ships: two at a time, each read whole", async () => {
    let bodiesRead = 0;
    fetchMock.mockImplementation(() => {
      const response = new Response("planner bytes");
      const read = response.arrayBuffer.bind(response);
      // An unread body can stall once the browser's buffer fills and leave its cache with part of a file.
      response.arrayBuffer = () => { bodiesRead += 1; return read(); };
      return Promise.resolve(response);
    });
    expect(run("/", new Set(["modulepreload"]))).toHaveLength(0);
    window.__vvPlannerPrefetch?.();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => { expect(bodiesRead).toBe(3); });
    expect(document.head.querySelectorAll("link")).toHaveLength(0);
    expect(fetchMock.mock.calls).toEqual(["/assets/EditorPage-g.js", "/assets/three-k.js", "/assets/EditorPage-l.css"]
      .map((path) => [absolute(path), { credentials: "same-origin", priority: "low" }]));
  });

  it("keeps asking for the rest when one file fails or its body breaks off, leaving nothing unhandled", async () => {
    let bodiesRead = 0;
    fetchMock
      .mockImplementationOnce(() => Promise.reject(new TypeError("Load failed")))
      .mockImplementationOnce(() => {
        const response = new Response("planner bytes");
        response.arrayBuffer = () => Promise.reject(new TypeError("body stream broke off"));
        return Promise.resolve(response);
      })
      .mockImplementation(() => {
        const response = new Response("planner bytes");
        const read = response.arrayBuffer.bind(response);
        response.arrayBuffer = () => { bodiesRead += 1; return read(); };
        return Promise.resolve(response);
      });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      run("/", new Set(["modulepreload"]));
      window.__vvPlannerPrefetch?.();
      await vi.waitFor(() => { expect(bodiesRead).toBe(1); });
      expect(fetchMock.mock.calls.map(([input]) => input)).toEqual(
        ["/assets/EditorPage-g.js", "/assets/three-k.js", "/assets/EditorPage-l.css"].map(absolute));
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("fetches nothing with Data Saver on", () => {
    Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
    run("/");
    window.__vvPlannerPrefetch?.();
    expect(document.head.querySelectorAll("link")).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // A new plan is begun in Trades Hall Studio where that is open, and none of these files is needed there.
  describe("on a first visit", () => {
    const ASKED: readonly [string, unknown] = ["/studio/state.json", expect.objectContaining({ cache: "no-cache", redirect: "error" })];
    beforeEach(() => { delete window.__vvStudioAsked; });
    const files = (): number => document.head.querySelectorAll("link").length;
    const settles = async (): Promise<void> => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); };
    const site = (answer: () => Promise<Response>): void => { fetchMock.mockImplementation(answer); };
    const open = (): Promise<Response> => Promise.resolve(Response.json({ studio: "open" }));

    it.each(["/plan", "/plan/", "/plan?space=grand-hall", "/plan?new=1", "/v/trades-hall-glasgow/plan"])(
      "brings nothing on %s where Studio is open", async (address) => {
        site(open);
        expect(run(address, undefined, true)).toHaveLength(0);
        await vi.waitFor(() => { expect(fetchMock.mock.calls).toEqual([ASKED]); });
        await settles();
        expect(files()).toBe(0);
      });

    it.each<[string, () => Promise<Response>]>([
      ["says that it is closed", () => Promise.resolve(Response.json({ studio: "closed" }))],
      ["gives the app's own page in its place", () => Promise.resolve(new Response("<!doctype html>"))],
      ["can't be asked", () => Promise.reject(new TypeError("Failed to fetch"))],
    ])("starts the planner's files as soon as the site %s", async (_what, answer) => {
      site(answer);
      run("/plan", undefined, true);
      await vi.waitFor(() => { expect(files()).toBe(3); });
    });

    it("starts the files when the site says nothing for three seconds", async () => {
      vi.useFakeTimers();
      try {
        site(() => new Promise(() => undefined));
        run("/plan", undefined, true);
        await vi.advanceTimersByTimeAsync(2_999);
        expect(files()).toBe(0);
        await vi.advanceTimersByTimeAsync(1);
        expect(files()).toBe(3);
      } finally {
        vi.useRealTimers();
      }
    });

    // The app takes up what this script heard, so both have to read the site's answer alike.
    it.each<[string, () => Promise<Response>]>([
      ["open", open],
      ["closed", () => Promise.resolve(Response.json({ studio: "closed" }))],
      ["closed", () => Promise.resolve(Response.json({ studio: "ajar" }))],
      ["closed", () => Promise.resolve(Response.json(null))],
      ["closed", () => Promise.resolve(new Response("  <!doctype html>"))],
      ["closed", () => Promise.resolve(new Response("", { status: 404 }))],
      ["unknown", () => Promise.resolve(new Response("", { status: 429 }))],
      ["unknown", () => Promise.resolve(new Response("", { status: 503 }))],
      ["unknown", () => Promise.resolve(new Response('{"studio":"op'))],
      ["unknown", () => Promise.reject(new TypeError("Failed to fetch"))],
    ])("hears %s where the app does, and leaves it for the app", async (state, answer) => {
      site(answer);
      run("/plan", undefined, true);
      const left = window.__vvStudioAsked;
      expect(await left?.answer).toBe(state);
      expect(await askStudio()).toBe(state);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // Taken up once. After that the app asks for itself.
      expect(window.__vvStudioAsked).toBeUndefined();
      expect(await askStudio()).toBe(state);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it.each(["/plan?space=saloon", "/plan?eventId=4e179764-8468-40ff-ae97-ca804ed06df6", "/plan/0b9a6a52-61f4-4a0e-9f0c-0d6a2f1c6e11"])(
      "starts them at once on %s, which only this planner opens", (address) => {
        site(open);
        expect(run(address, undefined, true)).toHaveLength(3);
        expect(fetchMock).not.toHaveBeenCalled();
      });

    it.each([
      ["starts them at once for somebody who is signed in", "1767100000", 3],
      ["asks first for somebody who has signed out", "0", 0],
    ])("%s", async (_what, signedInSince, brought) => {
      site(open);
      document.cookie = `__client_uat_T3st=${signedInSince}`;
      expect(run("/plan", undefined, true)).toHaveLength(brought);
      await settles();
      expect(files()).toBe(brought);
    });

    it("brings nothing ahead on the front door where Studio is open, asked once however often a link is reached for", async () => {
      site(open);
      run("/", undefined, true);
      window.__vvPlannerPrefetch?.();
      window.__vvPlannerPrefetch?.();
      await vi.waitFor(() => { expect(fetchMock.mock.calls).toEqual([ASKED]); });
      await settles();
      expect(files()).toBe(0);
    });

    // What a press does: the page is left, and the question breaks off with it. The files would go out as the page goes.
    it("brings nothing ahead on the front door when the question breaks off, as it does when a press leads away", async () => {
      let breaksOff = (): void => undefined;
      site(() => new Promise((_answer, reject) => { breaksOff = () => { reject(new TypeError("Failed to fetch")); }; }));
      run("/", undefined, true);
      window.__vvPlannerPrefetch?.();
      expect(fetchMock.mock.calls).toEqual([ASKED]);
      breaksOff();
      expect(await window.__vvStudioAsked?.answer).toBe("unknown");
      await settles();
      expect(files()).toBe(0);
    });

    it("brings them ahead on the front door, once, where Studio is closed", async () => {
      site(() => Promise.resolve(Response.json({ studio: "closed" })));
      run("/", undefined, true);
      window.__vvPlannerPrefetch?.();
      window.__vvPlannerPrefetch?.();
      await vi.waitFor(() => { expect(files()).toBe(3); });
      expect(fetchMock.mock.calls).toEqual([ASKED]);
    });
  });

  it("is written after the home route's script, at the same marker", () => {
    const html = injectHomeRoutePreload(`<head>${HOME_ROUTE_PRELOAD_MARKER}</head>`, { modules: ["assets/a.js"], styles: [] }, "/", planner);
    expect(html.indexOf('if (location.pathname === "/")')).toBeLessThan(html.indexOf("__vvPlannerPrefetch"));
    expect(html.match(/<script>/gu)).toHaveLength(2);
  });
});
