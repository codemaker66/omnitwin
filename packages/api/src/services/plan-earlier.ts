import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { canJoinLayoutLive, documentFromRows, planDocumentDigest, type PlanDocumentV1, type PlanReader, type StoredPlanDocumentV1 } from "@omnitwin/types";
import {
  PLAN_HISTORY_ACTS, PLAN_HISTORY_PAGE, type PlanHistoryAnswer, type PlanHistoryEntry, type PlanVersionAnswer,
} from "@omnitwin/types/plan-earlier";
import { travelFromStored } from "@omnitwin/types/plan-held";
import { PlanSentDocumentV1Schema } from "@omnitwin/types/plan-save";
import { planSaveId } from "@omnitwin/types/plan-save-id";
import type { Database } from "../db/client.js";
import { planSends } from "../db/plan-schema.js";
import { configurationLayoutRevisions, configurationSheetSnapshots, users } from "../db/schema.js";
import { canManageVenue } from "../utils/query.js";
import { userDisplayName } from "../utils/user-display-name.js";
import {
  openPlanFor, planClass, readPieces, withheldFor, type PlanCaller, type PlanOpening, type PlanRecord, type Transaction,
} from "./plan-access.js";
import { actsByVersion } from "./plan-acts.js";
import { StoredPlanUnreadable, readHeldDocument, storedDocument } from "./plan-load.js";
import { DOCUMENT_VERSION, DOCUMENT_VERSIONS, type AdmittedSave } from "./plan-save-admit.js";

// ---------------------------------------------------------------------------
// A plan's history: what its room held at earlier times (docs/engineering/
// studio-bridge.md, "Earlier versions of a plan")
//
// Every accepted save writes one row of configuration_layout_revisions, with
// the whole document. This only reads them: the list, a sitting to a line or
// each save by itself, and one version. To bring one back it makes the save
// that does it, and hands that to the one writer of a plan
// (services/plan-document-write.ts), which judges it as it judges every save.
//
// Who is shown it: whoever is shown everything of the plan. A reader who holds
// only its link is not. And the venue's people are shown of a client's plan
// what stood from the first time it came to them: what a client drew before
// that is the client's own, although whoever may open the plan now could have
// opened it then.
//
// No answer holds a note or anything that a plan says of its event, for any
// reader. The history keeps both, and somebody who took one out has not asked
// for it to be shown. The venue's people are told which acts of the day in
// their diary go by a version: that is of the diary, and stands as it is now.
//
// Versions that the older planner wrote are not read here: they hold rows and
// no document. The list says that it begins after them, and an entry says when
// versions before it are missing, so that nobody takes the list for more than
// it is.
// ---------------------------------------------------------------------------

/** A sitting ends when nothing was saved for this long. */
export const SITTING_PAUSE_MINUTES = 10;
/** And with each of these parts of the clock, so that an evening's work is not one line. */
export const SITTING_PART_MINUTES = 30;

type Closed = Exclude<PlanOpening, { readonly kind: "open" }>;
export type PlanHistoryRead = { readonly kind: "history"; readonly data: PlanHistoryAnswer["data"] } | { readonly kind: "not-shown" } | Closed;
/** Why a version is not given. */
export type NoVersion = { readonly kind: "not-shown" | "no-version" } | { readonly kind: "unreadable"; readonly why: string } | Closed;
export type PlanVersionRead = { readonly kind: "version"; readonly data: PlanVersionAnswer["data"] } | NoVersion;
/** The save that brings a version back, for the one writer of a plan. */
export type PlanBringBackRead = { readonly kind: "ready"; readonly save: Extract<AdmittedSave, { readonly kind: "admitted" }> } | NoVersion;

/** Whether the account a plan belongs to is one of its venue's own people: their plan is the venue's work, not a client's. */
async function isTheVenuesOwn(tx: Transaction, plan: PlanRecord): Promise<boolean> {
  if (planClass(plan) === "venue") return true;
  if (plan.ownerId === null) return false;
  const [owner] = await tx.select({ role: users.role, venueId: users.venueId }).from(users).where(eq(users.id, plan.ownerId)).limit(1);
  return owner !== undefined && canManageVenue({ ...owner, platformRole: "none" }, plan.venue.id);
}

/** The first revision this reader is shown: null when they are shown none yet. */
export async function shownFrom(tx: Transaction, plan: PlanRecord, reader: PlanReader): Promise<number | null> {
  if ((reader !== "venue" && reader !== "platform") || await isTheVenuesOwn(tx, plan)) return 1;
  const [first] = await tx.select({ revision: sql<number | null>`min(${planSends.revision})::int` })
    .from(planSends).where(eq(planSends.configurationId, plan.id));
  return first?.revision ?? null;
}

const SittingSchema = z.object({
  revision: z.number().int(),
  first: z.number().int(),
  back: z.boolean(),
  started_ms: z.number(),
  saved_ms: z.number(),
  saves: z.number().int(),
  actor: z.uuid().nullable(),
  missing: z.boolean(),
});

const ofADocument = inArray(sql`source`, [...DOCUMENT_VERSIONS]);

/**
 * The sittings that ended before a revision, the newest first, one more than a page. A sitting is made over all of the
 * plan's versions and only then cut to the page, or its first saves would depend on what was asked for. A version that
 * was brought back is one by itself, so that the one whose place it took ends the sitting before it. With `each`, every
 * save is one. `ends`: versions that each end one, because an act of an event goes by them.
 */
async function sittings(tx: Transaction, planId: string, from: number, { before, each }: HistoryPage, ends: readonly number[]): Promise<readonly z.infer<typeof SittingSchema>[]> {
  const { rows } = await tx.execute(sql`
    WITH saves AS (
      SELECT revision, created_at, actor_user_id AS actor, source = ${DOCUMENT_VERSION.broughtBack} AS back,
        lag(source) OVER in_turn = ${DOCUMENT_VERSION.broughtBack} AS back_before, lag(revision) OVER in_turn AS revision_before, lag(created_at) OVER in_turn AS at_before, lag(actor_user_id) OVER in_turn AS actor_before
      FROM configuration_layout_revisions
      WHERE configuration_id = ${planId} AND ${ofADocument} AND revision >= ${from}
      WINDOW in_turn AS (ORDER BY revision)
    ), marked AS (
      SELECT *, (${each}::boolean OR revision_before IS NULL OR back OR back_before
        OR actor IS DISTINCT FROM actor_before
        OR created_at - at_before > make_interval(mins => ${SITTING_PAUSE_MINUTES}::int)
        OR floor(extract(epoch FROM created_at) / ${SITTING_PART_MINUTES * 60}::int) <> floor(extract(epoch FROM at_before) / ${SITTING_PART_MINUTES * 60}::int)
        OR revision <> revision_before + 1
        OR EXISTS (SELECT 1 FROM plan_sends WHERE configuration_id = ${planId} AND plan_sends.revision = revision_before)
        OR ${ends.length === 0 ? sql`false` : inArray(sql`revision_before`, [...ends])}) AS begins
      FROM saves
    ), numbered AS (
      SELECT *, count(*) FILTER (WHERE begins) OVER (ORDER BY revision) AS sitting FROM marked
    )
    SELECT max(revision)::int AS revision, min(revision)::int AS first, bool_or(back) AS back,
      (extract(epoch FROM min(created_at)) * 1000)::float8 AS started_ms, (extract(epoch FROM max(created_at)) * 1000)::float8 AS saved_ms,
      count(*)::int AS saves, actor, bool_or(coalesce(revision <> revision_before + 1, false)) AS missing
    FROM numbered GROUP BY sitting, actor
    HAVING ${before}::int IS NULL OR max(revision) < ${before}::int
    ORDER BY max(revision) DESC LIMIT ${PLAN_HISTORY_PAGE + 1}`);
  return z.array(SittingSchema).parse(rows);
}

const StoodSchema = z.object({ revision: z.number().int(), pieces: z.number().int(), tables: z.number().int(), chairs: z.number().int(), guests: z.number().int().nullable() });

/**
 * What stood in the room at each of these versions, counted where they are kept: a page of them can be thirty whole plans.
 * A version that this release cannot read is counted as far as it goes, so that it never takes the list away.
 */
async function whatStood(tx: Transaction, planId: string, revisions: readonly number[]): Promise<ReadonlyMap<number, z.infer<typeof StoodSchema>>> {
  if (revisions.length === 0) return new Map();
  const { rows } = await tx.execute(sql`
    SELECT version.revision, coalesce(sum(1 + standing.above), 0)::int AS pieces,
      count(*) FILTER (WHERE standing.above = 0 AND asset_definitions.category = 'table')::int AS tables,
      count(*) FILTER (WHERE standing.above = 0 AND asset_definitions.category = 'chair')::int AS chairs,
      CASE WHEN jsonb_typeof(version.payload #> '{document,counts,plannedGuests}') = 'number'
        THEN (version.payload #>> '{document,counts,plannedGuests}')::numeric::int END AS guests
    FROM configuration_layout_revisions version
    LEFT JOIN LATERAL (
      SELECT piece ->> 'assetDefinitionId' AS asset,
        CASE WHEN jsonb_typeof(piece -> 'stacked') = 'array' THEN jsonb_array_length(piece -> 'stacked') ELSE 0 END AS above
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(version.payload #> '{document,room,pieces}') = 'array'
        THEN version.payload #> '{document,room,pieces}' ELSE '[]' END) piece
    ) standing ON true
    LEFT JOIN asset_definitions ON asset_definitions.id::text = standing.asset
    WHERE version.configuration_id = ${planId} AND ${inArray(sql`version.source`, [...DOCUMENT_VERSIONS])} AND ${inArray(sql`version.revision`, [...revisions])}
    GROUP BY version.id`);
  return new Map(z.array(StoodSchema).parse(rows).map((stood) => [stood.revision, stood]));
}

/** When each of these versions went to the venue, the last time it did, as which of the venue's versions, and when the venue approved it. */
async function whatWent(tx: Transaction, planId: string, revisions: readonly number[]): Promise<ReadonlyMap<number, { readonly sentAt: Date; readonly approvedAt: Date | null; readonly version: number }>> {
  if (revisions.length === 0) return new Map();
  const sends = await tx.select({ revision: planSends.revision, sentAt: planSends.sentAt, approvedAt: configurationSheetSnapshots.approvedAt, version: configurationSheetSnapshots.version })
    .from(planSends)
    .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.id, planSends.snapshotId))
    .where(and(eq(planSends.configurationId, planId), inArray(planSends.revision, [...revisions])))
    .orderBy(planSends.sentAt);
  return new Map(sends.map(({ revision, ...went }) => [revision, went]));
}

const CameBackSchema = z.object({ revision: z.number().int(), origin_ms: z.number().nullable() });

/** Of these versions, each of which was brought back: when the one it was made from had been saved, for a reader who is shown that one. */
async function whatCameBack(tx: Transaction, planId: string, from: number, revisions: readonly number[]): Promise<ReadonlyMap<number, string | null>> {
  if (revisions.length === 0) return new Map();
  const { rows } = await tx.execute(sql`
    SELECT back.revision, (extract(epoch FROM origin.created_at) * 1000)::float8 AS origin_ms
    FROM configuration_layout_revisions back
    LEFT JOIN configuration_layout_revisions origin ON origin.configuration_id = back.configuration_id
      AND origin.revision = (back.payload ->> 'broughtBack')::int AND origin.revision >= ${from}
    WHERE back.configuration_id = ${planId} AND ${inArray(sql`back.revision`, [...revisions])}`);
  return new Map(z.array(CameBackSchema).parse(rows).map(({ revision, origin_ms }) => [revision, origin_ms === null ? null : new Date(origin_ms).toISOString()]));
}

type Actor = { readonly id: string; readonly role: string; readonly venueId: string | null; readonly name: string | null };

async function whoSaved(tx: Transaction, ids: readonly string[]): Promise<ReadonlyMap<string, Actor>> {
  if (ids.length === 0) return new Map();
  const found = await tx.select({ id: users.id, role: users.role, venueId: users.venueId, name: userDisplayName }).from(users).where(inArray(users.id, [...ids]));
  return new Map(found.map((actor) => [actor.id, actor]));
}

function byWhom(plan: PlanRecord, caller: PlanCaller, actorId: string | null, actors: ReadonlyMap<string, Actor>): PlanHistoryEntry["by"] {
  if (actorId === null) return { who: "signed-out", name: null };
  if (actorId === caller.user?.id) return { who: "you", name: null };
  const actor = actors.get(actorId);
  const isOfTheVenue = actor !== undefined && canManageVenue({ role: actor.role, venueId: actor.venueId, platformRole: "none" }, plan.venue.id);
  // As a clash names whoever saved last (lib/configuration-revision.ts): a client is never told who at the venue it was.
  const named = caller.user !== null && canJoinLayoutLive(
    { userId: caller.user.id, role: caller.user.role, venueId: caller.user.venueId, platformRole: caller.user.platformRole },
    { ownerUserId: plan.ownerId, venueId: plan.venue.id },
  );
  const name = actor?.name?.trim() ?? "";
  // Nor is a client's own name repeated here: one that was taken out of the plan for privacy would stand in its history again.
  return { who: isOfTheVenue ? "venue" : actorId === plan.ownerId ? "owner" : "someone", name: named && isOfTheVenue && name !== "" ? name : null };
}

/** Why the list begins where it does. */
async function whereItBegins(tx: Transaction, plan: PlanRecord, from: number | null): Promise<PlanHistoryAnswer["data"]["begins"]> {
  const [first] = await tx.select({ revision: sql<number | null>`min(${configurationLayoutRevisions.revision})::int` })
    .from(configurationLayoutRevisions)
    .where(and(eq(configurationLayoutRevisions.configurationId, plan.id), inArray(configurationLayoutRevisions.source, [...DOCUMENT_VERSIONS])));
  const kept = first?.revision ?? null;
  if (from === null || (kept !== null && from > kept)) return "when-first-sent";
  return kept === 1 ? "with-the-plan" : "after-the-older-planner";
}

const ONE_MOMENT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

/** `before` asks for what is older than an entry the caller has; `each` for every save by itself. */
export interface HistoryPage { readonly before: number | null; readonly each: boolean }

/** The history of a plan for a caller, a page at a time. */
export async function readPlanHistory(db: Database, planId: string, caller: PlanCaller, asked: HistoryPage): Promise<PlanHistoryRead> {
  return db.transaction(async (tx): Promise<PlanHistoryRead> => {
    const opening = await openPlanFor(tx, { id: planId }, caller);
    if (opening.kind !== "open") return opening;
    const { plan, reader } = opening;
    if (withheldFor(reader).length > 0) return { kind: "not-shown" };

    const from = await shownFrom(tx, plan, reader);
    // Which acts of its events go by a version is the venue's own working order, and a list for a client is not divided by it.
    const acts = reader === "venue" || reader === "platform" ? await actsByVersion(tx, plan) : null;
    const found = from === null ? [] : await sittings(tx, plan.id, from, asked, [...acts?.keys() ?? []]);
    const page = found.slice(0, PLAN_HISTORY_PAGE), revisions = page.map(({ revision }) => revision);
    const stood = await whatStood(tx, plan.id, revisions);
    const went = await whatWent(tx, plan.id, revisions);
    const cameBack = await whatCameBack(tx, plan.id, from ?? 1, page.filter(({ back }) => back).map(({ revision }) => revision));
    const actors = await whoSaved(tx, [...new Set(page.flatMap(({ actor }) => (actor === null ? [] : [actor])))]);
    return {
      kind: "history",
      data: {
        current: plan.revision,
        entries: page.map((sitting): PlanHistoryEntry => {
          const { pieces, tables, chairs, guests } = stood.get(sitting.revision) ?? { pieces: 0, tables: 0, chairs: 0, guests: null };
          const { sentAt = null, approvedAt = null, version: sentVersion = null } = went.get(sitting.revision) ?? {};
          return {
            revision: sitting.revision,
            first: sitting.first,
            startedAt: new Date(sitting.started_ms).toISOString(),
            savedAt: new Date(sitting.saved_ms).toISOString(),
            saves: sitting.saves,
            by: byWhom(plan, caller, sitting.actor, actors),
            pieces, tables, chairs, plannedGuests: guests,
            sentAt: sentAt?.toISOString() ?? null,
            approvedAt: approvedAt?.toISOString() ?? null,
            sentVersion,
            acts: [...acts?.get(sitting.revision) ?? []].slice(0, PLAN_HISTORY_ACTS),
            broughtBack: sitting.back ? { savedAt: cameBack.get(sitting.revision) ?? null } : null,
            missingBefore: sitting.missing,
          };
        }),
        before: found.length > PLAN_HISTORY_PAGE ? revisions.at(-1) ?? null : null,
        begins: await whereItBegins(tx, plan, from),
      },
    };
  }, ONE_MOMENT);
}

type FoundVersion = { readonly kind: "found"; readonly plan: PlanRecord; readonly reader: PlanReader; readonly document: StoredPlanDocumentV1; readonly savedAt: Date };

/** One version of a plan, for whoever is shown it, and what `then` makes of it in the same transaction. What cannot be read there is told as such. */
async function withVersion<Made>(
  db: Database, planId: string, caller: PlanCaller, revision: number, then: (tx: Transaction, found: FoundVersion) => Promise<Made>,
): Promise<Made | NoVersion> {
  return db.transaction(async (tx): Promise<Made | NoVersion> => {
    const opening = await openPlanFor(tx, { id: planId }, caller);
    if (opening.kind !== "open") return opening;
    const { plan, reader } = opening;
    if (withheldFor(reader).length > 0) return { kind: "not-shown" };
    const from = await shownFrom(tx, plan, reader);
    if (from === null || revision < from) return { kind: "no-version" };

    const [version] = await tx.select({ document: sql<unknown>`${configurationLayoutRevisions.payload} -> 'document'`, savedAt: configurationLayoutRevisions.createdAt })
      .from(configurationLayoutRevisions)
      .where(and(
        eq(configurationLayoutRevisions.configurationId, plan.id), eq(configurationLayoutRevisions.revision, revision),
        inArray(configurationLayoutRevisions.source, [...DOCUMENT_VERSIONS]),
      ))
      .limit(1);
    if (version === undefined) return { kind: "no-version" };
    try {
      return await then(tx, { kind: "found", plan, reader, document: storedDocument(plan, version.document), savedAt: version.savedAt });
    } catch (error) {
      if (error instanceof StoredPlanUnreadable) return { kind: "unreadable", why: error.message };
      throw error;
    }
  }, ONE_MOMENT);
}

/** A version's room as it travels. It says nothing of notes or of the event, and nothing of either is made up for it. */
const roomOnly = (document: StoredPlanDocumentV1): PlanDocumentV1 => ({ ...travelFromStored(document, () => undefined), brief: null });

/**
 * The plan as it stands, with the notes that can be read. One that was put back by hand for the older planner
 * (docs/RUNBOOK.md) stands in its rows again, and has these versions still.
 */
async function asItStands(tx: Transaction, plan: PlanRecord): Promise<PlanDocumentV1> {
  if (plan.planFormat === 1) return documentFromRows(await readPieces(tx, plan.id), plan.id).document;
  const { document, notes } = await readHeldDocument(tx, plan);
  return travelFromStored(storedDocument(plan, document), (id) => notes.get(id));
}

/** Every piece of a document, each stack member too. */
const everyOne = ({ room: { pieces } }: PlanDocumentV1) => pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])]);

/** One earlier version of a plan's room, for whoever is shown its history. */
export function readPlanVersion(db: Database, planId: string, caller: PlanCaller, revision: number): Promise<PlanVersionRead> {
  return withVersion(db, planId, caller, revision, async (tx, { plan, document: stored, savedAt }): Promise<PlanVersionRead> => {
    const document = roomOnly(stored), there = new Set(everyOne(document).map(({ id }) => id));
    const notesThatGo = everyOne(await asItStands(tx, plan)).filter(({ id, notes }) => notes !== undefined && notes !== "" && !there.has(id)).length;
    return { kind: "version", data: { revision, savedAt: savedAt.toISOString(), document, withheld: ["notes", "brief"], current: plan.revision, notesThatGo } };
  });
}

/** What a save says of the planner that made it, for one that no planner made. */
const MADE_HERE = { bridge: "the platform", studio: "an earlier version" } as const;

/**
 * The save that brings an earlier version back in place of the one the caller has before them: the pieces, the table sets
 * and the rigid groups of then, with today's note on each piece that stands today, today's event and today's number of
 * guests. A note on a piece that was not there then goes with that piece. One that nobody can read goes with none: the
 * writer refuses to take its piece away, as it does for every save.
 *
 * Its id is worked out from what it is. So the same request sent again, after an answer that never came, makes the same
 * save, and is answered as the one that stands.
 */
export function readToBringBack(
  db: Database, planId: string, asker: { readonly caller: PlanCaller; readonly address: string }, revision: number, expectedRevision: number,
): Promise<PlanBringBackRead> {
  const { caller, address } = asker;
  return withVersion(db, planId, caller, revision, async (tx, { plan, reader, document }): Promise<PlanBringBackRead> => {
    const now = await asItStands(tx, plan);
    const notes = new Map(everyOne(now).map((piece) => [piece.id, piece.notes]));
    const noted = <Piece extends { readonly id: string }>(piece: Piece): Piece => {
      const note = notes.get(piece.id);
      return note === undefined ? piece : { ...piece, notes: note };
    };
    const then = roomOnly(document);
    const made = PlanSentDocumentV1Schema.safeParse({
      ...now,
      room: { ...then.room, pieces: then.room.pieces.map((piece) => ({ ...noted(piece), ...(piece.stacked === undefined ? {} : { stacked: piece.stacked.map(noted) }) })) },
      rigidGroups: then.rigidGroups,
    });
    if (!made.success) return { kind: "unreadable", why: "an earlier version is no document that can be saved" };
    const digest = planDocumentDigest(made.data);
    return {
      kind: "ready",
      save: {
        kind: "admitted", planId: plan.id, saveId: planSaveId({ planId: plan.id, expectedRevision, digest, withheld: [] }),
        request: {
          expectedRevision, removals: plan.removals, previousSaveIds: [], withheld: [], digest, baseDigest: planDocumentDigest(now), document: made.data, client: MADE_HERE,
        },
        caller, reader, address, bytes: Buffer.byteLength(JSON.stringify(made.data)), back: { revision, document },
      },
    };
  });
}
