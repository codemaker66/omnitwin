import { describe, expect, it } from "vitest";
import type { ClientPayTo } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { changedFields, payToRefusedWords, readFields, samePayTo, startOf, toldElsewhere } from "../pay-to-form.js";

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

  it("says elsewhere that the numbers were not kept, and nothing of what is still there", () => {
    const words = payToRefusedWords(new ApiError(429, "", "RATE_LIMITED"), RIVERBANK);
    expect(words).toContain("What you typed is still here.");
    expect(toldElsewhere(words, RIVERBANK)).toMatch(/^The venue's bank details: .* save again\. The two numbers you typed were not kept\.$/u);
    expect(toldElsewhere(words, null)).toMatch(/save again\.$/u);
  });
});
