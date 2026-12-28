import { z } from "zod";
import { GangwayGuidanceSchema, GangwayLocationSchema, SCOTTISH_GANGWAY_GUIDANCE, type GangwayReview, type GangwayReviewItem } from "./gangway-review.js";
import { lineChangedWhen } from "./sheet-line-changes.js";

// ---------------------------------------------------------------------------
// What the venue decided on a tight gangway
//
// The planner measures; the venue decides, and a layout is not approved while
// one place under the guidance waits, is refused, or has a change asked for
// (services/gangway-decisions.ts of the API, inside the approval itself).
//
// A venue thinks of a gangway: the way along the window wall. The planner
// lists places: nine tables along a wall are nine places. So the list is read
// by gangway, one press decides every place of one, and a single place can be
// decided apart. Nothing decides a whole room in one press.
//
// No word here says that a width is safe, allowed or legal. It says what was
// measured, what the guidance names, and who decided what.
//
// This file is what the API serves, what a page sends, and the words that the
// desk, the sheet, its paper and the planner all use.
// ---------------------------------------------------------------------------

/** What can be decided, in the review's own words for it. */
export const GANGWAY_DECISIONS = ["approved", "denied", "adjustment-requested"] as const;
export const GangwayDecisionSchema = z.enum(GANGWAY_DECISIONS);
export type GangwayDecision = z.infer<typeof GangwayDecisionSchema>;

/** The longest note with a decision. */
export const GANGWAY_NOTE_MAX = 500;
/** The most places one press can decide. */
export const GANGWAY_PLACES_MAX = 200;
/** The longest id of a place that can be decided: the rule that writes them (gangwayReviewId) stays far under it. */
export const GANGWAY_PLACE_ID_MAX = 400;

/** One decision, as it stands on a place. */
export const GangwayPlaceDecisionSchema = z.object({
  id: z.uuid(),
  decision: GangwayDecisionSchema,
  /** Null where none was given, and once its words are removed. */
  note: z.string().nullable(),
  /** Whoever decided; null for a reader from outside the venue, and when the account is gone. */
  by: z.string().nullable(),
  /** Whether that was the reader. */
  mine: z.boolean(),
  at: z.iso.datetime(),
  /** The version it was made on, and how wide the place was there: one that has not changed keeps its decision when the layout is sent again. */
  version: z.number().int().min(1),
  widthM: z.number().nonnegative(),
  /** The key of the press that made it, on the reader's own alone: how a page whose answer was lost finds out whether it went through. */
  press: z.uuid().optional(),
});
export type GangwayPlaceDecision = z.infer<typeof GangwayPlaceDecisionSchema>;

/** One place under the guidance, as the version froze it, with the decision that stands on it. */
export const GangwayPlaceSchema = z.object({
  id: z.string().min(1),
  widthM: z.number().nonnegative(),
  guidance: GangwayGuidanceSchema,
  gangway: z.string().min(1),
  location: GangwayLocationSchema,
  sides: z.array(z.string().min(1)),
  decision: GangwayPlaceDecisionSchema.nullable(),
});
export type GangwayPlace = z.infer<typeof GangwayPlaceSchema>;

/** The tight gangways of a layout's newest submitted version. */
export const ReviewGangwaysSchema = z.object({
  snapshotId: z.uuid(),
  version: z.number().int().min(1),
  /** False where the planner that sent it never measured: that is said, and holds nothing up. */
  measured: z.boolean(),
  /** Whether this reader may decide, now. */
  mayDecide: z.boolean(),
  /** True for a reader from outside the venue while it is still looking at the layout: what it has decided so far is not told yet. */
  withVenue: z.boolean(),
  /** Narrowest first. */
  places: z.array(GangwayPlaceSchema),
});
export type ReviewGangways = z.infer<typeof ReviewGangwaysSchema>;

// ------------------------------------------------------------- what is sent --

/** One press, with its key in the Idempotency-Key header. */
export const DecideGangwaysSchema = z.object({
  /** The version on the page. */
  snapshotId: z.uuid(),
  decision: GangwayDecisionSchema,
  note: z.string().max(GANGWAY_NOTE_MAX).optional(),
  /** Each place it decides, with the decision that the page showed on it. */
  places: z.array(z.object({
    id: z.string().min(1).max(GANGWAY_PLACE_ID_MAX),
    seen: z.uuid().nullable(),
  }).strict()).min(1).max(GANGWAY_PLACES_MAX),
}).strict().superRefine((press, ctx) => {
  if (gangwayNoteNeeded(press.decision) && (press.note ?? "").trim() === "") {
    ctx.addIssue({ code: "custom", path: ["note"], message: GANGWAY_NOTE_NEEDED });
  }
  if (new Set(press.places.map((place) => place.id)).size !== press.places.length) {
    ctx.addIssue({ code: "custom", path: ["places"], message: "Name each place once" });
  }
});
export type DecideGangways = z.infer<typeof DecideGangwaysSchema>;

/** Why nothing was written, or why a layout was not approved. */
export const GANGWAY_REFUSALS = {
  /** Somebody else decided one of these places after the page read it. `details`: ReviewGangways. */
  decidedSince: "GANGWAY_DECIDED_SINCE",
  /** The version has no such place. */
  noSuchPlace: "GANGWAY_NOT_IN_LAYOUT",
  /** The key of this press already made another decision. */
  keyReused: "IDEMPOTENCY_KEY_REUSED",
  /** The layout cannot be approved while these stand. `details`: ReviewGangways. */
  undecided: "GANGWAYS_UNDECIDED",
} as const;

/** Whether this decision has to say why. */
export function gangwayNoteNeeded(decision: GangwayDecision): boolean {
  return decision !== "approved";
}

export const GANGWAY_NOTE_NEEDED = "Say what is wrong, or what to change";

// -------------------------------------------------------------- by gangway --

type Spot = Pick<GangwayReviewItem, "id" | "gangway" | "widthM">;

/**
 * Which gangway a place is on, from its id (gangwayReviewId): the side of the
 * room, or the middle. Not its name: outside the Grand Hall every side is
 * called "the wall". An id that does not follow the rule stands for itself.
 */
export function gangwayKeyOf(id: string): string {
  return /^gangway:(xMin|xMax|zMin|zMax|spine):/u.exec(id)?.[1] ?? id;
}

/** One gangway and its tight places. */
export interface GangwayGroup<Place extends Spot> {
  readonly key: string;
  /** 1, 2, 3 … narrowest first: its mark on the plan. */
  readonly number: number;
  /** "the window wall"; with its number, "the wall (2)", where another has the same name. */
  readonly name: string;
  /** Narrowest first. */
  readonly places: readonly [Place, ...Place[]];
  readonly narrowestM: number;
}

/** The places by gangway, the one with the narrowest place first. */
export function gangwaysOf<Place extends Spot>(places: readonly Place[]): readonly GangwayGroup<Place>[] {
  const byKey = new Map<string, [Place, ...Place[]]>();
  for (const place of [...places].sort((a, b) => a.widthM - b.widthM)) {
    const key = gangwayKeyOf(place.id);
    const own = byKey.get(key);
    if (own === undefined) byKey.set(key, [place]);
    else own.push(place);
  }
  const groups = [...byKey].map(([key, own], index) => ({ key, number: index + 1, called: own[0].gangway, places: own, narrowestM: own[0].widthM }));
  return groups.map(({ called, ...group }) => ({
    ...group,
    name: groups.filter((other) => other.called === called).length > 1 ? `${called} (${String(group.number)})` : called,
  }));
}

/** What a place is called on the plan and in the list beside it: "1b", the second of the first gangway, or "2" where a gangway has only one. */
export function gangwayPlaceMark(group: Pick<GangwayGroup<Spot>, "number" | "places">, place: Pick<Spot, "id">): string {
  const index = group.places.findIndex((one) => one.id === place.id);
  const letter = (n: number): string => String.fromCharCode(97 + n);
  if (group.places.length === 1 || index === -1) return String(group.number);
  return `${String(group.number)}${index < 26 ? "" : letter(Math.floor(index / 26) - 1)}${letter(index % 26)}`;
}

// ------------------------------------------------------------------- words --

/** "0.66 m". Never said wider than it is: 1.096 m is "1.09 m", under a guidance of 1.1 m. */
export function gangwayWidthWords(widthM: number): string {
  return `${(Math.floor(widthM * 100 + 1e-6) / 100).toFixed(2)} m`;
}

/** "1.1 m". */
export function gangwayGuidanceWords(thresholdM: number): string {
  return `${String(Math.round(thresholdM * 1000) / 1000)} m`;
}

/** "The window wall". */
export function gangwayTitle(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Said of a layout whose planner never measured. */
export const GANGWAYS_NOT_MEASURED = "The gangways of this layout were not measured.";
/** Said of one that was measured and has none under the guidance. */
export const NO_TIGHT_GANGWAY = `No gangway under ${gangwayGuidanceWords(SCOTTISH_GANGWAY_GUIDANCE.thresholdM)}.`;

/** "5 places under 1.1 m, the narrowest 0.66 m", or "1 place under 1.1 m: 0.66 m". */
export function gangwayPlacesWords(group: GangwayGroup<Spot & Pick<GangwayReviewItem, "guidance">>): string {
  const under = `under ${gangwayGuidanceWords(group.places[0].guidance.thresholdM)}`;
  return group.places.length === 1
    ? `1 place ${under}: ${gangwayWidthWords(group.narrowestM)}`
    : `${String(group.places.length)} places ${under}, the narrowest ${gangwayWidthWords(group.narrowestM)}`;
}

/** What each decision is called once it is made. */
export const GANGWAY_DECIDED: Readonly<Record<GangwayDecision, string>> = {
  approved: "Accepted",
  denied: "Refused",
  "adjustment-requested": "Change asked for",
};

/**
 * "Accepted by Elaine Grant, 14 Jun 09:40." The day is left out where it is
 * `now`'s; paper gives no `now`, and nobody on it is "you". A name that is not
 * told, or no longer kept, is the venue's.
 */
export function gangwayDecidedWords(decision: Pick<GangwayPlaceDecision, "decision" | "by" | "mine" | "at">, timeZone: string, now: string | null): string {
  const who = decision.mine && now !== null ? "you" : decision.by ?? "the venue";
  const when = lineChangedWhen(decision.at, timeZone, now);
  return `${GANGWAY_DECIDED[decision.decision]} by ${who}${when === "" ? "" : `, ${when}`}.`;
}

/** Said with a decision that was made on an earlier version: "Decided on version 2, where it was 0.68 m." Null for one made on this. */
export function gangwayCarriedWords(decision: Pick<GangwayPlaceDecision, "version" | "widthM">, version: number): string | null {
  return decision.version === version ? null : `Decided on version ${String(decision.version)}, where it was ${gangwayWidthWords(decision.widthM)}.`;
}

/** How the places of one gangway stand: "4 accepted, 1 to decide". */
export function gangwayCountsWords(places: readonly Pick<GangwayPlace, "decision">[]): string {
  const count = (decision: GangwayDecision | null): number => places.filter((place) => (place.decision?.decision ?? null) === decision).length;
  const said: readonly (readonly [number, string])[] = [
    [count("approved"), "accepted"],
    [count("denied"), "refused"],
    [count("adjustment-requested"), "to be changed"],
    [count(null), "to decide"],
  ];
  return said.filter(([n]) => n > 0).map(([n, words]) => `${String(n)} ${words}`).join(", ");
}

function listed(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/** What stands between a layout and its approval. */
export interface GangwaysHold {
  /** How many gangways have a place that nobody has decided. */
  readonly waiting: number;
  /** The gangways with a place that is refused, and with one to be changed, by name. */
  readonly refused: readonly string[];
  readonly toChange: readonly string[];
}

/** What holds the approval up, or null when nothing does: every place is accepted, there is none, or nobody measured. */
export function gangwaysHold(places: readonly GangwayPlace[]): GangwaysHold | null {
  const groups = gangwaysOf(places);
  const having = (decision: GangwayDecision | null): readonly GangwayGroup<GangwayPlace>[] =>
    groups.filter((group) => group.places.some((place) => (place.decision?.decision ?? null) === decision));
  const hold = {
    waiting: having(null).length,
    refused: having("denied").map((group) => group.name),
    toChange: having("adjustment-requested").map((group) => group.name),
  };
  return hold.waiting + hold.refused.length + hold.toChange.length === 0 ? null : hold;
}

/** The same in words, whole sentences: what the button to approve says it waits for, and what the server answers. */
export function gangwaysHoldWords(hold: GangwaysHold): string {
  return [
    ...(hold.waiting === 0 ? [] : [hold.waiting === 1 ? "1 gangway still needs a decision." : `${String(hold.waiting)} gangways still need a decision.`]),
    ...(hold.refused.length === 0 ? [] : [`Refused: ${listed(hold.refused)}.`]),
    ...(hold.toChange.length === 0 ? [] : [`A change is asked for: ${listed(hold.toChange)}.`]),
  ].join(" ");
}

/** The notes of what was refused or is to be changed, one line for each, with the narrowest place it was said of, for the message that sends the layout back. Empty where none is. */
export function gangwayNotesToSend(places: readonly GangwayPlace[]): string {
  return gangwaysOf(places).flatMap((group) => {
    // Narrowest first, so that the first place with a note is its narrowest.
    const notes = new Map<string, number>();
    for (const { decision, widthM } of group.places) {
      if (decision !== null && decision.decision !== "approved" && decision.note !== null && !notes.has(decision.note)) notes.set(decision.note, widthM);
    }
    return [...notes].map(([note, widthM]) => `${gangwayTitle(group.name)} (${gangwayWidthWords(widthM)}): ${note}`);
  }).join("\n");
}

// ---------------------------------------------------------------- the sheet --

/** One gangway of a setup sheet, or the part of it that was decided in one press. */
export interface SheetGangway {
  readonly key: string;
  /** "The window wall". */
  readonly title: string;
  /** "0.66 m", or "5 places, the narrowest 0.66 m". */
  readonly width: string;
  /** Who decided and when, or why nobody has. */
  readonly standing: string;
  readonly note: string | null;
}

/** Said of a place on a sheet that is not approved yet. */
export const GANGWAY_BEFORE_APPROVAL = "The venue decides on it before the layout is approved.";
/** Said of a place on a sheet that was approved before places were decided. */
export const GANGWAY_NOT_DECIDED = "The layout was approved without a decision on it.";

/** Said once under a sheet's tight gangways. */
export function gangwaysUnderWords(review: GangwayReview): string {
  const guidance = review.items[0]?.guidance ?? SCOTTISH_GANGWAY_GUIDANCE;
  return `Under the ${gangwayGuidanceWords(guidance.thresholdM)} of the guidance: ${guidance.source}.`;
}

function sheetStanding(item: GangwayReviewItem, timeZone: string, approved: boolean): string {
  if (item.status === "open" || item.decidedAt === undefined) return approved ? GANGWAY_NOT_DECIDED : GANGWAY_BEFORE_APPROVAL;
  return gangwayDecidedWords({ decision: item.status, by: item.reviewer ?? null, mine: false, at: item.decidedAt }, timeZone, null);
}

/** The tight gangways as a sheet lists them, on the page and on paper alike. Empty where there is none, and where nobody measured. */
export function sheetGangways(review: GangwayReview | null | undefined, timeZone: string, approved: boolean): readonly SheetGangway[] {
  return gangwaysOf(review?.items ?? []).flatMap((group) => {
    const parts = new Map<string, { readonly standing: string; readonly note: string | null; readonly widths: number[] }>();
    for (const item of group.places) {
      const standing = sheetStanding(item, timeZone, approved);
      const note = item.status === "open" ? null : item.decisionNote ?? null;
      const part = parts.get(`${standing}\n${note ?? ""}`);
      if (part === undefined) parts.set(`${standing}\n${note ?? ""}`, { standing, note, widths: [item.widthM] });
      else part.widths.push(item.widthM);
    }
    return [...parts.values()].map(({ standing, note, widths }, index) => {
      const narrowest = gangwayWidthWords(Math.min(...widths));
      return {
        key: `${group.key}:${String(index)}`,
        title: gangwayTitle(group.name),
        width: widths.length === 1 ? narrowest : `${String(widths.length)} places, the narrowest ${narrowest}`,
        standing,
        note,
      };
    });
  });
}
