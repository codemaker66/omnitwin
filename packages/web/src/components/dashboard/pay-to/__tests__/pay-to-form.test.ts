import { describe, expect, it } from "vitest";
import type { ClientPayTo, VenuePayTo } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { changedFields, changedSinceWords, clientsToldWords, differsWords, emailsWords, momentWithYear, payToRefusedWords, readFields, samePayTo, startOf, toldElsewhere } from "../pay-to-form.js";

const RIVERBANK: ClientPayTo = { accountName: "Riverbank Rooms Ltd", sortCode: "123456", accountNumber: "12345678" };

describe("the bank details' form", () => {
  it("starts from what stands, as it is shown, and else from the name on the venue's bills", () => {
    expect(startOf(RIVERBANK, "Another Ltd")).toEqual({ ...RIVERBANK, sortCode: "12-34-56" });
    expect(startOf(null, "Riverbank Rooms Ltd")).toEqual({ accountName: "Riverbank Rooms Ltd", sortCode: "", accountNumber: "" });
    expect(startOf(null, null).accountName).toBe("");
  });

  it("counts as changed only what somebody typed over", () => {
    const start = startOf(RIVERBANK, null);
    expect(changedFields({}, start)).toEqual([]);
    expect(changedFields({ sortCode: "12-34-56", accountNumber: "" }, start)).toEqual(["accountNumber"]);
  });

  it("reads the numbers however they are spaced, and says of each field what is wrong with it", () => {
    expect(readFields({ accountName: "Riverbank Rooms Ltd", sortCode: "12–34–56", accountNumber: " 1234 5678 " })).toEqual({ payTo: RIVERBANK, mistakes: {} });
    expect(readFields({ accountName: " ", sortCode: "", accountNumber: "1234567" })).toEqual({ payTo: null, mistakes: {
      accountName: "Give the name on the account.", sortCode: "A sort code is six digits, like 12-34-56.", accountNumber: "An account number is eight digits. Put a nought in front of seven.",
    } });
  });

  it("holds two accounts for the same only where all three are", () => {
    expect([samePayTo(RIVERBANK, { ...RIVERBANK }), samePayTo(null, null)]).toEqual([true, true]);
    for (const other of [null, { ...RIVERBANK, accountName: "B" }, { ...RIVERBANK, sortCode: "123457" }, { ...RIVERBANK, accountNumber: "12345679" }]) expect(samePayTo(RIVERBANK, other)).toBe(false);
  });

  it("says in words what is different from the account that stands", () => {
    expect(differsWords({ ...RIVERBANK, accountNumber: "87654321" }, RIVERBANK)).toBe("Only the account number is different.");
    expect(differsWords({ ...RIVERBANK, sortCode: "654321", accountNumber: "87654321" }, RIVERBANK)).toBe("The sort code and the account number are different.");
    expect(differsWords({ accountName: "Riverbank Events Ltd", sortCode: "654321", accountNumber: "87654321" }, RIVERBANK)).toBe("All three are different.");
    expect(differsWords({ ...RIVERBANK }, RIVERBANK)).toBe("They are the same.");
  });

  it("names whom the email about a change did not reach, as far as is known, and says nothing where it went to everybody", () => {
    const [notSent, going, unknown] = [["Moira Bell"], ["Isla Admin"], ["Rory Kerr", "Una Hay"]];
    expect(emailsWords(undefined)).toBeNull();
    expect(emailsWords({ notSent: [], going: [], unknown: [] })).toBeNull();
    expect(emailsWords({ notSent, going: [], unknown: [] })).toBe("The email about this change did not go to Moira Bell. Tell them yourself.");
    expect(emailsWords({ notSent: [], going, unknown: [] })).toBe("The email about this change was still on its way to Isla Admin when this was last read.");
    expect(emailsWords({ notSent, going, unknown })).toBe("The email about this change did not go to Moira Bell. Nobody can tell whether the email about this change went to Rory Kerr and Una Hay. Tell them yourself. The email about this change was still on its way to Isla Admin when this was last read.");
  });

  it("says of the reader's own email that it did not go, and asks nobody to tell themself", () => {
    expect(emailsWords({ notSent: ["you"], going: [], unknown: [] })).toBe("The email about this change did not go to you.");
    expect(emailsWords({ notSent: ["Moira Bell", "you"], going: [], unknown: [] })).toBe("The email about this change did not go to Moira Bell and you. Tell them yourself.");
    expect(emailsWords({ notSent: ["you"], going: [], unknown: ["Moira Bell"] })).toBe("The email about this change did not go to you. Nobody can tell whether the email about this change went to Moira Bell. Tell them yourself.");
  });

  it("says how clients come to know of it, and whom to ring where the account itself is another one", () => {
    const page = "Your clients are not written to about it. Their page shows the new details, and since what day they have been there.";
    expect(clientsToldWords({ ...RIVERBANK, accountNumber: "87654321" }, RIVERBANK, true)).toBe(`${page} Ring anybody who has paid into the other account.`);
    expect(clientsToldWords({ ...RIVERBANK, sortCode: "654321" }, RIVERBANK, true)).toBe(`${page} Ring anybody who has paid into the other account.`);
    expect(clientsToldWords({ ...RIVERBANK, accountName: "Riverbank Rooms Limited" }, RIVERBANK, true)).toBe(page);
    // A wrong account is often taken away first and the right one given after: whoever paid into it is to be rung all the same.
    const seen = "Your clients are not written to about it: a client sees it on their page.";
    expect(clientsToldWords(RIVERBANK, null, false)).toBe(seen);
    expect(clientsToldWords(RIVERBANK, null, true)).toBe(`${seen} Ring anybody who has paid into an account that stood here before, or noted one.`);
    expect(clientsToldWords(null, RIVERBANK, true)).toBe(`${seen} Ring anybody who has paid into it or noted it.`);
  });

  it("says who changed them since and when, as far as is known, and names the year of what is kept", () => {
    const standing: VenuePayTo = { payTo: RIVERBANK, revision: 2, updatedAt: "2026-10-27T14:05:00.000Z", updatedBy: "Moira Bell", testVenue: false };
    const day = Date.parse("2026-10-27T15:00:00.000Z");
    expect(changedSinceWords(standing, day)).toBe("The bank details were changed by Moira Bell at 14:05, after you began. Nothing is saved over them before you have chosen.");
    expect(changedSinceWords({ ...standing, updatedAt: null, updatedBy: null }, day)).toBe("The bank details were changed, after you began. Nothing is saved over them before you have chosen.");
    expect(momentWithYear("2026-10-27T14:05:00.000Z")).toBe("Tue 27 Oct 2026, 14:05");
  });

  it("says elsewhere that the numbers were not kept, and nothing of what is still there", () => {
    const words = payToRefusedWords(new ApiError(429, "", "RATE_LIMITED"), RIVERBANK);
    expect(words).toContain("What you typed is still here.");
    expect(toldElsewhere(words, RIVERBANK)).toMatch(/^The venue's bank details: .* save again\. The two numbers you typed were not kept\.$/u);
    expect(toldElsewhere(words, null)).toMatch(/save again\.$/u);
  });
});
