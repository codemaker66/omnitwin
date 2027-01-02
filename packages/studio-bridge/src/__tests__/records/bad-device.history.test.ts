import { describe, expect, it, vi } from "vitest";

vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));
const { walkedOnABadDevice } = await import("../../model/records/misfortunes.js");

// The made-up sessions in which somebody looks at the plan's earlier versions and brings one back, on devices that fail as
// in bad-device.test.ts: the page that opens after it may be told nothing by the tab's storage, and their work may not be on the device.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

describe("made-up sessions with earlier versions, on devices that fail", () => {
  it(`${String(COUNT)} of them: a room is brought back over nothing that is lost without a word`, async () => {
    const wrong: string[] = [];
    let [played, brought] = [0, 0];
    for (let seed = FIRST; seed < FIRST + COUNT && wrong.length < 5; seed += 1) {
      const session = await walkedOnABadDevice(seed, { looks: true, events: seed % 3 === 0, sends: seed % 2 === 0 });
      played += 1;
      brought += session.story.filter((line) => / brings version \d+ back$/u.test(line)).length;
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}\n  ${JSON.stringify(Object.fromEntries(session.struck))}`);
    }
    process.stdout.write(`${String(played)} of ${String(COUNT)} sessions from number ${String(FIRST)} with earlier versions on devices that fail, ${String(wrong.length)} of them wrong, ${String(brought)} brought back\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(brought).toBeGreaterThan(COUNT / 20);
  }, 2_400_000);
});
