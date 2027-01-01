import { describe, expect, it } from "vitest";
import type { ProposalEmailedSince, SentEmail } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { GOING, NOT_SENT, NOW, SENT, UNKNOWN, letter } from "../../../../test/proposals-desk-api.js";
import { emailLeftSaid, letterSaid, letterUnreadSaid, notTakenSaid, stoppedLeftSaid, stoppedSaid } from "../proposal-email-said.js";
import type { EarlierPress } from "../proposal-press.js";

const nowMs = Date.parse(NOW);
const DOUBT: EarlierPress = { emailId: null, email: null };
const DID_NOT_GO: EarlierPress = { emailId: "e", email: NOT_SENT };
const SINCE: ProposalEmailedSince = { id: letter().id, what: "sent", at: "2026-10-01T09:12:00.000Z", byName: "Moira Reid", version: 2 };
const refusal = (status: number, code: string, message = "No."): ApiError => new ApiError(status, message, code);

describe("what is known of a letter", () => {
  it("is never more than the API said", () => {
    expect(letterSaid(letter({ to: null, version: null }), "sent", false, nowMs)).toBe("Emailed to the client today at 11:00. Not opened yet.");
    expect(letterSaid(letter({ email: { ...SENT, sentAt: null } }), "sent", false, nowMs)).toBe("Emailed to fiona@example.test, version 2. Not opened yet.");
    expect(letterSaid(letter({ email: GOING, to: null }), "draft", false, nowMs)).toBe("The email is on its way.");
    // Of a proposal answered meanwhile, it is not said where it stands: the panel does.
    expect(letterSaid(letter({ email: { ...NOT_SENT, why: null } }), "accepted", false, nowMs)).toBe("The email did not go.");
  });

  it("says nothing of an unopened link once they have answered, and still says when one was opened", () => {
    const went = "Emailed to fiona@example.test today at 11:00, version 2.";
    for (const answered of ["accepted", "changes_requested"] as const) {
      expect(letterSaid(letter(), answered, false, nowMs), answered).toBe(went);
      expect(letterSaid(letter({ openedAt: "2026-10-02T10:20:00.000Z" }), answered, false, nowMs), answered)
        .toMatch(/^Emailed to fiona@example\.test today at 11:00, version 2\. The link in it was first opened/u);
    }
    expect(letterSaid(letter(), "sent", false, nowMs)).toBe(`${went} Not opened yet.`);
  });

  it("is told to somebody who has gone on in one sentence and a way to go on", () => {
    const says = (email: SentEmail | null): string => emailLeftSaid("Autumn gala", email);
    expect([SENT, GOING, NOT_SENT, UNKNOWN, null].map(says)).toEqual([
      "The email with “Autumn gala” has gone.",
      "The email with “Autumn gala” is on its way.",
      "The email with “Autumn gala” did not go. The email service takes no more for now: try again in a little while. Open it to see what to do.",
      "Nobody can tell whether the email with “Autumn gala” went. Open it to see what to do.",
      "Nobody can tell yet whether the email with “Autumn gala” went. Open it to see what to do.",
    ]);
    expect(stoppedLeftSaid("Autumn gala", null)).toBe("The email with “Autumn gala” has not gone. Open it to see what to do.");
    expect(stoppedLeftSaid("Autumn gala", DID_NOT_GO)).toBe("The email with “Autumn gala” has not gone. Open it to see what to do.");
    expect(stoppedLeftSaid("Autumn gala", DOUBT)).toBe("Nobody can tell yet whether the email with “Autumn gala” went, and it was not sent again. Open it to see what to do.");
  });
});

describe("what stopped a press", () => {
  it("names the day of a colleague's letter that is not today's, and the version the page shows by now", () => {
    expect(stoppedSaid({ kind: "since", since: SINCE, unsure: false }, 2, "Catherine Tait", nowMs)).toBe("Moira Reid emailed version 2 on Thu 1 Oct, 10:12, so yours has not gone.");
    expect(stoppedSaid({ kind: "version", version: 3, unsure: false }, null, null, nowMs)).toBe("Version 3 has been saved since you opened this. Nothing has been sent.");
    expect(stoppedSaid({ kind: "version", version: 3, unsure: false }, 4, null, nowMs)).toBe("Version 4 has been saved since you opened this. This is the letter now. Nothing has been sent.");
  });

  it.each([[401, "UNAUTHORIZED"], [403, "FORBIDDEN"], [429, "TOO_MANY_PROPOSAL_EMAILS"], [429, "RATE_LIMITED"], [503, "SIGN_IN_UNAVAILABLE"], [404, "NOT_FOUND"], [400, "VALIDATION_ERROR"]])(
    "is said to have kept the email from going only where no earlier press of it may have gone (%s %s)", (status, code) => {
      const error = refusal(status, code, "This one has not gone.");
      for (const earlier of [null, DID_NOT_GO]) expect(notTakenSaid(error, earlier)).toContain("has not gone");
      for (const earlier of [DOUBT, { emailId: "e", email: UNKNOWN }, { emailId: "e", email: GOING }]) {
        expect(notTakenSaid(error, earlier)).toContain("nobody can tell yet whether the email went");
        expect(notTakenSaid(error, earlier)).not.toContain("has not gone");
      }
    });

  it("tells a sign-in that ran out from a letter that could not be read", () => {
    expect(letterUnreadSaid(refusal(401, "UNAUTHORIZED"))).toBe("Your sign-in has expired, so the letter could not be read. Sign in again in another tab, then press Try again.");
    expect(letterUnreadSaid(new TypeError("Failed to fetch"))).toBe("The letter could not be read just now, so it cannot be emailed from here yet.");
  });
});
