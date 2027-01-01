import { describe, expect, it } from "vitest";
import { readAnswer } from "../plan-answer.js";
import { PLAN_HISTORY_ACTS, PLAN_HISTORY_PAGE, PlanHistoryAnswerSchema, PlanVersionAnswerSchema } from "../plan-earlier.js";

// ---------------------------------------------------------------------------
// The shape in which a plan's earlier versions travel. That they are true is
// proven over a database (packages/api, plan-earlier-postgres.test.ts).
// ---------------------------------------------------------------------------

const entry = {
  revision: 7, first: 5, startedAt: "2026-12-20T10:31:00.000Z", savedAt: "2026-12-20T10:32:00.000Z", saves: 2, by: { who: "venue", name: null },
  pieces: 11, tables: 1, chairs: 8, plannedGuests: null, sentAt: null, approvedAt: null, sentVersion: null, acts: [], broughtBack: null, missingBefore: false,
};
const history = (more: object = {}) => ({ data: { current: 9, entries: [entry], before: null, begins: "with-the-plan", ...more } });
const version = (more: object = {}) => ({ data: {
  revision: 7, savedAt: "2026-12-20T10:32:00.000Z", withheld: ["notes", "brief"], current: 9, notesThatGo: 0,
  document: { schema: "plan-document.v1", frame: "real_m_v1", room: { pieces: [], tableSets: null }, rigidGroups: null, counts: { plannedGuests: 40 }, brief: null },
  ...more,
} });

describe("a plan's earlier versions, as they travel", () => {
  it("a list and a version are read as they are", () => {
    expect(PlanHistoryAnswerSchema.parse(history())).toEqual(history());
    expect(PlanVersionAnswerSchema.parse(version())).toEqual(version());
  });

  it("a version that went to the venue says which of the venue's versions it is", () => {
    const went = history({ entries: [{ ...entry, sentAt: "2026-12-20T10:33:00.000Z", sentVersion: 2 }] });
    expect(PlanHistoryAnswerSchema.parse(went)).toEqual(went);
  });

  it("a version that acts of an event go by names them, and nothing else of them", () => {
    const act = { id: "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d11", name: "Dinner", eventId: "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d01", eventName: "Reid wedding" };
    const goesBy = (acts: readonly object[]) => history({ entries: [{ ...entry, acts: [...acts] as typeof entry.acts }] });
    expect(PlanHistoryAnswerSchema.parse(goesBy([act]))).toEqual(goesBy([act]));
    expect(PlanHistoryAnswerSchema.safeParse(goesBy(Array.from({ length: PLAN_HISTORY_ACTS + 1 }, () => act))).success).toBe(false);
    expect(PlanHistoryAnswerSchema.safeParse(goesBy([{ ...act, guests: 80 }])).success).toBe(false);
  });

  it("a platform that does not say so yet is read all the same", () => {
    const { sentVersion: _notSaid, acts: _norThese, ...older } = entry;
    expect(readAnswer(PlanHistoryAnswerSchema, history({ entries: [older] }))).toMatchObject({ success: true, data: history() });
  });

  it("an answer holds no more than a page", () => {
    const lines = (count: number) => history({ entries: Array.from({ length: count }, () => entry) });
    expect(PlanHistoryAnswerSchema.safeParse(lines(PLAN_HISTORY_PAGE)).success).toBe(true);
    expect(PlanHistoryAnswerSchema.safeParse(lines(PLAN_HISTORY_PAGE + 1)).success).toBe(false);
  });

  it.each([
    ["a beginning nobody knows", history({ begins: "long-ago" })],
    ["somebody nobody knows", history({ entries: [{ ...entry, by: { who: "a-guest", name: null } }] })],
    ["a version of the venue's numbered nought", history({ entries: [{ ...entry, sentVersion: 0 }] })],
    ["a sitting of no saves", history({ entries: [{ ...entry, saves: 0 }] })],
    ["a version that says its notes were not left out", version({ withheld: ["brief"] })],
    ["a version numbered nought", version({ revision: 0 })],
  ])("%s is refused", (_what, answer) => {
    const schema = "document" in answer.data ? PlanVersionAnswerSchema : PlanHistoryAnswerSchema;
    expect(schema.safeParse(answer).success).toBe(false);
  });
});
