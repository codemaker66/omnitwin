import { describe, expect, it } from "vitest";
import {
  CreateEventDayIssueInputSchema,
  UpdateEventDayIssueInputSchema,
  UpdateOpsTaskStatusInputSchema,
  unstorableCharacter,
} from "../index.js";

// ---------------------------------------------------------------------------
// Event-day text that PostgreSQL cannot store is refused on the way in.
//
// A NUL character, or half of a surrogate pair (an emoji cut in two), passes
// a length check. Taken in, a NUL reached the database, which refused the
// write; the API answered with a server error, and a report queued on a tablet
// was sent again at every sync, for ever. Half of an emoji was stored as the
// replacement character. The inputs now refuse both, as a format:
// the event-day board reads a custom refusal of a detail or a note as the
// public-wording rule of an older API and keeps the change waiting.
// ---------------------------------------------------------------------------

const NUL = "\u0000";
/** The first half of an emoji, without its second. */
const HIGH_HALF = "\ud83c";
/** The second half of an emoji, without its first. */
const LOW_HALF = "\udf82";
const CAKE = "\ud83c\udf82";
const ISSUE = { title: "Lift unavailable", detail: "Use the north stair.", severity: "urgent" as const };

function refusal(result: { readonly success: boolean; readonly error?: { readonly issues: readonly { readonly code: string; readonly path: readonly PropertyKey[] }[] } }): { readonly code: string; readonly path: readonly PropertyKey[] }[] {
  expect(result.success).toBe(false);
  return (result.error?.issues ?? []).map((issue) => ({ code: issue.code, path: issue.path }));
}

describe("unstorableCharacter", () => {
  it.each([
    ["a NUL character", `Lift${NUL}`, "a NUL character"],
    ["the first half of an emoji", `Lift ${HIGH_HALF}`, "half of a surrogate pair"],
    ["the first half of an emoji before more text", `Lift ${HIGH_HALF}x`, "half of a surrogate pair"],
    ["the second half of an emoji", `${LOW_HALF} Lift`, "half of a surrogate pair"],
  ])("names %s", (_what, text, problem) => {
    expect(unstorableCharacter(text)).toBe(problem);
  });

  it("finds nothing in plain words, accents or whole emoji", () => {
    expect(unstorableCharacter("Lift unavailable, café door, cake arrived " + CAKE)).toBeNull();
    expect(unstorableCharacter("")).toBeNull();
  });
});

describe("an issue logged with text the database cannot store is refused", () => {
  it.each([
    ["title", { ...ISSUE, title: `Lift${NUL} unavailable` }],
    ["detail", { ...ISSUE, detail: `Use the north${NUL} stair.` }],
    ["detail", { ...ISSUE, detail: `Use the north stair ${HIGH_HALF}` }],
    ["escalationNote", { ...ISSUE, escalationNote: `Call the duty manager${NUL}` }],
  ])("refuses it in the %s, as a format the board does not read as a wording rule", (field, input) => {
    expect(refusal(CreateEventDayIssueInputSchema.safeParse(input))).toEqual([{ code: "invalid_format", path: [field] }]);
  });

  it("still takes an issue with a whole emoji in its words", () => {
    expect(CreateEventDayIssueInputSchema.safeParse({ ...ISSUE, title: `Cake arrived ${CAKE}` }).success).toBe(true);
  });

  it.each([
    ["title", { title: `Lift${NUL} unavailable` }],
    ["detail", { detail: `${LOW_HALF} north stair` }],
    ["escalationNote", { escalationNote: `${NUL}` }],
  ])("refuses it in a change to an issue's %s", (field, input) => {
    expect(refusal(UpdateEventDayIssueInputSchema.safeParse(input))).toEqual([{ code: "invalid_format", path: [field] }]);
  });
});

describe("a task status with a note the database cannot store is refused", () => {
  it("refuses a NUL character in the note", () => {
    expect(refusal(UpdateOpsTaskStatusInputSchema.safeParse({ status: "blocked", note: `Waiting on the supplier${NUL}` })))
      .toEqual([{ code: "invalid_format", path: ["note"] }]);
  });

  it("still takes a note in plain words", () => {
    expect(UpdateOpsTaskStatusInputSchema.safeParse({ status: "blocked", note: "Waiting on the supplier." }).success).toBe(true);
  });
});
