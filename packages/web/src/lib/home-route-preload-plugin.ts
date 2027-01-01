import { gzipSync } from "node:zlib";
import type { Plugin, Rollup } from "vite";
import { COMPILE_HINT, compiledAsTheyCome, writeCompileHints } from "./compile-hint.js";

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
// A server may send files in the order they are asked for, so that order is the
// build's to keep. The site's own host mixes what is asked for together
// (planner-picture.ts); what follows was measured on a small server of our own
// that sends each file whole (26 December 2026, a weak phone's line, seven
// visits each):
// - the site's style sheets first. Nothing is painted before they are there, and
//   behind 140 KB of scripts that was a second later;
// - then the entry script, its shared code and the home route's files;
// - the photograph of the hall last (index.html has its script behind the
//   marker). It is larger than all of them together, and in front of them it kept
//   the page from being used until 5.5 seconds instead of 3.0.
// The document itself has to have that order (filesInOrder). Chrome and Firefox
// read ahead for files while the scripts in <head> have yet to run, but Safari's
// engine asks for them as it comes to them: there the page waited behind the
// photograph in three of five visits, 4.4 seconds instead of 1.9.
//
// Fonts are deliberately NOT preloaded: Chrome holds rendering for font
// preloads in <head>, and on the front door they delayed first paint and the
// app's own download more than they saved (measured 2026-09-24).
//
// The same graph walk guards the front door's weight: the build fails if the
// entry or the home route reaches Clerk or the splat manifest, which an
// innocent-looking static import anywhere in their graph would otherwise bring
// back (it did, until 20 October: ProtectedRoute imported Clerk's useClerk).
//
// One more head start needs the same graph: Chrome compiles what every page loads
// first, and the staff's daily pages, while it comes (compile-hint.ts).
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
/** What asks the planner's first questions from its address alone: the router loads it beside the page (T-685). */
export const PLANNER_START_SOURCE = "/src/lib/planner-route-start.ts";

export interface PlannerRoutePreload extends HomeRoutePreload {
  /** What each file weighs on the line in KB: the modules' first, then the styles'. */
  readonly kilobytes: readonly number[];
  /** How many of the modules ask the planner's first questions. They stand first. */
  readonly asking: number;
}

/** The planner's chunks and stylesheets beyond the entry's. It may load what the
 *  front door must not (the tile manifest), so it has no front-door guard. */
export function plannerRoutePreload(bundle: Rollup.OutputBundle, entry: Chunk): PlannerRoutePreload {
  const asking = routePreload(bundle, entry, PLANNER_START_SOURCE, false).modules;
  const page = routePreload(bundle, entry, PLANNER_ROUTE_SOURCE, false);
  const modules = [...new Set([...asking, ...page.modules])];
  return { modules, styles: page.styles, asking: asking.length, kilobytes: [...modules, ...page.styles].map((name) => kilobytesOf(bundle[name])) };
}

/** Packed with gzip: the host's own packing comes to a little less. */
function kilobytesOf(file: Rollup.OutputAsset | Chunk | undefined): number {
  if (file === undefined) return 1;
  return Math.max(1, Math.round(gzipSync(file.type === "chunk" ? file.code : file.source).length / 1_000));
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

/** The planner's addresses, as the inline script tests them. */
export const PLANNER_PATH_PATTERN = "^\\/(?:plan(?:\\/[^/]+)?|v\\/[^/]+\\/plan)\\/?$";

/** While nobody has reached for the planner: as much of it as may be on its way at a time, in KB and in files. */
const PORTION_KB = 100;
const PORTION_FILES = 24;

/** From how many KB on a file is asked for as the app starts, and not only by the planner's page itself. */
const HEAVY_KB = 20;

/**
 * The planner's inline script (T-685, from X Engineering's rebuild of x.com).
 *
 * On a planner address the few small files that ask the planner's first
 * questions start with the entry's own (PLANNER_START_SOURCE, six files, 10 KB):
 * with the answers come the names of the photographs that the room waits for.
 * The heavy ones, 8 of its 104 files and 1,175 of its 1,366 KB, wait for what
 * the first screen stands on: the app, which says so as it starts to run
 * (app-runs.ts), and the picture that the curtain opens on (planner-picture.ts
 * says why). They still start before the router asks for the page, which the
 * app does once it has drawn the curtain. The light ones follow with the page's
 * own import, while the heavy ones are still coming: a slowed phone that was
 * handed all hundred beforehand drew the curtain only after them (27 Dec 2026).
 * All go at low priority, so that whatever is urgent and asked for later still
 * goes first where a host heeds that.
 *
 * Engines need different links for that (measured 8 Nov 2026 on one build,
 * counting each chunk's requests at the server with caching off):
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
 * `__vvPlannerPrefetch`, which a page calls when someone reaches for a Plan link
 * (a resting pointer, or the keyboard) and, on a phone, once the front door has
 * finished (planner-intent.ts): the same files are then fetched for the next
 * page, so the planner opens from the cache. Whoever reaches for it inside the
 * app gets all of them at once. Everywhere else they come in portions, the
 * lightest first, for what is on its way keeps the page that is pressed for
 * waiting, whatever its priority: on a line held to 9 Mbit/s the about
 * page came about 670 ms later with all of them asked for than with none, 600
 * with four at a time, 115 with 200 KB and 20 with 100 KB on their way (26 Dec
 * 2026, half of five presses on the live site each). All of them came no later so.
 *
 * `__vvPlannerPrefetchStop` calls off the ones that are on their way, for a
 * page somebody has pressed for, and says whether any are still to come: none
 * are, as long as nobody has asked for them. A file does not stop at once: of
 * one of 498 KB the live host sent 200 to 360 KB more. A small file that such a
 * page needed still came 0.3 to 0.5 seconds sooner for it on a line of 1.6
 * Mbit/s, and hardly sooner on one of 9 (28 Dec 2026).
 * Taking its link out of the page ends a file's download in Chromium (counted
 * there on 26 Dec 2026); what had come of it is lost, and it is asked for from
 * its beginning when the files are wanted again.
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
 */
export function plannerRoutePreloadScript(preload: PlannerRoutePreload, base: string): string {
  const prefix = base.endsWith("/") ? base : `${base}/`;
  const links = (names: readonly string[]): string => JSON.stringify(names.map((name) => `${prefix}${name}`));
  return [
    "(function () {",
    `  var modules = ${links(preload.modules)}, styles = ${links(preload.styles)};`,
    '  var relList = document.createElement("link").relList;',
    "  function supports(rel) { return !!(relList && relList.supports && relList.supports(rel)); }",
    "  function add(rel, href, as) {",
    '    var link = document.createElement("link"); link.rel = rel; if (as) link.as = as;',
    '    link.crossOrigin = ""; link.href = href; link.setAttribute("fetchpriority", "low");',
    "    document.head.appendChild(link); return link;",
    "  }",
    `  var files = modules.concat(styles), kb = ${JSON.stringify(preload.kilobytes)};`,
    "  var left = files.map(function (_, i) { return i; }).sort(function (a, b) { return kb[a] - kb[b]; });",
    "  var coming = [], most, portion;",
    "  function ask(which) {",
    "    var href = new URL(files[which], document.baseURI).href, one = { which: which };",
    "    function over() {",
    "      var at = coming.indexOf(one);",
    "      if (at >= 0) { coming.splice(at, 1); more(); }",
    "    }",
    "    coming.push(one);",
    '    if (supports("prefetch")) {',
    '      var link = add("prefetch", href); link.onload = link.onerror = over;',
    "      one.stop = function () { link.remove(); };",
    "      return;",
    "    }",
    "    var line = new AbortController(); one.stop = function () { line.abort(); };",
    '    fetch(href, { credentials: "same-origin", priority: "low", signal: line.signal })',
    "      .then(function (response) { return response.arrayBuffer(); })",
    "      .catch(function () {}).then(over);",
    "  }",
    "  function more() {",
    "    var onTheWay = coming.reduce(function (sum, one) { return sum + kb[one.which]; }, 0);",
    "    while (left.length && (!coming.length || (coming.length < most && onTheWay + kb[left[0]] <= portion))) {",
    "      onTheWay += kb[left[0]]; ask(left.shift());",
    "    }",
    "  }",
    "  window.__vvPlannerPrefetch = function (atOnce) {",
    "    if (navigator.connection && navigator.connection.saveData) return;",
    `    most = !supports("prefetch") ? 2 : atOnce ? Infinity : ${String(PORTION_FILES)};`,
    `    portion = atOnce ? Infinity : ${String(PORTION_KB)};`,
    "    more();",
    "  };",
    "  window.__vvPlannerPrefetchStop = function () {",
    "    var stopped = coming; coming = [];",
    "    left = stopped.map(function (one) { return one.which; }).concat(left);",
    "    stopped.forEach(function (one) { one.stop(); });",
    "    return most !== undefined && left.length > 0;",
    "  };",
    `  if (!new RegExp(${JSON.stringify(PLANNER_PATH_PATTERN)}).test(location.pathname)) return;`,
    '  var modulepreload = supports("modulepreload");',
    "  var ua = navigator.userAgentData;",
    '  var blink = !!(ua && ua.brands && ua.brands.some(function (b) { return b.brand === "Chromium"; }));',
    "  var asScript = !modulepreload || blink;",
    "  function bring(heavy) {",
    "    files.forEach(function (file, i) {",
    `      if (i < ${String(preload.asking)} ? heavy : !heavy || kb[i] < ${String(HEAVY_KB)}) return;`,
    '      if (i >= modules.length) add("preload", file, "style");',
    '      else add(asScript ? "preload" : "modulepreload", file, asScript ? "script" : "");',
    "    });",
    "  }",
    "  bring(false);",
    "  window.__vvAppRuns = function () {",
    "    var picture = window.__vvPlannerPicture;",
    "    if (!picture || picture.over) bring(true); else picture.wait.then(function () { bring(true); });",
    "  };",
    "})();",
  ].join("\n");
}

/** Writes the script at the marker; a page without the marker is an error, not a silent skip. */
export function injectHomeRoutePreload(
  html: string,
  preload: HomeRoutePreload,
  base: string,
  planner?: PlannerRoutePreload,
): string {
  if (!html.includes(HOME_ROUTE_PRELOAD_MARKER)) {
    throw new Error(`home-route-preload: index.html has no ${HOME_ROUTE_PRELOAD_MARKER} to write the preload at`);
  }
  const plannerScript = planner === undefined ? "" : `\n<script>\n${plannerRoutePreloadScript(planner, base)}\n</script>`;
  return html.replace(HOME_ROUTE_PRELOAD_MARKER, () =>
    `<script>\n${homeRoutePreloadScript(preload, base)}\n</script>${plannerScript}`);
}

/**
 * Names the page's style sheets at the marker, and moves its entry script and the
 * code that shares to it, so that the document asks for them in that order.
 *
 * Vite writes the entry, then its shared code, then the sheets, at the end of
 * <head>. The sheets themselves stay there: a plain script behind one waits for
 * it. A page that does not look like that is an error, not a silent skip: it
 * would be as slow as before and say nothing.
 */
export function filesInOrder(html: string): string {
  const all = html.match(/<link rel="stylesheet"[^>]*>/gu)?.length ?? 0;
  const files = /<script type="module"[^>]* src="[^"]*"[^>]*><\/script>(?:\s*<link [^>]*>)*/u.exec(html)?.[0] ?? "";
  const sheets = files.match(/<link rel="stylesheet"[^>]*>/gu) ?? [];
  if (all === 0 || sheets.length !== all || html.indexOf(files) < html.indexOf(HOME_ROUTE_PRELOAD_MARKER)) {
    throw new Error(`home-route-preload: ${String(sheets.length)} of the page's ${String(all)} style sheets stand behind its entry script at the end of <head>, where the build puts them`);
  }
  const named = sheets.map((sheet) => sheet.replace('rel="stylesheet"', 'rel="preload" as="style"'));
  const scripts = files.replace(/\s*<link rel="stylesheet"[^>]*>/gu, "");
  return html.replace(files, () => sheets.join("\n    "))
    .replace(HOME_ROUTE_PRELOAD_MARKER, () => [...named, scripts, HOME_ROUTE_PRELOAD_MARKER].join("\n    "));
}

export function homeRoutePreloadPlugin(): Plugin {
  let base = "/";
  let compiled: ReadonlySet<string> | null = null;
  return {
    name: "venviewer-home-route-preload",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    renderStart() {
      compiled = null;
    },
    // Here the build first says which script imports which, and a script gets its name only afterwards.
    renderChunk(_code, _chunk, _options, { chunks }) {
      compiled ??= compiledAsTheyCome(Object.values(chunks));
      return null;
    },
    augmentChunkHash(chunk) {
      return compiled?.has(chunk.fileName) === true ? COMPILE_HINT : undefined;
    },
    // Behind Vite's own last step, which writes at the top of a script.
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        writeCompileHints(bundle);
      },
    },
    transformIndexHtml: {
      order: "post",
      handler(html, context) {
        if (context.bundle === undefined || context.chunk === undefined) return html;
        return injectHomeRoutePreload(
          filesInOrder(html),
          homeRoutePreload(context.bundle, context.chunk),
          base,
          plannerRoutePreload(context.bundle, context.chunk),
        );
      },
    },
  };
}
