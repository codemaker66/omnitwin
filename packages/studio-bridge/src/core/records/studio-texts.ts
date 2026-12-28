import type { ComposeResult } from "./types.js";

// ---------------------------------------------------------------------------
// The four texts of Studio's that a plan is sent from (contract 3.7), read as
// Studio itself reads them. Each is one JSON text under one key: the room, the
// groups that move as one, the planned guests, and the event (event.ts). A text
// Studio would not read is a fault with a name of its own, and never an empty
// record.
// ---------------------------------------------------------------------------

/** The exact texts, or null for a record that is not there. Each is named here as its record is. */
export interface StudioTexts { readonly room: string | null; readonly groups: string | null; readonly count: string | null; readonly event: string | null }

export type RecordFault = Extract<ComposeResult, { readonly kind: "fault" }>["fault"];
export type Fields = Readonly<Record<string, unknown>>;

/** Studio's room: its pieces in order, its table sets, how often it was written, when, and what is selected in it. */
export interface RoomRecord extends Fields { readonly objects: readonly unknown[]; readonly rev: number; readonly when: string }
/** Rows of ids of the pieces that move as one, and the ones of the layout before. */
export interface GroupsRecord extends Fields { readonly version: 1; readonly current: readonly (readonly string[])[]; readonly prior: readonly (readonly string[])[] }

export function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What a JSON text holds; undefined, which no JSON text holds, for one that cannot be read. */
export function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Whether Studio takes this as the count of a room's writes. */
export function isCounter(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) < Number.MAX_SAFE_INTEGER;
}

export function readRoom(text: string | null): RoomRecord | RecordFault {
  if (text === null) return "room-missing";
  const room = parsed(text);
  if (!isFields(room) || !Array.isArray(room["objects"]) || !isCounter(room["rev"]) || !isTime(room["when"])) return "room-unreadable";
  // Studio's sample room counts from 1, and every room the bridge places from 2 (contract 3.7, item 3).
  return room["rev"] === 1 ? "room-not-placed" : room as RoomRecord;
}

const isTime = (value: unknown): boolean => typeof value === "string" && Number.isFinite(Date.parse(value));

/** Null where there is no such record: the plan has no groups then, and that is no fault. */
export function readGroups(text: string | null): GroupsRecord | RecordFault | null {
  if (text === null) return null;
  const record = parsed(text);
  const seen = new Set<unknown>();
  if (!isFields(record) || record["version"] !== 1 || !areRows(record["current"], seen) || !areRows(record["prior"], seen)) return "groups-unreadable";
  return record as GroupsRecord;
}

/** Two ids or more in every row, and no id in two places of the record. */
function areRows(rows: unknown, seen: Set<unknown>): boolean {
  return Array.isArray(rows) && rows.every((row: unknown) => Array.isArray(row) && row.length > 1 && row.every((id: unknown) => {
    if (typeof id !== "string" || id.length < 1 || id.length > 120 || seen.has(id)) return false;
    seen.add(id);
    return true;
  }));
}

/** As readGroups. A record that names no number is one: Studio writes it when the count is taken out. */
export function readCount(text: string | null): Fields | RecordFault | null {
  if (text === null) return null;
  const record = parsed(text);
  return isFields(record) ? record : "count-unreadable";
}
