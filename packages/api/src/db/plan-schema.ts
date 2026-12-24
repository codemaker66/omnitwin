import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import { configurations, users } from "./schema.js";

// ---------------------------------------------------------------------------
// A plan kept as one document (migration 0115; docs/engineering/studio-bridge.md
// 8.1). Kept apart from schema.ts so that the plan format's own tables have
// one home; the three columns it adds to configurations (plan_format,
// removals, notes_removed_at) are declared there, with the check on
// plan_format.
//
// Both of its tables go with their plan (ON DELETE CASCADE): they are the
// plan's own pieces, as the preview sweep's key test classes them. The third
// table here holds no plan: it says when saving one as a document is open.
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
 * The two switches that open saving a plan as one document (migration
 * plan_format_two; contract 8.5): one row, and the key holds it to one. Read
 * and turned only through services/plan-switches.ts, which takes a missing
 * row, and a word it does not know, for closed.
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
}, (table) => [
  check("plan_save_switches_one_row", sql`${table.id}`),
  check("plan_save_switches_save_route_check", sql`${table.saveRoute} IN ('closed', 'open')`),
  check("plan_save_switches_adoption_check", sql`${table.adoption} IN ('closed', 'named', 'open')`),
]);
