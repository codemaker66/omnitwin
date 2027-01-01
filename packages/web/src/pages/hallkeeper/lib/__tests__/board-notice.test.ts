import { describe, expect, it } from "vitest";
import { boardNotice, type UnreadParts } from "../board-notice.js";
import type { BoardFreshness } from "../use-board-clock.js";

// ---------------------------------------------------------------------------
// One notice for whatever could not be read, however many parts it is: which
// they are, from when what stands there is, and what is missing altogether.
// It never calls a part younger than it is.
// ---------------------------------------------------------------------------

const ZONE = "Europe/London";
const at = (clock: string): number => Date.parse(`2026-12-30T${clock}:00.000Z`);
const ALL_READ: UnreadParts = { day: null, rota: null, changes: null, rooms: null, requests: null, suppliers: null, checks: null };
/** The day as read at one, and a try that failed at five past. */
const DAY = { failedAtMs: at("13:05"), readAtMs: at("13:00"), pressed: false };
const PRESSED = { ...DAY, pressed: true };
const LIVE: BoardFreshness = { kind: "live" };
const OFFLINE: BoardFreshness = { kind: "offline", sinceMs: at("13:02") };
const STALE: BoardFreshness = { kind: "stale", readAtMs: at("13:00") };

const words = (freshness: BoardFreshness, parts: Partial<UnreadParts>): string | null =>
  boardNotice(freshness, { ...ALL_READ, ...parts }, ZONE)?.words ?? null;

describe("the board's one notice", () => {
  it("says nothing while everything is read", () => {
    expect(boardNotice(LIVE, ALL_READ, ZONE)).toBeNull();
  });

  it.each<[string, Partial<UnreadParts>, string]>([
    ["the day", { day: DAY }, "Couldn’t refresh at 13:05. Showing the day as read at 13:00. The board tries again each minute."],
    ["the day, read in the same minute", { day: { ...DAY, readAtMs: at("13:05") } }, "Couldn’t refresh at 13:05. The board tries again each minute."],
    ["the crew", { rota: { readAtMs: at("12:58") } }, "Who is on setup is as read at 12:58; the rota could not be read since. The board tries again each minute."],
    ["a crew never read", { rota: { readAtMs: null } }, "The rota could not be read, so who is on setup is not shown. The board tries again each minute."],
    ["what changed", { changes: { readAtMs: at("13:02") } }, "What changed is as read at 13:02; it could not be read since. The board tries again each minute."],
    ["changes never read", { changes: { readAtMs: null } }, "What changed could not be read, so it is not shown. The board tries again each minute."],
    ["the rooms' records", { rooms: { readAtMs: at("13:01") } }, "What other people recorded in the rooms is as read at 13:01; it could not be read since. The board tries again every 30 seconds."],
    ["rooms' records never read", { rooms: { readAtMs: null } }, "What other people recorded in the rooms could not be read, so it is not shown. The board tries again every 30 seconds."],
    ["the requests", { requests: { readAtMs: at("13:01") } }, "The requests are as read at 13:01; they could not be read since. The board tries again every 30 seconds."],
    ["requests never read", { requests: { readAtMs: null } }, "The requests could not be read, so any that wait are not shown. The board tries again every 30 seconds."],
    ["the suppliers", { suppliers: { readAtMs: at("13:01") } }, "The suppliers are as read at 13:01; they could not be read since. The board tries again each minute."],
    ["suppliers never read", { suppliers: { readAtMs: null } }, "The suppliers could not be read, so they are not shown. The board tries again each minute."],
    ["the building's checks", { checks: { readAtMs: at("13:01") } }, "The building’s checks are as read at 13:01; they could not be read since. The board tries again each minute."],
    ["checks never read", { checks: { readAtMs: null } }, "The building’s checks could not be read, so they are not shown. The board tries again each minute."],
  ])("says of %s alone what there is to say of it", (_part, parts, said) => {
    const notice = boardNotice(LIVE, { ...ALL_READ, ...parts }, ZONE);
    expect(notice).toEqual({ band: false, words: said, only: Object.keys(parts)[0], failed: true });
  });

  it("names several in one sentence, none of them younger than it is", () => {
    const notice = boardNotice(LIVE, {
      ...ALL_READ, rota: { readAtMs: at("12:58") }, rooms: { readAtMs: at("13:01") }, requests: { readAtMs: at("13:02") },
    }, ZONE);
    expect(notice?.words).toBe("Couldn’t read again: who is on setup, what other people recorded in the rooms and the requests. Shown as read at 12:58 or later. The board keeps trying.");
    expect(notice?.only).toBeNull();
    // Read in one minute, they are as of that minute, and "or later" would say less than is known.
    expect(words(LIVE, { rooms: { readAtMs: at("13:01") }, requests: { readAtMs: at("13:01") } }))
      .toBe("Couldn’t read again: what other people recorded in the rooms and the requests. Shown as read at 13:01. The board keeps trying.");
  });

  it("says apart what is old and what is missing", () => {
    expect(words(LIVE, { rota: { readAtMs: null }, requests: { readAtMs: null } }))
      .toBe("Couldn’t read the rota or the requests, so they are not shown. The board keeps trying.");
    expect(words(LIVE, { suppliers: { readAtMs: null }, checks: { readAtMs: null } }))
      .toBe("Couldn’t read the suppliers or the building’s checks, so they are not shown. The board keeps trying.");
    expect(words(LIVE, { rooms: { readAtMs: at("13:01") }, rota: { readAtMs: null } }))
      .toBe("Couldn’t read again: what other people recorded in the rooms. Shown as read at 13:01. Couldn’t read the rota, so who is on setup is not shown. The board keeps trying.");
    expect(words(LIVE, { rooms: { readAtMs: at("13:01") }, requests: { readAtMs: null } }))
      .toContain("Couldn’t read the requests, so any that wait are not shown.");
  });

  it("answers whoever pressed for the day while the line is down with when that try failed", () => {
    expect(words(OFFLINE, { day: DAY })).not.toContain("13:05");
    expect(words(OFFLINE, { day: PRESSED }))
      .toBe("Offline since 13:02 · reconnecting. Couldn’t refresh at 13:05. Showing the day as last read; the words still stand.");
  });

  const WITH_ALL = { rota: { readAtMs: at("12:58") }, changes: { readAtMs: at("13:02") }, rooms: { readAtMs: at("13:01") }, requests: { readAtMs: at("13:01") } };
  it.each<[string, Partial<UnreadParts>, string]>([
    ["the day alone", { day: DAY }, "Couldn’t refresh at 13:05. Showing the day as read at 13:00. The board tries again each minute."],
    ["a day last read in the minute it failed", { day: { ...DAY, failedAtMs: at("13:00") } }, "Couldn’t refresh at 13:00. The board tries again each minute."],
    ["the day and one more", { day: DAY, rota: WITH_ALL.rota }, "Couldn’t refresh at 13:05. Showing the day as read at 13:00. Who is on setup is as read at 12:58; the rota could not be read since. The board tries again each minute."],
    ["the day and two more", { day: DAY, rota: WITH_ALL.rota, requests: WITH_ALL.requests }, "Couldn’t refresh at 13:05. Showing the day as read at 13:00. Couldn’t read again: who is on setup and the requests. Shown as read at 12:58 or later. The board keeps trying."],
    ["the whole board", { day: DAY, ...WITH_ALL }, "Couldn’t refresh at 13:05. Showing the day as read at 13:00, the rest at 12:58 or later. The board keeps trying."],
  ])("says of %s the same once the day has grown old: nothing is said anew that nobody asked for", (_what, parts, said) => {
    const young = boardNotice(LIVE, { ...ALL_READ, ...parts }, ZONE);
    const old = boardNotice(STALE, { ...ALL_READ, ...parts }, ZONE);
    expect(young?.words).toBe(said);
    // The colour is all that changes: not the words, nor what the button says and reads.
    expect(old).toEqual({ ...young, band: true });
    expect(old?.failed).toBe(true);
  });

  it("lets a lost line explain what it explains, and adds only what nobody would know", () => {
    const lost = "Offline since 13:02 · reconnecting. Showing the day as last read; the words still stand.";
    expect(boardNotice(OFFLINE, ALL_READ, ZONE)).toEqual({ band: true, words: lost, only: null, failed: false });
    // The day, the crew, the marks and the records stand as last read, which it says.
    expect(words(OFFLINE, {
      day: DAY, rota: { readAtMs: at("12:58") },
      changes: { readAtMs: at("13:02") }, rooms: { readAtMs: at("13:01") },
      suppliers: { readAtMs: at("13:01") }, checks: { readAtMs: at("13:01") },
    })).toBe(lost);
    // Somebody may wait whom nobody knows about: from when the requests are, or that they are not there.
    expect(words(OFFLINE, { requests: { readAtMs: at("13:01") } }))
      .toBe(`${lost} The requests are as read at 13:01; they could not be read since. The board tries again every 30 seconds.`);
    expect(words(OFFLINE, { rota: { readAtMs: null }, requests: { readAtMs: null } }))
      .toBe(`${lost} Couldn’t read the rota or the requests, so they are not shown. The board keeps trying.`);
  });

  it("says of a whole board that it is old, and not of every part of it", () => {
    const rest = WITH_ALL;
    expect(words(STALE, { day: DAY, ...rest, rota: { readAtMs: at("13:00") } }))
      .toBe("Couldn’t refresh at 13:05. Showing all of it as read at 13:00 or later. The board keeps trying.");
    // The day itself was read, a moment ago as the line under the date says: it is the rest that is old.
    expect(words(LIVE, rest)).toBe("Couldn’t read the rest of the board again. Shown as read at 12:58 or later. The board keeps trying.");
    // What is missing altogether is said all the same.
    expect(words(STALE, { day: DAY, ...rest, rota: { readAtMs: null } }))
      .toBe("Couldn’t refresh at 13:05. Showing the day as read at 13:00, the rest at 13:01 or later. Couldn’t read the rota, so who is on setup is not shown. The board keeps trying.");
  });

  it("says from when a day is that is old because the line is down, and not because a read failed", () => {
    expect(boardNotice(STALE, ALL_READ, ZONE)).toEqual({ band: true, words: "Showing the day as read at 13:00.", only: null, failed: false });
    expect(boardNotice(STALE, { ...ALL_READ, rota: { readAtMs: at("12:58") } }, ZONE)).toEqual({
      band: true, words: "Showing the day as read at 13:00. Who is on setup is as read at 12:58; the rota could not be read since. The board tries again each minute.", only: null, failed: true,
    });
  });
});
