import { randomUUID } from "node:crypto";
import { PLAN_DOCUMENT_FRAME, PLAN_DOCUMENT_SCHEMA, emptyEventInstructions, planDocumentDigest, type PlanDocumentV1 } from "@omnitwin/types";
import { planIdOfSecret } from "@omnitwin/types/plan-new-id";
import { PlanNewAnswerSchema, PlanSaveAnswerSchema, PlanStateAnswerSchema, type PlanNewRequest } from "@omnitwin/types/plan-save";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { subscribe } from "../observability/event-bus.js";
import { cleanupPreviewConfigurations } from "../services/cleanup.js";
import { hashClaimSecret } from "../services/configuration-claim-secrets.js";
import { setPlanSwitches } from "../services/plan-switches.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import { HALL_OUTLINE, PLAN_ASKERS, PLAN_CHAIR, disposablePlatformDatabase, type PlanAsker, type PlanAskerName } from "./helpers/plan-readers.js";
import {
  asSent, composeSave, everythingStoredOf, newPlan, newPlanFor, savingBench, withPieces, type Answered, type ComposedSave, type DeviceCopy, type SavingBench,
} from "./helpers/plan-saving.js";
import { composeSend, sendPlan, sentAnswer, whileSending } from "./helpers/plan-sending.js";
import { storedPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// Making a plan that is kept as one document, with the save route open: POST
// /plans through the whole app on the migrated database (T-926), and what
// meets such a plan afterwards.
//
// Whoever makes a plan here is on a connection that drops. Three things are
// held for them. A plan they are told of is there whole: its row, its stored
// document, its first entry in the history and, without an account, the hash
// of their browser's secret. The same request again is that same plan, whatever
// happened to it since, and never a second one. And an id that is not theirs is
// answered in one way, which says nothing of whose it is.
//
// What two requests do at the same moment, and what a connection cut halfway
// leaves, is in plan-new-races-postgres.test.ts. That nothing is made while the
// save route is closed is in plan-closed-postgres.test.ts and, as the switch
// turns, in plan-switches-postgres.test.ts.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("New plan tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

/** The codes the next previews are given, before any that is made up. */
const codes = vi.hoisted(() => ({ next: [] as string[] }));
vi.mock("../services/shortcode.js", async (importOriginal) => {
  const original = await importOriginal<{ generateShortCode: () => string }>();
  return { ...original, generateShortCode: () => codes.next.shift() ?? original.generateShortCode() };
});

/** An empty plan as the device composes it, written out here and not made by the code under test. */
const EMPTY: PlanDocumentV1 = {
  schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME, room: { pieces: [], tableSets: null }, rigidGroups: null, counts: { plannedGuests: null }, brief: null,
};
const TAKEN = { error: "This plan cannot be made under this id. Your changes stay on this device.", code: "PLAN_ID_TAKEN" };
const NOT_THIS_ROOM = { error: "A new plan cannot be made in this room here. Your changes stay on this device.", code: "ROOM_NOT_FURNISHED" };
const NOT_OPEN = { error: "Saving this plan is not open yet. Your changes stay on this device.", code: "SAVING_NOT_OPEN" };

const secret = (): string => `CANARYSECRET-${randomUUID()}`;
const withSecret = (text: string): Record<string, string> => ({ "x-plan-claim-secret": text });
const chair = (positionX: number, positionZ: number) =>
  ({ id: randomUUID(), assetDefinitionId: PLAN_CHAIR, positionX, positionY: 0, positionZ, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 });

interface Held {
  readonly plan: Readonly<Record<string, unknown>> | null;
  readonly document: Readonly<Record<string, unknown>> | null;
  readonly saves: readonly unknown[] | null;
  readonly history: readonly Readonly<Record<string, unknown>>[] | null;
  readonly rows: readonly unknown[] | null;
}

describe.skipIf(target === undefined)("a new plan kept as one document, on the migrated database", { timeout: 30_000 }, () => {
  let bench: SavingBench;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_new");
  }, 180_000);
  beforeEach(() => { bench.nextHour(); });
  afterAll(async () => { await bench?.close(); });

  const accountOf = (name: PlanAskerName) => {
    const { user }: PlanAsker = PLAN_ASKERS[name];
    if (user === undefined) throw new Error(`${name} has no account`);
    return user;
  };
  const signedIn = (name: PlanAskerName): Record<string, string> => bench.them.headersFor({ user: accountOf(name) });
  const idOf = (name: PlanAskerName): string => bench.them.readers[accountOf(name)].id;
  const made = (answer: Answered) => {
    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.headers["cache-control"]).toBe("private, no-store");
    return PlanNewAnswerSchema.parse(answer.json()).data;
  };
  const refusal = (answer: Answered): unknown => ({ status: answer.statusCode, body: answer.json<unknown>() });
  const hashesOf = async (planId: string): Promise<readonly string[]> =>
    (await bench.pool.query<{ secret_hash: string }>("SELECT secret_hash FROM configuration_claim_secrets WHERE configuration_id = $1", [planId])).rows.map((row) => row.secret_hash);
  /** Everything the database holds of a plan, its secret's hash with it, as text. */
  const all = async (planId: string): Promise<string> => `${await everythingStoredOf(bench.pool, planId)} ${JSON.stringify(await hashesOf(planId))}`;
  const held = async (planId: string): Promise<Held> => JSON.parse(await everythingStoredOf(bench.pool, planId)) as Held;
  /** Moves every other preview there is out of the sweep's reach, however old another suite left it, and back. */
  const reach = (hours: number) => bench.pool.query("UPDATE configurations SET updated_at = updated_at + make_interval(hours => $1) WHERE is_public_preview", [hours]);
  /** The one entry a new plan has in its history, and who is named in it. */
  const firstEntry = (actor: string | null) => expect.objectContaining({ revision: 1, source: "plan_document", actor_user_id: actor, payload: { document: EMPTY, objects: [] } }) as unknown;
  /** What a device holds of a plan it has just made, from the answer and its own empty document, with no load between. */
  const copyOfNew = ({ id, revision, removals, digest }: { readonly id: string; readonly revision: number; readonly removals: number; readonly digest: string }): DeviceCopy =>
    ({ planId: id, revision, removals, digest, withheld: [], document: asSent(EMPTY) });
  const firstSave = (copy: DeviceCopy): ComposedSave => composeSave(copy, withPieces(copy.document, () => [chair(1, 1), chair(2, 1)]));
  const saved = (answer: Answered) => {
    expect(answer.statusCode, answer.body).toBe(200);
    return PlanSaveAnswerSchema.parse(answer.json()).data;
  };
  const ask = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, headers: Record<string, string>, payload?: object): Promise<Answered> =>
    bench.server.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
  const well = (answer: Answered, status = 200): Answered => {
    expect(answer.statusCode, answer.body).toBe(status);
    return answer;
  };

  // --- What is made ----------------------------------------------------------

  it.each(["somebody signed in", "the owner", "the venue's staff", "another venue's staff", "a platform administrator"] as const)(
    "%s has a new plan of their own, whole, and the answer is what the device composes itself", async (name) => bench.whileOpen(async () => {
      const request = newPlan();
      // A secret that comes with an account's request is no secret of the plan: nobody has to prove that it is theirs.
      const headers = { ...signedIn(name), ...withSecret(secret()) };
      const data = made(await bench.make(request, headers));
      expect(data).toEqual({ id: request.id, code: null, revision: 1, removals: 1, digest: planDocumentDigest(EMPTY), savedAt: new Date().toISOString() });

      const now = await held(request.id);
      expect(now.plan).toMatchObject({
        plan_format: 2, revision: 1, removals: 1, notes_removed_at: 1, layout_style: "custom", venue_id: bench.them.venueId, space_id: bench.them.hallId, user_id: idOf(name),
        name: "Untitled Layout", is_public_preview: false, visibility: "private", short_code: null, slug: null, guest_count: 0, review_status: "draft", metadata: null, deleted_at: null,
      });
      expect(now.document).toMatchObject({ schema: PLAN_DOCUMENT_SCHEMA, document: EMPTY, updated_by: idOf(name) });
      expect(now.history).toEqual([firstEntry(idOf(name))]);
      expect([now.saves, now.rows, await hashesOf(request.id)]).toEqual([null, null, []]);
      expect(await verifyPlanProjections(bench.db as never)).toEqual({ checked: 1, mismatched: 0, unread: 0 });

      const envelope = await bench.open(request.id, headers);
      expect(envelope.document).toEqual(EMPTY);
      expect(envelope.access).toMatchObject({ mode: "edit", viewReason: null, withheld: [] });
      expect(envelope.plan).toMatchObject({ class: "owned", format: 2, revision: 1, removals: 1, savedAt: data.savedAt });
      expect(envelope.digest).toBe(data.digest);
      // It is theirs alone: another client is told so, and somebody with no account that no plan was found.
      const stranger = name === "somebody signed in" ? "the owner" : "somebody signed in";
      expect((await ask("GET", `/plans/${request.id}`, signedIn(stranger))).json()).toMatchObject({ code: "PLAN_NOT_YOURS" });
      expect((await ask("GET", `/plans/${request.id}`, {})).json()).toMatchObject({ code: "PLAN_NOT_FOUND" });
    }));

  it("without an account it is a public preview under the browser's own secret, which opens by its id and by its code", async () => bench.whileOpen(async () => {
    const mine = secret();
    const request = newPlanFor(withSecret(mine));
    const data = made(await bench.make(request, withSecret(mine)));
    expect(data).toEqual({ id: planIdOfSecret(mine), code: expect.stringMatching(/^[0-9A-Za-z]{6}$/u) as unknown, revision: 1, removals: 1, digest: planDocumentDigest(EMPTY), savedAt: new Date().toISOString() });

    const now = await held(request.id);
    expect(now.plan).toMatchObject({ plan_format: 2, revision: 1, layout_style: "custom", user_id: null, is_public_preview: true, visibility: "public", short_code: data.code, venue_id: bench.them.venueId, space_id: bench.them.hallId });
    expect(now.document).toMatchObject({ document: EMPTY, updated_by: null });
    expect(now.history).toEqual([firstEntry(null)]);
    // Kept as today's are: the hash, and the secret nowhere.
    expect(await hashesOf(request.id)).toEqual([hashClaimSecret(mine)]);
    expect(await all(request.id)).not.toContain("CANARYSECRET");
    expect(await verifyPlanProjections(bench.db as never)).toEqual({ checked: 1, mismatched: 0, unread: 0 });

    for (const ref of [request.id, String(data.code)]) {
      const envelope = await bench.open(ref, withSecret(mine));
      expect(envelope).toMatchObject({ digest: data.digest, plan: { id: request.id, code: data.code, class: "preview" }, access: { as: "maker", mode: "edit" } });
    }
    expect((await bench.open(request.id, {})).access).toMatchObject({ as: "link", mode: "edit" });
    // Its addresses are found with no alias stored for them: by its code, and by its id, which leads to its code.
    const resolved = async (ref: string): Promise<unknown> => (await ask("GET", `/layouts/resolve?path=${encodeURIComponent(`/plan/${ref}`)}`, {})).json();
    expect(await resolved(String(data.code))).toEqual({ status: "canonical", configId: request.id });
    expect(await resolved(request.id)).toEqual({ status: "redirect", configId: request.id, toPath: `/plan/${String(data.code)}` });
  }));

  it("a code that is in use already is left with the plan that has it, and another is tried", async () => bench.whileOpen(async () => {
    const browsers = [withSecret(secret()), withSecret(secret()), withSecret(secret())] as const;
    const [one, second, third] = [newPlanFor(browsers[0]), newPlanFor(browsers[1]), newPlanFor(browsers[2])];
    const first = made(await bench.make(one, browsers[0]));
    const code = String(first.code);
    try {
      codes.next = [code, code];
      const data = made(await bench.make(second, browsers[1]));
      expect(data.id).toBe(second.id);
      expect([data.code, codes.next]).toEqual([expect.not.stringMatching(code), []]);
      // Were every one of them in use, no plan would be made, and none said to be.
      codes.next = Array.from({ length: 20 }, () => code);
      expect((await bench.make(third, browsers[2])).statusCode).toBe(500);
    } finally {
      codes.next = [];
    }
    expect((await held(third.id)).plan).toBeNull();
    expect((await held(first.id)).plan).toMatchObject({ short_code: code });
  }));

  // --- The same request again ------------------------------------------------

  /** What may have happened to a plan between a request and the same one again, by whoever made it. */
  const SINCE: readonly (readonly [string, "an account" | "a browser" | "both", (plan: ReturnType<typeof made>, headers: Record<string, string>) => Promise<unknown>])[] = [
    ["nothing", "both", () => Promise.resolve()],
    ["its first save", "both", async (plan, headers) => { saved(await bench.send(plan.id, firstSave(copyOfNew(plan)), headers)); }],
    ["the save route closed", "both", () => setPlanSwitches(bench.db as never, { saveRoute: "closed" }, "TEST ONLY new plans")],
    ["a new name", "an account", async (plan, headers) => well(await ask("PATCH", `/configurations/${plan.id}`, headers, { name: "TEST ONLY renamed" }))],
    ["Event details", "an account", async (plan, headers) => well(await ask("PATCH", `/configurations/${plan.id}`, headers, {
      metadata: { instructions: { ...emptyEventInstructions(), accessNotes: "TEST ONLY by the lift" } }, instructionsBase: emptyEventInstructions(),
    }))],
    ["a submit", "an account", async (plan, headers) => sentAnswer(await sendPlan(bench.server, plan.id, composeSend(plan), headers))],
  ];
  const AGAIN = SINCE.flatMap(([since, who, does]) => (["an account", "a browser"] as const).flatMap((by) => (who === "both" || who === by ? [[by, since, does] as const] : [])));

  it.each(AGAIN)("the same request from %s, after %s, is the same plan and changes nothing of it", async (by, _since, does) => whileSending(bench, async () => {
    const headers = by === "an account" ? signedIn("the owner") : withSecret(secret());
    const request = newPlanFor(headers);
    const first = await bench.make(request, headers);
    await does(made(first), headers);
    const before = await all(request.id);
    bench.nextMinute();
    for (const again of [await bench.make(request, headers), await bench.make(request, headers)]) {
      expect(again.json()).toEqual(first.json());
      expect(again.statusCode).toBe(200);
    }
    expect(await all(request.id)).toBe(before);
  }));

  it("two that arrive at once are one plan, and both are told of it", async () => bench.whileOpen(async () => {
    for (const headers of [signedIn("the owner"), withSecret(secret())]) {
      const request = newPlanFor(headers);
      const [one, other] = await Promise.all([bench.make(request, headers), bench.make(request, headers)]);
      expect(made(one)).toEqual(made(other));
      expect((await held(request.id)).history).toHaveLength(1);
    }
  }));

  it("words taken out of the plan's copies since are counted in the answer: an empty copy holds none of them", async () => bench.whileOpen(async () => {
    const request = newPlan();
    const headers = signedIn("the owner");
    const first = made(await bench.make(request, headers));
    await bench.pool.query("UPDATE configurations SET removals = 3 WHERE id = $1", [request.id]);
    const again = made(await bench.make(request, headers));
    expect(again).toEqual({ ...first, removals: 3 });
    // So the device's first save is not refused for words its copy never held.
    expect(saved(await bench.send(request.id, firstSave(copyOfNew(again)), headers))).toMatchObject({ revision: 2, replayed: false });
  }));

  it("a plan made with no account is still its browser's once somebody signs in there, and its account's once it is claimed", async () => bench.whileOpen(async () => {
    const mine = withSecret(secret());
    const request = newPlanFor(mine);
    const first = made(await bench.make(request, mine));
    const maker = { ...signedIn("somebody signed in"), ...mine };
    expect(made(await bench.make(request, maker))).toEqual(first);
    expect((await held(request.id)).plan).toMatchObject({ user_id: null, is_public_preview: true });

    well(await ask("POST", `/configurations/${request.id}/claim`, maker, { claimSecret: mine["x-plan-claim-secret"] }));
    const before = await all(request.id);
    expect(made(await bench.make(request, maker))).toEqual(first);
    // The old secret proves nothing any more, so whoever has only that is told what everybody else is.
    expect(refusal(await bench.make(request, mine))).toEqual({ status: 409, body: TAKEN });
    expect(await all(request.id)).toBe(before);
  }));

  // --- An id that is not this request's --------------------------------------

  it("an id that is anything else's is taken, in one answer that says nothing of whose it is", async () => bench.whileOpen(async () => {
    const { them } = bench;
    const saloon = (await bench.pool.query<{ space_id: string }>("SELECT space_id FROM configurations WHERE id = $1", [them.plan("a claimed plan in a room that is not furnished").id])).rows[0]?.space_id ?? "";
    const empty = storedPlan("empty-document");
    const owner = { ownerId: them.readers.owner.id };
    const deleted = await bench.plant(empty, owner);
    well(await ask("DELETE", `/configurations/${deleted.id}`, signedIn("the owner")), 204);
    const deletedPreview = await bench.plant(empty, { preview: true });
    await bench.pool.query("UPDATE configurations SET deleted_at = now() WHERE id = $1", [deletedPreview.id]);
    const [theirs, venues, preview] = [await bench.plant(empty, owner), await bench.plant(empty), await bench.plant(empty, { preview: true })];
    const inTheSaloon = await bench.plant(empty, { ...owner, spaceId: saloon });
    const [rowPlan, rowPreview] = [them.plan("a claimed plan"), them.plan("a public preview")];

    const askers: readonly (readonly [string, string, Record<string, string>])[] = [
      ["another client's plan", theirs.id, signedIn("somebody signed in")],
      ["another client's plan, with no account", theirs.id, withSecret(secret())],
      // Kept from when it was a preview: it opens nothing, and says nothing here either.
      ["another client's plan, with a secret kept for it", theirs.id, withSecret(theirs.secret)],
      ["a client's plan, asked by its venue", theirs.id, signedIn("the venue's staff")],
      ["a plan of the venue's own, asked by its venue", venues.id, signedIn("the venue's staff")],
      ["another browser's public preview", preview.id, withSecret(secret())],
      ["a public preview, asked by an account without its secret", preview.id, signedIn("somebody signed in")],
      ["their own plan kept as rows", rowPlan.id, signedIn("the owner")],
      ["their own public preview kept as rows", rowPreview.id, withSecret(rowPreview.secret)],
      ["their own plan in another room", inTheSaloon.id, signedIn("the owner")],
      ["their own plan, deleted", deleted.id, signedIn("the owner")],
      ["their own public preview, deleted", deletedPreview.id, withSecret(deletedPreview.secret)],
    ];
    const answers = new Set<string>();
    for (const [what, id, headers] of askers) {
      const before = await all(id);
      const answer = await bench.make(newPlan({ id }), headers);
      expect(refusal(answer), what).toEqual({ status: 409, body: TAKEN });
      answers.add(answer.body);
      expect(await all(id), what).toBe(before);
    }
    expect(answers.size).toBe(1);
  }));

  it("with nobody signed in a plan has the id its browser's secret gives, and under any other none is made", async () => bench.whileOpen(async () => {
    const text = secret();
    const own = planIdOfSecret(text);
    for (const [what, id] of [
      ["a random id", randomUUID()], ["the id another secret gives", planIdOfSecret(secret())], ["its own but for the last letter", `${own.slice(0, -1)}${own.endsWith("0") ? "1" : "0"}`],
    ] as const) {
      expect(refusal(await bench.make(newPlan({ id }), withSecret(text))), what).toEqual({ status: 409, body: TAKEN });
      expect((await held(id)).plan, what).toBeNull();
    }
    expect(made(await bench.make(newPlan({ id: own }), withSecret(text))).id).toBe(own);
  }));

  it("a plan begun with nobody signed in, whose request never arrived, is the account's when the same request comes from somebody signed in there since", async () => bench.whileOpen(async () => {
    const mine = withSecret(secret());
    const request = newPlanFor(mine);
    const since = { ...signedIn("somebody signed in"), ...mine };
    const plan = made(await bench.make(request, since));
    expect((await held(request.id)).plan).toMatchObject({ user_id: idOf("somebody signed in"), is_public_preview: false, visibility: "private", short_code: null });
    expect(await hashesOf(request.id)).toEqual([]);
    expect(made(await bench.make(request, since))).toEqual(plan);
    // Signed out again, the secret alone is no proof of an account's plan.
    expect(refusal(await bench.make(request, mine))).toEqual({ status: 409, body: TAKEN });
  }));

  it("when the sweep has removed a preview, nobody who holds its old link can make a plan at that address, and its own browser can", async () => bench.whileOpen(async () => {
    const mine = withSecret(secret());
    const request = newPlanFor(mine);
    await reach(1_000_000);
    try {
      made(await bench.make(request, mine));
      expect(await cleanupPreviewConfigurations(bench.db as never, new Date(Date.now() + 73 * 3_600_000))).toBe(1);
    } finally {
      await reach(-1_000_000);
    }
    const answers = new Set<string>();
    for (const [what, headers] of [
      ["another browser", withSecret(secret())],
      ["somebody signed in", signedIn("somebody signed in")],
      ["somebody signed in, with a secret of their own", { ...signedIn("the owner"), ...withSecret(secret()) }],
      ["the venue's staff", signedIn("the venue's staff")],
      ["a platform administrator", signedIn("a platform administrator")],
    ] as const) {
      const answer = await bench.make(request, headers);
      expect(refusal(answer), what).toEqual({ status: 409, body: TAKEN });
      answers.add(answer.body);
      expect((await held(request.id)).plan, what).toBeNull();
    }
    expect(answers.size).toBe(1);
    // Whoever opens the old link is told that there is no such plan, and not shown somebody else's.
    expect((await ask("GET", `/plans/${request.id}`, {})).json()).toMatchObject({ code: "PLAN_NOT_FOUND" });
    // The browser that made it asks as it asked first, and has its plan again, empty.
    expect(made(await bench.make(request, mine))).toMatchObject({ id: request.id, revision: 1 });
    expect((await bench.open(request.id, mine)).access).toMatchObject({ as: "maker", mode: "edit" });
  }));

  // --- The room, and the secret ----------------------------------------------

  it("a room no plan can be made in here is one answer, whether it is another venue's, out of use, not furnished or not there", async () => bench.whileOpen(async () => {
    const { them, pool } = bench;
    const headers = signedIn("the owner");
    const refusedIn = async (what: string, change: Partial<PlanNewRequest>): Promise<void> => {
      const request = newPlan(change);
      expect(refusal(await bench.make(request, headers)), what).toEqual({ status: 409, body: NOT_THIS_ROOM });
      expect((await held(request.id)).plan, what).toBeNull();
    };
    await refusedIn("a room Studio does not furnish", { spaceSlug: "saloon" });
    await refusedIn("a room that is not there", { spaceSlug: "no-such-room" });
    await refusedIn("a venue that is not there", { venueSlug: "no-such-venue" });

    // Another venue has a hall of the same name. The plan is made in the hall of the venue that was named.
    const otherHall = randomUUID();
    await bench.db.insert(schema.spaces).values({ id: otherHall, venueId: them.otherVenueId, name: "TEST ONLY other hall", slug: "grand-hall", widthM: "10", lengthM: "10", heightM: "4", floorPlanOutline: HALL_OUTLINE });
    try {
      await refusedIn("another venue's hall of the same name", { venueSlug: them.otherVenueId });
      const request = newPlan();
      made(await bench.make(request, headers));
      expect((await held(request.id)).plan).toMatchObject({ venue_id: them.venueId, space_id: them.hallId });
      for (const [what, table, id] of [["a room out of use", "spaces", them.hallId], ["a venue out of use", "venues", them.venueId]] as const) {
        await pool.query(`UPDATE ${table} SET deleted_at = now() WHERE id = $1`, [id]);
        try {
          await refusedIn(what, {});
          // A plan that was made there before is there, and is told so.
          made(await bench.make(request, headers));
        } finally {
          await pool.query(`UPDATE ${table} SET deleted_at = NULL WHERE id = $1`, [id]);
        }
      }
    } finally {
      await pool.query("DELETE FROM spaces WHERE id = $1", [otherHall]);
    }
  }));

  it("the browser's secret has 16 to 256 characters: without one that could be, and without an account, nothing is made", async () => bench.whileOpen(async () => {
    for (const headers of [{}, withSecret("s".repeat(15)), withSecret("s".repeat(257))]) {
      const request = newPlan();
      const answer = await bench.make(request, headers);
      expect(refusal(answer)).toMatchObject({ status: 400, body: { code: "VALIDATION_ERROR" } });
      expect(Object.keys(answer.json<object>()).sort()).toEqual(["code", "error"]);
      expect((await held(request.id)).plan).toBeNull();
    }
    for (const text of [randomUUID().slice(0, 16), randomUUID().padEnd(256, "s")]) {
      const request = newPlanFor(withSecret(text));
      expect(made(await bench.make(request, withSecret(text))).id).toBe(request.id);
      expect(await hashesOf(request.id)).toEqual([hashClaimSecret(text)]);
    }
  }));

  // --- How often -------------------------------------------------------------

  it.each([["the older planner's way", "this one"], ["this one", "the older planner's way"]] as const)(
    "plans made by %s are counted with those made by %s: sixty an hour, and not sixty of each", async (many, other) => bench.whileOpen(async () => {
      const from = many === "this one" ? "203.0.113.60" : "203.0.113.61";
      const older: string[] = [];
      const ways = {
        "this one": async () => {
          const browser = withSecret(secret());
          return bench.make(newPlanFor(browser), browser, { from });
        },
        "the older planner's way": async () => {
          const answer = await bench.server.inject({ method: "POST", url: "/public/configurations", remoteAddress: from, payload: { spaceId: bench.them.hallId } });
          if (answer.statusCode === 201) older.push(answer.json<{ data: { id: string } }>().data.id);
          return answer;
        },
      };
      const told = (answer: Answered) => [answer.statusCode, answer.headers["x-ratelimit-limit"], answer.headers["x-ratelimit-remaining"]];
      const fine = { "this one": 200, "the older planner's way": 201 } as const;
      try {
        for (let n = 1; n <= 59; n += 1) expect(told(await ways[many]()), `plan ${String(n)}`).toEqual([fine[many], "60", String(60 - n)]);
        expect(told(await ways[other]())).toEqual([fine[other], "60", "0"]);
        for (const way of [other, many] as const) expect(told(await ways[way]()), way).toEqual([429, "60", "0"]);
        // The hour is over, and both go on.
        bench.nextHour();
        expect(told(await ways[other]())).toEqual([fine[other], "60", "59"]);
        expect(told(await ways[many]())).toEqual([fine[many], "60", "58"]);
      } finally {
        await bench.pool.query("DELETE FROM configurations WHERE id = ANY($1::uuid[])", [older]);
      }
    }), 60_000);

  // --- What is said of it ----------------------------------------------------

  it("a secret is in no log line and no answer, and a public preview's id in no log line, whatever the request comes to", async () => bench.whileOpen(async () => {
    const secrets = [secret(), secret()];
    const [mine, another] = [withSecret(secrets[0] ?? ""), withSecret(secrets[1] ?? "")];
    const preview = newPlanFor(mine);
    const owned = newPlan();
    const from = bench.lines.length;
    const answers = [
      await bench.make(preview, mine), await bench.make(preview, mine), await bench.make(preview, another), await bench.make({ ...preview, spaceSlug: "saloon" }, mine),
      await bench.make(newPlan({ spaceSlug: "saloon" }), mine),
      await bench.make(owned, { ...signedIn("the owner"), ...another }), await bench.make(owned, mine),
    ];
    await setPlanSwitches(bench.db as never, { saveRoute: "closed" }, "TEST ONLY new plans");
    answers.push(await bench.make(newPlan(), mine), await bench.make(preview, another));
    expect(answers.map(({ statusCode }) => statusCode)).toEqual([200, 200, 409, 409, 409, 200, 409, 409, 409]);

    const said = bench.lines.slice(from);
    const about = said.filter((line) => line.includes("plan.made"));
    expect(about).toHaveLength(2);
    expect(about[0]).toContain('"class":"preview"');
    expect(about[1]).toContain('"class":"owned"');
    expect(about[1]).toContain(owned.id);
    expect(said.join("\n")).not.toContain(preview.id);
    const words = [...said, ...answers.map(({ body }) => body), await everythingStoredOf(bench.pool, preview.id), await everythingStoredOf(bench.pool, owned.id)].join("\n");
    for (const text of secrets) for (const trace of [text, hashClaimSecret(text)]) expect(words).not.toContain(trace);
  }));

  it("it is announced to nobody, and its first save is", async () => bench.whileOpen(async () => {
    const heard: unknown[] = [];
    const unsubscribe = subscribe("layout.changed", { name: "new plan tests", handle: (payload) => { heard.push(payload); } });
    try {
      const request = newPlan();
      const headers = signedIn("the owner");
      const plan = made(await bench.make(request, headers));
      made(await bench.make(request, headers));
      expect(heard).toEqual([]);
      saved(await bench.send(request.id, firstSave(copyOfNew(plan)), headers));
      expect(heard).toEqual([expect.objectContaining({ configId: request.id, revision: 2 })]);
    } finally {
      unsubscribe();
    }
  }));

  // --- The next minute -------------------------------------------------------

  it("an account's new plan is saved from the answer alone, renamed, given its Event details, listed, sent and deleted, and its id is then used up", async () => whileSending(bench, async () => {
    const request = newPlan();
    const headers = signedIn("the owner");
    const plan = made(await bench.make(request, headers));
    const state = async () => PlanStateAnswerSchema.parse(well(await ask("GET", `/plans/${request.id}/state`, headers)).json()).data;
    expect(await state()).toMatchObject({ revision: 1, removals: 1, reviewStatus: "draft", access: { mode: "edit", viewReason: null, withheld: [] }, savedAt: plan.savedAt });

    const save = firstSave(copyOfNew(plan));
    const first = saved(await bench.send(request.id, save, headers));
    expect(first).toMatchObject({ revision: 2, currentRevision: 2, digest: save.body.digest, replayed: false });
    expect(saved(await bench.send(request.id, save, headers))).toEqual({ ...first, replayed: true });
    expect((await bench.open(request.id, headers)).document).toEqual(save.body.document);
    expect((await held(request.id)).history).toHaveLength(2);
    expect(await verifyPlanProjections(bench.db as never)).toEqual({ checked: 1, mismatched: 0, unread: 0 });

    well(await ask("PATCH", `/configurations/${request.id}`, headers, { name: "TEST ONLY renamed" }));
    const instructions = { ...emptyEventInstructions(), accessNotes: "TEST ONLY by the lift" };
    well(await ask("PATCH", `/configurations/${request.id}`, headers, { metadata: { instructions }, instructionsBase: emptyEventInstructions() }));
    const listed = well(await ask("GET", "/configurations?limit=100", headers)).json<{ data: { id: string; name: string }[] }>().data;
    expect(listed.filter(({ id }) => id === request.id)).toEqual([expect.objectContaining({ name: "TEST ONLY renamed", metadata: expect.objectContaining({ instructions: expect.objectContaining({ accessNotes: "TEST ONLY by the lift" }) }) })]);

    expect(sentAnswer(await sendPlan(bench.server, request.id, composeSend({ revision: 2, digest: first.digest, removals: 1 }), headers)))
      .toMatchObject({ name: "TEST ONLY renamed", reviewStatus: "submitted", snapshot: { version: 1, revision: 2, created: true } });
    expect(await state()).toMatchObject({ revision: 2, reviewStatus: "submitted", access: { mode: "view" } });

    // Taken back first: what the venue is judging is not its maker's to delete.
    well(await ask("POST", `/configurations/${request.id}/review/withdraw`, headers, {}));
    well(await ask("DELETE", `/configurations/${request.id}`, headers), 204);
    expect((await ask("GET", `/plans/${request.id}`, headers)).json()).toMatchObject({ code: "PLAN_NOT_FOUND" });
    expect(refusal(await bench.make(request, headers))).toEqual({ status: 409, body: TAKEN });
  }));

  it("a browser's new plan is saved with its secret, then claimed, and is the account's to save from there", async () => bench.whileOpen(async () => {
    const mine = secret();
    const request = newPlanFor(withSecret(mine));
    const plan = made(await bench.make(request, withSecret(mine)));
    const copy = copyOfNew(plan);
    const first = firstSave(copy);
    expect(saved(await bench.send(request.id, first, withSecret(mine)))).toMatchObject({ revision: 2, replayed: false });

    const account = signedIn("somebody signed in");
    well(await ask("POST", `/configurations/${request.id}/claim`, account, { claimSecret: mine }));
    expect((await held(request.id)).plan).toMatchObject({ user_id: idOf("somebody signed in"), is_public_preview: false, visibility: "private", plan_format: 2 });
    const next = firstSave({ ...copy, revision: 2, digest: first.body.digest });
    expect(saved(await bench.send(request.id, next, account))).toMatchObject({ revision: 3, replayed: false });
    const listed = well(await ask("GET", "/configurations?limit=100", account)).json<{ data: { id: string }[] }>().data;
    expect(listed.map(({ id }) => id)).toContain(request.id);
  }));

  it("a preview nobody has touched for 72 hours is swept, whole, and not an hour before; an account's plan never is", async () => bench.whileOpen(async () => {
    await reach(1_000_000);
    try {
      const mine = withSecret(secret());
      const [preview, owned] = [newPlanFor(mine), newPlan()];
      made(await bench.make(preview, mine));
      made(await bench.make(owned, signedIn("the owner")));
      const after = (hours: number) => cleanupPreviewConfigurations(bench.db as never, new Date(Date.now() + hours * 3_600_000));
      expect([await after(71), (await held(preview.id)).plan === null]).toEqual([0, false]);
      expect([await after(73), await held(preview.id), await hashesOf(preview.id)]).toEqual([1, { plan: null, document: null, saves: null, history: null, rows: null }, []]);
      expect((await held(owned.id)).plan).not.toBeNull();
    } finally {
      await reach(-1_000_000);
    }
  }));

  // --- Everything that reads a plan's rows -----------------------------------

  it("the hallkeeper's sheet, its board and the floor plan of a plan with nothing in it are an empty room", async () => bench.whileOpen(async () => {
    const owned = newPlan();
    made(await bench.make(owned, signedIn("the owner")));
    for (const headers of [signedIn("the owner"), signedIn("the venue's hallkeeper")]) {
      const sheet = well(await ask("GET", `/hallkeeper/${owned.id}/v2`, headers)).json<{ data: { phases: unknown[]; totals: unknown; config: unknown; floorPlan: { objects: unknown[] } | null } }>().data;
      expect(sheet).toMatchObject({ phases: [], config: { name: "Untitled Layout", guestCount: 0, layoutStyle: "custom" } });
      expect(sheet.floorPlan?.objects).toEqual([]);
      const paper = well(await ask("GET", `/hallkeeper/${owned.id}/sheet`, headers));
      expect(paper.headers["content-type"]).toBe("application/pdf");
      expect(paper.rawPayload.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect(well(await ask("GET", `/hallkeeper/${owned.id}/summary`, headers)).json()).toMatchObject({ data: { total: 0, checked: 0 } });
      expect(well(await ask("GET", `/hallkeeper/${owned.id}/progress`, headers)).json()).toMatchObject({ data: { checked: {} } });
      well(await ask("GET", `/hallkeeper/changeover?from=${owned.id}&to=${owned.id}`, headers));
      expect(well(await ask("GET", `/configurations/${owned.id}`, headers)).json()).toMatchObject({ data: { id: owned.id, objects: [] } });
    }

    const mine = withSecret(secret());
    const preview = newPlanFor(mine);
    made(await bench.make(preview, mine));
    expect(well(await ask("GET", `/public/configurations/${preview.id}`, mine)).json()).toMatchObject({ data: { id: preview.id, objects: [], notesIncluded: true } });
    const link = well(await ask("POST", `/public/configurations/${preview.id}/view-tokens`, {}), 201).json<{ data: { token: string } }>().data;
    expect(well(await ask("GET", `/public/plan-views/${link.token}`, {})).json()).toMatchObject({ data: { objects: [], items: [] } });
    for (const address of [`/public/configurations/${preview.id}/plan.pdf`, `/public/plan-views/${link.token}/plan.pdf`]) {
      const paper = well(await ask("GET", address, {}));
      expect(paper.rawPayload.subarray(0, 5).toString("latin1"), address).toBe("%PDF-");
    }
  }));

  it("while the route is closed the question and the making say the same, and a plan that was made still opens", async () => bench.whileOpen(async () => {
    const can = async () => (await ask("GET", "/plans/new", {})).json<{ data: { open: boolean } }>().data.open;
    const request = newPlan();
    const headers = signedIn("the owner");
    expect(await can()).toBe(true);
    made(await bench.make(request, headers));
    await setPlanSwitches(bench.db as never, { saveRoute: "closed" }, "TEST ONLY new plans");
    expect(await can()).toBe(false);
    const late = newPlan();
    expect(refusal(await bench.make(late, headers))).toEqual({ status: 409, body: NOT_OPEN });
    expect((await held(late.id)).plan).toBeNull();
    expect((await bench.open(request.id, headers)).access).toMatchObject({ mode: "view", viewReason: "saving-not-open" });
  }));
});
