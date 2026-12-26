import { randomUUID } from "node:crypto";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { PLAN_CLAIM_SECRET_HEADER } from "../services/configuration-claim-secrets.js";
import { GuestSaveBudget } from "../services/guest-save-budget.js";
import { withDocumentPlans } from "./helpers/document-plan.js";
import { disposablePlatformDatabase, serverOn } from "./helpers/plan-readers.js";

// ---------------------------------------------------------------------------
// What the older routes answer with a plan's own row (T-926).
//
// Eight answers send the whole row of a plan: the venue's list, a plan read,
// made, changed and claimed with an account, and one made, read and given its
// picture without. The row has three columns more than it had (how the plan is
// kept, and two counts of removals), which are the API's own business: these
// answers go on sending what they sent, key for key and in the same order.
// Anyone holding a plan's link reads the public ones, and a page loaded before
// this release reads them all.
//
// Everything is asked of the whole API on the migrated database, and nothing
// here is imported that this release brought: the hosted checks run the same
// cases against the code before it.
//
// Opt-in, disposable PostgreSQL only. .env is never consulted.
// ---------------------------------------------------------------------------

const target = disposablePlatformDatabase("The older routes' answer tests");

/** A plan's row as these routes sent it before the three columns, in the order it is sent. */
const PLAN_KEYS = [
  "id", "spaceId", "venueId", "userId", "name", "state", "reviewStatus", "submittedAt", "approvedAt", "approvedBy", "reviewNote", "layoutStyle",
  "isPublicPreview", "guestCount", "isTemplate", "visibility", "revision", "thumbnailUrl", "lightmapUrl", "metadata", "slug", "shortCode",
  "publishedAt", "createdAt", "updatedAt", "deletedAt",
];
const PICTURE = "data:image/png;base64,iVBORw0KGgo=";
const TOO_MANY = "{\"error\":\"Too many requests — please slow down.\",\"code\":\"RATE_LIMITED\"}";

describe.skipIf(target === undefined)("the older routes' answers of a plan's row, on migrated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const venueId = randomUUID();
  const spaceId = randomUUID();
  const chairId = randomUUID();
  const ownerId = randomUUID();
  const owner: JwtUser = { id: ownerId, email: `${ownerId}@answers.invalid`, name: "TEST ONLY answers owner", role: "planner", platformRole: "none", venueId: null };
  const signedIn = { authorization: `Bearer ${JSON.stringify(owner)}` };

  type Row = Readonly<Record<string, unknown>>;
  const dataOf = (answer: LightMyRequestResponse, status: number): Row => {
    expect(answer.statusCode, answer.body).toBe(status);
    const body = answer.json<{ data: Row }>();
    expect(Object.keys(body)).toEqual(["data"]);
    return body.data;
  };
  /** A visitor's plan and the secret its browser was given. */
  const makePublic = async (remoteAddress: string): Promise<{ readonly answer: LightMyRequestResponse; readonly plan: Row }> => {
    const answer = await server.inject({ method: "POST", url: "/public/configurations", remoteAddress, payload: { spaceId, name: "TEST ONLY visitor's plan" } });
    return { answer, plan: dataOf(answer, 201) };
  };

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `older_routes_answers_${randomUUID()}`, max: 2 });
    const db = drizzle(pool, { schema });
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY answers venue", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    await db.insert(schema.users).values(owner);
    await db.insert(schema.assetDefinitions).values({ id: chairId, name: "TEST ONLY chair", category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" });
    server = await serverOn(target, () => undefined);
  }, 180_000);
  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  it("with an account: a plan made, listed, read and changed is answered with the keys it had", async () => {
    const made = dataOf(await server.inject({
      method: "POST", url: "/configurations", headers: signedIn,
      payload: { spaceId, venueId, name: "TEST ONLY made plan", layoutStyle: "dinner-rounds", guestCount: 48 },
    }), 201);
    expect(Object.keys(made)).toEqual(PLAN_KEYS);
    // Nothing else of the answer moved either: every value is the row's own.
    expect(made).toEqual({
      id: made["id"], spaceId, venueId, userId: ownerId, name: "TEST ONLY made plan", state: "draft", reviewStatus: "draft", submittedAt: null, approvedAt: null,
      approvedBy: null, reviewNote: null, layoutStyle: "dinner-rounds", isPublicPreview: false, guestCount: 48, isTemplate: false, visibility: "private", revision: 1,
      thumbnailUrl: null, lightmapUrl: null, metadata: null, slug: null, shortCode: null, publishedAt: null, createdAt: made["createdAt"], updatedAt: made["updatedAt"], deletedAt: null,
    });
    const planId = String(made["id"]);

    const listed = await server.inject({ method: "GET", url: "/configurations", headers: signedIn });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json<unknown>()).toEqual({ data: [made], meta: { total: 1, limit: 20, offset: 0 } });
    expect(listed.json<{ data: Row[] }>().data.map((row) => Object.keys(row))).toEqual([PLAN_KEYS]);

    const read = await server.inject({ method: "GET", url: `/configurations/${planId}`, headers: signedIn });
    expect(Object.keys(dataOf(read, 200))).toEqual([...PLAN_KEYS, "objects"]);
    expect(dataOf(read, 200)).toEqual({ ...made, objects: [] });
    expect(read.headers["etag"]).toBe("\"configuration:1\"");

    const changed = dataOf(await server.inject({ method: "PATCH", url: `/configurations/${planId}`, headers: signedIn, payload: { name: "TEST ONLY changed plan", guestCount: 60 } }), 200);
    expect(Object.keys(changed)).toEqual(PLAN_KEYS);
    expect(changed).toEqual({ ...made, name: "TEST ONLY changed plan", guestCount: 60, updatedAt: changed["updatedAt"] });
  });

  it("a plan saved in Studio says to every reader of its row that it opens there, and nothing of how it is kept", async () => {
    await withDocumentPlans(pool, async () => {
      const made = dataOf(await server.inject({ method: "POST", url: "/configurations", headers: signedIn, payload: { spaceId, venueId, name: "TEST ONLY Studio plan", layoutStyle: "dinner-rounds" } }), 201);
      const { plan } = await makePublic("203.0.113.63");
      const [own, open] = [String(made["id"]), String(plan["id"])];
      await pool.query("UPDATE configurations SET plan_format = 2 WHERE id = ANY($1::uuid[])", [[own, open]]);

      const read = dataOf(await server.inject({ method: "GET", url: `/configurations/${own}`, headers: signedIn }), 200);
      expect(Object.keys(read)).toEqual([...PLAN_KEYS, "openIn", "objects"]);
      expect(read).toEqual({ ...made, openIn: "studio", objects: [] });
      const byLink = dataOf(await server.inject({ method: "GET", url: `/public/configurations/${open}` }), 200);
      expect(Object.keys(byLink)).toEqual([...PLAN_KEYS, "openIn", "objects", "notesIncluded"]);
      expect(byLink["openIn"]).toBe("studio");
      const listed = await server.inject({ method: "GET", url: "/configurations", headers: signedIn });
      expect(listed.json<{ data: Row[] }>().data.find((row) => row["id"] === own)).toEqual({ ...made, openIn: "studio" });
    });
  });

  it("without an account: a plan made, given its picture, read and then claimed is answered with the keys it had", async () => {
    const { answer, plan } = await makePublic("203.0.113.61");
    // The whole body, in the order it is sent. What differs from run to run is read from the answer itself.
    const [id, shortCode, claimSecret] = [String(plan["id"]), String(plan["shortCode"]), String(plan["claimSecret"])];
    const [createdAt, updatedAt] = [String(plan["createdAt"]), String(plan["updatedAt"])];
    expect(answer.body).toBe(`{"data":{"id":"${id}","spaceId":"${spaceId}","venueId":"${venueId}","userId":null,"name":"TEST ONLY visitor's plan","state":"draft",`
      + "\"reviewStatus\":\"draft\",\"submittedAt\":null,\"approvedAt\":null,\"approvedBy\":null,\"reviewNote\":null,\"layoutStyle\":\"custom\",\"isPublicPreview\":true,"
      + "\"guestCount\":0,\"isTemplate\":false,\"visibility\":\"public\",\"revision\":1,\"thumbnailUrl\":null,\"lightmapUrl\":null,\"metadata\":null,\"slug\":null,"
      + `"shortCode":"${shortCode}","publishedAt":null,"createdAt":"${createdAt}","updatedAt":"${updatedAt}","deletedAt":null,"claimSecret":"${claimSecret}","notesIncluded":true}}`);
    expect(answer.headers["etag"]).toBe("\"configuration:1\"");
    expect(Object.keys(plan)).toEqual([...PLAN_KEYS, "claimSecret", "notesIncluded"]);
    // What the venue wrote on it, which only the browser that made the plan reads again.
    await pool.query("UPDATE configurations SET review_note = 'TEST ONLY note', metadata = '{\"instructions\":{}}'::jsonb WHERE id = $1", [id]);

    for (const [headers, venuesOwn] of [
      [{ [PLAN_CLAIM_SECRET_HEADER]: claimSecret }, { reviewNote: "TEST ONLY note", metadata: { instructions: {} } }],
      [{}, { reviewNote: null, metadata: null }],
    ] as const) {
      const madeHere = PLAN_CLAIM_SECRET_HEADER in headers;
      const pictured = dataOf(await server.inject({ method: "POST", url: `/public/configurations/${id}/thumbnail`, headers, payload: { thumbnailUrl: PICTURE } }), 200);
      expect(Object.keys(pictured)).toEqual(PLAN_KEYS);
      expect(pictured).toMatchObject({ id, thumbnailUrl: PICTURE, ...venuesOwn });
      const read = dataOf(await server.inject({ method: "GET", url: `/public/configurations/${id}`, headers }), 200);
      expect(Object.keys(read)).toEqual([...PLAN_KEYS, "objects", "notesIncluded"]);
      expect(read).toEqual({ ...pictured, objects: [], notesIncluded: madeHere });
    }

    const claimed = dataOf(await server.inject({ method: "POST", url: `/configurations/${id}/claim`, headers: signedIn, payload: { claimSecret } }), 200);
    expect(Object.keys(claimed)).toEqual(PLAN_KEYS);
    expect(claimed).toMatchObject({ id, userId: ownerId, isPublicPreview: false, visibility: "private", revision: 1, shortCode, thumbnailUrl: PICTURE });
  });

  it("the public create and the public batch refuse a wrong or a too frequent request in the words they had", async () => {
    // Wrong: the request's own fault, field by field.
    const nowhere = await server.inject({ method: "POST", url: "/public/configurations", remoteAddress: "203.0.113.62", payload: {} });
    expect([nowhere.statusCode, nowhere.body]).toEqual([400, "{\"error\":\"Validation failed\",\"code\":\"VALIDATION_ERROR\",\"details\":[{\"expected\":\"string\",\"code\":\"invalid_type\","
      + "\"path\":[\"spaceId\"],\"message\":\"Invalid input: expected string, received undefined\"}]}"]);
    const { plan } = await makePublic("203.0.113.62");
    const batch = (payload: object) => server.inject({ method: "POST", url: `/public/configurations/${String(plan["id"])}/objects/batch`, remoteAddress: "203.0.113.62", payload });
    const unsaid = await batch({ objects: [] });
    expect([unsaid.statusCode, unsaid.body]).toEqual([400, "{\"error\":\"Validation failed\",\"code\":\"VALIDATION_ERROR\",\"details\":[{\"expected\":\"number\",\"code\":\"invalid_type\","
      + "\"path\":[\"expectedRevision\"],\"message\":\"Invalid input: expected number, received undefined\"}]}"]);

    // Too much: an address that has stored all it may for now.
    const objects = [{ assetDefinitionId: chairId, positionX: 1, positionY: 0, positionZ: 1, sortOrder: 0 }];
    const charge = vi.spyOn(GuestSaveBudget.prototype, "charge").mockReturnValueOnce({ ok: false, retryAfterSeconds: 7 });
    const spent = await batch({ expectedRevision: 1, objects });
    expect([spent.statusCode, spent.body, spent.headers["retry-after"]]).toEqual([429, TOO_MANY, "7"]);
    charge.mockRestore();
    // The same save, once it may: nothing of the refused one was kept.
    const saved = dataOf(await batch({ expectedRevision: 1, objects }), 200);
    expect(Object.keys(saved)).toEqual(["objects", "revision"]);
    expect(saved["revision"]).toBe(2);

    // Too often: the sixty-first request of an hour, the two above counted among them, the one refused as wrong too.
    let last = nowhere;
    for (let asked = 3; asked <= 61; asked += 1) last = await server.inject({ method: "POST", url: "/public/configurations", remoteAddress: "203.0.113.62", payload: {} });
    expect([last.statusCode, last.body]).toEqual([429, TOO_MANY]);
  });
});
