import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  IssuedPlanViewLinkSchema, PLAN_DOCUMENT_FRAME, PLAN_DOCUMENT_SCHEMA, PLAN_VIEW_LINK_LIMIT, PlanViewLinkSchema, PlanViewSchema,
  type MakePlanLink, type PlanViewLink, type StoredPlanDocumentV1,
} from "@omnitwin/types";
import { PlanPaperSchema, type PlanPaper } from "@omnitwin/types/plan-paper";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { databasePersistence } from "../routes/webhooks.js";
import { makePlanLink } from "../services/plan-share-links.js";
import { generatePlanViewToken } from "../services/plan-view-links.js";
import { removeVenueTeamMember } from "../services/venue-team-removal.js";
import { plantDocumentPlan, withDocumentPlans } from "./helpers/document-plan.js";
import {
  MAY_SHARE, PLAN_ASKERS, PLAN_ASKER_NAMES, PLAN_CHAIR, PLAN_KIND_NAMES, PLAN_TABLE, PLAN_WORDS,
  disposablePlatformDatabase, plantPlansAndReaders, serverOn, type PlanAskerName, type PlansAndReaders, type PlantedPlan, type TestReader,
} from "./helpers/plan-readers.js";
import { pdfPageContents } from "./helpers/pdf-text.js";
import { pdfPageTexts } from "./support/pdf-text.js";

// ---------------------------------------------------------------------------
// Links that only show a plan, for whoever the plan belongs to:
// GET and POST /plans/:id/links, POST /plans/:id/links/:linkId/stop; and the
// same page on paper, for the same people: GET /plans/:id/paper.
//
// A link shows a plan to anybody who holds it, so what is proved here is who
// can give one out, what it shows and when it stops: through the whole app, on
// the migrated database, every kind of reader at every kind of plan. Who may
// is written down by hand (MAY_SHARE, helpers/plan-readers.ts).
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan link tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const NOON = Date.UTC(2026, 11, 21, 12, 0, 0);
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const NO_STORE = "private, no-store";
const NOT_YOURS = { error: "Only whoever this plan belongs to can share it.", code: "PLAN_NOT_YOURS_TO_SHARE" };

describe.skipIf(target === undefined)("links that only show a plan, on the migrated database", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  let them: PlansAndReaders;
  let clock = NOON;
  const lines: string[] = [];

  /** On: every limiter's window is over after an hour. */
  function later(ms = HOUR_MS + 1_000): void {
    clock += ms;
    vi.setSystemTime(clock);
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(clock);
    pool = new Pool({ connectionString: target, application_name: `plan_links_${randomUUID()}`, max: 8 });
    db = drizzle(pool, { schema });
    them = await plantPlansAndReaders(pool, db, new Date(NOON - 3 * MINUTE_MS));
    server = await serverOn(target, (line) => { lines.push(line); });
  }, 180_000);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    later();
  });
  afterEach(() => { vi.useRealTimers(); });
  afterAll(async () => {
    vi.useRealTimers();
    await server?.close();
    await them?.giveBack();
    await pool?.end();
  });

  type Headers = Record<string, string>;
  const ask = async (method: "GET" | "POST", url: string, headers: Headers, payload?: Record<string, unknown>) => {
    const answer = await server.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
    return { status: answer.statusCode, text: answer.body, body: answer.body === "" ? null : answer.json<unknown>(), cacheControl: answer.headers["cache-control"] };
  };
  /** What a page chooses for a link it asks for. */
  const chosen = (): MakePlanLink => ({ id: randomUUID(), token: generatePlanViewToken() });
  const make = (plan: PlantedPlan, headers: Headers, link: MakePlanLink = chosen()) => ask("POST", `/plans/${plan.id}/links`, headers, { ...link });
  const list = (plan: PlantedPlan, headers: Headers) => ask("GET", `/plans/${plan.id}/links`, headers);
  const stop = (plan: PlantedPlan, linkId: string, headers: Headers) => ask("POST", `/plans/${plan.id}/links/${linkId}/stop`, headers);
  const view = (token: string) => ask("GET", `/public/plan-views/${token}`, {});
  const onPaper = (plan: PlantedPlan, headers: Headers) => ask("GET", `/plans/${plan.id}/paper`, headers);

  const dataOf = (body: unknown): unknown => (body as { readonly data: unknown }).data;
  /** The link that was made, with its address. */
  async function made(plan: PlantedPlan, headers: Headers, link: MakePlanLink = chosen()): Promise<PlanViewLink & { readonly token: string }> {
    const answer = await make(plan, headers, link);
    expect([answer.status, answer.cacheControl], answer.text).toEqual([201, NO_STORE]);
    // It says the link, and not the address: the page has it.
    expect(answer.text).not.toContain(link.token);
    const said = PlanViewLinkSchema.strict().parse(dataOf(answer.body));
    expect([said.id, said.prefix]).toEqual([link.id.toLowerCase(), link.token.slice(0, 8)]);
    return { ...said, token: link.token };
  }
  /** The paper, and what stands on it. */
  async function paperOf(plan: PlantedPlan, headers: Headers): Promise<PlanPaper & { readonly text: string }> {
    const answer = await onPaper(plan, headers);
    expect([answer.status, answer.cacheControl], answer.text).toEqual([200, NO_STORE]);
    const paper = PlanPaperSchema.strict().parse(dataOf(answer.body));
    return { ...paper, text: pdfPageTexts(Buffer.from(paper.pdf, "base64")).join("\n") };
  }
  const as = (asker: PlanAskerName, plan: PlantedPlan): Headers => them.headersFor(PLAN_ASKERS[asker], plan);
  type Somebody = TestReader & { readonly clerkId: string };
  /** A person with an account of their own, whom a case may take away. */
  async function somebody(role: string, venueId: string | null): Promise<Somebody> {
    const id = randomUUID();
    const person = { id, clerkId: `user_${id.replaceAll("-", "")}`, email: `${id}@example.test`, name: "TEST ONLY sharer", role, platformRole: "none" as const, venueId };
    await db.insert(schema.users).values(person);
    return person;
  }
  const headersOf = (person: Somebody): Headers => ({ authorization: `Bearer ${JSON.stringify(person)}` });
  const owners = (): Promise<PlantedPlan> => them.insertPlan({ ownerId: them.readers.owner.id });
  const rowsOf = async (plan: PlantedPlan): Promise<readonly { id: string; revoked_at: Date | null }[]> =>
    (await pool.query<{ id: string; revoked_at: Date | null }>("SELECT id, revoked_at FROM configuration_view_tokens WHERE configuration_id = $1 ORDER BY created_at, id", [plan.id])).rows;
  const standingBy = async (token: string): Promise<unknown> => {
    const answer = await view(token);
    return answer.status === 200 ? PlanViewSchema.parse(dataOf(answer.body)).standing : answer.status;
  };

  describe("who may give them out", () => {
    it.each(PLAN_KIND_NAMES)("%s: every reader makes, lists and stops one or is refused, and the load says which beforehand", async (name) => {
      const plan = them.plan(name);
      for (const asker of PLAN_ASKER_NAMES) {
        const where = `${asker} at ${name}`;
        const headers = as(asker, plan);
        // One that is there already, whoever asks: a link nobody handed to them.
        const planted = randomUUID();
        await pool.query(
          "INSERT INTO configuration_view_tokens (id, configuration_id, token_prefix, token_hash, created_at, expires_at, outlives_claim) VALUES ($1, $2, 'abcdefgh', encode(sha256(convert_to($3, 'UTF8')), 'hex'), $4, $5, true)",
          [planted, plan.id, planted, new Date(clock), new Date(clock + HOUR_MS)],
        );
        const load = await ask("GET", `/plans/${plan.id}`, headers);
        const answers = { listed: await list(plan, headers), stopped: await stop(plan, planted, headers), made: await make(plan, headers), paper: await onPaper(plan, headers) };
        const mayShare = MAY_SHARE[name].includes(asker);
        if (load.status === 200) {
          expect((dataOf(load.body) as { access: { can: { share: boolean } } }).access.can.share, where).toBe(mayShare);
        }
        if (mayShare) {
          expect([answers.listed.status, answers.stopped.status, answers.made.status, answers.paper.status], where).toEqual([200, 204, 201, 200]);
          expect((dataOf(answers.listed.body) as { id: string }[]).map((one) => one.id), where).toEqual([planted]);
        } else {
          // Whoever the load refuses is told the same here, to the letter.
          const refusal = load.status === 200 ? { status: 403, body: NOT_YOURS } : { status: load.status, body: load.body };
          for (const answer of Object.values(answers)) {
            expect({ status: answer.status, body: answer.body, cacheControl: answer.cacheControl }, where).toEqual({ ...refusal, cacheControl: NO_STORE });
          }
          expect((await rowsOf(plan)).map(({ id, revoked_at }) => [id, revoked_at]), where).toEqual([[planted, null]]);
        }
        await pool.query("DELETE FROM configuration_view_tokens WHERE configuration_id = $1", [plan.id]);
      }
    }, 60_000);

    it("somebody whose sign-in has ended is told so, and nothing is made", async () => {
      const plan = await owners();
      const ended = { authorization: "Bearer not.a.token" };
      const load = await ask("GET", `/plans/${plan.id}`, ended);
      expect(load.status).toBe(401);
      for (const answer of [await make(plan, ended), await list(plan, ended), await stop(plan, randomUUID(), ended), await onPaper(plan, ended)]) {
        expect([answer.status, answer.body]).toEqual([401, load.body]);
      }
      expect(await rowsOf(plan)).toEqual([]);
    });

    it("what is no plan, no link and no request of this kind is refused before anybody is looked up", async () => {
      const plan = await owners();
      const headers = as("the owner", plan);
      const { id, token } = chosen();
      for (const [url, payload] of [
        ["/plans/not-an-id/links", { id, token }], [`/plans/${plan.id}/links`, {}], [`/plans/${plan.id}/links`, { id: "one", token }], [`/plans/${plan.id}/links`, { id }],
        // An address that could be guessed is none.
        [`/plans/${plan.id}/links`, { id, token: "short" }], [`/plans/${plan.id}/links`, { id, token, days: 365 }], [`/plans/${plan.id}/links/one/stop`, {}],
      ] as const) {
        expect((await ask("POST", url, headers, payload)).status, url).toBe(400);
      }
      expect([(await list({ ...plan, id: plan.code }, headers)).status, (await onPaper({ ...plan, id: plan.code }, headers)).status]).toEqual([400, 400]);
      expect(await rowsOf(plan)).toEqual([]);
    });
  });

  describe("what one shows", () => {
    it("the room, the plan's name and how it stands, and no other word of the plan, its people or its number", async () => {
      const plan = them.plan("a claimed plan, sent back");
      const link = await made(plan, as("the owner", plan));
      const page = await view(link.token);
      const paper = await server.inject({ method: "GET", url: `/public/plan-views/${link.token}/plan.pdf` });
      expect([page.status, paper.statusCode]).toEqual([200, 200]);
      const shown = PlanViewSchema.parse(dataOf(page.body));
      expect(shown).toMatchObject({ planName: PLAN_WORDS.name, roomName: "Grand Hall", standing: { kind: "organiser", approvedAt: null }, linkExpiresAt: link.expiresAt });
      expect(shown.objects).toHaveLength(2);
      expect(pdfPageTexts(paper.rawPayload).join("\n")).toContain("Drawn by the organiser; not approved by the venue.");
      const { name: _name, ...kept } = PLAN_WORDS;
      const never = [...Object.values(kept), plan.id, plan.code, plan.secret, them.readers.owner.id, them.readers.owner.email, them.readers.owner.name, "CANARYPICTURE", "changes_requested", "Table 1"];
      for (const word of never) {
        expect(page.text, word).not.toContain(word);
        expect(pdfPageTexts(paper.rawPayload).join("\n"), word).not.toContain(word);
      }
      // Its address stands in no list and in no line that the server writes.
      expect((await list(plan, as("the owner", plan))).text).not.toContain(link.token);
      expect(lines.join("\n")).not.toContain(link.token);
    });

    it("on paper it is what a link shows, with no other word, and the page is told which version it is and when that was saved", async () => {
      const plan = them.plan("a claimed plan, sent back");
      const headers = as("the owner", plan);
      const paper = await paperOf(plan, headers);
      expect(paper).toMatchObject({ name: "Grand Hall plan.pdf", revision: 7, savedAt: new Date(NOON - 3 * MINUTE_MS).toISOString(), timezone: "Europe/London" });
      for (const word of [PLAN_WORDS.name, "Grand Hall", "Drawn by the organiser; not approved by the venue.", "Last changed 21 December 2026, 11:57."]) expect(paper.text, word).toContain(word);
      const { name: _name, ...kept } = PLAN_WORDS;
      for (const word of [...Object.values(kept), plan.id, plan.code, plan.secret, them.readers.owner.id, them.readers.owner.email, them.readers.owner.name, "CANARYPICTURE", "changes_requested", "Table 1"]) {
        expect(paper.text, word).not.toContain(word);
      }
      // Whoever has a link reads the same page.
      const { token } = await made(plan, headers);
      const theirs = await server.inject({ method: "GET", url: `/public/plan-views/${token}/plan.pdf` });
      expect(pdfPageTexts(theirs.rawPayload).join("\n")).toBe(paper.text);
    });

    it("on paper a table has the number that whoever draws the plan reads on it, and no other word that stands there", async () => {
      const headers = { authorization: as("the owner", them.plan("a claimed plan"))["authorization"] ?? "" };
      /** What is written on the paper's plan itself, above the line that counts what stands there: from the left of the room to its right. */
      const written = async (plan: { readonly id: string }): Promise<readonly string[]> => {
        const { text, pdf } = await paperOf({ ...plan, code: "", secret: "" }, headers);
        const said = text.split("\n"), from = said.indexOf("PLAN · DRAWN TO SCALE FROM CATALOGUE SIZES"), to = said.findIndex((line) => / tables? · /u.test(line));
        expect([from > 0, to > from]).toEqual([true, true]);
        const places = [...(pdfPageContents(Buffer.from(pdf, "base64"))[0] ?? "").matchAll(/BT\n1 0 0 1 (-?[\d.]+) /gu)].map((line) => Number(line[1]));
        expect(places.length).toBe(said.length);
        // The pieces are drawn in no order that anybody is promised. Which number stands on which table is.
        return said.slice(from + 1, to).map((line, index) => ({ line, x: places[from + 1 + index] ?? NaN })).sort((a, b) => a.x - b.x).map(({ line }) => line);
      };
      const older = (tableLabel: string) => them.insertPlan({ ownerId: them.readers.owner.id, tableLabel });
      expect(await written(await older("Table 12"))).toEqual(["12"]);
      expect(await written(await older("CANARYLABEL Aunt Jean and the boys"))).toEqual([]);
      // In the new planner a table has its number by its place in the plan's own list, whatever anybody has called it, and wherever it stands.
      await withDocumentPlans(pool, async () => {
        const at = (x: number, more: { readonly label?: string; readonly assetDefinitionId?: string } = {}) => ({
          id: randomUUID(), assetDefinitionId: PLAN_TABLE, positionX: x, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, ...more,
        });
        const id = randomUUID();
        const stored = {
          schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME, rigidGroups: null, counts: { plannedGuests: null }, brief: null,
          room: { pieces: [at(6), at(-4, { assetDefinitionId: PLAN_CHAIR }), at(-6, { label: "CANARYLABEL Aunt Jean and the boys" }), at(0)], tableSets: null },
        } as const satisfies StoredPlanDocumentV1;
        await plantDocumentPlan(pool, { id, venueId: them.venueId, spaceId: them.hallId, ownerId: them.readers.owner.id, isPublicPreview: false, stored });
        expect(await written({ id })).toEqual(["2", "3", "1"]);
      });
    });

    it("on paper the plan stands as it was at one moment, and its version is that one, whatever is saved meanwhile", async () => {
      const plan = await owners();
      const headers = as("the owner", plan);
      const before = await paperOf(plan, headers);
      const saves = await pool.connect();
      let drawn: Promise<PlanPaper & { readonly text: string }>;
      try {
        await saves.query("BEGIN");
        await saves.query("LOCK TABLE placed_objects IN ACCESS EXCLUSIVE MODE");
        // The plan has been read, and its pieces are about to be.
        drawn = paperOf(plan, headers);
        await vi.waitFor(async () => {
          const { rows } = await pool.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%placed_objects%'");
          expect(rows.length).toBeGreaterThan(0);
        }, { timeout: 5_000, interval: 25 });
        await saves.query("DELETE FROM placed_objects WHERE configuration_id = $1", [plan.id]);
        await saves.query("UPDATE configurations SET revision = 8 WHERE id = $1", [plan.id]);
      } finally {
        await saves.query("COMMIT");
        saves.release();
      }
      const during = await drawn;
      expect([during.revision, during.text]).toEqual([7, before.text]);
      const after = await paperOf(plan, headers);
      expect([after.revision, after.text.includes("No furniture placed yet.")]).toEqual([8, true]);
    });

    it("says how the plan stands now: the organiser's, approved and on which day, put away, given up to the venue", async () => {
      const plan = await owners();
      const { token } = await made(plan, as("the owner", plan));
      const set = (columns: string, ...values: readonly unknown[]) => pool.query(`UPDATE configurations SET ${columns} WHERE id = $1`, [plan.id, ...values]);
      expect(await standingBy(token)).toEqual({ kind: "organiser", approvedAt: null });
      for (const review of ["submitted", "under_review", "changes_requested", "rejected", "withdrawn"]) {
        await set("review_status = $2", review);
        // A link's reader learns nothing of what passes between the two.
        expect(await standingBy(token), review).toEqual({ kind: "organiser", approvedAt: null });
      }
      await set("review_status = 'approved', approved_at = $2, approved_by = $3", new Date(NOON), them.readers.staff.id);
      expect(await standingBy(token)).toEqual({ kind: "approved", approvedAt: new Date(NOON).toISOString() });
      await set("review_status = 'archived'");
      expect(await standingBy(token)).toEqual({ kind: "put-away", approvedAt: null });
      await set("review_status = 'draft', user_id = null");
      expect(await standingBy(token)).toEqual({ kind: "venue", approvedAt: null });
      // One that somebody of the venue's own drew under their account is the venue's too; another venue's person is an organiser here.
      await set("user_id = $2", them.readers.staff.id);
      expect(await standingBy(token)).toEqual({ kind: "venue", approvedAt: null });
      await set("user_id = $2", them.readers.otherStaff.id);
      expect(await standingBy(token)).toEqual({ kind: "organiser", approvedAt: null });
    });

    it("when it was last changed is when it was last saved: nothing of a review moves it", async () => {
      const plan = await owners();
      const { token } = await made(plan, as("the owner", plan));
      const saved = new Date(NOON - 5 * HOUR_MS);
      await pool.query("INSERT INTO plan_documents (configuration_id, schema, document, content_digest, updated_at) VALUES ($1, 'plan-document.v1', '{}', $2, $3)", [plan.id, "a".repeat(64), saved]);
      await pool.query("UPDATE configurations SET plan_format = 2, review_status = 'changes_requested', updated_at = $2 WHERE id = $1", [plan.id, new Date(clock)]);
      try {
        expect(PlanViewSchema.parse(dataOf((await view(token)).body)).lastChangedAt).toBe(saved.toISOString());
      } finally {
        // Such a document is not this plan's: suites that share the database hold every plan in it to its document.
        await pool.query("UPDATE configurations SET plan_format = 1 WHERE id = $1", [plan.id]);
        await pool.query("DELETE FROM plan_documents WHERE configuration_id = $1", [plan.id]);
      }
    });

    it("a plan that is saved to an account while an old link is being opened is not shown once more by it as somebody's", async () => {
      const plan = await them.insertPlan({ preview: true });
      const old = IssuedPlanViewLinkSchema.parse(dataOf((await ask("POST", `/public/configurations/${plan.id}/view-tokens`, {})).body));
      const holds = await pool.connect();
      let opened: Promise<unknown>;
      try {
        // The link has been read, and its plan is about to be.
        await holds.query("BEGIN");
        await holds.query("LOCK TABLE plan_documents IN ACCESS EXCLUSIVE MODE");
        opened = standingBy(old.token);
        await vi.waitFor(async () => {
          const { rows } = await pool.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%plan_documents%'");
          expect(rows.length).toBeGreaterThan(0);
        }, { timeout: 5_000, interval: 25 });
        await pool.query("UPDATE configurations SET user_id = $2, is_public_preview = false, visibility = 'private' WHERE id = $1", [plan.id, them.readers.owner.id]);
      } finally {
        await holds.query("COMMIT");
        holds.release();
      }
      // As it was when the link was read, and from then on not at all.
      expect([await opened, await standingBy(old.token)]).toEqual([{ kind: "visitor", approvedAt: null }, 404]);
    });

    it("beside a visitor's plan each list says which links go on once it is saved to an account, and which do not", async () => {
      const plan = await them.insertPlan({ preview: true });
      const old = IssuedPlanViewLinkSchema.parse(dataOf((await ask("POST", `/public/configurations/${plan.id}/view-tokens`, {})).body));
      const link = await made(plan, as("its maker", plan));
      expect([old.outlivesClaim, link.outlivesClaim]).toEqual([false, true]);
      for (const read of [await list(plan, as("its maker", plan)), await ask("GET", `/public/configurations/${plan.id}/view-tokens`, {})]) {
        const said = (dataOf(read.body) as unknown[]).map((one) => PlanViewLinkSchema.strict().parse(one));
        expect(new Map(said.map((one) => [one.id, one.outlivesClaim]))).toEqual(new Map([[old.id, false], [link.id, true]]));
      }
    });

    it("a visitor's link goes on when they keep the plan: as theirs from then on, and theirs alone to stop", async () => {
      const plan = await them.insertPlan({ preview: true });
      const link = await made(plan, as("its maker", plan));
      expect(await standingBy(link.token)).toEqual({ kind: "visitor", approvedAt: null });
      await pool.query("UPDATE configurations SET user_id = $2, is_public_preview = false, visibility = 'private' WHERE id = $1", [plan.id, them.readers.owner.id]);
      expect(await standingBy(link.token)).toEqual({ kind: "organiser", approvedAt: null });
      expect((dataOf((await list(plan, as("the owner", plan))).body) as unknown[]).map((one) => PlanViewLinkSchema.strict().parse(one).id)).toEqual([link.id]);
      // The browser that made it has a secret of a plan that is somebody's now.
      expect((await stop(plan, link.id, as("its maker", plan))).status).toBe(404);
      expect((await stop(plan, link.id, as("the owner", plan))).status).toBe(204);
      expect(await standingBy(link.token)).toBe(404);
    });

    it("a link of the public route ends when the plan is kept, as its page said, and stays ended: the owner is shown none, and none counts", async () => {
      const plan = await them.insertPlan({ preview: true });
      const given = await Promise.all(Array.from({ length: PLAN_VIEW_LINK_LIMIT }, () => ask("POST", `/public/configurations/${plan.id}/view-tokens`, {})));
      const old = given.map((one) => IssuedPlanViewLinkSchema.parse(dataOf(one.body)));
      const stands = () => Promise.all(old.map(({ token }) => standingBy(token)));
      expect(new Set((await stands()).map((one) => JSON.stringify(one)))).toEqual(new Set([JSON.stringify({ kind: "visitor", approvedAt: null })]));
      // While it is nobody's its maker sees them, and they fill the plan's places.
      expect(dataOf((await list(plan, as("its maker", plan))).body)).toHaveLength(PLAN_VIEW_LINK_LIMIT);
      expect((await make(plan, as("its maker", plan))).status).toBe(409);
      await pool.query("UPDATE configurations SET user_id = $2, is_public_preview = false, visibility = 'private' WHERE id = $1", [plan.id, them.readers.owner.id]);
      const headers = as("the owner", plan);
      expect([await stands(), dataOf((await list(plan, headers)).body)]).toEqual([old.map(() => 404), []]);
      const theirs = await made(plan, headers);
      expect([await stands(), await standingBy(theirs.token)]).toEqual([old.map(() => 404), { kind: "organiser", approvedAt: null }]);
      // Nor does an old one come back by being asked for as the owner's own, or when the venue has the plan.
      const [{ id, token } = chosen()] = old;
      expect((await make(plan, headers, { id, token })).status).toBe(409);
      await pool.query("UPDATE configurations SET user_id = null WHERE id = $1", [plan.id]);
      expect([await stands(), dataOf((await list(plan, as("the venue's staff", plan))).body)]).toEqual([old.map(() => 404), [expect.objectContaining({ id: theirs.id })]]);
    });
  });

  describe("making one", () => {
    it("asked again because the answer was lost, or by a request that got here late, it is the one link with the one address", async () => {
      const plan = await owners();
      const headers = as("the owner", plan);
      const link = chosen();
      const lost = await made(plan, headers, link);
      later(3 * 24 * HOUR_MS);
      expect(await made(plan, headers, { ...link, id: link.id.toUpperCase() })).toEqual(lost);
      expect(await standingBy(link.token)).toEqual({ kind: "organiser", approvedAt: null });
      expect(await rowsOf(plan)).toHaveLength(1);
      // Stopped, it stays stopped, whatever arrives after that.
      await stop(plan, link.id, headers);
      const tooLate = await make(plan, headers, link);
      expect([tooLate.status, (tooLate.body as { code: string }).code, await standingBy(link.token)]).toEqual([409, "PLAN_LINK_ID_TAKEN", 404]);
      // Nor does one whose day has come.
      const other = chosen();
      const ended = await made(plan, headers, other);
      later(Date.parse(ended.expiresAt) - clock);
      const past = await make(plan, headers, other);
      expect([past.status, (past.body as { code: string }).code, await standingBy(other.token)]).toEqual([409, "PLAN_LINK_ID_TAKEN", 404]);
    });

    it("nothing changes the address of a link that is there: another address under its id, its address under another id, and either for another plan", async () => {
      const [plan, other] = [await owners(), await owners()];
      const headers = as("the owner", plan);
      const link = await made(plan, headers);
      const { id, token } = chosen();
      for (const [where, asked] of [[plan, { id: link.id, token }], [plan, { id, token: link.token }], [other, { id: link.id, token: link.token }], [other, { id: link.id, token }], [other, { id, token: link.token }]] as const) {
        const refused = await make(where, headers, asked);
        expect([refused.status, (refused.body as { code: string }).code]).toEqual([409, "PLAN_LINK_ID_TAKEN"]);
      }
      expect([await standingBy(link.token), await standingBy(token)]).toEqual([{ kind: "organiser", approvedAt: null }, 404]);
      expect([(await rowsOf(plan)).length, (await rowsOf(other)).length]).toEqual([1, 0]);
    });

    it("pressed many times at once, a plan has no more than the most it may have, and one id makes one", async () => {
      const plan = await owners();
      const headers = as("the owner", plan);
      const link = chosen();
      const twice = await Promise.all([make(plan, headers, link), make(plan, headers, link)]);
      expect(twice.map((one) => one.status)).toEqual([201, 201]);
      expect(await rowsOf(plan)).toHaveLength(1);
      expect((await view(link.token)).status).toBe(200);
      const answers = await Promise.all(Array.from({ length: PLAN_VIEW_LINK_LIMIT + 3 }, () => make(plan, headers)));
      expect(answers.filter((one) => one.status === 201)).toHaveLength(PLAN_VIEW_LINK_LIMIT - 1);
      const refused = answers.filter((one) => one.status !== 201);
      expect(refused.map((one) => [one.status, (one.body as { code: string }).code])).toEqual(Array.from({ length: 4 }, () => [409, "VIEW_LINK_LIMIT"]));
      // One stopped, and there is room for one.
      await stop(plan, link.id, headers);
      await made(plan, headers);
      expect((await make(plan, headers)).status).toBe(409);
    });

    it("a plan that is saved to somebody else's account while its maker presses is not shared by the press", async () => {
      const plan = await them.insertPlan({ preview: true });
      const holds = await pool.connect();
      try {
        await holds.query("BEGIN");
        await holds.query("UPDATE configurations SET user_id = $2, is_public_preview = false WHERE id = $1", [plan.id, them.readers.owner.id]);
        const pressed = make(plan, as("its maker", plan));
        await vi.waitFor(async () => {
          const { rows } = await pool.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%configurations%'");
          expect(rows.length).toBeGreaterThan(0);
        }, { timeout: 5_000, interval: 25 });
        await holds.query("COMMIT");
        expect((await pressed).status).toBe(404);
      } finally {
        holds.release();
      }
      expect(await rowsOf(plan)).toEqual([]);
    });

    it.each([
      ["whose account is deleted", "UPDATE users SET clerk_id = NULL WHERE id = $1", 404, "PLAN_NOT_FOUND"],
      ["who is taken off the venue's team", "UPDATE users SET role = 'client', venue_id = NULL WHERE id = $1", 403, "PLAN_NOT_YOURS"],
    ] as const)("somebody %s while they press makes none, though they were let in when the request began", async (_, leaves, status, code) => {
      const plan = await them.insertPlan({ ownerId: null });
      const person = await somebody("staff", them.venueId);
      const holds = await pool.connect();
      try {
        await holds.query("BEGIN");
        await holds.query(leaves, [person.id]);
        const pressed = make(plan, headersOf(person));
        await vi.waitFor(async () => {
          const { rows } = await pool.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%users%'");
          expect(rows.length).toBeGreaterThan(0);
        }, { timeout: 5_000, interval: 25 });
        await holds.query("COMMIT");
        const answer = await pressed;
        expect([answer.status, (answer.body as { code: string }).code]).toEqual([status, code]);
      } finally {
        holds.release();
      }
      expect(await rowsOf(plan)).toEqual([]);
    });

    it("a room that is out of use, or a plan that is removed, gives no link, and one given before shows nothing", async () => {
      const spaceId = randomUUID();
      await db.insert(schema.spaces).values({ id: spaceId, venueId: them.venueId, name: "TEST ONLY old room", slug: spaceId, widthM: "10", lengthM: "10", heightM: "4", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] });
      const plan = await them.insertPlan({ ownerId: them.readers.owner.id, spaceId });
      const headers = as("the owner", plan);
      const link = await made(plan, headers);
      await pool.query("UPDATE spaces SET deleted_at = $2 WHERE id = $1", [spaceId, new Date(clock)]);
      const refused = await make(plan, headers);
      expect([refused.status, (refused.body as { code: string }).code, await standingBy(link.token)], refused.text).toEqual([409, "PLAN_ROOM_NOT_IN_USE", 404]);
      const noPaper = await onPaper(plan, headers);
      expect([noPaper.status, noPaper.body], noPaper.text).toEqual([409, refused.body]);
      // The list says so beside the links: they are there, can be stopped, and open nothing for now.
      expect((await list(plan, headers)).body).toEqual({ data: [expect.objectContaining({ id: link.id })], roomInUse: false });
      expect(await makePlanLink(db, plan.id, chosen(), { user: null, claimSecret: plan.secret })).toMatchObject({ kind: "not-found" });
      await pool.query("UPDATE spaces SET deleted_at = null WHERE id = $1", [spaceId]);
      expect(await standingBy(link.token)).toEqual({ kind: "organiser", approvedAt: null });
      expect((await list(plan, headers)).body).toEqual({ data: [expect.objectContaining({ id: link.id })], roomInUse: true });
      // So it is with a venue that has gone.
      await pool.query("UPDATE venues SET deleted_at = $2 WHERE id = $1", [them.venueId, new Date(clock)]);
      try {
        expect([(await make(plan, headers)).status, await standingBy(link.token), (await list(plan, headers)).body]).toEqual([409, 404, expect.objectContaining({ roomInUse: false })]);
      } finally {
        await pool.query("UPDATE venues SET deleted_at = NULL WHERE id = $1", [them.venueId]);
      }
      await pool.query("UPDATE configurations SET deleted_at = $2 WHERE id = $1", [plan.id, new Date(clock)]);
      expect([(await make(plan, headers)).status, await standingBy(link.token)]).toEqual([404, 404]);
      expect(await rowsOf(plan)).toHaveLength(1);
    });
  });

  describe("when they stop", () => {
    it("by a press, once and for good: the first time stands, and another plan's id stops nothing", async () => {
      const [plan, other] = [await owners(), await owners()];
      const headers = as("the owner", plan);
      const link = await made(plan, headers);
      const elsewhere = await stop(other, link.id, headers);
      expect([elsewhere.status, (elsewhere.body as { code: string }).code]).toEqual([404, "PLAN_LINK_NOT_FOUND"]);
      expect((await rowsOf(plan))[0]?.revoked_at).toBeNull();
      const first = clock;
      expect((await stop(plan, link.id, headers)).status).toBe(204);
      later(MINUTE_MS);
      expect((await stop(plan, link.id, headers)).status).toBe(204);
      expect((await rowsOf(plan))[0]?.revoked_at?.toISOString()).toBe(new Date(first).toISOString());
      expect((await list(plan, headers)).body).toEqual({ data: [], roomInUse: true });
    });

    it("by themselves on their day", async () => {
      const plan = await owners();
      const link = await made(plan, as("the owner", plan));
      later(Date.parse(link.expiresAt) - clock - 1_000);
      expect(await standingBy(link.token)).toEqual({ kind: "organiser", approvedAt: null });
      later(1_000);
      expect([await standingBy(link.token), (await list(plan, as("the owner", plan))).body]).toEqual([404, { data: [], roomInUse: true }]);
    });

    /** A person with an account and two plans with a link each, at two venues. */
    async function somebodyWithLinks(role: string, venueId: string | null): Promise<{ person: Somebody; tokens: readonly string[]; plans: readonly PlantedPlan[] }> {
      const person = await somebody(role, venueId);
      const { id } = person;
      const away = randomUUID();
      await db.insert(schema.spaces).values({ id: away, venueId: them.otherVenueId, name: "TEST ONLY room", slug: away, widthM: "10", lengthM: "10", heightM: "4", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] });
      const plans = [await them.insertPlan({ ownerId: id }), await them.insertPlan({ ownerId: id, venueId: them.otherVenueId, spaceId: away })];
      const headers = headersOf(person);
      return { person, plans, tokens: [(await made(plans[0] as PlantedPlan, headers)).token, (await made(plans[1] as PlantedPlan, headers)).token] };
    }

    it("when a customer's account is deleted: nobody would be left to stop them, and nobody else's stop", async () => {
      const { person, tokens } = await somebodyWithLinks("client", null);
      const bystander = await owners();
      const theirs = await made(bystander, as("the owner", bystander));
      await databasePersistence(db).unlinkUser(person.clerkId, new Date(clock));
      expect([await standingBy(tokens[0] ?? ""), await standingBy(tokens[1] ?? ""), await standingBy(theirs.token)]).toEqual([404, 404, { kind: "organiser", approvedAt: null }]);
    });

    it.each(["leaves the venue's team", "has their account deleted"] as const)("when somebody of the team %s: the links that they made to the venue's own plans, and no colleague's", async (how) => {
      const plan = await them.insertPlan({ ownerId: null });
      const person = await somebody("staff", them.venueId);
      const [theirs, colleagues] = [await made(plan, headersOf(person)), await made(plan, as("the venue's manager", plan))];
      const makers = await pool.query("SELECT id, made_by FROM configuration_view_tokens WHERE configuration_id = $1", [plan.id]);
      expect(new Map(makers.rows.map((row: { id: string; made_by: string | null }) => [row.id, row.made_by]))).toEqual(new Map([[theirs.id, person.id], [colleagues.id, them.readers.manager.id]]));
      if (how === "leaves the venue's team") {
        expect((await removeVenueTeamMember(db, { venueId: them.venueId, userId: person.id, actorUserId: them.readers.admin.id }, new Date(clock))).kind).toBe("removed");
      } else await databasePersistence(db).unlinkUser(person.clerkId, new Date(clock));
      expect([await standingBy(theirs.token), await standingBy(colleagues.token)]).toEqual([404, { kind: "venue", approvedAt: null }]);
    });

    it("who made a link is kept for the venue's own plans alone: any other says whose it is", async () => {
      const [preview, owned] = [await them.insertPlan({ preview: true }), await owners()];
      await made(preview, as("its maker", preview));
      await made(owned, as("the owner", owned));
      const { rows } = await pool.query("SELECT made_by FROM configuration_view_tokens WHERE configuration_id = ANY($1)", [[preview.id, owned.id]]);
      expect(rows).toEqual([{ made_by: null }, { made_by: null }]);
    });

    it("when a member of staff leaves the venue's team: at that venue only, whose plans they become", async () => {
      const { person, tokens, plans } = await somebodyWithLinks("staff", them.venueId);
      const removed = await removeVenueTeamMember(db, { venueId: them.venueId, userId: person.id, actorUserId: them.readers.admin.id }, new Date(clock));
      expect(removed.kind).toBe("removed");
      expect([await standingBy(tokens[0] ?? ""), await standingBy(tokens[1] ?? "")]).toEqual([404, { kind: "organiser", approvedAt: null }]);
      // The venue's own from now on, to share anew.
      await made(plans[0] as PlantedPlan, as("the venue's manager", plans[0] as PlantedPlan));
    });
  });
});
