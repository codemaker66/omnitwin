import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// Words on staff, client and public pages at WCAG AA: 4.5:1, or 3:1 for text of
// 24 px and more. Each row reads the colour its rule declares now, through the
// token it names, and the ground that rule's text sits on, so a later edit of
// either fails here before a browser is started. The live audit
// (e2e/accessibility-route-audit.spec.ts) measures the rendered routes.
// ---------------------------------------------------------------------------

const css = (path: string): string => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const REGISTER = css("src/styles/hallkeeper-register.css");
const PLANS = css("src/pages/hallkeeper/hallkeeper-room-plans.css");
const SHEET = css("src/pages/hallkeeper-sheet.css");
const EVENT = css("src/components/events/client-event-schedule.css");
const FRESH = css("src/pages/fresh/fresh.css");

/** The value a rule gives a property: the rule whose selector is exactly this one. */
function declared(sheet: string, selector: string, property: string): string {
  const at = sheet.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`No rule for ${selector}`);
  const body = sheet.slice(at, sheet.indexOf("}", at));
  const found = new RegExp(`(?<![\\w-])${property}\\s*:\\s*([^;]+);`, "u").exec(body);
  if (found === null) throw new Error(`${selector} declares no ${property}`);
  return (found[1] ?? "").trim();
}

/** A colour, through the custom property it names if it names one, first declared in `tokens`. */
function colour(value: string, tokens: string): string {
  const name = /^var\((--[\w-]+)\)$/u.exec(value)?.[1];
  if (name === undefined) return value;
  const found = new RegExp(`(?<![\\w-])${name}\\s*:\\s*([^;]+);`, "u").exec(tokens);
  if (found === null) throw new Error(`No declaration of ${name}`);
  return colour((found[1] ?? "").trim(), tokens);
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

function ratio(a: string, b: string): number {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const IVORY = colour("var(--hk-ivory)", REGISTER);
const RAISED = colour("var(--hk-ivory-raised)", REGISTER);
const tone = (name: string): string => declared(SHEET, `.hk-tone-${name}`, "--hk-phase");
const TONES = ["structure", "furniture", "dress", "technical", "final"].map(tone);
const ROWS: readonly (readonly [string, string, readonly string[], number])[] = [
  ["the room plans' eyebrow", colour(declared(PLANS, ".hk-room-plans-eyebrow", "color"), REGISTER), [IVORY], 4.5],
  ["the room plans' introduction", colour(declared(PLANS, ".hk-room-plans-intro", "color"), REGISTER), [IVORY], 4.5],
  ["the room plans' list note", colour(declared(PLANS, ".hk-room-plans-rail-heading span", "color"), REGISTER), [declared(PLANS, ".hk-room-plans-rail", "background")], 4.5],
  ["the room plans' room label", colour(declared(PLANS, ".hk-room-plans-room-heading p", "color"), REGISTER), [RAISED], 4.5],
  ["the sheet's zone names", colour(declared(SHEET, ".hk-zone-name", "color"), REGISTER), [IVORY, RAISED], 4.5],
  ["the sheet's ticked rows", colour(declared(SHEET, ".hk-row.checked .hk-row-name", "color"), REGISTER), [IVORY, RAISED], 4.5],
  ["the sheet's phase counts", colour(declared(SHEET, ".hk-phase-title small", "color"), REGISTER), TONES, 4.5],
  ["the sheet's \"after\" mark", declared(SHEET, ".hk-after", "color"), [declared(SHEET, ".hk-after", "background")], 4.5],
  ["the client's event label", colour(declared(EVENT, ".client-event-kicker", "color"), EVENT), [colour("var(--event-paper)", EVENT)], 4.5],
  ["the client's phase numbers", colour(declared(EVENT, ".client-event-phase-number", "color"), EVENT), [declared(EVENT, ".client-event-phase-number", "background")], 4.5],
  // Large words, 38px and more at every width: 3:1. The lighter ochre keeps the candle's glow.
  ["the about page's lit word", colour(declared(FRESH, ".fr-kinetic", "color"), FRESH), [colour("var(--fr-paper)", FRESH), colour("var(--fr-paper-2)", FRESH)], 3],
  ["the about page's drop capital", colour(declared(FRESH, ".fr-heritage-words p::first-letter", "color"), FRESH), [colour("var(--fr-paper)", FRESH), colour("var(--fr-paper-2)", FRESH)], 3],
];

describe("words on pages stand out from what is behind them", () => {
  it.each(ROWS)("%s", (_, ink, grounds, least) => {
    for (const ground of grounds) expect({ ground, enough: ratio(ink, ground) >= least, ratio: ratio(ink, ground).toFixed(2) }).toMatchObject({ enough: true });
  });

  it("takes the plain ochre for words on dark paper, where it reads", () => {
    // The theme a visitor's own device asks for, and the one they choose.
    for (const from of ['.fr-root:not([data-theme="light"]) {', '.fr-root[data-theme="dark"] {']) {
      const at = FRESH.indexOf(from);
      expect(at, from).toBeGreaterThan(-1);
      const dark = FRESH.slice(at);
      expect(ratio(colour("var(--fr-ochre-ink)", dark), colour("var(--fr-paper)", dark)), from).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("gives a date or time field the app's one focus ring when its calendar button has the focus", () => {
    const shared = css("src/global.css");
    const ring = shared.slice(0, shared.indexOf("outline: var(--vv-focus-ring);"));
    expect(ring.slice(ring.lastIndexOf("}"))).toMatch(/input:is\(\[type="date"\], \[type="time"\][^{]*\):focus-within \{/u);
  });
});
