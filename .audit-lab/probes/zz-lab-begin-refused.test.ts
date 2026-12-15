// A database that takes a connection and then refuses every BEGIN on it, as a pooler in front of a stopped server can.
// The driver's transaction() does not give such a connection back, and a pool lends ten. Three layouts are due: does
// the removal still come to an end? Nothing is asserted; what each code did is kept.
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import { removeLapsedDietaryNotes as removeAsReviewed } from "../services/zz-lab-dietary-reviewed.js";
import { dbOf, DEFAULT_OPTIONS, makeLapsed, makePool, makeWorld, note, settled, sleep, target, throwingPool, type Db, type Sizes, type World } from "./zz-lab-kit.js";

const run = randomUUID().slice(0, 8);
const SMALL: Sizes = { pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 };

describe.skipIf(target === undefined)("a database that refuses every BEGIN", () => {
  let admin: Pool;
  let db: Db;
  let world: World;
  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, undefined, 4);
    db = dbOf(admin);
    world = await makeWorld(db);
  });
  afterAll(async () => { await admin?.end(); });

  it.each([["reviewed", removeAsReviewed], ["this", removeLapsedDietaryNotes]] as const)("three layouts due, the code as %s", async (which, remove) => {
    await removeLapsedDietaryNotes(db as never, { now: new Date() });
    for (const n of [1, 2, 3]) await makeLapsed(db, admin, world, SMALL, `LABNOTE${String(n)}${randomUUID().slice(0, 8)}`);
    const pool = throwingPool(`lab_begin_${run}`, (sql) => /^begin/iu.test(sql), "the server closed the connection", DEFAULT_OPTIONS, 10);
    const lent: PoolClient[] = [];
    pool.on("connect", (client) => { lent.push(client); });
    const running = settled((remove as typeof removeLapsedDietaryNotes)(dbOf(pool) as never, { now: new Date() }));
    const ended = await Promise.race([running.then((outcome) => ({ ended: true, outcome })), sleep(15_000).then(() => ({ ended: false, outcome: null }))]);
    note("begin-refused", { code: which, ...ended, connections: pool.totalCount, givenBack: pool.idleCount, stillAsking: pool.waitingCount });
    for (const client of lent) await (client as unknown as { end: () => Promise<void> }).end().catch(() => undefined);
    expect(lent.length).toBeGreaterThan(0);
  }, 60_000);
});
