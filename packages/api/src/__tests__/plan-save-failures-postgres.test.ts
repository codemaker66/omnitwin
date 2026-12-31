import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { apiLoggerOptions } from "../observability/health-redaction.js";
import { planRoutes } from "../routes/plans.js";
import { documentSaving } from "../services/plan-document-write.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import { watchedDatabase, type AtStatement, type WatchedDatabase } from "./helpers/plan-race.js";
import { PLAN_ASKERS, disposablePlatformDatabase, type PlantedPlan } from "./helpers/plan-readers.js";
import { composeSave, copyOf, everythingStoredOf, nudged, savingBench, withPieces, type ComposedSave, type SavingBench } from "./helpers/plan-saving.js";
import { storedPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// A save of a plan kept as one document, or of one kept as rows that it takes
// over, that fails halfway, on the migrated database (T-926): the connection
// ends before one of its statements, the answer to its last one is lost, or
// the database refuses one of its writes or passes it over.
//
// What stands afterwards is the plan as it was or the save whole, never a
// part of it: a plan kept as rows is still kept as rows, or is its document's
// in every table. The device was told nothing it can go by, so it sends the
// same request again, and that settles it: stored once, whichever had
// happened.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan save failure tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

/** The five tables a save writes, and the column of each that names the plan. */
const TABLES = {
  configurations: "id", plan_documents: "configuration_id", plan_document_saves: "configuration_id", placed_objects: "configuration_id", configuration_layout_revisions: "configuration_id",
} as const;

/** How the plan is kept that the save is of. */
const KEPT = ["one document", "rows"] as const;
type Kept = (typeof KEPT)[number];

describe.skipIf(target === undefined)("a save that fails halfway, on the migrated database", { timeout: 120_000 }, () => {
  let bench: SavingBench;
  let watched: WatchedDatabase;
  let failing: FastifyInstance;
  const said: string[] = [];

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_save_failures");
    watched = watchedDatabase(target, `the_failing_save_${randomUUID()}`);
    // It logs and answers a failure as the API does.
    failing = Fastify({ logger: apiLoggerOptions("production", { write: (line) => { said.push(line); } }) });
    registerErrorNormalizer(failing);
    await failing.register(planRoutes, { db: watched.db, codeLimit: () => Promise.resolve(), saving: documentSaving(watched.db), prefix: "/plans" });
  }, 180_000);
  afterAll(async () => {
    await failing?.close();
    await watched?.close();
    await bench?.close();
  });

  const STAFF = PLAN_ASKERS["the venue's staff"];

  /** A plan with notes and what the server keeps for a piece, and a save of it that moves, adds and leaves out. */
  async function aSave(kept: Kept): Promise<{ readonly plan: PlantedPlan; readonly headers: Record<string, string>; readonly save: ComposedSave; readonly before: string }> {
    bench.nextMinute();
    const options = { ownerId: bench.them.readers.owner.id };
    const plan = kept === "rows" ? await bench.plantRows(options) : await bench.plant(storedPlan("carried-keys"), options);
    const headers = bench.them.headersFor(STAFF, plan);
    const copy = copyOf(await bench.open(plan.id, headers));
    const document = withPieces(nudged(copy.document), (pieces) => {
      const [first] = pieces;
      if (first === undefined) throw new Error("A plan with pieces is needed");
      const { stacked: _stacked, notes: _notes, ...again } = first;
      return [...pieces.slice(0, 1), { ...again, id: randomUUID(), positionX: 3, positionZ: 3 }];
    });
    return { plan, headers, save: composeSave(copy, document), before: await everythingStoredOf(bench.pool, plan.id) };
  }

  /** The same request again is stored once, and what then stands is the save whole. */
  async function settled(plan: PlantedPlan, headers: Record<string, string>, save: ComposedSave, where: string): Promise<{ readonly replayed: boolean }> {
    const again = await bench.send(plan.id, save, headers);
    expect(again.statusCode, `${where}: ${again.body}`).toBe(200);
    const { data } = again.json<{ data: { revision: number; currentRevision: number; replayed: boolean; digest: string } }>();
    const revision = save.body.expectedRevision + 1;
    expect({ revision: data.revision, currentRevision: data.currentRevision, digest: data.digest }, where).toEqual({ revision, currentRevision: revision, digest: save.body.digest });
    const now = JSON.parse(await everythingStoredOf(bench.pool, plan.id)) as { readonly plan: { readonly plan_format: number }; readonly saves: unknown[]; readonly history: unknown[]; readonly rows: unknown[] };
    expect([now.plan.plan_format, now.saves.length, now.history.length, now.rows.length], where).toEqual([2, 1, 1, save.body.document.room.pieces.reduce((sum, piece) => sum + 1 + (piece.stacked?.length ?? 0), 0)]);
    expect((await bench.open(plan.id, headers)).digest, where).toBe(save.body.digest);
    return data;
  }

  /** Sends the save with one thing done to one statement, until there is no such statement; what each came to. */
  async function atEveryStatement(kept: Kept, what: (at: number, seen: (text: string) => void) => AtStatement, check: (text: string, stands: "as it was" | "changed") => void): Promise<number> {
    for (let at = 1; ; at += 1) {
      const { plan, headers, save, before } = await aSave(kept);
      let met = "";
      watched.follow(what(at, (text) => { met = text; }));
      const answer = await bench.send(plan.id, save, headers, failing);
      watched.follow(null);
      if (met === "") {
        expect(answer.statusCode, answer.body).toBe(200);
        return at - 1;
      }
      const where = `statement ${String(at)}, ${met.slice(0, 60)}`;
      const stands = await everythingStoredOf(bench.pool, plan.id) === before ? "as it was" : "changed";
      check(met.toLowerCase(), stands);
      // Whatever it is answered, it is not told that it was stored when it was not.
      if (answer.statusCode === 200) expect(stands, where).toBe("changed");
      const { replayed } = await settled(plan, headers, save, where);
      expect(replayed, where).toBe(stands === "changed");
    }
  }

  it.each(KEPT)("the connection ended before any statement leaves the plan as it was, and the same request then stores it: kept as %s", async (kept) => bench.whileAdopting(async () => {
    const statements = await atEveryStatement(kept,
      (at, seen) => ({ at, before: async (text, serverProcess) => {
        seen(text);
        await bench.pool.query("SELECT pg_terminate_backend($1, 5000)", [serverProcess]);
      } }),
      (text, stands) => { expect(stands, text).toBe("as it was"); },
    );
    expect(statements).toBeGreaterThan(15);
    expect(await verifyPlanProjections(bench.db as never)).toMatchObject({ mismatched: 0, unread: 0 });
  }));

  it.each(KEPT)("an answer lost at any statement leaves the plan as it was, but for the last, which stored it, and the same request says so: kept as %s", async (kept) => bench.whileAdopting(async () => {
    let commits = 0;
    await atEveryStatement(kept,
      (at, seen) => ({ at, before: (text) => {
        seen(text);
        return Promise.resolve();
      }, answerLost: true }),
      (text, stands) => {
        // The first two end the plan's opening and the save's judgement, which write nothing. The third is the save's.
        if (text === "commit") commits += 1;
        expect(stands, `${text}, the commits so far: ${String(commits)}`).toBe(text === "commit" && commits === 3 ? "changed" : "as it was");
      },
    );
    expect(commits).toBe(3);
    expect(await verifyPlanProjections(bench.db as never)).toMatchObject({ mismatched: 0, unread: 0 });
  }));

  /** A save while the database does one thing to every row of the plan that is written in one table: it fails, nothing of it stands, and sent again it is stored. */
  async function whileTheDatabase(kept: Kept, does: string, events: string, table: keyof typeof TABLES): Promise<void> {
    const { plan, headers, save, before } = await aSave(kept);
    const name = `test_only_${randomUUID().replaceAll("-", "")}`;
    await bench.pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${does}; END $$`);
    try {
      await bench.pool.query(`CREATE TRIGGER ${name} BEFORE ${events} ON ${table} FOR EACH ROW WHEN (NEW.${TABLES[table]} = '${plan.id}') EXECUTE FUNCTION ${name}()`);
      const from = said.length;
      const answer = await bench.send(plan.id, save, headers, failing);
      expect(answer.statusCode, answer.body).toBe(500);
      expect(await everythingStoredOf(bench.pool, plan.id)).toBe(before);
      const words = said.slice(from).join("\n");
      expect(words).toContain("request errored");
      expect(words + answer.body).not.toContain("CANARY");
    } finally {
      await bench.pool.query(`DROP FUNCTION ${name}() CASCADE`);
    }
    expect(await settled(plan, headers, save, table)).toMatchObject({ replayed: false });
  }

  const everyTable = Object.keys(TABLES) as (keyof typeof TABLES)[];
  it.each(KEPT.flatMap((kept) => everyTable.map((table) => [table, kept] as const)))("a write the database refuses in %s leaves nothing of the save behind, and no word of it in the log: kept as %s", async (table, kept) => bench.whileAdopting(async () => {
    await whileTheDatabase(kept, "RAISE EXCEPTION 'TEST ONLY refused'", "INSERT OR UPDATE", table);
  }));

  // A trigger that answers with no row passes the write over, and the statement ends without an error. A new piece's row
  // that is passed over is told as an id that is taken, which is no "saved" either; so the pieces are met as they change.
  // An older plan has no document until it is taken over, so its first is a new row.
  it.each(KEPT.flatMap((kept) => ([
    ["configurations", "UPDATE"], ["plan_documents", kept === "rows" ? "INSERT" : "UPDATE"], ["plan_document_saves", "INSERT"], ["placed_objects", "UPDATE"], ["configuration_layout_revisions", "INSERT"],
  ] as const).map(([table, event]) => [table, kept, event] as const)))("a write the database passes over in %s with no error is not answered as saved: kept as %s", async (table, kept, event) => bench.whileAdopting(async () => {
    await whileTheDatabase(kept, "RETURN NULL", event, table);
  }));

  it("a conflict that cannot read who changed a public preview does not name it in the line that says so", async () => bench.whileOpen(async () => {
    const plan = await bench.plant(storedPlan("rigid-groups"), { preview: true });
    const headers = bench.them.headersFor(PLAN_ASKERS["a link"], plan);
    const copy = copyOf(await bench.open(plan.id, headers));
    const stale = composeSave({ ...copy, revision: 9 }, nudged(copy.document));
    const from = said.length;
    // The connection ended before each statement in turn, so before that reading too.
    for (let at = 1, met = "?"; met !== ""; at += 1) {
      met = "";
      bench.nextMinute();
      watched.follow({ at, before: async (text, serverProcess) => {
        met = text;
        await bench.pool.query("SELECT pg_terminate_backend($1, 5000)", [serverProcess]);
      } });
      await bench.send(plan.id, stale, headers, failing);
      watched.follow(null);
    }
    const about = said.slice(from).filter((line) => line.includes("could not read who made the newer revision"));
    expect(about.length).toBeGreaterThan(0);
    expect(about.join("\n")).not.toContain(plan.id);
  }));
});
