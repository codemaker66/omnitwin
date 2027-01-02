import { describe, expect, it } from "vitest";
import { ACCOUNT_NAME_MAX, ClientPayToSchema, EarlierPayToSchema, SaveVenuePayToSchema, VenuePayToSchema, sortCodeWords, type SaveVenuePayTo } from "../pay-to.js";
import { ClientPaymentsSchema } from "../payments.js";

// ---------------------------------------------------------------------------
// Where a venue's clients pay by bank transfer, as it is saved and read
// (T-NNN): what somebody types or pastes, what is kept of it, and what is
// refused in the words said at the field. Every account here is made up.
// ---------------------------------------------------------------------------

const DETAILS: SaveVenuePayTo = { accountName: "Riverbank Rooms Ltd", sortCode: "12-34-56", accountNumber: "12345678", revision: 3 };
const kept = (over: Partial<SaveVenuePayTo>) => SaveVenuePayToSchema.parse({ ...DETAILS, ...over });
/** Each refusal as "field: words". */
const refused = (over: object): readonly string[] => {
  const read = SaveVenuePayToSchema.safeParse({ ...DETAILS, ...over });
  return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join(".")}: ${message}`);
};
const SORT_CODE = "sortCode: A sort code is six digits, like 12-34-56.";
const NUMBER = "accountNumber: An account number is eight digits. Put a nought in front of seven.";
const NAME = "accountName: Give the name on the account.";

describe("the venue's bank details, as they are saved", () => {
  it.each(["12-34-56", "123456", "12 34 56", " 12\u00a034\u00a056 ", "12\u201334\u201356", "12\u201134\u201156", "\u200e12-34-56\u200b"])("take a sort code written %j", (sortCode) => {
    expect(kept({ sortCode })).toMatchObject({ sortCode: "123456" });
  });

  it.each(["12345678", "1234 5678", " 1234-5678\t"])("take an account number written %j", (accountNumber) => {
    expect(kept({ accountNumber })).toMatchObject({ accountNumber: "12345678" });
  });

  it("keep a nought in front, and the name in one line without the space around it", () => {
    expect(kept({ sortCode: "00-34-56", accountNumber: "01234567", accountName: "  Riverbank\u00a0Rooms \n Ltd " }))
      .toEqual({ accountName: "Riverbank Rooms Ltd", sortCode: "003456", accountNumber: "01234567", revision: 3 });
  });

  it.each(["", "  ", "12-34-5", "12-34-567", "12-34-5a", "١٢٣٤٥٦", "12.34.56", "+123456"])("refuse %j for a sort code, in words", (sortCode) => {
    expect(refused({ sortCode })).toEqual([SORT_CODE]);
  });

  it.each(["", "1234567", "123456789", "1234567a", "١٢٣٤٥٦٧٨", "GB12345678"])("refuse %j for an account number, and never fill one up", (accountNumber) => {
    expect(refused({ accountNumber })).toEqual([NUMBER]);
  });

  it("refuse no name, one too long, and one that cannot be stored", () => {
    expect(refused({ accountName: " \u00a0 " })).toEqual([NAME]);
    expect(refused({ accountName: "x".repeat(ACCOUNT_NAME_MAX) })).toEqual([]);
    expect(refused({ accountName: "x".repeat(ACCOUNT_NAME_MAX + 1) })).toEqual([`accountName: The name can have ${String(ACCOUNT_NAME_MAX)} characters at most.`]);
    expect(refused({ accountName: "Riverbank\u0000" })).toHaveLength(1);
  });

  it.each(["\u200b", "\u2060\u200d", "\u00ad", "\u3164", "\u2800", "\ufe0f", " \u200e\u00a0 ", "\u{e0041}"])("refuse %j for a name: nothing of it can be seen", (accountName) => {
    expect(refused({ accountName })).toEqual([NAME]);
  });

  it.each(["Ł", "東京", "7", "A\u200bB", "&"])("take %j for a name", (accountName) => {
    expect(refused({ accountName })).toEqual([]);
  });

  it("are whole or not there: three nulls take them away, three empty fields do not", () => {
    expect(kept({ accountName: null, sortCode: null, accountNumber: null })).toEqual({ accountName: null, sortCode: null, accountNumber: null, revision: 3 });
    expect(refused({ accountName: null })).toEqual([NAME]);
    expect(refused({ sortCode: null, accountNumber: null })).toEqual([SORT_CODE, NUMBER]);
    expect(refused({ accountName: "", sortCode: "", accountNumber: "" })).toEqual([NAME, SORT_CODE, NUMBER]);
  });

  it("say what they were begun from, and nothing that there is no field for", () => {
    expect(refused({ revision: undefined })).toHaveLength(1);
    expect(refused({ revision: -1 })).toHaveLength(1);
    expect(refused({ iban: "made up" })).toHaveLength(1);
  });

  it("are refused without a word of what was sent", () => {
    const sent = { accountName: "x".repeat(200), sortCode: "12-34-5", accountNumber: "1234567", revision: 0 };
    const read = SaveVenuePayToSchema.safeParse(sent);
    expect(read.success).toBe(false);
    const said = JSON.stringify(read.error?.issues);
    for (const one of ['"12-34-5"', "12345", "1234567", "xxxx"]) expect(said).not.toContain(one);
  });
});

describe("the venue's bank details, as they are read", () => {
  const PAY_TO = { accountName: "Riverbank Rooms Ltd", sortCode: "123456", accountNumber: "12345678" };

  it("show a sort code in its three pairs", () => {
    expect(sortCodeWords("123456")).toBe("12-34-56");
    expect(sortCodeWords("001200")).toBe("00-12-00");
  });

  it("reach nobody in part, or in another form than a bank's", () => {
    expect(ClientPayToSchema.safeParse(PAY_TO).success).toBe(true);
    for (const over of [{ sortCode: "12-34-56" }, { sortCode: "" }, { accountNumber: "1234567" }, { accountNumber: null }, { accountName: "" }]) {
      expect(ClientPayToSchema.safeParse({ ...PAY_TO, ...over }).success).toBe(false);
    }
    const read = { revision: 1, updatedAt: "2026-10-27T14:05:00.000Z", updatedBy: "Isla Admin", testVenue: false };
    expect(VenuePayToSchema.safeParse({ ...read, payTo: PAY_TO }).success).toBe(true);
    expect(VenuePayToSchema.safeParse({ ...read, payTo: null }).success).toBe(true);
    expect(VenuePayToSchema.safeParse({ ...read, payTo: { ...PAY_TO, sortCode: null } }).success).toBe(false);
  });

  it("say whom the email about a change did not reach only where the API does", () => {
    const read = { payTo: PAY_TO, revision: 2, updatedAt: "2026-10-27T14:05:00.000Z", updatedBy: "Isla Admin", testVenue: false };
    expect("emails" in VenuePayToSchema.parse(read)).toBe(false);
    const emails = { notSent: ["Moira Bell"], going: [], unknown: [] };
    expect(VenuePayToSchema.parse({ ...read, emails }).emails).toEqual(emails);
    expect(VenuePayToSchema.safeParse({ ...read, emails: { notSent: [] } }).success).toBe(false);
  });

  it("are kept from when to when, whole or none, with who set them", () => {
    const one = { revision: 1, payTo: PAY_TO, from: "2026-10-27T14:05:00.000Z", until: "2026-11-02T09:00:00.000Z", changedBy: "Isla Admin" };
    expect(EarlierPayToSchema.parse({ earlier: [{ ...one, revision: 2, payTo: null }, one], more: false }).earlier.map(({ payTo }) => payTo)).toEqual([null, PAY_TO]);
    for (const over of [{ payTo: { ...PAY_TO, accountNumber: null } }, { until: null }, { revision: 0 }, { changedBy: null }]) {
      expect(EarlierPayToSchema.safeParse({ earlier: [{ ...one, ...over }], more: false }).success).toBe(false);
    }
  });

  it("are in a client's answer only where the venue's API put them", () => {
    const answer = { currency: "GBP", receivedMinor: 0, givenBackMinor: 0, payments: [] };
    expect("payTo" in ClientPaymentsSchema.parse(answer)).toBe(false);
    expect(ClientPaymentsSchema.parse({ ...answer, payTo: PAY_TO }).payTo).toEqual(PAY_TO);
    expect(ClientPaymentsSchema.safeParse({ ...answer, payTo: { ...PAY_TO, accountNumber: "1234" } }).success).toBe(false);
  });
});
