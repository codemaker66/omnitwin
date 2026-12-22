import { describe, expect, it } from "vitest";
import { linkedGroups, personOf, type LinkEdge, type LinkNode, type PersonLinks } from "../services/client-file.js";

// ---------------------------------------------------------------------------
// One person, one file (T-942): which of the records the stored links reached
// are one person. No database: the links are written out here as the walk
// would have read them. The same rule on stored rows, through the route, is
// in client-file-postgres.test.ts.
// ---------------------------------------------------------------------------

const ISLA = "10000000-0000-4000-8000-000000000001";
const TOM = "20000000-0000-4000-8000-000000000002";
const ACCOUNT = "30000000-0000-4000-8000-000000000003";
const ISLA_ENQUIRY = "40000000-0000-4000-8000-000000000004";
const TOM_ENQUIRY = "50000000-0000-4000-8000-000000000005";
const UNNAMED_ENQUIRY = "60000000-0000-4000-8000-000000000006";

/** The venue's decision that two people are two, as the walk hands it on. */
function keptApart(a: string, b: string): Set<string> {
  return new Set([a < b ? `${a}:${b}` : `${b}:${a}`]);
}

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
  it("leaves an account two kept-apart people both enquired from, and what only it reached, with neither of them, whichever link is read first", () => {
    for (const sent of ORDERS) {
      const edges = [...sent, ...FILED];
      expect(inOrder(linkedGroups(NODES, edges, keptApart(ISLA, TOM)))).toEqual([
        [`contact:${ISLA}`, `enquiry:${ISLA_ENQUIRY}`],
        [`contact:${TOM}`, `enquiry:${TOM_ENQUIRY}`],
        [`enquiry:${UNNAMED_ENQUIRY}`],
        [`user:${ACCOUNT}`],
      ]);

      // The links each file is gathered from: a person's hold no account and
      // the one enquiry filed under them; the account's hold neither person
      // and none of their enquiries.
      const links: PersonLinks = {
        contacts: new Set([ISLA, TOM]),
        users: new Set([ACCOUNT]),
        leads: new Map(),
        enquiries: new Set([ISLA_ENQUIRY, TOM_ENQUIRY, UNNAMED_ENQUIRY]),
        edges,
        keptApart: keptApart(ISLA, TOM),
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
      expect([...accounts.enquiries]).toEqual([]);
    }
  });

  it("still reads two people the venue has not kept apart, who enquire from one account, as one person", () => {
    for (const sent of ORDERS) {
      expect(inOrder(linkedGroups(NODES, [...sent, ...FILED]))).toEqual([[...NODES].sort()]);
    }
  });

  it("keeps an account with the one person its enquiries are filed under, though someone kept apart from them came from one of those enquiries", () => {
    // Isla's enquiry, sent from her own account; the office made Tom's record
    // from it, and keeps the two apart. The link not taken is Tom's to the
    // enquiry: the account is at neither end of it, and stays Isla's.
    const nodes: LinkNode[] = [`contact:${ISLA}`, `contact:${TOM}`, `user:${ACCOUNT}`, `enquiry:${ISLA_ENQUIRY}`];
    const edges: LinkEdge[] = [
      sentBy(ISLA_ENQUIRY),
      [`enquiry:${ISLA_ENQUIRY}`, `contact:${TOM}`, "person-source"],
      [`enquiry:${ISLA_ENQUIRY}`, `contact:${ISLA}`, "enquiry-person"],
    ];
    expect(inOrder(linkedGroups(nodes, edges, keptApart(ISLA, TOM)))).toEqual([
      [`contact:${ISLA}`, `enquiry:${ISLA_ENQUIRY}`, `user:${ACCOUNT}`],
      [`contact:${TOM}`],
    ]);
  });
});
