import { PLAN_DOCUMENT_FRAME, PLAN_DOCUMENT_SCHEMA, planDocumentDigest, planPieceCount } from "@omnitwin/types/plan-document";
import { PlanSentDocumentV1Schema, planSaveIssues, type PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { planListedTexts, type PlanListedText } from "@omnitwin/types/plan-texts";
import { briefIn, hasDetails, readEvent, textsOfEvent } from "./event.js";
import { fieldsOf, MEMBER_FIELDS, PIECE_FIELDS, SET_FIELDS } from "./piece-fields.js";
import { isFields, readCount, readGroups, readRoom, type Fields, type StudioTexts } from "./studio-texts.js";
import type { ComposeResult } from "./types.js";

// ---------------------------------------------------------------------------
// The document Studio's four records make (contract 4.1). It is built field
// by field from the allow list, and nothing of a record is ever copied across
// as an object: a key nobody named stops the save and is told by its place,
// never by what stood there. What is built is then judged by the schema the
// server judges it with. No bound is applied here: a copy past one is counted
// and given whole, and whoever sends it refuses it.
// ---------------------------------------------------------------------------

/** What each record holds beside what the lists in piece-fields.ts name. The counter, the time and what is selected are Studio's own, and no part of a plan. */
const RECORD_FIELDS = {
  room: { objects: true, groups: true, rev: true, when: true, selected: true },
  groups: { version: true, current: true, prior: true },
  count: { n: true },
} as const;

/** How much of a key is told: a key somebody else wrote may be as long as it likes. The server's answers cut it here too. */
const KEY_TOLD = 80;
/** The ids Studio's older editor gives a piece no plan has yet. The document holds none. */
const LOCAL_ID = /^local-/iu;

/**
 * `heldIds` are the pieces and stack members whose note this reader was not given (contract 4.6). Each must still stand
 * in the room. A note the device has for one is never part of the document: it is told beside it. `eventHeld`: nor was
 * this reader given the event, and what the device has of one stays on it.
 */
export function composeDocument(texts: StudioTexts, heldIds: readonly string[], eventHeld = false): ComposeResult {
  const room = readRoom(texts.room);
  if (typeof room === "string") return { kind: "fault", fault: room };
  const groups = readGroups(texts.groups);
  if (typeof groups === "string") return { kind: "fault", fault: groups };
  const count = readCount(texts.count);
  if (typeof count === "string") return { kind: "fault", fault: count };
  const event = eventHeld ? null : readEvent(texts.event);
  if (typeof event === "string") return { kind: "fault", fault: event };

  const unnamed: string[] = [];
  const local: string[] = [];
  const awaited = new Set(heldIds);
  const held = new Set(heldIds);
  const keptTexts: PlanListedText[] = eventHeld ? [...textsOfEvent(texts.event)] : [];
  /** The named fields of what stands at a place. What is no record there has none of them, and the schema says so. */
  const taken = (stored: unknown, named: Readonly<Record<string, boolean>>, place: string): Fields => {
    const record = isFields(stored) ? stored : {};
    unnamed.push(...Object.keys(record).filter((key) => !Object.hasOwn(named, key)).map((key) => `${place}.${key.slice(0, KEY_TOLD)}`));
    return fieldsOf(record, named);
  };
  const id = (value: unknown, place: string): void => {
    if (typeof value === "string" && LOCAL_ID.test(value)) local.push(place);
  };
  const piece = (stored: unknown, named: Readonly<Record<string, true>>, place: string): Fields => {
    const { stacked, ...all } = taken(stored, named, place);
    id(all["id"], `${place}.id`);
    const own = withoutHeldNote(all);
    if (stacked === undefined) return own;
    // A stack that is no list is an empty one to the schema, which takes neither.
    const members: readonly unknown[] = Array.isArray(stacked) ? stacked : [];
    return { ...own, stacked: members.map((member, level) => piece(member, MEMBER_FIELDS, `${place}.stacked.${String(level)}`)) };
  };
  /** Its note is kept back when it is one of the held. What stands there and is no text goes on to the schema, which refuses it. */
  const withoutHeldNote = (fields: Fields): Fields => {
    const { notes, ...rest } = fields;
    const { id: heldId } = fields;
    if (typeof heldId !== "string" || !held.has(heldId)) return fields;
    awaited.delete(heldId);
    if (notes !== undefined && typeof notes !== "string") return fields;
    if (notes !== undefined && notes !== "") keptTexts.push({ id: heldId, field: "notes", text: notes });
    return rest;
  };
  const ids = (rows: unknown, place: string): void => {
    if (Array.isArray(rows)) rows.forEach((value: unknown, index) => { id(value, `${place}.${String(index)}`); });
  };

  for (const [name, record] of Object.entries({ room, groups, count })) taken(record, RECORD_FIELDS[name as keyof typeof RECORD_FIELDS], name);
  const pieces = room.objects.map((stored, index) => piece(stored, PIECE_FIELDS, `room.pieces.${String(index)}`));
  const { groups: listed = null } = room;
  const tableSets = !Array.isArray(listed) ? listed : listed.map((stored: unknown, index) => {
    const place = `room.tableSets.${String(index)}`;
    const set = taken(stored, SET_FIELDS, place);
    ids(set["ids"], `${place}.ids`);
    return set;
  });
  for (const [which, rows] of Object.entries({ current: groups?.current, prior: groups?.prior })) rows?.forEach((row, index) => { ids(row, `rigidGroups.${which}.${String(index)}`); });

  const brief = event === null ? null : briefIn(event, taken);
  const made: unknown = {
    schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME, room: { pieces, tableSets },
    rigidGroups: groups === null ? null : { current: groups.current, prior: groups.prior },
    counts: { plannedGuests: count?.["n"] ?? null }, brief,
  };
  // Counted and listed as they stand, also in a copy the schema refuses: both functions ask only for what is there.
  const standing = made as PlanSentDocumentV1;
  const about = { pieces: planPieceCount(standing), texts: planListedTexts(standing), keptTexts, event: brief !== null ? "sent" : eventHeld && hasDetails(texts.event) ? "here" : "none" } as const;
  if (unnamed.length > 0) return { kind: "refused", why: "field-not-named", paths: unnamed, ...about };
  if (local.length > 0) return { kind: "refused", why: "local-id", paths: local, ...about };
  if (awaited.size > 0) return { kind: "refused", why: "held-piece-missing", paths: [], ...about };
  const read = PlanSentDocumentV1Schema.safeParse(made);
  if (!read.success) return { kind: "refused", why: "invalid", paths: planSaveIssues(read.error).details.issues.map(({ path }) => path.join(".")), ...about };
  return { kind: "document", document: read.data, digest: planDocumentDigest(read.data), carriesNote: about.texts.some(({ field }) => field === "notes"), ...about };
}
