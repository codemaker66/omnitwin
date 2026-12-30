import { ConfigurationReviewStatusSchema, PlanClassSchema, PlanDecisionSchema, PlanReaderSchema, PlanViewReasonSchema, PlanWithheldSectionSchema } from "@omnitwin/types";
import { PLAN_BRIEF_TEXT_FIELDS, PLAN_LISTED_TEXT_FIELDS, type PlanListedText } from "@omnitwin/types/plan-texts";
import type { DevicePort } from "../../ports/index.js";
import { deviceKey, type Scope } from "./scope.js";
import { isFields, parsed } from "./studio-texts.js";
import type { BridgeRecordV1, DeviceLook, PlanAbout, PlanBase, SendUnderWay, SetAsideNote, UnansweredSave, WordInDoubt } from "./types.js";

// ---------------------------------------------------------------------------
// The bridge's own record of a working copy, as a text (contract 3.7). It is
// read whole or not at all. One of a later version, cut short or with a part
// missing is unreadable, which is an answer of its own: a copy whose base
// cannot be told is never taken for one that has none, nor for no copy.
//
// Each part is checked by the kind of thing it is. A field a type gains is a
// type error here until it is checked. A record already on somebody's device
// has no such field, so a new one needs either a version of its own or a check
// that takes its absence.
// ---------------------------------------------------------------------------

type Check = (value: unknown) => boolean;

const text: Check = (value) => typeof value === "string";
const yesOrNo: Check = (value) => typeof value === "boolean";
const number: Check = (value) => Number.isFinite(value);
const count: Check = (value) => Number.isSafeInteger(value) && Number(value) >= 0;
const anything: Check = () => true;
const orNull = (check: Check): Check => (value) => value === null || check(value);
const orAbsent = (check: Check): Check => (value) => value === undefined || check(value);
/** A field that came to a record after records stood on people's devices: one without it is read, and `filled` says that nothing is known of it. */
const later = (check: Check): Check => orAbsent(orNull(check));
const listOf = (check: Check): Check => (value) => Array.isArray(value) && value.every(check);
const oneOf = (...words: readonly unknown[]): Check => (value) => words.includes(value);
/** One of the shared types' own words. */
const known = (schema: { safeParse(value: unknown): { readonly success: boolean } }): Check => (value) => schema.safeParse(value).success;
/** Every field of the type, each by its own check. */
type Checks<Shape> = { readonly [Field in keyof Shape]-?: Check };
const shape = (checks: Readonly<Record<string, Check>>): Check =>
  (value) => isFields(value) && Object.entries(checks).every(([field, check]) => check(value[field]));

const textField = oneOf(...PLAN_LISTED_TEXT_FIELDS, ...PLAN_BRIEF_TEXT_FIELDS);
const listedText = shape({ id: text, field: textField, text } satisfies Checks<PlanListedText>);
const listedTexts = listOf(listedText);
const decision: Check = (value) => {
  if (!isFields(value)) return false;
  const { memberOf, ...rest } = value;
  return orNull(text)(memberOf) && PlanDecisionSchema.safeParse(rest).success;
};

const about = shape({
  id: text, code: orNull(text), name: text, class: known(PlanClassSchema), revision: count, format: oneOf(1, 2), guestCount: number,
  venue: shape({ id: text, slug: text, name: later(text) } satisfies Checks<PlanAbout["venue"]>),
  // The outline is the server's own drawing of the room, handed on as it came.
  space: shape({ slug: text, name: text, widthM: number, lengthM: number, heightM: number, outline: anything } satisfies Checks<PlanAbout["space"]>),
  reader: known(PlanReaderSchema), mode: oneOf("edit", "view"), viewReason: orNull(known(PlanViewReasonSchema)), reviewStatus: known(ConfigurationReviewStatusSchema),
  canWithdraw: yesOrNo, canSend: later(oneOf("enquiry", "review")), changesUnderReview: later(yesOrNo), canShare: later(yesOrNo), canClaim: later(yesOrNo), removedAfterHours: later(count), answeredAt: later(text), sentAt: later(text), savedSinceSent: later(yesOrNo),
  limits: shape({ pieces: count, bodyBytes: count } satisfies Checks<PlanAbout["limits"]>), decisions: listOf(decision),
  olderTableNumbers: listOf(shape({ id: text, place: number, number: orNull(number), from: oneOf("sign", "words", "unknown") } satisfies Checks<PlanAbout["olderTableNumbers"][number]>)), tableNumbering: oneOf("agrees", "differs", "none"),
} satisfies Checks<PlanAbout>);
const base = shape({
  revision: count, digest: text, layout: text, removals: count, withheld: listOf(known(PlanWithheldSectionSchema)), texts: listedTexts,
  heldIds: listOf(text), heldToken: text, eventHeld: orAbsent(oneOf(true)), savedAt: text, checkedAt: text, ownLastSave: yesOrNo,
} satisfies Checks<PlanBase>);
const ownRecord = shape({
  v: oneOf(1), about, base: orNull(base),
  unanswered: listOf(shape({ saveId: text, expectedRevision: count, digest: text, texts: listedTexts, chosen: yesOrNo } satisfies Checks<UnansweredSave>)),
  dropped: shape({ any: yesOrNo, texts: listedTexts } satisfies Checks<BridgeRecordV1["dropped"]>),
  setAside: listOf(shape({ id: text, at: text, until: text, why: oneOf("mine", "theirs", "nobodys", "own-last-save", "open-saved-version", "unreadable") } satisfies Checks<SetAsideNote>)),
  inDoubt: listOf(shape({ id: text, field: textField, text, instead: orNull(text), own: yesOrNo } satisfies Checks<WordInDoubt>)),
  choice: orNull(shape({ revision: count, digest: text } satisfies Checks<NonNullable<BridgeRecordV1["choice"]>>)),
  personDecides: oneOf(true, false, "opened"),
  fromNobody: orNull(shape({ plan: orNull(text), rest: orNull(text), later: yesOrNo } satisfies Checks<NonNullable<BridgeRecordV1["fromNobody"]>>)),
  sending: later(shape({ key: text, revision: count, digest: text, removals: count, name: orAbsent(text), pressedAt: text } satisfies Checks<SendUnderWay>)),
} satisfies Checks<BridgeRecordV1>);

export const ownRecordKey = (scope: Scope): string => deviceKey(scope, "bridge", "base");
export const ownRecordText = (record: BridgeRecordV1): string => JSON.stringify(record);

type Later = "canSend" | "changesUnderReview" | "canShare" | "canClaim" | "removedAfterHours" | "answeredAt" | "sentAt" | "savedSinceSent";
/** What is on a device: a record as it is now, or as it was written before a plan could be sent from here. */
type Stored = Omit<BridgeRecordV1, "sending" | "about"> & {
  readonly sending?: SendUnderWay | null;
  readonly about: Omit<PlanAbout, Later | "venue"> & Partial<Pick<PlanAbout, Later>> & { readonly venue: Omit<PlanAbout["venue"], "name"> & Partial<Pick<PlanAbout["venue"], "name">> };
};

/** The fields come last where the record had none, so that one that has them is given back as it was written. */
function filled(record: Stored): BridgeRecordV1 {
  const { about, sending = null } = record;
  const { venue, canSend = null, changesUnderReview = false, canShare = false, answeredAt = null, sentAt = null, savedSinceSent = null, canClaim = false, removedAfterHours = null } = about;
  return { ...record, about: { ...about, venue: { ...venue, name: venue.name ?? null }, canSend, changesUnderReview, canShare, answeredAt, sentAt, savedSinceSent, canClaim, removedAfterHours }, sending };
}

export function readOwnRecord(stored: string | null): DeviceLook["bridge"] {
  if (stored === null) return { kind: "none" };
  const record = parsed(stored);
  return ownRecord(record) ? { kind: "record", record: filled(record as Stored) } : { kind: "unreadable" };
}

/** What is left to know of a record's unanswered saves once nobody asks after them: their words may have been on the server all the same, and gone from it since (4.6). */
export function notAskedAfter({ base, unanswered, dropped }: Pick<BridgeRecordV1, "base" | "unanswered" | "dropped">): BridgeRecordV1["dropped"] {
  const says = ({ field, text: words }: PlanListedText): string => `${field} ${words}`;
  const known = new Set((base?.texts ?? []).map(says));
  const more = [...dropped.texts, ...unanswered.flatMap((save) => save.texts)].filter((one) => !known.has(says(one)));
  return { any: false, texts: [...new Map(more.map((one) => [says(one), one])).values()] };
}

/** Versions that were set aside with nobody signed in, as somebody is given a copy of them: what was "yours" there is not called theirs. */
export const notTheirOwn = (notes: readonly SetAsideNote[]): readonly SetAsideNote[] => notes.map((note) => (note.why === "theirs" || note.why === "unreadable" ? note : { ...note, why: "nobodys" }));

/** Whether the copy's reader was given the plan without its event: then the device's own is no part of the plan. */
export const isEventHeld = (record: Pick<BridgeRecordV1, "base"> | null): boolean => record?.base?.withheld.includes("brief") === true;

/**
 * One text put on the device's lasting storage and read back: only what the device gives back counts as kept. No device
 * makes this throw. When the answer is no, what stood there before stands there still, as far as anybody can tell: a device
 * that takes the text and fails the one read after it has the new one all the same. No browser is known that does.
 */
export function keepText(device: DevicePort, key: string, kept: string): boolean {
  try {
    device.set("local", key, kept);
    return device.get("local", key) === kept;
  } catch {
    return false;
  }
}
