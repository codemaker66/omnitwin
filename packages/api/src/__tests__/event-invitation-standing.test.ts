import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmailRecord } from "../services/email-standing.js";
import { invitationStanding } from "../services/event-invitations.js";

// ---------------------------------------------------------------------------
// What the office reads of the letter that opens a client's event to them,
// beside what its record knows: whether one can go from here at all, and
// whether it is still wanted. event-invitations-postgres.test.ts asks the same
// through the routes.
// ---------------------------------------------------------------------------

/** A letter the email service refused for a moment: it may be sent again wherever one can go. */
const failed: EmailRecord = { status: "failed", lastError: "500: TEST ONLY", sentAt: null, updatedAt: new Date("2026-12-29T10:14:00Z"), quiet: true, known: true };
const canWrite = (): void => {
  vi.stubEnv("RESEND_API_KEY", "re_test_only_not_a_key");
  vi.stubEnv("EMAIL_FROM", "TEST ONLY <events@example.test>");
};

describe("what is known of the letter that lets somebody in", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("one that failed is offered again where a letter can go, and not where none can", () => {
    canWrite();
    expect(invitationStanding(failed, { justAsked: false, wanted: true })).toMatchObject({ state: "not_sent", canSendAgain: true });
    vi.stubEnv("RESEND_API_KEY", "");
    expect(invitationStanding(failed, { justAsked: false, wanted: true })).toMatchObject({ state: "not_sent", canSendAgain: false });
  });

  it("one that nobody began is on its way only while it is still wanted", () => {
    canWrite();
    expect(invitationStanding(undefined, { justAsked: true, wanted: true })).toMatchObject({ state: "going" });
    expect(invitationStanding(undefined, { justAsked: true, wanted: false })).toMatchObject({ state: "not_sent", canSendAgain: false });
  });
});
