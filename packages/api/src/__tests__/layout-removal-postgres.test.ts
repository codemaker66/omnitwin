import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ConfigurationReviewStatus } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { configurationRoutes } from "../routes/configurations.js";
import { maySeeEvent } from "../services/event-participation.js";
import { letInTo } from "./helpers/let-in.js";

// ---------------------------------------------------------------------------
// Who may take a layout out, and when (T-1062; services/layout-removal.ts), on
// the migrated disposable database: whoever made it, while it is theirs alone;
// and whoever may change events at its venue. An event that a layout served
// stays open to whoever is let in to it. Each refusal leaves the layout as it was and
// writes no line; each removal writes one line with it, or is not made. The
// races are real: a second connection holds the lock the route waits for.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Layout removal tests require the explicit disposable platform database");
  }
}

/** Everybody who presses, each an account of its own: the plan's client, the venue's people, and people from elsewhere. */
const PEOPLE = {
  owner: { role: "client", at: "nowhere" },
  stranger: { role: "client", at: "nowhere" },
  staff: { role: "staff", at: "venue" },
  manager: { role: "manager", at: "venue" },
  admin: { role: "admin", at: "venue" },
  hallkeeper: { role: "hallkeeper", at: "venue" },
  sales: { role: "sales", at: "venue" },
  otherStaff: { role: "staff", at: "elsewhere" },
  otherAdmin: { role: "admin", at: "elsewhere" },
  platform: { role: "client", at: "nowhere" },
} as const satisfies Record<string, { readonly role: string; readonly at: "venue" | "elsewhere" | "nowhere" }>;
type Who = keyof typeof PEOPLE;
const EVERYBODY = Object.keys(PEOPLE) as Who[];

describe.skipIf(target === undefined)("taking a layout out, on the migrated disposable database", { timeout: 30_000 }, () => {
  const applicationName = `layout_removal_${randomUUID()}`;
  const venues = { venue: randomUUID(), elsewhere: randomUUID() } as const;
  const spaceId = randomUUID();
  const ids = Object.fromEntries(EVERYBODY.map((who) => [who, randomUUID()])) as Record<Who, string>;
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 6, options: "-c statement_timeout=15000 -c lock_timeout=12000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(configurationRoutes, { db, prefix: "/configurations" });
    await server.ready();
    for (const id of Object.values(venues)) await db.insert(schema.venues).values({ id, name: "TEST ONLY removal venue", slug: id, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId: venues.venue, name: "Room", slug: "room", widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    await db.insert(schema.users).values(EVERYBODY.map((who) => ({
      id: ids[who], name: who, email: `${ids[who]}@removal.invalid`, role: PEOPLE[who].role, venueId: venueOf(who), platformRole: who === "platform" ? "admin" as const : "none" as const,
    })));
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  function venueOf(who: Who): string | null {
    const { at } = PEOPLE[who];
    return at === "nowhere" ? null : venues[at];
  }

  async function layout(options: { readonly review?: ConfigurationReviewStatus; readonly event?: "link" | "candidate"; readonly ownerId?: string | null } = {}) {
    const id = randomUUID();
    await db.insert(schema.configurations).values({ id, venueId: venues.venue, spaceId, userId: options.ownerId === undefined ? ids.owner : options.ownerId,
      name: "TEST ONLY layout", layoutStyle: "custom", reviewStatus: options.review ?? "draft" });
    const eventId = randomUUID();
    if (options.event !== undefined) await db.insert(schema.events).values({ id: eventId, venueId: venues.venue, name: "TEST ONLY event", createdBy: ids.admin });
    if (options.event === "link") await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: id, linkType: "source_configuration" });
    if (options.event === "candidate") await db.insert(schema.layoutVariants).values({ eventId, configurationId: id, name: "TEST ONLY candidate" });
    return { id, eventId };
  }

  function takeOut(id: string, who: Who, as: string = ids[who]): Promise<LightMyRequestResponse> {
    return server.inject({ method: "DELETE", url: `/configurations/${id}`, headers: { authorization: `Bearer ${JSON.stringify({
      id: as, email: `${as}@removal.invalid`, role: PEOPLE[who].role, platformRole: who === "platform" ? "admin" : "none", venueId: venueOf(who) })}` } });
  }

  /** What stands: whether the layout is there, and the lines written about it. */
  async function standing(id: string) {
    const [row] = await db.select({ deletedAt: schema.configurations.deletedAt }).from(schema.configurations).where(eq(schema.configurations.id, id));
    if (row === undefined) throw new Error("The layout's row has gone: a removal keeps it");
    const lines = await db.select({ actor: schema.generalAuditLog.actorUserId, action: schema.generalAuditLog.action, metadata: schema.generalAuditLog.metadata })
      .from(schema.generalAuditLog).where(and(eq(schema.generalAuditLog.targetType, "configuration"), eq(schema.generalAuditLog.targetId, id)));
    return { there: row.deletedAt === null, lines };
  }
  const UNTOUCHED = { there: true, lines: [] };
  const code = (answer: LightMyRequestResponse): unknown => answer.statusCode === 204 ? null : answer.json<{ code?: string }>().code;

  it("a layout nobody else uses: its maker and the venue's office may take it out, and the line says who did", async () => {
    const may: readonly Who[] = ["owner", "staff", "manager", "admin", "platform"];
    for (const who of EVERYBODY) {
      const { id } = await layout();
      const answer = await takeOut(id, who);
      expect([answer.statusCode, code(answer)], who).toEqual(may.includes(who) ? [204, null] : [403, "FORBIDDEN"]);
      expect(await standing(id), who).toEqual(may.includes(who) ? { there: false, lines: [{ actor: ids[who], action: "configuration.removed",
        metadata: { venueId: venues.venue, reviewStatus: "draft", eventUsedIt: false, byItsOwner: who === "owner" } }] } : UNTOUCHED);
    }
  });

  it.each(["link", "candidate"] as const)("a layout an event uses (%s): the office may take it out, and its maker is sent to the venue", async (event) => {
    const may: readonly Who[] = ["staff", "manager", "admin", "platform"];
    for (const who of EVERYBODY) {
      const { id } = await layout({ event });
      const answer = await takeOut(id, who);
      expect([answer.statusCode, code(answer)], who).toEqual(may.includes(who) ? [204, null] : who === "owner" ? [409, "LAYOUT_HAS_EVENT"] : [403, "FORBIDDEN"]);
      const after = await standing(id);
      expect(may.includes(who) ? { there: after.there, eventUsedIt: after.lines.map(({ metadata }) => metadata?.["eventUsedIt"]) } : after, who)
        .toEqual(may.includes(who) ? { there: false, eventUsedIt: [true] } : UNTOUCHED);
    }
  });

  it("a layout the review holds stays, but for the venue's own admin", async () => {
    for (const review of ["submitted", "under_review", "approved", "archived"] as const) {
      for (const who of ["owner", "staff", "manager"] as const) {
        const { id } = await layout({ review, event: "link" });
        const answer = await takeOut(id, who);
        expect(answer.statusCode, `${who}, ${review}`).toBe(409);
        expect(answer.json(), `${who}, ${review}`).toMatchObject({ code: "CONFIG_LOCKED", reviewStatus: review });
        expect(await standing(id), `${who}, ${review}`).toEqual(UNTOUCHED);
      }
      for (const who of ["admin", "platform"] as const) {
        const { id } = await layout({ review, event: "link" });
        expect((await takeOut(id, who)).statusCode, `${who}, ${review}`).toBe(204);
        expect((await standing(id)).lines.map(({ metadata }) => metadata?.["reviewStatus"]), `${who}, ${review}`).toEqual([review]);
      }
    }
    // Back with its maker, it is theirs again.
    for (const review of ["changes_requested", "rejected", "withdrawn"] as const) {
      const { id } = await layout({ review });
      expect((await takeOut(id, "owner")).statusCode, review).toBe(204);
    }
  });

  it("an event stays open to a client whose layout is taken out, and a layout of theirs never opened one", async () => {
    const { id, eventId } = await layout({ event: "link" });
    expect(await maySeeEvent(db, ids.owner, eventId)).toBe(false);
    await letInTo(db, eventId, ids.owner);
    expect((await takeOut(id, "staff")).statusCode).toBe(204);
    expect(await maySeeEvent(db, ids.owner, eventId)).toBe(true);
  });

  it("a layout nobody owns is the office's to take out, and nobody else's", async () => {
    const { id } = await layout({ ownerId: null });
    expect((await takeOut(id, "stranger")).statusCode).toBe(403);
    expect((await takeOut(id, "staff")).statusCode).toBe(204);
  });

  it("pressed twice, one after the other or at once, it is taken out once", async () => {
    const one = await layout();
    expect((await takeOut(one.id, "owner")).statusCode).toBe(204);
    const again = await takeOut(one.id, "owner");
    expect([again.statusCode, code(again)]).toEqual([404, "NOT_FOUND"]);
    const two = await layout();
    const both = await Promise.all([takeOut(two.id, "owner"), takeOut(two.id, "staff")]);
    expect(both.map((answer) => answer.statusCode).sort()).toEqual([204, 404]);
    for (const { id } of [one, two]) expect((await standing(id)).lines).toHaveLength(1);
  });

  it("a removal whose line cannot be written is not made", async () => {
    const { id } = await layout();
    // An account the database does not have: the line's key refuses it.
    expect((await takeOut(id, "admin", randomUUID())).statusCode).toBe(500);
    expect(await standing(id)).toEqual(UNTOUCHED);
  });

  /** Runs the press beside a transaction of somebody else's that has written already, seen waiting for it, and then lets that one commit. */
  async function beside(write: (holder: PoolClient) => Promise<unknown>, press: () => Promise<LightMyRequestResponse>): Promise<LightMyRequestResponse> {
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      const pid = (await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
      await write(holder);
      let settled = false;
      const pressed = press().finally(() => { settled = true; });
      for (let attempt = 0; ; attempt += 1) {
        await holder.query("SELECT pg_stat_clear_snapshot()");
        const { rows } = await holder.query("SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND $2 = ANY(pg_blocking_pids(pid))", [applicationName, pid]);
        if (rows.length === 1) break;
        if (settled || attempt >= 400) throw new Error("The press never waited for the other writer");
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
      await holder.query("COMMIT");
      return await pressed;
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
  }

  it("an event tied to the layout while its maker presses is seen, and the layout stays", async () => {
    const { id } = await layout();
    const eventId = randomUUID();
    await db.insert(schema.events).values({ id: eventId, venueId: venues.venue, name: "TEST ONLY event", createdBy: ids.admin });
    const answer = await beside((holder) => holder.query("INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES ($1, $2, 'source_configuration')", [eventId, id]),
      () => takeOut(id, "owner"));
    expect([answer.statusCode, code(answer)]).toEqual([409, "LAYOUT_HAS_EVENT"]);
    expect(await standing(id)).toEqual(UNTOUCHED);
  });

  it("a layout sent to the venue while its maker presses is seen, and the layout stays", async () => {
    const { id } = await layout();
    const answer = await beside((holder) => holder.query("UPDATE configurations SET review_status = 'submitted' WHERE id = $1", [id]), () => takeOut(id, "owner"));
    expect([answer.statusCode, code(answer)]).toEqual([409, "CONFIG_LOCKED"]);
    expect(await standing(id)).toEqual(UNTOUCHED);
  });
});
