import { afterEach, describe, expect, it, vi } from "vitest";
import { annasPlan, moved, piece, PLAN } from "../../model/protocol/made-up.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { walked } from "../../model/protocol/walk.js";
import { allIsWell, placeHere } from "../protocol/at-the-page.js";
import { DAY } from "./a-page.js";

vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));

// ---------------------------------------------------------------------------
// Whole pages, the machine and these records, on computers whose clock is a
// long way from the platform's. The thirty days of a version set aside are
// counted by the platform's time, so nothing of a person's goes with them.
// ---------------------------------------------------------------------------

/** From here on the platform's time is so far ahead of every computer's; behind it, where that is less than nothing. */
function platformAhead(by: number): void {
  vi.spyOn(Session.prototype, "now").mockImplementation(function (this: Session) { return new Date(this.wall + by).toISOString(); });
}
afterEach(() => { vi.restoreAllMocks(); });

const kept = (session: Session, tab: Tab): number => session.deviceOf(tab).large.size;

/** Anna has changed the plan and so has a colleague. She is asked, on this page or on the one she opens next, and has the other version shown. */
async function chose(opensAgain: boolean): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(annasPlan());
  const tab = await session.open(PLAN);
  session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
  await tab.change(moved(3));
  if (opensAgain) await tab.reopen();
  await session.pass(5000);
  expect(tab.shown.words).toBe("Changed elsewhere");
  await tab.press("theirs");
  return { session, tab };
}

describe("a computer whose clock is wrong", () => {
  it.each<[string, number]>([
    ["right, to compare", 0], ["a day behind", DAY], ["forty days behind", 40 * DAY], ["five years behind", 5 * 365 * DAY], ["forty days ahead", -40 * DAY],
  ])("%s: her version is set aside, is there on the next page and the one after, and comes back", async (_name, by) => {
    platformAhead(by);
    for (const opensAgain of [false, true]) {
      const { session, tab } = await chose(opensAgain);
      expect([placeHere(tab), tab.offers, kept(session, tab)]).toEqual([0, ["restore"], 1]);
      await tab.reopen();
      await session.pass(60_000);
      expect([tab.offers, kept(session, tab)]).toEqual([["restore"], 1]);
      await tab.press("restore");
      expect(placeHere(tab)).toBe(3);
      allIsWell(session);
    }
  });

  const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
  const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 200);
  it.each<[number, number]>([[2115, 40 * DAY], [2115, -40 * DAY]])("the made-up session %i, which once went wrong, with the clock %i ms behind", async (seed, by) => {
    platformAhead(by);
    const { wrong, story } = await walked(seed);
    expect(wrong, story.join("\n")).toEqual([]);
  });

  it.each<[string, number]>([["forty days behind", 40 * DAY], ["forty days ahead", -40 * DAY]])("%s: the machine's made-up sessions, by its own judge", async (_name, by) => {
    platformAhead(by);
    const wrong: string[] = [];
    for (let seed = FIRST; seed < FIRST + COUNT && wrong.length < 5; seed += 1) {
      const session = await walked(seed);
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    expect(wrong.join("\n\n")).toBe("");
  }, 2_400_000);
});
