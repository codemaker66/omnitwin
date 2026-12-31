import { useEffect, useMemo, useState } from "react";
import type { CalendarPhaseEntry, OpenUrgentIssue } from "@omnitwin/types";
import { getOpenUrgentIssues } from "../../../api/event-day-ops.js";

// ---------------------------------------------------------------------------
// The urgent issues still open, on the cards of the rooms they concern.
//
// An urgent issue rang the bell once and then stood on its event's page alone.
// The board asks, for the events on its day, which are still open: every minute
// while it is in view, when it is shown again, when the device comes back
// online and whenever the day itself is read again. One resolved or closed is
// gone at the next read. A read that fails keeps what was last known, and until
// one has landed (an API from before this read never answers it) nothing is said.
// ---------------------------------------------------------------------------

export const URGENT_ISSUES_INTERVAL_MS = 60_000;
const NONE: readonly OpenUrgentIssue[] = [];

/** The first 160 letters: about two lines of a card. */
const CARD_START = /^.{0,160}/u;

/** What a card has room for of what was written, cut between two words; the issue it opens has all of it.
 *  Without the full stop that ends it, since the hour goes on from it. */
export function cardWords(words: string): string {
  const written = words.replace(/\s+/gu, " ").trim();
  const cut = CARD_START.exec(written)?.[0] ?? "";
  if (cut === written) return written.replace(/([^.])\.$/u, "$1");
  const between = cut.lastIndexOf(" ");
  return `${cut.slice(0, between === -1 ? undefined : between).replace(/[\s.,;:]+$/u, "")}…`;
}

/** `readAgain` is anything that changes when the day has been read anew. Another
 *  day asks anew; what is known of an event on both stands meanwhile, and
 *  `urgentByRoom` gives a card nothing of an event that is not on it. */
function useUrgentIssues(eventIds: readonly string[], enabled: boolean, readAgain: unknown): readonly OpenUrgentIssue[] {
  const key = enabled ? [...new Set(eventIds)].sort().join(",") : "";
  const [known, setKnown] = useState(NONE);
  useEffect(() => {
    if (key === "") return;
    let controller = new AbortController();
    const read = (): void => {
      // A newer read always wins.
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      getOpenUrgentIssues(key.split(","), signal)
        .then((issues) => { if (!signal.aborted) setKnown(issues); })
        .catch(() => undefined);
    };
    const readInView = (): void => { if (document.visibilityState === "visible") read(); };
    read();
    const timer = window.setInterval(readInView, URGENT_ISSUES_INTERVAL_MS);
    document.addEventListener("visibilitychange", readInView);
    window.addEventListener("online", read);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", readInView);
      window.removeEventListener("online", read);
    };
  }, [key, readAgain]);
  // Turned into the wall's display, the board says none of what it knew.
  return key === "" ? NONE : known;
}

/** Which events each room's card is about on the day: those booked in it, and those with a part of their day in it. */
export function eventsByRoom(
  lanes: readonly { readonly room: { readonly id: string }; readonly slots: readonly { readonly eventId: string | null }[] }[],
  phases: readonly Pick<CalendarPhaseEntry, "eventId" | "spaceId" | "eventBooking">[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const rooms = new Map(lanes.map((lane) => [lane.room.id, new Set(lane.slots.flatMap((slot) => (slot.eventId === null ? [] : [slot.eventId])))]));
  // One that nobody has booked needs no room (loose-phases.ts).
  for (const phase of phases) if (phase.eventBooking !== null) rooms.get(phase.spaceId)?.add(phase.eventId);
  return rooms;
}

/** The urgent issues each room's card says, for the day as the board holds it. */
export function useUrgentByRoom(
  lanes: Parameters<typeof eventsByRoom>[0],
  phases: Parameters<typeof eventsByRoom>[1],
  enabled: boolean,
  readAgain: unknown,
): ReadonlyMap<string, readonly OpenUrgentIssue[]> {
  const rooms = useMemo(() => eventsByRoom(lanes, phases), [lanes, phases]);
  const eventIds = useMemo(() => [...rooms.values()].flatMap((events) => [...events]), [rooms]);
  const issues = useUrgentIssues(eventIds, enabled, readAgain);
  return useMemo(() => urgentByRoom(issues, rooms), [issues, rooms]);
}

/**
 * Each room's urgent issues, newest first. One logged on a part of the day goes
 * to that part's room, when its event is on that room's card; any other goes to
 * every room its event has, since nobody has said which it is.
 */
export function urgentByRoom(
  issues: readonly OpenUrgentIssue[],
  rooms: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, readonly OpenUrgentIssue[]> {
  const byRoom = new Map<string, OpenUrgentIssue[]>();
  for (const issue of issues) {
    const theirs = [...rooms].filter(([, events]) => events.has(issue.eventId)).map(([roomId]) => roomId);
    const named = issue.spaceId !== null && theirs.includes(issue.spaceId) ? [issue.spaceId] : theirs;
    for (const roomId of named) byRoom.set(roomId, [...(byRoom.get(roomId) ?? []), issue]);
  }
  return byRoom;
}
