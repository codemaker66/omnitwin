import { formatWallTime } from "../../diary/lib/board-time.js";
import type { BoardFreshness } from "./use-board-clock.js";

// ---------------------------------------------------------------------------
// What the board says when something on it could not be read (pure): one
// notice, however many parts it is. A lost line takes all of them within a
// minute, and a notice for each stood a screen high above the rooms.
//
// The day comes first: when a try for it failed, and from when it is. A part
// alone is said in its own words. Of several it says which, and from when they
// are; of more than three, that it is the rest of the board. What was never
// read is not old but missing, and is said to be. The words are the same
// however old the day has grown: a screen reader says them again when they
// change, and nobody has done anything. Offline explains everything shown as
// it was last read, so beside that stands only what nobody would know: what is
// missing, and from when the requests are, since somebody may wait there; and
// when a try failed that somebody pressed for, or they would hear nothing.
// Every time is on the board's clock.
// ---------------------------------------------------------------------------

/** The parts whose last read did not land; null for one that landed. */
export interface UnreadParts {
  /** `pressed`: the read that failed then is one somebody pressed for. */
  readonly day: { readonly failedAtMs: number; readonly readAtMs: number; readonly pressed: boolean } | null;
  readonly rota: { readonly readAtMs: number | null } | null;
  readonly changes: { readonly readAtMs: number | null } | null;
  readonly rooms: { readonly readAtMs: number | null } | null;
  readonly requests: { readonly readAtMs: number | null } | null;
  readonly suppliers: { readonly readAtMs: number | null } | null;
  readonly checks: { readonly readAtMs: number | null } | null;
}

export type UnreadPart = keyof UnreadParts;

export interface BoardNotice {
  /** The board itself is behind: the grey band, which outranks every state. */
  readonly band: boolean;
  readonly words: string;
  /** The one part all of it is about; null when it is more than one, or the board. */
  readonly only: UnreadPart | null;
  /** Something was asked for in vain, and the words say so: a press is then to try again. */
  readonly failed: boolean;
}

interface Unread {
  readonly part: Exclude<UnreadPart, "day">;
  /** When what is shown of it was read; null where none of it ever was. */
  readonly readAtMs: number | null;
  /** What is said when it is the only one. */
  readonly alone: string;
}

/** What each part is called where it is old and where it is missing, and what is not shown where it alone is. */
const NAMES: Readonly<Record<Unread["part"], { readonly shown: string; readonly missing: string; readonly unseen: string }>> = {
  rota: { shown: "who is on setup", missing: "the rota", unseen: "who is on setup is" },
  changes: { shown: "what changed", missing: "the changes", unseen: "they are" },
  rooms: { shown: "what other people recorded in the rooms", missing: "the rooms’ records", unseen: "they are" },
  requests: { shown: "the requests", missing: "the requests", unseen: "any that wait are" },
  suppliers: { shown: "the suppliers", missing: "the suppliers", unseen: "they are" },
  checks: { shown: "the building’s checks", missing: "the building’s checks", unseen: "they are" },
};

const EACH_MINUTE = "The board tries again each minute.";
const EACH_HALF_MINUTE = "The board tries again every 30 seconds.";

/** Of how many old parts it says which they are. */
const TO_NAME = 3;

const AND = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });
const OR = new Intl.ListFormat("en-GB", { style: "long", type: "disjunction" });

/** The parts beside the day. */
function unreadParts(parts: UnreadParts, clock: (ms: number) => string): readonly Unread[] {
  const { rota, changes, rooms, requests, suppliers, checks } = parts;
  const all: Unread[] = [];
  if (rota !== null) {
    all.push({
      part: "rota", readAtMs: rota.readAtMs,
      alone: rota.readAtMs === null
        ? `The rota could not be read, so who is on setup is not shown. ${EACH_MINUTE}`
        : `Who is on setup is as read at ${clock(rota.readAtMs)}; the rota could not be read since. ${EACH_MINUTE}`,
    });
  }
  if (changes !== null) {
    all.push({
      part: "changes", readAtMs: changes.readAtMs,
      alone: changes.readAtMs === null
        ? `What changed could not be read, so it is not shown. ${EACH_MINUTE}`
        : `What changed is as read at ${clock(changes.readAtMs)}; it could not be read since. ${EACH_MINUTE}`,
    });
  }
  if (rooms !== null) {
    all.push({
      part: "rooms", readAtMs: rooms.readAtMs,
      alone: rooms.readAtMs === null
        ? `What other people recorded in the rooms could not be read, so it is not shown. ${EACH_HALF_MINUTE}`
        : `What other people recorded in the rooms is as read at ${clock(rooms.readAtMs)}; it could not be read since. ${EACH_HALF_MINUTE}`,
    });
  }
  if (requests !== null) {
    all.push({
      part: "requests", readAtMs: requests.readAtMs,
      alone: requests.readAtMs === null
        ? `The requests could not be read, so any that wait are not shown. ${EACH_HALF_MINUTE}`
        : `The requests are as read at ${clock(requests.readAtMs)}; they could not be read since. ${EACH_HALF_MINUTE}`,
    });
  }
  if (suppliers !== null) {
    all.push({
      part: "suppliers", readAtMs: suppliers.readAtMs,
      alone: suppliers.readAtMs === null
        ? `The suppliers could not be read, so they are not shown. ${EACH_MINUTE}`
        : `The suppliers are as read at ${clock(suppliers.readAtMs)}; they could not be read since. ${EACH_MINUTE}`,
    });
  }
  if (checks !== null) {
    all.push({
      part: "checks", readAtMs: checks.readAtMs,
      alone: checks.readAtMs === null
        ? `The building’s checks could not be read, so they are not shown. ${EACH_MINUTE}`
        : `The building’s checks are as read at ${clock(checks.readAtMs)}; they could not be read since. ${EACH_MINUTE}`,
    });
  }
  return all;
}

/** What there is to say of them, after from when the day is, where that is said. */
function wordsOf(unread: readonly Unread[], clock: (ms: number) => string, dayReadAt: string | null): string {
  const dayWords = dayReadAt === null ? "" : `Showing the day as read at ${dayReadAt}.`;
  const [first, ...others] = unread;
  if (first === undefined) return dayWords;
  if (others.length === 0) return `${dayWords} ${first.alone}`.trim();
  const shown = unread.flatMap((entry) => (entry.readAtMs === null ? [] : [{ name: NAMES[entry.part].shown, readAtMs: entry.readAtMs }]));
  const missing = unread.filter((entry) => entry.readAtMs === null).map((entry) => NAMES[entry.part]);
  // The oldest of them: nothing on the board is older than it says, and what could be read meanwhile is later still.
  const oldest = shown.length === 0 ? null : clock(Math.min(...shown.map((entry) => entry.readAtMs)));
  const sentences: string[] = [];
  if (oldest !== null && shown.length + (dayReadAt === null ? 0 : 1) > TO_NAME) {
    sentences.push(dayReadAt === null ? `Couldn’t read the rest of the board again. Shown as read at ${oldest} or later.`
      : dayReadAt === oldest ? `Showing all of it as read at ${oldest} or later.`
        : `Showing the day as read at ${dayReadAt}, the rest at ${oldest} or later.`);
  } else {
    if (dayWords !== "") sentences.push(dayWords);
    if (oldest !== null) {
      const alike = shown.every((entry) => clock(entry.readAtMs) === oldest);
      sentences.push(`Couldn’t read again: ${AND.format(shown.map((entry) => entry.name))}. Shown as read at ${oldest}${alike ? "" : " or later"}.`);
    }
  }
  const [alone, ...more] = missing;
  if (alone !== undefined) {
    sentences.push(`Couldn’t read ${OR.format(missing.map((name) => name.missing))}, so ${more.length === 0 ? alone.unseen : "they are"} not shown.`);
  }
  return [...sentences, "The board keeps trying."].join(" ");
}

export function boardNotice(freshness: BoardFreshness, parts: UnreadParts, timeZone: string): BoardNotice | null {
  const clock = (ms: number): string => formatWallTime(ms, timeZone);
  const { day } = parts;
  const others = unreadParts(parts, clock);
  const triedAt = day === null ? null : clock(day.failedAtMs);
  const failed = triedAt === null ? "" : `Couldn’t refresh at ${triedAt}.`;
  if (freshness.kind === "offline") {
    const rest = wordsOf(others.filter((entry) => entry.readAtMs === null || entry.part === "requests"), clock, null);
    // That the board tries again is said by "reconnecting", so only a press adds when a try failed.
    const words = [`Offline since ${clock(freshness.sinceMs)} · reconnecting.`, day?.pressed === true ? failed : "", "Showing the day as last read; the words still stand.", rest];
    return { band: true, words: words.filter(Boolean).join(" "), only: null, failed: false };
  }
  if (freshness.kind === "live" && day === null && others.length === 0) return null;
  // From when the day is, unless that is the minute already said.
  const readAtMs = freshness.kind === "stale" ? freshness.readAtMs : day?.readAtMs ?? null;
  const readAt = readAtMs === null || clock(readAtMs) === triedAt ? null : clock(readAtMs);
  const [first, second] = others;
  return {
    band: freshness.kind === "stale",
    words: [failed, wordsOf(others, clock, readAt), day !== null && first === undefined ? EACH_MINUTE : ""].filter(Boolean).join(" "),
    only: day === null ? (second === undefined && freshness.kind === "live" ? first?.part ?? null : null) : first === undefined ? "day" : null,
    failed: day !== null || first !== undefined,
  };
}
