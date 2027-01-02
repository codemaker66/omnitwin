import { z } from "zod";
import { GangwayGuidanceSchema, GangwayLocationSchema, SCOTTISH_GANGWAY_GUIDANCE, gangwayLocationCentre, type GangwayReview, type GangwayReviewItem } from "./gangway-review.js";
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
  /** The pieces that narrow it: with the version's plan they say where in the gangway it is. */
  pieceIds: z.array(z.string().min(1)).optional(),
  decision: GangwayPlaceDecisionSchema.nullable(),
});
export type GangwayPlace = z.infer<typeof GangwayPlaceSchema>;

/** The tight gangways of a layout's newest submitted version. */
export const ReviewGangwaysSchema = z.object({
  snapshotId: z.uuid(),
  version: z.number().int().min(1),
  /** False where no list came with the layout: that is said, and holds nothing up. */
  measured: z.boolean(),
  /** Whether this reader may decide, now. */
  mayDecide: z.boolean(),
  /** True for a reader from outside the venue until it has answered this version: what it has decided so far is not told. */
  withVenue: z.boolean(),
  /** Narrowest first. */
  places: z.array(GangwayPlaceSchema),
  /**
   * Where no list came with this version: the tight places of the newest one before it that came with a list, and what
   * stood decided on them. Told to the venue's own people, and there only where that one had any.
   */
  earlier: z.object({ version: z.number().int().min(1), places: z.array(GangwayPlaceSchema).min(1) }).optional(),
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

type Spot = Pick<GangwayReviewItem, "id" | "gangway" | "widthM" | "location">;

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
  /** The same without a number, for words that begin with the marks of the places: a sheet, a message. */
  readonly called: string;
  /** Narrowest first. */
  readonly places: readonly [Place, ...Place[]];
  readonly narrowestM: number;
}

/** A width as it is written, in whole centimetres: 1.096 m is 109. */
const centimetres = (widthM: number): number => Math.floor(widthM * 100 + 1e-6);

/**
 * The order of the marks: the narrowest first, and places that are written as wide as each other as they follow along
 * the gangway. It hangs on the places alone and never on the order in which a list came, so that a place has the same
 * mark on the desk, on the sheet, on paper and in a message.
 */
function byMark(a: Spot, b: Spot): number {
  const from = (place: Spot): readonly [number, string, number, number] => {
    const { x, z } = gangwayLocationCentre(place.location), key = gangwayKeyOf(place.id);
    return key === "xMin" || key === "xMax" ? [centimetres(place.widthM), key, z, x] : [centimetres(place.widthM), key, x, z];
  };
  const one = [...from(a), a.id], other = [...from(b), b.id];
  const at = one.findIndex((value, index) => value !== other[index]);
  return at === -1 ? 0 : (one[at] ?? "") < (other[at] ?? "") ? -1 : 1;
}

/** The places by gangway, the one with the narrowest place first. */
export function gangwaysOf<Place extends Spot>(places: readonly Place[]): readonly GangwayGroup<Place>[] {
  const byKey = new Map<string, [Place, ...Place[]]>();
  for (const place of [...places].sort(byMark)) {
    const key = gangwayKeyOf(place.id);
    const own = byKey.get(key);
    if (own === undefined) byKey.set(key, [place]);
    else own.push(place);
  }
  const groups = [...byKey].map(([key, own], index) => ({ key, number: index + 1, called: own[0].gangway, places: own, narrowestM: Math.min(...own.map(({ widthM }) => widthM)) }));
  return groups.map((group) => ({
    ...group,
    name: groups.filter((other) => other.called === group.called).length > 1 ? `${group.called} (${String(group.number)})` : group.called,
  }));
}

/** What a place is called on every plan and wherever it is spoken of: "1b", the second of the first gangway, or "2" where a gangway has only one. */
export function gangwayPlaceMark(group: Pick<GangwayGroup<Spot>, "number" | "places">, place: Pick<Spot, "id">): string {
  const index = group.places.findIndex((one) => one.id === place.id);
  const letter = (n: number): string => String.fromCharCode(97 + n);
  if (group.places.length === 1 || index === -1) return String(group.number);
  return `${String(group.number)}${index < 26 ? "" : letter(Math.floor(index / 26) - 1)}${letter(index % 26)}`;
}

/** The marks of several places of one gangway: "1a, 1c to 1e". Three or more that follow each other are said as a run. */
export function gangwayMarksWords(group: Pick<GangwayGroup<Spot>, "number" | "places">, places: readonly Pick<Spot, "id">[]): string {
  const runs: string[][] = [];
  let before: number | null = null;
  for (const [index, place] of group.places.entries()) {
    if (!places.some(({ id }) => id === place.id)) continue;
    const mark = gangwayPlaceMark(group, place);
    if (before === index - 1) runs.at(-1)?.push(mark);
    else runs.push([mark]);
    before = index;
  }
  return runs.flatMap((run) => (run.length < 3 ? run : [`${run[0] ?? ""} to ${run.at(-1) ?? ""}`])).join(", ");
}

// ------------------------------------------------------------------- words --

/** "0.66 m". Never said wider than it is: 1.096 m is "1.09 m", under a guidance of 1.1 m. */
export function gangwayWidthWords(widthM: number): string {
  return `${(centimetres(widthM) / 100).toFixed(2)} m`;
}

/** "0.66 m" of one place, "the narrowest 0.66 m" of several, and "0.66 m each" where they are written as wide as each other. */
function gangwayWidthsWords(places: readonly Pick<GangwayReviewItem, "widthM">[]): string {
  const narrowest = gangwayWidthWords(Math.min(...places.map(({ widthM }) => widthM)));
  if (places.length === 1) return narrowest;
  return places.every(({ widthM }) => gangwayWidthWords(widthM) === narrowest) ? `${narrowest} each` : `the narrowest ${narrowest}`;
}

/** "1.1 m". */
export function gangwayGuidanceWords(thresholdM: number): string {
  return `${String(Math.round(thresholdM * 1000) / 1000)} m`;
}

/** "The window wall". */
export function gangwayTitle(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Said of a layout that came without a list. Whether anybody measured it, nobody here knows. */
export const GANGWAYS_NOT_MEASURED = "No measurement of its gangways came with this layout.";
/** Said of one that was measured and has none under the guidance. */
export const NO_TIGHT_GANGWAY = `No gangway under ${gangwayGuidanceWords(SCOTTISH_GANGWAY_GUIDANCE.thresholdM)}.`;

/** "5 places under 1.1 m, the narrowest 0.66 m", or "1 place under 1.1 m: 0.66 m". */
export function gangwayPlacesWords(group: GangwayGroup<Spot & Pick<GangwayReviewItem, "guidance">>): string {
  const under = `under ${gangwayGuidanceWords(group.places[0].guidance.thresholdM)}`;
  return group.places.length === 1
    ? `1 place ${under}: ${gangwayWidthWords(group.narrowestM)}`
    : `${String(group.places.length)} places ${under}, the narrowest ${gangwayWidthWords(group.narrowestM)}`;
}

function listed(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

const CHAIRS = "'s chairs";

/** Two sides in the same words, "the round's chairs" and "the round's chairs", tell nobody which two they are. */
const tellsApart = ({ sides }: Pick<GangwayReviewItem, "sides">): boolean => new Set(sides).size > 1;

/**
 * What the places stand between, in the words the planner wrote down with
 * them, in the order of their marks: "between the door wall and Table 11's
 * chairs". Every table is named. Empty where nothing was written down, and
 * where both sides have the same words: the mark is what finds those.
 */
export function gangwayBetweenWords(places: readonly Pick<GangwayReviewItem, "sides" | "widthM">[]): string {
  const written = [...places].sort((a, b) => centimetres(a.widthM) - centimetres(b.widthM)).filter(({ sides }) => sides.length > 1);
  const told = written.filter(tellsApart);
  const [first] = told;
  if (first === undefined) return "";
  const common = first.sides[0] ?? "";
  // Along a wall it is the wall that they share; in the middle of the room each has two sides of its own.
  const shared = told.every(({ sides }) => sides[0] === common);
  const said = told.map(({ sides }) => (shared ? sides.slice(1) : sides).join(" and "));
  const names = [...new Set(said)];
  // The words are of all the places, so the ones that they cannot tell are not passed over.
  if (!shared || told.length < written.length) {
    const each = [...new Set(told.map(({ sides }) => sides.join(" and ")))].map((name) => `between ${name}`);
    if (told.length < written.length) each.push("between others without a number");
    return each.map((words, index) => `${index > 0 && index === each.length - 1 ? "and " : ""}${words}`).join(", ");
  }
  const chairs = names.length > 1 && names.every((name) => name.endsWith(CHAIRS));
  return `between ${common} and ${chairs ? "the chairs of " : ""}${listed(names.map((name) => (chairs ? name.slice(0, -CHAIRS.length) : name)))}`;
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
 * told, or no longer kept, is the venue's. Beside a width that is not the one
 * they decided on, `saw` is theirs: "Accepted at 0.90 m by Elaine Grant, 14 Jun
 * 09:40, on version 1."
 */
export function gangwayDecidedWords(
  decision: Pick<GangwayPlaceDecision, "decision" | "by" | "mine" | "at">,
  timeZone: string,
  now: string | null,
  saw: { readonly widthM: number; readonly version: number | null } | null = null,
): string {
  const who = decision.mine && now !== null ? "you" : decision.by ?? "the venue";
  const when = lineChangedWhen(decision.at, timeZone, now);
  const width = saw === null ? "" : ` at ${gangwayWidthWords(saw.widthM)}`;
  const version = saw === null || saw.version === null ? "" : `, on version ${String(saw.version)}`;
  return `${GANGWAY_DECIDED[decision.decision]}${width} by ${who}${when === "" ? "" : `, ${when}`}${version}.`;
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

/**
 * Said with GANGWAYS_NOT_MEASURED where a version before had tight places: "Version 2 had 5 places under 1.1 m (the
 * narrowest 0.62 m): 4 accepted, 1 refused." It asks for nothing. Whether they are in the newer version too, nobody
 * has measured.
 */
export function gangwaysEarlierWords({ version, places }: NonNullable<ReviewGangways["earlier"]>): string {
  const under = gangwayGuidanceWords((places[0]?.guidance ?? SCOTTISH_GANGWAY_GUIDANCE).thresholdM);
  return `Version ${String(version)} had ${String(places.length)} ${places.length === 1 ? "place" : "places"} under ${under} (${gangwayWidthsWords(places)}): ${gangwayCountsWords(places)}.`;
}

/** What stands between a layout and its approval. */
export interface GangwaysHold {
  /** How many gangways have a place that nobody has decided. */
  readonly waiting: number;
  /** The gangways with a place that is refused, and with one to be changed, by name. */
  readonly refused: readonly string[];
  readonly toChange: readonly string[];
}

/** What holds the approval up, or null when nothing does: every place is accepted, there is none, or no list came. */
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

/** One line of the message that sends a layout back: the note of the places with these ids. */
export interface GangwayNoteLine {
  readonly where: string;
  readonly line: string;
  readonly ids: readonly string[];
}

/** The notes for the message that sends a layout back. */
export interface GangwayNotesToSend {
  /** Empty where none is. */
  readonly words: string;
  /** The same by line, each with where it is. */
  readonly lines: readonly GangwayNoteLine[];
  /** Where the notes are that found no room in it. */
  readonly leftOut: readonly string[];
  /** Every line that stands, also of those that found no room. */
  readonly standing: readonly string[];
}

/**
 * Where these places of a gangway are, as that message has it: "1b, the
 * middle", or "2, between the door wall and Table 4's chairs". Beside a wall
 * the words have the wall in them already.
 */
export function gangwayWhereWords(group: Pick<GangwayGroup<Spot>, "number" | "places" | "called">, of: readonly Pick<GangwayReviewItem, "id" | "sides" | "widthM">[]): string {
  const between = gangwayBetweenWords(of);
  return `${gangwayMarksWords(group, of)}, ${between === "" ? group.called : between.includes(group.called) ? between : `${group.called}, ${between}`}`;
}

/**
 * The notes of what was refused or is to be changed, one line for each. It
 * begins with the marks that the plan has at those places, and names every
 * table that has a name: the message is also read where no plan is beside it.
 * A note is in it whole or not at all.
 */
export function gangwayNotesToSend(places: readonly GangwayPlace[], most: number): GangwayNotesToSend {
  const lines = gangwaysOf(places).flatMap((group) => {
    // Narrowest first, so that the first place with a note is its narrowest.
    const notes = new Map<string, GangwayPlace[]>();
    for (const place of group.places) {
      const { decision } = place;
      if (decision === null || decision.decision === "approved" || decision.note === null) continue;
      notes.set(decision.note, [...(notes.get(decision.note) ?? []), place]);
    }
    return [...notes].map(([note, of]): GangwayNoteLine => {
      const where = gangwayWhereWords(group, of);
      return { where, line: `${where} (${gangwayWidthsWords(of)}): ${note}`, ids: of.map(({ id }) => id) };
    });
  });
  let words = "";
  const taken: GangwayNoteLine[] = [], leftOut: string[] = [];
  for (const one of lines) {
    const longer = words === "" ? one.line : `${words}\n${one.line}`;
    if (longer.length > most) { leftOut.push(one.where); continue; }
    words = longer;
    taken.push(one);
  }
  return { words, lines: taken, leftOut, standing: lines.map(({ line }) => line) };
}

/** Said beside that message where notes found no room in it. Null where all did. */
export function gangwayNotesLeftOutWords(leftOut: readonly string[]): string | null {
  if (leftOut.length === 0) return null;
  const said = leftOut.length === 1 ? "1 note does not fit in this message and is left out" : `${String(leftOut.length)} notes do not fit in this message and are left out`;
  return `${said}: ${leftOut.join("; ")}.`;
}

/**
 * How such a line begins, whatever its note: the marks, where, and the width
 * in brackets. "2 chairs away" and "2, 3 and 5 are too close" are somebody's
 * own words.
 */
const LINE_WITH_MARKS = /^\d+[a-z]*(?:(?:, | to )\d+[a-z]*)*, \S.*? \((?:the narrowest )?\d+\.\d\d m(?: each)?\)/mu;

/** Whether a message has a line that begins with the plan's marks as we write them: it means the plan of one version. */
export function hasGangwayMarks(message: string): boolean {
  return LINE_WITH_MARKS.test(message);
}

/** What a move in a review's history can have an answer in it with. */
interface AnswerInHistory {
  readonly toStatus: string;
  readonly note: string | null;
  /** The version that it was about; null or absent where the history does not say. */
  readonly version?: number | null | undefined;
}

const ANSWERS: ReadonlySet<string> = new Set(["approved", "rejected", "changes_requested"]);

/**
 * Said of an answer that a later send followed: the plan beside it is another
 * version's by then, and may have other places by the same marks. `history` is
 * in its order, the oldest first. Null of any other move, and of an answer
 * that has no mark of ours.
 */
export function gangwayOlderMarksWords(history: readonly AnswerInHistory[], index: number): string | null {
  const answer = history[index];
  if (answer === undefined || answer.note === null || !ANSWERS.has(answer.toStatus) || !hasGangwayMarks(answer.note)) return null;
  if (!history.slice(index + 1).some(({ toStatus }) => toStatus === "submitted")) return null;
  return `Its marks are those of ${typeof answer.version === "number" ? `version ${String(answer.version)}` : "the version sent before"}.`;
}

// ---------------------------------------------------------------- the sheet --

/** One place of a setup sheet with a note, or the places of a gangway that have none and the same answer. */
export interface SheetGangway {
  readonly key: string;
  /** "1b", or "1a, 1c to 1e": what the sheet's plan calls them. */
  readonly marks: string;
  /** "The window wall". */
  readonly title: string;
  /** "0.66 m, between the window wall and Table 4's chairs", or "4 places, the narrowest 0.66 m, between …". */
  readonly width: string;
  /** Who decided and when, or why nobody has. */
  readonly standing: string;
  readonly note: string | null;
}

/** Said of a place on a sheet that is not approved yet. */
export const GANGWAY_BEFORE_APPROVAL = "The venue decides on it before the layout is approved.";
/** Said of a place on a sheet that was approved before places were decided. */
export const GANGWAY_NOT_DECIDED = "The layout was approved without a decision on it.";

/** Said once under a sheet's tight gangways. `plan` is what the plan with their marks is called there, "The plan"; null where the sheet has none. */
export function gangwaysUnderWords(review: GangwayReview, plan: string | null): string {
  const guidance = review.items[0]?.guidance ?? SCOTTISH_GANGWAY_GUIDANCE;
  return `${plan === null ? "" : `${plan} shows each by its mark. `}Under the ${gangwayGuidanceWords(guidance.thresholdM)} of the guidance: ${guidance.source}.`;
}

function sheetStanding(item: GangwayReviewItem, timeZone: string, approved: boolean): string {
  if (item.status === "open" || item.decidedAt === undefined) return approved ? GANGWAY_NOT_DECIDED : GANGWAY_BEFORE_APPROVAL;
  // A name never stands under a width that they did not see.
  const saw = item.decidedWidthM === undefined || gangwayWidthWords(item.decidedWidthM) === gangwayWidthWords(item.widthM)
    ? null : { widthM: item.decidedWidthM, version: item.decidedOnVersion ?? null };
  return gangwayDecidedWords({ decision: item.status, by: item.reviewer ?? null, mine: false, at: item.decidedAt }, timeZone, null, saw);
}

/** The tight gangways as a sheet lists them, on the page and on paper alike. Empty where there is none, and where no list came. */
export function sheetGangways(review: GangwayReview | null | undefined, timeZone: string, approved: boolean): readonly SheetGangway[] {
  return gangwaysOf(review?.items ?? []).flatMap((group) => {
    const parts = new Map<string, { readonly standing: string; readonly note: string | null; readonly places: GangwayReviewItem[] }>();
    for (const item of group.places) {
      const standing = sheetStanding(item, timeZone, approved);
      const note = item.status === "open" ? null : item.decisionNote ?? null;
      // Words for the crew belong to one table: such a place never shares its line.
      const key = note === null ? standing : `${standing}\n${item.id}`;
      const part = parts.get(key);
      if (part === undefined) parts.set(key, { standing, note, places: [item] });
      else part.places.push(item);
    }
    return [...parts.values()].map(({ standing, note, places }, index) => {
      const between = gangwayBetweenWords(places);
      return {
        key: `${group.key}:${String(index)}`,
        marks: gangwayMarksWords(group, places),
        title: gangwayTitle(group.called),
        width: `${places.length === 1 ? "" : `${String(places.length)} places, `}${gangwayWidthsWords(places)}${between === "" ? "" : `, ${between}`}`,
        standing,
        note,
      };
    });
  });
}
