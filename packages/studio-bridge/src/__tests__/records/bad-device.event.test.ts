import { describe, expect, it, vi } from "vitest";

vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));
const { walkedOnABadDevice } = await import("../../model/records/misfortunes.js");

// The made-up sessions in which somebody says what the event is, on devices that fail as in bad-device.test.ts: Studio's
// record of the event may not have been written, may not be readable, or may stand beside a room from another moment.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

// Each of these once went wrong.
const ONCE_WRONG = [
  // Signed out while they were asked to choose between two versions: the judge did not see that the page says so beside the question.
  9834080,
  // Nobody's event was brought over the plan's own tables and kept: the judge did not know that these were on the page, and looked for what they had made before.
  15808889,
  // A save the device holds was asked again as the device stopped taking anything: the judge wanted the page to have said so before.
  9895298,
] as const;

describe("made-up sessions with an event, on devices that fail", () => {
  it.each(ONCE_WRONG)("number %i, which once went wrong", async (seed) => {
    const { wrong, story } = await walkedOnABadDevice(seed, { events: true, sends: true });
    expect(wrong, story.join("\n")).toEqual([]);
  });

  it(`${String(COUNT)} of them: nothing that was said of an event is lost without a word`, async () => {
    const wrong: string[] = [];
    let [played, said] = [0, 0];
    for (let seed = FIRST; seed < FIRST + COUNT && wrong.length < 5; seed += 1) {
      const session = await walkedOnABadDevice(seed, { events: true, sends: seed % 2 === 0 });
      played += 1;
      said += session.story.filter((line) => / the event\b/u.test(line)).length;
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}\n  ${JSON.stringify(Object.fromEntries(session.struck))}`);
    }
    process.stdout.write(`${String(played)} of ${String(COUNT)} sessions from number ${String(FIRST)} with an event on devices that fail, ${String(wrong.length)} of them wrong, ${String(said)} times something said of it\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(said).toBeGreaterThan(COUNT);
  }, 2_400_000);
});
