import { describe, expect, it, vi } from "vitest";

vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));
const { walkedOnABadDevice } = await import("../../model/records/misfortunes.js");

// The machine's made-up sessions over the device's real records, on devices that fail now and then at any write: full,
// dropping it without a word, refusing everything from there on, cleared, or with the page dying before it. The judge is
// the machine's own, unchanged.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

// Each of these once went wrong, by the machine or by its judge. What was the machine's has a case of its own by name as well.
const ONCE_WRONG = [142_992, 151_308, 152_284, 154_773, 156_067, 159_763, 167_991, 251_814, 301_084, 21_024_476, 21_089_944, 41_141_889, 16_864_485];

describe("made-up sessions on devices that fail", () => {
  it.each(ONCE_WRONG)("number %i, which once went wrong", async (seed) => {
    const { wrong, story } = await walkedOnABadDevice(seed);
    expect(wrong, story.join("\n")).toEqual([]);
  });

  it(`${String(COUNT)} of them: what was made is kept where it is said to be, and each ends`, async () => {
    const met = new Map<string, number>();
    const struck = new Map<string, number>();
    const wrong: string[] = [];
    let played = 0;
    for (let seed = FIRST; seed < FIRST + COUNT && wrong.length < 5; seed += 1) {
      const session = await walkedOnABadDevice(seed);
      played += 1;
      for (const state of session.met) met.set(state, (met.get(state) ?? 0) + 1);
      for (const [what, times] of session.struck) struck.set(what, (struck.get(what) ?? 0) + times);
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}\n  ${JSON.stringify(Object.fromEntries(session.struck))}`);
    }
    process.stdout.write(`${String(played)} of ${String(COUNT)} sessions from number ${String(FIRST)} on devices that fail, ${String(wrong.length)} of them wrong; ${JSON.stringify(Object.fromEntries(struck))}; ${JSON.stringify(Object.fromEntries(met))}\n`);
    expect(wrong.join("\n\n")).toBe("");
    for (const what of ["full", "dropped", "dies", "refused", "cleared"]) expect(struck.get(what) ?? 0, what).toBeGreaterThan(0);
  }, 2_400_000);
});
