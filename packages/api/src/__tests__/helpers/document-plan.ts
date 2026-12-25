import type { StoredPlanDocumentV1 } from "@omnitwin/types/plan-document";
import { planStoredContentDigest } from "@omnitwin/types/plan-held";
import { projectPlanDocument } from "@omnitwin/types/plan-projection";
import type { Pool } from "pg";
import { PLAN_ROWS_WRITER_SETTING } from "../../lib/plan-rows-guard.js";

// ---------------------------------------------------------------------------
// Document plans in a disposable test database (tests only).
//
// The database admits a document plan (migration plan_format_two), and the one
// route that makes one makes an empty one, so a test of what meets a plan with
// pieces in it (the row guard, the older routes' refusal, the writer, the
// verifier) plants its own. The verifier and
// the nightly work read every document plan there is, so the plans of a case
// are the only ones while it runs: one advisory lock keeps two files apart,
// and each case's plans go with it.
// ---------------------------------------------------------------------------

/** The advisory lock's key: hashtextextended of this text, as phase-layout-snapshot-postgres.test.ts keys its own. */
const LOCK_TEXT = "venviewer tests: document plans admitted";

let inside = false;

/**
 * Runs `work` as the only one that has document plans in the disposable test
 * database, under an advisory lock, and removes every one afterwards (its
 * document, save records and rows go with it). It does not nest, and it holds
 * one of the pool's connections while `work` runs, so the pool must lend at
 * least two.
 */
export async function withDocumentPlans<T>(pool: Pool, work: () => Promise<T>): Promise<T> {
  if (inside) throw new Error("withDocumentPlans does not nest");
  inside = true;
  const held = await pool.connect();
  try {
    await held.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [LOCK_TEXT]);
    try {
      let outcome: { readonly done: true; readonly value: T } | { readonly done: false; readonly error: unknown };
      try {
        outcome = { done: true, value: await work() };
      } catch (error) {
        outcome = { done: false, error };
      }
      try {
        await held.query("DELETE FROM configurations WHERE plan_format = 2");
      } catch (cleanup) {
        if (outcome.done) throw cleanup;
        throw new AggregateError([outcome.error, cleanup], "The work failed, and so did removing its document plans");
      }
      if (!outcome.done) throw outcome.error;
      return outcome.value;
    } finally {
      await held.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [LOCK_TEXT]);
    }
  } finally {
    held.release();
    inside = false;
  }
}

/**
 * Plants a document plan as the writer would leave it: the configuration at
 * format 2, its stored document, its projected rows (declared to the guard),
 * no save record and no entry in the history.
 *
 * Only inside withDocumentPlans, which removes it. The plan is made at
 * revision 1, with layout style `custom` (contract 1.9: a plan made through
 * the bridge starts so), visibility `public` for a public preview and
 * `private` otherwise, its guest count from `counts.plannedGuests` (0 when
 * null), and no short code, slug or claim secret: a test opens it by its id.
 * Each row's note is `notes` in its metadata, as the writer adds it; a note
 * for an id that has no row is refused. Numbers are rounded by their columns.
 */
export async function plantDocumentPlan(pool: Pool, plan: {
  readonly id: string;
  readonly venueId: string;
  readonly spaceId: string;
  readonly ownerId: string | null;
  readonly isPublicPreview: boolean;
  readonly stored: StoredPlanDocumentV1;
  readonly notes?: ReadonlyMap<string, string>;
}): Promise<void> {
  const projected = projectPlanDocument(plan.stored);
  const contentDigest = planStoredContentDigest(plan.stored);
  const notes = plan.notes ?? new Map<string, string>();
  const ids = new Set(projected.map((row) => row.id));
  for (const id of notes.keys()) {
    if (!ids.has(id)) throw new Error(`A note for ${id}, which is no piece of this document`);
  }
  const rows = projected.map((row) => {
    const note = notes.get(row.id);
    return { ...row, metadata: note === undefined ? row.metadata : { ...row.metadata, notes: note } };
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    try {
      await client.query("SELECT set_config($1, 'document', true)", [PLAN_ROWS_WRITER_SETTING]);
      await client.query(
        `INSERT INTO configurations (id, venue_id, space_id, user_id, name, layout_style, is_public_preview, visibility, guest_count, plan_format)
         VALUES ($1, $2, $3, $4, 'TEST ONLY document plan', 'custom', $5, $6, $7, 2)`,
        [plan.id, plan.venueId, plan.spaceId, plan.ownerId, plan.isPublicPreview, plan.isPublicPreview ? "public" : "private",
          plan.stored.counts.plannedGuests ?? 0],
      );
      await client.query(
        `INSERT INTO plan_documents (configuration_id, schema, document, content_digest, updated_by)
         VALUES ($1, $2, $3::jsonb, $4, $5)`,
        [plan.id, plan.stored.schema, JSON.stringify(plan.stored), contentDigest, plan.ownerId],
      );
      if (rows.length > 0) {
        await client.query(
          `INSERT INTO placed_objects (id, configuration_id, asset_definition_id, position_x, position_y, position_z,
             rotation_x, rotation_y, rotation_z, scale, sort_order, metadata, coordinate_write_token)
           SELECT id, $1, "assetDefinitionId", "positionX", "positionY", "positionZ",
             "rotationX", "rotationY", "rotationZ", scale, "sortOrder", metadata, gen_random_uuid()
           FROM jsonb_to_recordset($2::jsonb) AS piece(id uuid, "assetDefinitionId" uuid, "positionX" numeric, "positionY" numeric,
             "positionZ" numeric, "rotationX" numeric, "rotationY" numeric, "rotationZ" numeric, scale numeric, "sortOrder" integer,
             metadata jsonb)`,
          [plan.id, JSON.stringify(rows)],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    client.release();
  }
}
