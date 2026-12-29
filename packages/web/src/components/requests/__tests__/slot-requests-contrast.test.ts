import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// The request slab's summary line ("2 requests · 1 waiting") is the words that
// carry the slab's meaning, and the reduced-motion experience entire. It does
// not sit on a dark request card: it stands on the Day Board slot's own light
// ground. Written for the dark tablet arrangement it was paper on ivory (about
// 1.1:1) and bright copper on ivory (about 2.2:1), which a rendered-board check
// found and no unit test could. This reads the three stylesheets that decide
// it and holds both summary colours, and the line that says the requests
// could not be loaded, to AA on every ground a slot can take.
// A failure is said on the dark grounds, on a request card or in the composer
// beside "Send it", so its words are held to AA there too.
// ---------------------------------------------------------------------------

function css(path: string): string {
  return readFileSync(resolve(path), "utf8").replaceAll(/\/\*[\s\S]*?\*\//g, "");
}

type Rgb = readonly [number, number, number];

function hex(value: string): Rgb {
  const match = /^#([0-9a-f]{6})$/iu.exec(value.trim());
  if (match === null) throw new Error(`Not an opaque #rrggbb colour: ${value}`);
  const raw = match[1] ?? "";
  return [
    Number.parseInt(raw.slice(0, 2), 16),
    Number.parseInt(raw.slice(2, 4), 16),
    Number.parseInt(raw.slice(4, 6), 16),
  ];
}

function luminance([r, g, b]: Rgb): number {
  const channel = (value: number): number => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(foreground: Rgb, background: Rgb): number {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

/** The register's own values, as the six hallkeeper surfaces receive them,
 *  and the house's: the Day Board takes its grounds from the desks' sheet. */
function registerTokens(): ReadonlyMap<string, string> {
  const tokens = new Map<string, string>();
  for (const sheet of ["src/styles/house-tokens.css", "src/styles/hallkeeper-register.css"]) {
    for (const match of css(sheet).matchAll(/(--(?:hk|house)-[a-z0-9-]+)\s*:\s*(#[0-9a-f]{6})\s*;/giu)) {
      tokens.set(match[1] ?? "", match[2] ?? "");
    }
  }
  return tokens;
}

/** A `var(--hk-x, #fallback)` colour, resolved the way the page resolves it. */
function colourOf(declaration: string, tokens: ReadonlyMap<string, string>): Rgb {
  const variable = /var\(\s*(--[a-z0-9-]+)\s*(?:,\s*(#[0-9a-f]{6}))?\s*\)/iu.exec(declaration);
  if (variable === null) return hex(declaration);
  const value = tokens.get(variable[1] ?? "") ?? variable[2];
  if (value === undefined) throw new Error(`Unresolved colour: ${declaration}`);
  return hex(value);
}

function colourRule(source: string, selector: string): string {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const body = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "u").exec(source)?.[1] ?? "";
  const colour = /(?:^|[;\s])color\s*:\s*([^;]+);/u.exec(body)?.[1];
  if (colour === undefined) throw new Error(`${selector} declares no colour`);
  return colour.trim();
}

function backgroundRule(source: string, selector: string): string {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const body = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "u").exec(source)?.[1] ?? "";
  const background = /(?:^|[;\s])background\s*:\s*([^;]+);/u.exec(body)?.[1];
  if (background === undefined) throw new Error(`${selector} declares no background`);
  return background.trim();
}

/** The grounds a request region can stand on (goal 19 S3): the open slot's
 *  raised panel, where the slab lives, and the board's ground and sunk
 *  fills. Read from the board's own `--lt-*` tokens on `.dayboard`, resolved
 *  through the register the way the page resolves them. */
function slotGrounds(): readonly (readonly [string, Rgb])[] {
  const board = css("src/pages/hallkeeper/day-board.css");
  const block = /\.dayboard\s*\{([^}]*)\}/u.exec(board)?.[1] ?? "";
  const tokens = registerTokens();
  return ["--lt-raised", "--lt-ground", "--lt-sunk"].map((name) => {
    const value = new RegExp(`${name}\\s*:\\s*([^;]+);`, "u").exec(block)?.[1];
    if (value === undefined) throw new Error(`${name} is not declared on .dayboard`);
    return [name, colourOf(value.trim(), tokens)] as const;
  });
}

describe("the request slab's words on a Day Board slot's own ground", () => {
  const tokens = registerTokens();
  const slab = css("src/components/requests/slot-requests.css");

  it.each([
    [".vv-requests-summary", "quiet"],
    ['.vv-requests-summary[data-urgent="true"]', "urgent"],
    [".vv-requests-unavailable", "could not be loaded"],
  ])("keeps the %s words (%s) at AA on every slot ground", (selector) => {
    const ink = colourOf(colourRule(slab, selector), tokens);
    for (const [ground, colour] of slotGrounds()) {
      // 13px at weight 600 is normal-size text: the 4.5:1 bar.
      expect(contrast(ink, colour), `${selector} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("the words that say something could not be sent", () => {
  const tokens = registerTokens();
  const slab = css("src/components/requests/slot-requests.css");

  it.each([".vv-request", ".vv-request-composer"])("stay at AA on the %s ground", (ground) => {
    const ink = colourOf(colourRule(slab, ".vv-request-error"), tokens);
    const background = colourOf(backgroundRule(slab, ground), tokens);
    // 12px is normal-size text: the 4.5:1 bar.
    expect(contrast(ink, background), `.vv-request-error on ${ground}`).toBeGreaterThanOrEqual(4.5);
  });
});

// Goal 19 S4: the cards moved onto the paper arrangement inside the ivory
// slot. Every word on a card and in the composer is held to AA on the card's
// own ground, and the card's ground is the register's raised ivory, so it
// reads as part of the slot rather than a dark object inside it.
describe("the request card on the paper arrangement", () => {
  const tokens = registerTokens();
  const slab = css("src/components/requests/slot-requests.css");
  const card = colourOf(backgroundRule(slab, ".vv-request"), tokens);

  it("stands on the register's raised ivory", () => {
    expect(card).toEqual(hex("#fffdf8"));
    expect(colourOf(backgroundRule(slab, ".vv-request-composer"), tokens)).toEqual(hex("#fffdf8"));
  });

  it.each([
    ".vv-request-what", ".vv-request-who", ".vv-request-detail", ".vv-request-handover-note", ".vv-request-choices legend",
    ".vv-request-field", ".vv-request-action--take", ".vv-request-readers", ".vv-request-reach", ".vv-request-words-who", ".vv-request-words-body",
    ".vv-request-unread", ".vv-request-more", ".vv-request-asked-by",
  ])("keeps the %s words at AA on the card", (selector) => {
    const ink = colourOf(colourRule(slab, selector), tokens);
    expect(contrast(ink, card), `${selector} on the card`).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the button that leads once an answer is written", () => {
  it("keeps its word at AA on its forest, and the forest at 3:1 on the card", () => {
    const tokens = registerTokens();
    const slab = css("src/components/requests/slot-requests.css");
    const ground = colourOf(backgroundRule(slab, ".vv-request-action--lead:hover"), tokens);
    expect(contrast(colourOf(colourRule(slab, ".vv-request-action--lead:hover"), tokens), ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ground, colourOf(backgroundRule(slab, ".vv-request"), tokens))).toBeGreaterThanOrEqual(3);
  });

  it("is as tall as every other press on the card, and the empty field with them", () => {
    const slab = css("src/components/requests/slot-requests.css");
    expect(/\.vv-request-action,\s*\.vv-request-ask,\s*\.vv-request-choice\s*\{[^}]*min-height:\s*44px/u.test(slab)).toBe(true);
    expect(/\.vv-request-action--(?:lead|take)[^{]*\{[^}]*min-height/u.test(slab)).toBe(false);
    expect(/\.vv-request-field textarea\s*\{[^}]*min-height:\s*44px/u.test(slab)).toBe(true);
  });
});

describe("the “Now” pill on a request", () => {
  it("keeps its word at AA on its own ground", () => {
    const tokens = registerTokens();
    const slab = css("src/components/requests/slot-requests.css");
    const ink = colourOf(colourRule(slab, ".vv-request-urgent"), tokens);
    // Small bold type is normal-size text: the 4.5:1 bar.
    expect(contrast(ink, colourOf(backgroundRule(slab, ".vv-request-urgent"), tokens))).toBeGreaterThanOrEqual(4.5);
  });
});

// Beside a message that did not go stands what became of it, and the message
// itself by its words, on the slot's own ground.
describe("the sentence beside a message that did not go", () => {
  it("keeps its words at AA and its edge at 3:1 on every slot ground", () => {
    const tokens = registerTokens();
    const sheet = css("src/components/conversations/slot-conversation.css");
    const ink = colourOf(colourRule(sheet, ".vv-conversation-failure"), tokens);
    const edge = colourOf(/\.vv-conversation-failure\s*\{[^}]*border-left\s*:\s*3px solid ([^;]+);/u.exec(sheet)?.[1] ?? "", tokens);
    for (const [ground, colour] of slotGrounds()) {
      expect(contrast(ink, colour), `the words on ${ground}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(edge, colour), `the edge on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });
});

// The copper audience badge (D6) on the slot's conversation: its words are
// the deeper copper on the raised ivory, so 12 px bold clears AA, and its
// edge clears 3:1 as a boundary.
describe("the “Client can read this” badge", () => {
  const tokens = registerTokens();
  const sheet = css("src/components/conversations/slot-conversation.css");

  it("keeps its words at AA and its edge at 3:1 on its own ground", () => {
    const ink = colourOf(colourRule(sheet, ".vv-thread-badge"), tokens);
    const ground = colourOf(backgroundRule(sheet, ".vv-thread-badge"), tokens);
    expect(contrast(ink, ground)).toBeGreaterThanOrEqual(4.5);
    const edge = colourOf(/border\s*:\s*1px solid ([^;]+);/u.exec(/\.vv-thread-badge\s*\{([^}]*)\}/u.exec(sheet)?.[1] ?? "")?.[1]?.trim() ?? "", tokens);
    expect(contrast(edge, ground)).toBeGreaterThanOrEqual(3);
  });
});
