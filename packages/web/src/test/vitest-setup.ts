import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach } from "vitest";
import { timersOfThePage } from "./page-ends.js";
import { waitsHaveTime } from "./page-waits.js";
import { turnsEndWithTheWork } from "./react-turns.js";

type ThreeDevWindow = Window & {
  __THREE__?: string;
};

delete (window as ThreeDevWindow).__THREE__;

// Green or red must not depend on how quick the machine is.
turnsEndWithTheWork();
waitsHaveTime();
// Set up before any hook of the file's own, so it runs behind them all.
afterAll(timersOfThePage());

// Unit tests must not silently fall through to the local API. Tests that
// exercise HTTP behavior install an explicit fetch stub; an unstubbed request
// to the development backend is test isolation drift and otherwise surfaces as
// a late, context-free ECONNREFUSED error from happy-dom/undici.

const PUBLIC_ROOT = resolve(import.meta.dirname, "..", "..", "public");

/** Map a URL path to a file in public/, or null. Refuses to escape the root. */
function resolvePublicAsset(pathname: string): string | null {
  const decoded = decodeURIComponent(pathname).replace(/^[/]+/, "");
  if (decoded === "") return null;
  const candidate = resolve(PUBLIC_ROOT, decoded);
  if (!candidate.startsWith(PUBLIC_ROOT)) return null;
  return existsSync(candidate) && statSync(candidate).isFile() ? candidate : null;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);
const environmentFetch = globalThis.fetch.bind(globalThis);
const unexpectedApiRequests: string[] = [];
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const rawUrl = typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
  const url = new URL(rawUrl, window.location.href);

  // Any loopback address, not just the dev API's 3001. A relative request
  // like fetch("/api/...") names no port at all, so it inherits happy-dom's
  // default origin (localhost:3000) and slipped past a 3001-only check —
  // reaching the real network and surfacing as an intermittent ECONNREFUSED
  // that made the whole suite non-deterministic.
  if (LOOPBACK_HOSTS.has(url.hostname)) {
    // Whether the line is alive. The app asks for its own address when a page
    // has not come after two seconds (components/shared/PageOpening.tsx), and on
    // a machine with too much to do the first page of a test file takes that
    // long. Whatever serves a page answers this; it is no traffic of a test's.
    if (init?.method === "HEAD" && url.pathname === window.location.pathname) {
      return new Response(null, { status: 200 });
    }
    // A request for a file that genuinely ships in public/ is not isolation
    // drift — it is an absent dev server. Reject it the way an offline fetch
    // rejects so components take their normal asset-unavailable fallback, and
    // do NOT record it as a violation. Serving the real bytes instead was
    // tried and was worse: it pulled the Convener's audio-driven, rAF-based
    // typewriter into unit tests, where rAF does not advance under fake
    // timers, and the line stalled after one character.
    if (resolvePublicAsset(url.pathname) !== null) {
      throw new TypeError(`fetch failed: no dev server for ${url.pathname}`);
    }
    const error = new Error(`Unexpected unstubbed API request in unit test: ${url.href}`);
    unexpectedApiRequests.push(error.stack ?? error.message);
    throw error;
  }

  return environmentFetch(input, init);
};

afterEach(() => {
  if (unexpectedApiRequests.length === 0) return;
  const requests = unexpectedApiRequests.splice(0, unexpectedApiRequests.length);
  throw new Error(`Unit test attempted real API traffic:\n${requests.join("\n\n")}`);
});

// ---- LAB ONLY: every control that any test draws is asked whether its name holds the words it shows.
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { holdsWords, shownWords } from "./control-names.js";
const fromHere = createRequire(import.meta.url);
const fromDom = createRequire(createRequire(fromHere.resolve("@testing-library/react")).resolve("@testing-library/dom"));
const { computeAccessibleName } = fromDom("dom-accessibility-api") as { computeAccessibleName: (element: Element) => string };
const CONTROLS = "button, a[href], summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=checkbox], [role=radio], [role=switch]";
const sweptBefore = new Set<string>();
const note = (kind: string, file: string, test: string, shows: string, named: string, html: string): void => {
  const key = `${kind}|${shows}|${named}`; if (sweptBefore.has(key)) return; sweptBefore.add(key);
  appendFileSync("/tmp/names-swept.jsonl", `${JSON.stringify({ kind, file, test, shows, named, html: html.slice(0, 260) })}\n`);
};
afterEach((context) => {
  if (typeof document === "undefined") return;
  const file = (context.task.file.name ?? "").replace(/^.*packages\/web\//u, ""), test = context.task.name;
  const unseen = (e: Element): boolean => e.closest("[hidden], [aria-hidden=true], [inert]") !== null;
  for (const element of Array.from(document.querySelectorAll(CONTROLS))) {
    if (unseen(element)) continue;
    try {
      const shown = shownWords(element), named = computeAccessibleName(element);
      if (!holdsWords(named, shown)) note("name", file, test, shown.join(" "), named, element.outerHTML);
      else if (named.trim() === "") note("nameless", file, test, "", "", element.outerHTML);
    } catch (fault) { note("fault", file, test, String(fault), "", element.outerHTML); }
  }
  for (const element of Array.from(document.querySelectorAll("div[aria-label], span[aria-label], p[aria-label], div[aria-labelledby], span[aria-labelledby], p[aria-labelledby]"))) {
    if (!unseen(element) && !element.hasAttribute("role") && element.getAttribute("contenteditable") === null) note("name-on-plain", file, test, element.getAttribute("aria-label") ?? "", "", element.outerHTML);
  }
});
