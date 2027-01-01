import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sqlStateOf } from "../utils/sql-state.js";
import {
  event as eventIn, openSpineDatabaseBefore, platformTarget, venue as venueIn, type SpineDatabaseBefore, type SpineVenue,
} from "./helpers/event-spine-fixtures.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// Who on the client's side may see an event (migration *_event_participants).
//
// The migration as a release makes it, over a database that has every one
// before it, with venues, events, plans and people in it. Until it, a client
// saw an event by owning a floor plan that is linked to it, by three rules
// that did not agree. Whoever passes the loosest of them must have a row
// afterwards, taken up, and nobody else: a door that was open stays open, and
// none opens. Then what the table holds by itself, whichever code writes.
//
// The suite has a database of its own, dropped at its end; the platform
// database on the test cluster is only the door.
// ---------------------------------------------------------------------------

const target = platformTarget();
const TAG_END = "_event_participants";

/** The migration's statements as the migrator sends them. */
const migrationStatements = async (): Promise<string[]> =>
  (await migrationText(TAG_END)).split("--> statement-breakpoint").map((part) => sqlWithoutComments(part).trim());

/** The database's own word for a statement: "taken", or the state it is refused with. */
const answerTo = (pool: Pool, text: string, values: readonly unknown[] = []): Promise<string | null> =>
  pool.query(text, [...values]).then(() => "taken", (error: unknown) => sqlStateOf(error));

interface Person { readonly id: string; readonly email: string }
interface PlanOptions { readonly publicPreview?: boolean; readonly deleted?: boolean }

describe.skipIf(target === undefined)("who may see an event: its migration over the version before it", { timeout: 60_000 }, () => {
  let base: SpineDatabaseBefore;
  let statements: readonly string[];
  let backfill: string;
  let hall: SpineVenue;
  let elsewhere: SpineVenue;
  const people = new Map<string, Person>();
  const events = new Map<string, string>();
  let before: unknown;

  const personOf = (name: string): Person => {
    const found = people.get(name);
    if (found === undefined) throw new Error(`no fixture person ${name}`);
    return found;
  };
  const eventOf = (name: string): string => {
    const found = events.get(name);
    if (found === undefined) throw new Error(`no fixture event ${name}`);
    return found;
  };

  async function person(name: string, role: string, values: { readonly email?: string; readonly called?: string; readonly signsIn?: boolean; readonly venueId?: string } = {}): Promise<void> {
    const id = randomUUID();
    const email = values.email ?? `${name}@example.test`;
    await base.pool.query("INSERT INTO users (id, clerk_id, email, name, role, venue_id) VALUES ($1, $2, $3, $4, $5, $6)",
      [id, values.signsIn === false ? null : `user_${id}`, email, values.called ?? `Test ${name}`, role, values.venueId ?? null]);
    people.set(name, { id, email });
  }

  /** A plan of theirs at the venue, linked to the event as `linkType` says. */
  async function planFor(at: SpineVenue, ownerId: string | null, eventId: string, linkType: string, options: PlanOptions = {}, variantStatus?: string): Promise<string> {
    const id = randomUUID();
    await base.pool.query(`INSERT INTO configurations (id, venue_id, space_id, user_id, name, layout_style, is_public_preview, deleted_at)
      VALUES ($1, $2, $3, $4, 'TEST ONLY plan', 'custom', $5, CASE WHEN $6 THEN now() END)`,
    [id, at.venueId, at.rooms.hall, ownerId, options.publicPreview ?? false, options.deleted ?? false]);
    let variantId: string | null = null;
    if (variantStatus !== undefined) {
      variantId = randomUUID();
      await base.pool.query("INSERT INTO layout_variants (id, event_id, configuration_id, name, status) VALUES ($1, $2, $3, 'TEST ONLY variant', $4)",
        [variantId, eventId, id, variantStatus]);
    }
    await base.pool.query("INSERT INTO event_configuration_links (event_id, configuration_id, layout_variant_id, link_type) VALUES ($1, $2, $3, $4)",
      [eventId, id, variantId, linkType]);
    return id;
  }

  /** Everything the migration could have touched. */
  const everything = async (): Promise<unknown> => (await base.pool.query<{ held: unknown }>(`SELECT jsonb_build_object(
    'venues', (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM venues v),
    'events', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM events e),
    'plans', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM configurations c),
    'links', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM event_configuration_links l),
    'people', (SELECT jsonb_agg(to_jsonb(u) ORDER BY u.id) FROM users u)) AS held`)).rows[0]?.held;

  /** This migration alone, in one transaction as the migrator runs it: "made", or the state that ended it. */
  async function release(): Promise<string | null> {
    const client = await base.pool.connect();
    try {
      await client.query("BEGIN");
      for (const statement of statements) await client.query(statement);
      await client.query("COMMIT");
      return "made";
    } catch (error) {
      await client.query("ROLLBACK");
      return sqlStateOf(error);
    } finally {
      client.release();
    }
  }

  /** Who has a row for the event, by the name they have here, in order. */
  async function letIn(event: string): Promise<readonly string[]> {
    const { rows } = await base.pool.query<{ user_id: string | null; email: string }>(
      "SELECT user_id, email FROM event_participants WHERE event_id = $1 AND removed_at IS NULL", [eventOf(event)]);
    return rows.map((row) => [...people].find(([, who]) => who.id === row.user_id)?.[0] ?? row.email).sort();
  }

  const allRows = async (): Promise<unknown> => (await base.pool.query("SELECT * FROM event_participants ORDER BY id")).rows;

  beforeAll(async () => {
    statements = await migrationStatements();
    backfill = statements.find((statement) => statement.startsWith("INSERT INTO")) ?? "";
    base = await openSpineDatabaseBefore("event_participants_before", TAG_END);
    hall = await venueIn(base.pool, "participants");
    elsewhere = await venueIn(base.pool, "participants elsewhere");
    for (const name of ["dinner", "wedding", "deleted event"]) events.set(name, await eventIn(base.pool, hall.venueId, `TEST ONLY ${name}`));
    events.set("elsewhere", await eventIn(base.pool, elsewhere.venueId, "TEST ONLY elsewhere"));
    await base.pool.query("UPDATE events SET deleted_at = now() WHERE id = $1", [eventOf("deleted event")]);
    await base.pool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [eventOf("wedding")]);

    // Everybody whom one of the three rules let in.
    await person("source", "client");
    await planFor(hall, personOf("source").id, eventOf("dinner"), "source_configuration");
    await person("snapshot", "client", { email: "Snapshot@Example.TEST", called: "  Morag Test  " });
    await planFor(hall, personOf("snapshot").id, eventOf("dinner"), "approved_snapshot_source");
    await person("variant", "planner");
    await planFor(hall, personOf("variant").id, eventOf("dinner"), "variant_configuration", {}, "candidate");
    // Only the loosest rule let these three in: a variant put away, a variant's link without its variant, a room that is gone.
    await person("archived variant", "client");
    await planFor(hall, personOf("archived variant").id, eventOf("dinner"), "variant_configuration", {}, "archived");
    await person("lost variant", "client");
    await planFor(hall, personOf("lost variant").id, eventOf("dinner"), "variant_configuration");
    await person("other room", "client");
    await planFor(elsewhere, personOf("other room").id, eventOf("dinner"), "source_configuration");
    // Two plans on one event are one person; one person on two events is two rows. A cancelled event kept its page's door.
    await planFor(hall, personOf("source").id, eventOf("dinner"), "source_configuration");
    await planFor(hall, personOf("source").id, eventOf("wedding"), "source_configuration");
    await planFor(elsewhere, personOf("source").id, eventOf("elsewhere"), "source_configuration");

    // Nobody of these saw the event.
    await person("deleted plan", "client");
    await planFor(hall, personOf("deleted plan").id, eventOf("dinner"), "source_configuration", { deleted: true });
    await person("public plan", "client");
    await planFor(hall, personOf("public plan").id, eventOf("dinner"), "source_configuration", { publicPreview: true });
    await person("on a deleted event", "client");
    await planFor(hall, personOf("on a deleted event").id, eventOf("deleted event"), "source_configuration");
    await person("a colleague", "staff", { venueId: hall.venueId });
    await planFor(hall, personOf("a colleague").id, eventOf("dinner"), "source_configuration");
    await person("without a link", "client");
    await person("without an address", "client", { email: "erased" });
    await planFor(hall, personOf("without an address").id, eventOf("dinner"), "source_configuration");
    // Closing an account leaves a customer their plans and takes the sign-in off.
    await person("a closed account", "client", { signsIn: false });
    await planFor(hall, personOf("a closed account").id, eventOf("dinner"), "source_configuration");
    await planFor(hall, null, eventOf("dinner"), "source_configuration");
    // One address in two spellings: the account that somebody signs in to has the row.
    await person("spelt small", "client", { email: "twice@example.test", signsIn: false });
    await person("spelt large", "client", { email: "Twice@Example.test" });
    await planFor(hall, personOf("spelt small").id, eventOf("dinner"), "source_configuration");
    await planFor(hall, personOf("spelt large").id, eventOf("dinner"), "source_configuration");
    before = await everything();
  }, 180_000);
  afterAll(async () => { await base?.close(); }, 120_000);

  it("gives up after five seconds behind somebody else's work, and leaves the database as it was", async () => {
    const holder = await base.pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("UPDATE events SET name = name WHERE id = $1", [eventOf("dinner")]);
      const began = performance.now();
      expect(await release()).toBe("55P03");
      expect(performance.now() - began).toBeGreaterThan(4_500);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    expect((await base.pool.query("SELECT to_regclass('public.event_participants') AS made")).rows).toEqual([{ made: null }]);
    expect(await everything()).toEqual(before);
  });

  it("lets in everybody whom the loosest of the three rules let in, and nobody else, and changes no other row", async () => {
    expect(await release()).toBe("made");
    expect(await letIn("dinner")).toEqual(["archived variant", "lost variant", "other room", "snapshot", "source", "spelt large", "variant"]);
    expect(await letIn("wedding")).toEqual(["source"]);
    expect(await letIn("elsewhere")).toEqual(["source"]);
    expect(await letIn("deleted event")).toEqual([]);
    expect(await everything()).toEqual(before);
  });

  it("writes each of them as taken up by their own account, at the event's own venue, as the release did it and no colleague", async () => {
    const { rows } = await base.pool.query<{ name: string; email: string; part: string; origin: string; venue_id: string; taken_up: boolean; added_by: string | null; removed_at: Date | null }>(
      `SELECT name, email, part, origin, venue_id, taken_up_at IS NOT NULL AS taken_up, added_by, removed_at FROM event_participants
       WHERE event_id = $1 AND user_id = ANY ($2)`, [eventOf("dinner"), ["snapshot", "variant", "other room"].map((name) => personOf(name).id)]);
    const row = (email: string, name: string, part: string) => ({ name, email, part, origin: "migration", venue_id: hall.venueId, taken_up: true, added_by: null, removed_at: null });
    expect(rows.sort((a, b) => a.email.localeCompare(b.email))).toEqual([
      row("other room@example.test", "Test other room", "client"),
      row("snapshot@example.test", "Morag Test", "client"),
      row("variant@example.test", "Test variant", "planner"),
    ]);
  });

  it("run again, writes nothing, and brings back nobody who was taken off since", async () => {
    await base.pool.query("UPDATE event_participants SET removed_at = now() WHERE event_id = $1 AND user_id = $2", [eventOf("dinner"), personOf("variant").id]);
    const stands = await allRows();
    for (let again = 0; again < 2; again += 1) {
      expect((await base.pool.query(backfill)).rowCount).toBe(0);
      expect(await allRows()).toEqual(stands);
    }
  });

  describe("what the table holds by itself", () => {
    const insert = `INSERT INTO event_participants (event_id, venue_id, email, name, part, user_id, taken_up_at, removed_at, removed_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`;
    const now = new Date("2026-12-27T12:00:00.000Z");
    interface Row { event?: string; venueId?: string; email?: string; name?: string | null; part?: string; userId?: string | null; takenUpAt?: Date | null; removedAt?: Date | null; removedBy?: string | null }
    const put = (row: Row): Promise<string | null> => answerTo(base.pool, insert, [
      eventOf(row.event ?? "wedding"), row.venueId ?? hall.venueId, row.email ?? `${randomUUID()}@example.test`, row.name ?? null, row.part ?? "client",
      row.userId ?? null, row.takenUpAt ?? null, row.removedAt ?? null, row.removedBy ?? null]);

    it("one live row of an event for an address and one for an account, and any number that have ended", async () => {
      const email = "somebody@example.test";
      const account = personOf("without a link").id;
      expect(await put({ email })).toBe("taken");
      expect(await put({ email })).toBe("23505");
      expect(await put({ email, removedAt: now })).toBe("taken");
      expect(await put({ email, event: "dinner" })).toBe("taken");
      expect(await put({ userId: account, takenUpAt: now })).toBe("taken");
      expect(await put({ userId: account, takenUpAt: now })).toBe("23505");
      expect(await put({ userId: account, takenUpAt: now, removedAt: now })).toBe("taken");
    });

    it("an event's own venue, an address in small letters, a name with something in it, a part there is, and no half-taken or half-removed row", async () => {
      expect(await put({ venueId: elsewhere.venueId })).toBe("23503");
      for (const refused of [
        { email: "Somebody@example.test" }, { email: " somebody@example.test" }, { email: "somebody" }, { name: "   " }, { part: "staff" },
        { userId: personOf("source").id }, { takenUpAt: now }, { removedBy: hall.admin.id },
      ]) expect(await put(refused), JSON.stringify(refused)).toBe("23514");
    });

    it("goes with its event and with its account, and forgets a colleague whose account goes", async () => {
      const going = await eventIn(base.pool, hall.venueId, "TEST ONLY going");
      events.set("going", going);
      const colleague = randomUUID();
      await base.pool.query("INSERT INTO users (id, email, name, role) VALUES ($1, 'colleague@venue.test', 'Test colleague', 'staff')", [colleague]);
      const account = personOf("deleted plan").id;
      await base.pool.query(`INSERT INTO event_participants (event_id, venue_id, email, part, user_id, taken_up_at, added_by, removed_at, removed_by)
        VALUES ($1, $2, 'a@example.test', 'client', NULL, NULL, $3, now(), $3), ($1, $2, 'b@example.test', 'client', $4, now(), $3, NULL, NULL)`,
      [going, hall.venueId, colleague, account]);
      await base.pool.query("DELETE FROM users WHERE id = $1", [colleague]);
      const left = "SELECT email, added_by, removed_by, removed_at IS NOT NULL AS removed FROM event_participants WHERE event_id = $1 ORDER BY email";
      expect((await base.pool.query(left, [going])).rows).toEqual([
        { email: "a@example.test", added_by: null, removed_by: null, removed: true }, { email: "b@example.test", added_by: null, removed_by: null, removed: false }]);
      await base.pool.query("UPDATE configurations SET user_id = NULL WHERE user_id = $1", [account]);
      await base.pool.query("DELETE FROM users WHERE id = $1", [account]);
      expect((await base.pool.query(left, [going])).rows).toMatchObject([{ email: "a@example.test" }]);
      await base.pool.query("DELETE FROM events WHERE id = $1", [going]);
      expect((await base.pool.query(left, [going])).rows).toEqual([]);
    });
  });
});
