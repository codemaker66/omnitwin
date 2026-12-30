import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { transformWithEsbuild, type Plugin } from "vite";
import { gaussianSplatsAvailable } from "./splat-access.js";

// ---------------------------------------------------------------------------
// The front door's first screen, in the document itself.
//
// "/" used to be the opening screen until the app and the page's own files had
// come: six seconds on a weak phone, and as long as a dead line lasts. Its first
// screen needs none of them: the head with its links, the hall, its name, a line
// and the ways in. So index.html carries those words, with the rules they need,
// and the page takes over when it is there (lib/front-door-block.ts).
//
// index.html is served for every address that has no document of its own, so:
// - the screen lies in a <template>, which no browser shows or reads out, and the
//   script behind it brings it out at "/" alone. Firefox reads ahead in there for
//   pictures and would fetch the hall for every address, so the picture's own
//   names wait under others (data-src, data-srcset) until the script has them. The
//   <img> gets its own last: until its <picture> has the others it would ask for it;
// - both stand behind the opening screen. A script waits for the style sheets
//   above it, and holds up everything below it: the document's watch over a line
//   that has died (index.html, T-1066) looks for the opening screen, and must
//   find it while a style sheet is still on its way;
// - the titled copies for other pages are written without it (route-documents.ts).
// Without JavaScript the page says what it always said.
//
// The words are the page's own. pages/front-door/first-screen.html is written,
// and held, by the test that renders the page (front-door-first-screen.test.tsx),
// and first-screen.css is the very sheet the page uses. A build that may draw the
// hall itself (development, a preview) offers a walk where a visitor's build
// offers the tour: lines that only one of them has end with whose they are.
// ---------------------------------------------------------------------------

export const FRONT_DOOR_ID = "vv-front-door";
const TEMPLATE_ID = `${FRONT_DOOR_ID}-template`;
const OPEN = "<!-- front-door-block -->";
const CLOSE = "<!-- /front-door-block -->";
const FILES = "src/pages/front-door";

/**
 * Brings the screen out at "/", as soon as the style sheets are there.
 *
 * - The type is the page's own only where this browser has the site's stylesheets
 *   from an earlier visit, and so its fonts: all of them, because the build says
 *   which one names the fonts. Firefox on Windows gets a build of its own
 *   (self-hosted-fonts.ts), which only the app knows how to ask for.
 * - "Ask about a date" leads to a form that comes with the app, which then brings
 *   the visitor there (use-hash-target.ts). Until then the wait is said at once.
 * - A link is not taken away from under a finger: `data-pressed` stands while one
 *   is down, and "vv-free" says when its click has done its work, or it is up and
 *   none has come. No end of a press is certain (a menu can swallow it), so three
 *   seconds are the most.
 * - Back can lead from "/" to another address within the same document.
 */
export const FRONT_DOOR_SCRIPT = `(function () {
  var template = document.getElementById("${TEMPLATE_ID}"), sheets = document.querySelectorAll('link[rel="stylesheet"]'), block, kept, end;
  template.remove();
  if (location.pathname !== "/") return;
  block = document.importNode(template.content, true).firstElementChild;
  block.querySelectorAll("source, img").forEach(function (one) {
    ["srcset", "src"].forEach(function (name) { if (one.dataset[name]) one.setAttribute(name, one.dataset[name]); delete one.dataset[name]; });
  });
  kept = sheets.length > 0 && [].every.call(sheets, function (sheet) { var file = performance.getEntriesByName(sheet.href)[0]; return file && file.transferSize === 0 && file.decodedBodySize > 0; });
  if (kept && !/Windows NT.*Firefox\\//.test(navigator.userAgent)) block.classList.add("has-faces");
  if (location.hash === "#enquire") block.classList.add("is-asked");
  document.body.insertBefore(block, document.getElementById("root"));
  function free() { delete block.dataset.pressed; block.dispatchEvent(new Event("vv-free")); }
  function freeIn(time) { clearTimeout(end); end = setTimeout(free, time); }
  function up() { freeIn(100); }
  block.addEventListener("pointerdown", function (event) {
    if (event.button !== 0) return;
    block.dataset.pressed = "";
    freeIn(3000);
    addEventListener("pointerup", up, { once: true });
    addEventListener("pointercancel", up, { once: true });
  });
  block.addEventListener("click", function (event) { if (event.target.closest('a[href="#enquire"]')) block.classList.add("is-asked"); freeIn(0); });
  addEventListener("popstate", function back() {
    if (location.pathname !== "/") block.remove();
    if (!block.isConnected) removeEventListener("popstate", back);
  });
})();`;

/** Replaces exactly one match, or throws: a build must stop rather than publish
 *  a front door without its first screen, or with half of it. */
function once(text: string, pattern: RegExp, replacement: string, what: string): string {
  const found = text.match(new RegExp(pattern.source, "gu"))?.length ?? 0;
  if (found !== 1) throw new Error(`front-door-block: expected one ${what}, found ${String(found)}`);
  return text.replace(pattern, () => replacement);
}

/** How the lines end that only one kind of build has: the one that offers a walk
 *  through the hall it may draw, and the one that offers the tour (splat-access.ts). */
export const ONLY_WITH = { walk: "<!-- walk -->", tour: "<!-- tour -->" } as const;

/** The template and its script, as the page of this kind of build draws the screen. */
export function frontDoorBlock(words: string, styles: string, offers: keyof typeof ONLY_WITH): string {
  const others = ONLY_WITH[offers === "walk" ? "tour" : "walk"];
  let screen = words.split("\n").filter((line) => !line.trimEnd().endsWith(others)).join("\n")
    .replace(/<!--[\s\S]*?-->/gu, "").replace(/>\s*\n\s*</gu, "><").trim();
  if (!/<h1\b[^>]*>[^<]+<\/h1>/u.test(screen)) throw new Error("front-door-block: first-screen.html has no name for the hall");
  screen = once(screen, /^<div id="vv-front-door"[^>]*>/u, `${/^<[^>]*>/u.exec(screen)?.[0] ?? ""}<style>${styles.trim()}</style>`, "screen");
  const photograph = /<picture>[\s\S]*?<\/picture>/u;
  screen = once(screen, photograph, (photograph.exec(screen)?.[0] ?? "").replace(/ (src|srcset)=/gu, " data-$1="), "photograph");
  const own = /<img [^>]*>/u.exec(screen)?.[0] ?? "";
  if (!own.includes(' data-src="') || !own.includes(' data-srcset="')) throw new Error("front-door-block: the photograph in first-screen.html has no address");
  return `<template id="${TEMPLATE_ID}">${screen}</template>\n<script>\n${FRONT_DOOR_SCRIPT}\n</script>`;
}

/** Writes the block between its two marks; a page without them is an error, not a silent skip. */
export function injectFrontDoorBlock(html: string, block: string): string {
  return once(html, new RegExp(`${OPEN}\\s*${CLOSE}`, "u"), `${OPEN}${block}${CLOSE}`, `place for it in index.html (${OPEN})`);
}

export function frontDoorBlockPlugin(): Plugin {
  let root = "";
  let offers: keyof typeof ONLY_WITH = "tour";
  return {
    name: "venviewer-front-door-block",
    configResolved(config) {
      root = config.root;
      // The page asks for the host as well, and offers no walk at the live one whatever the build (splat-access.ts). Here
      // nobody knows it: a preview's build served there would change these words for the tour as its page comes.
      const deployed: unknown = config.define?.["import.meta.env.VITE_DEPLOY_ENV"];
      offers = gaussianSplatsAvailable({
        DEV: config.env["DEV"] === true,
        VITE_DEPLOY_ENV: typeof deployed === "string" ? deployed.replace(/"/gu, "") : undefined,
      }) ? "walk" : "tour";
    },
    transformIndexHtml: {
      order: "post",
      async handler(html) {
        const read = (name: string): Promise<string> => readFile(resolve(root, FILES, name), "utf8");
        const sheets = ["first-screen.css", ...(offers === "walk" ? ["walk.css"] : []), "standing.css"];
        const [words, ...rules] = await Promise.all([read("first-screen.html"), ...sheets.map(read)]);
        const styles = await transformWithEsbuild(rules.join("\n"), "front-door.css", { loader: "css", minify: true, sourcemap: false });
        return injectFrontDoorBlock(html, frontDoorBlock(words, styles.code, offers));
      },
    },
  };
}
