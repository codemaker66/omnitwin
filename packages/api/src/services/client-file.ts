import { and, desc, eq, inArray, isNotNull, isNull, notExists, notInArray, or, sql, type SQL } from "drizzle-orm";
import {
  CLIENT_FILE_ENTRY_KINDS, CLIENT_RECORD_KINDS, deriveBookingState, normaliseEmail, normalisePhone, threadAudienceAdmits,
  type ClientFileFacts, type ClientFileLayout,
} from "@omnitwin/types";
import { z } from "zod";
import type { Database } from "../db/client.js";
import {
  accountMemberships,
  activities,
  bookings,
  clientAccounts,
  configurations,
  contactPoints,
  contacts,
  depositPayments,
  enquiries,
  eventConfigurationLinks,
  events,
  followUpTasks,
  guestLeads,
  layoutVariants,
  opportunities,
  opportunityStatusHistory,
  proposalContractVersions,
  proposalDepositRequests,
  proposalVersions,
  proposals,
  requests,
  spaces,
  threads,
  users,
  venues,
} from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { listsTogether, named } from "../utils/lists-together.js";
import { outerColumn } from "../utils/outer-column.js";
import { canManageCommercial, canManageVenue, canReadDiary } from "../utils/query.js";
import { leadGivenToVenue, OUTER_GUEST_LEAD, userAtVenue, type ClientSearchResults } from "./client-search.js";
import { dealWasWonSql } from "./commercial-pipeline.js";
import { signaturesOn } from "./contract-signatures.js";
import { storedDocument } from "./contracts.js";
import { paymentView, requestView } from "./deposits.js";
import { NOTE_ON, notesOnAny, type NoteThings } from "./note-links.js";
import { movementsOf, recordedPayments } from "./payments/recorded-payments.js";
import { eventsTheyPointAt } from "./people-erasure.js";
import { liveAccount, liveContact, readPersonProfile, type PeopleConn } from "./people-records.js";
import { canSeeRequest } from "./requests.js";

// ---------------------------------------------------------------------------
// One person, one file (T-942).
//
// Three kinds of record stand for one human at a venue: a signed-in user, a
// guest lead (one row per public enquiry email) and a People Book person (a
// contact). They are one person where the records already say so, and only
// there: an enquiry names its user (user_id), its guest's email (guest_email,
// the lead's key) and its People Book person (contact_id); a person names the
// enquiry they came from (source_enquiry_id); a lead names the user it became
// (converted_to_user_id). Names are never joined on, and every enquiry, lead
// and person read is the venue's own (leads by leadGivenToVenue), so another
// venue's record under the same email is never reached. An address two
// people share joins nobody. Two People Book people are one person only when
// the book has merged them: until then they are never one file, whatever
// else links them, and an account both of them enquire from joins neither
// (linkPeople, linkedGroups).
//
// The People Book is the commercial record: a caller who may not read it
// (a hallkeeper) is linked through users, leads and enquiries alone, and no
// person's row reaches them.
//
// The file is the person's whole history at the venue in time order. Each
// entry is shown only to the roles that read that kind of record on its own
// route today, under that route's own conditions; anything else is left out,
// never summarised.
// ---------------------------------------------------------------------------

export const PERSON_KINDS = CLIENT_RECORD_KINDS;
export type PersonKind = (typeof PERSON_KINDS)[number];

export interface PersonRef {
  readonly kind: PersonKind;
  readonly id: string;
}

export type FileActor = Pick<JwtUser, "id" | "name" | "role" | "venueId" | "platformRole">;

/** How far the links are followed, and how many enquiries one walk may
 *  gather, before it stops: far beyond any one human's history. A walk that
 *  stops there says so (PersonLinks.complete). */
const MAX_ROUNDS = 8;
const MAX_ENQUIRIES = 1000;

/** A node of the link graph: `contact:<id>`, `user:<id>`, `lead:<id>` or `enquiry:<id>`. */
export type LinkNode = `${PersonKind | "enquiry"}:${string}`;

/**
 * What a link is, strongest first. An enquiry's own People Book person
 * decides whose it is (as the erasure reads it: an enquiry linked to someone
 * is theirs, whatever its address); then the person it was made from; then
 * the account that sent it; then the account a lead became; then the email
 * address a lead stands for.
 */
export const LINK_PRECEDENCE = ["enquiry-person", "person-source", "enquiry-user", "lead-user", "enquiry-lead"] as const;
export type LinkBy = (typeof LINK_PRECEDENCE)[number];
export type LinkEdge = readonly [LinkNode, LinkNode, LinkBy];

export interface PersonLinks {
  readonly contacts: ReadonlySet<string>;
  readonly users: ReadonlySet<string>;
  /** Lead id to its email. */
  readonly leads: ReadonlyMap<string, string>;
  readonly enquiries: ReadonlySet<string>;
  readonly edges: readonly LinkEdge[];
  /** False when the walk stopped at its limits with links left to follow. */
  readonly complete: boolean;
}

function nodeOf(kind: PersonKind | "enquiry", id: string): LinkNode {
  return `${kind}:${id}`;
}

const EnquiryReached = z.object({ id: z.string(), userId: z.string().nullable(), guestEmail: z.string().nullable(), contactId: z.string().nullable() });
const PersonReached = z.object({ id: z.string(), sourceEnquiryId: z.string().nullable() });
/** A lead, the account it became, and whether that account is the venue's too. */
const LeadReached = z.object({ id: z.string(), email: z.string(), userId: z.string().nullable(), accountHere: z.boolean() });
/** An address as it was written, and as the statement wrote it to look it up in the book. */
const AddressWritten = z.object({ address: z.string(), key: z.string() });
/** The blanks that trim() takes off the ends of a text: PostgreSQL's btrim takes spaces alone unless it is told. */
const BLANKS = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
/** How many live people hold an address, or are filed on the enquiries sent from it, and how many accounts sent those. */
const AddressCount = z.object({ address: z.string(), people: z.number(), accounts: z.number() });

/**
 * Follows the stored links out from the seeds, at one venue, until nothing
 * new is reached. The seeds must already be known to be the venue's (the
 * caller checks). People Book links are followed whoever asks, so a caller
 * who may not read the book still finds every record of the human they may
 * read; which records are shown is the caller's to decide.
 *
 * An email address is a link only while it is one person's. An address two
 * of the venue's live people hold (a couple's shared inbox, which the People
 * Book will not link an enquiry by: people-link.ts), or one the venue's
 * enquiries file under two different people or two different accounts, joins
 * nobody: neither the lead that stands for it nor its other enquiries are
 * reached by it. An enquiry from it that names nobody (no account sent it,
 * and no live person is filed on it or was made from it) is in no other file,
 * so it is the lead's own, as one a shared account sent is the account's
 * (personOf). Which of the records reached are one person is
 * linkedGroups' to settle, from the links alone. The People Book's marks
 * that two people are two (contact_kept_apart) are not read: two of its
 * people are never one person here, marked or not, so no mark is needed,
 * and one left on a record that was merged away since cannot be missed.
 */
export async function linkPeople(
  db: PeopleConn,
  venueId: string,
  seeds: readonly PersonRef[],
): Promise<PersonLinks> {
  const contactIds = new Set<string>();
  const userIds = new Set<string>();
  const leads = new Map<string, string>();
  const enquiryIds = new Set<string>();
  const edges: LinkEdge[] = [];
  /** A contact's source enquiry id, to the contacts it sourced. */
  const sourcedBy = new Map<string, string[]>();
  /** Whether an address is shared, as read once per walk. */
  const sharedAddress = new Map<string, boolean>();
  const isUnshared = (email: string): boolean => sharedAddress.get(email) === false;
  /** The account each lead became, and whether that account is the venue's too. */
  const became = new Map<string, { readonly userId: string; readonly here: boolean }>();
  let complete = true;

  /**
   * One look at the venue's records, in one statement: the enquiries asked
   * for, the oldest first, that are not reached yet; the people and the leads
   * asked for, by id or by what those enquiries hold (inFound); and whose each
   * address among them is.
   */
  const look = async (asked: { readonly enquiries?: SQL | undefined; readonly most?: number; readonly people?: SQL | undefined; readonly leads?: SQL | undefined }) => {
    const nobody = sql`FALSE`;
    const rows = await listsTogether(db, {
      enquiries: { row: EnquiryReached, query: sql`SELECT * FROM "found_enquiries" ORDER BY "createdAt", "id"` },
      people: {
        row: PersonReached,
        query: db.select(named({ id: contacts.id, sourceEnquiryId: contacts.sourceEnquiryId })).from(contacts)
          .where(and(asked.people ?? nobody, eq(contacts.venueId, venueId), liveContact())),
      },
      leads: { row: LeadReached, query: sql`SELECT * FROM "found_leads"` },
      written: { row: AddressWritten, query: sql`SELECT "address", "key" FROM "addresses"` },
      // The live people who hold each address, as the book writes it (normaliseEmail).
      held: {
        row: AddressCount,
        query: db.select(named({
          address: contactPoints.value, people: sql`count(DISTINCT ${contactPoints.contactId})::int`, accounts: sql`0`,
        })).from(contactPoints)
          .innerJoin(contacts, and(eq(contacts.id, contactPoints.contactId), eq(contacts.venueId, contactPoints.venueId)))
          .where(and(
            eq(contactPoints.venueId, venueId), eq(contactPoints.kind, "email"), liveContact(),
            sql`${outerColumn(contactPoints.value)} = ANY(ARRAY(SELECT "key" FROM "addresses"))`,
          ))
          .groupBy(contactPoints.value),
      },
      // The live people and the accounts that the enquiries from each address are filed under.
      filed: {
        row: AddressCount,
        query: db.select(named({
          address: enquiries.guestEmail, people: sql`count(DISTINCT ${contacts.id})::int`, accounts: sql`count(DISTINCT ${enquiries.userId})::int`,
        })).from(enquiries)
          .leftJoin(contacts, and(eq(contacts.id, enquiries.contactId), eq(contacts.venueId, enquiries.venueId), liveContact()))
          .where(and(eq(enquiries.venueId, venueId), sql`${outerColumn(enquiries.guestEmail)} = ANY(ARRAY(SELECT "address" FROM "addresses"))`))
          .groupBy(enquiries.guestEmail),
      },
    }, {
      found_enquiries: db.select(named({
        id: enquiries.id, userId: enquiries.userId, guestEmail: enquiries.guestEmail, contactId: enquiries.contactId, createdAt: enquiries.createdAt,
      })).from(enquiries)
        .where(and(
          eq(enquiries.venueId, venueId),
          asked.enquiries ?? nobody,
          enquiryIds.size === 0 ? undefined : notInArray(enquiries.id, [...enquiryIds]),
        ))
        .orderBy(enquiries.createdAt, enquiries.id)
        .limit(asked.most ?? 0),
      // The leads given to the venue among those asked for. Whose a lead or an account is, is asked of each on its own
      // ((SELECT ...)): the database cannot tell how few there are, and would read every enquiry once to be ready for many.
      found_leads: db.select(named({
        id: guestLeads.id, email: guestLeads.email, userId: guestLeads.convertedToUserId,
        accountHere: sql`(${guestLeads.convertedToUserId} IS NOT NULL AND (SELECT ${userAtVenue(outerColumn(guestLeads.convertedToUserId), venueId)}))`,
      })).from(guestLeads).where(and(asked.leads ?? nobody, sql`(SELECT ${leadGivenToVenue(OUTER_GUEST_LEAD, venueId)})`)),
      addresses: sql`SELECT "address", lower(btrim("address", ${BLANKS})) AS "key" FROM (
        SELECT "guestEmail" AS "address" FROM "found_enquiries" WHERE "guestEmail" IS NOT NULL UNION SELECT "email" FROM "found_leads"
      ) AS "given"`,
    });
    const heldByTwo = new Set(rows.held.filter((row) => row.people > 1).map((row) => row.address));
    const filedByTwo = new Set(rows.filed.filter((row) => row.people > 1 || row.accounts > 1).map((row) => row.address));
    for (const { address, key } of rows.written) {
      // An address that the book writes otherwise than the statement did was not looked up there. Whose it is is then not
      // known, so it is taken for a shared one, and nobody is joined by it.
      const lookedUp = key === (normaliseEmail(address) ?? "");
      if (!sharedAddress.has(address)) sharedAddress.set(address, !lookedUp || heldByTwo.has(key) || filedByTwo.has(address));
    }
    for (const row of rows.leads) if (row.userId !== null) became.set(row.id, { userId: row.userId, here: row.accountHere });
    return rows;
  };
  /** What the enquiries of the same look hold in this column. */
  const inFound = (column: "id" | "userId" | "guestEmail" | "contactId"): SQL =>
    sql`ANY(ARRAY(SELECT ${sql.identifier(column)} FROM "found_enquiries"))`;
  const addContacts = (rows: readonly z.infer<typeof PersonReached>[]): void => {
    for (const row of rows) {
      if (contactIds.has(row.id)) continue;
      contactIds.add(row.id);
      if (row.sourceEnquiryId === null) continue;
      sourcedBy.set(row.sourceEnquiryId, [...(sourcedBy.get(row.sourceEnquiryId) ?? []), row.id]);
      // Its enquiry may have been reached already, by another link.
      if (enquiryIds.has(row.sourceEnquiryId)) {
        edges.push([nodeOf("enquiry", row.sourceEnquiryId), nodeOf("contact", row.id), "person-source"]);
      }
    }
  };

  const seedLeadIds: string[] = [];
  const seedContactIds: string[] = [];
  for (const seed of seeds) {
    if (seed.kind === "contact") seedContactIds.push(seed.id);
    if (seed.kind === "user") userIds.add(seed.id);
    if (seed.kind === "lead") seedLeadIds.push(seed.id);
  }
  if (seedLeadIds.length + seedContactIds.length > 0) {
    const sown = await look({
      people: seedContactIds.length === 0 ? undefined : inArray(contacts.id, seedContactIds),
      leads: seedLeadIds.length === 0 ? undefined : inArray(guestLeads.id, seedLeadIds),
    });
    for (const row of sown.leads) leads.set(row.id, row.email);
    addContacts(sown.people);
  }

  for (let round = 0; ; round += 1) {
    const reachedBefore = contactIds.size + userIds.size + leads.size;

    // Enquiries that name a person, a user or a lead already reached (by an
    // address that is one person's), or that a person reached came from.
    const leadEmails = new Set([...leads.values()].filter(isUnshared));
    const sharedEmails = [...new Set(leads.values())].filter((email) => !leadEmails.has(email));
    const reach: SQL[] = [];
    if (userIds.size > 0) reach.push(inArray(enquiries.userId, [...userIds]));
    if (leadEmails.size > 0) reach.push(inArray(enquiries.guestEmail, [...leadEmails]));
    if (contactIds.size > 0) reach.push(inArray(enquiries.contactId, [...contactIds]));
    if (sourcedBy.size > 0) reach.push(inArray(enquiries.id, [...sourcedBy.keys()]));
    if (sharedEmails.length > 0) {
      const nobodys = and(inArray(enquiries.guestEmail, sharedEmails), isNull(enquiries.userId), notExists(
        db.select({ one: sql`1` }).from(contacts).where(and(
          or(eq(contacts.id, enquiries.contactId), eq(contacts.sourceEnquiryId, enquiries.id)), eq(contacts.venueId, venueId), liveContact(),
        )),
      ));
      if (nobodys !== undefined) reach.push(nobodys);
    }
    if (reach.length === 0) break;
    // At the limit the read still asks for one more row, so a link left to
    // follow is known, never taken for the end of the history.
    const room = Math.max(MAX_ENQUIRIES - enquiryIds.size, 0);
    const { enquiries: found, people, leads: foundLeads } = await look({
      enquiries: or(...reach),
      most: room + 1,
      // The people those enquiries are filed under, and the people who came
      // from them (contacts.source_enquiry_id).
      people: or(sql`${contacts.id} = ${inFound("contactId")}`, sql`${contacts.sourceEnquiryId} = ${inFound("id")}`),
      // The leads of their addresses, and those that became an account reached.
      leads: or(
        sql`${guestLeads.email} = ${inFound("guestEmail")}`,
        sql`${guestLeads.convertedToUserId} = ${inFound("userId")}`,
        userIds.size === 0 ? undefined : inArray(guestLeads.convertedToUserId, [...userIds]),
      ),
    });
    if (found.length > room) {
      complete = false;
      found.length = room;
    }

    const newGuestEmails = new Set<string>();
    const linkedContacts: { enquiryId: string; contactId: string }[] = [];
    for (const row of found) {
      enquiryIds.add(row.id);
      const at = nodeOf("enquiry", row.id);
      // An enquiry's user is the venue's by that enquiry.
      if (row.userId !== null) {
        userIds.add(row.userId);
        edges.push([at, nodeOf("user", row.userId), "enquiry-user"]);
      }
      if (row.guestEmail !== null) newGuestEmails.add(row.guestEmail);
      if (row.contactId !== null) linkedContacts.push({ enquiryId: row.id, contactId: row.contactId });
      for (const contactId of sourcedBy.get(row.id) ?? []) edges.push([at, nodeOf("contact", contactId), "person-source"]);
    }

    // The statement followed every enquiry it found, so at the limit the one
    // row too many as well: what only that one leads to is left out here.
    const linkedIds = new Set(linkedContacts.map((link) => link.contactId));
    addContacts(people.filter((row) => linkedIds.has(row.id)));
    for (const link of linkedContacts) {
      // A person merged, erased or deleted is not the venue's live record: no edge.
      if (contactIds.has(link.contactId)) {
        edges.push([nodeOf("enquiry", link.enquiryId), nodeOf("contact", link.contactId), "enquiry-person"]);
      }
    }
    addContacts(people.filter((row) => row.sourceEnquiryId !== null && enquiryIds.has(row.sourceEnquiryId)));

    // The leads given to this venue, never one whose address is shared.
    for (const lead of foundLeads) {
      const asked = newGuestEmails.has(lead.email) || (lead.userId !== null && userIds.has(lead.userId));
      if (asked && isUnshared(lead.email)) leads.set(lead.id, lead.email);
    }

    // The user each lead became, when that user is the venue's too and the
    // lead's address is one person's.
    for (const [id, email] of leads) {
      const account = isUnshared(email) ? became.get(id) : undefined;
      if (account === undefined || (!userIds.has(account.userId) && !account.here)) continue;
      userIds.add(account.userId);
      edges.push([nodeOf("lead", id), nodeOf("user", account.userId), "lead-user"]);
    }
    for (const row of found) {
      if (row.guestEmail === null) continue;
      const nobodys = row.userId === null && !contactIds.has(row.contactId ?? "") && !sourcedBy.has(row.id);
      if (!isUnshared(row.guestEmail) && !nobodys) continue;
      for (const [leadId, email] of leads) {
        if (email === row.guestEmail) edges.push([nodeOf("enquiry", row.id), nodeOf("lead", leadId), "enquiry-lead"]);
      }
    }

    // Nobody new was reached, so the next round would ask for the enquiries of
    // the same people and find none.
    const settled = contactIds.size + userIds.size + leads.size === reachedBefore;
    if (settled && found.length === 0) break;
    if (round + 1 >= MAX_ROUNDS) {
      complete = false;
      break;
    }
    if (settled) break;
  }

  return { contacts: contactIds, users: userIds, leads, enquiries: enquiryIds, edges, complete };
}

/**
 * The people the links make: each a set of nodes joined by stored links,
 * strongest link first (LINK_PRECEDENCE). Two People Book people are never
 * one group: the book never merges people by itself, so until someone merges
 * two of its records no link makes them one person, whether or not anyone
 * has looked at the pair. A link that would join them is not taken, and each
 * keeps what its stronger links hold.
 *
 * An account at such a link (one sign-in whose enquiries are filed under two
 * people: a household's, or an agency's) is shared, as an address two people
 * hold is: it joins nobody. Its links are set aside and the people made
 * again, so the account stands alone and what only it reached is in neither
 * person's group, whichever of them its links reached first.
 */
export function linkedGroups(nodes: readonly LinkNode[], edges: PersonLinks["edges"]): LinkNode[][] {
  const shared = new Set<LinkNode>();
  for (;;) {
    const made = uniteLinks(nodes, edges.filter(([a, b]) => !shared.has(a) && !shared.has(b)));
    const accounts = made.refused.flatMap(([a, b]) => [a, b]).filter((node) => node.startsWith("user:") && !shared.has(node));
    if (accounts.length === 0) return made.groups;
    for (const account of accounts) shared.add(account);
  }
}

/** One pass of linkedGroups: the groups, and the links not taken because
 *  each would have joined two People Book people. */
function uniteLinks(
  nodes: readonly LinkNode[],
  edges: PersonLinks["edges"],
): { groups: LinkNode[][]; refused: LinkEdge[] } {
  const refused: LinkEdge[] = [];
  const parent = new Map<LinkNode, LinkNode>();
  /** Whether each group holds a People Book person, by its root. */
  const holdsPerson = new Map<LinkNode, boolean>();
  const find = (node: LinkNode): LinkNode => {
    let root = node;
    for (let next = parent.get(root); next !== undefined && next !== root; next = parent.get(root)) root = next;
    for (let walk = node; walk !== root;) {
      const next = parent.get(walk) ?? root;
      parent.set(walk, root);
      walk = next;
    }
    return root;
  };
  const add = (node: LinkNode): void => {
    if (parent.has(node)) return;
    parent.set(node, node);
    holdsPerson.set(node, node.startsWith("contact:"));
  };
  for (const node of nodes) add(node);
  const ordered = edges.map((edge, index) => ({ edge, index }))
    .sort((x, y) => LINK_PRECEDENCE.indexOf(x.edge[2]) - LINK_PRECEDENCE.indexOf(y.edge[2]) || x.index - y.index);
  for (const { edge } of ordered) {
    const [a, b] = edge;
    add(a);
    add(b);
    const rootA = find(a);
    const rootB = find(b);
    if (rootA === rootB) continue;
    const personA = holdsPerson.get(rootA) === true;
    const personB = holdsPerson.get(rootB) === true;
    if (personA && personB) {
      refused.push(edge);
      continue;
    }
    const [root, child] = rootA < rootB ? [rootA, rootB] : [rootB, rootA];
    parent.set(child, root);
    holdsPerson.set(root, personA || personB);
    holdsPerson.delete(child);
  }
  const groups = new Map<LinkNode, LinkNode[]>();
  for (const node of nodes) {
    const root = find(node);
    groups.set(root, [...(groups.get(root) ?? []), node]);
  }
  return { groups: [...groups.values()], refused };
}

/** Every node the links reached. */
function nodesOf(links: PersonLinks): LinkNode[] {
  return [
    ...[...links.contacts].map((id) => nodeOf("contact", id)),
    ...[...links.users].map((id) => nodeOf("user", id)),
    ...[...links.leads.keys()].map((id) => nodeOf("lead", id)),
    ...[...links.enquiries].map((id) => nodeOf("enquiry", id)),
  ];
}

/**
 * The links of the one person `seed` stands for: the records in its group
 * (linkedGroups), so another person the walk passed through is left out.
 *
 * An account two people enquire from stands alone, so an enquiry it sent that
 * names nobody is in no person's group: it is the account's own, and is in
 * the account's file. Only an enquiry whose group holds no person, account or
 * lead is taken back, so nothing that is in anyone's file is in two.
 */
export function personOf(links: PersonLinks, seed: PersonRef): PersonLinks {
  const at = nodeOf(seed.kind, seed.id);
  const groups = linkedGroups(nodesOf(links), links.edges);
  const group = new Set(groups.find((members) => members.includes(at)) ?? [at]);
  if (seed.kind === "user") {
    const nobodys = new Set(groups.filter((members) => members.every((node) => node.startsWith("enquiry:"))).flat());
    for (const [enquiry, account, by] of links.edges) {
      if (by === "enquiry-user" && account === at && nobodys.has(enquiry)) group.add(enquiry);
    }
  }
  const idsIn = (kind: PersonKind | "enquiry", ids: Iterable<string>): Set<string> =>
    new Set([...ids].filter((id) => group.has(nodeOf(kind, id))));
  return {
    contacts: idsIn("contact", links.contacts),
    users: idsIn("user", links.users),
    leads: new Map([...links.leads].filter(([id]) => group.has(nodeOf("lead", id)))),
    enquiries: idsIn("enquiry", links.enquiries),
    edges: links.edges.filter(([a, b]) => group.has(a) && group.has(b)),
    complete: links.complete,
  };
}

// ---------------------------------------------------------------------------
// One row for each human in a search
// ---------------------------------------------------------------------------

export interface PersonSearchRow {
  /** The record their file opens on: their People Book person where the
   *  caller reads the book, else their user, else their lead. */
  readonly ref: PersonRef;
  readonly name: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  /** Every record that stands for them here, found or linked. */
  readonly records: readonly PersonRef[];
  /** The best match among their records, 0 to 1. */
  readonly rank: number;
}

const KIND_ORDER: Readonly<Record<PersonKind, number>> = { contact: 0, user: 1, lead: 2 };

interface Candidate {
  readonly ref: PersonRef;
  readonly name: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly rank: number;
}

export interface PeopleFound {
  readonly rows: readonly PersonSearchRow[];
  /** False when the links ran past what one search follows: two rows may
   *  then be one human the search could not join. */
  readonly complete: boolean;
}

/**
 * The search's people, users and leads as one row for each human: records
 * the stored links join (linkPeople) are one row. Across every venue (a
 * platform admin's search) nothing is joined, since a link holds at one venue.
 */
export async function onePerHuman(
  db: PeopleConn,
  venueId: string | null,
  commercial: boolean,
  found: Pick<ClientSearchResults, "contacts" | "users" | "guestLeads">,
): Promise<PeopleFound> {
  const candidates: Candidate[] = [
    ...(commercial ? found.contacts : []).map((row) => ({
      ref: { kind: "contact" as const, id: row.id }, name: row.name, email: row.email, phone: row.phone, rank: row.rank,
    })),
    ...found.users.map((row) => ({
      ref: { kind: "user" as const, id: row.id }, name: row.name, email: row.email, phone: row.phone, rank: row.rank,
    })),
    ...found.guestLeads.map((row) => ({
      ref: { kind: "lead" as const, id: row.id }, name: row.name, email: row.email, phone: row.phone, rank: row.rank,
    })),
  ];
  const byNode = new Map<LinkNode, Candidate>(candidates.map((candidate) => [nodeOf(candidate.ref.kind, candidate.ref.id), candidate]));

  let groups: LinkNode[][];
  let complete = true;
  if (venueId === null || candidates.length === 0) {
    groups = [...byNode.keys()].map((node) => [node]);
  } else {
    const links = await linkPeople(db, venueId, candidates.map((candidate) => candidate.ref));
    complete = links.complete;
    const nodes: LinkNode[] = [
      ...byNode.keys(),
      ...[...links.contacts].map((id) => nodeOf("contact", id)),
      ...[...links.users].map((id) => nodeOf("user", id)),
      ...[...links.leads.keys()].map((id) => nodeOf("lead", id)),
    ];
    groups = linkedGroups([...new Set(nodes)], links.edges);
  }

  const rows: PersonSearchRow[] = [];
  for (const group of groups) {
    const members = group.flatMap((node) => {
      const candidate = byNode.get(node);
      return candidate === undefined ? [] : [candidate];
    }).sort((a, b) => KIND_ORDER[a.ref.kind] - KIND_ORDER[b.ref.kind] || b.rank - a.rank || a.ref.id.localeCompare(b.ref.id));
    const lead = members[0];
    if (lead === undefined) continue;
    const records = group.flatMap((node): PersonRef[] => {
      const [kind, id] = node.split(":") as [string, string];
      if (kind === "contact" && commercial) return [{ kind: "contact", id }];
      if (kind === "user" || kind === "lead") return [{ kind, id }];
      return [];
    }).sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id.localeCompare(b.id));
    // Opened on the preferred record of all that stand for them, though the
    // query matched another (a phone found on the account alone).
    rows.push({
      ref: records[0] ?? lead.ref,
      name: members.find((member) => member.name !== null)?.name ?? null,
      email: members.find((member) => member.email !== null)?.email ?? null,
      phone: members.find((member) => member.phone !== null)?.phone ?? null,
      records,
      rank: Math.max(...members.map((member) => member.rank)),
    });
  }
  return {
    rows: rows.sort((a, b) => b.rank - a.rank || (a.name ?? "").localeCompare(b.name ?? "") || a.ref.id.localeCompare(b.ref.id))
      .slice(0, PEOPLE_ROWS_LIMIT),
    complete,
  };
}

/** The links that say an event was laid out from a layout: the layout as the
 *  event's source, an approved sheet's source, or a live variant of that
 *  event. They let nobody see the event (event-participation.ts). */
const LAID_OUT_LINK_TYPES = ["source_configuration", "variant_configuration", "approved_snapshot_source"] as const;
const DIRECT_LINK_TYPES = ["source_configuration", "approved_snapshot_source"] as const;
const LIVE_VARIANT_STATUSES = ["draft", "candidate", "approved"] as const;

/** The most people one search lists. */
const PEOPLE_ROWS_LIMIT = 20;

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

export const FILE_ENTRY_KINDS = CLIENT_FILE_ENTRY_KINDS;
export type FileEntryKind = (typeof FILE_ENTRY_KINDS)[number];

export interface FileEntry {
  readonly kind: FileEntryKind;
  readonly id: string;
  /** When it happened, ISO 8601. */
  readonly at: string;
  /** One line, from stored fields only. */
  readonly summary: string;
  /** The API read a desk opens it with; the caller may read it there. */
  readonly route: string;
  /** What the summary is made from, as stored: its instants, so a reader puts
   *  each on the venue's own clock (the summary's days are UTC), and its state
   *  and type, for the reader to word. Nothing its own route does not show. */
  readonly facts: ClientFileFacts;
}

export interface PersonFile {
  readonly status: "live";
  /** False when the links ran past what one read follows: the history shown
   *  is true but may not be whole. */
  readonly complete: boolean;
  readonly person: {
    readonly name: string | null;
    readonly emails: readonly string[];
    readonly phones: readonly string[];
    /** Every record that stands for them here, as the caller may read. */
    readonly records: readonly PersonRef[];
    /** Their organisation and their part in it (or in the event), where recorded. */
    readonly organisation: string | null;
    readonly role: string | null;
  };
  readonly entries: readonly FileEntry[];
  /** The venue's enquiries sent from an account or an address of theirs that
   *  are not in this file: another person uses it too, or nobody has filed
   *  the enquiry yet. Never read as "no enquiry". */
  readonly enquiriesElsewhere: number;
  /** The layouts their account owns at the venue, newest first, as the
   *  account's own profile lists them (routes/clients.ts). */
  readonly layouts: readonly ClientFileLayout[];
}

export interface MergedPersonFile {
  readonly status: "merged";
  readonly mergedInto: { readonly id: string; readonly name: string };
  readonly mergeId: string;
  readonly mergedAt: string;
}

export type FileAnswer =
  | { readonly outcome: "file"; readonly file: PersonFile | MergedPersonFile }
  | { readonly outcome: "not-found" }
  | { readonly outcome: "forbidden" };

/** Whether the caller reads the Clients desk at the venue. */
function readsClients(actor: FileActor, venueId: string): boolean {
  return canManageVenue(actor, venueId) || canManageCommercial(actor, venueId);
}

/** Whether the seed is the venue's: a user with a layout or an enquiry here,
 *  a lead given to the venue, a contact at the venue (checked by the book). */
async function seedIsTheVenues(db: PeopleConn, venueId: string, seed: PersonRef): Promise<boolean> {
  if (seed.kind === "user") {
    const [row] = await db.select({ id: users.id }).from(users)
      .where(and(eq(users.id, seed.id), userAtVenue(outerColumn(users.id), venueId))).limit(1);
    return row !== undefined;
  }
  if (seed.kind === "lead") {
    const [row] = await db.select({ id: guestLeads.id }).from(guestLeads)
      .where(and(eq(guestLeads.id, seed.id), leadGivenToVenue(OUTER_GUEST_LEAD, venueId))).limit(1);
    return row !== undefined;
  }
  return false;
}

/**
 * The venues a record is on the books of, two at most: enough to tell one from
 * several. For a platform admin with no venue of their own, who then need not
 * name the venue of a person who has only one; each venue is held to the same
 * rule the file itself is (seedIsTheVenues, and the book for a contact). A test
 * venue (T-997) is told only of a person no other venue holds, so that a check
 * made there never makes a real venue's person a question.
 */
export async function venuesOf(db: PeopleConn, seed: PersonRef): Promise<string[]> {
  if (seed.kind === "contact") {
    return (await db.select({ id: contacts.venueId }).from(contacts).where(eq(contacts.id, seed.id)).limit(1)).map((row) => row.id);
  }
  const here = outerColumn(venues.id);
  const venue = { id: venues.id, isTest: isNotNull(venues.testMailTo).mapWith(Boolean) };
  const testLast = isNotNull(venues.testMailTo);
  if (seed.kind === "lead") {
    return realBeforeTest(await db.select(venue).from(venues).innerJoin(guestLeads, eq(guestLeads.id, seed.id))
      .where(leadGivenToVenue(OUTER_GUEST_LEAD, here)).orderBy(testLast).limit(2));
  }
  return realBeforeTest(await db.select(venue).from(venues).where(or(
    sql`EXISTS (SELECT 1 FROM configurations c WHERE c.user_id = ${seed.id} AND c.venue_id = ${here} AND c.deleted_at IS NULL)`,
    sql`EXISTS (SELECT 1 FROM enquiries e WHERE e.user_id = ${seed.id} AND e.venue_id = ${here})`,
  )).orderBy(testLast).limit(2));
}

function realBeforeTest(rows: readonly { readonly id: string; readonly isTest: boolean }[]): string[] {
  const real = rows.filter((row) => !row.isTest);
  return idsOf(real.length > 0 ? real : rows);
}

function dateOf(value: Date | string | null): string | null {
  if (value === null) return null;
  return typeof value === "string" ? value : value.toISOString().slice(0, 10);
}

function line(...parts: readonly (string | number | null | undefined)[]): string {
  return parts.filter((part) => part !== null && part !== undefined && String(part).trim() !== "")
    .map((part) => String(part).trim()).join(" · ");
}

function firstLine(text: string, max = 140): string {
  const first = text.split(/\r?\n/u).find((candidate) => candidate.trim() !== "")?.trim() ?? "";
  return first.length > max ? `${first.slice(0, max - 1)}…` : first;
}

function money(amountMinor: number, currency: string): string {
  const amount = (amountMinor / 100).toFixed(2);
  return currency === "GBP" ? `£${amount}` : `${currency} ${amount}`;
}

function idsOf(rows: readonly { readonly id: string }[]): string[] {
  return rows.map((row) => row.id);
}

/** A stored instant as a line's fact, or nothing where none is stored. */
function instant(value: Date | null): string | undefined {
  return value?.toISOString();
}

/** Each value once, as first written, though it is written two ways: an
 *  address in another case, a number with its spaces or its +44. */
function distinctBy(values: readonly (string | null)[], keyOf: (value: string) => string | null): string[] {
  const written = new Map<string, string>();
  for (const value of values) {
    const text = value?.trim() ?? "";
    if (text === "") continue;
    const key = keyOf(text) ?? text;
    if (!written.has(key)) written.set(key, text);
  }
  return [...written.values()];
}

/** The addresses and numbers given on a person's enquiries, in the order the
 *  enquiries come. The address of an account that sent one and is not this
 *  person's (`othersAddress`: a household's, a planner's) is that account's,
 *  and is left out. */
export function givenOnEnquiries(
  rows: readonly { readonly email: string | null; readonly phone: string | null; readonly othersAddress: string | null }[],
): { emails: string[]; phones: string[] } {
  return {
    emails: rows.flatMap((row) => (
      row.email === null || (row.othersAddress !== null && normaliseEmail(row.email) === normaliseEmail(row.othersAddress)) ? [] : [row.email]
    )),
    phones: rows.flatMap((row) => row.phone ?? []),
  };
}

/**
 * The person `seed` stands for, at the venue, as `actor` may read them.
 * Another venue's record answers as no such record. A People Book person
 * merged away answers where they went, and an erased or deleted one as no
 * such person, as the book itself does (readPersonProfile).
 */
export async function readPersonFile(
  db: Database,
  actor: FileActor,
  venueId: string,
  seed: PersonRef,
): Promise<FileAnswer> {
  if (!readsClients(actor, venueId)) return { outcome: "forbidden" };
  const commercial = canManageCommercial(actor, venueId);
  if (seed.kind === "contact" && !commercial) return { outcome: "forbidden" };
  // One snapshot, so a person merged or erased while the file is read is
  // answered as one or the other, never as a file with nobody in it.
  return db.transaction(async (tx): Promise<FileAnswer> => {
    if (seed.kind === "contact") {
      const profile = await readPersonProfile(tx, venueId, seed.id);
      if (profile === null) return { outcome: "not-found" };
      if (profile.status === "merged") {
        return { outcome: "file", file: { status: "merged", mergedInto: profile.mergedInto, mergeId: profile.mergeId, mergedAt: profile.mergedAt } };
      }
    } else if (!(await seedIsTheVenues(tx, venueId, seed))) {
      return { outcome: "not-found" };
    }
    const links = personOf(await linkPeople(tx, venueId, [seed]), seed);
    return { outcome: "file", file: await gatherFile(tx, actor, venueId, commercial, links) };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/**
 * What is this person's at the venue, whoever asks: their enquiries, and the
 * deals, proposals, layouts, events and bookings those lead to. The file
 * shows its reader the part of it they may see; their notes are the notes on
 * any of it (recordsOfPerson). One resolution, so the two never disagree
 * about what is theirs.
 */
async function historyOf(db: PeopleConn, venueId: string, links: PersonLinks) {
  const enquiryIds = [...links.enquiries];
  const userIds = [...links.users];
  const linkedContactIds = [...links.contacts];

  const enquiryRows = enquiryIds.length === 0 ? [] : await db.select({
    id: enquiries.id, state: enquiries.state, name: enquiries.name, email: enquiries.email, guestPhone: enquiries.guestPhone,
    eventType: enquiries.eventType, preferredDate: enquiries.preferredDate, estimatedGuests: enquiries.estimatedGuests,
    createdAt: enquiries.createdAt, layoutId: enquiries.configurationId, roomChosen: enquiries.roomChosen, room: spaces.name,
    userId: enquiries.userId, sentFrom: users.email,
  }).from(enquiries)
    .leftJoin(spaces, and(eq(spaces.id, enquiries.spaceId), eq(spaces.venueId, enquiries.venueId)))
    .leftJoin(users, eq(users.id, enquiries.userId))
    .where(and(inArray(enquiries.id, enquiryIds), eq(enquiries.venueId, venueId)))
    .orderBy(desc(enquiries.createdAt), enquiries.id);

  // Deals: with the person, or made from one of their enquiries. Read only to
  // link events, unless the caller is on the commercial team. A deal made
  // from their enquiry that another live person now leads (a PA enquired,
  // her director took the deal over) is that person's, as the erasure reads
  // it (people-erasure.ts): its notes, proposals, agreements, deposits and
  // events are theirs, and none of it is in this file.
  const dealReach: SQL[] = [];
  if (linkedContactIds.length > 0) dealReach.push(inArray(opportunities.primaryContactId, linkedContactIds));
  if (enquiryIds.length > 0) dealReach.push(inArray(opportunities.sourceEnquiryId, enquiryIds));
  const dealsReached = dealReach.length === 0 ? [] : await db.select({
    id: opportunities.id, title: opportunities.title, stage: opportunities.stage, createdAt: opportunities.createdAt,
    lead: opportunities.primaryContactId, valueMinor: opportunities.estimatedValueMinor, currency: opportunities.currency, won: dealWasWonSql(),
    preferredDate: opportunities.preferredDate, guests: opportunities.guestCount,
  }).from(opportunities).where(and(eq(opportunities.venueId, venueId), isNull(opportunities.deletedAt), or(...dealReach)));
  const ours = new Set(linkedContactIds);
  const otherLeads = [...new Set(dealsReached.flatMap((deal) => (deal.lead === null || ours.has(deal.lead) ? [] : [deal.lead])))];
  const liveOthers = new Set(otherLeads.length === 0 ? [] : (await db.select({ id: contacts.id }).from(contacts)
    .where(and(inArray(contacts.id, otherLeads), liveContact()))).map((row) => row.id));
  const deals = dealsReached.filter((deal) => deal.lead === null || !liveOthers.has(deal.lead));
  const dealIds = idsOf(deals);
  const ownDeal = (dealId: string | null): boolean => dealId === null || dealIds.includes(dealId);

  // Proposals: of their deals, or naming one of their enquiries. Read only to
  // link events, unless the caller is on the commercial team. A proposal made
  // for a deal is the deal's person's, whichever enquiry it names. Those of
  // the deals another live person leads are read to say whose an event is,
  // and are in no other part of this.
  const proposalReach: SQL[] = [];
  if (dealsReached.length > 0) proposalReach.push(inArray(proposals.opportunityId, idsOf(dealsReached)));
  if (enquiryIds.length > 0) proposalReach.push(inArray(proposals.enquiryId, enquiryIds));
  const proposalsReached = proposalReach.length === 0 ? [] : await db.select({
    id: proposals.id, title: proposals.title, status: proposals.status, createdAt: proposals.createdAt,
    dealId: proposals.opportunityId, layoutId: proposals.configurationId, sentAt: proposals.sentAt, sentVersion: proposals.sentVersion,
  }).from(proposals).where(and(eq(proposals.venueId, venueId), isNull(proposals.deletedAt), or(...proposalReach)));
  const proposalRows = proposalsReached.filter((row) => ownDeal(row.dealId));

  // Events: of their deals, holding a booking made from their enquiries, laid
  // out from a layout of theirs (one they own here, or the layout of one of
  // their enquiries or proposals), by a link that says so
  // (LAID_OUT_LINK_TYPES), or pointed at by one of their enquiries, deals or
  // proposals itself, or made for one. Whose such an event is, the
  // erasure says (eventsTheyPointAt), so that what it counts as theirs is
  // what their file and their notes show.
  const bookingsFromEnquiries = enquiryIds.length === 0 ? [] : await db.select({ eventId: bookings.eventId }).from(bookings)
    .where(and(eq(bookings.venueId, venueId), isNull(bookings.deletedAt), inArray(bookings.enquiryId, enquiryIds)));
  const ownedLayouts = userIds.length === 0 ? [] : await db.select({
    id: configurations.id, name: configurations.name, room: spaces.name,
    pieces: sql<number>`(SELECT count(*)::int FROM placed_objects po WHERE po.configuration_id = ${outerColumn(configurations.id)})`,
  }).from(configurations)
    .leftJoin(spaces, and(eq(spaces.id, configurations.spaceId), eq(spaces.venueId, configurations.venueId)))
    .where(and(inArray(configurations.userId, userIds), eq(configurations.venueId, venueId), isNull(configurations.deletedAt)))
    .orderBy(desc(configurations.createdAt), configurations.id);
  const layoutIds = [...new Set([
    ...idsOf(ownedLayouts),
    ...enquiryRows.flatMap((row) => (row.layoutId === null ? [] : [row.layoutId])),
    ...proposalRows.flatMap((row) => (row.layoutId === null ? [] : [row.layoutId])),
  ])];
  const laidOut = layoutIds.length === 0 ? [] : await db.select({ eventId: eventConfigurationLinks.eventId })
    .from(eventConfigurationLinks)
    .innerJoin(configurations, eq(configurations.id, eventConfigurationLinks.configurationId))
    .innerJoin(events, eq(events.id, eventConfigurationLinks.eventId))
    .leftJoin(layoutVariants, eq(layoutVariants.id, eventConfigurationLinks.layoutVariantId))
    .where(and(
      inArray(eventConfigurationLinks.configurationId, layoutIds),
      eq(configurations.venueId, venueId),
      isNull(configurations.deletedAt),
      eq(events.venueId, venueId),
      inArray(eventConfigurationLinks.linkType, [...LAID_OUT_LINK_TYPES]),
      or(
        and(isNull(eventConfigurationLinks.layoutVariantId), inArray(eventConfigurationLinks.linkType, [...DIRECT_LINK_TYPES])),
        and(
          isNotNull(eventConfigurationLinks.layoutVariantId),
          eq(layoutVariants.eventId, events.id),
          eq(layoutVariants.configurationId, configurations.id),
          inArray(layoutVariants.status, [...LIVE_VARIANT_STATUSES]),
        ),
      ),
    ));
  const pointedAt = await eventsTheyPointAt(db, venueId, {
    personIds: linkedContactIds,
    enquiries: enquiryRows,
    deals: dealsReached.map((deal) => ({ id: deal.id, own: ownDeal(deal.id) })),
    proposals: proposalsReached.map((row) => ({ id: row.id, layoutId: row.layoutId, own: ownDeal(row.dealId) })),
  });
  const eventReach: SQL[] = [];
  if (dealIds.length > 0) eventReach.push(inArray(events.opportunityId, dealIds));
  const reachedEventIds = [...new Set([
    ...bookingsFromEnquiries.flatMap((row) => (row.eventId === null ? [] : [row.eventId])),
    ...laidOut.map((row) => row.eventId),
    ...pointedAt,
  ])];
  if (reachedEventIds.length > 0) eventReach.push(inArray(events.id, reachedEventIds));
  // An event of another person's deal is that person's, though a booking from
  // one of these enquiries was pencilled onto it.
  const eventRows = (eventReach.length === 0 ? [] : await db.select({
    id: events.id, name: events.name, status: events.status, startsAt: events.startsAt, endsAt: events.endsAt, createdAt: events.createdAt,
    dealId: events.opportunityId,
  }).from(events).where(and(eq(events.venueId, venueId), isNull(events.deletedAt), or(...eventReach))))
    .filter((row) => ownDeal(row.dealId) || pointedAt.includes(row.id));
  const eventIds = idsOf(eventRows);

  const bookingReach: SQL[] = [];
  if (enquiryIds.length > 0) bookingReach.push(inArray(bookings.enquiryId, enquiryIds));
  if (eventIds.length > 0) bookingReach.push(inArray(bookings.eventId, eventIds));
  // A booking from their enquiry onto someone else's event is that event's.
  const bookingRows = (bookingReach.length === 0 ? [] : await db.select({
    id: bookings.id, title: bookings.title, kind: bookings.kind, status: bookings.status, startsAt: bookings.startsAt,
    endsAt: bookings.endsAt, rank: bookings.rank, joint: bookings.jointFlag, room: spaces.name,
    createdAt: bookings.createdAt, eventId: bookings.eventId,
  }).from(bookings)
    .leftJoin(spaces, and(eq(spaces.id, bookings.spaceId), eq(spaces.venueId, bookings.venueId)))
    .where(and(eq(bookings.venueId, venueId), isNull(bookings.deletedAt), or(...bookingReach))))
    .filter((row) => row.eventId === null || eventIds.includes(row.eventId));

  return { enquiryRows, deals, proposalRows, ownedLayouts, eventRows, bookingRows, organisationIds: await organisationsOf(db, venueId, links) };
}

/** The organisations and households they belong to or lead: what the team
 *  wrote down on one is read on the record of each of its people, as an
 *  organisation has no page of its own. */
async function organisationsOf(db: PeopleConn, venueId: string, links: PersonLinks): Promise<string[]> {
  const people = [...links.contacts];
  if (people.length === 0) return [];
  const found = await db.select({ id: clientAccounts.id }).from(clientAccounts).where(and(
    eq(clientAccounts.venueId, venueId),
    liveAccount(),
    or(
      inArray(clientAccounts.primaryContactId, people),
      inArray(clientAccounts.id, db.select({ id: accountMemberships.clientAccountId }).from(accountMemberships)
        .where(and(eq(accountMemberships.venueId, venueId), inArray(accountMemberships.contactId, people)))),
    ),
  )).orderBy(clientAccounts.id);
  return idsOf(found);
}

type PersonHistory = Awaited<ReturnType<typeof historyOf>>;

/** The things of theirs that a note may be on. */
function noteThingsOf(links: PersonLinks, history: PersonHistory) {
  return {
    contact: [...links.contacts],
    enquiry: idsOf(history.enquiryRows),
    deal: idsOf(history.deals),
    event: idsOf(history.eventRows),
    booking: idsOf(history.bookingRows),
    organisation: history.organisationIds,
  } satisfies NoteThings;
}

/** The same, for a live People Book person at the venue (the caller checks):
 *  whose notes are theirs, as their file gathers what is theirs. */
export async function recordsOfPerson(db: PeopleConn, venueId: string, personId: string): Promise<NoteThings> {
  const seed: PersonRef = { kind: "contact", id: personId };
  const links = personOf(await linkPeople(db, venueId, [seed]), seed);
  return noteThingsOf(links, await historyOf(db, venueId, links));
}

/** Where the desk opens a note, the deal first: the first thing of theirs it
 *  is on that this reader may read. One on an organisation alone has no place
 *  but the record it is read on. */
const NOTE_DESKS = [["deal", "opportunities"], ["enquiry", "enquiries"], ["event", "events"], ["booking", "bookings"], ["contact", "people"], ["organisation", "people"]] as const;

async function gatherFile(
  db: PeopleConn,
  actor: FileActor,
  venueId: string,
  commercial: boolean,
  links: PersonLinks,
): Promise<PersonFile> {
  const floor = canManageVenue(actor, venueId);
  const diary = canReadDiary(actor, venueId);
  const enquiryIds = [...links.enquiries];
  const userIds = [...links.users];
  // The People Book's rows are shown to the commercial team alone; its links
  // still find the records anyone else may read.
  const contactIds = commercial ? [...links.contacts] : [];
  const history = await historyOf(db, venueId, links);
  const { enquiryRows, deals, proposalRows, ownedLayouts, eventRows, bookingRows } = history;
  const dealIds = idsOf(deals);
  const proposalIds = idsOf(proposalRows);
  const eventIds = idsOf(eventRows);
  const bookingIds = idsOf(bookingRows);
  const entries: FileEntry[] = [];

  // Who they are: the venue's live People Book rows first, then users, then
  // leads, then what their enquiries say.
  const people = contactIds.length === 0 ? [] : await db.select({
    id: contacts.id, name: contacts.name, email: contacts.email, phone: contacts.phone, createdAt: contacts.createdAt,
    role: contacts.roleLabel, organisation: clientAccounts.name,
  }).from(contacts)
    .leftJoin(clientAccounts, and(
      eq(clientAccounts.id, contacts.clientAccountId), eq(clientAccounts.venueId, contacts.venueId), isNull(clientAccounts.deletedAt),
    ))
    .where(and(inArray(contacts.id, contactIds), eq(contacts.venueId, venueId), liveContact()))
    .orderBy(contacts.createdAt, contacts.id);
  // Every address and number the book holds for them, the primary first.
  const points = people.length === 0 ? [] : await db.select({ kind: contactPoints.kind, written: contactPoints.displayValue })
    .from(contactPoints)
    .where(and(inArray(contactPoints.contactId, idsOf(people)), eq(contactPoints.venueId, venueId)))
    .orderBy(desc(contactPoints.isPrimary), contactPoints.createdAt, contactPoints.id);
  const userRows = userIds.length === 0 ? [] : await db.select({
    id: users.id, name: sql<string | null>`COALESCE(${users.displayName}, ${users.name})`, email: users.email, phone: users.phone,
    organisation: users.organizationName,
  }).from(users).where(inArray(users.id, userIds)).orderBy(users.id);
  const leadIds = [...links.leads.keys()];
  const leadRowsFound = leadIds.length === 0 ? [] : await db.select({
    id: guestLeads.id, name: guestLeads.name, email: guestLeads.email, phone: guestLeads.phone,
  }).from(guestLeads).where(inArray(guestLeads.id, leadIds)).orderBy(guestLeads.id);

  // Enquiries: the venue floor and the commercial team (canWorkEnquiry).
  if (floor || commercial) {
    for (const row of enquiryRows) {
      entries.push({
        kind: "enquiry", id: row.id, at: row.createdAt.toISOString(), route: `/enquiries/${row.id}`,
        summary: line("Enquiry", row.eventType, dateOf(row.preferredDate),
          row.estimatedGuests === null || row.estimatedGuests === 0 ? null : `${String(row.estimatedGuests)} guests`, row.state),
        facts: {
          state: row.state, type: row.eventType ?? undefined, day: row.preferredDate ?? undefined, guests: row.estimatedGuests ?? undefined,
          // The room an enquiry that names none is filed under is not the guest's choice.
          room: row.roomChosen ? row.room ?? undefined : undefined,
        },
      });
    }
  }

  if (commercial) {
    // Each deal's newest move, which dates the stage it stands at only where it
    // is the move that brought the deal there: making a deal writes a row from
    // "new" to "new", an imported deal may have no row for its stage, a stage
    // may have been written outside the desk, and one taken back out of the
    // archive was won or lost before that. Then no day is known, and none is
    // guessed from when the deal was last edited.
    const moves = dealIds.length === 0 ? [] : await db.select({
      dealId: opportunityStatusHistory.opportunityId, fromStage: opportunityStatusHistory.fromStage,
      toStage: opportunityStatusHistory.toStage, createdAt: opportunityStatusHistory.createdAt,
    }).from(opportunityStatusHistory)
      .where(inArray(opportunityStatusHistory.opportunityId, dealIds))
      .orderBy(desc(opportunityStatusHistory.createdAt), desc(opportunityStatusHistory.id));
    const newestMove = new Map<string, (typeof moves)[number]>();
    for (const move of moves) if (!newestMove.has(move.dealId)) newestMove.set(move.dealId, move);
    for (const deal of deals) {
      const move = newestMove.get(deal.id);
      entries.push({
        kind: "deal", id: deal.id, at: deal.createdAt.toISOString(), route: `/opportunities/${deal.id}`,
        summary: line("Deal", deal.title, deal.stage),
        facts: {
          title: deal.title, state: deal.stage, won: deal.won,
          ...(deal.valueMinor > 0 ? { amountMinor: deal.valueMinor, currency: deal.currency } : {}),
          day: deal.preferredDate ?? undefined, guests: deal.guests ?? undefined,
          ...(move !== undefined && move.toStage === deal.stage && move.fromStage !== deal.stage && move.fromStage !== "archived" ? { stateSince: move.createdAt.toISOString() } : {}),
        },
      });
    }
    if (dealIds.length > 0) {
      const tasks = await db.select().from(followUpTasks).where(inArray(followUpTasks.opportunityId, dealIds));
      for (const task of tasks) {
        const due = dateOf(task.dueAt);
        entries.push({
          kind: "follow-up", id: task.id, at: task.createdAt.toISOString(), route: `/opportunities/${task.opportunityId}`,
          summary: line("Follow-up", task.title, task.status, due === null ? null : `due ${due}`),
          facts: { title: task.title, state: task.status, dueAt: instant(task.dueAt), doneAt: instant(task.completedAt) },
        });
      }
    }

    const titleOf = new Map(proposalRows.map((row) => [row.id, row.title]));
    for (const proposal of proposalRows) {
      entries.push({
        kind: "proposal", id: proposal.id, at: proposal.createdAt.toISOString(), route: `/proposals/${proposal.id}`,
        summary: line("Proposal", proposal.title, proposal.status),
        facts: { title: proposal.title, state: proposal.status, sentAt: instant(proposal.sentAt), version: proposal.sentVersion ?? undefined },
      });
    }
    if (proposalIds.length > 0) {
      const versions = await db.select({
        id: proposalVersions.id, proposalId: proposalVersions.proposalId, version: proposalVersions.version, createdAt: proposalVersions.createdAt,
      }).from(proposalVersions).where(inArray(proposalVersions.proposalId, proposalIds));
      for (const version of versions) {
        entries.push({
          kind: "proposal-version", id: version.id, at: version.createdAt.toISOString(),
          route: `/proposals/${version.proposalId}/versions/${String(version.version)}`,
          summary: line(`Proposal version ${String(version.version)}`, titleOf.get(version.proposalId)),
          facts: { title: titleOf.get(version.proposalId), version: version.version },
        });
      }
      // Agreements as the contract read shows them: a version whose document
      // no longer matches its hash is left out, with its signature.
      const agreements = await db.select().from(proposalContractVersions)
        .where(and(inArray(proposalContractVersions.proposalId, proposalIds), eq(proposalContractVersions.venueId, venueId)));
      const sound = agreements.filter((row) => storedDocument(row) !== null);
      for (const agreement of sound) {
        entries.push({
          kind: "agreement", id: agreement.id, at: agreement.createdAt.toISOString(), route: `/proposals/${agreement.proposalId}/contract`,
          summary: line(`Agreement version ${String(agreement.version)}`, titleOf.get(agreement.proposalId)),
          facts: { title: titleOf.get(agreement.proposalId), version: agreement.version },
        });
      }
      const versionOf = new Map(sound.map((row) => [row.id, row]));
      for (const { row: signature, byHand, takenBackBy } of await signaturesOn(db, idsOf(sound))) {
        const agreement = versionOf.get(signature.contractVersionId);
        if (agreement === undefined) continue;
        const at = signature.signedAt.toISOString();
        const route = `/proposals/${agreement.proposalId}/contract`;
        const facts = { title: titleOf.get(agreement.proposalId), signer: signature.signerName, version: agreement.version };
        // One the venue wrote down is a kind of its own: a page from before them says its summary, and never
        // that a signature which was taken back stands.
        entries.push(byHand === null ? {
          kind: "signature", id: signature.id, at, route,
          summary: line("Agreement signed", signature.signerName, `version ${String(agreement.version)}`), facts,
        } : {
          kind: "recorded-signature", id: signature.id, at, route,
          summary: line("Agreement recorded as signed", signature.signerName, `version ${String(agreement.version)}`, takenBackBy === null ? null : "taken back"),
          facts: { ...facts, type: byHand.how, day: byHand.signedOn, ...(takenBackBy === null ? {} : { state: "taken_back" }) },
        });
      }
      const deposits = await db.select().from(proposalDepositRequests)
        .where(and(inArray(proposalDepositRequests.proposalId, proposalIds), eq(proposalDepositRequests.venueId, venueId)));
      const proposalOfDeposit = new Map(deposits.map((row) => [row.id, row.proposalId]));
      const records = await recordedPayments(db, proposalIds);
      for (const { row, direction, takenBackBy } of records) {
        entries.push({
          kind: "payment", id: row.id, at: row.recordedAt.toISOString(), route: `/proposals/${row.proposalId}/payments`,
          summary: line(direction === "received" ? "Payment recorded" : "Money given back", money(row.amountMinor, row.currency), takenBackBy === null ? null : "taken back"),
          facts: {
            title: titleOf.get(row.proposalId), amountMinor: row.amountMinor, currency: row.currency,
            type: direction, method: row.method ?? undefined, day: row.paidOn ?? undefined,
            ...(takenBackBy === null ? {} : { state: "taken_back" }),
          },
        });
      }
      const payments = deposits.length === 0 ? [] : await db.select().from(depositPayments)
        .where(and(inArray(depositPayments.depositRequestId, idsOf(deposits)), eq(depositPayments.venueId, venueId)));
      for (const deposit of deposits) {
        entries.push({
          kind: "deposit-request", id: deposit.id, at: deposit.createdAt.toISOString(), route: `/proposals/${deposit.proposalId}/deposit`,
          summary: line("Deposit asked", money(deposit.amountMinor, deposit.currency), deposit.cancelledAt === null ? null : "cancelled"),
          facts: {
            title: titleOf.get(deposit.proposalId), amountMinor: deposit.amountMinor, currency: deposit.currency,
            // Where it stands, as the deposit read says it.
            state: requestView(deposit, payments.filter((payment) => payment.depositRequestId === deposit.id), movementsOf(records, deposit.id)).state,
          },
        });
      }
      for (const payment of payments) {
        entries.push({
          kind: "deposit-payment", id: payment.id, at: payment.createdAt.toISOString(),
          route: `/proposals/${proposalOfDeposit.get(payment.depositRequestId) ?? ""}/deposit`,
          // The state the deposit read shows: never "paid" for a payment reported without its amount.
          summary: line("Deposit payment", money(payment.amountMinor, payment.currency), paymentView(payment).state.replace(/_/gu, " ")),
          facts: {
            title: titleOf.get(proposalOfDeposit.get(payment.depositRequestId) ?? ""), amountMinor: payment.amountMinor, currency: payment.currency,
            state: paymentView(payment).state,
          },
        });
      }
    }
  }

  // Events: the venue floor (canAccessInternalEvent).
  if (floor) {
    for (const event of eventRows) {
      entries.push({
        kind: "event", id: event.id, at: event.createdAt.toISOString(), route: `/events/${event.id}`,
        summary: line("Event", event.name, event.status, dateOf(event.startsAt)),
        facts: { title: event.name, state: event.status, startsAt: instant(event.startsAt), endsAt: instant(event.endsAt), eventId: event.id },
      });
    }
  }

  // Bookings: whoever reads the Diary.
  if (diary) {
    for (const booking of bookingRows) {
      entries.push({
        kind: "booking", id: booking.id, at: booking.createdAt.toISOString(), route: `/bookings/${booking.id}`,
        summary: line("Diary", booking.title, booking.kind, booking.status, dateOf(booking.startsAt)),
        facts: {
          title: booking.title, state: deriveBookingState(booking.kind, booking.status), type: booking.kind,
          startsAt: instant(booking.startsAt), endsAt: instant(booking.endsAt), room: booking.room ?? undefined,
          rank: booking.rank ?? undefined, joint: booking.joint, bookingId: booking.id,
        },
      });
    }
  }

  // What the team wrote down (services/note-links.ts): on their deals, and on
  // them, their enquiries, their events, their bookings and the organisations
  // they belong to, each shown to
  // whoever may read a thing of theirs that it is on, once, and opened there.
  // The kind keeps the name it had when a note could only be on a deal, so
  // the page of an earlier release still reads it.
  const things = noteThingsOf(links, history);
  const written = notesOnAny(actor, venueId, things);
  const notes = written === null ? [] : await db.select().from(activities).where(written);
  for (const note of notes) {
    const on = { deal: note.opportunityId, enquiry: note.enquiryId, event: note.eventId, booking: note.bookingId, contact: note.contactId, organisation: note.clientAccountId };
    const [route] = NOTE_DESKS.flatMap(([kind, desk]) => {
      const id = on[kind];
      if (id === null || !things[kind].includes(id) || !NOTE_ON[kind].allows(actor, venueId)) return [];
      return kind === "organisation" ? contactIds.slice(0, 1).map((person) => `/${desk}/${person}`) : [`/${desk}/${id}`];
    });
    if (route === undefined) continue;
    entries.push({
      kind: "deal-note", id: note.id, at: note.createdAt.toISOString(), route,
      summary: line(note.type.charAt(0).toUpperCase() + note.type.slice(1), firstLine(note.body)),
      facts: { type: note.type, text: firstLine(note.body) },
    });
  }

  // Requests: about their events or bookings, or asked by them; each as the
  // request's own audience admits the caller.
  const requestReach: SQL[] = [];
  if (eventIds.length > 0) requestReach.push(inArray(requests.eventId, eventIds));
  if (bookingIds.length > 0) requestReach.push(inArray(requests.bookingId, bookingIds));
  if (userIds.length > 0) requestReach.push(inArray(requests.requestedByUserId, userIds));
  const requestRows = requestReach.length === 0 ? [] : await db.select().from(requests)
    .where(and(eq(requests.venueId, venueId), or(...requestReach)));
  for (const request of requestRows) {
    if (!canSeeRequest(actor, request)) continue;
    entries.push({
      kind: "request", id: request.id, at: request.createdAt.toISOString(), route: `/requests/${request.id}`,
      summary: line("Request", request.kind, request.quantity === null ? null : String(request.quantity),
        request.detail === null ? null : firstLine(request.detail, 100), request.state),
      facts: {
        type: request.kind, state: request.state, outcome: request.outcome ?? undefined, quantity: request.quantity ?? undefined,
        text: request.detail === null ? undefined : firstLine(request.detail, 100),
        eventId: request.eventId ?? undefined, bookingId: request.bookingId ?? undefined,
      },
    });
  }

  // Conversations: about their events, bookings or requests, or about them;
  // each as its audience admits the caller.
  const requestIds = idsOf(requestRows);
  const threadReach: SQL[] = [];
  if (eventIds.length > 0) threadReach.push(inArray(threads.eventId, eventIds));
  if (bookingIds.length > 0) threadReach.push(inArray(threads.bookingId, bookingIds));
  if (requestIds.length > 0) threadReach.push(inArray(threads.requestId, requestIds));
  if (userIds.length > 0) threadReach.push(inArray(threads.subjectUserId, userIds));
  const threadRows = threadReach.length === 0 ? [] : await db.select().from(threads)
    .where(and(eq(threads.venueId, venueId), or(...threadReach)));
  for (const thread of threadRows) {
    if (!threadAudienceAdmits(actor, thread, { holdsEventLink: false })) continue;
    entries.push({
      kind: "conversation", id: thread.id, at: thread.createdAt.toISOString(), route: `/threads/${thread.id}`,
      summary: line("Conversation", thread.title ?? thread.subject, thread.audience === "staff-private" ? "staff only" : "with the client",
        `${String(thread.messageCount)} ${thread.messageCount === 1 ? "message" : "messages"}`),
      facts: {
        title: thread.title ?? undefined, type: thread.audience, messages: thread.messageCount,
        eventId: thread.eventId ?? undefined, bookingId: thread.bookingId ?? undefined,
      },
    });
  }

  entries.sort((a, b) => (a.at === b.at ? (a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind.localeCompare(b.kind)) : a.at.localeCompare(b.at)));

  const records: PersonRef[] = [
    ...people.map((row) => ({ kind: "contact" as const, id: row.id })),
    ...userRows.map((row) => ({ kind: "user" as const, id: row.id })),
    ...leadRowsFound.map((row) => ({ kind: "lead" as const, id: row.id })),
  ];
  const inTheBook = (kind: "email" | "phone"): string[] => points.flatMap((point) => (point.kind === kind ? [point.written] : []));
  const addresses = distinctBy([
    ...inTheBook("email"), ...people.map((row) => row.email), ...userRows.map((row) => row.email), ...leadRowsFound.map((row) => row.email),
  ], normaliseEmail);
  // Last, what only an enquiry says: a returning guest's new number is on it alone.
  const given = givenOnEnquiries(floor || commercial ? enquiryRows.map((row) => ({
    email: row.email, phone: row.guestPhone, othersAddress: row.userId === null || links.users.has(row.userId) ? null : row.sentFrom,
  })) : []);
  // The addresses the page shows as theirs, and so the ones it says other enquiries came from.
  const emails = distinctBy([...addresses, ...given.emails], normaliseEmail);
  const name = people[0]?.name ?? userRows.find((row) => row.name !== null)?.name
    ?? leadRowsFound.find((row) => row.name !== null)?.name ?? enquiryRows[0]?.name ?? null;
  return {
    status: "live",
    complete: links.complete,
    person: {
      name,
      emails,
      phones: distinctBy([
        ...inTheBook("phone"), ...people.map((row) => row.phone), ...userRows.map((row) => row.phone), ...leadRowsFound.map((row) => row.phone),
        ...given.phones,
      ], normalisePhone),
      records,
      organisation: people.find((row) => row.organisation !== null)?.organisation
        ?? userRows.find((row) => row.organisation !== null && row.organisation.trim() !== "")?.organisation ?? null,
      role: people.find((row) => row.role !== null && row.role.trim() !== "")?.role ?? null,
    },
    entries,
    enquiriesElsewhere: await countEnquiriesElsewhere(db, venueId, userIds, emails, enquiryIds),
    layouts: ownedLayouts,
  };
}

/** How many of the venue's enquiries came from these accounts, or from these
 *  addresses however they were typed, and are not among those shown. An
 *  enquiry sent signed in keeps its address in `email` alone; a visitor's has
 *  it in `guest_email` too. */
async function countEnquiriesElsewhere(
  db: PeopleConn,
  venueId: string,
  accounts: readonly string[],
  addresses: readonly string[],
  shown: readonly string[],
): Promise<number> {
  const keys = addresses.flatMap((address) => normaliseEmail(address) ?? []);
  const from: SQL[] = [];
  if (accounts.length > 0) from.push(inArray(enquiries.userId, [...accounts]));
  if (keys.length > 0) from.push(...[enquiries.guestEmail, enquiries.email].map((address) => inArray(sql`lower(btrim(${address}))`, keys)));
  if (from.length === 0) return 0;
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(enquiries)
    .where(and(eq(enquiries.venueId, venueId), or(...from), shown.length === 0 ? undefined : notInArray(enquiries.id, [...shown])));
  return row?.count ?? 0;
}
