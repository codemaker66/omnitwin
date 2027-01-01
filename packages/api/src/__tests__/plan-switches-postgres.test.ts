import { randomUUID } from "node:crypto";
import { PlanNewOpenAnswerSchema, PlanStateAnswerSchema } from "@omnitwin/types/plan-save";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runSwitchOperator } from "../scripts/set-plan-switches.js";
import { SWITCHES_CLOSED } from "../services/plan-access.js";
import { readPlanSwitches, setPlanSwitches, storedPlanSwitches, whatStopsOpening } from "../services/plan-switches.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { PLAN_ASKERS, disposablePlatformDatabase, type PlantedPlan } from "./helpers/plan-readers.js";
import { composeSave, copyOf, newPlan, nudged, savingBench, type SavingBench } from "./helpers/plan-saving.js";
import { whileSending, withSendingOpen } from "./helpers/plan-sending.js";
import { storedPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// The switches that open saving a plan as one document (T-926) and sending one
// to its venue (T-1052), in their one row of the migrated database, and the
// operator's command that turns them. What a save waiting for its plan finds
// when the route is closed meanwhile is in plan-save-races-postgres.test.ts,
// and what a plan being made finds then is in plan-new-races-postgres.test.ts.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan switch tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

describe.skipIf(target === undefined)("the switches that open saving and sending, on the migrated database", { timeout: 30_000 }, () => {
  let bench: SavingBench;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_switches");
  }, 180_000);
  beforeEach(() => { bench.nextMinute(); });
  afterAll(async () => { await bench?.close(); });

  const STAFF = PLAN_ASKERS["the venue's staff"];
  const read = () => bench.db.transaction((tx) => readPlanSwitches(tx as never));
  const stateOf = async (plan: PlantedPlan) => {
    const answer = await bench.server.inject({ method: "GET", url: `/plans/${plan.id}/state`, headers: bench.them.headersFor(STAFF, plan) });
    const { mode, viewReason } = PlanStateAnswerSchema.parse(answer.json()).data.access;
    return [mode, viewReason];
  };
  /** What a save of the plan as it stands is answered. */
  const savedNow = async (plan: PlantedPlan): Promise<string> => {
    const headers = bench.them.headersFor(STAFF, plan);
    const copy = copyOf(await bench.open(plan.id, headers));
    const answer = await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers);
    return answer.statusCode === 200 ? "stored" : answer.json<{ code: string }>().code;
  };
  /** Whether a plan can be made: what the question is answered, and then what a request to make one is. */
  const makingNow = async (): Promise<readonly [boolean, string]> => {
    const asked = await bench.server.inject({ method: "GET", url: "/plans/new" });
    expect(asked.statusCode, asked.body).toBe(200);
    const answer = await bench.make(newPlan(), bench.them.headersFor(STAFF));
    return [PlanNewOpenAnswerSchema.parse(asked.json()).data.open, answer.statusCode === 200 ? "made" : answer.json<{ code: string }>().code];
  };

  it("every one stands closed after a migration, and no plan can be made", async () => {
    expect(await storedPlanSwitches(bench.db as never)).toMatchObject({ saveRoute: "closed", sendRoute: "closed", guestsRoute: "closed", adoption: "closed", adoptionPlanIds: [] });
    expect(await read()).toEqual(SWITCHES_CLOSED);
    expect(await makingNow()).toEqual([false, "SAVING_NOT_OPEN"]);
  });

  it("every request goes by the row as it stands: opened, closed and opened again with no restart", async () => bench.whileOpen(async () => {
    const plan = await bench.plant(storedPlan("rigid-groups"), { ownerId: bench.them.readers.owner.id });
    const turn = (saveRoute: "open" | "closed") => setPlanSwitches(bench.db as never, { saveRoute }, "TEST ONLY switches");
    expect([await stateOf(plan), await savedNow(plan), await makingNow()]).toEqual([["edit", null], "stored", [true, "made"]]);
    await turn("closed");
    // What was saved while it was open stays, and can be looked at.
    expect([await stateOf(plan), await savedNow(plan), await makingNow()]).toEqual([["view", "saving-not-open"], "SAVING_NOT_OPEN", [false, "SAVING_NOT_OPEN"]]);
    await turn("open");
    expect([await stateOf(plan), await savedNow(plan), await makingNow()]).toEqual([["edit", null], "stored", [true, "made"]]);
  }));

  it("saving and sending are two acts: each is turned by its own word, and the other stays as it stands", async () => bench.whileOpen(async () => {
    const plan = await bench.plant(storedPlan("rigid-groups"), { ownerId: bench.them.readers.owner.id });
    const turn = (change: Parameters<typeof setPlanSwitches>[1]) => setPlanSwitches(bench.db as never, change, "TEST ONLY switches");
    const words = async () => {
      const { saveRoute, sendRoute } = await read();
      return [saveRoute, sendRoute];
    };
    try {
      expect(await words()).toEqual(["open", "closed"]);
      expect(await turn({ sendRoute: "open" })).toMatchObject({ saveRoute: "open", sendRoute: "open", adoption: "closed", changedBy: "TEST ONLY switches" });
      expect([await words(), await savedNow(plan)]).toEqual([["open", "open"], "stored"]);
      await turn({ saveRoute: "closed" });
      expect([await words(), await savedNow(plan)]).toEqual([["closed", "open"], "SAVING_NOT_OPEN"]);
      await turn({ saveRoute: "open", sendRoute: "closed" });
      expect([await words(), await savedNow(plan)]).toEqual([["open", "closed"], "stored"]);
    } finally {
      await turn({ sendRoute: "closed" });
    }
  }));

  it("keeping guests is a third act: it is turned by its own word, and neither of the others turns it", async () => bench.whileOpen(async () => {
    const turn = (change: Parameters<typeof setPlanSwitches>[1]) => setPlanSwitches(bench.db as never, change, "TEST ONLY switches");
    const words = async () => {
      const { saveRoute, sendRoute, guestsRoute } = await read();
      return [saveRoute, sendRoute, guestsRoute];
    };
    try {
      expect(await words()).toEqual(["open", "closed", "closed"]);
      expect(await turn({ guestsRoute: "open" })).toMatchObject({ saveRoute: "open", sendRoute: "closed", guestsRoute: "open" });
      await turn({ saveRoute: "closed", sendRoute: "open" });
      expect(await words()).toEqual(["closed", "open", "open"]);
      await turn({ guestsRoute: "closed" });
      expect(await words()).toEqual(["closed", "open", "closed"]);
    } finally {
      await turn({ saveRoute: "open", sendRoute: "closed", guestsRoute: "closed" });
    }
  }));

  it("a row that is missing reads as closed, and turning a switch makes it again", async () => bench.whileOpen(async () => {
    const plan = await bench.plant(storedPlan("rigid-groups"), { ownerId: bench.them.readers.owner.id });
    await setPlanSwitches(bench.db as never, { sendRoute: "open" }, "TEST ONLY switches");
    await bench.pool.query("DELETE FROM plan_save_switches");
    expect(await storedPlanSwitches(bench.db as never)).toBeNull();
    expect(await read()).toEqual(SWITCHES_CLOSED);
    expect([await stateOf(plan), await savedNow(plan), await makingNow()]).toEqual([["view", "saving-not-open"], "SAVING_NOT_OPEN", [false, "SAVING_NOT_OPEN"]]);
    expect(await setPlanSwitches(bench.db as never, { saveRoute: "open" }, "TEST ONLY switches"))
      .toMatchObject({ saveRoute: "open", sendRoute: "closed", adoption: "closed", adoptionPlanIds: [], changedBy: "TEST ONLY switches" });
    expect([await savedNow(plan), await makingNow()]).toEqual(["stored", [true, "made"]]);
  }));

  it.each([
    ["the table is not there", "42P01", "ALTER TABLE plan_save_switches RENAME TO test_only_away", "ALTER TABLE test_only_away RENAME TO plan_save_switches"],
    ["a column of it is not", "42703", "ALTER TABLE plan_save_switches RENAME COLUMN save_route TO test_only_away", "ALTER TABLE plan_save_switches RENAME COLUMN test_only_away TO save_route"],
    // One read tells them all, so without this word saving is closed too. The deploy migrates before the new version serves, so no release meets that.
    ["the word of sending is not", "42703", "ALTER TABLE plan_save_switches RENAME COLUMN send_route TO test_only_away", "ALTER TABLE plan_save_switches RENAME COLUMN test_only_away TO send_route"],
  ] as const)("when they cannot be read, because %s, a plan opens to look at and nothing is saved or made; each request says so in the log once", async (_why, sqlState, away, back) => bench.whileOpen(async () => {
    const plan = await bench.plant(storedPlan("rigid-groups"), { ownerId: bench.them.readers.owner.id });
    const mine = newPlan();
    const headers = bench.them.headersFor(STAFF, plan);
    const first = await bench.make(mine, headers);
    expect(first.statusCode, first.body).toBe(200);
    await bench.pool.query(away);
    try {
      const from = bench.lines.length;
      expect((await bench.open(plan.id, headers)).access).toMatchObject({ mode: "view", viewReason: "saving-not-open" });
      expect([await stateOf(plan), await savedNow(plan), await makingNow()]).toEqual([["view", "saving-not-open"], "SAVING_NOT_OPEN", [false, "SAVING_NOT_OPEN"]]);
      const said = bench.lines.slice(from).filter((line) => line.includes("plan.switches_unreadable"));
      // The load, the state, the load and the save of a save, the question whether a plan can be made, and the making.
      expect(said).toHaveLength(6);
      for (const line of said) expect(line).toContain(sqlState);
      // A plan that was made is there, and its answer needs no switch.
      const again = await bench.make(mine, headers);
      expect([again.statusCode, again.json(), bench.lines.slice(from).filter((line) => line.includes("plan.switches_unreadable")).length]).toEqual([200, first.json(), 6]);
    } finally {
      await bench.pool.query(back);
    }
    expect([await stateOf(plan), await savedNow(plan), await makingNow()]).toEqual([["edit", null], "stored", [true, "made"]]);
  }));

  it("adoption reads as the row holds it; plans named replace those named before, and closing it clears them", async () => {
    const [one, other] = [bench.them.plan("a claimed plan").id, bench.them.plan("a plan a departed account left").id];
    const turn = (adoption: "closed" | { readonly named: readonly string[] }) => setPlanSwitches(bench.db as never, { adoption }, "TEST ONLY switches");
    try {
      expect(await turn({ named: [one] })).toMatchObject({ saveRoute: "closed", adoption: "named", adoptionPlanIds: [one] });
      expect(await read()).toEqual({ ...SWITCHES_CLOSED, adoption: "named", adoptionPlanIds: new Set([one]) });
      await turn({ named: [other] });
      expect(await read()).toEqual({ ...SWITCHES_CLOSED, adoption: "named", adoptionPlanIds: new Set([other]) });
      // The save route turned leaves adoption as it is.
      expect(await setPlanSwitches(bench.db as never, { saveRoute: "closed" }, "TEST ONLY switches")).toMatchObject({ adoption: "named", adoptionPlanIds: [other] });
      await bench.adoption("open", [other]);
      expect(await read()).toEqual({ ...SWITCHES_CLOSED, adoption: "open" });
      await bench.adoption("closed", [other]);
      expect(await read()).toEqual(SWITCHES_CLOSED);
    } finally {
      expect(await turn("closed")).toMatchObject({ saveRoute: "closed", adoption: "closed", adoptionPlanIds: [] });
    }
    expect(await read()).toEqual(SWITCHES_CLOSED);
  });

  it("the database holds one row, and no word it does not know", async () => {
    const state = (statement: string) => bench.pool.query(statement).then(() => "taken", (error: unknown) => sqlStateOf(error));
    expect(await state("INSERT INTO plan_save_switches DEFAULT VALUES")).toBe("23505");
    expect(await state("INSERT INTO plan_save_switches (id) VALUES (false)")).toBe("23514");
    expect(await state("UPDATE plan_save_switches SET save_route = 'ajar'")).toBe("23514");
    expect(await state("UPDATE plan_save_switches SET adoption = 'some'")).toBe("23514");
    expect(await state("UPDATE plan_save_switches SET send_route = 'ajar'")).toBe("23514");
    expect(await state("UPDATE plan_save_switches SET send_route = NULL")).toBe("23502");
    expect((await bench.pool.query("SELECT count(*)::int AS n FROM plan_save_switches")).rows).toEqual([{ n: 1 }]);
  });

  /** The operator's command, run against this database. */
  const run = async (...argv: readonly string[]) => {
    if (target === undefined) throw new Error("Explicit test database required");
    const { createDbConnection } = await import("../db/client.js");
    const said: string[] = [];
    const code = await runSwitchOperator(["--host", "127.0.0.1", ...argv], { DATABASE_URL: target }, (url) => createDbConnection(url), {
      log: (line) => { said.push(line); }, error: (line) => { said.push(line); },
    });
    return { code, said: JSON.parse(said.join("")) as Readonly<Record<string, unknown>> };
  };
  const open = ["--save", "open", "--by", "TEST ONLY operator"] as const;

  it("the operator's command shows the row, says what it would change, and changes it only with --apply", async () => {
    expect(await run()).toMatchObject({ code: 0, said: { status: "as they stand", switches: { saveRoute: "closed" } } });
    expect(await run(...open)).toMatchObject({ code: 0, said: { change: { saveRoute: "open" }, switches: { saveRoute: "closed" } } });
    expect((await read()).saveRoute).toBe("closed");
    try {
      expect(await run(...open, "--apply")).toMatchObject({
        code: 0, said: { status: "changed", before: { saveRoute: "closed" }, switches: { saveRoute: "open", adoption: "closed", changedBy: "TEST ONLY operator" } },
      });
      expect((await read()).saveRoute).toBe("open");
      // Sending by its own option, which leaves saving as it stands.
      expect(await run("--send", "open", "--by", "TEST ONLY operator")).toMatchObject({ code: 0, said: { change: { sendRoute: "open" }, switches: { sendRoute: "closed" } } });
      expect((await read()).sendRoute).toBe("closed");
      expect(await run("--send", "open", "--by", "TEST ONLY operator", "--apply")).toMatchObject({
        code: 0, said: { status: "changed", before: { saveRoute: "open", sendRoute: "closed" }, switches: { saveRoute: "open", sendRoute: "open" } },
      });
      expect(await run("--save", "closed", "--by", "TEST ONLY operator", "--apply")).toMatchObject({ code: 0, said: { switches: { saveRoute: "closed", sendRoute: "open" } } });
      expect(await read()).toEqual({ ...SWITCHES_CLOSED, sendRoute: "open" });
      // And keeping guests by its own, which opens neither of the others.
      expect(await run("--guests", "open", "--by", "TEST ONLY operator")).toMatchObject({ code: 0, said: { change: { guestsRoute: "open" }, switches: { guestsRoute: "closed" } } });
      expect(await run("--guests", "open", "--send", "closed", "--by", "TEST ONLY operator", "--apply")).toMatchObject({
        code: 0, said: { status: "changed", before: { guestsRoute: "closed" }, switches: { saveRoute: "closed", sendRoute: "closed", guestsRoute: "open" } },
      });
      expect(await read()).toEqual({ ...SWITCHES_CLOSED, guestsRoute: "open" });
    } finally {
      expect(await run("--save", "closed", "--send", "closed", "--guests", "closed", "--by", "TEST ONLY operator", "--apply"))
        .toMatchObject({ code: 0, said: { switches: { saveRoute: "closed", sendRoute: "closed", guestsRoute: "closed" } } });
    }
    expect(await read()).toEqual(SWITCHES_CLOSED);
  });

  it("the operator's command does not open adoption while sending is closed, and does when both are asked for together", async () => bench.whileOpen(async () => {
    const adopting = ["--adoption", "named", "--plans", (await bench.plantRows({ ownerId: bench.them.readers.owner.id })).id, "--by", "TEST ONLY operator"] as const;
    // The older way of sending refuses a plan that was taken over, so its venue would never get it.
    const refused = { code: 1, said: { status: "failed", reason: "Adoption is not opened. Sending is closed, and a plan that was taken over goes to its venue by nothing else." } };
    await withSendingOpen(bench.pool, async () => {
      for (const argv of [[...adopting, "--send", "closed"], [...adopting, "--send", "closed", "--apply"]]) expect(await run(...argv)).toEqual(refused);
      expect(await read()).toMatchObject({ sendRoute: "open", adoption: "closed" });
    });
    for (const argv of [adopting, [...adopting, "--apply"]]) expect(await run(...argv)).toEqual(refused);
    expect(await read()).toMatchObject({ sendRoute: "closed", adoption: "closed" });
    try {
      expect(await run(...adopting, "--send", "open", "--apply")).toMatchObject({ code: 0, said: { switches: { sendRoute: "open", adoption: "named" } } });
    } finally {
      expect(await run("--send", "closed", "--adoption", "closed", "--by", "TEST ONLY operator", "--apply")).toMatchObject({ code: 0, said: { switches: { sendRoute: "closed", adoption: "closed" } } });
    }
  }));

  it("the operator's command opens adoption to the plans named and to no others, and never to every plan", async () => whileSending(bench, async () => {
    const owner = { ownerId: bench.them.readers.owner.id };
    const [one, other] = [await bench.plantRows(owner), await bench.plantRows(owner)];
    const by = ["--by", "TEST ONLY operator"] as const;
    const to = (...plans: readonly string[]) => ["--adoption", "named", "--plans", plans.join(","), ...by] as const;
    const closed = { adoption: "closed", adoptionPlanIds: new Set() };

    expect(await run(...to(one.id))).toMatchObject({ code: 0, said: { change: { adoption: { named: [one.id] } }, switches: { adoption: "closed" } } });
    expect(await read()).toMatchObject(closed);
    expect(await stateOf(one)).toEqual(["view", "saving-not-open"]);
    expect(await run(...to(one.id), "--apply")).toMatchObject({ code: 0, said: { status: "changed", switches: { saveRoute: "open", adoption: "named", adoptionPlanIds: [one.id], changedBy: "TEST ONLY operator" } } });
    expect([await stateOf(one), await stateOf(other)]).toEqual([["edit", null], ["view", "saving-not-open"]]);
    expect([await savedNow(one), await savedNow(other)]).toEqual(["stored", "SAVING_NOT_OPEN"]);

    // To every plan it is not opened, and nothing of the row changes.
    const stands = await storedPlanSwitches(bench.db as never);
    for (const argv of [["--adoption", "open", ...by], ["--adoption", "open", ...by, "--apply"]]) {
      expect(await run(...argv)).toEqual({ code: 1, said: { status: "failed", reason: expect.stringMatching(/^--adoption is not opened to every plan in this version: .*\(contract 10\).*\(8\.5\)/u) as unknown } });
    }
    // Nor to a plan that is not there: one deleted, and an id mistyped, each by its place in the list.
    await bench.pool.query("UPDATE configurations SET deleted_at = now() WHERE id = $1", [other.id]);
    for (const argv of [to(one.id, other.id, randomUUID()), [...to(one.id, other.id, randomUUID()), "--apply"]]) {
      const { code, said } = await run(...argv);
      expect([code, said["reason"]]).toEqual([1, "Adoption is not opened. No plan stands under these of the ids named: number 2, 3."]);
    }
    // Nor to a visitor's plan, which no save takes over while it belongs to nobody.
    const visitors = await bench.plantRows({ preview: true });
    for (const argv of [to(one.id, visitors.id), [...to(one.id, visitors.id), "--apply"]]) {
      const { code, said } = await run(...argv);
      expect([code, said["reason"]]).toEqual([1, "Adoption is not opened. A visitor's plan is not taken over while it belongs to nobody, and these of the plans named are visitors': number 2."]);
    }
    expect(await storedPlanSwitches(bench.db as never)).toEqual(stands);

    // Closed, the list goes, and the plan that was taken over is still saved.
    expect(await run("--adoption", "closed", ...by, "--apply")).toMatchObject({ code: 0, said: { switches: { adoption: "closed", adoptionPlanIds: [] } } });
    expect(await read()).toMatchObject(closed);
    expect(await savedNow(one)).toBe("stored");
  }));

  const PASSES_OVER = "CREATE FUNCTION test_only_passes_over() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$";
  const TRIGGER = "TRIGGER test_only_unknown BEFORE INSERT ON";
  it("the command does not open keeping guests on a database whose tables of them have a trigger, and opens the others", async () => {
    await bench.pool.query(`${PASSES_OVER}; CREATE ${TRIGGER} plan_guest_cards FOR EACH ROW EXECUTE FUNCTION test_only_passes_over()`);
    try {
      for (const argv of [["--guests", "open"], ["--guests", "open", "--save", "open", "--apply"]]) {
        expect(await run(...argv, "--by", "TEST ONLY operator")).toEqual({
          code: 1, said: { status: "failed", reason: "Keeping guests is not opened. plan_guest_cards has a trigger this version does not know: test_only_unknown." },
        });
        expect(await read()).toEqual(SWITCHES_CLOSED);
      }
      expect([await whatStopsOpening(bench.db as never, "saving"), await whatStopsOpening(bench.db as never, "sending")]).toEqual([[], []]);
      expect(await run("--guests", "closed", "--by", "TEST ONLY operator", "--apply")).toMatchObject({ code: 0, said: { switches: { guestsRoute: "closed" } } });
    } finally {
      await bench.pool.query("DROP FUNCTION test_only_passes_over() CASCADE");
    }
    expect(await whatStopsOpening(bench.db as never, "keeping guests")).toEqual([]);
  });

  it.each([
    ["save", "one that nobody here put there, which would pass over a save's rows", `${PASSES_OVER}; CREATE TRIGGER test_only_unknown BEFORE INSERT ON plan_document_saves FOR EACH ROW EXECUTE FUNCTION test_only_passes_over()`,
      "DROP FUNCTION test_only_passes_over() CASCADE", "plan_document_saves has a trigger this version does not know: test_only_unknown"],
    ["save", "the guard of a document plan's rows, switched off", "ALTER TABLE placed_objects DISABLE TRIGGER placed_objects_plan_rows_guard_update",
      "ALTER TABLE placed_objects ENABLE TRIGGER placed_objects_plan_rows_guard_update", "placed_objects has its trigger placed_objects_plan_rows_guard_update switched off"],
    ["save", "one of its own under another name", "ALTER TRIGGER placed_objects_plan_rows_guard_delete ON placed_objects RENAME TO test_only_away",
      "ALTER TRIGGER test_only_away ON placed_objects RENAME TO placed_objects_plan_rows_guard_delete", "placed_objects has a trigger this version does not know: test_only_away. placed_objects has lost its trigger placed_objects_plan_rows_guard_delete"],
    ["send", "one on the record of the sends, which would pass over it", `${PASSES_OVER}; CREATE ${TRIGGER} plan_sends FOR EACH ROW EXECUTE FUNCTION test_only_passes_over()`,
      "DROP FUNCTION test_only_passes_over() CASCADE", "plan_sends has a trigger this version does not know: test_only_unknown"],
    ["send", "one on the review's history", `${PASSES_OVER}; CREATE ${TRIGGER} configuration_review_history FOR EACH ROW EXECUTE FUNCTION test_only_passes_over()`,
      "DROP FUNCTION test_only_passes_over() CASCADE", "configuration_review_history has a trigger this version does not know: test_only_unknown"],
    ["send", "one of a version's own, switched off", "ALTER TABLE configuration_sheet_snapshots DISABLE TRIGGER fdv1_root_44",
      "ALTER TABLE configuration_sheet_snapshots ENABLE TRIGGER fdv1_root_44", "configuration_sheet_snapshots has its trigger fdv1_root_44 switched off"],
  ] as const)("the command does not open what it is asked to (--%s) on a database whose triggers are not the migrations' own: %s", async (option, _what, spoil, mend, words) => {
    const [act, other, stands, refusal] = option === "save"
      ? ["saving", "sending", "saveRoute", "Saving is not opened."] as const : ["sending", "saving", "sendRoute", "Sending is not opened."] as const;
    const asked = [`--${option}`, "open", "--by", "TEST ONLY operator"];
    // As the migrations leave it, nothing stops either.
    expect([await whatStopsOpening(bench.db as never, act), await whatStopsOpening(bench.db as never, other)]).toEqual([[], []]);
    await bench.pool.query(spoil);
    try {
      const both = ["--save", "open", "--send", "open", "--by", "TEST ONLY operator", "--apply"];
      for (const argv of [asked, [...asked, "--apply"], both]) {
        const { code, said } = await run(...argv);
        expect([code, said["status"]]).toEqual([1, "failed"]);
        expect(said["reason"]).toBe(`${refusal} ${words}.`);
        // Asked for both at once, the one that nothing stops is not turned either.
        expect(await read()).toEqual(SWITCHES_CLOSED);
      }
      // An older plan is taken over by its first save, so what stops saving stops that too, and what stops sending keeps it closed.
      const adopting = ["--send", "open", "--adoption", "named", "--plans", bench.them.plan("a claimed plan").id, "--by", "TEST ONLY operator"];
      for (const argv of [adopting, [...adopting, "--apply"]]) {
        const { code, said } = await run(...argv);
        expect([code, said["reason"]]).toEqual([1, `${option === "save" ? "Adoption" : "Sending"} is not opened. ${words}.`]);
        expect(await read()).toEqual(SWITCHES_CLOSED);
      }
      // What stops the one is not in the way of the other, and to look, and to close, are never refused.
      expect(await whatStopsOpening(bench.db as never, other)).toEqual([]);
      expect(await run()).toMatchObject({ code: 0, said: { status: "as they stand" } });
      expect(await run(`--${option}`, "closed", "--adoption", "closed", "--by", "TEST ONLY operator", "--apply")).toMatchObject({ code: 0, said: { switches: { [stands]: "closed", adoption: "closed" } } });
    } finally {
      await bench.pool.query(mend);
    }
    expect(await whatStopsOpening(bench.db as never, act)).toEqual([]);
  });
});
