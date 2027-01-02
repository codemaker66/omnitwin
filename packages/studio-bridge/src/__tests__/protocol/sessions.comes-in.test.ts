import { describe, expect, it } from "vitest";
import { walked } from "../../model/protocol/walk.js";

// The made-up sessions once more, with a Studio that says when nothing is under way, and with colleagues who go on saving.
// What they save comes in as the page stands: beside edits and undos, lost and late answers, words that are taken out of
// the plan, full devices, a second tab, and pages that sleep. The judge holds it to what every other session is held to:
// what was made is kept, and what is said is so.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

type Beside = Parameters<typeof walked>[2];

describe("made-up sessions in which colleagues' versions come in", () => {
  it.each<readonly [what: string, beside: Beside, count: number]>([
    ["nothing of anybody's is lost by it, and the page says no more than is so", {}, COUNT],
    ["and with what is said of the event, and earlier versions that are brought back", { events: true, looks: true }, Math.ceil(COUNT / 2)],
    ["and with a plan that is sent to its venue", { sends: true }, Math.ceil(COUNT / 2)],
    ["and with guests who are kept with the plan", { guests: true }, Math.ceil(COUNT / 2)],
  ])("%s", async (_what, beside, count) => {
    const wrong: string[] = [];
    let [played, came] = [0, 0];
    for (let seed = FIRST; seed < FIRST + count && wrong.length < 5; seed += 1) {
      const session = await walked(seed, 40, { ...beside, rests: true });
      played += 1;
      if (session.met.includes("came in")) came += 1;
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    process.stdout.write(`${String(played)} of ${String(count)} sessions from number ${String(FIRST)} at rest, ${String(wrong.length)} of them wrong; in ${String(came)} a colleague's version came in\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(came).toBeGreaterThan(0);
  }, 2_400_000);
});
