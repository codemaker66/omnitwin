import { describe, expect, it } from "vitest";
import type { RecentEnquiry, SearchResults } from "../../../../api/clients.js";
import {
  clientRefFromSearchValue, clientRefToSearchValue, dealStageWords, groupResults, groupStartingPoints, initials, proposalStatusWords, rowLabel,
  sameClient, standsFor,
} from "../clients-desk-format.js";

const ID = "00000000-0000-4000-8000-00000000A001";

describe("a person with no email", () => {
  it("lists a person with no email under their organisation alone", () => {
    const groups = groupResults({
      users: [], guestLeads: [], configurations: [], accounts: [], deals: [], proposals: [],
      contacts: [{ id: ID, name: "Ailsa Henderson", email: null, phone: null, accountName: "Henderson Family" }],
    });
    expect(groups[0]?.rows[0]).toMatchObject({ kind: "contact", title: "Ailsa Henderson", detail: "Henderson Family" });
  });
});

// T-1024: an enquiry a colleague wrote down from a call can hold no address.
describe("an enquiry somebody rang in", () => {
  const details = (enquiry: Partial<RecentEnquiry>): { title: string; detail: string } | undefined => {
    const [group] = groupStartingPoints([], [{
      id: ID, state: "submitted", name: "Struan Kerr", email: null, guestEmail: null, guestPhone: "07700 900123", guestName: "Struan Kerr",
      userId: null, eventType: "wedding", preferredDate: null, createdAt: "2026-12-23T10:00:00.000Z", leadId: null, ...enquiry,
    }]);
    const row = group?.rows[0];
    return row === undefined ? undefined : { title: row.title, detail: row.detail };
  };

  it("lists the number they are reached on, where an address would stand", () => {
    expect(details({})).toEqual({ title: "Struan Kerr", detail: "Wedding · 07700 900123" });
    expect(details({ email: "struan@example.test" })).toEqual({ title: "Struan Kerr", detail: "Wedding · struan@example.test" });
  });

  it("says the number once for a caller who gave no name", () => {
    expect(details({ name: "07700 900123", guestName: null })).toEqual({ title: "07700 900123", detail: "Wedding" });
  });
});

// One human can stand as a People Book person, a signed-in account and a guest
// who enquired. The API joins them (T-942) and the desk lists them once.
describe("one row for one human", () => {
  const PERSON = "00000000-0000-4000-8000-00000000b001";
  const ACCOUNT = "00000000-0000-4000-8000-00000000b002";
  const LEAD = "00000000-0000-4000-8000-00000000b003";
  const STRANGER = "00000000-0000-4000-8000-00000000b004";
  const JOINED: SearchResults = {
    contacts: [{ id: PERSON, name: "Ailsa Henderson", email: "ailsa@example.test", phone: null, accountName: "Henderson Family" }],
    users: [{ id: ACCOUNT, displayName: "Ailsa Reid", organizationName: null, email: "ailsa@example.test", phone: null, configurationCount: 1, enquiryCount: 2 }],
    guestLeads: [
      { id: LEAD, email: "ailsa.work@example.test", phone: null, name: "Ailsa Henderson", enquiryCount: 1, convertedToUserId: ACCOUNT },
      { id: STRANGER, email: "other.ailsa@example.test", phone: "0141 555 0177", name: "Ailsa Henderson", enquiryCount: 1, convertedToUserId: null },
    ],
    configurations: [], deals: [], proposals: [],
    accounts: [{ id: ID, name: "Henderson Family", accountType: "individual", primaryContactId: PERSON }],
    people: [
      { ref: { kind: "contact", id: PERSON }, name: "Ailsa Henderson", email: "ailsa@example.test", phone: null, rank: 1,
        records: [{ kind: "contact", id: PERSON }, { kind: "user", id: ACCOUNT }, { kind: "lead", id: LEAD }] },
      { ref: { kind: "lead", id: STRANGER }, name: "Ailsa Henderson", email: null, phone: "0141 555 0177", rank: 1,
        records: [{ kind: "lead", id: STRANGER }] },
    ],
    peopleComplete: true,
  };

  it("lists each human once, whichever of their records the words matched, and leaves the other groups as they were", () => {
    const groups = groupResults(JOINED);
    expect(groups.map((group) => [group.key, group.rows.length])).toEqual([["people", 2], ["organisations", 1]]);
    expect(groups[0]?.rows[0]).toMatchObject({
      key: `contact:${PERSON}`, kind: "person", title: "Ailsa Henderson", ref: { kind: "contact", id: PERSON },
      // The words could have found her under her other name: the row says so.
      detail: "Henderson Family · ailsa@example.test · also recorded as Ailsa Reid",
    });
    // Someone else of the same name keeps a row of their own, told apart by how to reach them.
    expect(groups[0]?.rows[1]).toMatchObject({ key: `lead:${STRANGER}`, title: "Ailsa Henderson", detail: "0141 555 0177" });
    expect(groups[0]?.rows.map(rowLabel)[0]).toBe("Ailsa Henderson, client, Henderson Family · ailsa@example.test · also recorded as Ailsa Reid");
  });

  it("names a person with no name by how to reach them, said once", () => {
    const [group] = groupResults({ ...JOINED, contacts: [], users: [], guestLeads: [], people: [
      { ref: { kind: "lead", id: LEAD }, name: null, email: "someone@example.test", phone: null, rank: 1, records: [{ kind: "lead", id: LEAD }] },
    ] });
    expect(group?.rows[0]).toMatchObject({ title: "someone@example.test", detail: "" });
  });

  it("knows the row that stands for a client, whichever of their records is open", () => {
    const [her, them] = groupResults(JOINED)[0]?.rows ?? [];
    if (her === undefined || them === undefined) throw new Error("Two people");
    for (const open of [{ kind: "contact", id: PERSON }, { kind: "user", id: ACCOUNT }, { kind: "lead", id: LEAD }] as const) {
      expect(standsFor(her, open), open.kind).toBe(true);
      expect(standsFor(them, open), open.kind).toBe(false);
    }
    expect(standsFor(her, null)).toBe(false);
  });

  it("lists the records by kind for an API from before it joined them", () => {
    const { people: _people, peopleComplete: _complete, ...before } = JOINED;
    expect(groupResults(before)[0]?.rows.map((row) => row.kind)).toEqual(["contact", "user", "lead", "lead"]);
  });
});

describe("the client in the address", () => {
  it("reads ?client=kind:uuid, and nothing else", () => {
    expect(clientRefFromSearchValue(`contact:${ID}`)).toEqual({ kind: "contact", id: ID.toLowerCase() });
    expect(clientRefFromSearchValue(` lead:${ID} `)).toEqual({ kind: "lead", id: ID.toLowerCase() });
    for (const value of [null, "", ID, `deal:${ID}`, "user:not-a-uuid", `user:${ID}:extra`, `USER:${ID}`]) {
      expect(clientRefFromSearchValue(value), String(value)).toBeNull();
    }
  });

  it("writes back what it reads", () => {
    const ref = { kind: "user", id: ID.toLowerCase() } as const;
    expect(clientRefFromSearchValue(clientRefToSearchValue(ref))).toEqual(ref);
    expect(sameClient(ref, { kind: "user", id: ID.toLowerCase() })).toBe(true);
    expect(sameClient(ref, { kind: "lead", id: ID.toLowerCase() })).toBe(false);
    expect(sameClient(ref, null)).toBe(false);
  });
});

describe("initials", () => {
  it("takes the first and last names' letters, or an email's first", () => {
    expect(initials("Ailsa Henderson")).toBe("AH");
    expect(initials("Mary Anne O'Neill")).toBe("MO");
    expect(initials("kirsty@example.test")).toBe("K");
    expect(initials("Éilis Ní Bhriain")).toBe("ÉB");
    expect(initials("—")).toBe("·");
  });
});

describe("words", () => {
  it("names stages and statuses in the venue's words, never the schema's", () => {
    expect(dealStageWords("proposal_sent")).toBe("Proposal sent");
    expect(dealStageWords("something_new")).toBe("In the pipeline");
    expect(proposalStatusWords("changes_requested")).toBe("Changes asked for");
    expect(proposalStatusWords("something_new")).toBe("Proposal");
  });
});
