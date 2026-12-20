import { describe, expect, it } from "vitest";
import type { ContactProfile } from "../../../../api/clients.js";
import {
  clientRefFromSearchValue, clientRefToSearchValue, contactFacts, contactTimeline, dealStageWords, groupResults, initials, proposalStatusWords, sameClient,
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

// Release audit dash-commercial-7: the timeline named the current version as
// the one sent, though a version can be saved after a send (changes asked for).
describe("a contact's timeline", () => {
  function sent(proposal: { currentVersion: number; sentVersion: number | null }): ContactProfile {
    return {
      contact: {
        id: ID, venueId: "venue", name: "Ailsa Henderson", email: null, phone: null, roleLabel: null,
        sourceEnquiryId: null, createdAt: "2026-01-01T00:00:00.000Z", account: null,
      },
      deals: [],
      proposals: [{
        id: "proposal-1", opportunityId: null, title: "Wedding proposal", status: "changes_requested",
        sentAt: "2026-10-10T09:00:00.000Z", ...proposal,
      }],
    };
  }

  it("names the version that was sent, not one saved since", () => {
    expect(contactTimeline(sent({ currentVersion: 3, sentVersion: 2 }))[0]?.sentence).toBe("Wedding proposal sent (version 2).");
  });

  it("names no version when it is not known which was sent", () => {
    expect(contactTimeline(sent({ currentVersion: 3, sentVersion: null }))[0]?.sentence).toBe("Wedding proposal sent.");
  });
});

describe("a contact's lifetime", () => {
  function profile(deals: { stage: string; value: number; currency?: string; won?: boolean }[]): ContactProfile {
    return {
      contact: {
        id: ID, venueId: "venue", name: "Ailsa Henderson", email: "ailsa@example.test", phone: null, roleLabel: null,
        sourceEnquiryId: null, createdAt: "2026-01-01T00:00:00.000Z", account: null,
      },
      deals: deals.map((deal, index) => ({
        id: `deal-${String(index)}`, title: `Deal ${String(index)}`, stage: deal.stage, preferredDate: null, guestCount: null,
        estimatedValueMinor: deal.value, currency: deal.currency ?? "GBP", updatedAt: "2026-01-02T00:00:00.000Z",
        ...(deal.won === undefined ? {} : { won: deal.won }),
      })),
      proposals: [],
    };
  }

  it("adds up only what was won", () => {
    expect(contactFacts(profile([{ stage: "won", value: 1_000_000 }, { stage: "won", value: 250_000 }, { stage: "negotiation", value: 9_000_000 }])))
      .toEqual([
        { value: "3", label: "deals" },
        { value: "0", label: "proposals" },
        { value: "£12,500.00", label: "won" },
      ]);
  });

  it("keeps a won deal in the won figure once it is archived, and leaves out an archived deal that was not won", () => {
    // The API says which deals were won, archived or not.
    expect(contactFacts(profile([
      { stage: "archived", value: 400_000, won: true },
      { stage: "archived", value: 50_000, won: false },
      { stage: "won", value: 100_000, won: true },
    ]))[2]).toEqual({ value: "£5,000.00", label: "won" });
    expect(contactFacts(profile([{ stage: "archived", value: 400_000, won: true }]))[2]).toEqual({ value: "£4,000.00", label: "won" });
    // An API from before it says only the stage.
    expect(contactFacts(profile([{ stage: "archived", value: 400_000 }, { stage: "won", value: 100_000 }]))[2])
      .toEqual({ value: "£1,000.00", label: "won" });
  });

  it("says none yet rather than £0, and never adds two currencies together", () => {
    expect(contactFacts(profile([{ stage: "lost", value: 500_000 }]))[2]).toEqual({ value: "None yet", label: "won", tone: "muted" });
    expect(contactFacts(profile([
      { stage: "won", value: 100_000 }, { stage: "won", value: 900_000, currency: "EUR" }, { stage: "won", value: 50_000 },
    ]))[2]).toEqual({ value: "£1,500.00 + €9,000.00", label: "won" });
  });
});
