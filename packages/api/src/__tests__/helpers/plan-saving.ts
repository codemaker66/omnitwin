import { randomUUID } from "node:crypto";
import { PlanEnvelopeV1Schema, planDocumentDigest, type PlanDocumentV1, type PlanEnvelopeV1, type PlanWithheldSection } from "@omnitwin/types";
import { planIdOfSecret } from "@omnitwin/types/plan-new-id";
import type { PlanNewRequest, PlanSaveRequest, PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { planSaveId } from "@omnitwin/types/plan-save-id";
import { eq } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { FastifyInstance } from "fastify";
import { Pool, type PoolClient } from "pg";
import { vi } from "vitest";
import * as schema from "../../db/schema.js";
import { hashClaimSecret } from "../../services/configuration-claim-secrets.js";
import { setPlanSwitches } from "../../services/plan-switches.js";
import { plantDocumentPlan, withDocumentPlans } from "./document-plan.js";
import { plantPlansAndReaders, serverOn, type PlantedPlan, type PlansAndReaders } from "./plan-readers.js";
import type { StoredPlan } from "./stored-plans.js";

// ---------------------------------------------------------------------------
// A device that makes, opens and saves a plan kept as one document, and the
// database and the API it does so on (tests only).
//
// What a device sends is composed here from what the load answered it and from
// nothing else, as the bridge composes it: the digest, the revision, the count
// of removals and the sections withheld are those of its own copy.
// ---------------------------------------------------------------------------

/** What a device holds of a plan it has opened. */
export interface DeviceCopy {
  readonly planId: string; readonly revision: number; readonly removals: number;
  readonly withheld: readonly PlanWithheldSection[]; readonly digest: string;
  /** As it would be sent back unchanged. */
  readonly document: PlanSentDocumentV1;
}

/** A document as a device sends it: a mark that a note is held never travels back. */
export function asSent(document: PlanDocumentV1): PlanSentDocumentV1 {
  const bare = <Piece extends { readonly noteHeld?: true | undefined }>({ noteHeld: _mark, ...piece }: Piece): Omit<Piece, "noteHeld"> => piece;
  const pieces = document.room.pieces.map((piece) => (piece.stacked === undefined ? bare(piece) : { ...bare(piece), stacked: piece.stacked.map(bare) }));
  return { ...document, room: { ...document.room, pieces } } as PlanSentDocumentV1;
}

export const copyOf = (envelope: PlanEnvelopeV1): DeviceCopy => ({
  planId: envelope.plan.id, revision: envelope.plan.revision, removals: envelope.plan.removals,
  withheld: envelope.access.withheld, digest: envelope.digest, document: asSent(envelope.document),
});

export interface ComposedSave { readonly saveId: string; readonly body: PlanSaveRequest }

const carriesNote = (document: PlanSentDocumentV1): boolean =>
  document.room.pieces.some((piece) => [piece, ...(piece.stacked ?? [])].some(({ notes }) => notes !== undefined && notes !== ""));

/** A save of `document` made from `copy`: whole, with the digest and the id that are its own, `changes` counted in. */
export function composeSave(copy: DeviceCopy, document: PlanSentDocumentV1 = copy.document, changes: Partial<PlanSaveRequest> = {}): ComposedSave {
  const body: PlanSaveRequest = {
    expectedRevision: copy.revision, baseDigest: copy.digest, previousSaveIds: [], withheld: copy.withheld, removals: copy.removals,
    digest: planDocumentDigest(document), document, client: { bridge: "bridge 1.0.0", studio: "studio 2026.12" }, ...changes,
  };
  const { expectedRevision, digest, withheld } = body;
  const random = withheld.includes("notes") && carriesNote(document);
  return { saveId: random ? randomUUID() : planSaveId({ planId: copy.planId, expectedRevision, digest, withheld }), body };
}

type Pieces = PlanSentDocumentV1["room"]["pieces"];
/** The document with its pieces changed, and nothing else. */
export const withPieces = (document: PlanSentDocumentV1, change: (pieces: Pieces) => Pieces): PlanSentDocumentV1 =>
  ({ ...document, room: { ...document.room, pieces: change(document.room.pieces) } });

/** Every loose piece a little further along the room: enough to be another place in its row, never enough to leave the floor. */
export const nudged = (document: PlanSentDocumentV1, by = 0.25): PlanSentDocumentV1 =>
  withPieces(document, (pieces) => pieces.map((piece) => ({ ...piece, positionX: piece.positionX > 0 ? piece.positionX - by : piece.positionX + by })));

/** A request for a new plan in the hall that Studio furnishes, under an id of its own unless one is given. */
export const newPlan = (change: Partial<PlanNewRequest> = {}): PlanNewRequest => ({ id: randomUUID(), venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall", ...change });

/** The same as a device composes it for whoever these headers speak for: with nobody signed in, the plan's id is the one the browser's secret gives. */
export function newPlanFor(headers: Readonly<Record<string, string>>, change: Partial<PlanNewRequest> = {}): PlanNewRequest {
  const secret = headers["x-plan-claim-secret"];
  return newPlan({ ...(headers["authorization"] === undefined && secret !== undefined ? { id: planIdOfSecret(secret) } : {}), ...change });
}

export type Answered = Awaited<ReturnType<FastifyInstance["inject"]>>;

/** Everything the database holds of a plan, as text, so that two readings can be compared whole. The picture is left out. */
export async function everythingStoredOf(pool: Pool | PoolClient, planId: string): Promise<string> {
  const { rows } = await pool.query<{ held: unknown }>(
    `SELECT jsonb_build_object(
       'plan', (SELECT to_jsonb(c) - 'thumbnail_url' FROM configurations c WHERE c.id = $1),
       'document', (SELECT to_jsonb(d) FROM plan_documents d WHERE d.configuration_id = $1),
       'saves', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.revision) FROM plan_document_saves s WHERE s.configuration_id = $1),
       'history', (SELECT jsonb_agg(to_jsonb(h) ORDER BY h.revision) FROM configuration_layout_revisions h WHERE h.configuration_id = $1),
       'rows', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM placed_objects p WHERE p.configuration_id = $1)) AS held`,
    [planId],
  );
  return JSON.stringify(rows[0]?.held);
}

/**
 * Whether a suite of saves runs every combination it has, as a longer run does, or the cover of them that the platform
 * gate has time for. Its cases are made from this, so none is ever skipped.
 */
export const WHOLE_RUN = process.env["VENVIEWER_PLAN_SAVE_RUN"] === "whole";

export interface PlantOptions {
  readonly ownerId?: string | null; readonly preview?: boolean; readonly review?: string; readonly spaceId?: string; readonly venueId?: string;
  readonly removals?: number; readonly savedAt?: Date;
}

export interface SavingBench {
  readonly pool: Pool; readonly db: NodePgDatabase<typeof schema>; readonly server: FastifyInstance; readonly them: PlansAndReaders;
  /** Every line the API wrote. */
  readonly lines: string[];
  /** A minute on: the window of every limit counted by the minute is over. */
  readonly nextMinute: () => void;
  /** An hour on: so is that of the limit on making plans. */
  readonly nextHour: () => void;
  /** Runs a case alone with its document plans, with the save route open, and closes it again. */
  readonly whileOpen: <T>(work: () => Promise<T>) => Promise<T>;
  /** A document plan of the hall, with the secret of the browser that made it. The venue's own unless said. */
  readonly plant: (plan: StoredPlan, options?: PlantOptions) => Promise<PlantedPlan>;
  /** What a reader is answered when they open the plan, which must open. */
  readonly open: (planId: string, headers: Record<string, string>) => Promise<PlanEnvelopeV1>;
  readonly send: (planId: string, save: ComposedSave, headers: Record<string, string>, on?: FastifyInstance) => Promise<Answered>;
  /** Asks for a new plan: from an address nobody else has unless one is given, so that no case draws on another's allowance. */
  readonly make: (request: PlanNewRequest, headers: Record<string, string>, options?: { readonly from?: string; readonly on?: FastifyInstance }) => Promise<Answered>;
  readonly close: () => Promise<void>;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** The API on the disposable database, its plans and its readers. The clock is the bench's own, so that no limiter's window outlasts a case. */
export async function savingBench(target: string, name: string): Promise<SavingBench> {
  const started = Date.now();
  let clock = started;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(clock);
  const pool = new Pool({ connectionString: target, application_name: `${name}_${randomUUID()}`, max: 5 });
  const db = drizzle(pool, { schema });
  const them = await plantPlansAndReaders(pool, db, new Date(started - 3 * MINUTE_MS));
  const lines: string[] = [];
  const server = await serverOn(target, (line) => { lines.push(line); });
  const later = (ms: number): void => {
    clock += ms + 1_000;
    vi.setSystemTime(clock);
  };
  let addresses = 0;
  const nextAddress = (): string => {
    addresses += 1;
    return `10.9.${String(Math.floor(addresses / 250))}.${String(1 + addresses % 250)}`;
  };

  return {
    pool, db, server, them, lines,
    nextMinute: () => { later(MINUTE_MS); },
    nextHour: () => { later(HOUR_MS); },
    whileOpen: (work) => withDocumentPlans(pool, async () => {
      await setPlanSwitches(db as never, { saveRoute: "open" }, "TEST ONLY saving suite");
      try {
        return await work();
      } finally {
        await setPlanSwitches(db as never, { saveRoute: "closed" }, "TEST ONLY saving suite");
      }
    }),
    plant: async (plan, options = {}) => {
      const id = randomUUID();
      const secret = `CANARYSECRET-${randomUUID()}`;
      await plantDocumentPlan(pool, {
        id, venueId: options.venueId ?? them.venueId, spaceId: options.spaceId ?? them.hallId, ownerId: options.ownerId ?? null,
        isPublicPreview: options.preview ?? false, stored: plan.stored, notes: plan.notes,
      });
      await db.insert(schema.configurationClaimSecrets).values({ configurationId: id, secretHash: hashClaimSecret(secret) });
      await db.update(schema.configurations)
        .set({ reviewStatus: options.review ?? "draft", removals: options.removals ?? 1, updatedAt: options.savedAt ?? new Date(started - 2 * MINUTE_MS) })
        .where(eq(schema.configurations.id, id));
      return { id, code: "", secret };
    },
    open: async (planId, headers) => {
      const answer = await server.inject({ method: "GET", url: `/plans/${planId}`, headers });
      if (answer.statusCode !== 200) throw new Error(`The plan did not open: ${String(answer.statusCode)} ${answer.body}`);
      return PlanEnvelopeV1Schema.parse(answer.json<{ data: unknown }>().data);
    },
    send: (planId, save, headers, on = server) => on.inject({
      method: "PUT", url: `/plans/${planId}/document`,
      headers: { "content-type": "application/json", "idempotency-key": save.saveId, ...headers }, payload: JSON.stringify(save.body),
    }),
    make: (request, headers, { from = nextAddress(), on = server } = {}) => on.inject({
      method: "POST", url: "/plans", remoteAddress: from, headers: { "content-type": "application/json", ...headers }, payload: JSON.stringify(request),
    }),
    close: async () => {
      vi.useRealTimers();
      await server.close();
      await them.giveBack();
      await pool.end();
    },
  };
}
