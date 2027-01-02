import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import { configurationSheetSnapshots, configurations, users } from "./schema.js";

// ---------------------------------------------------------------------------
// A plan kept as one document (migration 0115; docs/engineering/studio-bridge.md
// 8.1). Kept apart from schema.ts so that the plan format's own tables have
// one home; the three columns it adds to configurations (plan_format,
// removals, notes_removed_at) are declared there, with the check on
// plan_format.
//
// The document, the records of its saves and of its sends, and the guests kept
// with a plan go with their plan (ON DELETE CASCADE): they are the plan's own
// pieces, as the preview sweep's key test classes them. The last table here
// holds no plan: it says when saving one as a document is open, when sending
// one is, and when guests are kept with one.
// ---------------------------------------------------------------------------

/**
 * A document plan's stored document, one row per plan. `document` is the
 * stored form of contract 1.1 (StoredPlanDocumentV1, never a note). It is
 * read back as unknown and validated by whoever reads it.
 */
export const planDocuments = pgTable("plan_documents", {
  configurationId: uuid("configuration_id").primaryKey().references(() => configurations.id, { onDelete: "cascade" }),
  /** The document's schema name, such as "plan-document.v1". */
  schema: varchar("schema", { length: 40 }).notNull(),
  document: jsonb("document").notNull(),
  /** contentDigest of contract 1.1 over the stored document: 64 lower-case hex. */
  contentDigest: varchar("content_digest", { length: 64 }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  /** Who saved it last; a plain reference, as configuration_layout_revisions.actor_user_id. */
  updatedBy: uuid("updated_by").references(() => users.id),
}, (table) => [
  check("plan_documents_content_digest_shape", sql`${table.contentDigest} ~ '^[a-f0-9]{64}$'`),
]);

/**
 * Each accepted save of a document plan, by its save id (contract 4.2 and
 * 4.4): a save sent again after a lost answer finds its record and is
 * answered with that save's revision. One accepted save for each revision.
 * Records older than thirty days are deleted nightly, found by `saved_at`.
 * `stands_for` came with migration plan_format_two, before any save could be
 * stored.
 */
export const planDocumentSaves = pgTable("plan_document_saves", {
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  saveId: uuid("save_id").notNull(),
  revision: integer("revision").notNull(),
  /** Whether the save id was worked out from a document that held notes (contract 4.3, step 4). */
  notesInId: boolean("notes_in_id").notNull(),
  savedAt: timestamp("saved_at", { withTimezone: true }).defaultNow().notNull(),
  /**
   * What was stored under the save's id, as an id worked out from it (services/plan-document-write.ts, savedAs): an id
   * alone does not always say. Never answered and never logged, because a note may be among what it is worked out from.
   */
  standsFor: uuid("stands_for"),
}, (table) => [
  primaryKey({ name: "plan_document_saves_pkey", columns: [table.configurationId, table.saveId] }),
  unique("plan_document_saves_revision_unique").on(table.configurationId, table.revision),
  index("plan_document_saves_saved_at_idx").on(table.savedAt),
]);

/**
 * Each send of a document plan to its venue, by the key its sender made for
 * one press (migration plan_sends; contract 6.1): a send that arrives again
 * after a lost answer finds its record and is given the first answer, with no
 * second version and no second message. It holds ids, a count and a time, and
 * no word of the plan. The digest the send named is not kept: that one covers
 * notes, and whoever had it could try whether a note taken out since had been
 * the one they guess.
 */
export const planSends = pgTable("plan_sends", {
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  sendKey: uuid("send_key").notNull(),
  /** What the send was: for the venue to review, or with an enquiry, which has the same key (enquiries.idempotency_key). */
  kind: text("kind").$type<"review" | "enquiry">().notNull(),
  /** The plan's revision that was sent. The same key with another one is another send. */
  revision: integer("revision").notNull(),
  /**
   * The version that went. The key keeps it: a version that a send names is not deleted by itself, whoever prunes them. It
   * is asked at the end of the statement (NO ACTION), so deleting the plan, which takes both, is not stopped by it.
   */
  snapshotId: uuid("snapshot_id").notNull().references(() => configurationSheetSnapshots.id),
  /** Whether this send made that version, so that an answer given again says what the first one said. */
  versionCreated: boolean("version_created").notNull(),
  /** Who sent it; a plain reference, as plan_documents.updated_by. Null for an enquiry, which a visitor sends. */
  sentBy: uuid("sent_by").references(() => users.id),
  /** When it went; for a review, the plan's submitted_at as this send set it. No default: whoever writes it says when. */
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
}, (table) => [
  primaryKey({ name: "plan_sends_pkey", columns: [table.configurationId, table.sendKey] }),
  index("plan_sends_snapshot_id_idx").on(table.snapshotId),
  check("plan_sends_kind_check", sql`${table.kind} IN ('review', 'enquiry')`),
  check("plan_sends_revision_check", sql`${table.revision} >= 1`),
]);

/**
 * Guests' names and needs, kept with a plan (migration plan_guests; contract
 * section 7): one row for each plan that has or had guests on it, which holds
 * no name and stays when their names have gone. Whoever writes a plan's guests
 * holds the plan's own row first, and then this one (services/plan-guests.ts).
 */
export const planGuests = pgTable("plan_guests", {
  configurationId: uuid("configuration_id").primaryKey().references(() => configurations.id, { onDelete: "cascade" }),
  /** Moves with every save that changes a guest, and never with the plan's. */
  revision: integer("revision").notNull(),
  /** Moves each time the platform took names away: after their day, or for somebody who asked. */
  removals: integer("removals").notNull().default(0),
  /** The ids of the saves that made the last revisions, one for each, the newest first (PLAN_GUEST_LIMITS.saves): by them a page whose save had no answer learns whether it was made. */
  saveIds: uuid("save_ids").array().notNull().default(sql`'{}'`),
  /** When somebody last changed a guest, or took one out. What the platform itself takes away does not move it: with no date for the event, their day is counted from it. */
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull(),
  /** The day on which they were last found to go, and the first day on which they may go by it: one that has become another keeps them for a week at least (services/plan-guest-day.ts). */
  removalDay: date("removal_day"),
  removalFrom: date("removal_from"),
  /** The event's day as somebody has said it while the plan is with the venue, and the plan's own date that it stands for, null where that had none. */
  saidEventDay: date("said_event_day"),
  saidInsteadOf: date("said_instead_of"),
  /** Which words the person was shown before the names were kept, when, and who they are; a plain reference, as plan_sends.sent_by. */
  noticeVersion: text("notice_version").notNull(),
  noticeAt: timestamp("notice_at", { withTimezone: true }).notNull(),
  noticeBy: uuid("notice_by").references(() => users.id),
}, (table) => [
  check("plan_guests_counts_check", sql`${table.revision} >= 1 AND ${table.removals} >= 0 AND cardinality(${table.saveIds}) <= ${table.revision}`),
  check("plan_guests_days_check", sql`(${table.removalDay} IS NULL) = (${table.removalFrom} IS NULL) AND (${table.saidEventDay} IS NOT NULL OR ${table.saidInsteadOf} IS NULL)`),
]);

/**
 * One row for each guest: their name and needs together. Those who have a seat and those who wait for one are in the
 * same table, so that whatever takes a plan's names away cannot forget one of the two. No index holds a name.
 */
export const planGuestCards = pgTable("plan_guest_cards", {
  /** The plan, by its record: no name is kept without the row that dates it. Both go with the plan. */
  configurationId: uuid("configuration_id").notNull().references(() => planGuests.configurationId, { onDelete: "cascade" }),
  /** Whether this is the card of a seat. */
  seated: boolean("seated").notNull(),
  /** The seat's id for a card, and the id that the browser made for a guest who waits. No key to the plan's pieces: a card is kept when its chair has gone. */
  guestKey: uuid("guest_key").notNull(),
  /** The table of that seat; null for a guest who waits. */
  tableId: uuid("table_id"),
  /** The seat that a waiting guest lost, if any. */
  wasTableId: uuid("was_table_id"),
  wasSeatId: uuid("was_seat_id"),
  guestName: text("guest_name").notNull(),
  /** Whom a waiting guest came with, or "". */
  guestParty: text("guest_party").notNull(),
  /** PlanGuestNeeds (@omnitwin/types/plan-guests), read back as unknown and validated by whoever reads it. */
  guestNeeds: jsonb("guest_needs").notNull(),
  /** The order in which the plan's guests were first written down. */
  listed: integer("listed").notNull(),
}, (table) => [
  primaryKey({ name: "plan_guest_cards_pkey", columns: [table.configurationId, table.seated, table.guestKey] }),
  check("plan_guest_cards_seat_check", sql`${table.seated} = (${table.tableId} IS NOT NULL)`),
  check("plan_guest_cards_waiting_check", sql`(${table.wasTableId} IS NULL) = (${table.wasSeatId} IS NULL) AND (NOT ${table.seated} OR (${table.wasSeatId} IS NULL AND ${table.guestParty} = ''))`),
  check("plan_guest_cards_length_check", sql`char_length(${table.guestName}) <= 80 AND char_length(${table.guestParty}) <= 60`),
  check("plan_guest_cards_needs_check", sql`jsonb_typeof(${table.guestNeeds}) = 'object'`),
]);

/**
 * The switches that open saving a plan as one document, sending one to its
 * venue, and keeping guests with one (migrations plan_format_two, plan_sends
 * and plan_guests; contract 8.5): one row, and the key holds it to one. Read and turned only through
 * services/plan-switches.ts, which takes a missing row, and a word it does not
 * know, for closed.
 */
export const planSaveSwitches = pgTable("plan_save_switches", {
  id: boolean("id").primaryKey().default(true),
  /** Whether a save of a plan document is taken: closed or open. */
  saveRoute: text("save_route").notNull().default("closed"),
  /** Which row plans a save may turn into document plans: closed, named (the list below) or open. */
  adoption: text("adoption").notNull().default("closed"),
  /** Plain ids, with no key to the plans: a deleted plan is simply not found. */
  adoptionPlanIds: uuid("adoption_plan_ids").array().notNull().default(sql`'{}'`),
  changedAt: timestamp("changed_at", { withTimezone: true }).defaultNow().notNull(),
  /** In what words the operator who turned one last said who they are; null until somebody has. */
  changedBy: text("changed_by"),
  /** Whether a plan document may be sent to its venue: closed or open. Closing saving does not close it. */
  sendRoute: text("send_route").notNull().default("closed"),
  /** Whether guests' names and needs are kept with a plan: closed or open. Closed, they are neither saved nor shown; taking them away goes on. */
  guestsRoute: text("guests_route").notNull().default("closed"),
}, (table) => [
  check("plan_save_switches_one_row", sql`${table.id}`),
  check("plan_save_switches_save_route_check", sql`${table.saveRoute} IN ('closed', 'open')`),
  check("plan_save_switches_adoption_check", sql`${table.adoption} IN ('closed', 'named', 'open')`),
  check("plan_save_switches_send_route_check", sql`${table.sendRoute} IN ('closed', 'open')`),
  check("plan_save_switches_guests_route_check", sql`${table.guestsRoute} IN ('closed', 'open')`),
]);
