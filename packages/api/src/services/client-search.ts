import { and, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Database } from "../db/client.js";
import type { PeopleConn } from "./people-records.js";
import { instantInJson, listsTogether, named } from "../utils/lists-together.js";
import { outerColumn } from "../utils/outer-column.js";
import { normalisePhone } from "@omnitwin/types";
import { dealWasWonSql } from "./commercial-pipeline.js";
import {
  clientAccounts,
  configurations,
  contacts,
  guestLeads,
  opportunities,
  proposals,
  spaces,
  users,
} from "../db/schema.js";

// ---------------------------------------------------------------------------
// Client search (T-635, roadmap X1).
//
// Staff look a client up while the client is on the phone, and a name is often
// heard rather than read. A row matches when one of its names contains the
// words typed, or, for four letters or more, when pg_trgm's word similarity
// (migration 0081) reaches 0.6: "Mcdonald" finds "Fiona MacDonald" (0.67),
// "Hendersen" finds "Ailsa Henderson" (0.70), and "Robertson" finds neither
// (0). Shorter queries match by substring alone, where trigrams cannot tell
// a name from noise. The closest come first, and of two that are equally close
// and of one name always the same one (its id is the last key of every order).
//
// The seven lists are one question to the database (listsTogether). Each finds
// its rows through a trigram index (migration client_search_indexes), not by
// reading its whole table. What an index narrows a list to always stands beside
// the exact test, never in its place.
//
// The venue floor (hallkeepers included) finds people, leads and layouts, as
// before. Contacts, accounts, deals and proposals are the commercial record,
// so only the commercial roles find those (goal 18 §6 decision 6b).
// ---------------------------------------------------------------------------

export const FUZZY_MIN_LENGTH = 4;
export const WORD_SIMILARITY_THRESHOLD = 0.6;
const LIMIT = 20;

export interface ClientSearchScope {
  /** The venue searched, or null for a platform admin, who searches all. */
  readonly venueId: string | null;
  /** Whether the searcher may see the commercial record. */
  readonly commercial: boolean;
  /** Who searches, and whether every layout found is theirs to open (the
   *  venue's floor). Sales find a layout by its name too, and open only their
   *  own and a guest's public one. */
  readonly reader: { readonly id: string; readonly opensEveryLayout: boolean };
}

/** Fewest digits a query needs before it is taken for a phone number. */
const PHONE_SEARCH_MIN_DIGITS = 6;

/**
 * The digits to look for in phone points, or null when the query is not a
 * phone number: it holds a letter, or fewer than six digits once typed the way
 * points are stored (a leading +44 or 0044 is the national 0, any other +
 * is dropped, spaces and punctuation go). The People Book's search and the
 * Clients desk's read a number alike.
 */
export function phoneDigits(query: string): string | null {
  if (/\p{L}/u.test(query)) return null;
  const digits = normalisePhone(query)?.replace(/\D/g, "") ?? "";
  return digits.length >= PHONE_SEARCH_MIN_DIGITS ? digits : null;
}

/** `%text%` for ILIKE, with the query's own wildcards taken literally. */
export function containsPattern(query: string): string {
  return `%${query.replace(/[\\%_]/gu, (character) => `\\${character}`)}%`;
}

export interface Matcher {
  /** True when any of the columns matches. */
  readonly where: (...columns: readonly (AnyPgColumn | SQL)[]) => SQL;
  /** `where`, narrowed so that a trigram index on the columns finds the rows: only after setForSearch. */
  readonly found: (...columns: readonly (AnyPgColumn | SQL)[]) => SQL;
  /** How well the best of the columns matches, for ordering (1 for a substring). */
  readonly rank: (...columns: readonly (AnyPgColumn | SQL)[]) => SQL<number>;
}

export function matcher(query: string): Matcher {
  const pattern = containsPattern(query);
  const lowered = query.toLowerCase();
  const fuzzy = query.length >= FUZZY_MIN_LENGTH;
  const close = (column: AnyPgColumn | SQL): SQL => sql`word_similarity(${lowered}, lower(${column})) >= ${WORD_SIMILARITY_THRESHOLD}`;
  const one = (column: AnyPgColumn | SQL): SQL => fuzzy
    ? sql`(${column} ILIKE ${pattern} OR ${close(column)})`
    : sql`${column} ILIKE ${pattern}`;
  // `<%` is the same comparison, and the form an index can answer; its limit is a setting.
  const narrowed = (column: AnyPgColumn | SQL): SQL => fuzzy
    ? sql`(${column} ILIKE ${pattern} OR (${lowered}::text <% ${column} AND ${close(column)}))`
    : one(column);
  const score = (column: AnyPgColumn | SQL): SQL =>
    sql`COALESCE(CASE WHEN ${column} ILIKE ${pattern} THEN 1 ELSE word_similarity(${lowered}, lower(${column})) END, 0)`;
  return {
    where: (...columns) => sql`(${sql.join(columns.map(one), sql` OR `)})`,
    found: (...columns) => sql`(${sql.join(columns.map(narrowed), sql` OR `)})`,
    rank: (...columns) => sql<number>`GREATEST(${sql.join(columns.map(score), sql`, `)})`,
  };
}

/**
 * What the search needs of PostgreSQL, for the caller's transaction alone: a
 * plain SET would stay on the pooled connection for whoever is given it next.
 *
 * - The limit that `<%` compares with is this search's, whatever the
 *   database's own is.
 * - The price of a page read out of order is that of a disk that need not
 *   turn. The planner does not know how dear it is to compare words, so at the
 *   default price it takes reading a whole table for the cheaper way.
 * - The just-in-time compiler is off, as in the 24-month pass: it can take
 *   longer over a long statement than the statement does.
 */
async function setForSearch(db: PeopleConn): Promise<void> {
  await db.execute(sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(WORD_SIMILARITY_THRESHOLD)}, true),
    set_config('random_page_cost', '1.1', true), set_config('jit', 'off', true)`);
}

/** A guest lead's columns as a venue check reads them: the outer query's
 *  guest_leads row, or a row of it under an alias. */
export interface GuestLeadColumns {
  readonly email: SQL;
  readonly name: SQL;
  readonly phone: SQL;
  readonly firstEnquiryId: SQL;
  readonly createdAt: SQL;
  readonly updatedAt: SQL;
}

/** The outer query's guest lead, named with its table for the subqueries. */
export const OUTER_GUEST_LEAD: GuestLeadColumns = {
  email: outerColumn(guestLeads.email),
  name: outerColumn(guestLeads.name),
  phone: outerColumn(guestLeads.phone),
  firstEnquiryId: outerColumn(guestLeads.firstEnquiryId),
  createdAt: outerColumn(guestLeads.createdAt),
  updatedAt: outerColumn(guestLeads.updatedAt),
};

/**
 * Whether a guest lead's words (its name and phone) were given to this venue,
 * so the venue's team may read the lead.
 *
 * guest_leads names no venue: one row per email, written by the first public
 * enquiry from it anywhere, and never changed since (T-665). Before that, a
 * later enquiry at any venue wrote its name and phone over the row and moved
 * updated_at off created_at. So a row is the venue's when it is unchanged and
 * its first enquiry is the venue's, or when every enquiry under its email is
 * the venue's and the words are ones the venue was given: the enquiry that
 * first wrote the row is still there (an erasure at another venue deletes
 * that venue's enquiries and keeps the lead while any enquiry anywhere uses
 * the address, so the words of an erased guest would otherwise pass to the
 * venue that remains), and words written over it later are the guest name
 * and phone of one of the venue's own enquiries under it. Any other row
 * cannot be tied to one venue without a venue column: no venue's team reads
 * it, only a platform admin.
 */
export function leadGivenToVenue(lead: GuestLeadColumns, venueId: SQL | string): SQL {
  return sql`(
    (${lead.updatedAt} = ${lead.createdAt}
      AND EXISTS (SELECT 1 FROM enquiries origin WHERE origin.id = ${lead.firstEnquiryId} AND origin.venue_id = ${venueId}))
    OR (EXISTS (SELECT 1 FROM enquiries ours WHERE ours.guest_email = ${lead.email} AND ours.venue_id = ${venueId})
      AND NOT EXISTS (SELECT 1 FROM enquiries theirs WHERE theirs.guest_email = ${lead.email} AND theirs.venue_id <> ${venueId})
      AND (${lead.firstEnquiryId} IS NULL OR EXISTS (SELECT 1 FROM enquiries writer WHERE writer.id = ${lead.firstEnquiryId}))
      AND (${lead.updatedAt} = ${lead.createdAt} OR (
        (${lead.name} IS NULL OR EXISTS (SELECT 1 FROM enquiries said WHERE said.guest_email = ${lead.email}
          AND said.venue_id = ${venueId} AND said.guest_name = ${lead.name}))
        AND (${lead.phone} IS NULL OR EXISTS (SELECT 1 FROM enquiries said WHERE said.guest_email = ${lead.email}
          AND said.venue_id = ${venueId} AND said.guest_phone = ${lead.phone})))))
  )`;
}

/** A user belongs to the venue's record when they have a layout or an
 *  enquiry there, as the Clients desk's user profile requires. */
export function userAtVenue(userId: AnyPgColumn | SQL, venueId: string): SQL {
  return sql`(
    EXISTS (SELECT 1 FROM configurations c WHERE c.user_id = ${userId} AND c.venue_id = ${venueId} AND c.deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM enquiries e WHERE e.user_id = ${userId} AND e.venue_id = ${venueId})
  )`;
}

/**
 * A stored phone as the People Book keeps one (normalisePhone): digits only,
 * a leading +44 or 0044 read as the national 0. Users and guest leads keep
 * the phone as it was typed, so it is put in that form here to be compared.
 */
export function nationalPhoneDigits(column: AnyPgColumn | SQL): SQL {
  const digits = sql`regexp_replace(COALESCE(${column}, ''), '[^0-9]', '', 'g')`;
  const national = (from: number): SQL =>
    sql`(CASE WHEN substr(${digits}, ${from}) LIKE '0%' THEN substr(${digits}, ${from}) ELSE '0' || substr(${digits}, ${from}) END)`;
  // As normalisePhone: the digits are taken first, so "+ 44 7700" is +44 too.
  return sql`(CASE
    WHEN btrim(COALESCE(${column}, '')) LIKE '+%' AND ${digits} LIKE '44%' THEN ${national(3)}
    WHEN btrim(COALESCE(${column}, '')) LIKE '+%' THEN ${digits}
    WHEN ${digits} LIKE '0044%' THEN ${national(5)}
    ELSE ${digits} END)`;
}

/** Whether a stored phone holds the digits asked for; never for a query that
 *  is not a phone number (phoneDigits). */
function phoneHolds(digits: string | null, column: AnyPgColumn | SQL): SQL {
  if (digits === null) return sql`FALSE`;
  // The national form is the digits as typed, or a 0 before what follows the
  // country code: so the digits as typed hold these without a leading 0. The
  // trigram indexes of users and guest_leads are on this expression, and serve it
  // only while it is written the same way in both places.
  const typed = sql`regexp_replace(${column}, '[^0-9]', '', 'g')`;
  return sql`(${typed} LIKE ${`%${digits.replace(/^0/u, "")}%`} AND strpos(${nationalPhoneDigits(column)}, ${digits}) > 0)`;
}

// What a row of each list is. An id is any text: a row made by hand need not have an id of the kind the app makes.
const UserFound = z.object({
  id: z.string(), displayName: z.string().nullable(), organizationName: z.string().nullable(), email: z.string(), phone: z.string().nullable(),
  /** The name the account goes by: its display name, else its name. */
  name: z.string().nullable(),
  configurationCount: z.number(), enquiryCount: z.number(),
  /** How well the row matched, 0 to 1 (a phone or a substring is 1). */
  rank: z.number(),
});
const GuestLeadFound = z.object({
  id: z.string(), email: z.string(), phone: z.string().nullable(), name: z.string().nullable(), enquiryCount: z.number(),
  convertedToUserId: z.string().nullable(), rank: z.number(),
});
const ConfigurationFound = z.object({
  id: z.string(), name: z.string(), spaceName: z.string().nullable(), userName: z.string().nullable(), createdAt: instantInJson,
  /** Whether the planner opens it for whoever searched. */
  opens: z.boolean(),
});
const ContactFound = z.object({
  id: z.string(), name: z.string(), email: z.string().nullable(), phone: z.string().nullable(), accountName: z.string().nullable(),
  rank: z.number(),
});
const AccountFound = z.object({ id: z.string(), name: z.string(), accountType: z.string(), primaryContactId: z.string().nullable() });
const DealFound = z.object({
  id: z.string(), title: z.string(), stage: z.string(), preferredDate: z.string().nullable(), guestCount: z.number().nullable(),
  contactName: z.string().nullable(),
});
const ProposalFound = z.object({
  id: z.string(), title: z.string(), status: z.string(), currentVersion: z.number(), opportunityId: z.string().nullable(),
  sentAt: instantInJson.nullable(),
});

export interface ClientSearchResults {
  readonly users: readonly z.infer<typeof UserFound>[];
  readonly guestLeads: readonly z.infer<typeof GuestLeadFound>[];
  readonly configurations: readonly z.infer<typeof ConfigurationFound>[];
  readonly contacts: readonly z.infer<typeof ContactFound>[];
  readonly accounts: readonly z.infer<typeof AccountFound>[];
  readonly deals: readonly z.infer<typeof DealFound>[];
  readonly proposals: readonly z.infer<typeof ProposalFound>[];
}

/** The seven lists, in the caller's transaction: what the search sets holds until that ends. */
export async function searchClients(db: PeopleConn, query: string, scope: ClientSearchScope): Promise<ClientSearchResults> {
  const match = matcher(query);
  // A query that is a phone number also finds whoever holds it.
  const digits = phoneDigits(query);
  const { venueId } = scope;
  const inVenue = (column: AnyPgColumn): SQL | undefined => (venueId === null ? undefined : eq(column, venueId));

  // People who have a layout or an enquiry at this venue.
  const userName = sql`COALESCE(${users.displayName}, ${users.name})`;
  const venueUsers = venueId === null ? undefined : sql`(
    EXISTS (SELECT 1 FROM configurations c WHERE c.user_id = ${outerColumn(users.id)} AND c.venue_id = ${venueId} AND c.deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM enquiries e WHERE e.user_id = ${outerColumn(users.id)} AND e.venue_id = ${venueId})
  )`;
  const userPhone = phoneHolds(digits, users.phone);
  const userRank = sql<number>`GREATEST(${match.rank(userName, users.organizationName, users.email)}, CASE WHEN ${userPhone} THEN 1 ELSE 0 END)`;
  const usersQuery = db.select(named({
    id: users.id,
    displayName: users.displayName,
    organizationName: users.organizationName,
    email: users.email,
    phone: users.phone,
    name: sql<string | null>`${userName}`,
    configurationCount: venueId === null
      ? sql<number>`(SELECT count(*)::int FROM configurations c WHERE c.user_id = ${outerColumn(users.id)} AND c.deleted_at IS NULL)`
      : sql<number>`(SELECT count(*)::int FROM configurations c WHERE c.user_id = ${outerColumn(users.id)} AND c.venue_id = ${venueId} AND c.deleted_at IS NULL)`,
    enquiryCount: venueId === null
      ? sql<number>`(SELECT count(*)::int FROM enquiries e WHERE e.user_id = ${outerColumn(users.id)})`
      : sql<number>`(SELECT count(*)::int FROM enquiries e WHERE e.user_id = ${outerColumn(users.id)} AND e.venue_id = ${venueId})`,
    rank: userRank,
  }))
    .from(users)
    .where(and(or(match.found(userName, users.organizationName, users.email), userPhone), venueUsers))
    .orderBy(desc(userRank), users.email, users.id)
    .limit(LIMIT);

  // A lead is found only by the venue its name and phone were given to (see
  // leadGivenToVenue); its guest email is permanent, so a lead whose layout
  // was later claimed is still found.
  const venueLeads = venueId === null ? undefined : leadGivenToVenue(OUTER_GUEST_LEAD, venueId);
  const leadPhone = phoneHolds(digits, guestLeads.phone);
  const leadRank = sql<number>`GREATEST(${match.rank(guestLeads.name, guestLeads.email)}, CASE WHEN ${leadPhone} THEN 1 ELSE 0 END)`;
  const leadsQuery = db.select(named({
    id: guestLeads.id,
    email: guestLeads.email,
    phone: guestLeads.phone,
    name: guestLeads.name,
    enquiryCount: venueId === null
      ? sql<number>`(SELECT count(*)::int FROM enquiries e WHERE e.guest_email = ${outerColumn(guestLeads.email)})`
      : sql<number>`(SELECT count(*)::int FROM enquiries e WHERE e.guest_email = ${outerColumn(guestLeads.email)} AND e.venue_id = ${venueId})`,
    // The account a lead became is named only when it is the venue's too: an
    // account that only ever dealt with another venue is not this one's to show.
    convertedToUserId: venueId === null
      ? guestLeads.convertedToUserId
      : sql<string | null>`(CASE WHEN ${userAtVenue(outerColumn(guestLeads.convertedToUserId), venueId)}
          THEN ${outerColumn(guestLeads.convertedToUserId)} END)`,
    rank: leadRank,
  }))
    .from(guestLeads)
    .where(and(or(match.found(guestLeads.name, guestLeads.email), leadPhone), venueLeads))
    .orderBy(desc(leadRank), guestLeads.email, guestLeads.id)
    .limit(LIMIT);

  const configurationsQuery = db.select(named({
    id: configurations.id,
    name: configurations.name,
    spaceName: spaces.name,
    userName: sql<string | null>`(SELECT u.name FROM users u WHERE u.id = ${outerColumn(configurations.userId)})`,
    createdAt: configurations.createdAt,
    // As the planner's two reads have it: an owner's or the floor's
    // (canAccessResource), or a guest's plan nobody has claimed.
    opens: scope.reader.opensEveryLayout
      ? sql<boolean>`TRUE`
      : sql<boolean>`(${configurations.isPublicPreview} OR ${configurations.userId} IS NOT DISTINCT FROM ${scope.reader.id}::uuid)`,
  }))
    .from(configurations)
    .leftJoin(spaces, eq(spaces.id, configurations.spaceId))
    .where(and(match.found(configurations.name), isNull(configurations.deletedAt), inVenue(configurations.venueId)))
    .orderBy(desc(match.rank(configurations.name)), desc(configurations.createdAt), configurations.id)
    .limit(LIMIT);

  // A person holds a phone as a point of theirs, stored normalised (0098).
  const contactPhone = digits === null ? sql`FALSE` : sql`EXISTS (
    SELECT 1 FROM contact_points p
    WHERE p.contact_id = ${outerColumn(contacts.id)} AND p.venue_id = ${outerColumn(contacts.venueId)}
      AND p.kind = 'phone' AND strpos(p.value, ${digits}) > 0
  )`;
  // The same, found through the points' own index first.
  const holdsPhone = digits === null ? sql`FALSE` : sql`(${outerColumn(contacts.id)} = ANY(ARRAY(
    SELECT p.contact_id FROM contact_points p WHERE p.kind = 'phone' AND p.value LIKE ${`%${digits}%`}
  )) AND ${contactPhone})`;
  const contactRank = sql<number>`GREATEST(${match.rank(contacts.name, contacts.email)}, CASE WHEN ${contactPhone} THEN 1 ELSE 0 END)`;
  const contactsQuery = db.select(named({
    id: contacts.id,
    name: contacts.name,
    email: contacts.email,
    phone: contacts.phone,
    accountName: clientAccounts.name,
    rank: contactRank,
  }))
    .from(contacts)
    // The organisation at the person's own venue: its key checks the id alone.
    .leftJoin(clientAccounts, and(
      eq(clientAccounts.id, contacts.clientAccountId), eq(clientAccounts.venueId, contacts.venueId), isNull(clientAccounts.deletedAt),
    ))
    .where(and(or(match.found(contacts.name, contacts.email), holdsPhone), isNull(contacts.deletedAt), inVenue(contacts.venueId)))
    .orderBy(desc(contactRank), contacts.name, contacts.id)
    .limit(LIMIT);

  const accountsQuery = db.select(named({
    id: clientAccounts.id,
    name: clientAccounts.name,
    accountType: clientAccounts.accountType,
    primaryContactId: clientAccounts.primaryContactId,
  }))
    .from(clientAccounts)
    .where(and(match.found(clientAccounts.name), isNull(clientAccounts.deletedAt), inVenue(clientAccounts.venueId)))
    .orderBy(desc(match.rank(clientAccounts.name)), clientAccounts.name, clientAccounts.id)
    .limit(LIMIT);

  // A deal is found by its title, or by the name of its client.
  const dealsQuery = db.select(named({
    id: opportunities.id,
    title: opportunities.title,
    stage: opportunities.stage,
    preferredDate: opportunities.preferredDate,
    guestCount: opportunities.guestCount,
    contactName: contacts.name,
  }))
    .from(opportunities)
    // The client at the deal's own venue: its key checks the id alone.
    .leftJoin(contacts, and(
      eq(contacts.id, opportunities.primaryContactId), eq(contacts.venueId, opportunities.venueId), isNull(contacts.deletedAt),
    ))
    .where(and(
      // First what the two indexes find, then the test itself.
      or(match.found(opportunities.title), sql`${outerColumn(opportunities.primaryContactId)} = ANY(ARRAY(
        SELECT named.id FROM contacts named WHERE ${match.found(sql`named.name`)}
      ))`),
      or(match.where(opportunities.title), match.where(sql`COALESCE(${contacts.name}, '')`)),
      isNull(opportunities.deletedAt),
      inVenue(opportunities.venueId),
    ))
    .orderBy(desc(match.rank(opportunities.title, sql`COALESCE(${contacts.name}, '')`)), desc(opportunities.updatedAt), opportunities.id)
    .limit(LIMIT);

  const proposalsQuery = db.select(named({
    id: proposals.id,
    title: proposals.title,
    status: proposals.status,
    currentVersion: proposals.currentVersion,
    opportunityId: proposals.opportunityId,
    sentAt: proposals.sentAt,
  }))
    .from(proposals)
    .where(and(match.found(proposals.title), isNull(proposals.deletedAt), inVenue(proposals.venueId)))
    .orderBy(desc(match.rank(proposals.title)), desc(proposals.updatedAt), proposals.id)
    .limit(LIMIT);

  await setForSearch(db);
  return listsTogether(db, {
    users: { row: UserFound, query: usersQuery },
    guestLeads: { row: GuestLeadFound, query: leadsQuery },
    configurations: { row: ConfigurationFound, query: configurationsQuery },
    contacts: { row: ContactFound, query: scope.commercial ? contactsQuery : null },
    accounts: { row: AccountFound, query: scope.commercial ? accountsQuery : null },
    deals: { row: DealFound, query: scope.commercial ? dealsQuery : null },
    proposals: { row: ProposalFound, query: scope.commercial ? proposalsQuery : null },
  });
}

// ---------------------------------------------------------------------------
// A contact's profile: who they are, their organisation, their deals and the
// proposals on them. The commercial record, so the commercial roles only; a
// contact at another venue is answered as not found, never as forbidden.
// ---------------------------------------------------------------------------

export interface ContactProfile {
  readonly contact: {
    id: string; venueId: string; name: string; email: string | null; phone: string | null; roleLabel: string | null;
    sourceEnquiryId: string | null; createdAt: Date;
    account: { id: string; name: string } | null;
  };
  readonly deals: readonly {
    id: string; title: string; stage: string; preferredDate: string | null; guestCount: number | null;
    estimatedValueMinor: number; currency: string; updatedAt: Date;
    /** Won, or archived after it was won (dealWasWonSql): what the client's
     *  won figure counts. */
    won: boolean;
  }[];
  readonly proposals: readonly {
    id: string; opportunityId: string | null; title: string; status: string; currentVersion: number; sentAt: Date | null;
    /** The version the client was last sent (migration 0082); a version
     *  saved since, while changes are asked for, has not been sent. */
    sentVersion: number | null;
  }[];
}

export async function contactProfile(db: Database, contactId: string, venueId: string | null): Promise<ContactProfile | null> {
  const [row] = await db.select({
    id: contacts.id,
    venueId: contacts.venueId,
    name: contacts.name,
    email: contacts.email,
    phone: contacts.phone,
    roleLabel: contacts.roleLabel,
    sourceEnquiryId: contacts.sourceEnquiryId,
    createdAt: contacts.createdAt,
    accountId: clientAccounts.id,
    accountName: clientAccounts.name,
  })
    .from(contacts)
    .leftJoin(clientAccounts, and(
      eq(clientAccounts.id, contacts.clientAccountId), eq(clientAccounts.venueId, contacts.venueId), isNull(clientAccounts.deletedAt),
    ))
    .where(and(eq(contacts.id, contactId), isNull(contacts.deletedAt), venueId === null ? undefined : eq(contacts.venueId, venueId)))
    .limit(1);
  if (row === undefined) return null;
  const deals = await db.select({
    id: opportunities.id,
    title: opportunities.title,
    stage: opportunities.stage,
    preferredDate: opportunities.preferredDate,
    guestCount: opportunities.guestCount,
    estimatedValueMinor: opportunities.estimatedValueMinor,
    currency: opportunities.currency,
    updatedAt: opportunities.updatedAt,
    won: dealWasWonSql(),
  })
    .from(opportunities)
    .where(and(eq(opportunities.primaryContactId, row.id), eq(opportunities.venueId, row.venueId), isNull(opportunities.deletedAt)))
    .orderBy(desc(opportunities.updatedAt));
  const dealIds = deals.map((deal) => deal.id);
  const dealProposals = dealIds.length === 0 ? [] : await db.select({
    id: proposals.id,
    opportunityId: proposals.opportunityId,
    title: proposals.title,
    status: proposals.status,
    currentVersion: proposals.currentVersion,
    sentAt: proposals.sentAt,
    sentVersion: proposals.sentVersion,
  })
    .from(proposals)
    .where(and(inArray(proposals.opportunityId, dealIds), eq(proposals.venueId, row.venueId), isNull(proposals.deletedAt)))
    .orderBy(desc(proposals.updatedAt));
  const { accountId, accountName, ...contact } = row;
  return {
    contact: { ...contact, account: accountId === null || accountName === null ? null : { id: accountId, name: accountName } },
    deals,
    proposals: dealProposals,
  };
}
