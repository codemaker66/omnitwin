import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import {
  PLAN_DOCUMENT_LIMITS,
  PLAN_LOAD_REFUSAL_CODES,
  PlanLoadResponseSchema,
  planDocumentDigest,
  readPlanLoadResponse,
  withNotesWithheld,
  type ConfigurationReviewStatus,
  type PlanClass,
  type PlanDecision,
  type PlanDocumentV1,
  type PlanEnvelopeV1,
  type PlanPiece,
  type PlanReader,
  type PlanRow,
  type PlanViewReason,
} from "@omnitwin/types";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { PLAN_ROWS_WRITER_SETTING } from "../lib/plan-rows-guard.js";
import { hashClaimSecret } from "../services/configuration-claim-secrets.js";
import { releaseOwnedWork } from "../services/offboarding.js";
import { plantDocumentPlan, withDocumentPlans } from "./helpers/document-plan.js";
import { composeSend, sendPlan, sentAnswer, withSendingOpen } from "./helpers/plan-sending.js";
import { STORED_CARRIED, STORED_EVENT, STORED_PLAN_NAMES, STORED_USE, storedPlan, type StoredPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// Opening a plan with one read: GET /plans/:ref (T-925).
//
// A wrong answer here shows somebody else's plan or hides a person's own, so
// every kind of reader is run against every kind of plan, through the whole
// app on the migrated database, and each answer is held to two things: what it
// must be, written down below, and what today's routes tell the same caller of
// the same plan. Nobody may be told more than today, and nobody who can open a
// plan today may be refused it, with one exception made on purpose: a sign-in
// that is sent and does not stand is refused here at every plan, a public
// preview too, which today's public read opens without looking at it.
//
// A plan kept as one document is opened too, planted as its writer would leave
// it: no release before the one that saves them can hold one.
//
// Opt-in, disposable PostgreSQL only. The server it builds is pointed at the
// validated URL in-process; .env is never consulted.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  // 55477 is the platform gate's cluster; 55476 the other hosted checks'.
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || !["55476", "55477"].includes(parsed.port)
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Plan load tests require the explicit disposable platform database");
  }
}

// The sign-in library stands in for a configured one: a token this suite names
// is verified to the claims beside it, and any other is refused.
const TOKENS = vi.hoisted(() => new Map<string, Record<string, unknown>>());
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: (token: string) => {
    const claims = TOKENS.get(token);
    return claims === undefined ? Promise.reject(new Error("not a token of this suite")) : Promise.resolve(claims);
  },
  createClerkClient: () => ({ users: { getUser: () => Promise.reject(Object.assign(new Error("no such user"), { status: 404 })) } }),
}));

const MINUTE_MS = 60_000;
const NOON = Date.UTC(2026, 11, 19, 12, 0, 0);

const TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
const HALL_OUTLINE = [{ x: -10.57, y: -5.295 }, { x: 10.57, y: -5.295 }, { x: 10.57, y: 5.295 }, { x: -10.57, y: 5.295 }];

// Words that must be in no answer they are not meant for, each found nowhere else.
const NOTE = "CANARYNOTE nut allergy, seat by the door";
const LONG_NOTE = `CANARYLONGNOTE ${"an invented note that runs on ".repeat(20)}`;
const LABEL = "CANARYLABEL Top table";
const CENTREPIECE = "CANARYCENTREPIECE low winter greens";
const REVIEW_NOTE = "CANARYREVIEW move the bar off the fire exit";
/** When each planted plan last went to the venue, whatever state it is in: nothing takes that off a plan's row again. */
const SENT_AT = "2026-12-18T14:32:05.678Z";
const INSTRUCTIONS = "CANARYINSTRUCTIONS two wheelchair users at the top table";
const CARRIED = "CANARYCARRIED another service's word";
const UNFIT = `CANARYUNFIT${"x".repeat(80)}`;
const PICTURE = "data:image/png;base64,CANARYPICTURE";
/** Each plan's own claim secret, as the browser that made it holds it: no two plans share one. */
const madeSecret = (): string => `CANARYSECRET-${randomUUID()}`;

interface TestUser {
  readonly id: string; readonly email: string; readonly name: string; readonly role: string;
  readonly platformRole: "none" | "admin"; readonly venueId: string | null;
}

const venueId = randomUUID();
const otherVenueId = randomUUID();
const hallId = randomUUID();
const saloonId = randomUUID();
const closedRoomId = randomUUID();
/** A venue since taken out of use, and its room, which a venue's removal leaves as it was. */
const goneVenueId = randomUUID();
const goneRoomId = randomUUID();

function user(role: string, at: string | null, platformRole: "none" | "admin" = "none"): TestUser {
  const id = randomUUID();
  return { id, email: `${id}@example.test`, name: `TEST ONLY ${role}`, role, platformRole, venueId: at };
}

const OWNER = user("client", null);
const STRANGER = user("client", null);
const DEPARTED = user("staff", venueId);
const ADMIN = user("admin", venueId);
const MANAGER = user("manager", venueId);
const STAFF = user("staff", venueId);
const HALLKEEPER = user("hallkeeper", venueId);
const SALES = user("sales", venueId);
const OTHER_STAFF = user("staff", otherVenueId);
const OTHER_ADMIN = user("admin", otherVenueId);
const PLATFORM = user("client", null, "admin");
const USERS = [OWNER, STRANGER, DEPARTED, ADMIN, MANAGER, STAFF, HALLKEEPER, SALES, OTHER_STAFF, OTHER_ADMIN, PLATFORM];

/** A claim secret a caller presents: the plan's own, that of another plan, or a text of its own. */
type Presented = "its own" | "another plan's" | { readonly text: string };
interface Caller { readonly user?: TestUser; readonly secret?: Presented }

/** Every kind of reader, in the order of the tables below. */
const CALLERS = {
  "its maker": { secret: "its own" },
  "its maker, signed in": { secret: "its own", user: STRANGER },
  "a link": {},
  "a link, with a made-up secret": { secret: { text: "not-the-secret-this-plan-was-given" } },
  "the maker of another plan": { secret: "another plan's" },
  "somebody signed in": { user: STRANGER },
  "the owner": { user: OWNER },
  "the venue's admin": { user: ADMIN },
  "the venue's manager": { user: MANAGER },
  "the venue's staff": { user: STAFF },
  "the venue's hallkeeper": { user: HALLKEEPER },
  "the venue's sales": { user: SALES },
  "another venue's staff": { user: OTHER_STAFF },
  "another venue's admin": { user: OTHER_ADMIN },
  "a platform administrator": { user: PLATFORM },
} as const satisfies Record<string, Caller>;
type CallerName = keyof typeof CALLERS;
const CALLER_NAMES = Object.keys(CALLERS) as CallerName[];
/** Who may give out links that show a plan: whoever made one that is nobody's, its owner, and who looks after the plans at the venue for one of its own. */
const MAY_SHARE: Readonly<Record<"preview" | "owned" | "venue", readonly CallerName[]>> = {
  preview: ["its maker", "its maker, signed in"], owned: ["the owner"], venue: ["the venue's admin", "the venue's manager", "the venue's staff"],
};

/** What a caller is to a plan: a class of reader, 403 (signed in, not theirs) or 404. */
type Verdict = PlanReader | 403 | 404;

//                         maker    signed in  link    made-up another stranger  owner    admin    manager  staff    hallk.   sales   other   other   platform
const OPEN_BY_LINK: readonly Verdict[] = ["maker", "maker", "link", "link", "link", "link", "link", "venue", "venue", "venue", "venue", "link", "link", "link", "platform"];
const OWNED: readonly Verdict[] = [404, 403, 404, 404, 404, 403, "owner", "venue", "venue", "venue", "venue", 403, 403, 403, "platform"];
const THE_VENUES_OWN: readonly Verdict[] = [404, 403, 404, 404, 404, 403, 403, "venue", "venue", "venue", "venue", 403, 403, 403, "platform"];
const GONE: readonly Verdict[] = CALLER_NAMES.map(() => 404);

interface PlanKind {
  readonly class: PlanClass;
  readonly verdicts: readonly Verdict[];
  readonly review: ConfigurationReviewStatus;
  /** Why a reader the review lock holds may only look. Null: the lock holds nobody, and the plan is not said to have been sent. */
  readonly held: PlanViewReason | null;
  /** The venue has answered with a note of its own: in any other state the note on the plan's row is not said to be the venue's. */
  readonly answered?: true;
  readonly owner: "owner" | "departed" | null;
  readonly deleted?: true;
  readonly room?: "saloon";
}

const PREVIEW = { class: "preview", verdicts: OPEN_BY_LINK, owner: null } as const;
const CLAIMED = { class: "owned", verdicts: OWNED, owner: "owner" } as const;
/** Every kind of plan. */
const PLANS = {
  "a public preview": { ...PREVIEW, review: "draft", held: null },
  "a public preview, sent": { ...PREVIEW, review: "submitted", held: "sent" },
  "a public preview, approved": { ...PREVIEW, review: "approved", held: "approved" },
  // The venue has written a note with its answer, and whoever reads by the link alone is not shown it.
  "a public preview, sent back": { ...PREVIEW, review: "changes_requested", held: null, answered: true },
  "a claimed plan": { ...CLAIMED, review: "draft", held: null },
  "a claimed plan, sent back": { ...CLAIMED, review: "changes_requested", held: null, answered: true },
  "a claimed plan, sent": { ...CLAIMED, review: "submitted", held: "sent" },
  "a claimed plan, in review": { ...CLAIMED, review: "under_review", held: "in-review" },
  "a claimed plan, approved": { ...CLAIMED, review: "approved", held: "approved" },
  "a claimed plan, archived": { ...CLAIMED, review: "archived", held: "archived" },
  "a claimed plan, turned down": { ...CLAIMED, review: "rejected", held: null, answered: true },
  "a claimed plan, taken back": { ...CLAIMED, review: "withdrawn", held: null },
  "a claimed plan in a room that is not furnished": { ...CLAIMED, review: "draft", held: null, room: "saloon" },
  // The review comes before the room, for whoever it holds.
  "a claimed plan, sent, in a room that is not furnished": { ...CLAIMED, review: "submitted", held: "sent", room: "saloon" },
  "a plan a departed account left": { class: "venue", verdicts: THE_VENUES_OWN, owner: "departed", review: "draft", held: null },
  "a deleted public preview": { ...PREVIEW, verdicts: GONE, review: "draft", held: null, deleted: true },
  "a deleted claimed plan": { ...CLAIMED, verdicts: GONE, review: "draft", held: null, deleted: true },
} as const satisfies Record<string, PlanKind>;
type PlanName = keyof typeof PLANS;
const PLAN_NAMES = Object.keys(PLANS) as PlanName[];

interface SeededPlan {
  readonly id: string; readonly code: string; readonly secret: string;
  readonly pieces: readonly PlanRow[]; readonly document: PlanDocumentV1; readonly savedAt: string;
}

/** Keys of today's answers, and of the stored rows behind them, that no reader of this route is given, under any
 *  name and at any depth: the plan's owner, picture and visibility, its event instructions and the venue's review
 *  note under the stored name, the rows' own bookkeeping, a piece's details as stored and a service's key on them,
 *  the claim secret and its hash, and the server's own words about what it keeps and what did not fit. */
const NEVER_ANSWERED = [
  "userId", "ownerId", "email", "clerkId", "thumbnailUrl", "lightmapUrl", "isPublicPreview", "isTemplate", "visibility",
  "state", "metadata", "instructions", "accessNotes", "reviewNote", "submittedAt", "approvedAt", "approvedBy",
  "layoutStyle", "publishedAt", "createdAt", "updatedAt", "deletedAt", "venueId", "spaceId", "shortCode",
  "configurationId", "coordinateWriteToken", "displayLabel", "eventArchitectCandidateId", "claimSecret", "secretHash",
  "notesIncluded", "carried", "stored", "unfit",
] as const;

/** Every key at any depth of a JSON value. */
function keysIn(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) keysIn(item, into);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      into.add(key);
      keysIn(inner, into);
    }
  }
  return into;
}

const CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
/** A code of this run's own, so that no other suite's plan can have it. */
const CODE_RUN = Array.from({ length: 4 }, () => CODE_ALPHABET.charAt(Math.floor(Math.random() * 31))).join("");
let codes = 0;
function nextCode(): string {
  codes += 1;
  return `${CODE_RUN}${CODE_ALPHABET.charAt(Math.floor(codes / 31))}${CODE_ALPHABET.charAt(codes % 31)}`;
}

/** A noted table, a chair at it, a piece whose note does not fit, and one another service wrote on. */
function pieces(): { rows: PlanRow[]; document: PlanDocumentV1 } {
  const group = randomUUID();
  const at = (n: number, x: string, metadata: unknown, asset = CHAIR): PlanRow => ({
    id: `${randomUUID().slice(0, 35)}${String(n)}`, assetDefinitionId: asset, positionX: x, positionY: "0.000", positionZ: "-1.250",
    rotationX: "0.00000", rotationY: "1.57080", rotationZ: "0.00000", scale: "1.000", sortOrder: n, metadata,
  });
  const rows = [
    at(0, "-4.000", { clothed: true, clothStyle: "white", tableSetting: "dinner", chairStyle: null, centerpiece: CENTREPIECE, groupId: group, displayLabel: LABEL, notes: NOTE }, TABLE),
    at(1, "-2.650", { clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: group }),
    at(2, "1.000", { clothed: false, notes: LONG_NOTE }),
    at(3, "3.125", { eventArchitectCandidateId: CARRIED, displayLabel: UNFIT, noteHeld: true }),
  ];
  const stands = (n: number): PlanPiece => {
    const row = rows[n];
    if (row === undefined) throw new Error("No such piece");
    return { id: row.id, assetDefinitionId: row.assetDefinitionId, positionX: Number(row.positionX), positionY: 0, positionZ: -1.25,
      rotationX: 0, rotationY: 1.5708, rotationZ: 0, scale: 1, sortOrder: n };
  };
  const document: PlanDocumentV1 = {
    schema: "plan-document.v1", frame: "real_m_v1", rigidGroups: null, counts: { plannedGuests: null }, brief: null,
    room: { tableSets: null, pieces: [
      { ...stands(0), clothed: true, clothStyle: "white", tableSetting: "dinner", chairStyle: null, centerpiece: CENTREPIECE, groupId: group, label: LABEL, notes: NOTE },
      { ...stands(1), clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: group },
      { ...stands(2), clothed: false, noteHeld: true },
      stands(3),
    ] },
  };
  return { rows, document };
}

interface Fixture {
  readonly plan: { readonly name: string; readonly guestCount: number };
  readonly rows: readonly PlanRow[];
  readonly document: PlanDocumentV1;
  /** In the fixtures written since the answer gained its report; for odd-values.json, in odd-values.report.json. */
  readonly decisions?: readonly PlanDecision[];
}
function fixtureFile(name: string): unknown {
  return JSON.parse(readFileSync(resolve("../types/src/__tests__/plan-fixtures", `${name}.json`), "utf8"));
}
function fixture(name: string): Fixture {
  return fixtureFile(name) as Fixture;
}
/** What the answer reports of a fixture's rows, to a reader who is shown notes. */
function reportOf(name: string): readonly PlanDecision[] {
  if (name === "odd-values") return (fixtureFile("odd-values.report") as { decisions: readonly PlanDecision[] }).decisions;
  return fixture(name).decisions ?? [];
}

/** The id a group's text travels under, written here from the contract (1.8) with node's own SHA-256. */
function opaqueGroup(planId: string, text: string): string {
  return `g-${createHash("sha256").update(`venviewer.plan-group.v1\n${planId}\n${JSON.stringify(text)}`, "utf8").digest("hex").slice(0, 32)}`;
}

describe.skipIf(target === undefined)("opening a plan with one read, on the migrated database", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  const lines: string[] = [];
  const seeded = new Map<PlanName, SeededPlan>();
  let clock = NOON;

  /** A minute on: every limiter's window is over. */
  function nextMinute(): void {
    clock += MINUTE_MS + 1_000;
    vi.setSystemTime(clock);
  }

  async function insertPieces(planId: string, rows: readonly PlanRow[]): Promise<void> {
    if (rows.length === 0) return;
    await pool.query(
      `INSERT INTO placed_objects (id, configuration_id, asset_definition_id, position_x, position_y, position_z, rotation_x, rotation_y, rotation_z, scale, sort_order, metadata, coordinate_write_token)
       SELECT id, $1, "assetDefinitionId", "positionX", "positionY", "positionZ", "rotationX", "rotationY", "rotationZ", scale, "sortOrder", metadata, gen_random_uuid()
       FROM jsonb_to_recordset($2::jsonb) AS piece(id uuid, "assetDefinitionId" uuid, "positionX" numeric, "positionY" numeric, "positionZ" numeric,
         "rotationX" numeric, "rotationY" numeric, "rotationZ" numeric, scale numeric, "sortOrder" integer, metadata jsonb)`,
      [planId, JSON.stringify(rows)],
    );
  }

  interface NewPlan {
    readonly rows?: readonly PlanRow[]; readonly ownerId?: string | null; readonly preview?: boolean; readonly name?: string;
    readonly review?: ConfigurationReviewStatus; readonly spaceId?: string; readonly deleted?: boolean; readonly guestCount?: number;
    readonly code?: string; readonly secret?: string; readonly venueId?: string; readonly sentAt?: Date | null;
  }

  async function insertPlan(plan: NewPlan): Promise<{ id: string; code: string; savedAt: string; secret: string }> {
    const id = randomUUID();
    const code = plan.code ?? nextCode();
    const secret = plan.secret ?? madeSecret();
    const savedAt = new Date(NOON - 3 * MINUTE_MS);
    await db.insert(schema.configurations).values({
      id, shortCode: code, venueId: plan.venueId ?? venueId, spaceId: plan.spaceId ?? hallId, userId: plan.ownerId ?? null, name: plan.name ?? "TEST ONLY plan",
      isPublicPreview: plan.preview ?? false, visibility: plan.preview === true ? "public" : "private", layoutStyle: "custom",
      reviewStatus: plan.review ?? "draft", reviewNote: REVIEW_NOTE, submittedAt: plan.sentAt === undefined ? new Date(SENT_AT) : plan.sentAt, guestCount: plan.guestCount ?? 48, revision: 7,
      thumbnailUrl: PICTURE, metadata: { instructions: { accessNotes: INSTRUCTIONS } }, updatedAt: savedAt,
      deletedAt: plan.deleted === true ? savedAt : null,
    });
    // A claim takes a plan's secret away. One is kept here for every plan, so
    // that holding it is seen to open nothing but a public preview.
    await db.insert(schema.configurationClaimSecrets).values({ configurationId: id, secretHash: hashClaimSecret(secret) });
    await insertPieces(id, plan.rows ?? []);
    return { id, code, savedAt: savedAt.toISOString(), secret };
  }

  /** The secret of a public preview made in another browser, which opens no plan but that one. */
  let anotherPlansSecret = "";

  function headersFor(caller: Caller, plan?: { readonly secret: string }): Record<string, string> {
    const presented = caller.secret;
    const secret = presented === undefined ? undefined
      : presented === "its own" ? plan?.secret
      : presented === "another plan's" ? anotherPlansSecret
      : presented.text;
    if (presented === "its own" && secret === undefined) throw new Error("Whose secret?");
    return {
      ...(caller.user === undefined ? {} : { authorization: `Bearer ${JSON.stringify(caller.user)}` }),
      ...(secret === undefined ? {} : { "x-plan-claim-secret": secret }),
    };
  }

  interface Answer { readonly status: number; readonly body: string; readonly cacheControl: unknown }

  async function open(ref: string, headers: Record<string, string> = {}, from = "203.0.113.10"): Promise<Answer> {
    const response = await server.inject({ method: "GET", url: `/plans/${ref}`, headers, remoteAddress: from });
    return { status: response.statusCode, body: response.body, cacheControl: response.headers["cache-control"] };
  }

  function envelopeOf(answer: Answer): PlanEnvelopeV1 {
    expect(answer.status, answer.body.slice(0, 300)).toBe(200);
    // Strict at every level, the document too, but for the points of a room's
    // outline, whose schema is today's rooms' own: a field nobody named fails here,
    // though a page would leave it out and read the rest.
    PlanLoadResponseSchema.parse(JSON.parse(answer.body));
    const read = readPlanLoadResponse(JSON.parse(answer.body));
    if (read.kind !== "whole") throw new Error(`A document this version cannot read: ${read.schema}`);
    return read.envelope;
  }

  interface TodaysRow {
    readonly id: string; readonly name: string; readonly revision: number; readonly guestCount: number; readonly reviewStatus: string;
    readonly reviewNote: string | null; readonly shortCode: string | null; readonly updatedAt: string;
    readonly objects: readonly (PlanRow & { readonly metadata: Record<string, unknown> | null })[];
  }

  /** Everything today's reads tell this caller of this plan: the signed-in one, and the public one with the secret. */
  async function today(stored: SeededPlan, caller: Caller): Promise<readonly TodaysRow[]> {
    const { authorization, ...publicHeaders } = headersFor(caller, stored);
    const answers = [
      ...(authorization === undefined ? [] : [await server.inject({ method: "GET", url: `/configurations/${stored.id}`, headers: { authorization } })]),
      await server.inject({ method: "GET", url: `/public/configurations/${stored.id}`, headers: publicHeaders }),
    ];
    return answers.filter((answer) => answer.statusCode === 200).map((answer) => answer.json<{ data: TodaysRow }>().data);
  }

  /** A piece as today's answer gives it, under the names the document gives its fields. */
  function todaysPiece(object: TodaysRow["objects"][number]): Readonly<Record<string, unknown>> {
    const details = object.metadata ?? {};
    return {
      id: object.id, assetDefinitionId: object.assetDefinitionId,
      positionX: Number(object.positionX), positionY: Number(object.positionY), positionZ: Number(object.positionZ),
      rotationX: Number(object.rotationX), rotationY: Number(object.rotationY), rotationZ: Number(object.rotationZ),
      scale: Number(object.scale), sortOrder: object.sortOrder,
      groupId: details["groupId"], clothed: details["clothed"], clothStyle: details["clothStyle"], tableSetting: details["tableSetting"],
      chairStyle: details["chairStyle"], centerpiece: details["centerpiece"], label: details["displayLabel"], notes: details["notes"],
    };
  }

  /**
   * Every value the new answer gives of a piece is one that one of today's answers gives this caller of that piece,
   * under the same field. A note's mark says only that the piece has a note, which today's answers also say: by the
   * note itself, or by the same mark.
   */
  function noMoreThanToday(document: PlanDocumentV1, told: readonly TodaysRow[], where: string): void {
    for (const piece of document.room.pieces) {
      const theirs = told.flatMap((row) => row.objects.filter((object) => object.id === piece.id));
      expect(theirs.length, `${where}: ${piece.id}`).toBeGreaterThan(0);
      const hasNote = (object: TodaysRow["objects"][number]): boolean => {
        const note = object.metadata?.["notes"];
        return object.metadata?.["noteHeld"] === true || (typeof note === "string" && note !== "");
      };
      for (const [field, value] of Object.entries(piece)) {
        const given = field === "noteHeld"
          ? theirs.some(hasNote)
          : theirs.some((object) => JSON.stringify(todaysPiece(object)[field]) === JSON.stringify(value));
        expect(given, `${where}: ${piece.id} ${field}`).toBe(true);
      }
    }
  }

  async function mayWithdrawToday(planId: string, caller: Caller): Promise<boolean> {
    if (caller.user === undefined) return false;
    const authorization = `Bearer ${JSON.stringify(caller.user)}`;
    const response = await server.inject({ method: "GET", url: `/configurations/${planId}/review/available-transitions`, headers: { authorization } });
    return response.statusCode === 200
      && response.json<{ data: { availableTransitions: string[] } }>().data.availableTransitions.includes("withdrawn");
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(clock);
    pool = new Pool({ connectionString: target, application_name: `plan_load_${randomUUID()}`, max: 4 });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    // One venue at a time may have this slug, and a run that was stopped never gave it back.
    await pool.query("UPDATE venues SET slug = id::text WHERE slug = 'trades-hall-glasgow'");
    await db.insert(schema.venues).values([
      { id: venueId, name: "TEST ONLY plan load venue", slug: "trades-hall-glasgow", address: "Disposable fixture" },
      { id: otherVenueId, name: "TEST ONLY other plan load venue", slug: otherVenueId, address: "Disposable fixture" },
      { id: goneVenueId, name: "TEST ONLY plan load venue since gone", slug: goneVenueId, address: "Disposable fixture", deletedAt: new Date(NOON) },
    ]);
    const room = { venueId, widthM: "21.14", lengthM: "10.59", heightM: "6.70", floorPlanOutline: HALL_OUTLINE };
    await db.insert(schema.spaces).values([
      { ...room, id: hallId, name: "Grand Hall", slug: "grand-hall" },
      { ...room, id: saloonId, name: "Saloon", slug: "saloon" },
      { ...room, id: closedRoomId, name: "A room since closed", slug: "closed-room", deletedAt: new Date(NOON) },
      { ...room, venueId: goneVenueId, id: goneRoomId, name: "Grand Hall", slug: "grand-hall" },
    ]);
    await db.insert(schema.users).values(USERS.map((one) => ({ ...one, clerkId: `user_${one.id.replaceAll("-", "")}` })));
    await db.insert(schema.assetDefinitions).values([
      { id: TABLE, name: "TEST ONLY table", category: "table", widthM: "1.83", depthM: "1.83", heightM: "0.76" },
      { id: CHAIR, name: "TEST ONLY chair", category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" },
    ]).onConflictDoNothing();

    // A public preview made in another browser, first, so that its secret is the first one stored.
    anotherPlansSecret = (await insertPlan({ preview: true })).secret;
    for (const name of PLAN_NAMES) {
      const kind: PlanKind = PLANS[name];
      const made = pieces();
      const plan = await insertPlan({
        rows: made.rows, preview: kind.class === "preview", review: kind.review, deleted: kind.deleted ?? false,
        ownerId: kind.owner === "owner" ? OWNER.id : kind.owner === "departed" ? DEPARTED.id : null,
        ...(kind.room === "saloon" ? { spaceId: saloonId } : {}),
      });
      seeded.set(name, { ...plan, pieces: made.rows, document: made.document });
    }
    // As it happens when an account goes: its layouts are left with no owner.
    expect((await db.transaction((tx) => releaseOwnedWork(tx, DEPARTED.id))).layoutIds)
      .toEqual([seeded.get("a plan a departed account left")?.id]);

    process.env["DATABASE_URL"] = target;
    process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";
    process.env["CLERK_SECRET_KEY"] = "sk_test_dummy";
    const { buildServer } = await import("../index.js");
    server = await buildServer(undefined, { logStream: { write: (line) => { lines.push(line); } } });
  }, 180_000);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    nextMinute();
  });
  afterEach(() => { vi.useRealTimers(); });

  afterAll(async () => {
    vi.useRealTimers();
    await server?.close();
    if (pool !== undefined) {
      // Venue slugs are unique: give this one back for the next suite and the next run.
      await pool.query("UPDATE venues SET slug = id::text WHERE id = $1", [venueId]);
      await pool.end();
    }
  });

  function plan(name: PlanName): SeededPlan {
    const found = seeded.get(name);
    if (found === undefined) throw new Error(`No plan: ${name}`);
    return found;
  }

  const SIGNED_OUT_404 = {
    error: "This plan was not found. If it is saved to an account, sign in to open it.", code: "PLAN_NOT_FOUND",
  };
  const REFUSALS = {
    403: { error: "This plan is not open to your account.", code: "PLAN_NOT_YOURS" },
    404: { error: "This plan was not found.", code: "PLAN_NOT_FOUND" },
  } as const;

  describe("who may open which plan, and what each is told", () => {
    it.each(PLAN_NAMES)("%s: every reader's status, code and fields, by id and by code, against what today's routes tell them", async (name) => {
      const kind: PlanKind = PLANS[name];
      const stored = plan(name);
      expect(kind.verdicts).toHaveLength(CALLER_NAMES.length);

      for (const [index, callerName] of CALLER_NAMES.entries()) {
        const caller: Caller = CALLERS[callerName];
        const verdict = kind.verdicts[index] as Verdict;
        const where = `${callerName} at ${name}`;
        const told = await today(stored, caller);
        const answers = [await open(stored.id, headersFor(caller, stored)), await open(stored.code, headersFor(caller, stored))];

        for (const answer of answers) {
          expect(answer.cacheControl, where).toBe("private, no-store");
          if (typeof verdict === "number") {
            expect(answer.status, where).toBe(verdict);
            expect(JSON.parse(answer.body), where).toEqual(verdict === 404 && caller.user === undefined ? SIGNED_OUT_404 : REFUSALS[verdict]);
            // Nothing of the plan: the refusal's two fields and no other.
            expect([...keysIn(JSON.parse(answer.body))].sort(), where).toEqual(["code", "error"]);
            // Nobody who can open a plan today is refused it.
            expect(told, where).toEqual([]);
            continue;
          }

          // Nobody opens a plan they cannot open today.
          expect(told.length, where).toBeGreaterThan(0);
          const envelope = envelopeOf(answer);
          const byLink = verdict === "link";
          const lockHolds = kind.held !== null && !(callerName === "the venue's admin" || verdict === "platform");
          const document = byLink ? withNotesWithheld(stored.document) : stored.document;
          expect(envelope, where).toEqual({
            envelope: "plan-envelope.v1",
            plan: { id: stored.id, code: stored.code, name: "TEST ONLY plan", class: kind.class, format: 1, revision: 7, removals: 1, guestCount: 48, savedAt: envelope.plan.savedAt, removedAfterHours: kind.class === "preview" ? 72 : null },
            venue: { id: venueId, slug: "trades-hall-glasgow", name: "TEST ONLY plan load venue" },
            space: {
              id: kind.room === "saloon" ? saloonId : hallId, slug: kind.room ?? "grand-hall", name: kind.room === "saloon" ? "Saloon" : "Grand Hall",
              widthM: 21.14, lengthM: 10.59, heightM: 6.7, floorPlanOutline: HALL_OUTLINE,
            },
            access: {
              as: verdict, mode: "view",
              viewReason: lockHolds ? kind.held : kind.room === "saloon" ? "room-not-furnished" : "saving-not-open",
              withheld: byLink ? ["notes", "brief"] : [],
              can: {
                // What the claim then answers is held in plan-claim-postgres.test.ts.
                claim: kind.class === "preview" && verdict === "maker", send: null, withdraw: await mayWithdrawToday(stored.id, caller), share: MAY_SHARE[kind.class].includes(callerName),
                changeUnderReview: callerName === "the venue's admin" || verdict === "platform",
              },
            },
            review: {
              status: kind.review, note: kind.answered === true && !byLink ? REVIEW_NOTE : null,
              // Nobody recorded how these came to stand so.
              answeredAt: null,
              sentAt: kind.held === null || byLink ? null : SENT_AT, savedSinceSent: null, sentVersion: null, approvedVersion: null,
            },
            enquiry: null,
            basis: "live",
            limits: { pieces: 1000, bodyBytes: byLink || verdict === "maker" ? 1_048_576 : 2_000_000, schemas: ["plan-document.v1"] },
            document,
            digest: planDocumentDigest(document),
            // The note that does not fit is withheld from a reader by link, who is not told it could not be read.
            decisions: [
              ...(byLink ? [] : [{ id: stored.pieces[2]?.id, kind: "note-unreadable", field: "notes" }]),
              { id: stored.pieces[3]?.id, kind: "kept-on-server", field: "label" },
            ],
            guests: null,
            // Keeping guests with a plan is closed here; open, plan-guests-postgres.test.ts says who is shown what.
            guestCards: null,
            serverNow: new Date(clock).toISOString(),
          });

          // What today's routes tell the same caller. No word is in the new
          // answer that is in none of theirs, and the words a planner shows
          // are in both or in neither.
          const todays = JSON.stringify(told);
          for (const word of [NOTE, LABEL, CENTREPIECE]) {
            expect(answer.body.includes(word), `${where}: ${word}`).toBe(todays.includes(word));
          }
          // Today's answer gives the note on the plan's row in every state, whoever wrote it, to whoever is shown it;
          // the new one gives it as the venue's, so only where it is the venue's. When the plan was sent is told to
          // nobody who is not told it today.
          expect(answer.body.includes(REVIEW_NOTE), `${where}: ${REVIEW_NOTE}`).toBe(todays.includes(REVIEW_NOTE) && kind.answered === true);
          expect(answer.body.includes(SENT_AT) && !todays.includes(SENT_AT), `${where}: when it was sent`).toBe(false);
          const secrets = [stored.secret, hashClaimSecret(stored.secret), anotherPlansSecret, hashClaimSecret(anotherPlansSecret)];
          for (const word of [LONG_NOTE, INSTRUCTIONS, CARRIED, UNFIT, PICTURE, ...secrets, OWNER.id, OWNER.email, DEPARTED.id]) {
            expect(answer.body.includes(word.slice(0, 40)), `${where}: ${word.slice(0, 40)}`).toBe(false);
          }
          // The fields that must be absent, by name, at any depth; and from a reader by link, every note.
          const keys = keysIn(JSON.parse(answer.body));
          expect(NEVER_ANSWERED.filter((key) => keys.has(key)), where).toEqual([]);
          expect(keys.has("notes"), `${where}: notes`).toBe(!byLink);
          // Field by field, nothing of a piece that today's answers do not give this caller.
          noMoreThanToday(envelope.document, told, where);
          for (const row of told) {
            expect(envelope.plan, where).toMatchObject({
              id: row.id, code: row.shortCode, name: row.name, revision: row.revision, guestCount: row.guestCount, savedAt: row.updatedAt,
            });
            expect(envelope.review.status, where).toBe(row.reviewStatus);
            expect(envelope.document.room.pieces.map((piece) => [piece.id, piece.positionX]), where)
              .toEqual(row.objects.map((piece) => [piece.id, Number(piece.positionX)]));
          }
          if (byLink) {
            const heldToday = told.flatMap((row) => row.objects).filter((piece) => piece.metadata?.["noteHeld"] === true).map((piece) => piece.id);
            expect(envelope.document.room.pieces.filter((piece) => piece.noteHeld === true).map((piece) => piece.id), where).toEqual([...new Set(heldToday)]);
          }
        }
      }
    }, 60_000);

    it("says the same of a private plan and of no plan at all to whoever is not signed in, in every header too", async () => {
      // What differs from one answer to the next whatever was asked: when, which request, and the count of the
      // allowance that is left, which every request moves.
      const VARIES = new Set(["date", "x-request-id", "x-ratelimit-remaining", "x-ratelimit-reset"]);
      const told = async (ref: string, headers: Record<string, string> = {}): Promise<unknown> => {
        const response = await server.inject({ method: "GET", url: `/plans/${ref}`, headers, remoteAddress: "203.0.113.20" });
        const kept = Object.entries(response.headers).filter(([header]) => !VARIES.has(header)).sort(([one], [other]) => one.localeCompare(other));
        return { status: response.statusCode, body: response.json<unknown>(), headers: kept };
      };
      for (const kind of ["id", "code"] as const) {
        const nothing = await told(kind === "id" ? randomUUID() : nextCode());
        expect(nothing).toMatchObject({ status: 404, body: SIGNED_OUT_404 });
        for (const name of ["a claimed plan", "a claimed plan, sent", "a plan a departed account left", "a deleted public preview", "a deleted claimed plan"] as const) {
          const ref = plan(name)[kind];
          expect(await told(ref), `${name} by ${kind}`).toEqual(nothing);
          expect(await told(ref, { "x-plan-claim-secret": plan(name).secret }), `${name} by ${kind}, with its secret`).toEqual(nothing);
        }
        // Somebody signed in is told which it is, as today.
        const signedIn = await open(kind === "id" ? randomUUID() : nextCode(), headersFor({ user: STRANGER }));
        expect({ ...signedIn, body: JSON.parse(signedIn.body) }).toEqual({ status: 404, body: REFUSALS[404], cacheControl: "private, no-store" });
      }
    });

    it("follows a plan from the browser that made it into an account", async () => {
      const made = await server.inject({ method: "POST", url: "/public/configurations", payload: { spaceId: hallId } });
      expect(made.statusCode, made.body.slice(0, 300)).toBe(201);
      const { id, shortCode, claimSecret } = made.json<{ data: { id: string; shortCode: string; claimSecret: string } }>().data;
      const maker = { "x-plan-claim-secret": claimSecret };
      expect(envelopeOf(await open(shortCode, maker)).access.as).toBe("maker");
      expect(envelopeOf(await open(shortCode)).access.as).toBe("link");

      const owner = headersFor({ user: OWNER });
      const claimed = await server.inject({ method: "POST", url: `/configurations/${id}/claim`, headers: owner, payload: { claimSecret } });
      expect(claimed.statusCode, claimed.body.slice(0, 300)).toBe(200);
      expect(envelopeOf(await open(shortCode, owner))).toMatchObject({ plan: { id, class: "owned" }, access: { as: "owner" } });
      // The link and the secret open it no more.
      for (const headers of [{}, maker]) expect((await open(shortCode, headers)).status).toBe(404);
      expect((await open(id, { ...headersFor({ user: STRANGER }), ...maker })).status).toBe(403);
    });

    it("takes a person who is two things to a plan as the first that fits, and holds each to that", async () => {
      const both = { ...STAFF, platformRole: "admin" } as const;
      const cases: readonly (readonly [string, TestUser, PlanReader, PlanViewReason])[] = [
        ["staff of the venue, whose own plan it is", STAFF, "venue", "sent"],
        ["staff of the venue and a platform administrator", both, "venue", "saving-not-open"],
        ["a platform administrator, whose own plan it is", PLATFORM, "platform", "saving-not-open"],
        // Elsewhere an admin, here the plan's owner: the venue's review holds them.
        ["another venue's admin, whose own plan it is", OTHER_ADMIN, "owner", "sent"],
      ];
      for (const [who, owner, as, viewReason] of cases) {
        const made = await insertPlan({ ownerId: owner.id, review: "submitted" });
        const { id } = made;
        const { access, review } = envelopeOf(await open(id, headersFor({ user: owner, secret: "its own" }, made)));
        expect({ who, as: access.as, viewReason: access.viewReason, withdraw: access.can.withdraw, changeUnderReview: access.can.changeUnderReview, note: review.note, sentAt: review.sentAt })
          // "sent" is what the review's lock says: whoever does not read it here is one whom it leaves free.
          .toEqual({ who, as, viewReason, withdraw: await mayWithdrawToday(id, { user: owner }), changeUnderReview: viewReason !== "sent", note: null, sentAt: SENT_AT });
      }
    });

    it("opens a plan in a room since closed, or at a venue since taken out of use, with both as they are kept", async () => {
      // Their plans still open, so the room and the venue are given (the contract's 3.4), to whoever may open the
      // plan: whoever holds a public preview's id or code too. Today's venue and room reads hide both once they are
      // out of use. They are given as they are kept now, and nothing else of the venue is given.
      const outOfUse = [
        { where: "a room since closed", venue: { id: venueId, slug: "trades-hall-glasgow", name: "TEST ONLY plan load venue" },
          space: { id: closedRoomId, slug: "closed-room", name: "A room since closed" } },
        { where: "a venue since taken out of use", venue: { id: goneVenueId, slug: goneVenueId, name: "TEST ONLY plan load venue since gone" },
          space: { id: goneRoomId, slug: "grand-hall", name: "Grand Hall" } },
      ] as const;
      for (const { where, venue, space } of outOfUse) {
        const preview = await insertPlan({ preview: true, venueId: venue.id, spaceId: space.id });
        const owned = await insertPlan({ ownerId: OWNER.id, venueId: venue.id, spaceId: space.id });
        const given = { venue, space: { ...space, widthM: 21.14, lengthM: 10.59, heightM: 6.7, floorPlanOutline: HALL_OUTLINE } };
        const readers: readonly (readonly [string, string, Record<string, string>, PlanReader])[] = [
          ["a link, by id", preview.id, headersFor({}), "link"], ["a link, by code", preview.code, headersFor({}), "link"],
          ["somebody signed in", preview.id, headersFor({ user: STRANGER }), "link"],
          ["its maker", preview.id, headersFor({ secret: "its own" }, preview), "maker"], ["the owner", owned.code, headersFor({ user: OWNER }), "owner"],
        ];
        for (const [who, ref, headers, reader] of readers) {
          const envelope = envelopeOf(await open(ref, headers));
          expect({ venue: envelope.venue, space: envelope.space, as: envelope.access.as, viewReason: envelope.access.viewReason }, `${who} at ${where}`)
            .toEqual({ ...given, as: reader, viewReason: "room-not-furnished" });
        }
        // As today's public read still opens the plan.
        expect((await server.inject({ method: "GET", url: `/public/configurations/${preview.id}` })).statusCode, where).toBe(200);
        // And whoever may not open a plan is told what they are told of any plan.
        expect(JSON.parse((await open(owned.id)).body), where).toEqual(SIGNED_OUT_404);
      }
    });

    it("is a failure of the server, written down with its room, for a plan whose room holds what no writer makes", async () => {
      // Every writer holds a room's outline to three points or more and its measures to numbers, and takes a plan's
      // venue from its room; the database holds none of this. Such a room is the venue's to put right, so it is named
      // in the log. The request is not wrong, so it is never answered as a bad one, and a room is never shown as
      // another venue's.
      const INTERNAL = { error: "Internal server error.", code: "INTERNAL_ERROR" };
      // A value no log line may hold: the room's own points are the venue's, not the log's.
      const MARK = 4242.4242;
      const MARKED = [{ x: MARK, y: MARK }, ...HALL_OUTLINE.slice(1)];
      const outline = (roomId: string): string => `The outline of room ${roomId} cannot be read`;
      interface OddRoom { readonly outline: unknown; readonly width?: string; readonly length?: string; readonly height?: string; readonly at?: string }
      const unreadable: readonly (readonly [string, OddRoom, (roomId: string) => string])[] = [
        ["an outline of two points", { outline: MARKED.slice(0, 2) }, outline],
        ["no outline", { outline: null }, outline],
        ["an outline with a point with no y", { outline: [...MARKED.slice(0, 3), { x: MARK }] }, outline],
        ["a width that is no number", { outline: MARKED, width: "NaN" }, (roomId) => `The width of room ${roomId} cannot be read`],
        ["a length that is no number", { outline: MARKED, length: "NaN" }, (roomId) => `The length of room ${roomId} cannot be read`],
        ["a height that is no number", { outline: MARKED, height: "NaN" }, (roomId) => `The height of room ${roomId} cannot be read`],
        ["a room of another venue", { outline: MARKED, at: otherVenueId }, (roomId) => `Room ${roomId} is not one of venue ${venueId}'s rooms`],
      ];
      for (const [what, room, written] of unreadable) {
        const roomId = randomUUID();
        await pool.query(
          "INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) VALUES ($1, $2, 'TEST ONLY room', $3, $5::numeric, $6::numeric, $7::numeric, $4::jsonb)",
          [roomId, room.at ?? venueId, `odd-${roomId}`, JSON.stringify(room.outline), room.width ?? "21.14", room.length ?? "10.59", room.height ?? "6.70"],
        );
        const preview = await insertPlan({ preview: true, spaceId: roomId });
        const owned = await insertPlan({ ownerId: OWNER.id, spaceId: roomId });
        const readers: readonly (readonly [string, string, Record<string, string>])[] = [
          ["a link, by id", preview.id, headersFor({})], ["a link, by code", preview.code, headersFor({})], ["its maker", preview.id, headersFor({ secret: "its own" }, preview)],
          ["the owner", owned.id, headersFor({ user: OWNER })], ["the venue's staff", owned.code, headersFor({ user: STAFF })],
          ["a platform administrator", owned.id, headersFor({ user: PLATFORM })],
        ];
        for (const [who, ref, headers] of readers) {
          const where = `${who}, ${what}`;
          lines.length = 0;
          const answer = await open(ref, headers);
          expect({ ...answer, body: JSON.parse(answer.body) }, where).toEqual({ status: 500, body: INTERNAL, cacheControl: "private, no-store" });
          const logged = lines.map((line) => JSON.parse(line) as { level: number; msg: string; err?: { message?: string } });
          expect(logged.filter((line) => line.level >= 50).map((line) => [line.msg, line.err?.message]), where)
            .toEqual([["request errored", written(roomId)]]);
          for (const word of [preview.id, preview.code, preview.secret, owned.id, owned.code, String(MARK)]) expect(lines.join("").includes(word), `${where}: ${word}`).toBe(false);
        }
        // Whoever may not open the plan learns nothing of it or its room, the other venue's floor neither, and their
        // refusal is no failure of the server.
        const refused: readonly (readonly [string, string, Record<string, string>, number, unknown])[] = [
          ["nobody signed in", owned.id, headersFor({}), 404, SIGNED_OUT_404], ["somebody signed in", owned.id, headersFor({ user: STRANGER }), 403, REFUSALS[403]],
          ["the other venue's staff", owned.code, headersFor({ user: OTHER_STAFF }), 403, REFUSALS[403]],
        ];
        for (const [who, ref, headers, status, body] of refused) {
          lines.length = 0;
          const answer = await open(ref, headers);
          expect({ ...answer, body: JSON.parse(answer.body) }, `${who}, ${what}`).toEqual({ status, body, cacheControl: "private, no-store" });
          expect(lines.filter((line) => (JSON.parse(line) as { level: number }).level >= 50), `${who}, ${what}`).toEqual([]);
          expect(lines.join("").includes(String(MARK)), `${who}, ${what}`).toBe(false);
        }
      }
    });

    it("changes no plan: one opened by everyone is as it was", async () => {
      const asItWas = async (): Promise<unknown> => (await pool.query(
        "SELECT to_jsonb(c) AS plan, (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM placed_objects p WHERE p.configuration_id = c.id) AS pieces, (SELECT count(*) FROM configuration_layout_revisions r WHERE r.configuration_id = c.id) AS history FROM configurations c WHERE c.id = $1",
        [plan("a public preview").id],
      )).rows;
      const before = await asItWas();
      for (const caller of CALLER_NAMES) envelopeOf(await open(plan("a public preview").id, headersFor(CALLERS[caller], plan("a public preview"))));
      expect(await asItWas()).toEqual(before);
    });
  });

  describe("what names a plan", () => {
    it("is its id, in letters of either case, or its code as it is written", async () => {
      const { id, code } = plan("a public preview");
      expect(envelopeOf(await open(id.toUpperCase())).plan.id).toBe(id);
      expect(envelopeOf(await open(code)).plan.id).toBe(id);
      for (const ref of ["abc", "0l1o0i", code.toUpperCase() === code ? "!!!!!!" : code.toUpperCase(), `${code}2`, "local-12", `${id}0`, "undefined", "%20"]) {
        const answer = await open(ref);
        expect({ ref, ...answer, body: JSON.parse(answer.body) }).toEqual({
          ref, status: 400, body: { error: "Not a plan's id or code", code: "VALIDATION_ERROR" }, cacheControl: "private, no-store",
        });
      }
    });

    it("is the plan the code resolver finds by the same code, for a plan of every class", async () => {
      for (const name of ["a public preview", "a claimed plan", "a plan a departed account left"] as const) {
        const { id, code } = plan(name);
        const found = await server.inject({ method: "GET", url: `/layouts/resolve?path=${encodeURIComponent(`/plan/${code}`)}` });
        expect(found.json<{ configId: string }>().configId).toBe(id);
        expect(envelopeOf(await open(code, headersFor({ user: ADMIN }))).plan.id).toBe(id);
      }
    });

    it("is the live plan's, where a deleted plan once had the same code", async () => {
      const old = await insertPlan({ preview: true, deleted: true });
      const live = await insertPlan({ preview: true, code: old.code });
      expect(envelopeOf(await open(old.code)).plan.id).toBe(live.id);
      expect((await open(old.id)).status).toBe(404);
    });

    it("is never answered with the plan as it stands when a frozen version was asked for", async () => {
      for (const query of ["?snapshot=1", "?view=approved", "?snapshot=", "?snapshot=1&view=approved"]) {
        const answer = await open(`${plan("a public preview").id}${query}`);
        expect({ query, ...answer, body: JSON.parse(answer.body) }).toEqual({
          query, status: 400, body: { error: "A frozen version cannot be opened here yet", code: "VALIDATION_ERROR" }, cacheControl: "private, no-store",
        });
      }
    });

    it("refuses any other query, before the sign-in and the plan are read: the Studio planner's own page query too", async () => {
      // Studio's page names a tab `view` (room, layouts), and carries the quality, a trial, a guest count, a draft and
      // more (app.js, roomSelection.js). Passed on, `view` would be taken for a frozen version and the rest ignored,
      // so the answer would hang on the page the person was on. Every key the address does not name is refused alike.
      const OTHER = { error: "This address takes no query but snapshot or view=approved", code: "VALIDATION_ERROR" };
      const queries = ["?view=room", "?view=layouts&quality=high", "?quality=high", "?trial=x", "?guests=120", "?draft=a7k3q9", "?snapshot=1&quality=high",
        "?view=approved&from=order", "?arrange=1&style=dinner&activity=2"];
      const refs = [
        ["a public preview by id", plan("a public preview").id], ["a public preview by code", plan("a public preview").code],
        ["a claimed plan", plan("a claimed plan").id], ["no plan", randomUUID()],
      ] as const;
      for (const [n, query] of queries.entries()) {
        for (const [what, ref] of refs) {
          for (const headers of [{}, headersFor({ user: OWNER }), { authorization: "Bearer not.a.token" }]) {
            // An address of its own for each query, so that no allowance runs out.
            const answer = await open(`${ref}${query}`, headers, `203.0.113.${String(150 + n)}`);
            expect({ query, what, ...answer, body: JSON.parse(answer.body) }).toEqual({ query, what, status: 400, body: OTHER, cacheControl: "private, no-store" });
          }
        }
      }
      // And with no query the same requests open the plan, or are refused as before.
      expect(envelopeOf(await open(plan("a public preview").id)).plan.id).toBe(plan("a public preview").id);
      expect((await open(`${plan("a public preview").id}?`)).status).toBe(200);
    }, 30_000);
  });

  describe("a sign-in that is sent", () => {
    const ENDED = { error: "Your sign-in has ended. Sign in again, or open this without signing in.", code: "SIGN_IN_ENDED" };

    /** Every plan of the tables above and none at all, by id and by code, each from an address of its own so that
     *  no code allowance runs out, and with the plan's own secret beside the token. */
    function everyRef(): readonly { readonly where: string; readonly ref: string; readonly from: string; readonly secret: string | null }[] {
      const plans = PLAN_NAMES.map((name) => ({ name, ...plan(name) }));
      const none = [{ name: "no plan", id: randomUUID(), code: nextCode(), secret: null }];
      return [...plans, ...none].flatMap((one, n) => (["id", "code"] as const).map((kind) => ({
        where: `${one.name} by ${kind}`, ref: one[kind], from: `198.51.100.${String(n + 1)}`, secret: one.secret,
      })));
    }

    it("is never read as no sign-in when it does not stand, at any plan or none, by id or by code", async () => {
      const refs = everyRef();
      for (const authorization of ["Bearer not.a.token", "Bearer ", "Bearer", "Basic dXNlcjpwYXNz", "", "Bearer {\"id\":\"\"}", `Bearer {"id":"${OWNER.id}"}`]) {
        for (const { where, ref, from, secret } of refs) {
          const answer = await open(ref, { authorization, ...(secret === null ? {} : { "x-plan-claim-secret": secret }) }, from);
          expect({ authorization, where, ...answer, body: JSON.parse(answer.body) })
            .toEqual({ authorization, where, status: 401, body: ENDED, cacheControl: "private, no-store" });
        }
      }
      // Without the header the same request is a stranger's.
      expect(envelopeOf(await open(plan("a public preview").id)).access.as).toBe("link");
    }, 60_000);

    it("keeps today's refusals of a person whose token stands, and says nothing of the plan, at any plan or none", async () => {
      TOKENS.set("no-email", { sub: "user_planloadnoemail" });
      TOKENS.set("unverified", { sub: "user_planloadunverified", email: "unverified@example.test" });
      TOKENS.set("no-account", { sub: "user_planloadnobody", email: "nobody@example.test", email_verified: true });
      const refs = everyRef();
      for (const [token, code] of [["no-email", "EMAIL_REQUIRED"], ["unverified", "EMAIL_UNVERIFIED"], ["no-account", "INVITATION_REQUIRED"]] as const) {
        const authorization = `Bearer ${token}`;
        // A client reads the code, never the status alone, so each is one the shared types name.
        expect(PLAN_LOAD_REFUSAL_CODES).toContain(code);
        const todays = await server.inject({ method: "GET", url: `/configurations/${plan("a public preview").id}`, headers: { authorization } });
        for (const { where, ref, from, secret } of refs) {
          const answer = await open(ref, { authorization, ...(secret === null ? {} : { "x-plan-claim-secret": secret }) }, from);
          expect(answer.status, `${token} at ${where}`).toBe(403);
          expect(JSON.parse(answer.body), `${token} at ${where}`).toMatchObject({ code });
          expect(answer.body, `${token} at ${where}`).toBe(todays.body);
        }
      }
    }, 60_000);

    it("is the person it was verified to be", async () => {
      TOKENS.set("the-owner", { sub: `user_${OWNER.id.replaceAll("-", "")}`, email: OWNER.email, email_verified: true });
      TOKENS.set("a-stranger", { sub: `user_${STRANGER.id.replaceAll("-", "")}`, email: STRANGER.email, email_verified: true });
      const { id } = plan("a claimed plan");
      expect(envelopeOf(await open(id, { authorization: "Bearer the-owner" })).access.as).toBe("owner");
      expect((await open(id, { authorization: "Bearer a-stranger" })).status).toBe(403);
    });
  });

  describe("how often", () => {
    const resolveCode = async (code: string, headers: Record<string, string>, from: string, method: "GET" | "HEAD" = "GET") =>
      server.inject({ method, url: `/layouts/resolve?path=${encodeURIComponent(`/plan/${code}`)}`, headers, remoteAddress: from });

    it("takes thirty codes a minute from one caller over this route and the resolver together", async () => {
      const { id, code } = plan("a public preview");
      const from = "203.0.113.31";
      const statuses: number[] = [];
      for (let n = 0; n < 15; n += 1) {
        statuses.push((await resolveCode(nextCode(), {}, from, n % 5 === 0 ? "HEAD" : "GET")).statusCode);
        statuses.push((await open(n === 7 ? code : nextCode(), {}, from)).status);
      }
      expect(statuses.filter((status) => status !== 200 && status !== 404)).toEqual([]);

      // The thirty-first, on either route, whatever it asks for.
      const refused = await open(code, {}, from);
      expect({ ...refused, body: JSON.parse(refused.body) }).toEqual({
        status: 429, cacheControl: "private, no-store",
        body: { error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: { retryAfterSeconds: 60 } },
      });
      const resolver = await resolveCode(code, {}, from);
      expect({ status: resolver.statusCode, body: resolver.json() })
        .toEqual({ status: 429, body: { error: "Too many requests — please slow down.", code: "RATE_LIMITED" } });

      // An id cannot be guessed, so it still opens; and so does the code from elsewhere, or a minute on.
      expect((await open(id, {}, from)).status).toBe(200);
      expect((await open(code, {}, "203.0.113.32")).status).toBe(200);
      nextMinute();
      expect((await open(code, {}, from)).status).toBe(200);
    }, 30_000);

    it("counts somebody signed in as the resolver does: as that person, wherever they ask from", async () => {
      const { id, code } = plan("a public preview");
      const headers = headersFor({ user: STRANGER });
      // A person is known from their first answered request on.
      for (const from of ["203.0.113.40", "203.0.113.41"]) expect((await open(id, headers, from)).status).toBe(200);
      const statuses: number[] = [];
      for (let n = 0; n < 15; n += 1) {
        statuses.push((await open(nextCode(), headers, `203.0.113.${String(50 + n)}`)).status);
        statuses.push((await resolveCode(nextCode(), headers, `203.0.113.${String(80 + n)}`)).statusCode);
      }
      expect(statuses.filter((status) => status !== 200 && status !== 404)).toEqual([]);
      expect((await open(code, headers, "203.0.113.99")).status).toBe(429);
      expect((await resolveCode(code, headers, "203.0.113.98")).statusCode).toBe(429);
    }, 30_000);

    it("holds a request by id to the general limit, and says how long to wait", async () => {
      const { id } = plan("a public preview");
      const from = "203.0.113.130";
      const statuses = new Set<number>();
      for (let n = 0; n < 100; n += 1) statuses.add((await open(id, {}, from)).status);
      expect([...statuses]).toEqual([200]);
      const refused = await open(id, {}, from);
      expect({ status: refused.status, body: JSON.parse(refused.body) }).toEqual({
        status: 429, body: { error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: { retryAfterSeconds: 60 } },
      });
    }, 60_000);
  });

  describe("the document", () => {
    it.each(["dinner", "theatre", "empty", "odd-values", "group-id-odd", "numbers-replaced"])("of the %s fixture is the one written down for it, from real rows, with its report", async (name) => {
      const { rows, document, plan: about } = fixture(name);
      const report = reportOf(name);
      const assets = [...new Set(rows.map((row) => row.assetDefinitionId))];
      if (assets.length > 0) {
        await db.insert(schema.assetDefinitions).values(assets.map((id) => ({ id, name: `TEST ONLY ${id}`, category: "other", widthM: "1", depthM: "1", heightM: "1" })))
          .onConflictDoNothing();
      }
      // Ids of this run's own, so that one file can be stored more than once in
      // one database, in the file's own order: a tie in sort order goes by id.
      const prefix = randomUUID().slice(0, 24);
      const fresh = new Map(rows.map((row) => row.id).sort().map((id, n) => [id, `${prefix}${n.toString(16).padStart(12, "0")}`]));
      const renamed = rows.map((row) => ({ ...row, id: fresh.get(row.id) ?? row.id }));
      const owned = await insertPlan({ rows: renamed, ownerId: OWNER.id, name: about.name, guestCount: about.guestCount });
      // A group of text travels under the id made from it and this plan's own id.
      const opaque = new Set(report.filter(({ kind }) => kind === "group-opaque").map(({ id }) => id));
      const storedGroup = (id: string): string => {
        const details = rows.find((row) => row.id === id)?.metadata as { groupId?: unknown } | undefined;
        if (typeof details?.groupId !== "string") throw new Error("A group of text was named for a piece with none");
        return details.groupId;
      };
      const expected: PlanDocumentV1 = { ...document, room: { ...document.room, pieces: document.room.pieces.map((piece) => ({
        ...piece, id: fresh.get(piece.id) ?? piece.id, ...(opaque.has(piece.id) ? { groupId: opaqueGroup(owned.id, storedGroup(piece.id)) } : {}),
      })) } };
      const reported = report.map((one) => ({ ...one, id: fresh.get(one.id) ?? one.id }));

      const envelope = envelopeOf(await open(owned.id, headersFor({ user: OWNER })));
      expect(envelope.document).toEqual(expected);
      expect(envelope.decisions).toEqual(reported);
      expect(envelope.digest).toBe(planDocumentDigest(expected));
      expect(envelope.plan).toMatchObject({ name: about.name, guestCount: about.guestCount });

      await db.update(schema.configurations).set({ isPublicPreview: true, userId: null }).where(eq(schema.configurations.id, owned.id));
      const byLink = envelopeOf(await open(owned.id));
      expect(byLink.document).toEqual(withNotesWithheld(expected));
      expect(byLink.decisions).toEqual(reported.filter(({ kind }) => kind !== "note-unreadable"));
    });

    it("keeps every group of text a plan's rows hold under one opaque id, for every reader and on every read, and never the text", async () => {
      // Any text is a group to the older planner, which moves a table and its chairs together by it. A text the
      // document cannot hold may be a person's words, so it travels as an id made from it, and is written nowhere.
      const TEXTS = ["CANARYGROUP top table", "CANARYGROUP@north", ""];
      const made = (prefix: string): PlanRow[] => TEXTS.flatMap((groupId, n) => [TABLE, CHAIR, CHAIR].map((asset, m): PlanRow => ({
        id: `${prefix}${(n * 3 + m).toString(16).padStart(12, "0")}`, assetDefinitionId: asset, positionX: `${String(n * 3)}.000`, positionY: "0.000",
        positionZ: `${String(m)}.000`, rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: n * 3 + m, metadata: { groupId, clothed: false },
      })));
      const rows = made(randomUUID().slice(0, 24));
      const preview = await insertPlan({ rows, preview: true });
      const again = await insertPlan({ rows: made(randomUUID().slice(0, 24)), preview: true });
      const readers: readonly (readonly [string, string, Record<string, string>])[] = [
        ["a link, by id", preview.id, headersFor({})], ["a link, by code", preview.code, headersFor({})],
        ["its maker", preview.id, headersFor({ secret: "its own" }, preview)], ["the venue's staff", preview.code, headersFor({ user: STAFF })],
      ];
      lines.length = 0;
      for (const [who, ref, headers] of readers) {
        for (const read of [1, 2]) {
          const answer = await open(ref, headers);
          const { document, decisions } = envelopeOf(answer);
          const where = `${who}, read ${String(read)}`;
          expect(document.room.pieces.map((piece) => piece.groupId), where).toEqual(TEXTS.flatMap((text) => [1, 2, 3].map(() => opaqueGroup(preview.id, text))));
          expect(decisions, where).toEqual(rows.map((row) => ({ id: row.id, kind: "group-opaque", field: "groupId" })));
          expect(answer.body.includes("CANARYGROUP"), where).toBe(false);
        }
      }
      // Another plan's same text is another id.
      const elsewhere = envelopeOf(await open(again.id)).document.room.pieces.map((piece) => piece.groupId);
      expect(elsewhere).toEqual(TEXTS.flatMap((text) => [1, 2, 3].map(() => opaqueGroup(again.id, text))));
      expect(elsewhere.some((id) => id === opaqueGroup(preview.id, TEXTS[0] ?? ""))).toBe(false);
      // Written down by field and count only.
      expect(lines.join("").includes("CANARYGROUP")).toBe(false);
      expect(lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line["event"] === "plan.values_do_not_fit").at(-1))
        .toMatchObject({ fields: ["groupId"], count: 9 });
    });

    it("opens whole for a plan that already has more pieces than a save may hold", async () => {
      const count = PLAN_DOCUMENT_LIMITS.pieces + 50;
      const prefix = randomUUID().slice(0, 24);
      const rows = Array.from({ length: count }, (_, n): PlanRow => ({
        id: `${prefix}${n.toString(16).padStart(12, "0")}`, assetDefinitionId: CHAIR, positionX: (n / 100 - 5).toFixed(3), positionY: "0", positionZ: "0",
        rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: n, metadata: { clothed: false },
      }));
      const { id } = await insertPlan({ rows, ownerId: OWNER.id });
      const envelope = envelopeOf(await open(id, headersFor({ user: OWNER })));
      expect(envelope.document.room.pieces.map((piece) => piece.id)).toEqual(rows.map((row) => row.id));
      expect(envelope.limits.pieces).toBe(1000);
    }, 30_000);

    it("is what the maker's planner saved, through today's save and back", async () => {
      const made = await server.inject({ method: "POST", url: "/public/configurations", payload: { spaceId: hallId } });
      const { id, claimSecret, revision } = made.json<{ data: { id: string; claimSecret: string; revision: number } }>().data;
      const headers = { "x-plan-claim-secret": claimSecret };
      const details = { clothed: true, clothStyle: "white", tableSetting: "dinner", chairStyle: null, centerpiece: null, groupId: null, displayLabel: "Table 1", notes: NOTE };
      const saved = await server.inject({ method: "POST", url: `/public/configurations/${id}/objects/batch`, headers, payload: {
        expectedRevision: revision, notesIncluded: true,
        objects: [{ assetDefinitionId: TABLE, positionX: 1 / 3, positionY: 0, positionZ: -2.5, rotationY: 7.853981, scale: 1, sortOrder: 0, metadata: details }],
      } });
      expect(saved.statusCode, saved.body.slice(0, 300)).toBe(200);
      const envelope = envelopeOf(await open(id, headers));
      expect(envelope.plan.revision).toBe(revision + 1);
      const { displayLabel, ...dressing } = details;
      expect(envelope.document.room.pieces).toEqual([{
        id: expect.any(String), assetDefinitionId: TABLE, positionX: 0.333, positionY: 0, positionZ: -2.5, rotationX: 0, rotationY: 7.85398, rotationZ: 0,
        scale: 1, sortOrder: 0, ...dressing, label: displayLabel,
      }]);
    });
  });

  interface Watched {
    readonly alone: FastifyInstance;
    /** Every statement the route sent, in order, as its text: never its values. */
    readonly statements: string[];
    /** Run before each statement is sent; null for none. */
    before: ((statement: string) => Promise<void>) | null;
    readonly close: () => Promise<void>;
  }

  /** The route alone, on one connection of its own, whose statements this suite can see and stand between. */
  async function watchedRoute(name: string): Promise<Watched> {
    const { planRoutes } = await import("../routes/plans.js");
    const loading = new Pool({ connectionString: target, application_name: name, max: 1 });
    const alone = Fastify();
    const watched: Watched = {
      alone, statements: [], before: null,
      close: async () => {
        await alone.close();
        await loading.end();
      },
    };
    loading.on("connect", (client: PoolClient) => {
      const send = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
      client.query = (async (...args: unknown[]) => {
        const [first] = args;
        const statement = typeof first === "string" ? first : (first as { text: string }).text;
        watched.statements.push(statement);
        if (watched.before !== null) await watched.before(statement);
        return send(...args);
      }) as typeof client.query;
    });
    await alone.register(planRoutes, { db: drizzle(loading, { schema }) as never, codeLimit: () => Promise.resolve(), prefix: "/plans" });
    return watched;
  }

  describe("what a stranger can learn of a plan they may not open", () => {
    it("is nothing from the work done: the same statements as for no plan at all, by id and by code", async () => {
      const watched = await watchedRoute("plan_load_stranger");
      try {
        const work = async (ref: string, headers: Record<string, string>): Promise<unknown> => {
          watched.statements.length = 0;
          const response = await watched.alone.inject({ method: "GET", url: `/plans/${ref}`, headers });
          return { status: response.statusCode, body: response.json<unknown>(), statements: [...watched.statements] };
        };
        for (const kind of ["id", "code"] as const) {
          const nothing = await work(kind === "id" ? randomUUID() : nextCode(), {});
          expect(nothing).toMatchObject({ status: 404, body: SIGNED_OUT_404 });
          for (const name of ["a claimed plan", "a claimed plan, approved", "a plan a departed account left", "a deleted public preview", "a deleted claimed plan"] as const) {
            const stored = plan(name);
            for (const secret of [null, stored.secret, anotherPlansSecret]) {
              const where = `${name} by ${kind}${secret === null ? "" : ", with a secret"}`;
              expect(await work(stored[kind], secret === null ? {} : { "x-plan-claim-secret": secret }), where).toEqual(nothing);
            }
          }
        }
      } finally {
        await watched.close();
      }
    });
  });

  describe("a plan kept as one document", () => {
    interface Planted extends StoredPlan { readonly id: string; readonly secret: string }
    /** A document plan with a claim secret of its own. One of a private plan opens nothing, as with a row plan. */
    async function plant(stored: StoredPlan, kind: "preview" | "owned"): Promise<Planted> {
      const id = randomUUID();
      const secret = madeSecret();
      await plantDocumentPlan(pool, { id, venueId, spaceId: hallId, ownerId: kind === "owned" ? OWNER.id : null, isPublicPreview: kind === "preview", stored: stored.stored, notes: stored.notes });
      await db.insert(schema.configurationClaimSecrets).values({ configurationId: id, secretHash: hashClaimSecret(secret) });
      return { ...stored, id, secret };
    }
    const failuresIn = (written: readonly string[]) => written.map((line) => JSON.parse(line) as { level: number; msg: string; err?: { message?: string } })
      .filter((line) => line.level >= 50).map((line) => [line.msg, line.err?.message]);
    const INTERNAL = { status: 500, body: { error: "Internal server error.", code: "INTERNAL_ERROR" }, cacheControl: "private, no-store" };

    it("a document plan is answered from its stored document, to the last digit, with its stacks, table sets, rigid groups and services, and its digest is the one a device composes from the answer", async () => {
      await withDocumentPlans(pool, async () => {
        for (const name of STORED_PLAN_NAMES) {
          const plan = await plant(storedPlan(name), "owned");
          // Words were taken out of it three times: the count is the plan's own, and not where every plan starts.
          await pool.query("UPDATE configurations SET removals = 4 WHERE id = $1", [plan.id]);
          for (const [who, reader] of [["the owner", { user: OWNER }], ["the venue's staff", { user: STAFF }], ["a platform administrator", { user: PLATFORM }]] as const) {
            const where = `${name}, ${who}`;
            const answer = await open(plan.id, headersFor(reader));
            const envelope = envelopeOf(answer);
            // The answer as it was sent, not as a schema read it: strictly equal, and numbers to their last digit.
            expect(answer.body, where).toContain('"data"');
            expect((JSON.parse(answer.body) as { data: { document: unknown } }).data.document, where).toStrictEqual(plan.answered);
            expect(envelope.digest, where).toBe(planDocumentDigest(envelope.document));
            expect(envelope.digest, where).toBe(planDocumentDigest(plan.answered));
            expect(envelope.decisions, where).toEqual([]);
            expect(envelope.plan, where).toMatchObject({ id: plan.id, class: "owned", format: 2, revision: 1, removals: 4, guestCount: plan.stored.counts.plannedGuests ?? 0 });
            // Nothing can be saved to it from this release either.
            expect(envelope.access, where).toMatchObject({ mode: "view", viewReason: "saving-not-open", withheld: [] });
          }
        }
        // What these plans hold that their rows do not, so that an answer made from the rows is none of them.
        const [stack, services, exact, , groups] = STORED_PLAN_NAMES.map((name) => storedPlan(name).answered);
        expect(stack?.room.pieces[0]?.stacked).toHaveLength(9);
        expect(services?.room.pieces.filter((piece) => piece.tableSetting?.startsWith("service-") === true)).toHaveLength(64);
        expect(exact?.room.pieces[1]?.positionX).toBe(0.30000000000000004);
        expect([groups?.room.tableSets?.length, groups?.rigidGroups?.current.length, groups?.counts.plannedGuests]).toEqual([1, 1, 2]);
      });
    }, 30_000);

    it("a carried key is in no answer", async () => {
      await withDocumentPlans(pool, async () => {
        const plan = await plant(storedPlan("carried-keys"), "preview");
        // It is on the plan's rows and in its stored document.
        expect((await pool.query("SELECT count(*)::int AS rows FROM placed_objects WHERE configuration_id = $1 AND metadata::text LIKE '%' || $2 || '%'", [plan.id, STORED_CARRIED])).rows).toEqual([{ rows: 2 }]);
        for (const name of CALLER_NAMES) {
          const answer = await open(plan.id, headersFor(CALLERS[name], plan));
          envelopeOf(answer);
          expect(answer.body.includes("CANARYCARRIED"), name).toBe(false);
          const keys = keysIn(JSON.parse(answer.body));
          expect(["assignedTo", "another", ...NEVER_ANSWERED].filter((key) => keys.has(key)), name).toEqual([]);
        }
      });
    });

    it("a reader by link is given the same pieces, with a mark for each note", async () => {
      await withDocumentPlans(pool, async () => {
        for (const name of STORED_PLAN_NAMES) {
          const plan = await plant(storedPlan(name), "preview");
          const byLink = await open(plan.id);
          const envelope = envelopeOf(byLink);
          expect((JSON.parse(byLink.body) as { data: { document: unknown } }).data.document, name).toStrictEqual(plan.answeredByLink);
          expect([envelope.access.as, envelope.access.withheld, envelope.digest], name).toEqual(["link", ["notes", "brief"], planDocumentDigest(plan.answeredByLink)]);
          for (const word of ["CANARYNOTE", STORED_EVENT, STORED_USE]) expect(byLink.body.includes(word), `${name}: ${word}`).toBe(false);
          // The browser that made it is given every note.
          const maker = await open(plan.id, headersFor({ secret: "its own" }, plan));
          expect((JSON.parse(maker.body) as { data: { document: unknown } }).data.document, name).toStrictEqual(plan.answered);
          expect(envelopeOf(maker).access.as, name).toBe("maker");
        }
      });
    }, 30_000);

    it.each([
      ["the event alone gives a number: a reader by link is told of none, by any answer", null, "96", 96, 0],
      ["the room has a number of its own beside it: everybody is told that one", 48, "96", 48, 48],
      // Nobody gave one with the event: the number is from before, and the plan's own.
      ["the event gives none, and the plan has one from before: everybody is told that one", null, "", 40, 40],
    ])("%s", async (_what, plannedGuests, guests, count, byLink) => {
      await withDocumentPlans(pool, async () => {
        const stored = storedPlan("event-details");
        const brief = stored.stored.brief;
        if (brief === null || brief.guests !== "96") throw new Error("This event gives a number");
        const plan = await plant({ ...stored, stored: { ...stored.stored, counts: { plannedGuests }, brief: { ...brief, guests } } }, "preview");
        // As a save of that document keeps it.
        await pool.query("UPDATE configurations SET guest_count = $2 WHERE id = $1", [plan.id, count]);
        const headers = headersFor({ secret: "its own" }, plan);
        const older = async (given: Record<string, string>): Promise<unknown> => {
          const read = await server.inject({ method: "GET", url: `/public/configurations/${plan.id}`, headers: given });
          const pictured = await server.inject({ method: "POST", url: `/public/configurations/${plan.id}/thumbnail`, headers: given, payload: { thumbnailUrl: "data:image/png;base64,iVBORw0KGgo=" } });
          return [read, pictured].map((answer) => [answer.statusCode, answer.json<{ data: { guestCount: number } }>().data.guestCount]);
        };
        expect({
          byLink: envelopeOf(await open(plan.id)).plan.guestCount, maker: envelopeOf(await open(plan.id, headers)).plan.guestCount, venue: envelopeOf(await open(plan.id, headersFor({ user: STAFF }))).plan.guestCount,
          olderByLink: await older({}), olderMaker: await older(headers),
        }).toEqual({ byLink, maker: count, venue: count, olderByLink: [[200, byLink], [200, byLink]], olderMaker: [[200, count], [200, count]] });
      });
    });

    it("a note its rows hold and no document can is marked, and reported by its field to whoever is shown notes", async () => {
      await withDocumentPlans(pool, async () => {
        const stored = storedPlan("stack-of-ten");
        const [base] = stored.stored.room.pieces;
        const member = base?.stacked?.[4];
        if (base === undefined || member === undefined) throw new Error("no stack");
        const plan = await plant({ ...stored, notes: new Map([[base.id, LONG_NOTE], [member.id, LONG_NOTE]]) }, "owned");
        lines.length = 0;
        const envelope = envelopeOf(await open(plan.id, headersFor({ user: OWNER })));
        const marked = envelope.document.room.pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])]).filter((piece) => piece.noteHeld === true).map((piece) => piece.id);
        expect(marked).toEqual([base.id, member.id]);
        expect(envelope.decisions).toEqual(marked.map((id) => ({ id, kind: "note-unreadable", field: "notes" })));
        expect(lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line["event"] === "plan.values_do_not_fit"))
          .toEqual([expect.objectContaining({ fields: ["notes"], count: 2, configId: plan.id })]);
        expect(lines.join("")).not.toContain("CANARY");
        await db.update(schema.configurations).set({ isPublicPreview: true, userId: null }).where(eq(schema.configurations.id, plan.id));
        expect(envelopeOf(await open(plan.id)).decisions).toEqual([]);
      });
    });

    it("a document plan with no stored document is the server's failure, and the log names no public preview", async () => {
      await withDocumentPlans(pool, async () => {
        const preview = await plant(storedPlan("stack-of-ten"), "preview");
        const owned = await plant(storedPlan("stack-of-ten"), "owned");
        const wrong = { ...preview.stored, room: { ...preview.stored.room, pieces: [{ ...preview.stored.room.pieces[0], label: ["CANARYLABEL"], CANARYKEY: 1 }] } };
        const broken: readonly (readonly [string, (id: string) => Promise<unknown>, string])[] = [
          ["with a document that cannot be read", (id) => pool.query("UPDATE plan_documents SET document = $2::jsonb WHERE configuration_id = $1", [id, JSON.stringify(wrong)]),
            "has a stored document that cannot be read, at room.pieces.0.label (invalid_type), room.pieces.0 (unrecognized_keys)"],
          ["with none", (id) => pool.query("DELETE FROM plan_documents WHERE configuration_id = $1", [id]), "is kept as a document and has none stored"],
        ];
        for (const [what, breakIt, said] of broken) {
          for (const { id } of [preview, owned]) await breakIt(id);
          const readers: readonly (readonly [string, string, Record<string, string>, string])[] = [
            ["a link", preview.id, {}, `A public preview at venue ${venueId}`], ["its maker", preview.id, headersFor({ secret: "its own" }, preview), `A public preview at venue ${venueId}`],
            ["the owner", owned.id, headersFor({ user: OWNER }), `Plan ${owned.id}`], ["the venue's staff", owned.id, headersFor({ user: STAFF }), `Plan ${owned.id}`],
          ];
          for (const [who, id, headers, named] of readers) {
            lines.length = 0;
            const answer = await open(id, headers);
            // Never an empty plan, and never the rows: either would be saved over the plan.
            expect({ ...answer, body: JSON.parse(answer.body) as unknown }, `${who}, ${what}`).toEqual(INTERNAL);
            expect(failuresIn(lines), `${who}, ${what}`).toEqual([["request errored", `${named} ${said}`]]);
            for (const word of [preview.id, preview.secret, "CANARY"]) expect(lines.join("").includes(word), `${who}, ${what}: ${word}`).toBe(false);
          }
          // Whoever may not open the plan is told what they are told of any plan.
          for (const [headers, status, body] of [[{}, 404, SIGNED_OUT_404], [headersFor({ user: STRANGER }), 403, REFUSALS[403]]] as const) {
            lines.length = 0;
            const answer = await open(owned.id, headers);
            expect([answer.status, JSON.parse(answer.body), failuresIn(lines)], what).toEqual([status, body, []]);
          }
        }
      });
    });

    it("a document plan replaced between the load's first read and its last is answered as one version, whole", async () => {
      await withDocumentPlans(pool, async () => {
        const plan = await plant(storedPlan("carried-keys"), "owned");
        const [noted] = plan.stored.room.pieces;
        if (noted === undefined) throw new Error("no piece");
        const watched = await watchedRoute("plan_load_document_interrupted");
        const savedAt = (version: number): string => new Date(NOON - 60 * MINUTE_MS + version * 1_000).toISOString();
        /** What a save of a document does: the revision moves, the document and the plan's rows are written, in one transaction. */
        const save = async (version: number): Promise<void> => {
          const document = { ...plan.stored, room: { ...plan.stored.room, pieces: plan.stored.room.pieces.map((piece) => ({ ...piece, positionX: version })) }, counts: { plannedGuests: version } };
          const client = await pool.connect();
          try {
            await client.query("BEGIN");
            await client.query("SELECT set_config($1, 'document', true)", [PLAN_ROWS_WRITER_SETTING]);
            await client.query("UPDATE configurations SET revision = $2, guest_count = $2 WHERE id = $1", [plan.id, version]);
            await client.query("UPDATE plan_documents SET document = $2::jsonb, updated_at = $3 WHERE configuration_id = $1", [plan.id, JSON.stringify(document), savedAt(version)]);
            await client.query("UPDATE placed_objects SET metadata = metadata || jsonb_build_object('notes', $2::text) WHERE id = $1", [noted.id, `version ${String(version)}`]);
            await client.query("COMMIT");
          } finally {
            client.release();
          }
        };
        const picture = async (): Promise<unknown> => {
          const response = await watched.alone.inject({ method: "GET", url: `/plans/${plan.id}`, headers: headersFor({ user: OWNER }) });
          expect(response.statusCode, response.body.slice(0, 300)).toBe(200);
          const read = readPlanLoadResponse(response.json());
          if (read.kind !== "whole") throw new Error("A document this version cannot read");
          const { plan: opened, document } = read.envelope;
          return { revision: opened.revision, savedAt: opened.savedAt, guests: [opened.guestCount, document.counts.plannedGuests], at: [...new Set(document.room.pieces.map((piece) => piece.positionX))], note: document.room.pieces[0]?.notes };
        };
        const version = (n: number): unknown => ({ revision: n, savedAt: savedAt(n), guests: [n, n], at: [n], note: `version ${String(n)}` });
        try {
          await save(2);
          expect(await picture()).toEqual(version(2));
          const reads = watched.statements.filter((statement) => /^\s*select/iu.test(statement));
          // The plan, its document and the notes on its rows, at the least.
          expect(reads.length).toBeGreaterThanOrEqual(3);
          for (let interrupted = 1; interrupted < reads.length; interrupted += 1) {
            let seen = 0;
            watched.before = async (statement) => {
              if (!/^\s*select/iu.test(statement)) return;
              if (seen === interrupted) await save(interrupted + 2);
              seen += 1;
            };
            const during = await picture();
            watched.before = null;
            expect(seen, `before read ${String(interrupted + 1)}`).toBe(reads.length);
            expect(during, `before read ${String(interrupted + 1)}`).toEqual(version(interrupted + 1));
            expect(await picture()).toEqual(version(interrupted + 2));
          }
        } finally {
          await watched.close();
        }
      });
    }, 30_000);
  });

  // The row keeps one note and one time of sending for the whole of a review (T-1052). The moves are today's own routes,
  // made as the planner and the venue make them, so what is on the row is what those routes leave there.
  describe("a plan that has been through a review", () => {
    const OWN_WORDS = "CANARYOWN could we have the window side";
    /** A table and a chair, as a planner leaves them. */
    const planOf = (more: Omit<NewPlan, "rows"> = {}) => insertPlan({ ownerId: OWNER.id, rows: pieces().rows.slice(0, 2), ...more });
    /** A move of the review, a minute on. When it was made. */
    async function move(id: string, by: TestUser, to: string, note?: string): Promise<string> {
      nextMinute();
      const answer = await server.inject({ method: "POST", url: `/configurations/${id}/review/${to}`, headers: headersFor({ user: by }), payload: note === undefined ? {} : { note } });
      expect(answer.statusCode, `${to}: ${answer.body.slice(0, 300)}`).toBe(200);
      return new Date(clock).toISOString();
    }
    const told = async (id: string, by: TestUser = OWNER) => envelopeOf(await open(id, headersFor({ user: by })));
    const rowOf = async (id: string) => (await pool.query<{ note: string | null; sentAt: Date | null; updatedAt: Date }>(
      `SELECT review_note AS note, submitted_at AS "sentAt", updated_at AS "updatedAt" FROM configurations WHERE id = $1`, [id])).rows[0];

    it("an organiser is not shown their own words as the venue's", async () => {
      const { id } = await planOf();
      const steps: readonly (readonly [TestUser, string, string | null, string | null])[] = [
        // What the planner writes with a send, or with taking the plan back, is on the row and is not the venue's note.
        [OWNER, "submit", OWN_WORDS, null], [OWNER, "withdraw", OWN_WORDS, null], [OWNER, "submit", OWN_WORDS, null],
        [MANAGER, "start-review", null, null], [MANAGER, "request-changes", REVIEW_NOTE, REVIEW_NOTE],
        [OWNER, "submit", OWN_WORDS, null], [MANAGER, "start-review", null, null], [MANAGER, "reject", REVIEW_NOTE, REVIEW_NOTE],
      ];
      for (const [index, [by, to, written, shown]] of steps.entries()) {
        await move(id, by, to, written ?? undefined);
        const where = `step ${String(index + 1)}, ${to}`;
        expect((await rowOf(id))?.note, where).toBe(written);
        for (const reader of [OWNER, STAFF, HALLKEEPER, PLATFORM]) {
          const answer = await open(id, headersFor({ user: reader }));
          expect(envelopeOf(answer).review.note, `${reader.name} after ${where}`).toBe(shown);
          expect(answer.body.includes("CANARYOWN"), `${reader.name} after ${where}`).toBe(false);
        }
      }
    });

    it("a row plan in review says when it was sent", async () => {
      const { id } = await planOf({ sentAt: null });
      expect((await told(id)).review).toMatchObject({ status: "draft", sentAt: null, savedSinceSent: null });
      const first = await move(id, OWNER, "submit");
      expect((await told(id)).review).toMatchObject({ status: "submitted", sentAt: first, savedSinceSent: null });
      await move(id, OWNER, "withdraw");
      // Taken back it is with nobody, though the row still holds when it went.
      expect((await rowOf(id))?.sentAt?.toISOString()).toBe(first);
      expect((await told(id)).review).toMatchObject({ status: "withdrawn", sentAt: null, savedSinceSent: null });
      // Sent again it went again, and the venue's own steps with it change nothing of when.
      const second = await move(id, OWNER, "submit");
      expect(second).not.toBe(first);
      expect((await told(id)).review).toMatchObject({ status: "submitted", sentAt: second });
      for (const [to, status] of [["start-review", "under_review"], ["approve", "approved"], ["archive", "archived"]] as const) {
        await move(id, ADMIN, to);
        for (const reader of [OWNER, STAFF]) expect((await told(id, reader)).review, `${reader.name} after ${to}`).toMatchObject({ status, note: null, sentAt: second, savedSinceSent: null });
      }
      // A plan sent before anybody kept the time, as a row written by hand can be: nobody makes one up.
      const untimed = await planOf({ review: "submitted", sentAt: null });
      expect((await told(untimed.id)).review).toMatchObject({ status: "submitted", sentAt: null });
    });

    it("a document plan is saved when its document was, and not when it was sent", async () => {
      await withDocumentPlans(pool, async () => {
        const id = randomUUID();
        const { stored, notes, answered } = storedPlan("stack-of-ten");
        await plantDocumentPlan(pool, { id, venueId, spaceId: hallId, ownerId: OWNER.id, isPublicPreview: false, stored, notes });
        const savedAt = "2026-12-18T08:15:30.250Z";
        await pool.query("UPDATE plan_documents SET updated_at = $2 WHERE configuration_id = $1", [id, savedAt]);
        // Another plan's document, saved earlier: each is told its own time.
        const other = { id: randomUUID(), savedAt: "2026-12-11T19:40:00.007Z" };
        const another = storedPlan("carried-keys");
        await plantDocumentPlan(pool, { id: other.id, venueId, spaceId: hallId, ownerId: OWNER.id, isPublicPreview: false, stored: another.stored, notes: another.notes });
        await pool.query("UPDATE plan_documents SET updated_at = $2 WHERE configuration_id = $1", [other.id, other.savedAt]);
        expect((await told(other.id)).plan.savedAt).toBe(other.savedAt);
        nextMinute();
        const send = composeSend({ revision: 1, removals: 1, digest: planDocumentDigest(answered) });
        const { sentAt: sent } = sentAnswer(await withSendingOpen(pool, () => sendPlan(server, id, send, headersFor({ user: OWNER }))));
        expect(sent).toBe(new Date(clock).toISOString());
        expect(await told(id)).toMatchObject({ plan: { format: 2, savedAt }, review: { status: "submitted", sentAt: sent } });
        const started = await move(id, MANAGER, "start-review");
        expect((await rowOf(id))?.updatedAt.toISOString()).toBe(started);
        expect(await told(id)).toMatchObject({ plan: { savedAt }, review: { status: "under_review", sentAt: sent } });
        // Saved once more, by the venue's own admin while the venue has it: that is a save.
        const again = "2026-12-19T07:00:00.001Z";
        await pool.query("UPDATE plan_documents SET updated_at = $2 WHERE configuration_id = $1", [id, again]);
        expect((await told(id)).plan.savedAt).toBe(again);
      });
    });
  });

  describe("a save that lands in the middle of a load", () => {
    it("is wholly in the answer or wholly out of it", async () => {
      const made = pieces();
      // Sent back, so that the note on its row is the venue's and in the answer: each save here writes that too.
      const { id, secret } = await insertPlan({ rows: made.rows, preview: true, review: "changes_requested" });

      // One connection for the load, whose statements this suite can stand between.
      const watched = await watchedRoute("plan_load_interrupted");
      const { alone, statements } = watched;

      /** What today's save does: the revision moves and every piece is written, in one transaction. */
      const save = async (x: string): Promise<void> => {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          await client.query("UPDATE configurations SET revision = revision + 1, name = $2::text, review_note = $2::text WHERE id = $1", [id, `saved at ${x}`]);
          await client.query("UPDATE placed_objects SET position_x = $2::numeric, coordinate_write_token = gen_random_uuid() WHERE configuration_id = $1", [id, x]);
          await client.query("COMMIT");
        } finally {
          client.release();
        }
      };
      const picture = async (): Promise<unknown> => {
        const response = await alone.inject({ method: "GET", url: `/plans/${id}`, headers: { "x-plan-claim-secret": secret } });
        expect(response.statusCode, response.body.slice(0, 300)).toBe(200);
        const read = readPlanLoadResponse(response.json());
        if (read.kind !== "whole") throw new Error("A document this version cannot read");
        const { plan: opened, review, document } = read.envelope;
        return { revision: opened.revision, name: opened.name, note: review.note, at: [...new Set(document.room.pieces.map((piece) => piece.positionX))] };
      };

      try {
        await save("1.000");
        expect(await picture()).toEqual({ revision: 8, name: "saved at 1.000", note: "saved at 1.000", at: [1] });
        const reads = statements.filter((statement) => /^\s*select/iu.test(statement));
        expect(reads.length).toBeGreaterThanOrEqual(3);

        // A save that commits before each statement after the first, in turn:
        // the load is the version it began on, never one's revision with the other's pieces.
        let revision = 8;
        for (let interrupted = 1; interrupted < reads.length; interrupted += 1) {
          let seen = 0;
          const x = `${String(interrupted + 1)}.000`;
          watched.before = async (statement) => {
            if (!/^\s*select/iu.test(statement)) return;
            if (seen === interrupted) await save(x);
            seen += 1;
          };
          const during = await picture();
          watched.before = null;
          expect(seen, `before read ${String(interrupted + 1)}`).toBe(reads.length);
          const was = `${String(interrupted)}.000`;
          expect(during, `before read ${String(interrupted + 1)}`).toEqual({ revision, name: `saved at ${was}`, note: `saved at ${was}`, at: [interrupted] });
          revision += 1;
          expect(await picture()).toEqual({ revision, name: `saved at ${x}`, note: `saved at ${x}`, at: [interrupted + 1] });
        }
      } finally {
        await watched.close();
      }
    }, 30_000);
  });

  describe("what is written down of a load", () => {
    it("is neither the plan's id nor its code nor its secret, and of a value that does not fit only its field", async () => {
      const { id, code, secret } = plan("a public preview");
      lines.length = 0;
      envelopeOf(await open(id, { "x-plan-claim-secret": secret }));
      envelopeOf(await open(code));
      const written = lines.join("");
      expect(lines.length).toBeGreaterThan(0);
      expect(written).toContain("/plans/:token");
      for (const word of [id, code, secret, "CANARY"]) expect(written.includes(word), word).toBe(false);

      const warning = { event: "plan.values_do_not_fit", fields: ["displayLabel", "notes"], count: 2 };
      const warned = (): Record<string, unknown>[] => lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line["event"] === warning.event);
      expect(warned()).toEqual([expect.objectContaining(warning), expect.objectContaining(warning)]);

      // An owned plan's id opens nothing by itself, so its line says which plan to look at.
      lines.length = 0;
      envelopeOf(await open(plan("a claimed plan").id, headersFor({ user: OWNER })));
      expect(warned()).toEqual([expect.objectContaining({ ...warning, configId: plan("a claimed plan").id })]);
      expect(lines.join("")).not.toContain("CANARY");
    });
  });
});
