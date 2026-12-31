import { describe, expect, it } from "vitest";
import { walked } from "../../model/protocol/walk.js";

// The made-up sessions once more, in which somebody has the plan made as a PDF and takes it away: while a change of theirs
// is on its way, a colleague saves, answers are lost or late, the sign-in ends, another tab sends for this one, and the
// page sleeps or loads itself again. The judge knows each version, and holds every file that is taken to the room that the
// person sees at that moment.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 300);

type Beside = { readonly sends?: boolean | "the venue has it"; readonly events?: boolean; readonly looks?: boolean; readonly accounts?: boolean };

describe("made-up sessions in which somebody takes the plan away as a PDF", () => {
  it.each<readonly [what: string, beside: Beside, count: number]>([
    ["each file shows the room that they see, or the page says that it is a newer one", {}, COUNT],
    ["and with a plan that is sent, what is said of the event, and its earlier versions", { sends: true, events: true, looks: true }, Math.ceil(COUNT / 3)],
    ["and with a plan that is nobody's, and goes into an account", { accounts: true }, Math.ceil(COUNT / 3)],
  ])("%s", async (_what, beside, count) => {
    const wrong: string[] = [];
    let [played, taken] = [0, 0];
    for (let seed = FIRST; seed < FIRST + count && wrong.length < 5; seed += 1) {
      const session = await walked(seed, 40, { ...beside, papers: true });
      played += 1;
      taken += session.story.filter((line) => / takes the PDF away$/u.test(line)).length;
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    process.stdout.write(`${String(played)} of ${String(count)} sessions from number ${String(FIRST)} with a PDF, ${String(wrong.length)} of them wrong, ${String(taken)} taken away\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(taken).toBeGreaterThan(count / 4);
  }, 2_400_000);
});
