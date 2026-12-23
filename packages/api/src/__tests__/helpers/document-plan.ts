import type { StoredPlanDocumentV1 } from "@omnitwin/types/plan-document";
import { planStoredContentDigest } from "@omnitwin/types/plan-held";
import { projectPlanDocument } from "@omnitwin/types/plan-projection";
import type { Pool, PoolClient } from "pg";
import { PLAN_ROWS_WRITER_SETTING } from "../../lib/plan-rows-guard.js";

// ---------------------------------------------------------------------------
// Document plans in a disposable test database (tests only).
//
// Until saving a plan as one document opens, the database admits no plan but
// a row plan: configurations_plan_format_check is IN (1). A test of what
// meets a document plan (the row guard, the older routes' refusal, the
// verifier) needs one anyway, so it widens the check for the time it runs and
// puts it back as it found it, under one advisory lock, so that two files
// never widen and narrow the check across each other. A test of the release
// as it ships runs outside, where the database refuses format 2.
// ---------------------------------------------------------------------------

const PLAN_FORMAT_CHECK = "configurations_plan_format_check";
const ADMITS_DOCUMENT_PLANS = "CHECK (plan_format IN (1, 2))";
/** The advisory lock's key: hashtextextended of this text, as phase-layout-snapshot-postgres.test.ts keys its own. */
const LOCK_TEXT = "venviewer tests: document plans admitted";

let inside = false;

async function checkDefinition(client: PoolClient): Promise<string> {
  const found = await client.query<{ definition: string }>(
    `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE conname = $1 AND conrelid = 'configurations'::regclass`,
    [PLAN_FORMAT_CHECK],
  );
  const definition = found.rows[0]?.definition;
  if (found.rows.length !== 1 || definition === undefined || !/^CHECK \(.*\)$/u.test(definition)) {
    throw new Error(`The test database has no single ${PLAN_FORMAT_CHECK}: is it migrated to plan documents?`);
  }
  return definition;
}

/** Replaces the check in place under its own name. `definition` is the catalogue's own text or the constant above, never a caller's. */
async function setCheck(client: PoolClient, definition: string): Promise<void> {
  await client.query(
    `ALTER TABLE configurations DROP CONSTRAINT ${PLAN_FORMAT_CHECK}, ADD CONSTRAINT ${PLAN_FORMAT_CHECK} ${definition}`,
  );
}

/** Removes every document plan (its document, save records and rows go with it) and puts the check back. One transaction. */
async function removeDocumentPlans(client: PoolClient, definition: string): Promise<void> {
  await client.query("BEGIN");
  try {
    await client.query("DELETE FROM configurations WHERE plan_format = 2");
    await setCheck(client, definition);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

/**
 * Runs `work` with plan_format 2 admitted in the disposable test database,
 * under an advisory lock so two files never widen and narrow the check across
 * each other; removes every document plan and narrows the check again
 * afterwards. It does not nest, and it holds one of the pool's connections
 * while `work` runs, so the pool must lend at least two.
 */
export async function withDocumentPlans<T>(pool: Pool, work: () => Promise<T>): Promise<T> {
  if (inside) throw new Error("withDocumentPlans does not nest");
  inside = true;
  const held = await pool.connect();
  try {
    await held.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [LOCK_TEXT]);
    try {
      const before = await checkDefinition(held);
      await setCheck(held, ADMITS_DOCUMENT_PLANS);
      let outcome: { readonly done: true; readonly value: T } | { readonly done: false; readonly error: unknown };
      try {
        outcome = { done: true, value: await work() };
      } catch (error) {
        outcome = { done: false, error };
      }
      try {
        await removeDocumentPlans(held, before);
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
 * no save record.
 *
 * Only inside withDocumentPlans: elsewhere the database refuses format 2. The
 * plan is made at revision 1, with layout style `custom` (contract 1.9: a plan
 * made through the bridge starts so), visibility `public` for a public preview
 * and `private` otherwise, its guest count from `counts.plannedGuests` (0 when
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
