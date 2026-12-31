import { describe, expect, it } from "vitest";
import { passKicker } from "../SupplierPassesSection.js";
import { beforeSending, emailLine, emailedByWords } from "../pass-email-words.js";
import { linkWords, withdrawQuestion } from "../supplier-pass-words.js";
import { MADE, NOW, emailed, pass } from "./pass-fixtures.js";

// What the board says of a pass and its email is never more than is known.

const ZONE = "Europe/London";
const READ = { id: "00000000-0000-4000-8000-00000000a001", status: "acknowledged" as const, acknowledgedByName: "Rowan", note: null, createdAt: NOW };
const line = (email: Parameters<typeof emailed>[0], over: Parameters<typeof emailed>[1] = {}): string | null =>
  emailLine(pass({ emailed: emailed(email, over) }), ZONE, false);

describe("the board's words for an email", () => {
  it("says to whom and when once the email service has taken it, and never that it arrived", () => {
    expect(line({})).toBe("Sent to Clyde Catering on Tue 1 Dec, 14:05.");
    expect(emailLine(pass({ emailed: emailed() }), ZONE, true)).toBe("Sent on Tue 1 Dec, 14:05 to the venue's own address and not to Clyde Catering: this is a test venue.");
    expect(line({ sentAt: null })).toBe("Sent to Clyde Catering.");
  });

  it("says what to do where it did not go, and that nobody can tell where nobody can", () => {
    expect(line({ state: "going", sentAt: null })).toBe("The email to Clyde Catering is on its way.");
    expect(line({ state: "not_sent", sentAt: null, why: "address_refused" })).toBe("The email service refused it: check the address.");
    expect(line({ state: "not_sent", sentAt: null, why: "service_busy" })).toBe("The email did not go: the email service takes no more for now. Send it again in a little while.");
    expect(line({ state: "not_sent", sentAt: null, why: "not_set_up" })).toBe("The email did not go: email is not set up to send from here.");
    expect(line({ state: "not_sent", sentAt: null })).toBe("The email did not go. Send it again.");
    expect(line({ state: "unknown", sentAt: null })).toBe("No answer came: we cannot tell whether it went. Send it again, or ask them.");
  });

  it("says nothing of an email where the API does not", () => {
    expect(emailLine(pass(), ZONE, false)).toBeNull();
    expect(emailLine(pass({ emailed: null }), ZONE, false)).toBeNull();
  });
});

describe("where an email was addressed to, and by whom", () => {
  it("says that it was emailed only once the email service has taken it", () => {
    expect(emailedByWords(emailed())).toBe("Emailed to bookings@clyde.example by Isla Reid.");
    expect(emailedByWords(emailed({}, { sentByName: null }))).toBe("Emailed to bookings@clyde.example.");
    for (const state of ["going", "not_sent", "unknown"] as const) {
      expect(emailedByWords(emailed({ state, sentAt: null }))).toBe("Addressed to bookings@clyde.example by Isla Reid.");
    }
    expect(emailedByWords(emailed({ state: "not_sent", sentAt: null }, { to: null }))).toBe("Send was pressed by Isla Reid.");
    expect(emailedByWords(emailed({}, { to: null, sentByName: null }))).toBeNull();
  });
});

describe("what a pass says first", () => {
  it.each([
    [{}, "Sent"],
    [{ state: "going" as const, sentAt: null }, "On its way"],
    [{ state: "not_sent" as const, sentAt: null }, "Not sent"],
    [{ state: "unknown" as const, sentAt: null }, "No answer"],
  ])("goes by the email of its newest link (%o)", (email, words) => {
    expect(passKicker(pass({ emailed: emailed(email) }))).toBe(words);
  });

  it("tells a pass that was copied from one that was never sent", () => {
    expect(passKicker(pass({ emailed: null }))).toBe("Copied, not sent from here");
    expect(passKicker(pass({ status: "draft", live: false, link: null, emailed: null }))).toBe("Not sent yet");
  });

  it("puts what somebody must do before what is settled: a refused email comes before an older reading", () => {
    expect(passKicker(pass({ emailed: emailed(), acknowledgements: [READ] }))).toBe("Read");
    expect(passKicker(pass({ emailed: emailed(), openedAt: NOW }))).toBe("Opened");
    expect(passKicker(pass({ emailed: emailed({ state: "not_sent", sentAt: null }), acknowledgements: [READ] }))).toBe("Not sent");
    expect(passKicker(pass({ emailed: emailed({ state: "unknown", sentAt: null }), live: false }))).toBe("Ended");
  });
});

describe("the question before an emailed pass is withdrawn", () => {
  it("says that the link we sent stops opening, only where we sent one", () => {
    expect(withdrawQuestion(pass({ emailed: emailed() }))).toBe("Withdraw Clyde Catering's pass? The link we sent stops opening at once.");
    for (const state of ["going", "unknown"] as const) {
      expect(withdrawQuestion(pass({ emailed: emailed({ state, sentAt: null }) }))).toBe("Withdraw Clyde Catering's pass? The link they may have stops opening at once.");
      expect(beforeSending(pass({ emailed: emailed({ state, sentAt: null }) }), ZONE)).toBe("The link they may have stops opening as soon as this one goes.");
    }
    expect(beforeSending(pass({ emailed: emailed() }), ZONE)).toBe("The link we sent them stops opening as soon as this one goes.");
    expect(withdrawQuestion(pass({ emailed: emailed({ state: "not_sent", sentAt: null }) }))).toBe("Withdraw Clyde Catering's pass? Its link stops opening at once.");
    expect(withdrawQuestion(pass({ emailed: null }))).toBe("Withdraw Clyde Catering's pass? Its link stops opening at once.");
  });

  it("does not say of a draft twice that it was not sent", () => {
    const draft = pass({ status: "draft", live: false, link: null, createdAt: MADE });
    expect(linkWords(draft, ZONE)).toBe("Not sent: no link made yet.");
    expect(linkWords({ ...draft, emailed: null }, ZONE)).toBe("No link made yet.");
  });
});
