import { gangwayWhereWords, gangwaysOf, type GangwayDecision, type GangwayNoteLine, type GangwayPlace } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// The message that sends a layout back begins with the gangways' own notes, and
// whoever sends it may change all of it (T-1164). What of it is still ours is
// told line by line and word for word; everything else is the person's own, and
// nothing here takes a word of that away.
// ---------------------------------------------------------------------------

/** Where the line begins in the message, -1 where it does not stand in it word for word. A note may have lines of its own. */
function startOf(line: string, message: string): number {
  return `\n${message}\n`.indexOf(`\n${line}\n`);
}

export function stands(line: string, message: string): boolean {
  return startOf(line, message) !== -1;
}

/** The message without these lines, wherever they stand in it word for word. */
export function withoutLines(message: string, lines: readonly string[]): string {
  let left = message;
  for (const line of lines) {
    for (let at = startOf(line, left); at !== -1; at = startOf(line, left)) {
      const end = at + line.length;
      // Its line break goes with it: the one after it, or before the last line.
      left = end < left.length ? `${left.slice(0, at)}${left.slice(end + 1)}` : left.slice(0, Math.max(0, at - 1));
    }
  }
  return left;
}

/** What a message still has of notes that no longer stand. */
export interface NoLongerStanding {
  /** As we wrote them, word for word. */
  readonly asWritten: readonly GangwayNoteLine[];
  /** Where a line is about that somebody has changed: "1, between the window wall and Table 4's chairs". */
  readonly changed: readonly string[];
}

export const NOTHING_GONE: NoLongerStanding = { asWritten: [], changed: [] };

/** `had`: every line that was written into the message. */
export function noLongerStanding(message: string, had: readonly GangwayNoteLine[], standing: readonly string[]): NoLongerStanding {
  const gone = had.filter(({ line }) => !standing.includes(line));
  if (gone.length === 0) return NOTHING_GONE;
  const begins = (line: string): string => line.split("\n")[0] ?? "";
  const asWritten = new Set(had.filter(({ line }) => stands(line, message)).map(({ line }) => begins(line)));
  // "1, the middle" is also how "1, the middle, between Table 3's chairs and …" begins.
  const about = (words: string): string | undefined => had.map(({ where }) => where).filter((where) => words.startsWith(where)).sort((a, b) => b.length - a.length)[0];
  const theirs = message.split("\n").filter((words) => !asWritten.has(words)).map(about);
  return {
    asWritten: gone.filter(({ line }) => stands(line, message)),
    changed: [...new Set(gone.filter(({ line }) => !stands(line, message)).map(({ where }) => where))].filter((where) =>
      // A changed line there may be the one that stands: each of those counts for one.
      theirs.filter((one) => one === where).length > had.filter((one) => one.where === where && standing.includes(one.line) && !stands(one.line, message)).length),
  };
}

/** What is said beside the message of them, with the press that takes them out where one is offered. */
export function goneWords({ asWritten }: NoLongerStanding): string | null {
  return asWritten.length === 0 ? null : `This is in the message and no longer stands: ${asWritten.map(({ line }) => `“${line}”`).join("; ")}.`;
}

export function goneChangedWords({ changed }: NoLongerStanding): string | null {
  return changed.length === 0 ? null : `This is in the message and no longer stands, in words that you have changed: ${changed.join("; ")}.`;
}

/** A press that nobody can tell about yet. */
export interface GangwayInDoubt {
  readonly ids: readonly string[];
  readonly decision: GangwayDecision;
  /** A reading has shown that nothing of it is saved so far. */
  readonly notSoFar: boolean;
}

/**
 * What a message that sends the layout back does not have, because nobody can
 * tell whether it was saved: said beside it, and it holds nothing back. `has`:
 * the lines of ours that the message has.
 */
export function inDoubtWords(doubts: readonly GangwayInDoubt[], places: readonly GangwayPlace[], has: readonly GangwayNoteLine[]): readonly string[] {
  const said = new Map<string, { readonly doubt: GangwayInDoubt; readonly before: boolean; readonly where: string[] }>();
  for (const doubt of doubts) {
    const group = gangwaysOf(places).find((one) => one.places.some(({ id }) => doubt.ids.includes(id)));
    if (group === undefined) continue;
    const before = has.some(({ ids }) => ids.some((id) => doubt.ids.includes(id)));
    const alike = `${String(doubt.notSoFar)} ${String(before)} ${String(doubt.decision === "approved")}`;
    const where = gangwayWhereWords(group, group.places.filter(({ id }) => doubt.ids.includes(id)));
    const known = said.get(alike);
    if (known === undefined) said.set(alike, { doubt, before, where: [where] });
    else known.where.push(where);
  }
  return [...said.values()].map(({ doubt, before, where }) => {
    const one = where.length === 1;
    const head = doubt.notSoFar ? "Not saved so far" : `Nobody can tell yet whether ${one ? "this was" : "these were"} saved`;
    // An accepted gangway has nothing in the message, saved or not.
    const tail = doubt.decision === "approved" && !before ? "" : ` ${one ? "It is" : "They are"} not in this message${before ? ", which has what stood there before" : ""}.`;
    return `${head}: ${where.join("; ")}.${tail}`;
  });
}
