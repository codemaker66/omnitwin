import { describe, expect, it } from "vitest";
import { EVENT_STATUSES } from "@omnitwin/types";
import { isOver } from "../services/numbers-seen.js";

// ---------------------------------------------------------------------------
// When an event is over (T-1160), and no department is asked about its numbers
// any more: one rule for its page, for a press there and for the first screen.
// ---------------------------------------------------------------------------

const at = (iso: string): number => Date.parse(iso);
const event = (startsAt: string | null, endsAt: string | null, status = "confirmed") =>
  ({ status, startsAt: startsAt === null ? null : new Date(startsAt), endsAt: endsAt === null ? null : new Date(endsAt) });

describe("an event is over", () => {
  it.each<[what: string, event: ReturnType<typeof event>, now: string, over: boolean]>([
    ["not before it begins", event("2031-03-28T18:00:00Z", "2031-03-29T01:00:00Z"), "2031-03-28T17:59:00Z", false],
    ["not while a night runs on past midnight", event("2031-03-28T18:00:00Z", "2031-03-29T01:00:00Z"), "2031-03-29T00:59:59Z", false],
    ["once its end has passed", event("2031-03-28T18:00:00Z", "2031-03-29T01:00:00Z"), "2031-03-29T01:00:00Z", true],
    ["on the last of several days, and not on the first", event("2031-03-28T09:00:00Z", "2031-03-30T17:00:00Z"), "2031-03-29T12:00:00Z", false],
    ["without an end, not on the night it begins", event("2031-03-28T18:00:00Z", null), "2031-03-29T03:00:00Z", false],
    ["without an end, a day after it began", event("2031-03-28T18:00:00Z", null), "2031-03-29T18:00:00Z", true],
    ["never by the clock while it has no day", event(null, null), "2031-03-29T18:00:00Z", false],
  ])("%s", (_what, one, now, over) => {
    expect(isOver(one, at(now))).toBe(over);
  });

  it("whatever its hours once it has taken place, was closed, or is not going ahead", () => {
    const ahead = (status: string): boolean => isOver(event("2031-03-28T18:00:00Z", "2031-03-29T01:00:00Z", status), at("2031-03-01T09:00:00Z"));
    expect(EVENT_STATUSES.filter(ahead)).toEqual(["executed", "closed", "cancelled", "lost"]);
  });
});
