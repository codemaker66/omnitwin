import { describe, expect, it } from "vitest";
import { walked } from "../../model/protocol/walk.js";

// The made-up sessions once more, beside a diary that the venue goes on writing in: what the pages ask of it comes late,
// or not at all, while they work, lose the connection, sign out and come back. The judge knows what the platform has
// told to whom, and holds what each page says to that.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 300);

type Beside = { readonly sends?: boolean | "the venue has it"; readonly events?: boolean; readonly looks?: boolean; readonly accounts?: boolean; readonly chooses?: boolean };

describe("made-up sessions beside the venue's diary", () => {
  it.each<readonly [what: string, beside: Beside, count: number]>([
    ["each page says of it what the platform told whoever is there, and at rest what it has now", {}, COUNT],
    ["and with a plan that is sent, what is said of the event, and its earlier versions", { sends: true, events: true, looks: true }, Math.ceil(COUNT / 3)],
    ["and with a plan that is nobody's, and goes into an account", { accounts: true }, Math.ceil(COUNT / 3)],
  ])("%s", async (_what, beside, count) => {
    const wrong: string[] = [];
    let [played, told, rests] = [0, 0, 0];
    for (let seed = FIRST; seed < FIRST + count && wrong.length < 5; seed += 1) {
      const session = await walked(seed, 40, { ...beside, diaries: true });
      played += 1;
      told += Number(session.met.includes("the diary told"));
      rests += Number(session.met.includes("the diary at rest"));
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    process.stdout.write(`${String(played)} of ${String(count)} sessions from number ${String(FIRST)} beside a diary, ${String(wrong.length)} of them wrong, told in ${String(told)}, at rest in ${String(rests)}\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(Math.min(told, rests)).toBeGreaterThan(count / 5);
  }, 2_400_000);

  it("the venue's people choose the plan for a part of the day: the version on their screen, and each press is told what became of it", async () => {
    const wrong: string[] = [], met = new Map<string, number>(), all = ["pressed for a part of the day", "a part of the day at rest", "goes by this plan at rest"], whys = new Map<string, number>();
    for (let seed = FIRST; seed < FIRST + COUNT && wrong.length < 5; seed += 1) {
      const session = await walked(seed, 40, { diaries: true, chooses: true, looks: seed % 3 === 0, events: seed % 3 === 1 });
      for (const one of all) if (session.met.includes(one)) met.set(one, (met.get(one) ?? 0) + 1);
      for (const one of session.met) if (one.startsWith("told why not")) whys.set(one, (whys.get(one) ?? 0) + 1);
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    process.stdout.write(`${String(COUNT)} of ${String(COUNT)} sessions from number ${String(FIRST)} that choose, ${String(wrong.length)} of them wrong, ${[...met, ...whys].map(([one, times]) => `${one} in ${String(times)}`).join(", ")}\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(Math.min(...all.map((one) => met.get(one) ?? 0))).toBeGreaterThan(COUNT / 8);
    expect(whys.size).toBeGreaterThan(2);
  }, 2_400_000);
});
