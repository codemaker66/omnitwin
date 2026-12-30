import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { generatePlanViewToken, hashPlanViewToken, resolvePlanViewToken } from "../services/plan-view-links.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { openSpineDatabaseBefore, platformTarget, venue as venueIn, type SpineDatabaseBefore, type SpineVenue } from "./helpers/event-spine-fixtures.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// What a view-only link's maker was told is kept with the link (migration
// *_links_past_the_claim).
//
// Every link there is when it runs was given out under the words "unless you
// stop it or save the plan to an account". So one whose plan has an owner by
// then does not show it again, one whose plan is nobody's still stops when it
// gets an owner, and the version before, which goes on for some minutes, makes
// links of that same kind.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

const target = platformTarget();
const TAG_END = "_links_past_the_claim";

describe.skipIf(target === undefined)("links given out before a link could go on past the claim", { timeout: 60_000 }, () => {
  let base: SpineDatabaseBefore;
  let hall: SpineVenue;
  let kept: { readonly plan: string; readonly token: string };
  let nobodys: { readonly plan: string; readonly token: string };

  /** As the version before writes one: every column that it knows. */
  async function givenOut(plan: string): Promise<string> {
    const token = generatePlanViewToken();
    await base.pool.query(
      "INSERT INTO configuration_view_tokens (configuration_id, token_prefix, token_hash, created_at, expires_at) VALUES ($1, $2, $3, now(), now() + interval '30 days')",
      [plan, token.slice(0, 8), hashPlanViewToken(token)]);
    return token;
  }
  async function planOf(ownerId: string | null): Promise<string> {
    const id = randomUUID();
    await base.pool.query(
      "INSERT INTO configurations (id, venue_id, space_id, user_id, name, layout_style, is_public_preview) VALUES ($1, $2, $3, $4, 'TEST ONLY plan', 'custom', $5)",
      [id, hall.venueId, hall.rooms.hall, ownerId, ownerId === null]);
    return id;
  }
  const everything = async (): Promise<unknown> =>
    (await base.pool.query("SELECT jsonb_agg(to_jsonb(t) - 'outlives_claim' - 'made_by' ORDER BY t.id) AS links FROM configuration_view_tokens t")).rows;
  const shows = async (token: string): Promise<boolean> => await resolvePlanViewToken(drizzle(base.pool, { schema }), token) !== null;
  /** This migration alone, in one transaction as the migrator runs it: "made", or the state that ended it. */
  async function release(): Promise<string | null> {
    const client = await base.pool.connect();
    try {
      await client.query("BEGIN");
      for (const statement of (await migrationText(TAG_END)).split("--> statement-breakpoint")) await client.query(sqlWithoutComments(statement).trim());
      await client.query("COMMIT");
      return "made";
    } catch (error) {
      await client.query("ROLLBACK");
      return sqlStateOf(error);
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    base = await openSpineDatabaseBefore("links_past_the_claim_before", TAG_END);
    hall = await venueIn(base.pool, "plan links");
    const [ofSomebody, ofNobody] = [await planOf(hall.admin.id), await planOf(null)];
    kept = { plan: ofSomebody, token: await givenOut(ofSomebody) };
    nobodys = { plan: ofNobody, token: await givenOut(ofNobody) };
  }, 180_000);
  afterAll(async () => { await base?.close(); }, 120_000);

  it("gives up after five seconds behind somebody else's work, and leaves the links as they were", async () => {
    const before = await everything();
    const holder = await base.pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("UPDATE configuration_view_tokens SET revoked_at = revoked_at WHERE configuration_id = $1", [kept.plan]);
      const began = performance.now();
      expect(await release()).toBe("55P03");
      expect(performance.now() - began).toBeGreaterThan(4_500);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    expect((await base.pool.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'configuration_view_tokens' AND column_name = 'outlives_claim'")).rows).toEqual([]);
    expect(await everything()).toEqual(before);
  });

  it("every link is as it was, and keeps to the words it was given out under", async () => {
    const before = await everything();
    expect(await release()).toBe("made");
    expect(await everything()).toEqual(before);
    expect((await base.pool.query("SELECT count(*)::int AS links, count(*) FILTER (WHERE outlives_claim)::int AS past, count(made_by)::int AS known FROM configuration_view_tokens")).rows).toEqual([{ links: 2, past: 0, known: 0 }]);
    // One had an owner already: its link was over, and does not come back.
    expect([await shows(kept.token), await shows(nobodys.token)]).toEqual([false, true]);
    // The version before is still there for some minutes, and says the same words beside the links it makes.
    const meanwhile = await givenOut(nobodys.plan);
    expect(await shows(meanwhile)).toBe(true);
    await base.pool.query("UPDATE configurations SET is_public_preview = false, user_id = $2 WHERE id = $1", [nobodys.plan, hall.admin.id]);
    expect([await shows(nobodys.token), await shows(meanwhile), await shows(kept.token)]).toEqual([false, false, false]);
  });
});
