import { describe, expect, it } from "vitest";
import { givenOnEnquiries, linkedGroups, personOf, type LinkEdge, type LinkNode, type PersonLinks } from "../services/client-file.js";

// ---------------------------------------------------------------------------
// One person, one file (T-942): which of the records the stored links reached
// are one person. No database: the links are written out here as the walk
// would have read them. The same rule on stored rows, through the route, is
// in client-file-postgres.test.ts.
//
// Isla and Tom are two People Book people. Nobody has merged them, and nobody
// has marked them as two either: the state of every pair nobody has looked at.
// ---------------------------------------------------------------------------

const ISLA = "10000000-0000-4000-8000-000000000001";
const TOM = "20000000-0000-4000-8000-000000000002";
const ACCOUNT = "30000000-0000-4000-8000-000000000003";
const ISLA_ENQUIRY = "40000000-0000-4000-8000-000000000004";
const TOM_ENQUIRY = "50000000-0000-4000-8000-000000000005";
const UNNAMED_ENQUIRY = "60000000-0000-4000-8000-000000000006";
const LEAD = "70000000-0000-4000-8000-000000000007";
const OTHER_ACCOUNT = "80000000-0000-4000-8000-000000000008";

function inOrder(groups: readonly (readonly LinkNode[])[]): string[][] {
  return groups.map((group) => [...group].sort()).sort((a, b) => a.join().localeCompare(b.join()));
}

const NODES: LinkNode[] = [
  `contact:${ISLA}`, `contact:${TOM}`, `user:${ACCOUNT}`,
  `enquiry:${ISLA_ENQUIRY}`, `enquiry:${TOM_ENQUIRY}`, `enquiry:${UNNAMED_ENQUIRY}`,
];
/** Each enquiry filed under its own person; the third names nobody. */
const FILED: LinkEdge[] = [
  [`enquiry:${ISLA_ENQUIRY}`, `contact:${ISLA}`, "enquiry-person"],
  [`enquiry:${TOM_ENQUIRY}`, `contact:${TOM}`, "enquiry-person"],
];
/** All three sent from the one account, in every order its three links can be read. */
const sentBy = (enquiryId: string): LinkEdge => [`enquiry:${enquiryId}`, `user:${ACCOUNT}`, "enquiry-user"];
const ISLAS = sentBy(ISLA_ENQUIRY);
const TOMS = sentBy(TOM_ENQUIRY);
const NOBODYS = sentBy(UNNAMED_ENQUIRY);
const ORDERS: readonly (readonly LinkEdge[])[] = [
  [ISLAS, TOMS, NOBODYS], [ISLAS, NOBODYS, TOMS], [TOMS, ISLAS, NOBODYS],
  [TOMS, NOBODYS, ISLAS], [NOBODYS, ISLAS, TOMS], [NOBODYS, TOMS, ISLAS],
];

describe("the people the stored links make", () => {
  it("leaves an account two people both enquired from, and what only it reached, with neither of them, whichever link is read first", () => {
    for (const sent of ORDERS) {
      const edges = [...sent, ...FILED];
      expect(inOrder(linkedGroups(NODES, edges))).toEqual([
        [`contact:${ISLA}`, `enquiry:${ISLA_ENQUIRY}`],
        [`contact:${TOM}`, `enquiry:${TOM_ENQUIRY}`],
        [`enquiry:${UNNAMED_ENQUIRY}`],
        [`user:${ACCOUNT}`],
      ]);

      // The links each file is gathered from: a person's hold no account and
      // the one enquiry filed under them; the account's hold neither person
      // and none of their enquiries, only the one it sent that names nobody.
      const links: PersonLinks = {
        contacts: new Set([ISLA, TOM]),
        users: new Set([ACCOUNT]),
        leads: new Map(),
        enquiries: new Set([ISLA_ENQUIRY, TOM_ENQUIRY, UNNAMED_ENQUIRY]),
        edges,
        complete: true,
      };
      for (const [person, enquiry] of [[ISLA, ISLA_ENQUIRY], [TOM, TOM_ENQUIRY]] as const) {
        const theirs = personOf(links, { kind: "contact", id: person });
        expect([...theirs.contacts]).toEqual([person]);
        expect([...theirs.users]).toEqual([]);
        expect([...theirs.enquiries]).toEqual([enquiry]);
      }
      const accounts = personOf(links, { kind: "user", id: ACCOUNT });
      expect([...accounts.users]).toEqual([ACCOUNT]);
      expect([...accounts.contacts]).toEqual([]);
      expect([...accounts.enquiries]).toEqual([UNNAMED_ENQUIRY]);
      expect(accounts.edges).toEqual([NOBODYS]);
    }
  });

  it("gives a shared account's file only the enquiries it sent itself that stand in nobody else's file", () => {
    // The account's third enquiry was sent from an address a guest lead stands
    // for: that enquiry is in the lead's file. A second account enquired from
    // nowhere near either person.
    const elsewhere = "90000000-0000-4000-8000-000000000009";
    const links: PersonLinks = {
      contacts: new Set([ISLA, TOM]),
      users: new Set([ACCOUNT, OTHER_ACCOUNT]),
      leads: new Map([[LEAD, "household@file.invalid"]]),
      enquiries: new Set([ISLA_ENQUIRY, TOM_ENQUIRY, UNNAMED_ENQUIRY, elsewhere]),
      edges: [
        ISLAS, TOMS, NOBODYS, ...FILED,
        [`enquiry:${UNNAMED_ENQUIRY}`, `lead:${LEAD}`, "enquiry-lead"],
        [`enquiry:${elsewhere}`, `user:${OTHER_ACCOUNT}`, "enquiry-user"],
      ],
      complete: true,
    };
    expect([...personOf(links, { kind: "user", id: ACCOUNT }).enquiries]).toEqual([]);
    expect([...personOf(links, { kind: "lead", id: LEAD }).enquiries]).toEqual([UNNAMED_ENQUIRY]);
    expect([...personOf(links, { kind: "user", id: OTHER_ACCOUNT }).enquiries]).toEqual([elsewhere]);
    // Opened from a person, the enquiry that names nobody is still not theirs.
    for (const id of [ISLA, TOM]) {
      expect([...personOf(links, { kind: "contact", id }).enquiries]).not.toContain(UNNAMED_ENQUIRY);
    }
  });

  it("keeps an account, and the enquiry it sent that names nobody, with the one person its other enquiries are filed under", () => {
    // Tom's enquiry was not sent from the account: only Isla's and the one
    // naming nobody were. The account is one person's, and so is what it reached.
    for (const sent of [[ISLAS, NOBODYS], [NOBODYS, ISLAS]]) {
      expect(inOrder(linkedGroups(NODES, [...sent, ...FILED]))).toEqual([
        [`contact:${ISLA}`, `enquiry:${ISLA_ENQUIRY}`, `enquiry:${UNNAMED_ENQUIRY}`, `user:${ACCOUNT}`],
        [`contact:${TOM}`, `enquiry:${TOM_ENQUIRY}`],
      ]);
    }
  });

  it("keeps an account with the one person its enquiries are filed under, though another person's record was made from one of those enquiries", () => {
    // Isla's enquiry, sent from her own account; the office made Tom's record
    // from it. The link not taken is Tom's to the enquiry: the account is at
    // neither end of it, and stays Isla's.
    const nodes: LinkNode[] = [`contact:${ISLA}`, `contact:${TOM}`, `user:${ACCOUNT}`, `enquiry:${ISLA_ENQUIRY}`];
    const edges: LinkEdge[] = [
      sentBy(ISLA_ENQUIRY),
      [`enquiry:${ISLA_ENQUIRY}`, `contact:${TOM}`, "person-source"],
      [`enquiry:${ISLA_ENQUIRY}`, `contact:${ISLA}`, "enquiry-person"],
    ];
    expect(inOrder(linkedGroups(nodes, edges))).toEqual([
      [`contact:${ISLA}`, `enquiry:${ISLA_ENQUIRY}`, `user:${ACCOUNT}`],
      [`contact:${TOM}`],
    ]);
  });
});

describe("what a person's own enquiries say of how to reach them", () => {
  it("gives every address and number on them, in the order the enquiries come", () => {
    expect(givenOnEnquiries([
      { email: "rhona@new.invalid", phone: "07700 900222", othersAddress: null },
      { email: "rhona@old.invalid", phone: null, othersAddress: null },
      { email: "rhona@old.invalid", phone: "07700 900111", othersAddress: null },
    ])).toEqual({
      emails: ["rhona@new.invalid", "rhona@old.invalid", "rhona@old.invalid"],
      phones: ["07700 900222", "07700 900111"],
    });
  });

  it("leaves out the address of an account that is not theirs, however it is written, and keeps one they gave instead", () => {
    expect(givenOnEnquiries([
      { email: "Household@file.invalid ", phone: null, othersAddress: "household@file.invalid" },
      { email: "isla@file.invalid", phone: null, othersAddress: "household@file.invalid" },
    ])).toEqual({ emails: ["isla@file.invalid"], phones: [] });
  });
});
