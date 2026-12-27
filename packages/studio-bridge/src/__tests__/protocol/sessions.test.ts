import { describe, expect, it } from "vitest";
import { walked } from "../../model/protocol/walk.js";

// Made-up sessions, a number to each: edits, copies, undos, lost and late answers, refusals, clashes, two devices, two
// tabs, sign-outs, closed pages, pages put to sleep, full devices, words taken out, a plan that is theirs no longer and then again, the
// older planner writing to the same plan, work kept as a new plan, and a plan deleted at the end. Each is judged after
// every act by what the people did and what the platform holds. A fault prints its number, its story and what was wrong.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

// Each of these once went wrong, by the machine or by its judge. A change to what a session draws makes other stories of
// them, so each fault of the machine's has a case of its own by name as well.
const ONCE_WRONG = [174, 215, 226, 304, 782, 902, 2020, 2566, 3866, 20_580, 20_798, 31_740, 35_119, 112_144, 121_345, 319_375, 381_689, 383_553, 387_660, 391_735, 391_996, 435_870, 620_884, 1_433_249, 82_919, 86_364, 301_084, 302_606, 9_680_442, 5_012_158, 20_026_354, 20_613_225, 20_806_921, 20_965_022, 30_530_817, 40_165_251, 40_321_428, 40_567_646];

describe("made-up sessions", () => {
  it.each(ONCE_WRONG)("number %i, which once went wrong", async (seed) => {
    const { wrong, story } = await walked(seed);
    expect(wrong, story.join("\n")).toEqual([]);
  });

  it(`${String(COUNT)} of them: what was made is kept, what is said is so, and each ends`, async () => {
    const met = new Map<string, number>();
    const wrong: string[] = [];
    let saves = 0;
    let played = 0;
    for (let seed = FIRST; seed < FIRST + COUNT && wrong.length < 5; seed += 1) {
      const session = await walked(seed);
      played += 1;
      saves += session.saves;
      for (const state of session.met) met.set(state, (met.get(state) ?? 0) + 1);
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    // It stops at the fifth that is wrong, so what was asked for is not what was played.
    process.stdout.write(`${String(played)} of ${String(COUNT)} sessions from number ${String(FIRST)}, ${String(wrong.length)} of them wrong, ${String(saves)} saves sent; how many met each state: ${JSON.stringify(Object.fromEntries(met))}\n`);
    expect(wrong.join("\n\n")).toBe("");
    for (const state of ["saved", "saving", "changed-elsewhere newer", "changed-elsewhere sent", "not-saved offline", "not-saved signed-out", "not-saved saving-not-open", "not-saved words-in-doubt", "not-saved refused", "not-saved paused", "not-saved no-access", "kept-as-new", "deleted", "asleep", "from-nobody", "from-nobody, opened"]) {
      expect(met.get(state) ?? 0, `sessions that met ${state}`).toBeGreaterThan(0);
    }
  }, 2_400_000);
});
