import type { CSSProperties } from "react";
import { BORDER, CARD_BG, GOLD, INPUT_BG, TEXT_SEC } from "../../constants/ui-palette.js";

// ---------------------------------------------------------------------------
// The colours of the Event details sheet, and the sizes of its small words
//
// The sheet stands over the planner, on the dark chrome's colours, and as a
// page of its own (pages/PlanDetailsPage.tsx), on the house's paper. Each colour
// is a property that the look sets on the sheet's outermost element, so the
// sheet's parts name what a colour is for and never which look they are in.
// The sizes go the same way: a dense panel's over the planner, a page's on a page.
// event-details-look.test.ts holds every pair of ink and ground in both looks
// to the contrast that small text needs.
// ---------------------------------------------------------------------------

const OVER_THE_PLANNER = {
  "--ed-scheme": "dark",
  "--ed-behind": "rgba(0,0,0,0.6)",
  "--ed-ground": CARD_BG,
  "--ed-foot": "#17171a",
  "--ed-foot-clear": "rgba(23,23,26,0)",
  "--ed-part": "rgba(255,255,255,0.02)",
  "--ed-value": "rgba(255,255,255,0.04)",
  "--ed-field": INPUT_BG,
  "--ed-field-edge": "#77736c",
  "--ed-edge": BORDER,
  "--ed-title": "#fff",
  "--ed-text": "#eee",
  "--ed-words": "#ddd",
  "--ed-quiet": TEXT_SEC,
  "--ed-accent": GOLD,
  "--ed-primary": GOLD,
  "--ed-on-primary": "#111",
  "--ed-picked": "rgba(201, 138, 91,0.12)",
  "--ed-note": "rgba(201, 138, 91,0.08)",
  "--ed-note-edge": "rgba(201, 138, 91,0.2)",
  "--ed-refusal": "#f87171",
  "--ed-refusal-ground": "rgba(239,68,68,0.1)",
} as const;

const SMALL_WORDS: Readonly<Record<SheetLook, Readonly<Record<"--ed-tag" | "--ed-line" | "--ed-said", string>>>> = {
  "over the planner": { "--ed-tag": "11px", "--ed-line": "12px", "--ed-said": "13px" },
  paper: { "--ed-tag": "13px", "--ed-line": "14px", "--ed-said": "14px" },
};

type SheetColours = Readonly<Record<keyof typeof OVER_THE_PLANNER, string>>;

/** The house's own paper and inks (styles/house-tokens.css). */
const ON_PAPER: SheetColours = {
  "--ed-scheme": "light",
  "--ed-behind": "var(--vv-ivory)",
  "--ed-ground": "var(--vv-ivory-3)",
  "--ed-foot": "var(--vv-ivory-3)",
  "--ed-foot-clear": "rgba(251,248,238,0)",
  "--ed-part": "rgba(27,58,47,0.03)",
  "--ed-value": "rgba(27,58,47,0.04)",
  "--ed-field": "var(--vv-ivory)",
  "--ed-field-edge": "var(--vv-forest-soft)",
  "--ed-edge": "var(--vv-rule)",
  "--ed-title": "var(--vv-forest)",
  "--ed-text": "var(--vv-forest)",
  "--ed-words": "var(--vv-forest)",
  "--ed-quiet": "var(--vv-forest-soft)",
  "--ed-accent": "var(--vv-copper-ink)",
  "--ed-primary": "var(--vv-forest)",
  "--ed-on-primary": "var(--vv-ivory-3)",
  "--ed-picked": "rgba(169,98,47,0.1)",
  "--ed-note": "rgba(169,98,47,0.08)",
  "--ed-note-edge": "rgba(169,98,47,0.35)",
  "--ed-refusal": "var(--vv-oxblood)",
  "--ed-refusal-ground": "var(--vv-oxblood-bg)",
};

export const SHEET_LOOKS = { "over the planner": OVER_THE_PLANNER, paper: ON_PAPER } as const satisfies Readonly<Record<string, SheetColours>>;
export type SheetLook = keyof typeof SHEET_LOOKS;

/** The look's colours and sizes, as the style of the sheet's outermost element. */
export function sheetLook(look: SheetLook): CSSProperties {
  const all: Record<string, string> = { ...SHEET_LOOKS[look], ...SMALL_WORDS[look] };
  return all;
}

/** The small words' sizes: a tag or a state, a line that explains, and what is said or asked. */
export const SIZE = { tag: "var(--ed-tag)", line: "var(--ed-line)", said: "var(--ed-said)" } as const;

/** What each colour is for, as the sheet's parts use it. */
export const INK = {
  behind: "var(--ed-behind)", ground: "var(--ed-ground)", foot: "var(--ed-foot)", footClear: "var(--ed-foot-clear)", part: "var(--ed-part)", value: "var(--ed-value)",
  field: "var(--ed-field)", fieldEdge: "var(--ed-field-edge)", edge: "var(--ed-edge)",
  title: "var(--ed-title)", text: "var(--ed-text)", words: "var(--ed-words)", quiet: "var(--ed-quiet)", accent: "var(--ed-accent)",
  primary: "var(--ed-primary)", onPrimary: "var(--ed-on-primary)", picked: "var(--ed-picked)", note: "var(--ed-note)", noteEdge: "var(--ed-note-edge)",
  refusal: "var(--ed-refusal)", refusalGround: "var(--ed-refusal-ground)",
} as const satisfies Readonly<Record<string, `var(${keyof SheetColours})`>>;
