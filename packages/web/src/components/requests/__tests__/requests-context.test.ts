import { describe, expect, it } from "vitest";
import { mayTakeRequest, roundSeen, type WaitingStep } from "../requests-context.js";

const ELAINE = "user-elaine";
const CALLUM = "user-callum";
const MORAG = "user-morag";
const ROUND = "2026-10-10T12:00:00.000Z";

const step = (to: WaitingStep["transition"], author = ELAINE): WaitingStep =>
  ({ commandId: `step-${to.to}`, transition: to, authorUserId: author, authorName: "Somebody" });

describe("which round of a request a press belongs to", () => {
  it("is the one its card showed", () => {
    expect(roundSeen({ roundStartedAt: ROUND }, [], ELAINE)).toBe(ROUND);
    expect(roundSeen({ roundStartedAt: ROUND }, [step({ to: "accepted" })], ELAINE)).toBe(ROUND);
  });

  it("is not claimed when the server did not say, or when this person's own reopening still waits to begin it", () => {
    expect(roundSeen({}, [], ELAINE)).toBeNull();
    expect(roundSeen({ roundStartedAt: ROUND }, [step({ to: "reopened" })], ELAINE)).toBeNull();
    // A colleague's waiting reopening is theirs, and has not happened.
    expect(roundSeen({ roundStartedAt: ROUND }, [step({ to: "reopened" }, CALLUM)], ELAINE)).toBe(ROUND);
  });
});

describe("who may take a request that was handed on", () => {
  const handed = { ownerUserId: ELAINE, handoverToUserId: CALLUM };
  it("is the colleague it was handed to, and the one who handed it on, whose relief may never come", () => {
    expect(mayTakeRequest(handed, "handed-over", CALLUM, false)).toBe(true);
    expect(mayTakeRequest(handed, "handed-over", ELAINE, false)).toBe(true);
  });

  it("is nobody else, and nobody who is not signed in", () => {
    expect(mayTakeRequest(handed, "handed-over", MORAG, false)).toBe(false);
    expect(mayTakeRequest({ ownerUserId: null, handoverToUserId: null }, "handed-over", null, false)).toBe(false);
    expect(mayTakeRequest(handed, "handed-over", MORAG, true)).toBe(true);
  });
});
