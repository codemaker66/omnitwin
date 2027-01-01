import { getCanonicalAssetById } from "@omnitwin/types/asset-catalogue";
import { PLAN_HISTORY_PAGE, type PlanBroughtBackAnswer, type PlanHistoryAnswer, type PlanHistoryEntry, type PlanVersionAnswer } from "@omnitwin/types/plan-earlier";
import { planDocumentDigest } from "@omnitwin/types/plan-document";
import { planSaveId } from "@omnitwin/types/plan-save-id";
import type { PlanSaveRequest, PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import type { PlanReader } from "@omnitwin/types";
import type { HistoryRequest, NetworkAnswer } from "../../ports/index.js";
import type { PlanSent } from "./review.js";
import type { ServerPlan, ServerState, ServerVersion } from "./server.js";

// ---------------------------------------------------------------------------
// A plan's earlier versions, in the made-up platform: in the order of the real
// one (packages/api/src/services/plan-earlier.ts and routes/plan-history-routes.ts).
// ---------------------------------------------------------------------------

/** A table and a chair that no catalogue has: for the cases. */
export const A_TABLE = "d0000000-0000-4000-8000-00000000000a";
export const A_CHAIR = "d0000000-0000-4000-8000-00000000000c";
const kindOf = ({ assetDefinitionId: id }: Piece): string | undefined => (id === A_TABLE ? "table" : id === A_CHAIR ? "chair" : getCanonicalAssetById(id)?.category);
/** A sitting ends with a pause of more than ten minutes, and with each half of an hour. */
const PAUSE_MS = 10 * 60_000, PART_MS = 30 * 60_000;

type Piece = PlanSentDocumentV1["room"]["pieces"][number];
type Sent = { readonly saveId: string; readonly body: PlanSaveRequest; readonly back: number };
/** Answered as it is, or by the save that brings a version back. */
export type AskedOfHistory = { readonly answer: NetworkAnswer } | { readonly save: Sent };

const json = (status: number, body: unknown): NetworkAnswer => ({ kind: "response", status, isJson: true, json: body });
const no = (status: number, code: string, error: string): AskedOfHistory => ({ answer: json(status, { error, code }) });

/** What the older planner wrote is no version that this one can show. */
const kept = ({ format, versions }: ServerPlan): readonly ServerVersion[] => (format === 1 ? [] : versions.filter(({ by }) => by !== "older planner"));
/** What went to the venue, for its review or with an enquiry, in the order it went: the platform keeps both in one place. */
const wentIn = ({ sends = [], enquiries = [] }: ServerPlan): readonly Pick<PlanSent, "revision" | "version" | "sentAt">[] => [...sends, ...enquiries].sort((one, other) => Date.parse(one.sentAt) - Date.parse(other.sentAt));
const sentIn = (plan: ServerPlan): readonly number[] => wentIn(plan).map(({ revision }) => revision);

/** The first version this reader is shown; null while they are shown none. The venue sees what a client drew from the first version that was sent to it. */
function shownFrom(plan: ServerPlan, reader: PlanReader, { staff }: ServerState): number | null {
  if (reader !== "venue" && reader !== "platform") return 1;
  if (plan.owner !== null && staff.includes(plan.owner)) return 1;
  const sent = sentIn(plan);
  return sent.length === 0 ? null : Math.min(...sent);
}

/** Who was signed in at the save. A colleague at the venue is nobody a session signs in as. */
const actorOf = ({ person, by }: ServerVersion, plan: ServerPlan): string | null => (person !== undefined ? person : by === "colleague" ? "colleague" : plan.owner);

/** The acts of the diary's events that go by each version. The venue's people alone are told of them, and only their list ends a line there. */
function actsOf(plan: ServerPlan, reader: PlanReader, { around }: ServerState): ReadonlyMap<number, PlanHistoryEntry["acts"]> {
  const acts = new Map<number, PlanHistoryEntry["acts"]>();
  if (reader !== "venue" && reader !== "platform") return acts;
  for (const event of (around?.[plan.id]?.events ?? []).filter(({ isCalledOff }) => !isCalledOff)) {
    for (const { id, name, layout } of event.acts ?? []) {
      if (layout?.isThisPlan === true && layout.revision !== null) acts.set(layout.revision, [...acts.get(layout.revision) ?? [], { id, name, eventId: event.id, eventName: event.name }]);
    }
  }
  return acts;
}

/** The versions in their sittings, the oldest first. `ends`: those that end one besides. */
function sittings(plan: ServerPlan, from: number, each: boolean, ends: readonly number[]): readonly (readonly ServerVersion[])[] {
  const sent = [...sentIn(plan), ...ends], sat: ServerVersion[][] = [];
  for (const version of kept(plan).filter(({ revision }) => revision >= from)) {
    const before = sat.at(-1)?.at(-1);
    const at = Date.parse(version.at), then = Date.parse(before?.at ?? version.at);
    const goesOn = before !== undefined && !each && version.back === undefined && before.back === undefined && actorOf(version, plan) === actorOf(before, plan)
      && at - then <= PAUSE_MS && Math.floor(at / PART_MS) === Math.floor(then / PART_MS) && version.revision === before.revision + 1 && !sent.includes(before.revision);
    if (goesOn) sat.at(-1)?.push(version);
    else sat.push([version]);
  }
  return sat;
}

const everyOne = ({ room: { pieces } }: PlanSentDocumentV1): readonly (Piece | NonNullable<Piece["stacked"]>[number])[] => pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])]);
const noted = (document: PlanSentDocumentV1): ReadonlyMap<string, string> => new Map(everyOne(document).flatMap(({ id, notes }) => (notes === undefined || notes === "" ? [] : [[id, notes] as const])));

function byWhom(actor: string | null, person: string | null, plan: ServerPlan, { staff, names }: ServerState): PlanHistoryEntry["by"] {
  if (actor === null) return { who: "signed-out", name: null };
  if (actor === person) return { who: "you", name: null };
  // A client is never told who at the venue it was, and the venue not the client's name: it may have been taken out of the plan.
  const name = person !== null && staff.includes(person) && staff.includes(actor) ? names[actor] ?? null : null;
  return { who: actor === "colleague" || staff.includes(actor) ? "venue" : actor === plan.owner ? "owner" : "someone", name };
}

function entryOf(sitting: readonly ServerVersion[], before: ServerVersion | undefined, plan: ServerPlan, person: string | null, from: number, server: ServerState, acts: PlanHistoryEntry["acts"]): PlanHistoryEntry {
  const [first] = sitting, last = sitting.at(-1);
  if (first === undefined || last === undefined) throw new Error("A sitting of the made-up platform's has no version");
  const { pieces } = last.document.room;
  const standing = pieces.filter(({ stacked = [] }) => stacked.length === 0);
  const send = wentIn(plan).filter(({ revision }) => revision === last.revision).at(-1);
  const frozen = plan.frozen?.find(({ version }) => version === send?.version);
  const origin = last.back === undefined || last.back < from ? undefined : plan.versions.find(({ revision }) => revision === last.back);
  return {
    revision: last.revision, first: first.revision, startedAt: first.at, savedAt: last.at, saves: sitting.length, by: byWhom(actorOf(last, plan), person, plan, server),
    pieces: everyOne(last.document).length, tables: standing.filter((piece) => kindOf(piece) === "table").length, chairs: standing.filter((piece) => kindOf(piece) === "chair").length,
    plannedGuests: last.document.counts.plannedGuests, sentAt: send?.sentAt ?? null, approvedAt: frozen?.approved === true ? send?.sentAt ?? null : null, sentVersion: send?.version ?? null, acts,
    broughtBack: last.back === undefined ? null : { savedAt: origin?.at ?? null }, missingBefore: before !== undefined && first.revision !== before.revision + 1,
  };
}

/** What stood in the room: nothing of notes, and nothing of the event. */
const roomOnly = (document: PlanSentDocumentV1): PlanSentDocumentV1 & { readonly brief: null } => {
  const without = <T extends { readonly notes?: string | undefined }>({ notes: _notes, ...piece }: T): Omit<T, "notes"> => piece;
  return { ...document, brief: null, room: { ...document.room, pieces: document.room.pieces.map((piece) => ({ ...without(piece), ...(piece.stacked === undefined ? {} : { stacked: piece.stacked.map(without) }) })) } };
};

export function askedOfHistory(server: ServerState, plan: ServerPlan, reader: PlanReader, person: string | null, does: HistoryRequest): AskedOfHistory {
  if (reader === "link") return no(403, "PLAN_HISTORY_NOT_YOURS", "Only whoever this plan belongs to and its venue can see its earlier versions.");
  const from = shownFrom(plan, reader, server), current = plan.versions.at(-1);
  if (current === undefined) throw new Error("A plan in the made-up world has no version");
  if (does.what === "list") {
    const acts = actsOf(plan, reader, server), all = from === null ? [] : sittings(plan, from, does.each, [...acts.keys()]);
    const found = all.map((sitting, at) => entryOf(sitting, all[at - 1]?.at(-1), plan, person, from ?? 1, server, acts.get(sitting.at(-1)?.revision ?? 0) ?? [])).reverse().filter(({ revision }) => does.before === null || revision < does.before);
    const entries = found.slice(0, PLAN_HISTORY_PAGE), first = kept(plan)[0]?.revision ?? null;
    const begins = from === null || (first !== null && from > first) ? "when-first-sent" : first === 1 ? "with-the-plan" : "after-the-older-planner";
    const data: PlanHistoryAnswer["data"] = { current: current.revision, entries, before: found.length > PLAN_HISTORY_PAGE ? entries.at(-1)?.revision ?? null : null, begins };
    return { answer: json(200, { data }) };
  }
  const version = from === null || does.revision < from ? undefined : kept(plan).find(({ revision }) => revision === does.revision);
  if (version === undefined) return no(404, "PLAN_VERSION_NOT_FOUND", "This version of the plan was not found.");
  const then = roomOnly(version.document), notes = noted(current.document), there = new Set(everyOne(then).map(({ id }) => id));
  if (does.what === "version") {
    const data: PlanVersionAnswer["data"] = { revision: version.revision, savedAt: version.at, document: then, withheld: ["notes", "brief"], current: current.revision, notesThatGo: [...notes.keys()].filter((id) => !there.has(id)).length };
    return { answer: json(200, { data }) };
  }
  const withNote = <T extends { readonly id: string }>(piece: T): T => (notes.has(piece.id) ? { ...piece, notes: notes.get(piece.id) } : piece);
  const document: PlanSentDocumentV1 = {
    ...current.document, rigidGroups: then.rigidGroups,
    room: { ...then.room, pieces: then.room.pieces.map((piece) => ({ ...withNote(piece), ...(piece.stacked === undefined ? {} : { stacked: piece.stacked.map(withNote) }) })) },
  };
  const digest = planDocumentDigest(document), { expectedRevision } = does;
  return { save: {
    back: version.revision, saveId: planSaveId({ planId: plan.id, expectedRevision, digest, withheld: [] }),
    body: { expectedRevision, removals: plan.removals, previousSaveIds: [], withheld: [], digest, baseDigest: planDocumentDigest(current.document), document, client: { bridge: "the platform", studio: "an earlier version" } },
  } };
}

/** The save's own answer, but for its digest: what stands now is read again. */
export const broughtBackAnswer = ({ revision, currentRevision, savedAt, replayed }: PlanBroughtBackAnswer["data"]): NetworkAnswer => json(200, { data: { revision, currentRevision, savedAt, replayed } });
