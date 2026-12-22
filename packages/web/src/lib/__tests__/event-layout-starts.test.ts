import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EVENT_LAYOUT_START_KEPT_MS,
  eventLayoutSignOutsOf,
  eventLayoutStartKey,
  forgetEventLayoutStart,
  forgetEventLayoutStartsOf,
  forgetOldEventLayoutStarts,
  keepEventLayoutStart,
  readEventLayoutStart,
} from "../event-layout-starts.js";

// ---------------------------------------------------------------------------
// A press on "Start a layout for this event" is kept on this device until it
// is settled, and it names the event. It leaves the device when its person
// signs out, and at the app's next start once its day is past, whoever's it
// is. What a press holds, and how the next is settled by it, is tested with
// the screen (EventLinkedPlannerBootstrap.start.test.tsx).
// ---------------------------------------------------------------------------

const MINE = eventLayoutStartKey("event-1", "room-1");
const MINE_2 = eventLayoutStartKey("event-2", "room-1");
const THEIRS = eventLayoutStartKey("event-3", "room-1");
const BROKEN = eventLayoutStartKey("event-4", "room-1");
const start = (userId: string, since = Date.now()): { readonly userId: string; readonly since: number; readonly name: string } => ({ userId, since, name: "Duncan wedding" });

/** The browser refuses to store anything more (its storage is full, or site data is blocked), from here to the end of the case. */
function refuseToStore(): void {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  vi.restoreAllMocks();
  for (const key of [MINE, MINE_2, THEIRS]) forgetEventLayoutStart(key);
});

describe("signing out", () => {
  it("forgets every start of that person's kept on this device, and nobody else's, nor anything else", () => {
    keepEventLayoutStart(MINE, start("user-a"));
    keepEventLayoutStart(MINE_2, start("user-a"));
    keepEventLayoutStart(THEIRS, start("user-ab"));
    localStorage.setItem("venviewer.something-else", JSON.stringify(start("user-a")));
    forgetEventLayoutStartsOf("user-a");
    expect(localStorage.getItem(MINE)).toBeNull();
    expect(localStorage.getItem(MINE_2)).toBeNull();
    expect(localStorage.getItem(THEIRS)).not.toBeNull();
    expect(localStorage.getItem("venviewer.something-else")).not.toBeNull();
  });

  it("forgets the ones this tab holds because the browser refused to store them, and leaves another person's", () => {
    refuseToStore();
    keepEventLayoutStart(MINE, start("user-a"));
    keepEventLayoutStart(THEIRS, start("user-b"));
    expect(readEventLayoutStart(MINE, "user-a").remembered).toMatchObject({ userId: "user-a" });
    forgetEventLayoutStartsOf("user-a");
    expect(readEventLayoutStart(MINE, "user-a")).toEqual({ stored: null, remembered: null });
    expect(readEventLayoutStart(THEIRS, "user-b").remembered).toMatchObject({ userId: "user-b" });
  });

  it("counts for that person alone, so a press still under way in this tab knows its person has gone", () => {
    const before = [eventLayoutSignOutsOf("user-c"), eventLayoutSignOutsOf("user-d")];
    forgetEventLayoutStartsOf("user-c");
    expect([eventLayoutSignOutsOf("user-c"), eventLayoutSignOutsOf("user-d")]).toEqual([Number(before[0]) + 1, before[1]]);
  });
});

describe("a start past its day", () => {
  it("goes at the app's next start, whoever's it is, with any that cannot be read; one in its day stays", () => {
    const now = Date.now();
    keepEventLayoutStart(MINE, start("user-a", now - EVENT_LAYOUT_START_KEPT_MS - 1));
    keepEventLayoutStart(MINE_2, start("user-a", now - EVENT_LAYOUT_START_KEPT_MS + 60_000));
    keepEventLayoutStart(THEIRS, start("user-b", now - 2 * EVENT_LAYOUT_START_KEPT_MS));
    localStorage.setItem(BROKEN, "{\"version\":1");
    localStorage.setItem("venviewer.something-else", "{not json");
    forgetOldEventLayoutStarts(now);
    expect(localStorage.getItem(MINE)).toBeNull();
    expect(localStorage.getItem(THEIRS)).toBeNull();
    expect(localStorage.getItem(BROKEN)).toBeNull();
    expect(localStorage.getItem(MINE_2)).not.toBeNull();
    expect(localStorage.getItem("venviewer.something-else")).toBe("{not json");
  });

  it("is looked for late and by itself from the app's entry, never by a static import", () => {
    const entry = readFileSync(resolve(import.meta.dirname, "../../main.tsx"), "utf8");
    expect(entry).not.toMatch(/from\s+["']\.\/lib\/event-layout-starts/);
    // In the block that runs a while after the page has settled, with the planner's draft sweep.
    const delayed = /window\.setTimeout\(\(\) => \{([\s\S]*?)\}, PLANNER_DRAFT_SWEEP_DELAY_MS\);/.exec(entry)?.[1] ?? "";
    expect(delayed).toContain('import("./lib/event-layout-starts.js").then(({ forgetOldEventLayoutStarts }) => { forgetOldEventLayoutStarts(); })');
  });

  it("is never given to a press, even before it has gone, nor is one from a clock since set back by more than a day", () => {
    keepEventLayoutStart(MINE, start("user-a", Date.now() - EVENT_LAYOUT_START_KEPT_MS - 1));
    expect(readEventLayoutStart(MINE, "user-a")).toEqual({ stored: null, remembered: null });
    keepEventLayoutStart(MINE, start("user-a", Date.now() + 2 * EVENT_LAYOUT_START_KEPT_MS));
    expect(readEventLayoutStart(MINE, "user-a")).toEqual({ stored: null, remembered: null });
    forgetOldEventLayoutStarts();
    expect(localStorage.getItem(MINE)).toBeNull();
  });
});

it("never throws where the browser refuses its storage altogether", () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new Error("blocked"); });
  keepEventLayoutStart(MINE, start("user-a"));
  expect(readEventLayoutStart(MINE, "user-a").remembered).toMatchObject({ userId: "user-a" });
  forgetOldEventLayoutStarts();
  expect(readEventLayoutStart(MINE, "user-a").remembered).toMatchObject({ userId: "user-a" });
  forgetEventLayoutStartsOf("user-a");
  expect(readEventLayoutStart(MINE, "user-a")).toEqual({ stored: null, remembered: null });
});
