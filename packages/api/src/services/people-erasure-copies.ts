import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { EventMissionEventKind } from "@omnitwin/types";
import {
  clientAccounts,
  eventArchitectCandidates,
  eventArchitectRuns,
  eventMissionEvents,
  eventMissions,
  handoffPacks,
  supplierCoordinationPackItems,
  supplierCoordinationPacks,
  supplierInstructions,
} from "../db/schema.js";
import { isRecord } from "../lib/guest-plan-notes.js";
import type { Reword } from "./people-erasure.js";
import { readableComparedLayout, readableComparison, readableComparisonRequest, readableMissionEntry } from "./people-erasure-documents.js";
import { jsonTextPatterns, withoutNames } from "./people-erasure-text.js";
import type { PeopleTx } from "./people-records.js";

// ---------------------------------------------------------------------------
// What an erasure takes out of suppliers' briefs and the passes made from
// them, missions' timelines, comparisons of the Event Architect, and the name
// and notes of an organisation (T-1112).
//
// The software writes some of the venue's words itself. A compile copies a
// layout's access note into a supplier's brief, and a pass copies the brief.
// An event's mission writes each step down with the task or the incident as
// it stood. The Event Architect keeps the brief it was given and names its
// layouts by it.
// The person's full name and their addresses leave these words, and the name
// and notes of an organisation they lead, by the one rule for words
// (people-erasure-text.ts). Whatever is not a word stays as it was made.
//
// A stored payload mixes words with ids, codes, digests and times, and a
// person can be filed under a number that reads like one of those. So the
// words are named here, field by field, and nothing else in a payload is
// looked at. A field that is not there, or holds no text, is left: a payload
// can be older than its schema, and an erasure never fails on one.
//
// It follows the nights (night-erasure.ts), and takes each table in the order
// written below. Nobody who holds one of these rows waits for a row of the
// erasure, but for the choice of an Event Architect layout: PostgreSQL ends
// that meeting (docs/operations/erasure-requests.md).
// ---------------------------------------------------------------------------

export interface CopiesToErase {
  readonly venueId: string;
  /** Their names and addresses, without those another living person at the venue goes by; none leaves every word alone. */
  readonly names: readonly string[];
  readonly eventIds: readonly string[];
  readonly layoutIds: readonly string[];
  /** Accounts they lead, and households they belong to: only the organisations among them are taken here. */
  readonly accountIds: readonly string[];
}

/** The length of a supplier's note, on the brief and on the pass: the one it is read back by (SafeOpsTextSchema). */
const SUPPLIER_NOTE_MAX = 4000;

/** The words of an entry in a mission's timeline, by its kind. "*" is each one of a list. */
const MISSION_WORDS: Readonly<Record<EventMissionEventKind, readonly string[]>> = {
  mission_started: [],
  mission_status_changed: ["reason"],
  phase_status_changed: ["note", "phase.name"],
  task_status_changed: ["note", "task.title", "task.detail", "task.spatialAnchors.*.label"],
  incident_created: ["incident.title", "incident.detail", "incident.spatialAnchor.label"],
  incident_updated: ["incident.title", "incident.detail", "incident.spatialAnchor.label"],
  event_acknowledged: ["acknowledgement.note"],
};

/** The words of the brief a comparison was given. */
const REQUEST_WORDS: readonly string[] = ["brief.eventName", "brief.eventType", "brief.planningPrompt"];

/** The words of a layout the Event Architect made. A run holds its three layouts, and each has a row of its own that says the same. */
const LAYOUT_WORDS: readonly string[] = [
  "snapshot.layoutName", "snapshot.eventMetadata.eventType", "snapshot.eventMetadata.specialInstructions",
];
const RUN_WORDS: readonly string[] = LAYOUT_WORDS.map((words) => `candidates.*.${words}`);

/** Returns what changed, as "table:id". */
export async function eraseFromCopies(
  tx: PeopleTx,
  copies: CopiesToErase,
  reword: (tx: PeopleTx, target: Reword, names: readonly string[]) => Promise<readonly string[]>,
): Promise<readonly string[]> {
  const { venueId, names, eventIds, layoutIds, accountIds } = copies;
  if (names.length === 0) return [];
  const inColumns = async (target: Reword): Promise<readonly string[]> =>
    (await reword(tx, target, names)).map((id) => `${target.table}:${id}`);

  // The packs compiled for their events or from their layouts, and the passes made from those packs or for those events.
  const packIds = (await tx.select({ id: handoffPacks.id }).from(handoffPacks)
    .where(or(inArray(handoffPacks.eventId, [...eventIds]), inArray(handoffPacks.configId, [...layoutIds])))).map((row) => row.id);
  const briefs = await inColumns({ table: "supplier_instructions", columns: { detail: SUPPLIER_NOTE_MAX },
    where: inArray(supplierInstructions.handoffPackId, packIds) });
  const passIds = (await tx.select({ id: supplierCoordinationPacks.id }).from(supplierCoordinationPacks)
    .where(or(inArray(supplierCoordinationPacks.handoffPackId, packIds), inArray(supplierCoordinationPacks.eventId, [...eventIds])))).map((row) => row.id);
  const passes = await inColumns({ table: "supplier_coordination_pack_items", columns: { detail: SUPPLIER_NOTE_MAX },
    where: inArray(supplierCoordinationPackItems.packId, passIds) });
  const missions = await eraseFromMissions(tx, eventIds, names);
  const comparisons = await eraseFromComparisons(tx, venueId, names);
  // An organisation is a record of its own: its address, website and VAT number are its own, and stay.
  const organisations = await inColumns({ table: "client_accounts", columns: { name: 200, notes: null },
    where: and(inArray(clientAccounts.id, [...accountIds]), eq(clientAccounts.kind, "organisation")) ?? sql`false` });
  return [...briefs, ...passes, ...missions, ...comparisons, ...organisations];
}

/** Every entry of the timelines of these events' missions. The digest a mission is checked by covers its baseline alone. */
async function eraseFromMissions(tx: PeopleTx, eventIds: readonly string[], names: readonly string[]): Promise<readonly string[]> {
  const missionIds = (await tx.select({ id: eventMissions.id }).from(eventMissions)
    .where(inArray(eventMissions.eventId, [...eventIds]))).map((row) => row.id);
  const entries = await tx.select({ id: eventMissionEvents.id }).from(eventMissionEvents)
    .where(inArray(eventMissionEvents.missionId, missionIds)).orderBy(asc(eventMissionEvents.id)).for("no key update");
  const changed: string[] = [];
  for (const { id } of entries) {
    const [entry] = await tx.select({ kind: eventMissionEvents.kind, payload: eventMissionEvents.payload }).from(eventMissionEvents)
      .where(eq(eventMissionEvents.id, id));
    if (entry === undefined) continue;
    const payload = readableMissionEntry(entry.payload, wordsWithoutNames(entry.payload, MISSION_WORDS[entry.kind], names));
    if (payload === entry.payload) continue;
    await tx.update(eventMissionEvents).set({ payload }).where(eq(eventMissionEvents.id, id));
    changed.push(`event_mission_events:${id}`);
  }
  return changed;
}

/** Every comparison of the venue whose brief names them: no id leads from a person to one. Its ids and digests name the
 *  comparison as it was made, and the choice of a layout and its reviews go by them, so none is made again. */
async function eraseFromComparisons(tx: PeopleTx, venueId: string, names: readonly string[]): Promise<readonly string[]> {
  // Found in SQL, so that a venue's comparisons are never all read: more than name them, and never less.
  const named = or(...jsonTextPatterns(names).map((pattern) =>
    sql`lower((${eventArchitectRuns.requestPayload} -> 'brief')::text) like lower(${pattern})`)) ?? sql`false`;
  const runs = await tx.select({ id: eventArchitectRuns.id }).from(eventArchitectRuns)
    .where(and(eq(eventArchitectRuns.venueId, venueId), named)).orderBy(asc(eventArchitectRuns.id)).for("no key update");
  const changed: string[] = [];
  for (const { id: runId } of runs) {
    const [run] = await tx.select({ request: eventArchitectRuns.requestPayload, run: eventArchitectRuns.runPayload }).from(eventArchitectRuns)
      .where(eq(eventArchitectRuns.id, runId));
    if (run === undefined) continue;
    const requestPayload = readableComparisonRequest(run.request, wordsWithoutNames(run.request, REQUEST_WORDS, names));
    const runPayload = readableComparison(run.run, wordsWithoutNames(run.run, RUN_WORDS, names));
    if (requestPayload !== run.request || runPayload !== run.run) {
      await tx.update(eventArchitectRuns).set({ requestPayload, runPayload }).where(eq(eventArchitectRuns.id, runId));
      changed.push(`event_architect_runs:${runId}`);
    }

    const layouts = await tx.select({ id: eventArchitectCandidates.id }).from(eventArchitectCandidates)
      .where(eq(eventArchitectCandidates.runId, runId)).orderBy(asc(eventArchitectCandidates.id)).for("no key update");
    for (const { id } of layouts) {
      const [layout] = await tx.select({ payload: eventArchitectCandidates.payload }).from(eventArchitectCandidates)
        .where(eq(eventArchitectCandidates.id, id));
      if (layout === undefined) continue;
      const payload = readableComparedLayout(layout.payload, wordsWithoutNames(layout.payload, LAYOUT_WORDS, names));
      if (payload === layout.payload) continue;
      await tx.update(eventArchitectCandidates).set({ payload }).where(eq(eventArchitectCandidates.id, id));
      changed.push(`event_architect_candidates:${id}`);
    }
  }
  return changed;
}

/** The payload with the names out of these words and of nothing else in it; the very same one when no word changed. */
function wordsWithoutNames<T>(payload: T, words: readonly string[], names: readonly string[]): T {
  return words.reduce<unknown>((document, path) => withoutNamesAt(document, path.split("."), names), payload) as T;
}

/** The value with the names out of the text at this path; the very same value when none is there. */
function withoutNamesAt(value: unknown, path: readonly string[], names: readonly string[]): unknown {
  const [at, ...rest] = path;
  if (at === undefined) return typeof value === "string" ? withoutNames(value, names) : value;
  if (at === "*") {
    if (!Array.isArray(value)) return value;
    const items: unknown[] = value;
    const after = items.map((item) => withoutNamesAt(item, rest, names));
    return after.some((item, index) => item !== items[index]) ? after : value;
  }
  if (!isRecord(value) || !Object.hasOwn(value, at)) return value;
  const after = withoutNamesAt(value[at], rest, names);
  return after === value[at] ? value : { ...value, [at]: after };
}
