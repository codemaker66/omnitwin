import { randomUUID } from "node:crypto";
import { PlanNewAnswerSchema, type PlanNewRequest } from "@omnitwin/types/plan-save";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { apiLoggerOptions } from "../observability/health-redaction.js";
import { claimConfigRoutes } from "../routes/claim-config.js";
import { planRoutes } from "../routes/plans.js";
import { cleanupPreviewConfigurations } from "../services/cleanup.js";
import { hashClaimSecret } from "../services/configuration-claim-secrets.js";
import { documentSaving } from "../services/plan-document-write.js";
import { setPlanSwitches } from "../services/plan-switches.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import { race, watchedDatabase, type AtStatement, type StatementRef, type WatchedDatabase } from "./helpers/plan-race.js";
import { PLAN_ASKERS, disposablePlatformDatabase } from "./helpers/plan-readers.js";
import { everythingStoredOf, newPlan, newPlanFor, savingBench, type Answered, type SavingBench } from "./helpers/plan-saving.js";

// ---------------------------------------------------------------------------
// Making a plan that is kept as one document while something else happens to
// it, and making one on a connection that is cut, on the migrated database
// (T-926).
//
// Each pair is tried at every place there is: one is stopped before each of
// its statements in turn while the other runs to its end or into a wait, and
// then the other way round (helpers/plan-race.ts). A making has few statements,
// so the gate tries them all.
//
// Whatever way they fall together, there is one plan under an id or none; it is
// there whole or not at all; whoever is told that it was made can open it; and
// nobody is answered with a failure of the server but for a connection that was
// cut, whose request, sent again, makes the plan or finds it.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("New plan races");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

/** The tables a new plan is written to, and the column of each that names it. */
const TABLES = {
  configurations: "id", plan_documents: "configuration_id", configuration_claim_secrets: "configuration_id", configuration_layout_revisions: "configuration_id",
} as const;

/** An answer in a word: its status when it is well, and otherwise its code. */
const word = (answer: Answered): string => (answer.statusCode < 300 ? "done" : answer.json<{ code?: string }>().code ?? String(answer.statusCode));

/** The statement that takes the plan's id. */
const takesTheId = (text: string): boolean => text.startsWith('insert into "configurations"');

interface Held {
  readonly plan: { readonly user_id: string | null; readonly plan_format: number; readonly revision: number; readonly is_public_preview: boolean } | null;
  readonly document: object | null;
  readonly history: readonly { readonly revision: number }[] | null;
}

describe.skipIf(target === undefined)("a new plan and what happens at the same moment, on the migrated database", { timeout: 120_000 }, () => {
  let bench: SavingBench;
  let mine: WatchedDatabase;
  let theirs: WatchedDatabase;
  /** The plan routes, each on its own watched connections; the claim, on the second's. */
  let making: FastifyInstance;
  let makingToo: FastifyInstance;
  let claiming: FastifyInstance;
  const said: string[] = [];

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_new_races");
    mine = watchedDatabase(target, `the_making_${randomUUID()}`);
    theirs = watchedDatabase(target, `the_other_${randomUUID()}`);
    const plans = async (on: WatchedDatabase): Promise<FastifyInstance> => {
      // It logs and answers a failure as the API does.
      const server = Fastify({ logger: apiLoggerOptions("production", { write: (line) => { said.push(line); } }) });
      registerErrorNormalizer(server);
      await server.register(planRoutes, { db: on.db, codeLimit: () => Promise.resolve(), saving: documentSaving(on.db), prefix: "/plans" });
      return server;
    };
    making = await plans(mine);
    makingToo = await plans(theirs);
    claiming = Fastify();
    await claiming.register(claimConfigRoutes, { db: theirs.db, prefix: "/configurations" });
    // What earlier suites left behind is swept before the sweep is raced.
    await cleanupPreviewConfigurations(bench.db as never, new Date());
  }, 180_000);
  beforeEach(() => { bench.nextMinute(); });
  afterAll(async () => {
    await Promise.all([making?.close(), makingToo?.close(), claiming?.close()]);
    await mine?.close();
    await theirs?.close();
    await bench?.close();
  });

  const account = (name: "the owner" | "somebody signed in"): Record<string, string> => bench.them.headersFor(PLAN_ASKERS[name]);
  const browser = (secret = `CANARYSECRET-${randomUUID()}`): Record<string, string> => ({ "x-plan-claim-secret": secret });
  /** Whoever makes a plan: with an account, and without one, which writes the browser's secret too. */
  const MAKERS = ["an account", "a browser"] as const;
  const headersOf = (maker: (typeof MAKERS)[number]): Record<string, string> => (maker === "an account" ? account("the owner") : browser());
  const hashesOf = async (planId: string): Promise<readonly string[]> =>
    (await bench.pool.query<{ secret_hash: string }>("SELECT secret_hash FROM configuration_claim_secrets WHERE configuration_id = $1", [planId])).rows.map((row) => row.secret_hash);
  const held = async (planId: string): Promise<Held> => JSON.parse(await everythingStoredOf(bench.pool, planId)) as Held;

  /** Nothing of a plan stands, or the whole of the one this request makes. */
  async function stands(request: PlanNewRequest, headers: Record<string, string>, where: string): Promise<"nothing" | "the plan"> {
    const now = await held(request.id);
    const hashes = await hashesOf(request.id);
    if (now.plan === null) {
      expect([now.document, now.history, hashes], where).toEqual([null, null, []]);
      return "nothing";
    }
    const secret = headers["x-plan-claim-secret"];
    expect({ ...now.plan, whole: now.document !== null, history: now.history?.map(({ revision }) => revision), hashes }, where).toMatchObject({
      plan_format: 2, revision: 1, is_public_preview: secret !== undefined, whole: true, history: [1], hashes: secret === undefined ? [] : [hashClaimSecret(secret)],
    });
    return "the plan";
  }

  /** Races two at every place either can be stopped at: how many places there were, and whether one was seen to wait for the other. */
  async function everyPlace(
    one: (at: number, oneFirst: boolean) => Promise<{ readonly reached: boolean; readonly waited: boolean }>,
  ): Promise<{ readonly places: number; readonly waited: boolean }> {
    let places = 0;
    let waited = false;
    for (const oneFirst of [true, false]) {
      for (let at = 1; ; at += 1) {
        bench.nextMinute();
        const fell = await one(at, oneFirst);
        if (!fell.reached) break;
        places += 1;
        waited ||= fell.waited;
      }
    }
    return { places, waited };
  }

  it.each(MAKERS)("the same request twice from %s: one plan, and both are told of it", async (maker) => bench.whileOpen(async () => {
    const { places, waited } = await everyPlace(async (at, oneFirst) => {
      const headers = headersOf(maker);
      const request = newPlanFor(headers);
      const [ahead, behind] = oneFirst ? [mine, theirs] : [theirs, mine];
      const [first, second] = oneFirst ? [making, makingToo] : [makingToo, making];
      const fell = await race(bench.pool, ahead, behind, at, () => bench.make(request, headers, { on: first }), () => bench.make(request, headers, { on: second }));
      const where = `stopped at ${String(at)}`;
      expect(fell.first.statusCode, `${where}: ${fell.first.body}`).toBe(200);
      if (fell.second !== null) {
        expect(fell.second.statusCode, `${where}: ${fell.second.body}`).toBe(200);
        expect(PlanNewAnswerSchema.parse(fell.second.json()), where).toEqual(PlanNewAnswerSchema.parse(fell.first.json()));
      }
      expect(await stands(request, headers, where)).toBe("the plan");
      return fell;
    });
    expect(places).toBeGreaterThan(14);
    // The second comes to the plan's id while the first holds it.
    expect(waited).toBe(true);
    expect(await verifyPlanProjections(bench.db as never)).toMatchObject({ mismatched: 0, unread: 0 });
  }));

  it("two people under one id: one has the plan, whole, and the other is told that the id is taken", async () => bench.whileOpen(async () => {
    const { waited } = await everyPlace(async (at, oneFirst) => {
      const request = newPlan();
      const [first, second] = oneFirst ? [account("the owner"), account("somebody signed in")] : [account("somebody signed in"), account("the owner")];
      const fell = await race(bench.pool, mine, theirs, at, () => bench.make(request, first, { on: making }), () => bench.make(request, second, { on: makingToo }));
      const where = `stopped at ${String(at)}`;
      if (fell.second === null) return fell;
      expect([word(fell.first), word(fell.second)].sort(), where).toEqual(["PLAN_ID_TAKEN", "done"]);
      expect(await stands(request, word(fell.first) === "done" ? first : second, where)).toBe("the plan");
      return fell;
    });
    expect(waited).toBe(true);
  }));

  it("one browser's request with nobody signed in, and again as somebody signs in there: one plan, whole, and nobody has it who may not", async () => bench.whileOpen(async () => {
    const ends = new Set<string>();
    const { waited } = await everyPlace(async (at, signedInFirst) => {
      const secret = `CANARYSECRET-${randomUUID()}`;
      const request = newPlanFor(browser(secret));
      const alone = () => bench.make(request, browser(secret), { on: making });
      const since = () => bench.make(request, { ...account("somebody signed in"), ...browser(secret) }, { on: makingToo });
      const fell = signedInFirst ? await race(bench.pool, theirs, mine, at, since, alone) : await race(bench.pool, mine, theirs, at, alone, since);
      if (fell.second === null) return fell;
      const [ofNobody, ofThem] = signedInFirst ? [fell.second, fell.first] : [fell.first, fell.second];
      const where = `stopped at ${String(at)}`;
      const now = (await held(request.id)).plan;
      // Whichever made it, the one who signed in can have it. Under the account it is no longer the bare secret's.
      expect(word(ofThem), where).toBe("done");
      expect(word(ofNobody), where).toBe(now?.is_public_preview === true ? "done" : "PLAN_ID_TAKEN");
      expect(await stands(request, now?.is_public_preview === true ? browser(secret) : {}, where)).toBe("the plan");
      ends.add(now?.is_public_preview === true ? "a preview" : "the account's");
      return fell;
    });
    expect([[...ends].sort(), waited]).toEqual([["a preview", "the account's"], true]);
  }));

  it("a claim while the plan is being made finds it whole or not at all", async () => bench.whileOpen(async () => {
    const ends = new Set<string>();
    await everyPlace(async (at, makingFirst) => {
      const secret = `CANARYSECRET-${randomUUID()}`;
      const request = newPlanFor(browser(secret));
      const make = () => bench.make(request, browser(secret), { on: making });
      const claim = () => claiming.inject({ method: "POST", url: `/configurations/${request.id}/claim`, headers: account("somebody signed in"), payload: { claimSecret: secret } });
      const fell = makingFirst ? await race(bench.pool, mine, theirs, at, make, claim) : await race(bench.pool, theirs, mine, at, claim, make);
      if (fell.second === null) return fell;
      const [made, claimed] = makingFirst ? [fell.first, fell.second] : [fell.second, fell.first];
      const where = `stopped at ${String(at)}: ${word(made)} ${word(claimed)}`;
      ends.add(`${word(made)} ${word(claimed)}`);
      if (word(claimed) === "done") {
        expect(await held(request.id), where).toMatchObject({ plan: { user_id: bench.them.readers.stranger.id, is_public_preview: false, plan_format: 2 } });
        expect(await hashesOf(request.id), where).toEqual([]);
      } else expect(await stands(request, browser(secret), where)).toBe("the plan");
      return fell;
    });
    // Until the plan stands there is none to claim. A claim stopped at its first statements comes after it.
    expect([...ends].sort()).toEqual(["done NOT_FOUND", "done done"]);
  }));

  it("the same request again while the plan is claimed is the same plan, or once it is claimed an id that is taken", async () => bench.whileOpen(async () => {
    for (const signedIn of [false, true]) {
      const ends = new Set<string>();
      await everyPlace(async (at, againFirst) => {
        const secret = `CANARYSECRET-${randomUUID()}`;
        const request = newPlanFor(browser(secret));
        expect(word(await bench.make(request, browser(secret)))).toBe("done");
        const who = account("somebody signed in");
        const again = () => bench.make(request, { ...browser(secret), ...(signedIn ? who : {}) }, { on: making });
        const claim = () => claiming.inject({ method: "POST", url: `/configurations/${request.id}/claim`, headers: who, payload: { claimSecret: secret } });
        const fell = againFirst ? await race(bench.pool, mine, theirs, at, again, claim) : await race(bench.pool, theirs, mine, at, claim, again);
        if (fell.second !== null) ends.add(againFirst ? `${word(fell.first)} ${word(fell.second)}` : `${word(fell.second)} ${word(fell.first)}`);
        expect((await held(request.id)).history).toHaveLength(1);
        return fell;
      });
      // The account that took it over is told of its own plan. The old secret alone proves nothing by then.
      expect([...ends].sort(), signedIn ? "signed in" : "with the secret alone").toEqual(signedIn ? ["done done"] : ["PLAN_ID_TAKEN done", "done done"]);
    }
  }));

  it("the same request again while the sweep takes the plan is answered with a plan, and what stands is whole", async () => bench.whileOpen(async () => {
    const left = new Set<string>();
    await everyPlace(async (at, againFirst) => {
      const headers = browser();
      const request = newPlanFor(headers);
      expect(word(await bench.make(request, headers))).toBe("done");
      await bench.pool.query("UPDATE configurations SET updated_at = $2 WHERE id = $1", [request.id, new Date(Date.now() - 73 * 3_600_000)]);
      const again = () => bench.make(request, headers, { on: making });
      const sweep = () => cleanupPreviewConfigurations(theirs.db, new Date());
      const fell = againFirst ? await race(bench.pool, mine, theirs, at, again, sweep) : await race(bench.pool, theirs, mine, at, sweep, again);
      if (fell.second === null) {
        // Neither was stopped, so this plan, old by now, may still stand: it is swept here, and the next sweep finds its own plan only.
        await sweep();
        return fell;
      }
      const [answered, swept] = (againFirst ? [fell.first, fell.second] : [fell.second, fell.first]) as [Answered, number];
      const where = `stopped at ${String(at)}`;
      expect([word(answered), swept], where).toEqual(["done", 1]);
      // Asked before the sweep was done it is the plan that was; asked after it, the same request makes the plan anew.
      left.add(await stands(request, headers, where));
      return fell;
    });
    expect([...left].sort()).toEqual(["nothing", "the plan"]);
  }));

  it.each(MAKERS)("the save route closed while %s's plan is being made: a request that waited is refused, and a plan is whole or not there", async (maker) => bench.whileOpen(async () => {
    const close = async () => (await setPlanSwitches(theirs.db, { saveRoute: "closed" }, "TEST ONLY race")).saveRoute;
    const reopen = () => setPlanSwitches(bench.db as never, { saveRoute: "open" }, "TEST ONLY race");
    const raceAt = async (at: StatementRef, makingFirst: boolean) => {
      const headers = headersOf(maker);
      const request = newPlanFor(headers);
      const make = () => bench.make(request, headers, { on: making });
      const fell = makingFirst ? await race(bench.pool, mine, theirs, at, make, close) : await race(bench.pool, theirs, mine, at, close, make);
      await reopen();
      if (fell.second === null) return { ...fell, ended: "" };
      const ended = word((makingFirst ? fell.first : fell.second) as Answered);
      expect(await stands(request, headers, `stopped at ${String(at)}: ${ended}`)).toBe(ended === "done" ? "the plan" : "nothing");
      return { ...fell, ended };
    };
    // It had read that the route was open, and was held back before it wrote anything.
    expect(await raceAt(takesTheId, true)).toMatchObject({ reached: true, waited: false, ended: "SAVING_NOT_OPEN" });
    const ends = new Set<string>();
    const { waited } = await everyPlace(async (at, makingFirst) => {
      const fell = await raceAt(at, makingFirst);
      if (fell.reached) ends.add(fell.ended);
      return fell;
    });
    expect([...ends].sort()).toEqual(["SAVING_NOT_OPEN", "done"]);
    // A making reads the switches as they stand and holds nothing of theirs.
    expect(waited).toBe(false);
  }));

  // --- Cut off halfway -------------------------------------------------------

  /** Asks for a plan with one thing done to one statement, until there is no such statement; each time the same request is then sent again and settles it. */
  async function atEveryStatement(maker: (typeof MAKERS)[number], what: (at: number, seen: (text: string) => void) => AtStatement, standsAfter: (text: string) => "nothing" | "the plan"): Promise<number> {
    for (let at = 1; ; at += 1) {
      bench.nextMinute();
      const headers = headersOf(maker);
      const request = newPlanFor(headers);
      let met = "";
      mine.follow(what(at, (text) => { met = text; }));
      const answer = await bench.make(request, headers, { on: making });
      mine.follow(null);
      if (met === "") {
        expect(answer.statusCode, answer.body).toBe(200);
        return at - 1;
      }
      const where = `statement ${String(at)}, ${met.slice(0, 60)}`;
      // It is not told that the plan was made when nobody can say so.
      expect(answer.statusCode, `${where}: ${answer.body}`).toBeGreaterThanOrEqual(500);
      expect(await stands(request, headers, where), where).toBe(standsAfter(met.toLowerCase()));
      const again = await bench.make(request, headers);
      expect(again.statusCode, `${where}: ${again.body}`).toBe(200);
      expect(await stands(request, headers, where)).toBe("the plan");
      // And once more, from whoever lost that answer too.
      expect((await bench.make(request, headers)).json(), where).toEqual(again.json());
    }
  }

  it.each(MAKERS)("the connection ended before any statement leaves nothing of %s's plan, and the same request then makes it", async (maker) => bench.whileOpen(async () => {
    const statements = await atEveryStatement(maker, (at, seen) => ({ at, before: async (text, serverProcess) => {
      seen(text);
      await bench.pool.query("SELECT pg_terminate_backend($1, 5000)", [serverProcess]);
    } }), () => "nothing");
    expect(statements).toBeGreaterThan(7);
  }));

  it.each(MAKERS)("an answer lost at any statement leaves nothing of %s's plan, but for the last, which made it, and the same request finds it", async (maker) => bench.whileOpen(async () => {
    let commits = 0;
    await atEveryStatement(maker, (at, seen) => ({ at, before: (text) => {
      seen(text);
      return Promise.resolve();
    }, answerLost: true }), (text) => {
      if (text !== "commit") return "nothing";
      commits += 1;
      return "the plan";
    });
    expect(commits).toBe(1);
  }));

  /** Runs a case with a trigger on the table that meets this plan's row before it is written. */
  async function meetingAtTheTable(table: keyof typeof TABLES, planId: string, does: string, work: () => Promise<void>): Promise<void> {
    const name = `test_only_${randomUUID().replaceAll("-", "")}`;
    await bench.pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${does}; END $$`);
    try {
      await bench.pool.query(`CREATE TRIGGER ${name} BEFORE INSERT ON ${table} FOR EACH ROW WHEN (NEW.${TABLES[table]} = '${planId}') EXECUTE FUNCTION ${name}()`);
      await work();
    } finally {
      await bench.pool.query(`DROP FUNCTION ${name}() CASCADE`);
    }
  }

  it("a making that PostgreSQL ends to undo a deadlock is to be sent again, and is then made", async () => bench.whileOpen(async () => {
    const headers = browser();
    const request = newPlanFor(headers);
    await meetingAtTheTable("configuration_layout_revisions", request.id, "RAISE EXCEPTION 'TEST ONLY deadlock' USING ERRCODE = '40P01'", async () => {
      const answer = await bench.make(request, headers, { on: making });
      expect([answer.statusCode, word(answer)]).toEqual([409, "RETRY"]);
      expect(await stands(request, headers, "after the deadlock")).toBe("nothing");
    });
    expect((await bench.make(request, headers)).statusCode).toBe(200);
    expect(await stands(request, headers, "sent again")).toBe("the plan");
  }));

  it.each((Object.keys(TABLES) as (keyof typeof TABLES)[]).flatMap((table) => [["refuses", table], ["passes over with no error", table]] as const))(
    "a write the database %s in %s makes no plan, and the same request then makes it", async (does, table) => bench.whileOpen(async () => {
      const secret = `CANARYSECRET-${randomUUID()}`;
      const headers = browser(secret);
      const request = newPlanFor(headers);
      await meetingAtTheTable(table, request.id, does === "refuses" ? "RAISE EXCEPTION 'TEST ONLY refused'" : "RETURN NULL", async () => {
        const from = said.length;
        const answer = await bench.make(request, headers, { on: making });
        expect(answer.statusCode, answer.body).toBe(500);
        expect(await stands(request, headers, table)).toBe("nothing");
        const words = said.slice(from).join("\n");
        expect(words).toContain("request errored");
        for (const trace of [secret, hashClaimSecret(secret), request.id]) expect(words + answer.body).not.toContain(trace);
      });
      expect((await bench.make(request, headers)).statusCode).toBe(200);
      expect(await stands(request, headers, table)).toBe("the plan");
    }));
});
