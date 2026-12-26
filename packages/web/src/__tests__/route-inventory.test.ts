import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { WEB_VITAL_PAGES } from "@omnitwin/types";
import { matchPath } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ROUTE_DOCUMENTS, routeDocumentFile } from "../lib/route-documents.js";
import { NEVER_REPORTED_PAGES } from "../observability/web-vitals.js";
import {
  NOT_FOUND_BODY,
  NOT_FOUND_CALL_LABEL,
  NOT_FOUND_ENQUIRE,
  NOT_FOUND_HOME,
  NOT_FOUND_META_TITLE,
  NOT_FOUND_TITLE,
} from "../pages/NotFoundPage.js";
import { FRESH_CONTACT_PHONE_DISPLAY, FRESH_CONTACT_PHONE_HREF } from "../pages/fresh/fresh-copy.js";

// ---------------------------------------------------------------------------
// Honest routing (fix-first item 19, 16 October 2026).
//
// vercel.json used to rewrite every address to index.html, so a missing page
// answered 200 with the app: crawlers and AI assistants could not tell a real
// page from a mistyped one (/.well-known/mcp.json "existed"). It now serves the
// app only at an allowlist of the routes src/router.tsx declares, and Vercel
// answers anything else with a real 404 and public/404.html.
//
// An allowlist can drop a real page without a compiler noticing, so this
// inventory is derived from router.tsx itself and proves, both ways, that the
// two lists agree: every production route (the share and planner links people
// hold, above all) still opens, and nothing outside the router is served.
// ---------------------------------------------------------------------------

interface VercelRule {
  readonly source: string;
  readonly destination: string;
  readonly has?: readonly unknown[];
  readonly missing?: readonly unknown[];
}

interface VercelRules {
  readonly redirects: readonly VercelRule[];
  readonly headers: readonly { readonly source: string }[];
  readonly rewrites: readonly VercelRule[];
}

const root = join(import.meta.dirname, "..", "..");
const vercel = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8")) as VercelRules;
const routerSource = readFileSync(join(root, "src", "router.tsx"), "utf8").replace(/\r\n/gu, "\n");

function devFixtureBounds(): { readonly start: number; readonly end: number } {
  const start = routerSource.indexOf("function devFixtureRoutes()");
  const end = routerSource.indexOf("\n}\n", start);
  if (start === -1 || end === -1) throw new Error("router.tsx: devFixtureRoutes() not found");
  return { start, end };
}

/** A route whose path is a named constant (`path: CLIENT_HOME_ROUTE`) is read
 *  from where router.tsx defines or imports it. The literal-only inventory
 *  missed /events, every client's home after sign-in, so Vercel never served
 *  it on a direct load; a constant this cannot resolve now fails the test
 *  instead of dropping out of the inventory unseen. */
function resolvePathConstant(name: string): string {
  const definition = new RegExp(`\\bconst\\s+${name}\\s*(?::\\s*string\\s*)?=\\s*"([^"]+)"`, "u");
  const local = definition.exec(routerSource);
  if (local?.[1] !== undefined) return local[1];
  const imported = new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*"(\\.[^"]+)\\.js"`, "u").exec(routerSource);
  if (imported?.[1] === undefined) throw new Error(`router.tsx: route path ${name} is neither a local constant nor imported`);
  for (const extension of [".ts", ".tsx"]) {
    const file = join(root, "src", `${imported[1]}${extension}`);
    if (!existsSync(file)) continue;
    const exported = definition.exec(readFileSync(file, "utf8"));
    if (exported?.[1] !== undefined) return exported[1];
  }
  throw new Error(`router.tsx: cannot find the string value of route path ${name} in ${imported[1]}`);
}

/** Production routes: every `path: "..."`, `path: CONSTANT` and
 *  `staffPage("...")` in the router, minus the dev-only fixtures (absent from
 *  production builds) and the `*` fallback. */
function productionRouterPaths(): string[] {
  const { start, end } = devFixtureBounds();
  const production = routerSource.slice(0, start) + routerSource.slice(end);
  const paths = [
    ...[...production.matchAll(/\bpath:\s*"([^"]+)"/gu)].map((match) => match[1] ?? ""),
    ...[...production.matchAll(/\bpath:\s*([A-Z][A-Z0-9_]*)\b/gu)].map((match) => resolvePathConstant(match[1] ?? "")),
    ...[...production.matchAll(/\bstaffPage\(\s*"([^"]+)"/gu)].map((match) => match[1] ?? ""),
  ];
  return [...new Set(paths)].filter((path) => path !== "*");
}

function devOnlyRouterPaths(): string[] {
  const { start, end } = devFixtureBounds();
  return [...routerSource.slice(start, end).matchAll(/\bpath:\s*"([^"]+)"/gu)].map((match) => match[1] ?? "");
}

const ROUTER_PATHS = productionRouterPaths();

// --- Vercel's source syntax --------------------------------------------------
// Vercel matches `source` with path-to-regexp 6 (strict, case-sensitive). The
// rules here use only this subset, and anything else fails the test rather
// than be guessed at: literal segments, `:name` with an optional `?`, `*` or
// `+` (the `/` before it is its prefix), and a pattern in brackets, with a name
// before it or without. A trailing slash is its own rule
// (`/plan/:code` and `/plan/:code/`), the form this file already used before
// the allowlist, rather than a `{/}?` group whose handling by Vercel nobody
// here has seen on a deploy.
const SEGMENT = "[^/#?]+?";
const GROUP = /^(\/:[A-Za-z_]\w*)?\(([^()]*)\)/u;

function sourcePattern(source: string): RegExp {
  let pattern = "";
  let rest = source;
  while (rest.length > 0) {
    const group = GROUP.exec(rest);
    if (group !== null) {
      pattern += `${group[1] === undefined ? "" : "/"}(${group[2] ?? ""})`;
      rest = rest.slice(group[0].length);
      continue;
    }
    const named = /^\/:([A-Za-z_]\w*)([?*+]?)/u.exec(rest);
    if (named !== null) {
      const modifier = named[2] ?? "";
      if (modifier === "") pattern += `/(${SEGMENT})`;
      else if (modifier === "?") pattern += `(?:/(${SEGMENT}))?`;
      else pattern += `(?:/((?:${SEGMENT})(?:/(?:${SEGMENT}))*))${modifier === "*" ? "?" : ""}`;
      rest = rest.slice(named[0].length);
      continue;
    }
    const literal = /^[A-Za-z0-9/_.-]/u.exec(rest);
    if (literal === null) throw new Error(`vercel.json source uses syntax this test does not model: ${source}`);
    pattern += literal[0].replace(/[.]/gu, "\\.");
    rest = rest.slice(1);
  }
  return new RegExp(`^${pattern}$`, "u");
}

/** What answers for a file under the year-long cache rules that is not there: a 404 too, but one that no browser keeps
 *  (api/missing-file.js; vercel-cache-headers.test.ts holds it to that). So its rules serve nothing. */
const MISSING_FILE = "/api/missing-file";

const unconditional = (rule: VercelRule): boolean => rule.has === undefined && rule.missing === undefined;
const REDIRECTS = vercel.redirects.filter(unconditional);
const REWRITES = vercel.rewrites.filter((rule) => unconditional(rule) && rule.destination !== MISSING_FILE);
const ROUTE_DOCUMENT_FILES = new Set(ROUTE_DOCUMENTS.map(routeDocumentFile));
const APP_DESTINATIONS = new Set(["/index.html", ...ROUTE_DOCUMENT_FILES]);

function publicFileExists(path: string): boolean {
  if (path === "/" || path.endsWith("/")) return false;
  const file = join(root, "public", ...path.split("/").filter((part) => part.length > 0));
  // A folder of assets (public/demo/) is not a page: only a file is served.
  return existsSync(file) && statSync(file).isFile();
}

type Served =
  | { readonly kind: "redirect"; readonly to: string }
  | { readonly kind: "file" }
  | { readonly kind: "rewrite"; readonly to: string }
  | { readonly kind: "404" };

/** What Vercel does with a path: redirects first, then the filesystem, then
 *  the first matching rewrite; anything else is a 404. */
function serve(path: string): Served {
  const redirect = REDIRECTS.find((rule) => sourcePattern(rule.source).test(path));
  if (redirect !== undefined) return { kind: "redirect", to: redirect.destination };
  if (publicFileExists(path)) return { kind: "file" };
  const rewrite = REWRITES.find((rule) => sourcePattern(rule.source).test(path));
  return rewrite === undefined ? { kind: "404" } : { kind: "rewrite", to: rewrite.destination };
}

/** Whether a path ends in the app (or a titled copy of it), following one redirect. */
function opensTheApp(path: string): boolean {
  const first = serve(path);
  if (first.kind === "rewrite") return APP_DESTINATIONS.has(first.to);
  if (first.kind !== "redirect") return false;
  // A redirect lands on the app, or on a standalone public page such as the
  // Amissing Book (whose exact rewrite vercel-redirects.test.ts verifies).
  return first.to.startsWith("/") && serve(first.to.split("#")[0] ?? "/").kind !== "404";
}

/** Concrete addresses for a router path: each `:param` filled, an optional
 *  one both present and absent, a splat given two segments. */
function examples(routerPath: string): string[] {
  let variants = [""];
  for (const segment of routerPath.split("/").filter((part) => part.length > 0)) {
    if (segment === "*") variants = variants.map((variant) => `${variant}/a/b`);
    else if (segment.startsWith(":") && segment.endsWith("?")) variants = variants.flatMap((variant) => [variant, `${variant}/x1Y2`]);
    else if (segment.startsWith(":")) variants = variants.map((variant) => `${variant}/x1Y2`);
    else variants = variants.map((variant) => `${variant}/${segment}`);
  }
  return variants.map((variant) => (variant === "" ? "/" : variant));
}

function routerDeclares(path: string): boolean {
  return ROUTER_PATHS.some((routerPath) => matchPath({ path: routerPath, end: true }, path) !== null);
}

describe("the route inventory, read from router.tsx", () => {
  it("finds the router's real routes, including every share and planner link", () => {
    expect(ROUTER_PATHS.length).toBeGreaterThan(50);
    for (const path of ["/", "/proposal-share/:token", "/plan/:code", "/supplier-share/:token", "/proposal/:shareCode", "/pricing", "/events"]) {
      expect(ROUTER_PATHS).toContain(path);
    }
    // The dev-only fixtures are not production routes.
    expect(devOnlyRouterPaths()).toContain("/dev/splat-fixture");
    for (const path of devOnlyRouterPaths()) expect(ROUTER_PATHS).not.toContain(path);
  });

  it.each(ROUTER_PATHS)("opens %s at the edge, with or without a trailing slash", (routerPath) => {
    for (const path of examples(routerPath)) {
      expect(opensTheApp(path), path).toBe(true);
      if (path !== "/") expect(opensTheApp(`${path}/`), `${path}/`).toBe(true);
    }
  });

  it.each([
    "/proposal-share/9f2c4e1a-share-token",
    "/plan/TH-4K2Q",
    "/plan/0b9a6a52-61f4-4a0e-9f0c-0d6a2f1c6e11",
    "/supplier-share/sup-7Hq2",
    "/proposal/PRP-2026-118",
    "/room/grand-hall",
    "/captures",
    "/captures/saloon",
    "/venues/trades-hall/twin",
    "/hallkeeper/today",
    "/v/trades-hall-glasgow/plan",
  ])("keeps the link %s working", (path) => {
    expect(opensTheApp(path)).toBe(true);
    expect(routerDeclares(path)).toBe(true);
  });
});

describe("nothing outside the router is served the app", () => {
  it("has no catch-all", () => {
    for (const rule of vercel.rewrites) {
      expect(rule.source).not.toMatch(/^\/(?:\(\.\*\)|:[A-Za-z_]\w*[*+])$/u);
    }
  });

  it.each(REWRITES.filter((rule) => APP_DESTINATIONS.has(rule.destination)).map((rule) => [rule.source] as const))(
    "rewrites %s only because the router declares it",
    (source) => {
      const example = source
        .replace(/:[A-Za-z_]\w*\*/gu, "a/b")
        .replace(/:[A-Za-z_]\w*\??/gu, "x1Y2");
      expect(routerDeclares(example), example).toBe(true);
    },
  );

  it.each([
    "/.well-known/mcp.json",
    "/.well-known/ai-plugin.json",
    "/no-such-page",
    "/wp-login.php",
    "/pricing/plans",
    "/plan/TH-4K2Q/extra",
    "/proposal-share",
    "/dev/splat-fixture",
    "/dev/evidence-chips",
    "/twin/manifest.json",
    "/assets/index-missing.js",
  ])("answers %s with a real 404", (path) => {
    expect(serve(path)).toEqual({ kind: "404" });
  });
});

// --- Rules that can never act -----------------------------------------------
// Vercel reads vercel.json in one order, whatever the file's own: redirects,
// headers, published files, rewrites. A redirect that fits ends it, and so does
// the first rewrite that fits. A rule whose every address has its answer before
// its turn comes does nothing, and yet reads as if it did: eleven rewrites
// opened the app at addresses that a redirect had long sent elsewhere.
const FILLED = "x1Y2";
const LENGTHS = { some: [`/${FILLED}`, `/${FILLED}/${FILLED}`, `/${FILLED}`.repeat(5)], one: [`/${FILLED}`] } as const;
const TEXTS: Readonly<Record<string, readonly string[]>> = {
  ".*": ["", FILLED, `${FILLED}/${FILLED}`],
  ".+": [FILLED, `${FILLED}/${FILLED}`],
  "[0-9a-f]{16}\\.mp3": ["0123456789abcdef.mp3"],
};

/** Texts that stand for all a pattern in brackets fits: known ones above, or each of the plain names it lists. */
function textsFor(pattern: string): readonly string[] {
  const known = TEXTS[pattern];
  if (known !== undefined) return known;
  const names = pattern.split("|").map((name) => name.replaceAll("\\.", "."));
  if (!names.every((name) => /^[A-Za-z0-9_.-]+$/u.test(name))) throw new Error(`vercel.json pattern this test does not model: ${pattern}`);
  return names;
}

/** Addresses that stand for all a source fits: a name filled with what no rule spells out, and several lengths of what may repeat. */
function addressesOf(source: string): string[] {
  let addresses = [""];
  let rest = source;
  const follow = (endings: readonly string[]): void => { addresses = addresses.flatMap((address) => endings.map((ending) => address + ending)); };
  while (rest.length > 0) {
    const group = GROUP.exec(rest);
    const named = /^\/:[A-Za-z_]\w*([?*+]?)/u.exec(rest);
    if (group !== null) {
      const prefix = group[1] === undefined ? "" : "/";
      follow(textsFor(group[2] ?? "").map((text) => prefix + text));
      rest = rest.slice(group[0].length);
    } else if (named !== null) {
      const modifier = named[1] ?? "";
      const lengths = modifier === "*" || modifier === "+" ? LENGTHS.some : LENGTHS.one;
      follow(modifier === "*" || modifier === "?" ? ["", ...lengths] : lengths);
      rest = rest.slice(named[0].length);
    } else {
      follow([rest.slice(0, 1)]);
      rest = rest.slice(1);
    }
  }
  return addresses;
}

/** The rules whose every address is answered before their turn. One with a condition (`has`, `missing`) answers for none. */
function rulesThatNeverAct({ redirects, headers, rewrites }: VercelRules): string[] {
  const answers = (rules: readonly VercelRule[], path: string): boolean => rules.filter(unconditional).some((rule) => sourcePattern(rule.source).test(path));
  const never = (kind: string, { source }: { readonly source: string }, answered: (path: string) => boolean): string[] =>
    addressesOf(source).every(answered) ? [`${kind} ${source}`] : [];
  return [
    ...redirects.flatMap((rule, index) => never("redirect", rule, (path) => answers(redirects.slice(0, index), path))),
    ...headers.flatMap((rule) => never("header", rule, (path) => answers(redirects, path))),
    ...rewrites.flatMap((rule, index) => never("rewrite", rule, (path) => answers([...redirects, ...rewrites.slice(0, index)], path) || publicFileExists(path))),
  ];
}

describe("every rule of vercel.json can act", () => {
  const to = (source: string, destination = "/index.html"): VercelRule => ({ source, destination });

  it("has none that an earlier one always answers for", () => {
    expect(rulesThatNeverAct(vercel)).toEqual([]);
  });

  it("finds one that a redirect, an earlier rewrite or a published file answers for", () => {
    const old = { redirects: [to("/tour", "/twin"), to("/old/:path*", "/")], headers: [], rewrites: [] };
    expect(rulesThatNeverAct({ ...old, rewrites: [to("/tour"), to("/tour/"), to("/old/:path*"), to("/old/:path*/"), to("/old/:one/:two?")] }))
      .toEqual(["rewrite /tour", "rewrite /old/:path*", "rewrite /old/:one/:two?"]);
    expect(rulesThatNeverAct({ ...old, headers: [{ source: "/tour" }, { source: "/:page(tour|plan)" }, { source: "/old/:file(a\\.png|b\\.png)" }, { source: "/old/(.*)" }] }))
      .toEqual(["header /tour", "header /old/:file(a\\.png|b\\.png)"]);
    expect(rulesThatNeverAct({ ...old, redirects: [...old.redirects, to("/old/hall", "/hall"), to("/tour", "/")] })).toEqual(["redirect /old/hall", "redirect /tour"]);
    expect(rulesThatNeverAct({ redirects: [], headers: [], rewrites: [to("/plan/:code"), to("/plan/new"), to("/plan/:code/guests"), to("/robots.txt"), to("/plan/:other")] }))
      .toEqual(["rewrite /plan/new", "rewrite /robots.txt", "rewrite /plan/:other"]);
  });

  it("does not call a rule idle for one that answers only on a condition, or for fewer addresses than it has", () => {
    const onOneHost = { ...to("/:path*", "https://venviewer.com/:path*"), has: [{ type: "host", value: "elsewhere.example" }] };
    expect(rulesThatNeverAct({ redirects: [onOneHost, to("/plan/:code", "/")], headers: [{ source: "/(.*)" }], rewrites: [to("/login"), to("/plan/:code?"), to("/plan/:path*")] })).toEqual([]);
  });
});

describe("titled documents for crawlers", () => {
  it.each(ROUTE_DOCUMENTS.flatMap((document) => document.paths.map((path) => [path, document.name] as const)))(
    "serves %s its own document (%s)",
    (path, name) => {
      const file = `/route-documents/${name}.html`;
      expect(ROUTER_PATHS).toContain(path);
      expect(serve(path)).toEqual({ kind: "rewrite", to: file });
      expect(serve(`${path}/`)).toEqual({ kind: "rewrite", to: file });
    },
  );

  it("rewrites only to documents the build writes", () => {
    for (const rule of vercel.rewrites.filter((entry) => entry.destination.startsWith("/route-documents/"))) {
      expect(ROUTE_DOCUMENT_FILES.has(rule.destination), rule.destination).toBe(true);
    }
  });
});

describe("the sitemap", () => {
  const sitemap = readFileSync(join(root, "public", "sitemap.xml"), "utf8");
  const listed = [...sitemap.matchAll(/<loc>https:\/\/venviewer\.com([^<]*)<\/loc>/gu)].map((match) => match[1] ?? "/");

  it("lists the public pages", () => {
    expect(listed).toContain("/");
    expect(listed.length).toBeGreaterThan(4);
  });

  // A redirected entry is a coverage warning in Search Console; a link someone
  // is sent must never be offered to search (route-documents.ts, unlisted).
  it.each(listed.map((path) => [path] as const))("lists %s, which is served as a page, not redirected", (path) => {
    const served = serve(path);
    expect(served.kind === "file" || served.kind === "rewrite", `${path}: ${JSON.stringify(served)}`).toBe(true);
    expect(ROUTE_DOCUMENTS.some((document) => document.unlisted === true && document.paths.includes(path))).toBe(false);
  });
});

describe("the edge's 404 page", () => {
  const html = readFileSync(join(root, "public", "404.html"), "utf8");

  it("says what the app's own page says, with the same ways on", () => {
    expect(html).toContain(`<title>${NOT_FOUND_META_TITLE}</title>`);
    for (const words of [NOT_FOUND_TITLE, NOT_FOUND_BODY, NOT_FOUND_ENQUIRE, NOT_FOUND_HOME, NOT_FOUND_CALL_LABEL, FRESH_CONTACT_PHONE_DISPLAY]) {
      expect(html).toContain(words);
    }
    expect(html).toContain(`href="${FRESH_CONTACT_PHONE_HREF}"`);
    expect(html).toContain('href="/#enquire"');
    expect(html).toContain('href="/"');
  });

  it("works without JavaScript and asks not to be indexed", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<html lang="en-GB">');
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).not.toMatch(/<script/iu);
    // Only fonts this site already publishes.
    for (const font of html.matchAll(/url\("([^"]+)"\)/gu)) {
      expect(existsSync(join(root, "public", ...(font[1] ?? "").split("/").filter(Boolean))), font[1]).toBe(true);
    }
  });
});

// --- The pages a web vitals report may name (T-685) -------------------------
// A field web vitals report names its page from a list in @omnitwin/types,
// which the API holds every report to, so no address, code or name can be
// stored as a page. The list is the router's production patterns, an
// optional segment without its "?" (as the reporter reads it), and "/*" for
// any other page: a new route fails here until the list has it. The pages
// that never report (NEVER_REPORTED_PAGES, the planner's kit) are left out.
describe("the pages a web vitals report may name", () => {
  it("are the router's production routes, and /* for any other", () => {
    const patterns = ROUTER_PATHS.map((path) => path.replace(/\?(?=\/|$)/gu, ""));
    const reported = patterns.filter((pattern) => !NEVER_REPORTED_PAGES.includes(pattern));
    expect([...WEB_VITAL_PAGES].sort()).toEqual([...new Set([...reported, "/*"])].sort());
    // The pages that never report are real routes, so that list cannot go stale.
    for (const page of NEVER_REPORTED_PAGES) expect(patterns, page).toContain(page);
  });
});
