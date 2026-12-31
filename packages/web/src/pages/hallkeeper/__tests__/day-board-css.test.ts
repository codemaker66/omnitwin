import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// What the Day Board's stylesheet promises the floor, read from the
// stylesheet itself: jsdom lays nothing out, so a page test can show an
// element is there but not that a rule keeps it in view or on paper.
//   - On a phone this hallkeeper's next action stays at the top while the
//     rooms scroll under it (D7).
//   - "Print today" prints every room and every slot in words: paper hides
//     the screen's chrome, never a room, a slot or what it says.
//   - Live is calm (T-753, 22 November 2026): the house ink, an ink dot in a
//     thin ink ring that breathes, and never the refusal's oxblood or the
//     red that means trouble.
//   - What could not be read is said at the foot of the office's screen, over
//     the page and not in it, and at the head of the paper.
// ---------------------------------------------------------------------------

interface Rule {
  readonly selectors: readonly string[];
  readonly declarations: ReadonlyMap<string, string>;
}

const CSS = readFileSync(resolve("src/pages/hallkeeper/day-board.css"), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");

/** The text inside the braces that open at `open`, braces balanced. */
function braced(text: string, open: number): string {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1;
    if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, index);
    }
  }
  throw new Error("Unbalanced braces in day-board.css");
}

/** The body of every block whose prelude matches `prelude`, a pattern that
 *  allows any whitespace: "@media (max-width:760px)" is the same block. */
function atBlocks(prelude: RegExp): readonly string[] {
  return [...CSS.matchAll(new RegExp(prelude.source, "gu"))]
    .map((match) => braced(CSS, CSS.indexOf("{", match.index)));
}

/** The plain rules in a block: "a, b { x: y; }". */
function rules(body: string): readonly Rule[] {
  const found: Rule[] = [];
  for (const match of body.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    const declarations = new Map<string, string>();
    for (const declaration of (match[2] ?? "").split(";")) {
      const colon = declaration.indexOf(":");
      if (colon === -1) continue;
      declarations.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
    }
    // A selector's whitespace collapsed, so a selector split over lines is
    // the selector a test names.
    found.push({ selectors: (match[1] ?? "").split(",").map((selector) => selector.trim().replaceAll(/\s+/gu, " ")).filter((selector) => selector !== ""), declarations });
  }
  return found;
}

/** Every rule in the sheet, inside a media block or not. */
const SHEET: readonly Rule[] = rules(CSS);

/** What an element selector hides: the last class of its last compound, or
 *  the whole selector when that compound names no class (`> *`, a tag, an
 *  attribute), so no hiding rule can slip past the lists below unnamed. */
function hiddenTarget(selector: string): string {
  const compound = selector.split(/\s+|>|\+|~/u).filter((part) => part !== "").pop() ?? "";
  const classes = [...compound.matchAll(/\.([\w-]+)/gu)].map((match) => match[1] ?? "");
  return classes.pop() ?? selector;
}

/** The declarations a selector ends with in a block, later rules winning. */
function cascaded(block: readonly Rule[], selector: string): ReadonlyMap<string, string> {
  const merged = new Map<string, string>();
  for (const rule of block) {
    if (!rule.selectors.includes(selector)) continue;
    for (const [property, value] of rule.declarations) merged.set(property, value);
  }
  return merged;
}

/** A declared value as the cascade compares it: no !important, lower case. */
function plain(value: string | undefined): string {
  return (value ?? "").replace(/!\s*important\s*$/iu, "").trim().toLowerCase();
}

/** Nothing: 0, 0px, .0em, 0%. */
function zero(value: string | undefined): boolean {
  return /^[+-]?(?:0+(?:\.0*)?|\.0+)(?:[a-z]+|%)?$/u.test(plain(value));
}

/** A colour with nothing to see: transparent, or any colour whose alpha is
 *  nothing (#0000, #ffffff00, rgba(0, 0, 0, 0), rgb(0 0 0 / 0)). */
function transparent(value: string | undefined): boolean {
  const colour = plain(value);
  if (colour === "transparent" || /^#(?:[\da-f]{3}0|[\da-f]{6}00)$/u.test(colour)) return true;
  const inside = /^[a-z-]+\((.*)\)$/u.exec(colour)?.[1];
  if (inside === undefined) return false;
  const commas = inside.split(",");
  const alpha = inside.includes("/") ? inside.split("/").pop() : commas.length === 4 ? commas.pop() : undefined;
  return alpha !== undefined && zero(alpha);
}

/** Whether a rule hides what `selector` selects, in any of the ways a sheet
 *  can: no box (display), no paint (visibility, opacity, a transparent
 *  colour or text fill), no glyphs (a zero font size), nothing rendered
 *  inside it (content-visibility), or a box with no height or width whose
 *  overflow is not visible (paper cannot scroll), set in this rule or in
 *  any other for the same selector. */
function hides(rule: Rule, selector: string): boolean {
  const value = (property: string): string => plain(rule.declarations.get(property));
  if (value("display") === "none" || value("visibility") === "hidden" || value("visibility") === "collapse") return true;
  if (zero(rule.declarations.get("opacity")) || zero(rule.declarations.get("font-size"))) return true;
  if (transparent(rule.declarations.get("color")) || transparent(rule.declarations.get("-webkit-text-fill-color"))) return true;
  if (value("content-visibility") === "hidden") return true;
  const overflow = cascaded(SHEET, selector);
  const clipped = (properties: readonly string[]): boolean =>
    properties.some((property) => /\b(?:hidden|clip|auto|scroll)\b/u.test(plain(overflow.get(property))));
  const flat = ["height", "max-height", "block-size", "max-block-size"].some((property) => zero(rule.declarations.get(property)));
  const narrow = ["width", "max-width", "inline-size", "max-inline-size"].some((property) => zero(rule.declarations.get(property)));
  return (flat && clipped(["overflow", "overflow-y", "overflow-block"]))
    || (narrow && clipped(["overflow", "overflow-x", "overflow-inline"]));
}

describe("the Day Board's stylesheet", () => {
  it("keeps this hallkeeper's next action at the top of a phone while the rooms scroll under it", () => {
    const phone = atBlocks(/@media\s*\(\s*max-width\s*:\s*760px\s*\)\s*\{/u).flatMap(rules);
    const sticky = cascaded(phone, ".dayboard[data-layout=\"phone\"] .dayboard-next");
    expect(sticky.get("position")).toBe("sticky");
    expect(sticky.get("top")).toBe("0");
    // Nothing elsewhere in the sheet takes it back (rules() reads every
    // rule, inside a media block or not).
    expect(rules(CSS).filter((rule) => rule.selectors.includes(".dayboard[data-layout=\"phone\"] .dayboard-next"))).toHaveLength(1);
  });

  it("draws live in the house ink, as an ink dot in a thin ink ring that breathes, never in oxblood or red", () => {
    const board = cascaded(rules(CSS), ".dayboard");
    expect(board.get("--lt-live")).toBe("var(--house-ink-1)");
    // Every rule that draws live, on every register, keeps clear of the
    // refusal colour and of the reds that mean trouble.
    const live = rules(CSS).filter((rule) => rule.selectors.some((selector) => /live/u.test(selector) && !/dayboard-live-dot/u.test(selector)));
    expect(live.length).toBeGreaterThan(4);
    for (const rule of live) {
      for (const [property, value] of rule.declarations) {
        expect(`${rule.selectors.join(", ")} { ${property}: ${value} }`).not.toMatch(/oxblood|--lt-red|--db-red|brick|alert|#8e3a2c/iu);
      }
    }
    // The ring round the dot, in the live tone, breathing on the epoch.
    const ring = cascaded(rules(CSS), ".dayboard-slab[data-motion=\"live-breath\"] .dayboard-dot::after");
    expect(ring.get("border")).toBe("1.5px solid var(--db-tone)");
    expect(ring.get("animation")).toBe("lt-live-ring var(--lt-breath-live) ease-in-out infinite");
    expect(ring.get("animation-delay")).toBe("calc(-1ms * var(--lt-epoch-phase-ms))");
    // The old glow from the slot's edge is gone.
    expect(rules(CSS).some((rule) => rule.selectors.includes(".dayboard-slab[data-motion=\"live-breath\"]::after"))).toBe(false);
    // On the forest panel live is sage-lit, never the brick of trouble.
    expect(cascaded(rules(CSS), ".dayboard-detail.dayboard-tone-live").get("--db-tone-lit")).toBe("var(--house-sage-lit)");
    expect(cascaded(rules(CSS), ".dayboard-detail.dayboard-tone-red").get("--db-tone-lit")).toBe("var(--house-brick-lit)");
  });

  it("pulses a booking's edge from its resting look and back to it, under the booking's words", () => {
    const stops = atBlocks(/@keyframes\s+lt-signal\s*\{/u).flatMap(rules);
    // A first or last frame other than the edge at rest would make it jump as the pulse begins or ends.
    const ends = stops.filter((stop) => stop.selectors.some((at) => ["0%", "from", "100%", "to"].includes(at)));
    expect(ends).toEqual([]);
    const middle = cascaded(stops, "50%");
    expect(Number(middle.get("opacity"))).toBeLessThan(1);
    expect(middle.get("transform")).toMatch(/^scaleX\(\.\d+\)$/u);
    const edge = cascaded(SHEET, ".dayboard-signal");
    expect([edge.get("opacity"), edge.get("transform")], "the edge rests at its full strength and width").toEqual([undefined, undefined]);
    expect(cascaded(SHEET, ".dayboard-signal[data-pulse]").get("animation")).toBe("lt-signal 2s ease-in-out 2");
    // Under the words, and never under the board: the slab keeps its own stack.
    expect(edge.get("z-index")).toBe("-1");
    expect(cascaded(SHEET, ".dayboard-slab").get("isolation")).toBe("isolate");
    // What comes then wears one too, on a stack of its own.
    const then = cascaded(SHEET, ".dayboard-then");
    expect([then.get("position"), then.get("isolation")]).toEqual(["relative", "isolate"]);
  });

  it("shows the title while it holds the keyboard, on a day with no sentence to hold it", () => {
    expect(cascaded(SHEET, ".dayboard-sr").get("clip-path")).toBe("inset(50%)");
    const shown = cascaded(SHEET, ".dayboard-title.dayboard-sr:focus-visible");
    expect([shown.get("position"), shown.get("width"), shown.get("height"), shown.get("clip-path"), shown.get("overflow")])
      .toEqual(["static", "auto", "auto", "none", "visible"]);
  });

  it("rings what the keyboard is taken to when a request opens or its line has left, in the ink of what it lies on", () => {
    const ring = (selector: string): readonly (string | undefined)[] => {
      const shown = cascaded(SHEET, `${selector}:focus-visible`);
      return [cascaded(SHEET, `${selector}:focus`).get("outline"), shown.get("outline"), shown.get("outline-offset")];
    };
    const onPaper = ["none", "2px solid var(--lt-focus)", "2px"];
    expect(ring(".dayboard-rail-open")).toEqual(onPaper);
    expect(ring(".dayboard-rail-title")).toEqual(onPaper);
    // The slot clips what leans past its edge, so its ring is drawn inside it.
    expect(ring(".dayboard-detail")).toEqual(["none", "2px solid var(--house-forest-ink-1)", "-2px"]);
    expect(cascaded(SHEET, ".dayboard-detail").get("overflow")).toBe("clip");
    for (const selector of [".dayboard-panel .dayboard-rail-open:focus-visible", ".dayboard-panel .dayboard-rail-title:focus-visible"]) {
      expect(cascaded(SHEET, selector).get("outline-color")).toBe("var(--house-forest-ink-1)");
    }
  });

  it("says at the foot of the office's screen what could not be read, over the page, and at the head of the paper", () => {
    const screenRules = rules(CSS.slice(0, CSS.search(/@media\s+print\s*\{/u)));
    // First in the page, last on the screen, and held there while the rooms scroll.
    expect(cascaded(screenRules, ".dayboard-foot").get("order")).toBe("1");
    const foot = cascaded(screenRules, '.dayboard-foot[data-says="something"]');
    expect(foot.get("position")).toBe("sticky");
    expect(foot.get("bottom")).toBe("0");
    // On a wide desk it takes no room of the page: a line more would bring a scroll bar, and move everything sideways.
    expect(cascaded(screenRules, '.dayboard[data-layout="desk"] .dayboard-foot').get("height")).toBe("0");
    expect(cascaded(screenRules, '.dayboard[data-layout="desk"] .dayboard-foot > .dayboard-strip').get("position")).toBe("absolute");
    // Elsewhere it keeps the place it has taken at the page's end.
    const kept = screenRules.filter((rule) => rule.selectors.includes('.dayboard:not([data-layout="desk"]) .dayboard-foot[data-says="nothing now"]'));
    expect(kept.length).toBeGreaterThan(0);
    for (const rule of kept) expect(rule.declarations.get("min-height")).toMatch(/^[1-9]\d*px$/u);
    // Its button keeps the working sign's place: "Try again" alone is some 90 px wide, and the sign and its gap 22 more.
    for (const rule of screenRules.filter((entry) => entry.selectors.some((selector) => selector.endsWith(".dayboard-strip-press")) && entry.declarations.has("min-width"))) {
      expect(Number.parseInt(rule.declarations.get("min-width") ?? "", 10), rule.selectors.join(", ")).toBeGreaterThanOrEqual(100);
    }
    expect(cascaded(screenRules, ".dayboard-strip-press").get("min-width")).toBe("116px");
    // Another line of words lifts the strip's upper edge, and not the button under a finger.
    expect(cascaded(screenRules, ".dayboard-foot .dayboard-strip-press").get("align-self")).toBe("flex-end");

    // How fresh the day is has one line, as high whatever it says.
    expect(cascaded(screenRules, ".dayboard-status").get("min-height")).toMatch(/^[1-9]\d*px$/u);
    expect(cascaded(screenRules, ".dayboard-status").get("white-space")).toBe("nowrap");

    const print = atBlocks(/@media\s+print\s*\{/u).flatMap(rules);
    // Paper takes it where it comes in the page: first.
    expect(cascaded(print, '.dayboard[data-register="paper"]').get("display")).toBe("block");
    for (const part of [".dayboard-foot[data-says]", ".dayboard-foot > .dayboard-strip"]) {
      expect(cascaded(print, `.dayboard[data-register="paper"] ${part}`).get("position"), part).toBe("static");
      expect(cascaded(print, `.dayboard[data-register="paper"] ${part}`).get("height"), part).toBe("auto");
    }
  });

  it("prints every room and every slot in words, hiding only the screen's chrome", () => {
    const print = atBlocks(/@media\s+print\s*\{/u).flatMap(rules);
    const hidden = new Set(print
      .flatMap((rule) => rule.selectors.filter((selector) => hides(rule, selector)))
      // A pseudo-element is a decoration, not a word.
      .filter((selector) => !selector.includes("::"))
      .map(hiddenTarget));
    const operational = [
      "dayboard-rooms", "dayboard-room-item", "dayboard-room", "dayboard-room-main", "dayboard-room-name",
      "dayboard-slab", "dayboard-slab-head", "dayboard-slab-title", "dayboard-verb", "dayboard-verb-words",
      "dayboard-slab-time", "dayboard-slab-notes", "dayboard-gap-words", "dayboard-slab-why", "dayboard-slab-seen",
      "dayboard-now-free", "dayboard-room-why", "dayboard-room-foot", "dayboard-then", "dayboard-today-list",
      "dayboard-free", "dayboard-summary", "dayboard-overline", "dayboard-subtitle", "dayboard-title",
      "dayboard-print-note", "dayboard-stale", "dayboard-foot", "dayboard-strip", "dayboard-notice",
    ];
    expect(operational.filter((name) => hidden.has(name))).toEqual([]);
    // What paper does hide is the screen's own furniture.
    expect([...hidden].sort()).toEqual([
      // The dot before a time that is not printed either.
      '.dayboard-overline > [aria-hidden="true"]',
      "dayboard-announcer", "dayboard-counts", "dayboard-days", "dayboard-detail-frame", "dayboard-duty", "dayboard-legend",
      "dayboard-legend-toggle", "dayboard-next", "dayboard-overline-time", "dayboard-panel", "dayboard-print", "dayboard-rail",
      "dayboard-rest", "dayboard-rest-space", "dayboard-room-field", "dayboard-room-photo", "dayboard-showing", "dayboard-status", "dayboard-strip-press",
      // The sentence's other wordings, which only keep room on the screen.
      "dayboard-summary-held",
      "dayboard-today-toggle", "dayboard-tools", "dayboard-wall-foot",
    ]);
    // A day folded away under All of today still prints, every slot of it.
    const folded = cascaded(print, ".dayboard-today-list[hidden]");
    expect(folded.get("display")).toBe("block !important");
    // So do the rooms, and the free rooms' line, that the screen was narrowed
    // to hide: off the screen by an earlier rule, back on paper by this one.
    for (const selector of [".dayboard-rooms[hidden]", ".dayboard-room-item[hidden]", ".dayboard-free[hidden]"]) {
      expect(SHEET.find((rule) => rule.selectors.includes(selector))?.declarations.get("display"), selector).toBe("none !important");
      expect(cascaded(print, selector).get("display"), selector).toBe("block !important");
      expect(cascaded(SHEET, selector).get("display"), selector).toBe("block !important");
    }
    // What the rooms were narrowed to is the screen's to say, and only while
    // they are; the paper says what is on it, and every function's hours.
    expect(cascaded(print, ".dayboard-showing[data-narrowed]").get("display")).toBe("none !important");
    expect(cascaded(print, ".dayboard-showing").get("display")).toBeUndefined();
    for (const selector of [".dayboard-showing-paper", ".dayboard-slab-paper"]) {
      expect(SHEET.filter((rule) => rule.selectors.includes(selector)).flatMap((rule) => rule.declarations.get("display") ?? []), selector).toEqual(["none", "block"]);
      expect(cascaded(print, selector).get("display"), selector).toBe("block");
    }
    // The title the screen keeps for assistive technology prints.
    expect(cascaded(print, ".dayboard-title.dayboard-sr").get("position")).toBe("static");
    // The office's sheet, as tall as the screen beside its panel, is only as
    // long as its words on paper.
    const sheet = print.find((rule) => rule.selectors.includes(".dayboard[data-layout=\"desk\"] .dayboard-sheet"));
    expect(sheet?.declarations.get("display")).toBe("block");
    expect(sheet?.declarations.get("min-height")).toBe("0");
    // A room is never split across two pages, and the wall's rooms are not
    // held to one screen's height on paper.
    const item = print.find((rule) => rule.selectors.includes(".dayboard-room-item"));
    expect(item?.declarations.get("break-inside")).toBe("avoid");
    const wallItems = print.find((rule) => rule.selectors.includes(".dayboard[data-register=\"wall\"] .dayboard-room-item"));
    expect(wallItems?.declarations.get("display")).toBe("block");
    expect(wallItems?.declarations.get("overflow")).toBe("visible");
  });
});

describe("the day's sentence", () => {
  it("sets its unseen wordings in the same place and the same type as the one that is said, so each takes the lines it would", () => {
    const onPaper = new Set(atBlocks(/@media\s+print\s*\{/u).flatMap(rules).map((rule) => JSON.stringify([rule.selectors, [...rule.declarations]])));
    const said = /\.dayboard-summary(?: strong)?$/u;
    const typed = SHEET.filter((rule) => !onPaper.has(JSON.stringify([rule.selectors, [...rule.declarations]]))
      && rule.selectors.some((selector) => said.test(selector))
      && [...rule.declarations.keys()].some((name) => /^(?:font|letter-spacing|line-height|max-width|margin|padding|text-wrap|grid-area)/u.test(name)));
    // The sheet's own, its strong words, the phone's and the wall's.
    expect(typed.length).toBe(4);
    for (const rule of typed) {
      for (const selector of rule.selectors.filter((one) => said.test(one))) expect(rule.selectors).toContain(selector.replace(".dayboard-summary", ".dayboard-summary-held"));
    }
    expect(cascaded(SHEET, ".dayboard-summary").get("grid-area")).toBe("1 / 1");
    expect(SHEET.find((rule) => rule.selectors.length === 1 && rule.selectors[0] === ".dayboard-summary-held")?.declarations.get("visibility")).toBe("hidden");
  });
});
