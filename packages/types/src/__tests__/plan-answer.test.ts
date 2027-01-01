import { describe, expect, it } from "vitest";
import { z } from "zod";
import { readAnswer } from "../plan-answer.js";
import { PlanNewAnswerSchema, PlanNewOpenAnswerSchema, PlanSaveAnswerSchema, PlanStateAnswerSchema, RevisionConflictDetailsSchema, WordsRemovedDetailsSchema } from "../plan-save.js";
import { PlanSendAnswerSchema, PlanWithVenueDetailsSchema } from "../plan-send.js";

const [AT, ID, DIGEST] = ["2026-12-28T10:00:00.000Z", "00000000-0000-4000-8000-000000000001", "a".repeat(64)];

/** Each answer as this version sends it. */
const ANSWERS: readonly (readonly [string, z.ZodType, unknown])[] = [
  ["a save", PlanSaveAnswerSchema, { data: { revision: 4, currentRevision: 4, digest: DIGEST, savedAt: AT, replayed: false } }],
  ["how a plan stands", PlanStateAnswerSchema, { data: {
    revision: 4, removals: 1, notesRemovedAt: 0, reviewStatus: "submitted", answeredAt: null, sentAt: AT, savedSinceSent: false,
    access: { mode: "view", viewReason: "sent", withheld: ["notes"] }, savedAt: AT, removedAfterHours: 72, canClaim: true, guests: null, guestCards: { revision: 2, removals: 1 }, serverNow: AT,
  } }],
  ["a new plan", PlanNewAnswerSchema, { data: { id: ID, code: null, revision: 1, removals: 1, digest: DIGEST, savedAt: AT } }],
  ["whether new plans can be made", PlanNewOpenAnswerSchema, { data: { open: true } }],
  ["a send", PlanSendAnswerSchema, { data: { snapshot: { version: 1, revision: 4, contentDigest: DIGEST, frozenAt: AT, created: true }, sentAt: AT, name: "The dinner", reviewStatus: "submitted", replayed: false } }],
  ["a clash", RevisionConflictDetailsSchema, { expectedRevision: 3, currentRevision: 4, changedAt: AT, changedBy: { userId: ID, name: "Ben" }, previousSaveLanded: { state: "landed", saveId: ID, revision: 3 } }],
  ["words that were taken out", WordsRemovedDetailsSchema, { removals: 2, notesRemovedAt: 2 }],
  ["a plan that is with the venue", PlanWithVenueDetailsSchema, { sentAt: AT }],
];

/** The same from a later release: one more field in every object of it. */
function grown(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(grown);
  if (typeof value !== "object" || value === null) return value;
  return { ...Object.fromEntries(Object.entries(value).map(([key, one]) => [key, grown(one)])), addedLater: { withMore: [1, null] } };
}

describe("an answer from a later release than the page", () => {
  it.each(ANSWERS)("%s: what the page does not know is left out, and the rest is read as it was sent", (_what, schema, answer) => {
    expect(readAnswer(schema, answer)).toEqual({ success: true, data: answer });
    const more = grown(answer);
    const before = JSON.stringify(more);
    // The platform itself may not send it: the shape it is held to names every field.
    expect(schema.safeParse(more).success).toBe(false);
    expect(readAnswer(schema, more)).toEqual({ success: true, data: answer });
    expect(JSON.stringify(more)).toBe(before);
  });

  it("a value that the page does not know is no field to overlook: a reason, a part that is withheld, a state", () => {
    const state = (over: Readonly<Record<string, unknown>>): boolean => {
      const [, , { data }] = ANSWERS[1] as readonly [string, z.ZodType, { readonly data: Readonly<Record<string, unknown>> }];
      return readAnswer(PlanStateAnswerSchema, grown({ data: { ...data, ...over } })).success;
    };
    expect([
      state({}), state({ access: { mode: "view", viewReason: "a new reason", withheld: [] } }), state({ access: { mode: "edit", viewReason: null, withheld: ["requests"] } }),
      state({ reviewStatus: "a new state" }), state({ guests: { revision: 1 } }),
    ]).toEqual([true, false, false, false, false]);
  });

  it("a field that is missing or of another kind is still refused, whatever else has been added", () => {
    const save = { revision: 4, currentRevision: 4, digest: DIGEST, savedAt: AT, replayed: false };
    expect([{ ...save, digest: undefined }, { ...save, revision: "4" }, { ...save, savedAt: null }].map((data) => readAnswer(PlanSaveAnswerSchema, grown({ data })).success)).toEqual([false, false, false]);
    for (const nothing of [null, undefined, "", "saved", 7, [], {}]) expect(readAnswer(PlanSaveAnswerSchema, nothing).success, JSON.stringify(nothing)).toBe(false);
  });

  it("is told where each stands: the same name is left out where nobody named it, and stays where somebody did", () => {
    const schema = z.strictObject({ list: z.array(z.strictObject({ id: z.number() })), name: z.string() });
    expect(readAnswer(schema, { list: [{ id: 1 }, { id: 2, name: "two" }], name: "all", id: 0 })).toEqual({ success: true, data: { list: [{ id: 1 }, { id: 2 }], name: "all" } });
  });
});
