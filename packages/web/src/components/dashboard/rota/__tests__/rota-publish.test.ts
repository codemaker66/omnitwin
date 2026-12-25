import { describe, expect, it } from "vitest";
import type { RotaShift } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { publishPlan } from "../rota-format.js";
import { publishFailure, publishTry, settlePublish } from "../rota-publish.js";
import { JAMIE, MORAG_SATURDAY, UNFILLED_BAR, rotaWeek, shift } from "./rota-fixtures.js";

// ---------------------------------------------------------------------------
// What a press of Publish that nobody answered came to, as the week read again
// tells it: a week is published whole or not at all, so what is said of it
// never goes further than the shifts it names.
// ---------------------------------------------------------------------------

const JAMIE_SUNDAY = shift({ id: "00000000-0000-4000-8000-0000000000b7", staffMemberId: JAMIE, startsAt: "2026-10-11T08:00:00.000Z", endsAt: "2026-10-11T12:00:00.000Z" });
const published = (one: RotaShift): RotaShift => ({ ...one, status: "published", revision: one.revision + 1, publishedAt: "2026-09-28T12:00:00.000Z" });
const tried = (...shifts: readonly RotaShift[]): ReturnType<typeof publishTry> => {
  const week = rotaWeek({ shifts: [...shifts] });
  return publishTry(week.weekStart, publishPlan(week));
};
const told = (attempt: ReturnType<typeof publishTry>, ...shifts: readonly RotaShift[]): string => settlePublish(attempt, rotaWeek({ shifts: [...shifts] })).text;

describe("settlePublish", () => {
  it("says who has been told, and who has to be told yet, once every shift is published", () => {
    const READ = "The answer was lost, but the rota as it has just been read has";
    expect(told(tried(MORAG_SATURDAY), published(MORAG_SATURDAY))).toBe(`${READ} the shift published. The person on it has been told in the app.`);
    expect(told(tried(MORAG_SATURDAY, JAMIE_SUNDAY), published(MORAG_SATURDAY), published(JAMIE_SUNDAY)))
      .toBe(`${READ} the 2 shifts published. Whoever on them has an account has been told in the app; tell the others yourself.`);
    expect(told(tried(JAMIE_SUNDAY), published(JAMIE_SUNDAY))).toBe(`${READ} the shift published. Nobody on it has an account, so let them know yourself.`);
    expect(told(tried(UNFILLED_BAR), published(UNFILLED_BAR))).toBe(`${READ} the shift published.`);
    expect(settlePublish(tried(UNFILLED_BAR), rotaWeek({ shifts: [published(UNFILLED_BAR)] })).tone).toBe("settled");
  });

  it("counts a shift cancelled since as published: its people were told of both", () => {
    const cancelled: RotaShift = { ...published(MORAG_SATURDAY), status: "cancelled", cancelledAt: "2026-09-28T12:05:00.000Z", cancellationNoticeHours: 200 };
    expect(told(tried(MORAG_SATURDAY), cancelled)).toContain("has the shift published.");
  });

  it("says that nobody has been told while they are all drafts, changed since or not", () => {
    const NOT = "No answer came, and the 2 shifts are still drafts on the rota as it has just been read, so nobody has been told. Publish the week again.";
    expect(told(tried(MORAG_SATURDAY, UNFILLED_BAR), MORAG_SATURDAY, { ...UNFILLED_BAR, revision: 4, note: "Two bars" })).toBe(NOT);
    expect(told(tried(MORAG_SATURDAY), MORAG_SATURDAY))
      .toBe("No answer came, and the shift is still a draft on the rota as it has just been read, so nobody has been told. Publish the week again.");
    expect(settlePublish(tried(MORAG_SATURDAY), rotaWeek({ shifts: [MORAG_SATURDAY] })).tone).toBe("alert");
  });

  it("claims neither when some are published and some are not, or are not on the week any more", () => {
    expect(told(tried(MORAG_SATURDAY, UNFILLED_BAR), published(MORAG_SATURDAY), UNFILLED_BAR))
      .toBe("No answer came, and the week has changed since: 1 of the 2 shifts is published. Look at how the others stand before you publish again.");
    expect(told(tried(MORAG_SATURDAY, UNFILLED_BAR), UNFILLED_BAR))
      .toBe("No answer came, and the week has changed since: none of the 2 shifts is published. Look at how they stand before you publish again.");
    expect(told(tried(MORAG_SATURDAY))).toBe("No answer came, and the shift is not on this week's rota any more. Look for it before you publish again.");
    expect(told(tried(MORAG_SATURDAY, UNFILLED_BAR), JAMIE_SUNDAY))
      .toBe("No answer came, and none of the 2 shifts is on this week's rota any more. Look for them before you publish again.");
  });
});

describe("publishFailure", () => {
  const signedOut = new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED");

  it("says that nothing changed only of a press the server refused, with none before it unanswered", () => {
    expect(publishFailure(signedOut, false)).toEqual({ words: "The week could not be published. Nothing has changed; try again.", outcome: "refused" });
    expect(publishFailure(new ApiError(500, "Internal", "INTERNAL_ERROR"), false).outcome).toBe("unheard");
  });

  it("goes on not knowing of an earlier press when the next is turned away before the week was looked at", () => {
    for (const refusal of [signedOut, new ApiError(403, "Not allowed", "FORBIDDEN"), new ApiError(429, "Too many requests", "RATE_LIMITED")]) {
      const { words, outcome } = publishFailure(refusal, true);
      expect(outcome).toBe("unheard");
      expect(words).toBe("The week could not be published this time. The press before it had no answer, so that one may have gone through: look at how the shifts stand.");
    }
  });
});
