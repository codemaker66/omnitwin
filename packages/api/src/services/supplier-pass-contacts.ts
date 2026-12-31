import { and, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { emailSends, supplierCoordinationPacks, supplierCoordinationShareTokens } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { outerColumn } from "../utils/outer-column.js";
import type { EmailTransaction } from "./email.js";
import { mentionPatternsInAnyCase, namesThem } from "./people-erasure-text.js";
import { PASS_EMAIL_KIND } from "./supplier-pass-emailed.js";

// ---------------------------------------------------------------------------
// Whom a supplier's pass went to, taken out of what is kept of it: the name,
// the address and the phone on the pass, and the address on the record of
// each of its emails. The pass, the firm's name on it and that it was sent,
// when and by whom are the venue's record of the event, and stay.
//
// Two things take them out: the night after a supplier's contact for the day
// goes (supplier-arrival-retention.ts), and the erasure of a person
// (people-erasure.ts). A pass is taken before its emails' records, as a press
// that sends one takes them.
// ---------------------------------------------------------------------------

const packs = supplierCoordinationPacks;
const links = supplierCoordinationShareTokens;
const NO_CONTACT = { contactName: null, contactEmail: null, contactPhone: null } as const;

const holdsAContact = sql`(${packs.contactName} IS NOT NULL OR ${packs.contactEmail} IS NOT NULL OR ${packs.contactPhone} IS NOT NULL)`;

/** The keys of the emails that carried these passes. */
const emailKeysOf = (which: SQL): SQL => sql`(
  SELECT ${`${PASS_EMAIL_KIND}:`}::text || ${links.packId}::text || ':' || ${links.id}::text
  FROM ${links} INNER JOIN ${packs} ON ${packs.id} = ${links.packId} WHERE ${which})`;

/** Takes the address off these records. A refusal's words can quote it, so only its number is left of them. */
async function clearRecipients(tx: EmailTransaction, which: SQL): Promise<readonly string[]> {
  const cleared = await tx.update(emailSends)
    .set({ recipient: "", lastError: sql`substring(${emailSends.lastError} from '^[0-9]{3}')` })
    .where(and(ne(emailSends.recipient, ""), which))
    .returning({ key: emailSends.idempotencyKey });
  return cleared.map(({ key }) => key.split(":")[1] ?? "");
}

/** The moment a pass's event was over: the end of its last booking, whatever became of that; the event's own times where
 *  it never had one; and the pass's own last day where its event has none. */
const lastDayOfPass = sql`coalesce(
  (SELECT max(held."ends_at") FROM "bookings" AS held WHERE held."event_id" = ${outerColumn(packs.eventId)}),
  (SELECT coalesce(served."ends_at", served."starts_at") FROM "events" AS served WHERE served."id" = ${outerColumn(packs.eventId)}),
  ${packs.expiresAt}, ${packs.createdAt})`;

/** The passes of events that were over before `cutoff`, and the emails that carried them. */
function lapsedBefore(cutoff: Date): { readonly pass: SQL; readonly email: SQL } {
  const pass = sql`${lastDayOfPass} < ${cutoff.toISOString()}::timestamptz`;
  return { pass, email: sql`${emailSends.idempotencyKey} IN ${emailKeysOf(pass)}` };
}

/** How many of them still say whom they went to. */
export async function countLapsedPassContacts(db: Pick<Database, "select">, cutoff: Date): Promise<number> {
  const lapsed = lapsedBefore(cutoff);
  const due = await db.select({ id: packs.id }).from(packs).where(and(lapsed.pass, holdsAContact));
  const written = await db.select({ key: emailSends.idempotencyKey }).from(emailSends).where(and(ne(emailSends.recipient, ""), lapsed.email));
  return new Set([...due.map(({ id }) => id), ...written.map(({ key }) => key.split(":")[1])]).size;
}

/** Takes that out of them, and says of how many. */
export async function clearLapsedPassContacts(tx: EmailTransaction, { cutoff, now }: { readonly cutoff: Date; readonly now: Date }): Promise<number> {
  const lapsed = lapsedBefore(cutoff);
  const cleared = await tx.update(packs).set({ ...NO_CONTACT, updatedAt: now }).where(and(lapsed.pass, holdsAContact)).returning({ id: packs.id });
  return new Set([...cleared.map(({ id }) => id), ...await clearRecipients(tx, lapsed.email)]).size;
}

/** Takes a person off the venue's passes, found by an address of theirs or by their name; the passes it changed. */
export async function erasePassContacts(tx: EmailTransaction, { venueId, names, addresses }: {
  readonly venueId: string;
  /** Their full names, those left out that another live person at the venue also goes by. */
  readonly names: readonly string[];
  /** Lower-cased. */
  readonly addresses: readonly string[];
}): Promise<readonly string[]> {
  if (names.length === 0 && addresses.length === 0) return [];
  const theirs = or(
    addresses.length === 0 ? undefined : inArray(sql`lower(btrim(${packs.contactEmail}))`, [...addresses]),
    ...mentionPatternsInAnyCase(names).map((pattern) => sql`lower(${packs.contactName}) LIKE lower(${pattern})`),
  );
  const found = theirs === undefined ? [] : await tx.select({ id: packs.id, name: packs.contactName, email: packs.contactEmail }).from(packs)
    .where(and(eq(packs.venueId, venueId), theirs)).for("no key update");
  const ids = found.filter(({ name, email }) => addresses.includes(email?.trim().toLowerCase() ?? "") || namesThem(name, names)).map(({ id }) => id);
  if (ids.length > 0) await tx.update(packs).set({ ...NO_CONTACT, updatedAt: sql`now()` }).where(inArray(packs.id, ids));
  // An address that a pass was sent to and no longer has is theirs all the same.
  const written = [
    ...ids.length === 0 ? [] : await clearRecipients(tx, sql`${emailSends.idempotencyKey} IN ${emailKeysOf(inArray(packs.id, ids))}`),
    ...addresses.length === 0 ? [] : await clearRecipients(tx, sql`${inArray(sql`lower(${emailSends.recipient})`, [...addresses])}
      AND ${emailSends.idempotencyKey} IN ${emailKeysOf(eq(packs.venueId, venueId))}`),
  ];
  return [...new Set([...ids, ...written])];
}
