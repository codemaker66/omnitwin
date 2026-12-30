import { readFileSync } from "node:fs";
import { SEVERITY_PALETTE } from "@omnitwin/types";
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
const BOARD = css("src/pages/EventDayOpsPage.css");
const CAPTURE = css("src/pages/CaptureIntakePage.css");
const ARCHITECT = css("src/pages/EventArchitectPage.css");
const LAB = css("src/pages/TradesHallVisualPage.css");
const PRICING = css("src/components/dashboard/pricing/PricingDesk.css");
const TOKENS = css("src/styles/house-tokens.css");
/** The ivory sheet's names come first in it, before the forest's. */
const IVORY_SHEET = `${css("src/styles/workspace.css")}\n${TOKENS}`;
const TERMS = css("src/components/dashboard/contract-terms/ContractTermsSettings.css");
const BILLING = css("src/components/dashboard/billing-details/BillingDetailsSettings.css");
const DESK = css("src/components/dashboard/enquiries/EnquiriesDesk.css");
/** The forest panel's names, from where they begin. */
const FOREST_PANEL = IVORY_SHEET.slice(IVORY_SHEET.indexOf('[data-register="forest"] {'));
const WAITS = '.agreement-terms .venue-settings__actions button:is(:disabled, [aria-disabled="true"])';
const DECK = css("src/pages/demo/demo-showcase.css");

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

/** What an eye meets where a see-through colour, "rgba(238, 235, 225, .97)", lies over a plain one. */
function over(value: string, ground: string): string {
  const [red = 0, green = 0, blue = 0, alpha = 0] = (/^rgba\(([^)]+)\)$/u.exec(value)?.[1] ?? "").split(",").map(Number);
  if (alpha === 0) throw new Error(`${value} is no see-through colour`);
  return `#${[red, green, blue].map((channel, at) => Math.round(alpha * channel + (1 - alpha) * Number.parseInt(ground.slice(1 + at * 2, 3 + at * 2), 16))
    .toString(16).padStart(2, "0")).join("")}`;
}

/** A colour inside a rule written on one line with others, as the showcase deck's are. */
function packed(sheet: string, selector: string): string {
  const found = sheet.slice(sheet.indexOf(`${selector}{`)).match(/(?<![\w-])color:(#[0-9a-f]{6})/u)?.[1];
  if (found === undefined) throw new Error(`No colour for ${selector}`);
  return found;
}

const IVORY = colour("var(--hk-ivory)", REGISTER);
const RAISED = colour("var(--hk-ivory-raised)", REGISTER);
const tone = (name: string): string => declared(SHEET, `.hk-tone-${name}`, "--hk-phase");
const TONES = ["structure", "furniture", "dress", "technical", "final"].map(tone);
/** The Capture Factory's panel over the darkest of its page, and one of its figures' cards on it. */
const PANEL = over(declared(CAPTURE, ".capture-intake-command", "background"), "#132526");
const CARD = over(declared(CAPTURE, ".capture-intake-metrics article", "background"), PANEL);
const ROWS: readonly (readonly [string, string, readonly string[], number])[] = [
  ["an issue's urgency and state, resolved or open", colour(declared(BOARD, ".event-day-issue-list span", "color"), REGISTER), [IVORY, RAISED], 4.5],
  ["the Capture Factory's figure labels", declared(CAPTURE, ".capture-intake-metrics span", "color"), [CARD], 4.5],
  ["the Capture Factory's list labels", declared(CAPTURE, ".capture-intake-ledger dt", "color"), [PANEL], 4.5],
  ["the Capture Factory's small headings", declared(CAPTURE, ".capture-intake-section-head p", "color"), [PANEL], 4.5],
  ["the showcase deck's two captions", packed(DECK, ".demo-assistant-heading span:not(.demo-assistant-symbol)"), ["#fffdf7"], 4.5],
  ["the showcase deck's foot", packed(DECK, ".demo-opportunity-foot"), ["#f5f2e9", "#e4e8dc"], 4.5],
  // Not words: the edge an empty field is known by, 3:1 against the panel around it and the well inside.
  ["the edge of a pricing field", colour("var(--house-forest-edge)", TOKENS), [colour("var(--house-forest)", TOKENS), colour("var(--house-forest-deep)", TOKENS)], 3],
  ["the venue's terms: a button with nothing to save yet, or a save on its way", colour(declared(TERMS, WAITS, "color"), IVORY_SHEET),
    [colour("var(--reg-surface)", IVORY_SHEET), colour(declared(TERMS, '.agreement-terms .venue-settings__actions .venue-settings__primary[aria-disabled="true"]', "background"), IVORY_SHEET)], 4.5],
  ["the sums that a save of the billing details comes to", colour(declared(BILLING, ".billing-details__does b", "color"), FOREST_PANEL), [colour("var(--reg-surface)", FOREST_PANEL)], 4.5],
  ["why the billing details were not saved", colour(declared(BILLING, ".venue-rule p.billing-details__mistake", "color"), FOREST_PANEL), [colour("var(--reg-surface)", FOREST_PANEL)], 4.5],
  ["a mistake at a field of the billing details", colour(declared(BILLING, ".venue-rule p.billing-details__mistake", "color"), IVORY_SHEET), [colour("var(--reg-surface)", IVORY_SHEET)], 4.5],
  ["the billing details' button with nothing to save yet", colour(declared(BILLING, '.billing-details .venue-rule__primary[aria-disabled="true"]', "color"), FOREST_PANEL), [colour("var(--reg-surface)", FOREST_PANEL)], 4.5],
  ["a mistake in one of the usual payments", declared(DESK, ".enq-confirm__error", "color"), [colour("var(--reg-surface)", FOREST_PANEL)], 4.5],
  ["the edge of a field of the usual payments", colour("var(--reg-edge)", FOREST_PANEL), [colour("var(--reg-surface)", FOREST_PANEL), colour("var(--reg-raised)", FOREST_PANEL)], 3],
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

  it("and the waiting button's words are not seen through, as the rest of Venue settings' are", () => {
    expect(declared(TERMS, WAITS, "opacity")).toBe("1");
  });

  it("a layout's button under the pointer, whose ground turns light", () => {
    expect(ratio(declared(ARCHITECT, ".event-architect-select:hover:not(:disabled)", "color"), colour("var(--ea-mint-bright)", ARCHITECT))).toBeGreaterThanOrEqual(4.5);
  });

  it("gives a pricing field that edge", () => {
    const rule = PRICING.slice(PRICING.indexOf(".pdk-field input, .pdk-field select {"));
    expect(rule.slice(0, rule.indexOf("}"))).toContain("border: 1px solid var(--house-forest-edge);");
  });

  it("the setup sheet's critical lines: what a guest needs before arriving, and allergies", () => {
    const page = readFileSync("src/pages/HallkeeperPage.tsx", "utf8");
    // Words take the palette's red for words; the brighter one is for the bar beside them.
    expect(page.match(/(?<![\w-])color: SEVERITY_PALETTE\.critical\.\w+/gu)).toEqual(Array.from({ length: 3 }, () => "color: SEVERITY_PALETTE.critical.foreground"));
    for (const ground of [IVORY, RAISED]) expect(ratio(SEVERITY_PALETTE.critical.foreground, over("rgba(239, 68, 68, 0.12)", ground))).toBeGreaterThanOrEqual(4.5);
  });

  it("the words shown while a workspace opens", () => {
    const [, ink = "", ground = ""] = /color: "(#[0-9a-f]{6})", background: "(#[0-9a-f]{6})"/u.exec(readFileSync("src/components/auth/RoleAwareRedirect.tsx", "utf8")) ?? [];
    expect(ratio(ink, ground)).toBeGreaterThanOrEqual(4.5);
  });

  it("the visual lab's buttons and phase cards keep the app's one focus ring", () => {
    for (const selector of [".visual-rail-button:focus-visible", ".visual-phase-card:focus-visible"]) {
      const at = LAB.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThan(-1);
      expect(LAB.slice(at, LAB.indexOf("}", at)), selector).not.toMatch(/outline/u);
    }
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
