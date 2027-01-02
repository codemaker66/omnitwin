import { isFields, readGroups, readRoom, type StudioTexts } from "./studio-texts.js";

export interface Renewed { readonly room: string; readonly groups: string | null; /** Each old id's new one. */ readonly ids: ReadonlyMap<string, string> }

/**
 * The room and its groups with new ids, through one map, so that whatever named a piece still names it (contract 2 and
 * 4.5): every piece, stack member and table set of a copy that becomes another plan's, with the ids a record keeps of
 * pieces that are gone; or only the named pieces. Null, and nothing renewed, where either record cannot be read. The
 * device-only records are not in it: no id is renewed around one that names pieces (names.ts).
 */
export function renewIds(texts: Omit<StudioTexts, "count" | "event">, which: "all" | readonly string[], newId: () => string): Renewed | null {
  const room = readRoom(texts.room);
  const groups = readGroups(texts.groups);
  if (typeof room === "string" || typeof groups === "string") return null;
  const ids = new Map<string, string>();
  const named = which === "all" ? null : new Set(which);
  const piece = (value: unknown): unknown => {
    if (typeof value !== "string" || named?.has(value) === false) return value;
    const made = ids.get(value) ?? newId();
    ids.set(value, made);
    return made;
  };
  /** A table set's own id. It is no piece's, so none that is named is one. */
  const set = (value: unknown): unknown => (named === null ? piece(value) : value);
  const objects = (stored: unknown): unknown => within(stored, { id: piece, groupId: set, stacked: each(objects) });
  const next = within(room, { objects: each(objects), groups: each((stored) => within(stored, { groupId: set, ids: each(piece) })), selected: piece });
  const rows = each(each(piece));
  return { room: JSON.stringify(next), groups: groups === null ? null : JSON.stringify(within(groups, { current: rows, prior: rows })), ids };
}

type Change = (value: unknown) => unknown;
const each = (change: Change): Change => (list) => (Array.isArray(list) ? list.map(change) : list);

/** The record with these of its fields changed, and every other where it was and as it was. */
function within(stored: unknown, changes: Readonly<Record<string, Change>>): unknown {
  if (!isFields(stored)) return stored;
  return { ...stored, ...Object.fromEntries(Object.entries(changes).flatMap(([field, change]) => (Object.hasOwn(stored, field) ? [[field, change(stored[field])]] : []))) };
}
