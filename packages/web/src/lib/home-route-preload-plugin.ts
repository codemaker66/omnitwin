import { STUDIO_FURNISHED_ROOMS } from "@omnitwin/types/plan-rooms";
import type { Plugin, Rollup } from "vite";
import { STUDIO_ANSWER_LIMIT_MS, STUDIO_STATE_ADDRESS } from "./studio-open.js";
import { TRACKED_CONFIGS_KEY } from "./tracked-claim-secret.js";

// ---------------------------------------------------------------------------
// Starts the home route's downloads with the entry's, not after it.
//
// "/" is a lazy route: the entry script has to download, parse and run before
// the router asks for RoomsHomePage, so that route's chunks were requested
// about 600 ms after the entry's own on a cold load (measured 16 October). The
// browser could have fetched them in parallel had it known their names, and
// only the build does: file names carry content hashes.
//
// This reads the finished chunk graph and writes the home route's static import
// closure, less what the entry already loads, into index.html as modulepreload
// links (and its stylesheets as preloads), gated on the path so no other route
// pays for it. The same pattern as the hero image preload in index.html.
//
// The script sits at HOME_ROUTE_PRELOAD_MARKER in index.html, before any
// stylesheet link: a parser-inserted script waits for the stylesheets above it,
// so one injected at the end of <head> would start a CSS round trip late.
//
// Fonts are deliberately NOT preloaded: Chrome holds rendering for font
// preloads in <head>, and on the front door they delayed first paint and the
// app's own download more than they saved (measured 2026-09-24).
//
// The same graph walk guards the front door's weight: the build fails if the
// entry or the home route reaches Clerk or the splat manifest, which an
// innocent-looking static import anywhere in their graph would otherwise bring
// back (it did, until 20 October: ProtectedRoute imported Clerk's useClerk).
// ---------------------------------------------------------------------------

export const HOME_ROUTE_SOURCE = "/src/pages/RoomsHomePage.tsx";
export const HOME_ROUTE_PRELOAD_MARKER = "<!-- home-route-preload -->";

/** Modules the front door must never load: sign-in and the 215 KB tile manifest. */
const FORBIDDEN_ON_FRONT_DOOR: readonly { readonly pattern: RegExp; readonly why: string }[] = [
  { pattern: /\/node_modules\/@clerk\//u, why: "Clerk is for signed-in routes; load it behind a lazy import" },
  { pattern: /\/data\/generated\/trades-hall-splat-bundles\.ts$/u, why: "the splat tile manifest is for the walk and the planner; read data/room-card-facts.ts" },
  { pattern: /\/data\/room-splat-bundles\.ts$/u, why: "it re-exports the splat tile manifest; read data/room-card-facts.ts" },
];

export interface HomeRoutePreload {
  /** Chunk files (relative to the build root) the home route needs beyond the entry's. */
  readonly modules: readonly string[];
  /** Their stylesheets, same basis. */
  readonly styles: readonly string[];
}

type Chunk = Rollup.OutputChunk;

function closure(start: Chunk, chunks: ReadonlyMap<string, Chunk>): readonly Chunk[] {
  const seen = new Map<string, Chunk>();
  const visit = (chunk: Chunk): void => {
    if (seen.has(chunk.fileName)) return;
    seen.set(chunk.fileName, chunk);
    for (const imported of chunk.imports) {
      const next = chunks.get(imported);
      if (next !== undefined) visit(next);
    }
  };
  visit(start);
  return [...seen.values()];
}

function assertFrontDoorLight(chunks: readonly Chunk[], where: string): void {
  for (const chunk of chunks) {
    for (const id of chunk.moduleIds) {
      const normalised = id.replace(/\\/gu, "/");
      const hit = FORBIDDEN_ON_FRONT_DOOR.find(({ pattern }) => pattern.test(normalised));
      if (hit !== undefined) {
        throw new Error(
          `home-route-preload: ${where} loads ${chunk.fileName}, which contains ${normalised}. ${hit.why}.`,
        );
      }
    }
  }
}

/** The home route's chunks and stylesheets beyond those the entry loads itself. */
export function homeRoutePreload(
  bundle: Rollup.OutputBundle,
  entry: Chunk,
  routeSource: string = HOME_ROUTE_SOURCE,
): HomeRoutePreload {
  return routePreload(bundle, entry, routeSource, true);
}

/** The planner page (/plan, /plan/:code, /v/:venueSlug/plan in router.tsx). */
export const PLANNER_ROUTE_SOURCE = "/src/pages/EditorPage.tsx";

/** The planner's chunks and stylesheets beyond the entry's. It may load what the
 *  front door must not (the tile manifest), so it has no front-door guard. */
export function plannerRoutePreload(bundle: Rollup.OutputBundle, entry: Chunk): HomeRoutePreload {
  return routePreload(bundle, entry, PLANNER_ROUTE_SOURCE, false);
}

function routePreload(
  bundle: Rollup.OutputBundle,
  entry: Chunk,
  routeSource: string,
  frontDoor: boolean,
): HomeRoutePreload {
  const chunks = new Map<string, Chunk>();
  for (const output of Object.values(bundle)) if (output.type === "chunk") chunks.set(output.fileName, output);
  const names = (id: string | null): boolean => id?.replace(/\\/gu, "/").endsWith(routeSource) === true;
  // A page imported only lazily gets a chunk of its own (its facade). One that
  // shares a chunk with modules other pages import (the planner does) is a
  // module inside that chunk, and the router's import reads its export from it.
  const route = [...chunks.values()].find((chunk) => names(chunk.facadeModuleId))
    ?? [...chunks.values()].find((chunk) => chunk.moduleIds.some(names));
  if (route === undefined) {
    // A silent miss would ship a front door with no preload and no signal.
    throw new Error(`home-route-preload: no chunk for ${routeSource}; was the page renamed or inlined?`);
  }
  const loadedByEntry = closure(entry, chunks);
  const loadedByRoute = closure(route, chunks);
  if (frontDoor) {
    assertFrontDoorLight(loadedByEntry, "the entry");
    assertFrontDoorLight(loadedByRoute, "the home route");
  }
  const entryFiles = new Set(loadedByEntry.map((chunk) => chunk.fileName));
  const needed = loadedByRoute.filter((chunk) => !entryFiles.has(chunk.fileName));
  const entryStyles = new Set(loadedByEntry.flatMap((chunk) => [...(chunk.viteMetadata?.importedCss ?? [])]));
  const styles = [...new Set(needed.flatMap((chunk) => [...(chunk.viteMetadata?.importedCss ?? [])]))]
    .filter((style) => !entryStyles.has(style));
  return { modules: needed.map((chunk) => chunk.fileName), styles };
}

/**
 * The inline script: runs on "/" only, so no other route fetches these.
 *
 * Where the browser has no modulepreload (Safari before 17, Firefox before 115)
 * it falls back to preload as=script, as Vite's own helper does. A modulepreload
 * link such a browser ignores would still make Vite believe the chunk was
 * requested and skip its fallback.
 */
export function homeRoutePreloadScript(preload: HomeRoutePreload, base: string): string {
  const prefix = base.endsWith("/") ? base : `${base}/`;
  const links = (names: readonly string[]): string => JSON.stringify(names.map((name) => `${prefix}${name}`));
  return [
    'if (location.pathname === "/") {',
    `  var modules = ${links(preload.modules)}, styles = ${links(preload.styles)}, i, link;`,
    '  var relList = document.createElement("link").relList;',
    '  var modulepreload = !!(relList && relList.supports && relList.supports("modulepreload"));',
    "  for (i = 0; i < modules.length; i++) {",
    '    link = document.createElement("link"); link.rel = modulepreload ? "modulepreload" : "preload";',
    '    if (!modulepreload) link.as = "script";',
    '    link.crossOrigin = ""; link.href = modules[i];',
    "    document.head.appendChild(link);",
    "  }",
    "  for (i = 0; i < styles.length; i++) {",
    '    link = document.createElement("link"); link.rel = "preload"; link.as = "style"; link.crossOrigin = ""; link.href = styles[i];',
    "    document.head.appendChild(link);",
    "  }",
    "}",
  ].join("\n");
}

/**
 * The planner's addresses, as the inline script tests them. A plan's six characters are left out, in capitals or not
 * (plan-short-code.ts): they lead to Trades Hall Studio, and nobody who types them should fetch this planner on the way.
 */
export const PLANNER_PATH_PATTERN = "^\\/(?:plan(?:\\/(?![2-9a-hj-km-np-zA-HJ-KM-NP-Z]{6}\\/?$)[^/]+)?|v\\/[^/]+\\/plan)\\/?$";

/**
 * The planner's inline script (T-685, from X Engineering's rebuild of x.com).
 *
 * On a planner address its chunks start with the entry's instead of after the
 * entry has run and the router has asked for the page, at low priority so the
 * entry and anything urgent asked for later still go first. Engines need
 * different links for that (measured 8 Nov 2026 on one build, counting each
 * chunk's requests at the server with caching off):
 * - Chromium 147 fetches a modulepreload at High whatever fetchpriority says,
 *   so later requests queue behind the 1.3 MB of chunks: on an emulated slow
 *   phone the Sentry SDK arrived 6.2 s later (10 Dec 2026). A script preload
 *   honours fetchpriority (Low), and with crossorigin="" its module loader
 *   takes it: each chunk was fetched once. When the router's import asks for
 *   a preloaded chunk, Chromium raises that request to the import's priority,
 *   but a chunk's deeper imports stay Low until the module loader reaches
 *   them, so a request made meanwhile at a higher priority can go first. That
 *   trade, and the early parse given up, are not timed.
 * - Firefox 159 honours fetchpriority on modulepreload (urgency 4, behind the
 *   entry), but its module loader does not take a script preload: each chunk
 *   was fetched twice.
 * - WebKit 26.4 takes either link (each chunk fetched once), but its
 *   priorities could not be observed, so there is no evidence Safari needs
 *   the change.
 * So only Blink, recognised by the Chromium brand in navigator.userAgentData,
 * gets script preloads (a Firefox extension that fakes that brand would make
 * it fetch twice). Firefox and Safari keep modulepreload, and a browser
 * without modulepreload falls back to script preloads, as Vite's own preload
 * helper does. Everywhere else it only defines
 * `__vvPlannerPrefetch`, which the front door calls when someone reaches for a
 * Plan link (a resting pointer, focus, or a mouse or pen press) and, on a
 * phone, once the front door has finished (planner-intent.ts): the same files
 * are then fetched for the next page, so the planner opens from the cache.
 *
 * Those prefetch links carry absolute addresses. Vite's preload helper skips
 * any file a link already names by its written href, so a relative one would
 * stop a later in-page route (the tour) preloading the files it shares with
 * the planner. Where the browser has no rel=prefetch (Safari ships it switched
 * off) a link would fetch nothing, so the files are asked for instead, two at
 * a time and each read to its end: an unread body can stall once the
 * browser's buffer fills and leave its cache with part of a file. The cache
 * then keeps them for the planner page. With Data Saver on, nothing is
 * fetched at all.
 *
 * Somebody who has begun nothing in this browser and is not signed in begins
 * a new plan in Trades Hall Studio where that is open (LeadToStudio.tsx), and
 * would fetch all this for nothing. For them the site is asked first, both on
 * the planner's own address and on the front door, whose Plan links lead to
 * the hall that Studio furnishes. On the planner's own address any answer but
 * "open" starts the files. Ahead of it only "closed" does: a press that leads
 * away breaks the question off, and that is no answer.
 */
export function plannerRoutePreloadScript(preload: HomeRoutePreload, base: string): string {
  const prefix = base.endsWith("/") ? base : `${base}/`;
  const links = (names: readonly string[]): string => JSON.stringify(names.map((name) => `${prefix}${name}`));
  return [
    "(function () {",
    `  var modules = ${links(preload.modules)}, styles = ${links(preload.styles)}, prefetched = false;`,
    '  var relList = document.createElement("link").relList;',
    "  function supports(rel) { return !!(relList && relList.supports && relList.supports(rel)); }",
    "  function add(rel, href, as) {",
    '    var link = document.createElement("link"); link.rel = rel; if (as) link.as = as;',
    '    link.crossOrigin = ""; link.href = href; link.setAttribute("fetchpriority", "low");',
    "    document.head.appendChild(link);",
    "  }",
    "  function isFirstVisit() {",
    `    try { return !localStorage.getItem(${JSON.stringify(TRACKED_CONFIGS_KEY)}) && !/(?:^|; )__client_uat[^=]*=[^0;]/.test(document.cookie); } catch (e) { return false; }`,
    "  }",
    // The rule of askStudio (studio-open.ts), which takes this answer up when the app asks soon after.
    "  function theSite() {",
    "    var limit = new AbortController();",
    `    var late = new Promise(function (done) { setTimeout(function () { limit.abort(); done("unknown"); }, ${String(STUDIO_ANSWER_LIMIT_MS)}); });`,
    `    var asked = fetch(${JSON.stringify(STUDIO_STATE_ADDRESS)}, { cache: "no-cache", redirect: "error", signal: limit.signal }).then(function (r) {`,
    '      if (!r.ok) return r.status >= 500 || r.status === 429 ? "unknown" : "closed";',
    '      return r.text().then(function (t) { return !/^\\s*</.test(t) && (JSON.parse(t) || {}).studio === "open" ? "open" : "closed"; });',
    '    }).catch(function () { return "unknown"; });',
    "    return Promise.race([asked, late]);",
    "  }",
    "  var answer = null;",
    "  function unlessInStudio(begin, onlyOnceClosed) {",
    "    if (!isFirstVisit()) { begin(); return; }",
    "    if (!answer) { answer = theSite(); window.__vvStudioAsked = { at: Date.now(), answer: answer }; }",
    '    answer.then(function (state) { if (onlyOnceClosed ? state === "closed" : state !== "open") begin(); });',
    "  }",
    "  window.__vvPlannerPrefetch = function () {",
    "    if (prefetched || (navigator.connection && navigator.connection.saveData)) return;",
    "    unlessInStudio(prefetch, true);",
    "  };",
    "  function prefetch() {",
    "    if (prefetched) return; prefetched = true;",
    "    var files = modules.concat(styles), next = 0;",
    '    if (supports("prefetch")) {',
    '      for (var i = 0; i < files.length; i++) add("prefetch", new URL(files[i], document.baseURI).href);',
    "      return;",
    "    }",
    "    function warm() {",
    "      if (next >= files.length) return;",
    "      var href = new URL(files[next++], document.baseURI).href;",
    '      fetch(href, { credentials: "same-origin", priority: "low" })',
    "        .then(function (response) { return response.arrayBuffer(); })",
    "        .catch(function () {}).then(warm);",
    "    }",
    "    warm(); warm();",
    "  }",
    `  if (!new RegExp(${JSON.stringify(PLANNER_PATH_PATTERN)}).test(location.pathname)) return;`,
    '  var modulepreload = supports("modulepreload");',
    "  var ua = navigator.userAgentData;",
    '  var blink = !!(ua && ua.brands && ua.brands.some(function (b) { return b.brand === "Chromium"; }));',
    "  var asScript = !modulepreload || blink;",
    "  function start() {",
    '    for (var k = 0; k < modules.length; k++) add(asScript ? "preload" : "modulepreload", modules[k], asScript ? "script" : "");',
    '    for (var m = 0; m < styles.length; m++) add("preload", styles[m], "style");',
    "  }",
    "  var query = new URLSearchParams(location.search), room = query.get(\"space\");",
    `  var beginsAPlan = /plan\\/?$/.test(location.pathname) && !query.has("eventId") && (room === null || ${JSON.stringify(STUDIO_FURNISHED_ROOMS.map(({ spaceSlug }) => spaceSlug))}.indexOf(room) >= 0);`,
    "  if (beginsAPlan) unlessInStudio(start); else start();",
    "})();",
  ].join("\n");
}

/** Writes the script at the marker; a page without the marker is an error, not a silent skip. */
export function injectHomeRoutePreload(
  html: string,
  preload: HomeRoutePreload,
  base: string,
  planner?: HomeRoutePreload,
): string {
  if (!html.includes(HOME_ROUTE_PRELOAD_MARKER)) {
    throw new Error(`home-route-preload: index.html has no ${HOME_ROUTE_PRELOAD_MARKER} to write the preload at`);
  }
  const plannerScript = planner === undefined ? "" : `\n<script>\n${plannerRoutePreloadScript(planner, base)}\n</script>`;
  return html.replace(HOME_ROUTE_PRELOAD_MARKER, () =>
    `<script>\n${homeRoutePreloadScript(preload, base)}\n</script>${plannerScript}`);
}

export function homeRoutePreloadPlugin(): Plugin {
  let base = "/";
  return {
    name: "venviewer-home-route-preload",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(html, context) {
        if (context.bundle === undefined || context.chunk === undefined) return html;
        return injectHomeRoutePreload(
          html,
          homeRoutePreload(context.bundle, context.chunk),
          base,
          plannerRoutePreload(context.bundle, context.chunk),
        );
      },
    },
  };
}
