import { describe, expect, it } from "vitest";
import { walked } from "../../model/protocol/walk.js";

// The made-up sessions once more, about a plan whose earlier versions somebody looks at: beside everything that happens in
// them the sheet is opened, read further back, shut halfway, and an earlier room is brought back, while a colleague saves,
// answers are lost or late, words are taken out of the plan, the sign-in ends, and the page sleeps. The judge knows which
// versions the plan has, and holds the sheet to them.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

type Beside = { readonly sends?: boolean | "the venue has it"; readonly events?: boolean };

describe("made-up sessions in which somebody looks at the plan's earlier versions", () => {
  it.each<readonly [what: string, beside: Beside, count: number]>([
    ["an earlier room is brought back once, over the version on screen and nothing newer, and the sheet says no more than is so", {}, COUNT],
    ["and with a plan that is sent to its venue, and what is said of the event", { sends: true, events: true }, Math.ceil(COUNT / 2)],
    ["and with one that the venue has: what was sent or approved can be looked at once the plan is another", { sends: "the venue has it" }, Math.ceil(COUNT / 2)],
  ])("%s", async (_what, beside, count) => {
    const wrong: string[] = [];
    let [played, looked, brought, went] = [0, 0, 0, 0];
    for (let seed = FIRST; seed < FIRST + count && wrong.length < 5; seed += 1) {
      const session = await walked(seed, 40, { ...beside, looks: true });
      played += 1;
      looked += session.story.filter((line) => / looks at version \d/u.test(line)).length;
      brought += session.story.filter((line) => / brings version \d+ back$/u.test(line)).length;
      went += session.story.filter((line) => / has looked at what was (?:sent|approved)/u.test(line)).length;
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    process.stdout.write(`${String(played)} of ${String(count)} sessions from number ${String(FIRST)} with earlier versions, ${String(wrong.length)} of them wrong, ${String(looked)} versions looked at, ${String(brought)} brought back, ${String(went)} looks at what the venue has\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(looked).toBeGreaterThan(count);
    expect(brought).toBeGreaterThan(count / 20);
    if (beside.sends === "the venue has it") expect(went).toBeGreaterThan(count / 20);
  }, 2_400_000);
});
