import { z } from "zod";
import { PlanDocumentV1Schema } from "./plan-document.js";

// ---------------------------------------------------------------------------
// The history of a plan that is kept as one document: what its room held at
// earlier times (docs/engineering/studio-bridge.md, "Earlier versions of a
// plan").
//
// Every accepted save is kept. A planner saves every few seconds, so the list
// has one entry for each sitting and not for each save: one person's saves with
// no long pause between them. An entry is the version that sitting ended with.
//
// It is the room's history. No answer holds a note or anything that the plan
// says of its event: what somebody took out of a plan is not shown again to
// whoever opens it, and a room that is brought back leaves today's event and
// today's notes alone. An entry names the acts of the venue's own diary that go
// by that version, for the venue's people alone.
//
// Bringing one back is a save of its own, which the server makes. It stands in
// the list by itself, and so does the version whose place it took.
// ---------------------------------------------------------------------------

/** How many entries one answer holds. */
export const PLAN_HISTORY_PAGE = 30;
/** And how many acts of an event one entry names. */
export const PLAN_HISTORY_ACTS = 20;

const RevisionSchema = z.number().int().min(1).max(2_147_483_647);
const CountSchema = z.number().int().nonnegative();
const MomentSchema = z.iso.datetime();

/** Who saved: the reader themself, the plan's owner, somebody of its venue, somebody with an account who is none of these,
 *  or a browser in which nobody was signed in. */
export const PLAN_HISTORY_PEOPLE = ["you", "owner", "venue", "someone", "signed-out"] as const;

export const PlanHistoryEntrySchema = z.strictObject({
  /** The version the sitting ended with, by which it is opened, and the one it began with. */
  revision: RevisionSchema,
  first: RevisionSchema,
  startedAt: MomentSchema,
  savedAt: MomentSchema,
  saves: z.number().int().min(1),
  /** `name` is given only for somebody of the venue's team, and only to those who see each other's names while they work in the plan. */
  by: z.strictObject({ who: z.enum(PLAN_HISTORY_PEOPLE), name: z.string().min(1).nullable() }),
  /** What stood in the room. What was stacked away is in `pieces` and is neither a table nor a chair that stood. */
  pieces: CountSchema,
  tables: CountSchema,
  chairs: CountSchema,
  /** The room's own number of guests at that time; null where nobody had given one. */
  plannedGuests: CountSchema.nullable(),
  /** When this version went to the venue, and when the venue approved it; null where it did not. */
  sentAt: MomentSchema.nullable(),
  approvedAt: MomentSchema.nullable(),
  /** Which of the venue's numbered versions it went as; null where it did not go, and from a platform that does not say so yet. */
  sentVersion: z.number().int().min(1).nullable().default(null),
  /** The acts of an event that go by this version, each with its event's name. None for whoever is not of the venue, and from a platform that does not say so yet. */
  acts: z.array(z.strictObject({ id: z.uuid(), name: z.string().min(1).max(200), eventId: z.uuid(), eventName: z.string().min(1).max(200) })).max(PLAN_HISTORY_ACTS).default([]),
  /** Where this is an earlier version that was brought back: when that one was saved, or null when the reader is not shown it. */
  broughtBack: z.strictObject({ savedAt: MomentSchema.nullable() }).nullable(),
  /** Whether versions between the entry before this one and this one are not in the history. */
  missingBefore: z.boolean(),
});
export type PlanHistoryEntry = z.infer<typeof PlanHistoryEntrySchema>;

/**
 * Where the list begins, so that its end is never taken for the beginning of the plan: with the plan itself; when it was
 * first kept as a document, after a time in the older planner; or when it first went to the venue, for a reader of the
 * venue who is not shown what a client drew before that.
 */
export const PLAN_HISTORY_BEGINNINGS = ["with-the-plan", "after-the-older-planner", "when-first-sent"] as const;

export const PlanHistoryAnswerSchema = z.strictObject({
  data: z.strictObject({
    /** The revision the plan stands at. */
    current: RevisionSchema,
    /** The newest first. */
    entries: z.array(PlanHistoryEntrySchema).max(PLAN_HISTORY_PAGE),
    /** Asks for the entries before these; null when these are the oldest. */
    before: RevisionSchema.nullable(),
    begins: z.enum(PLAN_HISTORY_BEGINNINGS),
  }),
});
export type PlanHistoryAnswer = z.infer<typeof PlanHistoryAnswerSchema>;

/** One earlier version, as a copy that was read without its notes and its event. */
export const PlanVersionAnswerSchema = z.strictObject({
  data: z.strictObject({
    revision: RevisionSchema,
    savedAt: MomentSchema,
    document: PlanDocumentV1Schema,
    withheld: z.tuple([z.literal("notes"), z.literal("brief")]),
    /** The revision the plan stood at when its notes were counted. The count holds for bringing this version back in place of that one, and of no other. */
    current: RevisionSchema,
    /** How many of the notes there stand on pieces that this version has not got. They go with those pieces if it is brought back. */
    notesThatGo: CountSchema,
  }),
});
export type PlanVersionAnswer = z.infer<typeof PlanVersionAnswerSchema>;

/** Asks for an earlier version to be brought back, in place of the version whoever asks has before them. */
export const PlanBringBackRequestSchema = z.strictObject({ expectedRevision: RevisionSchema });
export type PlanBringBackRequest = z.infer<typeof PlanBringBackRequestSchema>;

/** It stands, as this revision. `replayed`: it did before this was asked again. */
export const PlanBroughtBackAnswerSchema = z.strictObject({
  data: z.strictObject({ revision: RevisionSchema, currentRevision: RevisionSchema, savedAt: MomentSchema, replayed: z.boolean() }),
});
export type PlanBroughtBackAnswer = z.infer<typeof PlanBroughtBackAnswerSchema>;
