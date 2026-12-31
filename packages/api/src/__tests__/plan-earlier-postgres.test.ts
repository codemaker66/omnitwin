import { randomUUID } from "node:crypto";
import { TABLE_SETTING_TOKENS, planContentDigest, readPlanLoadResponse, type PlanDocumentV1, type StoredPlanDocumentV1 } from "@omnitwin/types";
import { PlanBroughtBackAnswerSchema, PlanHistoryAnswerSchema, PlanVersionAnswerSchema, type PlanHistoryAnswer, type PlanHistoryEntry, type PlanVersionAnswer } from "@omnitwin/types/plan-earlier";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import { putBackByHand } from "./helpers/plan-put-back.js";
import {
  PLAN_ASKERS, PLAN_ASKER_NAMES, PLAN_CHAIR, PLAN_KIND_NAMES, PLAN_WORDS, PLAN_MEETINGS_OPEN, disposablePlatformDatabase, type PlanAsker, type PlanAskerName, type PlantedPlan,
} from "./helpers/plan-readers.js";
import { composeSave, copyOf, everythingStoredOf, nudged, savingBench, withPieces, type Answered, type DeviceCopy, type PlantOptions, type SavingBench } from "./helpers/plan-saving.js";
import { composeSend, sendPlan, sentAnswer, whileSending } from "./helpers/plan-sending.js";
import { STORED_CARRIED, STORED_PLAN_NAMES, storedPlan, type StoredPlan, type StoredPlanName } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// A plan's earlier versions, through the whole app on the migrated database:
// GET /plans/:id/history and GET /plans/:id/history/:revision
// (docs/engineering/studio-bridge.md, "Earlier versions of a plan").
//
// Somebody opens this because something went wrong with their plan. So what is
// held is that the list is true: a line for each sitting, whose it was, what
// stood in the room, and where the list ends and why. That nobody is shown what
// is not theirs to see: not a client's drawings from before they were sent, not
// a colleague's name, not a note, nor anything of the event. And that a room
// that is brought back leaves everything beside it as it is today, and the
// version it replaces in the list.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan history tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const {
  "its maker": MAKER, "a link": LINK, "somebody signed in": SOMEBODY, "the owner": OWNER, "the venue's staff": STAFF, "the venue's manager": MANAGER,
  "a platform administrator": PLATFORM,
} = PLAN_ASKERS;

// Each refusal, written out here and not read from the code under test.
const NOT_SHOWN = { error: "Only whoever this plan belongs to and its venue can see its earlier versions.", code: "PLAN_HISTORY_NOT_YOURS" };
const NO_VERSION = { error: "This version of the plan was not found.", code: "PLAN_VERSION_NOT_FOUND" };
const UNREADABLE = { error: "This version of the plan can no longer be read.", code: "PLAN_VERSION_UNREADABLE" };

type Reader = keyof SavingBench["them"]["readers"];
/** One stored version: when, and whose. Nobody signed in unless said. */
interface Kept {
  readonly revision: number; readonly at: string; readonly by?: Reader | null; readonly source?: string; readonly stored?: unknown;
  /** An earlier version that was brought back: which. */
  readonly back?: number;
}
/** A day on which nothing else happens, each at its own time. */
const on = (time: string, day = 20): string => `2026-12-${String(day).padStart(2, "0")}T${time}Z`;
const daily = (first: number, last: number, by: Reader | null = "owner"): readonly Kept[] =>
  Array.from({ length: last - first + 1 }, (_, n) => ({ revision: first + n, at: on("10:00:00.000", 1 + n), by }));

describe.skipIf(target === undefined)("the earlier versions of a plan, on the migrated database", { timeout: 60_000 }, () => {
  let bench: SavingBench;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_earlier");
  }, 180_000);
  beforeEach(() => { bench.nextMinute(); });
  afterAll(async () => { await bench?.close(); });

  const as = (asker: PlanAsker, plan?: PlantedPlan): Record<string, string> => bench.them.headersFor(asker, plan);
  const get = (url: string, headers: Record<string, string> = {}): Promise<Answered> => bench.server.inject({ method: "GET", url, headers });
  const list = (plan: PlantedPlan, asker: PlanAsker, query = ""): Promise<Answered> => get(`/plans/${plan.id}/history${query}`, as(asker, plan));
  const version = (plan: PlantedPlan, revision: number | string, asker: PlanAsker): Promise<Answered> => get(`/plans/${plan.id}/history/${String(revision)}`, as(asker, plan));

  const well = (answer: Answered): Answered => {
    expect(answer.statusCode, answer.body.slice(0, 500)).toBe(200);
    expect(answer.headers["cache-control"]).toBe("private, no-store");
    return answer;
  };
  /** Strict at every level: a field nobody named fails here. */
  const historyOf = async (plan: PlantedPlan, asker: PlanAsker = OWNER, query = ""): Promise<PlanHistoryAnswer["data"]> =>
    PlanHistoryAnswerSchema.parse(well(await list(plan, asker, query)).json()).data;
  const versionOf = async (plan: PlantedPlan, revision: number, asker: PlanAsker = OWNER): Promise<PlanVersionAnswer["data"]> =>
    PlanVersionAnswerSchema.parse(well(await version(plan, revision, asker)).json()).data;
  const said = (answer: Answered) => ({ status: answer.statusCode, body: answer.json<unknown>() });
  const revisions = ({ entries }: PlanHistoryAnswer["data"]): readonly number[] => entries.map(({ revision }) => revision);
  const newest = async (plan: PlantedPlan, asker: PlanAsker): Promise<PlanHistoryEntry> => {
    const [entry] = (await historyOf(plan, asker)).entries;
    if (entry === undefined) throw new Error("No entry");
    return entry;
  };

  /** A plan with these versions behind it, the last of them the one that stands. */
  async function planWith(kept: readonly Kept[], options: PlantOptions = {}, description: StoredPlan = storedPlan("rigid-groups")): Promise<PlantedPlan> {
    const plan = await bench.plant(description, options);
    if (kept.length > 0) {
      await bench.db.insert(schema.configurationLayoutRevisions).values(kept.map(({ revision, at, by = null, back, source = back === undefined ? "plan_document" : "plan_document_back", stored = description.stored }) => ({
        configurationId: plan.id, revision, source, actorUserId: by === null ? null : bench.them.readers[by].id, createdAt: new Date(at),
        payload: source.startsWith("plan_document")
          ? { document: stored, objects: [...description.notes].map(([id, notes]) => ({ id, metadata: { notes } })), ...(back === undefined ? {} : { broughtBack: back }) }
          : { objectCount: 0, objects: [] },
      })));
      await bench.pool.query("UPDATE configurations SET revision = $2 WHERE id = $1", [plan.id, Math.max(...kept.map(({ revision }) => revision))]);
    }
    return plan;
  }
  const ofTheOwner = (kept: readonly Kept[], description?: StoredPlan): Promise<PlantedPlan> => planWith(kept, { ownerId: bench.them.readers.owner.id }, description);
  /** The version of the plan at this revision went to the venue then, and was approved, or not. */
  async function went(plan: PlantedPlan, revision: number, sentAt: string, approvedAt: string | null = null): Promise<void> {
    const { rows } = await bench.pool.query<{ id: string }>(
      `INSERT INTO configuration_sheet_snapshots (configuration_id, version, payload, source_hash, approved_at, approved_by)
       VALUES ($1, (SELECT count(*) + 1 FROM configuration_sheet_snapshots WHERE configuration_id = $1), '{}', $2, $3, $4) RETURNING id`,
      [plan.id, "a".repeat(64), approvedAt, approvedAt === null ? null : bench.them.readers.manager.id]);
    await bench.pool.query(
      "INSERT INTO plan_sends (configuration_id, send_key, kind, revision, snapshot_id, version_created, sent_at) VALUES ($1, $2, 'review', $3, $4, true, $5)",
      [plan.id, randomUUID(), revision, rows[0]?.id, sentAt]);
  }

  // --- The list --------------------------------------------------------------

  it("a line is a sitting: one person's saves with no pause over ten minutes, in one half hour, up to a version that was sent", async () => bench.whileOpen(async () => {
    const plan = await ofTheOwner([
      { revision: 1, at: on("10:01:00.000"), by: "owner" },
      { revision: 2, at: on("10:11:00.000"), by: "owner" }, // ten minutes to the moment
      { revision: 3, at: on("10:21:00.001"), by: "owner" }, // and a thousandth more
      { revision: 4, at: on("10:29:59.999"), by: "owner" },
      { revision: 5, at: on("10:30:00.000"), by: "owner" }, // the next half hour
      { revision: 6, at: on("10:31:00.000"), by: "staff" }, // somebody else
      { revision: 7, at: on("10:32:00.000"), by: "staff" },
      { revision: 8, at: on("10:33:00.000"), by: "staff" }, // the one before it had been sent
      { revision: 9, at: on("10:33:30.000"), by: "staff", source: "authenticated_batch" },
      { revision: 10, at: on("10:34:00.000"), by: "staff" }, // one between them is not in the history
      { revision: 11, at: on("10:35:00.000"), by: null }, // somebody in between
      { revision: 12, at: on("10:36:00.000"), by: "staff" },
    ]);
    await went(plan, 7, on("10:32:30.000"));
    const { entries, ...rest } = await historyOf(plan);
    expect(rest).toEqual({ current: 12, before: null, begins: "with-the-plan" });
    expect(entries.map(({ revision, startedAt, savedAt, saves, sentAt, missingBefore }) => [revision, startedAt, savedAt, saves, sentAt, missingBefore])).toEqual([
      [12, on("10:36:00.000"), on("10:36:00.000"), 1, null, false],
      [11, on("10:35:00.000"), on("10:35:00.000"), 1, null, false],
      [10, on("10:34:00.000"), on("10:34:00.000"), 1, null, true],
      [8, on("10:33:00.000"), on("10:33:00.000"), 1, null, false],
      [7, on("10:31:00.000"), on("10:32:00.000"), 2, on("10:32:30.000"), false],
      [5, on("10:30:00.000"), on("10:30:00.000"), 1, null, false],
      [4, on("10:21:00.001"), on("10:29:59.999"), 2, null, false],
      [2, on("10:01:00.000"), on("10:11:00.000"), 2, null, false],
    ]);
  }));

  it.each([
    ["stack-of-ten", { pieces: 11, tables: 0, chairs: 1, plannedGuests: 10 }],
    ["every-service", { pieces: TABLE_SETTING_TOKENS.length, tables: TABLE_SETTING_TOKENS.length, chairs: 0, plannedGuests: 650 }],
    ["exact-numbers", { pieces: 3, tables: 0, chairs: 3, plannedGuests: null }],
    ["carried-keys", { pieces: 3, tables: 0, chairs: 1, plannedGuests: null }],
    ["rigid-groups", { pieces: 3, tables: 1, chairs: 2, plannedGuests: 2 }],
    ["empty-document", { pieces: 0, tables: 0, chairs: 0, plannedGuests: 120 }],
  ] as const satisfies readonly (readonly [StoredPlanName, object])[])("what stood in the room is counted, and what was stacked away did not stand: %s", async (name, stood) => bench.whileOpen(async () => {
    const plan = await ofTheOwner(daily(1, 1), storedPlan(name));
    expect(await newest(plan, OWNER)).toMatchObject(stood);
  }));

  it("each line has what stood then, not what stands now, when it was sent and approved, and as which of the venue's versions", async () => bench.whileOpen(async () => {
    const full = storedPlan("rigid-groups"), empty: StoredPlanDocumentV1 = { ...full.stored, room: { pieces: [], tableSets: [] }, rigidGroups: null, counts: { plannedGuests: null } };
    const days = daily(1, 3);
    const plan = await ofTheOwner(days.map((kept) => (kept.revision === 2 ? { ...kept, stored: empty } : kept)), full);
    await went(plan, 1, on("11:00:00.000", 1), on("12:00:00.000", 1));
    // Taken back and sent once more as it was: it is the last time that counts.
    await went(plan, 3, on("11:00:00.000", 3), on("12:00:00.000", 3));
    await went(plan, 3, on("13:00:00.000", 3));
    const { entries } = await historyOf(plan);
    expect(entries.map(({ pieces, plannedGuests, sentAt, approvedAt, sentVersion }) => [pieces, plannedGuests, sentAt, approvedAt, sentVersion])).toEqual([
      [3, 2, on("13:00:00.000", 3), null, 3], [0, null, null, null, null], [3, 2, on("11:00:00.000", 1), on("12:00:00.000", 1), 1],
    ]);
  }));

  it("a long history is read a page at a time: every sitting once, whole, and an end that says so", async () => bench.whileOpen(async () => {
    const start = Date.UTC(2026, 9, 1, 10, 0, 0);
    const twice = Array.from({ length: 150 }, (_, n) => ({ revision: n + 1, at: new Date(start + Math.floor(n / 2) * 3_600_000 + (n % 2) * 60_000).toISOString(), by: "owner" as const }));
    const plan = await ofTheOwner(twice);
    const pages: PlanHistoryAnswer["data"][] = [];
    for (let query = ""; pages.length < 9;) {
      const page = await historyOf(plan, OWNER, query);
      pages.push(page);
      if (page.before === null) break;
      query = `?before=${String(page.before)}`;
    }
    expect(pages.map(({ entries }) => entries.length)).toEqual([30, 30, 15]);
    const all = pages.flatMap(({ entries }) => entries);
    expect(all.map(({ revision }) => revision)).toEqual(Array.from({ length: 75 }, (_, n) => 150 - 2 * n));
    expect(new Set(all.map(({ saves }) => saves))).toEqual(new Set([2]));
    // A page that is full to the last is the end when nothing is older.
    expect(await historyOf(plan, OWNER, "?before=61")).toMatchObject({ before: null, entries: { length: 30 } });
    // Asked for from inside a sitting, that sitting is not cut in two: it ended later.
    expect(revisions(await historyOf(plan, OWNER, "?before=6"))).toEqual([4, 2]);
    expect(await historyOf(plan, OWNER, "?before=1")).toMatchObject({ entries: [], before: null, begins: "with-the-plan" });
  }));

  // --- Where it begins, and who is shown what ---------------------------------

  it("a plan that was drawn in the older planner first says that its list begins after that", async () => bench.whileOpen(async () => {
    const older = daily(1, 3).map((kept) => ({ ...kept, source: "authenticated_batch" }));
    const plan = await ofTheOwner([...older, { revision: 4, at: on("10:00:00.000"), by: "owner" }]);
    const history = await historyOf(plan);
    expect(history.begins).toBe("after-the-older-planner");
    expect(history.entries).toMatchObject([{ revision: 4, missingBefore: false }]);
    expect(said(await version(plan, 3, OWNER))).toEqual({ status: 404, body: NO_VERSION });
    // Nor does a plan that is still only its rows take an empty list for all there ever was.
    expect(await historyOf(bench.them.plan("a claimed plan"))).toMatchObject({ entries: [], before: null, begins: "after-the-older-planner" });
  }));

  const FROM_THE_FIRST = [6, 5, 4, 3, 2, 1], FROM_THE_SENT = [6, 5, 4, 3];
  const THE_VENUE = ["the venue's admin", "the venue's manager", "the venue's staff", "the venue's hallkeeper", "a platform administrator"] as const satisfies readonly PlanAskerName[];

  it.each(["the owner", ...THE_VENUE] as const)("of a client's plan the client is shown everything, and the venue what stood from the first time it was sent: %s", async (name) => bench.whileOpen(async () => {
    const plan = await ofTheOwner(daily(1, 6)), asker = PLAN_ASKERS[name], isTheirs = name === "the owner";
    const before = await historyOf(plan, asker);
    expect([revisions(before), before.begins]).toEqual(isTheirs ? [FROM_THE_FIRST, "with-the-plan"] : [[], "when-first-sent"]);
    if (!isTheirs) expect(said(await version(plan, 6, asker))).toEqual({ status: 404, body: NO_VERSION });

    await went(plan, 3, on("11:00:00.000", 3));
    await went(plan, 5, on("11:00:00.000", 5));
    const after = await historyOf(plan, asker);
    expect([revisions(after), after.begins]).toEqual(isTheirs ? [FROM_THE_FIRST, "with-the-plan"] : [FROM_THE_SENT, "when-first-sent"]);
    // By its number it is no more to be had than by the list, and it is not said that it is there.
    for (const revision of FROM_THE_FIRST) {
      const answer = await version(plan, revision, asker);
      if (isTheirs || revision >= 3) well(answer);
      else expect(said(answer), String(revision)).toEqual({ status: 404, body: NO_VERSION });
    }
    // Not by asking for what is older either.
    expect(revisions(await historyOf(plan, asker, "?before=4"))).toEqual(isTheirs ? [3, 2, 1] : [3]);
  }));

  it("of a visitor's plan too, and its maker is shown everything", async () => bench.whileOpen(async () => {
    const plan = await planWith(daily(1, 6, null), { preview: true });
    await went(plan, 3, on("11:00:00.000", 3));
    expect(revisions(await historyOf(plan, MAKER))).toEqual(FROM_THE_FIRST);
    expect(revisions(await historyOf(plan, PLAN_ASKERS["its maker, signed in"]))).toEqual(FROM_THE_FIRST);
    expect(revisions(await historyOf(plan, STAFF))).toEqual(FROM_THE_SENT);
  }));

  it("of its own plans, and of a colleague's, the venue is shown everything", async () => bench.whileOpen(async () => {
    for (const ownerId of [null, bench.them.readers.manager.id]) {
      const plan = await planWith(daily(1, 6, "manager"), { ownerId });
      expect(await historyOf(plan, STAFF)).toMatchObject({ begins: "with-the-plan" });
      expect(revisions(await historyOf(plan, STAFF))).toEqual(FROM_THE_FIRST);
      well(await version(plan, 1, PLATFORM));
    }
  }));

  it("whoever has a plan by its link is told that its earlier versions are not theirs, and whoever may not open it what the opening says", async () => {
    let shown = 0, notShown = 0;
    for (const kind of PLAN_KIND_NAMES) {
      const plan = bench.them.plan(kind);
      for (const name of PLAN_ASKER_NAMES) {
        bench.nextMinute();
        const headers = as(PLAN_ASKERS[name], plan), where = `${name}, ${kind}`;
        const load = await get(`/plans/${plan.id}`, headers), history = await get(`/plans/${plan.id}/history`, headers), one = await get(`/plans/${plan.id}/history/1`, headers);
        expect(history.headers["cache-control"], where).toBe("private, no-store");
        if (load.statusCode !== 200) {
          expect(said(history), where).toEqual(said(load));
          expect(said(one), where).toEqual(said(load));
          continue;
        }
        const read = readPlanLoadResponse(load.json());
        if (read.kind === "whole" && read.envelope.access.withheld.length > 0) {
          notShown += 1;
          expect([said(history), said(one)], where).toEqual([{ status: 403, body: NOT_SHOWN }, { status: 403, body: NOT_SHOWN }]);
        } else {
          shown += 1;
          expect(history.statusCode, `${where}: ${history.body}`).toBe(200);
        }
      }
    }
    // Counted by hand. Of three visitors' plans: two makers, four of the venue and the platform's own, and eight by link.
    expect({ shown, notShown }).toEqual({ shown: 3 * 7 + 65, notShown: 3 * 8 });
    expect(shown + notShown).toBe(PLAN_MEETINGS_OPEN);
  });

  it("the venue's people are named to each other, and to nobody else", async () => bench.whileOpen(async () => {
    const hands: readonly (Reader | null)[] = ["owner", "manager", "staff", "stranger", null];
    const kept = hands.map((by, n) => ({ revision: n + 1, at: on("10:00:00.000", 1 + n), by }));
    const plan = await ofTheOwner(kept);
    await went(plan, 1, on("11:00:00.000", 1));
    const whoFor = async (asker: PlanAsker) => [...(await historyOf(plan, asker)).entries].reverse().map(({ by }) => [by.who, by.name]);
    expect(await whoFor(STAFF)).toEqual([["owner", null], ["venue", "TEST ONLY manager"], ["you", null], ["someone", null], ["signed-out", null]]);
    expect(await whoFor(MANAGER)).toEqual([["owner", null], ["you", null], ["venue", "TEST ONLY staff"], ["someone", null], ["signed-out", null]]);
    // The client's own name could have been taken out of the plan, and would stand here again.
    for (const asker of [STAFF, MANAGER]) expect((await list(plan, asker)).body).not.toContain("TEST ONLY client");
    expect(await whoFor(OWNER)).toEqual([["you", null], ["venue", null], ["venue", null], ["someone", null], ["signed-out", null]]);
    expect((await list(plan, OWNER)).body).not.toContain("TEST ONLY");
    expect((await list(plan, OWNER)).body).not.toContain(bench.them.readers.manager.id);
  }));

  // --- One version ------------------------------------------------------------

  it.each(STORED_PLAN_NAMES)("a version is the room as it stood, with no note, no word that the server keeps for itself, and nothing changed by looking: %s", async (name) => bench.whileOpen(async () => {
    const description = storedPlan(name);
    const plan = await ofTheOwner(daily(1, 2), description);
    const before = await everythingStoredOf(bench.pool, plan.id);
    const answer = well(await version(plan, 1, OWNER));
    const { document, ...rest } = PlanVersionAnswerSchema.parse(answer.json()).data;
    expect(rest).toEqual({ revision: 1, savedAt: on("10:00:00.000", 1), withheld: ["notes", "brief"], current: 2, notesThatGo: 0 });
    expect(planContentDigest(document)).toBe(planContentDigest({ ...description.answered, brief: null }));
    expect(document.brief).toBeNull();
    for (const word of ["CANARYNOTE", STORED_CARRIED, "noteHeld", "\"notes\":\"", "carried"]) expect(answer.body, word).not.toContain(word);
    await historyOf(plan);
    expect(await everythingStoredOf(bench.pool, plan.id)).toBe(before);
  }));

  it("a version that this release cannot read is said to be one, and takes neither the list nor the others with it", async () => bench.whileOpen(async () => {
    const strange = ["CANARYWORDS", { schema: "plan-document.v9", room: { pieces: "CANARYWORDS" }, counts: { plannedGuests: "many" } }, { schema: "plan-document.v1", room: { pieces: [{ stacked: "CANARYWORDS" }] } }, null];
    const plan = await ofTheOwner(daily(1, 5).map((kept, n) => (n < strange.length ? { ...kept, stored: strange[n] } : kept)));
    expect(revisions(await historyOf(plan))).toEqual([5, 4, 3, 2, 1]);
    for (let revision = 1; revision <= strange.length; revision += 1) {
      const from = bench.lines.length;
      expect(said(await version(plan, revision, OWNER)), String(revision)).toEqual({ status: 409, body: UNREADABLE });
      const lines = bench.lines.slice(from).filter((line) => line.includes("plan.version_unreadable"));
      expect(lines).toHaveLength(1);
      // Where it goes wrong, never what stands there.
      expect(bench.lines.slice(from).join("\n")).not.toContain("CANARYWORDS");
    }
    well(await version(plan, 5, OWNER));
  }));

  it("what is no plan's id, no version's number and no question of this address is refused before anybody is looked up", async () => bench.whileOpen(async () => {
    const plan = await ofTheOwner(daily(1, 2)), nobodys = randomUUID();
    const bad = [
      "/plans/not-an-id/history", "/plans/abc234/history", "/plans/abc234/history/1",
      ...["?before=0", "?before=-1", "?before=1.5", "?before=x", "?before=", "?before=2147483648", "?before=1&before=2", "?snapshot=1", "?before=2&view=approved", "?each=1", "?each="].map((query) => `/plans/${nobodys}/history${query}`),
      ...["0", "-1", "1.5", "x", "01", "2147483648", "1?before=2", "1?x=1"].map((tail) => `/plans/${nobodys}/history/${tail}`),
    ];
    for (const url of bad) {
      const answer = await get(url, as(OWNER));
      expect(answer.statusCode, url).toBe(400);
      expect(answer.json<{ code: string }>().code, url).toBe("VALIDATION_ERROR");
      expect(answer.headers["cache-control"], url).toBe("private, no-store");
    }
    bench.nextMinute();
    for (const url of [`/plans/${plan.id}/history`, `/plans/${plan.id}/history/1`]) {
      const ended = await get(url, { authorization: "Bearer not.a.token" });
      expect([ended.statusCode, ended.json<{ code: string }>().code]).toEqual([401, "SIGN_IN_ENDED"]);
    }
    expect(said(await version(plan, 3, OWNER))).toEqual({ status: 404, body: NO_VERSION });
    expect((await list(plan, LINK)).statusCode).toBe(404);
    expect((await list(plan, SOMEBODY)).statusCode).toBe(403);
  }));

  // --- Bringing one back ------------------------------------------------------

  const bringBack = (plan: PlantedPlan, revision: number | string, expectedRevision: unknown, asker: PlanAsker = OWNER): Promise<Answered> =>
    bench.server.inject({ method: "POST", url: `/plans/${plan.id}/history/${String(revision)}/bring-back`, headers: as(asker, plan), payload: { expectedRevision } });
  const broughtBack = async (plan: PlantedPlan, revision: number, expectedRevision: number, asker: PlanAsker = OWNER) =>
    PlanBroughtBackAnswerSchema.parse(well(await bringBack(plan, revision, expectedRevision, asker)).json()).data;
  const code = async (answer: Promise<Answered>): Promise<readonly unknown[]> => {
    const { statusCode, body } = await answer;
    return [statusCode, (JSON.parse(body) as { code?: string }).code];
  };
  const seen = async (plan: PlantedPlan, asker: PlanAsker = OWNER): Promise<DeviceCopy> => copyOf(await bench.open(plan.id, as(asker, plan)));
  const save = async (plan: PlantedPlan, change: (document: DeviceCopy["document"]) => DeviceCopy["document"], asker: PlanAsker = OWNER): Promise<void> => {
    const copy = await seen(plan, asker);
    const answer = await bench.send(plan.id, composeSave(copy, change(copy.document)), as(asker, plan));
    expect(answer.statusCode, answer.body.slice(0, 500)).toBe(200);
  };

  it("a room is brought back as a save of its own: today's notes and number of guests stay, and the version it replaces is in the list", async () => bench.whileOpen(async () => {
    const plan = await ofTheOwner([{ revision: 1, at: on("10:00:00.000", 1), by: "owner" }], storedPlan("stack-of-ten"));
    const [stack, loose] = (await seen(plan)).document.room.pieces;
    if (stack === undefined || loose === undefined) throw new Error("The fixture has two pieces");

    // The loose chair goes, with its note; the stack is moved and has a note of today's; a chair comes with one; there are more guests.
    await save(plan, (document) => ({ ...withPieces(nudged(document), (pieces) => pieces.filter(({ id }) => id !== loose.id)), counts: { plannedGuests: 40 } }));
    await save(plan, (document) => withPieces(document, (pieces) => [
      ...pieces.map((piece) => ({ ...piece, notes: "CANARYNOTE of today" })),
      { ...loose, id: randomUUID(), positionX: 1, positionZ: 1, label: "By the fire", notes: "CANARYNOTE of a chair that was not there" },
    ]));
    const replaced = await seen(plan);
    expect(replaced.revision).toBe(3);

    // The note of the chair that was not there goes with it, and whoever looks at that version is told so first.
    expect(await versionOf(plan, 1)).toMatchObject({ current: 3, notesThatGo: 1 });
    expect((await versionOf(plan, 3)).notesThatGo).toBe(0);
    expect(await broughtBack(plan, 1, 3)).toMatchObject({ revision: 4, currentRevision: 4, replayed: false });
    const now = await seen(plan);
    expect(now.revision).toBe(4);
    expect(now.document.room.pieces.map(({ id, positionX, notes }) => [id, positionX, notes])).toEqual([[stack.id, stack.positionX, "CANARYNOTE of today"], [loose.id, loose.positionX, undefined]]);
    expect(now.document.room.pieces[0]?.stacked?.map(({ id, notes }) => [id, notes])).toEqual(stack.stacked?.map(({ id, notes }) => [id, notes]));
    expect(now.document.counts.plannedGuests).toBe(40);

    // All of it within a minute and by one person, and still each has its line.
    const { entries } = await historyOf(plan);
    expect(entries.map(({ revision, first, saves, broughtBack: from, by }) => [revision, first, saves, from, by.who])).toEqual([
      [4, 4, 1, { savedAt: on("10:00:00.000", 1) }, "you"], [3, 2, 2, null, "you"], [1, 1, 1, null, "you"],
    ]);
    expect(entries[0]).toMatchObject({ pieces: 11, plannedGuests: 40 });

    // What is changed next is a line of its own too. And what was replaced is brought back in its turn, all but the note of the chair that went.
    await save(plan, nudged);
    await broughtBack(plan, 3, 5);
    const undone = await seen(plan);
    expect(planContentDigest(undone.document as PlanDocumentV1)).toBe(planContentDigest(replaced.document as PlanDocumentV1));
    expect(undone.document.room.pieces.map(({ notes }) => notes)).toEqual(["CANARYNOTE of today", undefined]);
    expect(revisions(await historyOf(plan))).toEqual([6, 5, 4, 3, 1]);
  }));

  it("what the server keeps for a piece comes back with the piece", async () => bench.whileOpen(async () => {
    const description = storedPlan("carried-keys");
    const plan = await ofTheOwner(daily(1, 1), description);
    await save(plan, (document) => withPieces(document, () => []));
    const kept = async (): Promise<unknown> => (await bench.pool.query<{ document: unknown }>("SELECT document FROM plan_documents WHERE configuration_id = $1", [plan.id])).rows[0]?.document;
    expect(JSON.stringify(await kept())).not.toContain(STORED_CARRIED);
    await broughtBack(plan, 1, 2);
    expect(await kept()).toEqual({ ...description.stored, counts: (await seen(plan)).document.counts });
    expect(JSON.stringify(await kept())).toContain(STORED_CARRIED);
  }));

  it("asked twice, at once or after an answer that never came, it is done once", async () => bench.whileOpen(async () => {
    const plan = await ofTheOwner(daily(1, 2));
    await save(plan, nudged);
    const both = await Promise.all([broughtBack(plan, 1, 3), broughtBack(plan, 1, 3)]);
    expect(both.map(({ revision }) => revision)).toEqual([4, 4]);
    expect(both.map(({ replayed }) => replayed).sort()).toEqual([false, true]);
    expect(await broughtBack(plan, 1, 3)).toMatchObject({ revision: 4, currentRevision: 4, replayed: true });
    // Also when somebody has saved since: it is said to stand, and that it is no longer the latest.
    await save(plan, (document) => ({ ...document, counts: { plannedGuests: 40 } }));
    const later = await bringBack(plan, 1, 3);
    expect([later.statusCode, later.json<{ code?: string }>().code]).toEqual([409, "REVISION_CONFLICT"]);
    expect((await seen(plan)).revision).toBe(5);
  }));

  it("it is refused as every save is, and by whom a version is not shown to as the version is; then nothing is changed", async () => bench.whileOpen(async () => {
    const plan = await ofTheOwner(daily(1, 3));
    await went(plan, 2, on("11:00:00.000", 2));
    const before = await everythingStoredOf(bench.pool, plan.id);
    expect(await code(bringBack(plan, 1, 2))).toEqual([409, "REVISION_CONFLICT"]);
    expect(await code(bringBack(plan, 9, 3))).toEqual([404, "PLAN_VERSION_NOT_FOUND"]);
    // What the client drew before it was sent is brought back by nobody at the venue.
    expect(await code(bringBack(plan, 1, 3, STAFF))).toEqual([404, "PLAN_VERSION_NOT_FOUND"]);
    expect(await code(bringBack(plan, 1, 3, SOMEBODY))).toEqual([403, "PLAN_NOT_YOURS"]);
    expect(await code(bringBack(plan, 1, 3, LINK))).toEqual([404, "PLAN_NOT_FOUND"]);
    for (const wrong of [0, "3", null, 1.5]) expect(await code(bringBack(plan, 1, wrong)), String(wrong)).toEqual([400, "VALIDATION_ERROR"]);
    expect(await code(bringBack(plan, "x", 3))).toEqual([400, "VALIDATION_ERROR"]);
    expect(await everythingStoredOf(bench.pool, plan.id)).toBe(before);

    bench.nextMinute();
    const visitors = await planWith(daily(1, 3, null), { preview: true });
    expect(await code(bringBack(visitors, 1, 3, LINK))).toEqual([403, "PLAN_HISTORY_NOT_YOURS"]);
    expect(await broughtBack(visitors, 1, 3, MAKER)).toMatchObject({ revision: 4 });

    const reviewed = await planWith(daily(1, 3), { ownerId: bench.them.readers.owner.id, review: "submitted" });
    expect(await code(bringBack(reviewed, 1, 3))).toEqual([409, "CONFIG_LOCKED"]);
    expect((await historyOf(reviewed)).current).toBe(3);
  }));

  it("and while saving is closed", async () => {
    const plan = await ofTheOwner(daily(1, 2));
    const answer = await bringBack(plan, 1, 2);
    expect([answer.statusCode, answer.json<{ code: string }>().code]).toEqual([409, "SAVING_NOT_OPEN"]);
    expect((await historyOf(plan)).current).toBe(2);
  });

  it("a piece with a note that nobody can read is not taken away by it", async () => bench.whileOpen(async () => {
    const plan = await ofTheOwner(daily(1, 1), storedPlan("empty-document"));
    const { stored } = storedPlan("rigid-groups");
    await save(plan, (document) => ({ ...document, room: withPieces(document, () => stored.room.pieces.map((piece) => ({ ...piece, id: randomUUID(), groupId: null, stacked: undefined, carried: undefined }))).room }));
    // The rows of such a plan take a change only from a writer that says who it is.
    const client = await bench.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('venviewer.plan_rows_writer', 'retention', true)");
      const changed = await client.query("UPDATE placed_objects SET metadata = metadata || '{\"notes\": 7}' WHERE id = (SELECT min(id::text)::uuid FROM placed_objects WHERE configuration_id = $1)", [plan.id]);
      expect(changed.rowCount).toBe(1);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    const answer = await bringBack(plan, 1, 2);
    expect([answer.statusCode, answer.json<{ code: string }>().code]).toEqual([409, "HELD_PIECE_OMITTED"]);
    expect((await seen(plan)).document.room.pieces).toHaveLength(3);
  }));

  it("every save can be seen by itself, and a version that was brought back says when it was first saved to whoever is shown that one", async () => bench.whileOpen(async () => {
    const plan = await ofTheOwner([
      { revision: 1, at: on("10:00:00.000"), by: "owner" }, { revision: 2, at: on("10:01:00.000"), by: "owner" }, { revision: 3, at: on("10:02:00.000"), by: "owner" },
      { revision: 4, at: on("10:03:00.000"), by: "owner", back: 1 }, { revision: 5, at: on("10:04:00.000"), by: "owner", back: 3 }, { revision: 6, at: on("10:05:00.000"), by: "owner" },
    ]);
    const shown = ({ entries }: PlanHistoryAnswer["data"]) => entries.map(({ revision, first, saves, broughtBack: from }) => [revision, first, saves, from?.savedAt]);
    expect(shown(await historyOf(plan))).toEqual([
      [6, 6, 1, undefined], [5, 5, 1, on("10:02:00.000")], [4, 4, 1, on("10:00:00.000")], [3, 1, 3, undefined],
    ]);
    expect(shown(await historyOf(plan, OWNER, "?each=save&before=4"))).toEqual([[3, 3, 1, undefined], [2, 2, 1, undefined], [1, 1, 1, undefined]]);
    await went(plan, 2, on("10:01:30.000"));
    expect(shown(await historyOf(plan, STAFF))).toEqual([
      [6, 6, 1, undefined], [5, 5, 1, on("10:02:00.000")], [4, 4, 1, null], [3, 3, 1, undefined], [2, 2, 1, undefined],
    ]);
  }));

  // --- A plan of the older planner ---------------------------------------------

  /** A client's plan of the older planner, taken over by their first save in Studio (version 8) and changed there since: only its last pieces stayed, and it says what it is for (version 9). */
  async function takenOverAndChanged(gone: number): Promise<{ readonly plan: PlantedPlan; readonly brief: PlanDocumentV1["brief"] }> {
    const plan = await bench.plantRows({ ownerId: bench.them.readers.owner.id });
    expect(await historyOf(plan)).toMatchObject({ current: 7, entries: [], begins: "after-the-older-planner" });
    await save(plan, (document) => document);
    bench.nextMinute();
    const { brief } = storedPlan("event-details").answered;
    await save(plan, (document) => ({ ...withPieces(document, (pieces) => pieces.slice(gone)), counts: { plannedGuests: 60 }, brief }));
    return { plan, brief };
  }
  const rowsOf = async (plan: PlantedPlan) => (await bench.pool.query<{ readonly id: string; readonly place: unknown; readonly metadata: Record<string, unknown> | null }>(
    `SELECT id, jsonb_build_array(asset_definition_id, position_x, position_y, position_z, rotation_x, rotation_y, rotation_z, scale) AS place, metadata
     FROM placed_objects WHERE configuration_id = $1 ORDER BY sort_order, id`, [plan.id])).rows;
  const itself = async (plan: PlantedPlan): Promise<unknown> =>
    (await bench.pool.query("SELECT plan_format, revision, guest_count FROM configurations WHERE id = $1", [plan.id])).rows[0];
  const entryOf = async (plan: PlantedPlan, revision: number): Promise<{ readonly source: string; readonly payload: Record<string, unknown> } | undefined> =>
    (await bench.pool.query<{ source: string; payload: Record<string, unknown> }>("SELECT source, payload FROM configuration_layout_revisions WHERE configuration_id = $1 AND revision = $2", [plan.id, revision])).rows[0];
  const sound = async (): Promise<void> => { expect(await verifyPlanProjections(bench.db as never)).toMatchObject({ mismatched: 0, unread: 0 }); };

  it("the room that was taken over comes back with all that the older planner kept of it, beside today's event and guests, and the plan can still be put back by hand", async () => bench.whileAdopting(async () => {
    const { plan, brief } = await takenOverAndChanged(2);
    expect(await historyOf(plan)).toMatchObject({ current: 9, begins: "after-the-older-planner", entries: [{ revision: 9, first: 8, plannedGuests: 60, missingBefore: false }] });
    expect(await historyOf(plan, STAFF)).toMatchObject({ entries: [], begins: "when-first-sent" });
    const adopted = await entryOf(plan, 8);
    expect(adopted).toMatchObject({ source: "plan_document", payload: { earlier: { guestCount: 48 } } });
    const left = adopted?.payload["objects"] as readonly { readonly id: string; readonly metadata: Record<string, unknown> }[];

    expect((await versionOf(plan, 8)).notesThatGo).toBe(0);
    expect(await broughtBack(plan, 8, 9)).toMatchObject({ revision: 10, currentRevision: 10, replayed: false });
    // The table's own note went with the table. All else of its row is as the older planner had it.
    const { notes: _notes, ...table } = left[0]?.metadata ?? {};
    expect((await rowsOf(plan)).map(({ id, metadata }) => [id, metadata])).toEqual([[left[0]?.id, table], [left[1]?.id, left[1]?.metadata]]);
    expect(JSON.stringify(await rowsOf(plan))).toContain(PLAN_WORDS.carried);
    expect((await seen(plan)).document.brief).toEqual(brief);
    expect(await itself(plan)).toEqual({ plan_format: 2, revision: 10, guest_count: 60 });
    // Only the version that took the plan over says how many guests it was for in the older planner.
    expect((await entryOf(plan, 10))?.payload).not.toHaveProperty("earlier.guestCount");
    await sound();

    expect(await putBackByHand(bench.pool, plan.id)).toBe(1);
    expect(await itself(plan)).toEqual({ plan_format: 1, revision: 11, guest_count: 48 });
    expect((await rowsOf(plan)).map(({ id, metadata }) => [id, metadata])).toEqual(left.map(({ id, metadata }) => [id, metadata]));
  }));

  it("a plan that was put back for the older planner still shows what it held in Studio, and bringing that back is a save like any other: refused while the plan is not to be taken over, and else it takes it over again", async () => bench.whileAdopting(async () => {
    const { plan } = await takenOverAndChanged(1);
    const inStudio = await rowsOf(plan);
    expect(await putBackByHand(bench.pool, plan.id)).toBe(1);
    const left = await rowsOf(plan);
    expect(left).toHaveLength(2);

    expect(revisions(await historyOf(plan, OWNER, "?each=save"))).toEqual([9, 8]);
    // Its table stands again, with its note, and was not there in version 9.
    expect(await versionOf(plan, 9)).toMatchObject({ current: 10, notesThatGo: 1 });
    expect((await versionOf(plan, 8)).notesThatGo).toBe(0);

    await bench.adoption("closed");
    const stands = await everythingStoredOf(bench.pool, plan.id);
    expect(await code(bringBack(plan, 9, 10))).toEqual([409, "SAVING_NOT_OPEN"]);
    expect(await everythingStoredOf(bench.pool, plan.id)).toBe(stands);

    await bench.adoption("open");
    expect(await broughtBack(plan, 9, 10)).toMatchObject({ revision: 11, currentRevision: 11, replayed: false });
    expect(await rowsOf(plan)).toEqual(inStudio);
    expect(await itself(plan)).toEqual({ plan_format: 2, revision: 11, guest_count: 48 });
    expect(await entryOf(plan, 11)).toMatchObject({ source: "plan_document_back", payload: { broughtBack: 9, earlier: { guestCount: 48 } } });
    await sound();
    // And it can be put back again, from the version that took it over this time.
    expect(await putBackByHand(bench.pool, plan.id)).toBe(1);
    expect(await rowsOf(plan)).toEqual(left);
  }));

  it("a plan that is sent through the app is in the list from then on for the venue, with the time it went", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(daily(1, 2));
    const copy = copyOf(await bench.open(plan.id, as(OWNER)));
    const { sentAt } = sentAnswer(await sendPlan(bench.server, plan.id, composeSend(copy), as(OWNER)));
    expect(await historyOf(plan, STAFF)).toMatchObject({ current: 2, begins: "when-first-sent", entries: [{ revision: 2, sentAt, approvedAt: null, sentVersion: 1 }] });
    expect((await versionOf(plan, 2, STAFF)).document.room.pieces.map(({ assetDefinitionId }) => assetDefinitionId)).toContain(PLAN_CHAIR);
  }));
});
