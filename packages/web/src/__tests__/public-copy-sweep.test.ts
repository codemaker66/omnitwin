import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";

// ---------------------------------------------------------------------------
// The public copy sweep (T-616, gate line 3).
//
// "Zero engineering, placeholder or construction copy on any route reachable
// without login." That is a claim about what a VISITOR reads, so this checks
// the two places a visitor's words come from:
//
//   1. the copy modules every public page renders from, and
//   2. the built `dist/` bundle, when one is present — the bytes actually
//      served, which catch a string that reached the page from somewhere no
//      module list knows about.
//
// It also pins what Blake's decisions of 26 September 2026 turn on which no
// rendering test can see: that no public Enquire offers a mailto instead of
// the composer (the legal pages keep the data controller's address, which UK
// GDPR requires, and are not swept for it), that /pricing and /demo are off
// the crawlable surface, and that the sitemap lists only pages that exist.
//
// Deliberately NOT a Playwright spec. T-613 owns the browser suite; this runs
// in the unit job, so a lane that reintroduces one of these strings fails in
// two minutes rather than in the 26-minute e2e shards.
// ---------------------------------------------------------------------------

/**
 * The plan's list, verbatim (docs/plan/18 section 2, line 3), plus the two
 * phrases from the same family the front door was still printing when this was
 * written. Each entry carries the surface it was found on, so a failure names
 * the page rather than only the string.
 */
const FORBIDDEN: readonly { readonly text: string; readonly seenOn: string }[] = [
  { text: "alignment in review", seenOn: "front door room cards" },
  { text: "not yet registered", seenOn: "planner layers rail" },
  { text: "Runtime room visual is not currently available", seenOn: "room showcase" },
  { text: "being prepared", seenOn: "twin" },
  { text: "DEMO ONLY", seenOn: "approval flow" },
  { text: "Banquet Draft", seenOn: "mobile planner top bar" },
  { text: "Loading...", seenOn: "planner" },
  { text: "Example rates", seenOn: "pricing" },
  { text: "check dimensions", seenOn: "room cards" },
  { text: "final copy and image-rights review required", seenOn: "Trades House leaflet" },
  // Same vocabulary, same defect: our words for our problems, on their page.
  { text: "Dimensions under review", seenOn: "front door room cards" },
  { text: "Capture preview", seenOn: "front door room cards" },
];

/**
 * The subset of FORBIDDEN that T-616 actually retired from the public surface.
 * These have no owner left: if one appears in the built bundle it came back,
 * and the dist sweep fails outright rather than consulting the handoff below.
 */
const OWNED_BY_THE_FRONT_DOOR: readonly string[] = [
  "alignment in review",
  "Dimensions under review",
  "Capture preview",
  "Runtime room visual is not currently available",
  "final copy and image-rights review required",
];

/**
 * Where the rest of the list still lives in the bundle, and whose it is.
 *
 * Measured on a real `vite build` of this branch (26 September 2026), not
 * guessed. These are NOT behind the login wall — the guest planner at /plan
 * and the tour at /tour are public — but they are the planner's and the
 * twin's words, not the front door's, and the twin's sit in GPU-scoped files
 * that travel with the 3D batch. Recording them keeps the check meaningful: a
 * forbidden string landing in a chunk NOT on this list is a real finding, and
 * the message says to go and look at which public route pulls it in. Since
 * the lane was cut, "DEMO ONLY" and "check dimensions" have left the bundle
 * altogether, so their chunks are no longer excused.
 */
const DIST_HANDOFF: readonly { readonly chunk: RegExp; readonly lane: string }[] = [
  // "Banquet Draft" (MobilePlannerTopBar) and "Example rates" (CostsLensPanel).
  { chunk: /^EditorPage-/u, lane: "Lane 4 — the planner, public at /plan" },
  // "not yet registered" — runtime-package-resolution's captured-layer state.
  { chunk: /^runtime-package-resolution-/u, lane: "Lane 4 — the planner's layers rail" },
  // "being prepared" — twin-copy.ts, the tour's unavailable line (GPU-scoped).
  { chunk: /^TwinPage-/u, lane: "Lane 3 / the 3D batch — the tour at /tour" },
  // "being prepared" — SheetCheckPage.tsx's line for a printed sheet whose
  // layout is not yet approved ("This room's layout is still being prepared.
  // Ask the duty manager..."). It is the layout's real state for the hall team,
  // not the tour's placeholder. First seen when CI began running this sweep on
  // its own build (T-685, 5 November 2026).
  { chunk: /^SheetCheckPage-/u, lane: "the hall team's paper check at /sheet-check" },
];

/**
 * The copy every public route renders from. A page that hard-codes a string
 * outside these modules is caught by the dist sweep below instead.
 */
const PUBLIC_COPY_SOURCES: readonly string[] = [
  "src/pages/home-copy.ts",
  "src/pages/RoomsHomePage.tsx",
  "src/pages/RoomWalkPage.tsx",
  "src/pages/NotFoundPage.tsx",
  "src/pages/fresh/fresh-copy.ts",
  "src/pages/fresh/FreshPage.tsx",
  "src/pages/fresh/FreshEnquiry.tsx",
  "src/pages/fresh/enquiry-fit.ts",
  "src/pages/TradesHouseLeafletPage.tsx",
  "src/pages/TradesHouseCraftQuizPage.tsx",
  "src/lib/room-card-copy.ts",
  // The venue truth moved to the shared types package (T-649).
  "../types/src/trades-hall-venue-truth.ts",
];

/** Public pages whose "Enquire" must reach the composer, never a mail client. */
const NO_MAILTO_SOURCES: readonly string[] = [
  "src/pages/home-copy.ts",
  "src/pages/RoomsHomePage.tsx",
  "src/pages/RoomWalkPage.tsx",
  "src/pages/NotFoundPage.tsx",
  "src/pages/fresh/FreshPage.tsx",
  "src/pages/fresh/FreshEnquiry.tsx",
  "src/pages/fresh/enquiry-fit.ts",
  "src/pages/fresh/fresh-copy.ts",
  "src/pages/landing/rite-copy.ts",
  "src/features/trades-house/craft-quiz-model.ts",
  "src/pages/TradesHouseCraftQuizPage.tsx",
];

async function read(relative: string): Promise<string> {
  return readFile(path.resolve(relative), "utf8");
}

/**
 * Strip comments before searching. A comment explaining why a phrase was
 * removed must not itself trip the guard — that is how a rule stops being
 * documentable and starts being folklore.
 */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, " ")
    .replace(/(^|[^:])\/\/[^\n]*/gu, "$1 ");
}

async function distTextFiles(): Promise<readonly string[]> {
  const dist = path.resolve("dist");
  if (!existsSync(dist)) return [];
  const found: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (/\.(?:js|css|html|txt|xml|webmanifest)$/u.test(entry.name)) {
        found.push(full);
      }
    }
  };
  await walk(dist);
  return found;
}

describe("public copy sweep — no engineering vocabulary on a public route", () => {
  it.each(FORBIDDEN)("never says $text (it was on the $seenOn)", async ({ text }) => {
    const offenders: string[] = [];
    for (const relative of PUBLIC_COPY_SOURCES) {
      const body = withoutComments(await read(relative));
      if (body.includes(text)) offenders.push(relative);
    }
    expect(offenders).toEqual([]);
  });

  it("draws the front door's every word from home-copy, and none of it is forbidden", async () => {
    const { allHomeCopy } = await import("../pages/home-copy.js");
    const words = allHomeCopy();
    expect(words.length).toBeGreaterThan(20);
    for (const line of words) {
      for (const { text } of FORBIDDEN) {
        expect(line, `"${line}" contains "${text}"`).not.toContain(text);
      }
    }
  });

  it("keeps the same guarantee over /fresh's copy", async () => {
    const { allFreshCopy } = await import("../pages/fresh/fresh-copy.js");
    for (const line of allFreshCopy()) {
      for (const { text } of FORBIDDEN) {
        expect(line, `"${line}" contains "${text}"`).not.toContain(text);
      }
    }
  });
});

/**
 * Claims the venue's own sources contradict (trust check, 28 October 2026),
 * each with the source that does. Goal 07 forbids copy that claims what the
 * venue has not verified.
 */
const CONTRADICTED: readonly { readonly text: string; readonly because: string }[] = [
  {
    text: "since 1791",
    because: "the hall was first used in September 1794 (TheGlasgowStory; the venue's leaflet, \"Opened in 1794\"); 1791 is Robert Adam's design",
  },
  { text: "Six rooms", because: "the front door shows eight rooms; six is how many publish capacities" },
];

describe("public copy sweep — no claim the venue's own sources contradict", () => {
  it.each(CONTRADICTED)("never says $text: $because", async ({ text }) => {
    const offenders: string[] = [];
    for (const relative of [...PUBLIC_COPY_SOURCES, "src/pages/landing/rite-copy.ts", "index.html"]) {
      const body = withoutComments(await read(relative));
      if (body.includes(text)) offenders.push(relative);
    }
    expect(offenders).toEqual([]);
  });

  it("counts the whole years the hall has stood lit from its first use, 17 September 1794", async () => {
    const { hallLitYears } = await import("../pages/landing/rite-copy.js");
    expect(hallLitYears(new Date(2026, 11, 31))).toBe(232);
    expect(hallLitYears(new Date(2027, 0, 1))).toBe(232);
    expect(hallLitYears(new Date(2027, 8, 16, 23, 59))).toBe(232);
    expect(hallLitYears(new Date(2027, 8, 17))).toBe(233);
    expect(hallLitYears(new Date(2027, 11, 31))).toBe(233);
  });

  it("takes the years it names from the day it is read", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2031, 0, 1) });
    vi.resetModules();
    onTestFinished(() => { vi.useRealTimers(); vi.resetModules(); });
    const { FRESH_FOOTER_NOTE, FRESH_HEADLINE_AFTER } = await import("../pages/fresh/fresh-copy.js");
    expect(FRESH_HEADLINE_AFTER).toBe("for 236 years.");
    expect(FRESH_FOOTER_NOTE).toBe("© 2031 The Trades House of Glasgow · Powered by Venviewer");
  });

  it("keeps the front door's meta description and the static tags one sentence", async () => {
    const { HOME_META_DESCRIPTION } = await import("../pages/home-copy.js");
    const html = await read("index.html");
    expect(html.split(HOME_META_DESCRIPTION).length - 1).toBe(2);
  });
});

describe("public copy sweep — every Enquire posts, none of them mails", () => {
  it.each(NO_MAILTO_SOURCES)("%s offers no mailto", async (relative) => {
    const body = withoutComments(await read(relative));
    expect(body).not.toContain("mailto:");
  });

  it("posts the venues.slug row, never the asset slug", async () => {
    const composer = await read("src/pages/fresh/FreshEnquiry.tsx");
    expect(composer).toContain("TRADES_HALL_ENQUIRY_VENUE_SLUG");
    const types = await import("@omnitwin/types");
    // The two-slug embarrassment: the asset namespace is "trades-hall" and the
    // database row is "trades-hall-glasgow". Posting the first 404s silently.
    expect(types.TRADES_HALL_ENQUIRY_VENUE_SLUG).toBe("trades-hall-glasgow");
    expect(types.TRADES_HALL_ENQUIRY_VENUE_SLUG).not.toBe(types.TRADES_HALL_ASSET_SLUG);
  });

  it("reaches the composer from the front door, the room walk and the not-found page", async () => {
    for (const relative of [
      "src/pages/RoomsHomePage.tsx",
      "src/pages/RoomWalkPage.tsx",
      "src/pages/NotFoundPage.tsx",
    ]) {
      expect(await read(relative), relative).toContain("#enquire");
    }
  });
});

describe("public copy sweep — the crawlable surface", () => {
  it("keeps /pricing and /demo out of robots and the sitemap", async () => {
    const robots = await read("public/robots.txt");
    const sitemap = await read("public/sitemap.xml");
    expect(robots).toContain("Disallow: /pricing");
    expect(robots).toContain("Disallow: /demo");
    expect(sitemap).not.toContain("venviewer.com/pricing");
    expect(sitemap).not.toContain("venviewer.com/demo");
  });

  it("lists no retired route in the sitemap", async () => {
    const sitemap = await read("public/sitemap.xml");
    for (const retired of ["/landing", "/welcome", "/living-hall", "/editor"]) {
      expect(sitemap, retired).not.toContain(`venviewer.com${retired}<`);
    }
  });

  it("serves an apple-touch-icon, a manifest and a security.txt on this domain", async () => {
    expect(existsSync(path.resolve("public/apple-touch-icon.png"))).toBe(true);
    const manifest: unknown = JSON.parse(await read("public/site.webmanifest"));
    expect(manifest).toMatchObject({ start_url: "/", display: "standalone" });
    const security = await read("public/.well-known/security.txt");
    // RFC 9116 section 2.5.3: Canonical must be the URI the file is published
    // at. Check the DIRECTIVE lines, not the whole file: the comment recording
    // why the old domain went has every right to name it.
    const directives = security
      .split(/\r?\n/u)
      .filter((line) => line.trim() !== "" && !line.startsWith("#"));
    expect(directives).toContain("Canonical: https://venviewer.com/.well-known/security.txt");
    for (const line of directives) {
      expect(line, line).not.toContain("omnitwin.com");
    }
  });

  it("asks for viewport-fit=cover, the icons and exactly one theme colour", async () => {
    const html = await read("index.html");
    expect(html).toContain("viewport-fit=cover");
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain('rel="manifest"');
    // One value for both schemes: the page ground is ivory either way, and the
    // old pair painted the iOS status bar near-black over an ivory page.
    expect(html.match(/name="theme-color"/gu)).toHaveLength(1);
  });
});

describe("public copy sweep — the built bundle", () => {
  it("says what to do when the app's first file will not load, in every page that the build writes", async () => {
    // The words used to stand in an attribute of the script's tag. The build writes that tag anew, so no visitor ever
    // read them and the opening screen stayed for good (T-1066). Only the finished pages can show that.
    const pages = (await distTextFiles()).filter((file) => /[\\/]dist[\\/](?:index|route-documents[\\/][^\\/]+)\.html$/u.test(file));
    if (pages.length === 0) {
      expect(process.env["REQUIRE_WEB_DIST"], "the Build job must sweep the bundle it built").not.toBe("1");
      return;
    }
    expect(pages.length).toBeGreaterThan(1);
    for (const file of pages) {
      const html = await readFile(file, "utf8");
      const watch = html.indexOf("<h1>Couldn't reach the server</h1>");
      expect(watch, file).toBeGreaterThan(-1);
      expect(watch, `${file}: the watch stands before the first tag that asks for a file`)
        .toBeLessThan(html.search(/<link\b|<script\b[^>]*\ssrc=/u));
      expect(html, file).not.toMatch(/\sonerror=/u);
    }
  });

  it("holds nothing up before the opening screen while a style sheet is on its way, in every page that the build writes", async () => {
    // A plain script waits for the style sheets above it, and what is below it is not read meanwhile. The watch over a dead
    // line (T-1066) looks for the opening screen, so below such a script it would do nothing just when it is needed.
    const pages = (await distTextFiles()).filter((file) => /[\\/]dist[\\/](?:index|route-documents[\\/][^\\/]+)\.html$/u.test(file));
    if (pages.length === 0) {
      expect(process.env["REQUIRE_WEB_DIST"], "the Build job must sweep the bundle it built").not.toBe("1");
      return;
    }
    for (const file of pages) {
      const html = (await readFile(file, "utf8")).replace(/<!--[\s\S]*?-->/gu, "");
      const sheet = html.indexOf('<link rel="stylesheet"');
      const opening = html.indexOf('id="vv-bootstrap"');
      expect(sheet, file).toBeGreaterThan(-1);
      expect(opening, file).toBeGreaterThan(sheet);
      expect(html.slice(sheet, opening).match(/<script(?![^>]*type="(?:module|application\/ld\+json)")[^>]*>/gu), file).toBeNull();
    }
  });

  it("asks for the style sheets first and for the photograph of the hall last, in every page that the build writes", async () => {
    // A server may send files in the order they are asked for (home-route-preload-plugin.ts). In another one an old phone then
    // waits a second longer for the words, or two and a half for a page that can be used, and nothing on the screen says why.
    const pages = (await distTextFiles()).filter((file) => /[\\/]dist[\\/](?:index|route-documents[\\/][^\\/]+)\.html$/u.test(file));
    if (pages.length === 0) {
      expect(process.env["REQUIRE_WEB_DIST"], "the Build job must sweep the bundle it built").not.toBe("1");
      return;
    }
    for (const file of pages) {
      const html = (await readFile(file, "utf8")).replace(/<!--[\s\S]*?-->/gu, "");
      const sheets = [...html.matchAll(/<link rel="stylesheet"[^>]* href="[^"]+"/gu)].map(([tag]) => / href="[^"]+"/u.exec(tag)?.[0] ?? "");
      const scripts = [html.indexOf('<script type="module"'), html.indexOf("var modules = ")];
      expect(Math.min(...scripts), file).toBeGreaterThan(-1);
      expect(sheets.length, file).toBeGreaterThan(0);
      for (const sheet of sheets) expect(html.indexOf(sheet), `${file}:${sheet} in front of the app and the page`).toBeLessThan(Math.min(...scripts));
      expect(html.indexOf("heroPreload = "), `${file}: the photograph behind them`).toBeGreaterThan(Math.max(...scripts));
    }
  });

  it("ships none of the front door's retired strings in dist/", async () => {
    const files = await distTextFiles();
    if (files.length === 0) {
      // Vitest runs before `vite build` in CI's unit job, so `dist/` is absent
      // there and this says so rather than reporting a pass it did not earn.
      // Run `pnpm --filter @omnitwin/web build` first to exercise it. CI's
      // Build job runs this file after its build with REQUIRE_WEB_DIST=1, where
      // an empty dist/ is a failure (T-685).
      expect(process.env["REQUIRE_WEB_DIST"], "the Build job must sweep the bundle it built").not.toBe("1");
      expect(existsSync(path.resolve("dist"))).toBe(false);
      return;
    }
    const offenders: string[] = [];
    for (const file of files) {
      const body = await readFile(file, "utf8");
      for (const { text } of FORBIDDEN) {
        if (body.includes(text)) offenders.push(`${path.basename(file)}: ${text}`);
      }
    }

    // T-616 RETIRED these, so none may survive anywhere in the bundle: no other
    // lane owns them and there is no chunk they could legitimately ride in.
    const mine = offenders.filter((line) =>
      OWNED_BY_THE_FRONT_DOOR.some((text) => line.endsWith(`: ${text}`)),
    );
    expect(mine, "a string this lane retired is still in the bundle").toEqual([]);

    // The rest belong to the planner and the twin, each recorded against the
    // lane that owns it (see DIST_HANDOFF). Deliberately a SUBSET check rather
    // than the frozen equality Lane 1's GOLD_HANDOFF uses: those lanes are
    // still landing, and a lane clearing its own string must not turn this
    // test red on its PR. The cost is that this cannot notice a string being
    // fixed; the benefit is that it cannot block the fix.
    const unowned = offenders.filter(
      (line) => !DIST_HANDOFF.some((rule) => rule.chunk.test(line)),
    );
    expect(
      unowned.sort(),
      "a forbidden string reached a chunk no lane has claimed — check whether a public route loads it",
    ).toEqual([]);
  });
});
