import { isFields, readRoom, type Fields } from "./studio-texts.js";
import type { TextEdit } from "./types.js";

/**
 * The room with some of its listed texts reworded where they stand, or taken out (contract 4.6): null for a room that
 * cannot be read or is Studio's sample. Every other key stays as it is and where it is, one nobody named among them, and
 * so does the counter: the words are no edit of the person's. With nothing to change it is the text that was given.
 */
export function rewordRoom(room: string, edits: readonly TextEdit[]): string | null {
  const read = readRoom(room);
  if (typeof read === "string") return null;
  const reworded = (stored: unknown): unknown => {
    if (!isFields(stored)) return stored;
    let now: Fields = stored;
    for (const { field, text } of edits.filter(({ id }) => id === stored["id"])) {
      const next = text === "" ? null : text;
      if ((now[field] ?? null) === next) continue;
      const { [field]: _old, ...rest } = now;
      // A new text goes where the old one stood, so that the room reads as Studio wrote it.
      now = next === null ? rest : { ...now, [field]: next };
    }
    const { stacked } = now;
    if (!Array.isArray(stacked)) return now;
    const members = through(stacked, reworded);
    return members === stacked ? now : { ...now, stacked: members };
  };
  const objects = through(read.objects, reworded);
  return objects === read.objects ? room : JSON.stringify({ ...read, objects });
}

/** Each of the list changed; and where nothing of it was, the list itself. */
function through(list: readonly unknown[], change: (value: unknown) => unknown): readonly unknown[] {
  const next = list.map(change);
  return next.some((value, index) => value !== list[index]) ? next : list;
}
