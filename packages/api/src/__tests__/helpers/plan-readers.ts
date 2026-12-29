import { randomUUID } from "node:crypto";
import type { ConfigurationReviewStatus } from "@omnitwin/types";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool, type PoolClient } from "pg";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { PlanSaving } from "../../services/plan-save-admit.js";
import { hashClaimSecret } from "../../services/configuration-claim-secrets.js";
import { releaseOwnedWork } from "../../services/offboarding.js";

// ---------------------------------------------------------------------------
// Every kind of plan and every kind of reader, in a disposable test database,
// and the servers they are asked of (tests only).
//
// The two tables of plan-load-postgres.test.ts, which holds what the load
// answers each reader of each plan, written down by hand. A suite that uses
// these holds another route to the load's own answers, so it needs the plans
// and the readers and not those answers.
//
// Every word a plan holds is a CANARY found nowhere else, so that an answer
// or a log line that holds one is seen.
// ---------------------------------------------------------------------------

/** The disposable platform database a suite was given, or undefined: the suite then skips. Any other database is refused. */
export function disposablePlatformDatabase(suite: string): string | undefined {
  const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
  if (target === undefined) return undefined;
  const parsed = new URL(target);
  // 55477 is the platform gate's cluster; 55476 the other hosted checks'.
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || !["55476", "55477"].includes(parsed.port)
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error(`${suite} require the explicit disposable platform database`);
  }
  return target;
}

/** The whole API on that database. Every line it writes goes to `write`; .env is never consulted. */
export async function serverOn(target: string, write: (line: string) => void): Promise<FastifyInstance> {
  process.env["DATABASE_URL"] = target;
  process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";
  process.env["CLERK_SECRET_KEY"] = "sk_test_dummy";
  const { buildServer } = await import("../../index.js");
  const server: FastifyInstance = await buildServer(undefined, { logStream: { write } });
  return server;
}

export interface WatchedRoutes {
  readonly alone: FastifyInstance;
  /** Every statement the routes sent, in order, as its text: never its values. */
  readonly statements: string[];
  readonly close: () => Promise<void>;
}

/** The plan routes alone, on one connection of their own, whose statements a suite can see. */
export async function watchedPlanRoutes(target: string, name: string, saving?: PlanSaving | ((db: Database) => PlanSaving)): Promise<WatchedRoutes> {
  const { planRoutes } = await import("../../routes/plans.js");
  const reading = new Pool({ connectionString: target, application_name: name, max: 1 });
  const statements: string[] = [];
  reading.on("connect", (client: PoolClient) => {
    const send = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
    client.query = ((...args: unknown[]) => {
      const [first] = args;
      statements.push(typeof first === "string" ? first : (first as { text: string }).text);
      return send(...args);
    }) as typeof client.query;
  });
  const alone = Fastify();
  const db = drizzle(reading, { schema }) as never;
  await alone.register(planRoutes, { db, codeLimit: () => Promise.resolve(), saving: typeof saving === "function" ? saving(db) : saving, prefix: "/plans" });
  return {
    alone, statements,
    close: async () => {
      await alone.close();
      await reading.end();
    },
  };
}

export const PLAN_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
export const PLAN_CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
export const HALL_OUTLINE = [{ x: -10.57, y: -5.295 }, { x: 10.57, y: -5.295 }, { x: 10.57, y: 5.295 }, { x: -10.57, y: 5.295 }];
/** The one venue whose hall Studio furnishes. A venue's slug is unique, so a suite borrows it and gives it back. */
const FURNISHED_VENUE = "trades-hall-glasgow";

export interface TestReader {
  readonly id: string; readonly email: string; readonly name: string; readonly role: string;
  readonly platformRole: "none" | "admin"; readonly venueId: string | null;
}
type ReaderName = "owner" | "stranger" | "departed" | "admin" | "manager" | "staff" | "hallkeeper" | "sales" | "otherStaff" | "otherAdmin" | "platform";

/** Who asks: an account, a claim secret, both or neither. */
export interface PlanAsker { readonly user?: ReaderName; readonly secret?: "its own" | "another plan's" | { readonly text: string } }

export const PLAN_ASKERS = {
  "its maker": { secret: "its own" },
  "its maker, signed in": { secret: "its own", user: "stranger" },
  "a link": {},
  "a link, with a made-up secret": { secret: { text: "not-the-secret-this-plan-was-given" } },
  "the maker of another plan": { secret: "another plan's" },
  "somebody signed in": { user: "stranger" },
  "the owner": { user: "owner" },
  "the venue's admin": { user: "admin" },
  "the venue's manager": { user: "manager" },
  "the venue's staff": { user: "staff" },
  "the venue's hallkeeper": { user: "hallkeeper" },
  "the venue's sales": { user: "sales" },
  "another venue's staff": { user: "otherStaff" },
  "another venue's admin": { user: "otherAdmin" },
  "a platform administrator": { user: "platform" },
} as const satisfies Record<string, PlanAsker>;
export type PlanAskerName = keyof typeof PLAN_ASKERS;
export const PLAN_ASKER_NAMES = Object.keys(PLAN_ASKERS) as PlanAskerName[];

interface PlanKind {
  readonly owner: "owner" | "departed" | null;
  readonly preview?: true;
  readonly review: ConfigurationReviewStatus;
  readonly deleted?: true;
  readonly room?: "saloon";
}
export const PLAN_KINDS = {
  "a public preview": { owner: null, preview: true, review: "draft" },
  "a public preview, sent": { owner: null, preview: true, review: "submitted" },
  "a public preview, approved": { owner: null, preview: true, review: "approved" },
  "a claimed plan": { owner: "owner", review: "draft" },
  "a claimed plan, sent back": { owner: "owner", review: "changes_requested" },
  "a claimed plan, sent": { owner: "owner", review: "submitted" },
  "a claimed plan, in review": { owner: "owner", review: "under_review" },
  "a claimed plan, approved": { owner: "owner", review: "approved" },
  "a claimed plan, archived": { owner: "owner", review: "archived" },
  "a claimed plan, turned down": { owner: "owner", review: "rejected" },
  "a claimed plan, taken back": { owner: "owner", review: "withdrawn" },
  "a claimed plan in a room that is not furnished": { owner: "owner", review: "draft", room: "saloon" },
  "a claimed plan, sent, in a room that is not furnished": { owner: "owner", review: "submitted", room: "saloon" },
  "a plan a departed account left": { owner: "departed", review: "draft" },
  "a deleted public preview": { owner: null, preview: true, review: "draft", deleted: true },
  "a deleted claimed plan": { owner: "owner", review: "draft", deleted: true },
} as const satisfies Record<string, PlanKind>;
export type PlanKindName = keyof typeof PLAN_KINDS;
export const PLAN_KIND_NAMES = Object.keys(PLAN_KINDS) as PlanKindName[];

const ITS_MAKER: readonly PlanAskerName[] = ["its maker", "its maker, signed in"];
const ITS_OWNER: readonly PlanAskerName[] = ["the owner"];
/**
 * Who may give out links that show each plan, written down by hand: whoever made a plan that is nobody's, the owner of
 * one that is somebody's, and who looks after the plans at a venue for one that is the venue's own. Nobody who only
 * reads a plan, whoever they are.
 */
export const MAY_SHARE: Readonly<Record<PlanKindName, readonly PlanAskerName[]>> = {
  "a public preview": ITS_MAKER,
  "a public preview, sent": ITS_MAKER,
  "a public preview, approved": ITS_MAKER,
  "a claimed plan": ITS_OWNER,
  "a claimed plan, sent back": ITS_OWNER,
  "a claimed plan, sent": ITS_OWNER,
  "a claimed plan, in review": ITS_OWNER,
  "a claimed plan, approved": ITS_OWNER,
  "a claimed plan, archived": ITS_OWNER,
  "a claimed plan, turned down": ITS_OWNER,
  "a claimed plan, taken back": ITS_OWNER,
  "a claimed plan in a room that is not furnished": ITS_OWNER,
  "a claimed plan, sent, in a room that is not furnished": ITS_OWNER,
  "a plan a departed account left": ["the venue's admin", "the venue's manager", "the venue's staff"],
  "a deleted public preview": [],
  "a deleted claimed plan": [],
};

/** How many of the 240 meetings of a plan and a reader open it: three previews to all fifteen, ten claimed plans to six each, a departed account's to five. */
export const PLAN_MEETINGS_OPEN = 3 * 15 + 10 * 6 + 5;

export interface PlantedPlan { readonly id: string; readonly code: string; readonly secret: string }

export interface NewPlantedPlan {
  readonly ownerId?: string | null; readonly preview?: boolean; readonly review?: ConfigurationReviewStatus; readonly deleted?: boolean;
  readonly venueId?: string; readonly spaceId?: string;
  /** What its one dining table is called. "Table 1" is the number Studio gives it too, so the plan may be adopted. */
  readonly tableLabel?: string;
}

export interface PlansAndReaders {
  readonly venueId: string; readonly otherVenueId: string; readonly hallId: string;
  readonly readers: Readonly<Record<ReaderName, TestReader>>;
  readonly plan: (name: PlanKindName) => PlantedPlan;
  readonly insertPlan: (plan: NewPlantedPlan) => Promise<PlantedPlan>;
  /** The headers this asker sends for this plan. */
  readonly headersFor: (asker: PlanAsker, plan?: PlantedPlan) => Record<string, string>;
  /** Gives the venue's slug back, for the next suite and the next run. */
  readonly giveBack: () => Promise<void>;
}

/** Every word a planted plan holds, and its picture and instructions, which no route of a plan answers. */
export const PLAN_WORDS = {
  note: "CANARYNOTE nut allergy, seat by the door",
  centrepiece: "CANARYCENTREPIECE low winter greens",
  reviewNote: "CANARYREVIEW move the bar off the fire exit",
  instructions: "CANARYINSTRUCTIONS two wheelchair users at the top table",
  carried: "CANARYCARRIED another service's word",
  name: "CANARYNAME the winter dinner",
} as const;

/** When each planted plan last went to the venue, whatever state it is in: nothing takes that off a plan's row again. */
export const PLAN_SENT_AT = "2026-12-18T14:32:05.678Z";

const CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

export async function plantPlansAndReaders(pool: Pool, db: NodePgDatabase<typeof schema>, savedAt: Date): Promise<PlansAndReaders> {
  const venueId = randomUUID();
  const otherVenueId = randomUUID();
  const hallId = randomUUID();
  const saloonId = randomUUID();
  const giveBack = async (): Promise<void> => {
    await pool.query("UPDATE venues SET slug = id::text WHERE slug = $1", [FURNISHED_VENUE]);
  };
  // A run that was stopped before it gave the slug back would otherwise fail every run after it.
  await giveBack();
  await db.insert(schema.venues).values([
    { id: venueId, name: "TEST ONLY plan venue", slug: FURNISHED_VENUE, address: "Disposable fixture" },
    { id: otherVenueId, name: "TEST ONLY other plan venue", slug: otherVenueId, address: "Disposable fixture" },
  ]);
  const room = { venueId, widthM: "21.14", lengthM: "10.59", heightM: "6.70", floorPlanOutline: HALL_OUTLINE };
  await db.insert(schema.spaces).values([
    { ...room, id: hallId, name: "Grand Hall", slug: "grand-hall" },
    { ...room, id: saloonId, name: "Saloon", slug: "saloon" },
  ]);

  const reader = (role: string, at: string | null, platformRole: "none" | "admin" = "none"): TestReader => {
    const id = randomUUID();
    return { id, email: `${id}@example.test`, name: `TEST ONLY ${role}`, role, platformRole, venueId: at };
  };
  const readers: Record<ReaderName, TestReader> = {
    owner: reader("client", null), stranger: reader("client", null), departed: reader("staff", venueId),
    admin: reader("admin", venueId), manager: reader("manager", venueId), staff: reader("staff", venueId),
    hallkeeper: reader("hallkeeper", venueId), sales: reader("sales", venueId),
    otherStaff: reader("staff", otherVenueId), otherAdmin: reader("admin", otherVenueId), platform: reader("client", null, "admin"),
  };
  await db.insert(schema.users).values(Object.values(readers).map((one) => ({ ...one, clerkId: `user_${one.id.replaceAll("-", "")}` })));
  await db.insert(schema.assetDefinitions).values([
    { id: PLAN_TABLE, name: "TEST ONLY table", category: "table", widthM: "1.83", depthM: "1.83", heightM: "0.76" },
    { id: PLAN_CHAIR, name: "TEST ONLY chair", category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" },
  ]).onConflictDoNothing();

  // Four characters that no plan's code in this database begins with. Only drawn, they were once those of plans that stood there already.
  const drawn = (): string => Array.from({ length: 4 }, () => CODE_ALPHABET.charAt(Math.floor(Math.random() * CODE_ALPHABET.length))).join("");
  const taken = async (first: string): Promise<boolean> =>
    (await pool.query("SELECT 1 FROM configurations WHERE left(short_code, 4) = $1 LIMIT 1", [first])).rows.length > 0;
  let run = drawn();
  while (await taken(run)) run = drawn();
  let codes = 0;
  const nextCode = (): string => {
    codes += 1;
    return `${run}${CODE_ALPHABET.charAt(Math.floor(codes / CODE_ALPHABET.length))}${CODE_ALPHABET.charAt(codes % CODE_ALPHABET.length)}`;
  };

  const insertPlan = async (plan: NewPlantedPlan): Promise<PlantedPlan> => {
    const id = randomUUID();
    const code = nextCode();
    const secret = `CANARYSECRET-${randomUUID()}`;
    await db.insert(schema.configurations).values({
      id, shortCode: code, venueId: plan.venueId ?? venueId, spaceId: plan.spaceId ?? hallId, userId: plan.ownerId ?? null, name: PLAN_WORDS.name,
      isPublicPreview: plan.preview ?? false, visibility: plan.preview === true ? "public" : "private", layoutStyle: "custom",
      reviewStatus: plan.review ?? "draft", reviewNote: PLAN_WORDS.reviewNote, submittedAt: new Date(PLAN_SENT_AT), guestCount: 48, revision: 7,
      thumbnailUrl: "data:image/png;base64,CANARYPICTURE", metadata: { instructions: { accessNotes: PLAN_WORDS.instructions } }, updatedAt: savedAt,
      deletedAt: plan.deleted === true ? savedAt : null,
    });
    // Kept for every plan, as in the load's own suite, so that holding it is seen to open nothing but a public preview.
    await db.insert(schema.configurationClaimSecrets).values({ configurationId: id, secretHash: hashClaimSecret(secret) });
    const groupId = randomUUID();
    await db.insert(schema.placedObjects).values([
      { id: randomUUID(), configurationId: id, assetDefinitionId: PLAN_TABLE, positionX: "-4.000", positionY: "0", positionZ: "-1.250", sortOrder: 0, coordinateWriteToken: randomUUID(),
        metadata: { clothed: true, clothStyle: "white", tableSetting: "dinner", centerpiece: PLAN_WORDS.centrepiece, groupId, displayLabel: plan.tableLabel ?? "Table 1", notes: PLAN_WORDS.note } },
      { id: randomUUID(), configurationId: id, assetDefinitionId: PLAN_CHAIR, positionX: "-2.650", positionY: "0", positionZ: "-1.250", sortOrder: 1, coordinateWriteToken: randomUUID(),
        metadata: { clothed: false, groupId, eventArchitectCandidateId: PLAN_WORDS.carried } },
    ]);
    return { id, code, secret };
  };

  // A public preview made in another browser, whose secret opens no plan but its own.
  const elsewhere = await insertPlan({ preview: true });
  const planted = new Map<PlanKindName, PlantedPlan>();
  for (const name of PLAN_KIND_NAMES) {
    const kind: PlanKind = PLAN_KINDS[name];
    planted.set(name, await insertPlan({
      ownerId: kind.owner === null ? null : readers[kind.owner].id, preview: kind.preview ?? false, review: kind.review, deleted: kind.deleted ?? false,
      ...(kind.room === "saloon" ? { spaceId: saloonId } : {}),
    }));
  }
  // As it happens when an account goes: its layouts are left with no owner.
  await db.transaction((tx) => releaseOwnedWork(tx, readers.departed.id));

  return {
    venueId, otherVenueId, hallId, readers, insertPlan, giveBack,
    plan: (name) => {
      const found = planted.get(name);
      if (found === undefined) throw new Error(`No plan: ${name}`);
      return found;
    },
    headersFor: (asker, plan) => {
      const presented = asker.secret;
      if (presented === "its own" && plan === undefined) throw new Error("Whose secret?");
      const secret = presented === undefined ? undefined
        : presented === "its own" ? plan?.secret
        : presented === "another plan's" ? elsewhere.secret
        : presented.text;
      return {
        ...(asker.user === undefined ? {} : { authorization: `Bearer ${JSON.stringify(readers[asker.user])}` }),
        ...(secret === undefined ? {} : { "x-plan-claim-secret": secret }),
      };
    },
  };
}
