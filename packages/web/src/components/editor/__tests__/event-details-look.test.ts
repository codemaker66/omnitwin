import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INK, SHEET_LOOKS, sheetLook, SIZE, type SheetLook } from "../event-details-look.js";

// Each look of the Event details sheet, held to the contrast that its small
// words need: 4.5 to 1 for what is read, 3 to 1 for a field's edge.

const TOKENS = readFileSync("src/styles/house-tokens.css", "utf8");
type Colour = readonly [number, number, number, number];

function colour(value: string): Colour {
  const token = /^var\((--[a-z0-9-]+)\)$/u.exec(value)?.[1];
  if (token !== undefined) {
    const stands = new RegExp(`${token}:\\s*([^;]+);`, "u").exec(TOKENS)?.[1];
    if (stands === undefined) throw new Error(`${token} stands nowhere in house-tokens.css`);
    return colour(stands.trim());
  }
  const parts = /^rgba?\(([^)]+)\)$/u.exec(value)?.[1]?.split(",").map(Number);
  if (parts !== undefined) return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/iu.exec(value);
  const hex = short === null ? value.slice(1) : short.slice(1).map((digit) => digit + digit).join("");
  const part = (at: number): number => Number.parseInt(hex.slice(at, at + 2), 16);
  return [part(0), part(2), part(4), 1];
}
function over(top: Colour, ground: Colour): Colour {
  const part = (at: 0 | 1 | 2): number => (top[at] * top[3]) + (ground[at] * (1 - top[3]));
  return [part(0), part(1), part(2), 1];
}
function light([r, g, b]: Colour): number {
  const [x, y, z] = [r, g, b].map((part) => { const s = part / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return (0.2126 * (x ?? 0)) + (0.7152 * (y ?? 0)) + (0.0722 * (z ?? 0));
}
function contrast(a: Colour, b: Colour): number {
  const [one, two] = [light(a), light(b)];
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

const nameOf = (ink: string): keyof typeof SHEET_LOOKS.paper => ink.slice(4, -1) as keyof typeof SHEET_LOOKS.paper;
const READ: readonly (readonly [string, string, string | null])[] = [
  ["a title on the sheet", INK.title, null], ["words on the sheet", INK.words, null], ["a quiet line on the sheet", INK.quiet, null],
  ["the accent on the sheet", INK.accent, null], ["a refusal on the sheet", INK.refusal, null],
  ["a refusal on its own ground", INK.refusal, INK.refusalGround], ["a note on its own ground", INK.accent, INK.note],
  ["the notice's words", INK.title, INK.note], ["a saved value", INK.text, INK.value], ["a choice that is made", INK.title, INK.picked],
  ["what is typed", INK.text, INK.field], ["an example in a field", INK.quiet, INK.field], ["a quiet line in a part", INK.quiet, INK.part],
  ["the first button", INK.onPrimary, INK.primary], ["a quiet line in the foot", INK.quiet, INK.foot],
];

describe.each(Object.keys(SHEET_LOOKS) as SheetLook[])("the sheet %s", (look) => {
  const colours = SHEET_LOOKS[look];
  const sheet = colour(colours["--ed-ground"]);
  const ground = (ink: string | null): Colour => (ink === null ? sheet : over(colour(colours[nameOf(ink)]), sheet));

  it.each(READ)("%s can be read", (_what, ink, on) => {
    expect(contrast(colour(colours[nameOf(ink)]), ground(on))).toBeGreaterThanOrEqual(4.5);
  });

  it("a field's edge shows against the field and against the sheet", () => {
    const edge = colour(colours["--ed-field-edge"]);
    expect(contrast(edge, ground(null))).toBeGreaterThanOrEqual(3);
    expect(contrast(edge, ground(INK.field))).toBeGreaterThanOrEqual(3);
  });

  it("sets every colour that a part of the sheet asks for", () => {
    expect(Object.values(INK).map(nameOf).filter((name) => !(name in sheetLook(look)))).toEqual([]);
  });
});

it("has the small words of a page at a page's size, and leaves the older planner's as they were", () => {
  const sizes = (look: SheetLook): readonly unknown[] => Object.values(SIZE).map((size) => new Map<string, unknown>(Object.entries(sheetLook(look))).get(size.slice(4, -1)));
  expect([sizes("over the planner"), sizes("paper")]).toEqual([["11px", "12px", "13px"], ["13px", "14px", "14px"]]);
});

it("leaves the older planner's sheet in the colours it has always had", () => {
  expect(SHEET_LOOKS["over the planner"]).toEqual({
    "--ed-scheme": "dark", "--ed-behind": "rgba(0,0,0,0.6)", "--ed-ground": "#1a1a1d", "--ed-foot": "#17171a", "--ed-foot-clear": "rgba(23,23,26,0)",
    "--ed-part": "rgba(255,255,255,0.02)", "--ed-value": "rgba(255,255,255,0.04)", "--ed-field": "#111", "--ed-field-edge": "#77736c", "--ed-edge": "#2a2824",
    "--ed-title": "#fff", "--ed-text": "#eee", "--ed-words": "#ddd", "--ed-quiet": "#9a9690", "--ed-accent": "#c98a5b",
    "--ed-primary": "#c98a5b", "--ed-on-primary": "#111", "--ed-picked": "rgba(201, 138, 91,0.12)",
    "--ed-note": "rgba(201, 138, 91,0.08)", "--ed-note-edge": "rgba(201, 138, 91,0.2)", "--ed-refusal": "#f87171", "--ed-refusal-ground": "rgba(239,68,68,0.1)",
  });
});

it("the sheet's parts hold no colour of their own", () => {
  const parts = ["EventDetailsPanel", "EventDetailsConflictNotice", "EventDetailsCloseQuestion", "EventDetailsSignedOut", "EventDetailsFieldNotes",
    "EventDetailsDietaryTotal", "EventDetailsTakenOff", "EventDetailsTimeField", "EventDetailsOnItsPage", "RememberDietaryNote"];
  const own = parts.flatMap((name) => {
    const text = readFileSync(`src/components/editor/${name}.tsx`, "utf8");
    return [...text.matchAll(/["'`\s](#[0-9a-f]{3,8})\b|rgba?\(|ui-palette/giu)].map(([found]) => `${name}: ${found.trim()}`);
  });
  expect(own).toEqual([]);
});
