import { describe, expect, it } from "vitest";
import { walked } from "../../model/protocol/walk.js";

// The made-up sessions once more, with guests: whoever is at a page writes some of them down and takes them out, says
// yes to the notice, or takes everybody away, while the plan itself is changed, saved, sent and erased from. The judge
// knows who was written down where, and by whom they were taken out (model/protocol/walk-guests.ts).
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 300);

type Beside = { readonly sends?: boolean | "the venue has it"; readonly events?: boolean; readonly accounts?: boolean };

describe("made-up sessions with guests", () => {
  it.each<readonly [what: string, beside: Beside, count: number, meets: readonly string[]]>([
    ["no name leaves a device before its yes, nobody is lost, and nobody comes back", {}, COUNT, ["sent", "a yes", "guests: plan", "guests at rest, with every question answered"]],
    ["and with a plan that goes to the venue", { sends: true, events: true }, Math.ceil(COUNT / 3), ["sent", "guests at rest, with every question answered"]],
    ["and while the venue has the plan, whose event is on another day by then", { sends: "the venue has it" }, Math.ceil(COUNT / 3), ["written while the venue has it", "the event has moved, and a page says so"]],
    ["and with a plan that is nobody's, and goes into an account", { accounts: true }, Math.ceil(COUNT / 3), ["guests: device"]],
  ])("%s", async (_what, beside, count, meets) => {
    const wrong: string[] = [], met = new Map<string, number>();
    let played = 0;
    for (let seed = FIRST; seed < FIRST + count && wrong.length < 5; seed += 1) {
      const session = await walked(seed, 40, { ...beside, guests: true });
      played += 1;
      for (const one of new Set(session.met)) met.set(one, (met.get(one) ?? 0) + 1);
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    const counts = ["sent", "a yes", "everybody taken out", "guests: device", "guests: plan", "guests: seats", "somebody else had the seat", "something in the way", "written while the venue has it", "the event has moved, and a page says so", "the new day was taken", "guests at rest", "guests at rest, with every question answered"].map((one) => `${one} ${String(met.get(one) ?? 0)}`);
    process.stdout.write(`${String(played)} of ${String(count)} sessions from number ${String(FIRST)} with guests, ${String(wrong.length)} of them wrong; ${counts.join(", ")}\n`);
    expect(wrong.join("\n\n")).toBe("");
    for (const one of meets) expect([one, (met.get(one) ?? 0) > count / 8]).toEqual([one, true]);
  }, 2_400_000);
});
