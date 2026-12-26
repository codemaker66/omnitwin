import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { peopleRoutes } from "../routes/people.js";
import { openPeopleFixture, PLATFORM_TARGET, type PeopleFixture } from "./support/people-platform-fixture.js";

// Measuring only: how long an erasure takes, and how much memory the server's process needs, when the person's own account
// holds many plans, each saved many times, every save of a hundred and fifty pieces and every one naming them.
describe.skipIf(PLATFORM_TARGET === undefined)("an account with very many saved versions", () => {
  let f: PeopleFixture;
  let spaceId: string;
  const accounts: string[] = [];
  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => { await server.register(peopleRoutes, { db, prefix: "/people" }); });
    spaceId = randomUUID();
    await f.db.insert(schema.spaces).values({ id: spaceId, venueId: f.venueId, name: "TEST ONLY Saloon", slug: `saloon-${randomUUID()}`,
      widthM: "8", lengthM: "12", heightM: "4", floorPlanOutline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 12 }, { x: 0, y: 12 }] });
  }, 120_000);
  afterAll(async () => {
    await f.pool.query("DELETE FROM configurations WHERE venue_id = $1", [f.venueId]);
    await f.pool.query("DELETE FROM general_audit_log WHERE actor_user_id = ANY($1::uuid[])", [Object.values(f.users)]);
    await f.pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [accounts]);
    await f.close();
  }, 300_000);

  it.each([[3, 100], [5, 300], [20, 300]])("%i plans of %i saves", async (plans, saves) => {
    const name = `Heavy Account${String(plans)}x${String(saves)}`, email = `heavy-${randomUUID()}@example.test`;
    const personId = await f.addPerson({ name, emails: [email] });
    const [account] = await f.db.insert(schema.users).values({ email, name: "TEST ONLY account", role: "planner" }).returning({ id: schema.users.id });
    if (account === undefined) throw new Error("no account");
    accounts.push(account.id);
    const made = await f.db.insert(schema.configurations).values(Array.from({ length: plans }, (_, n) => ({ venueId: f.venueId, spaceId, userId: account.id,
      name: `Plan ${String(n)}`, layoutStyle: "dinner-rounds" as const }))).returning({ id: schema.configurations.id });
    for (const { id } of made) {
      await f.pool.query(`INSERT INTO configuration_layout_revisions (configuration_id, revision, source, payload)
        SELECT $1, r, 'authenticated_batch', jsonb_build_object('objects', (SELECT jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'assetDefinitionId', gen_random_uuid(),
          'positionX', random() * 20, 'positionY', 0, 'positionZ', random() * 10, 'rotationY', random() * 6, 'scale', 1, 'sortOrder', p, 'groupId', gen_random_uuid(),
          'metadata', jsonb_build_object('displayLabel', 'Table ' || p, 'notes', CASE WHEN p = 1 THEN $3::text ELSE md5(random()::text) END, 'chairStyle', 'chiavari', 'clothed', true)))
          FROM generate_series(1, 150) p)) FROM generate_series(1, $2::int) r`, [id, saves, `Beside ${name}`]);
    }
    const size = await f.pool.query<{ mb: string }>(`SELECT round(sum(length(payload::text)) / 1e6)::text AS mb FROM configuration_layout_revisions
      WHERE configuration_id = ANY($1::uuid[])`, [made.map(({ id }) => id)]);
    const before = process.memoryUsage().rss;
    let most = before;
    const look = setInterval(() => { most = Math.max(most, process.memoryUsage().rss); }, 50);
    const from = performance.now();
    const erased = await f.server.inject({ method: "POST", url: `/people/${personId}/erase`, headers: f.bearer("admin"), payload: {} });
    const took = performance.now() - from;
    clearInterval(look);
    expect(erased.statusCode, erased.body).toBe(200);
    console.log(`MEASURED ${String(plans)} plans of ${String(saves)} saves, ${size.rows[0]?.mb ?? "?"} MB of text: ${(took / 1000).toFixed(1)} s, the process grew by at most ${String(Math.round((most - before) / 1e6))} MB`);
    const left = await f.pool.query("SELECT 1 FROM configuration_layout_revisions WHERE configuration_id = ANY($1::uuid[]) AND payload::text LIKE '%Heavy Account%' LIMIT 1", [made.map(({ id }) => id)]);
    expect(left.rowCount).toBe(0);
  }, 600_000);
});
