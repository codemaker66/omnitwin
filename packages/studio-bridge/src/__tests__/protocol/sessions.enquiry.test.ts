import { describe, expect, it } from "vitest";
import { walked } from "../../model/protocol/walk.js";

// The made-up sessions once more, about a plan that was made in this browser with nobody signed in: whoever made it writes
// to the venue and sends the plan with that, while a change of theirs is on its way, answers are lost, late or somebody
// else's, another tab saves, the page sleeps or loads itself again, and the plan goes into an account. The judge knows each
// press by its words and by what was on the screen, what the venue has, and where an address may stand.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

describe("made-up sessions in which a visitor sends their plan with an enquiry", () => {
  it.each<readonly [what: string, beside: { readonly events?: boolean; readonly looks?: boolean; readonly sends?: boolean }, count: number]>([
    ["the venue has what was on the screen and what was typed, once, and each page says what is so", {}, COUNT],
    ["and with what is said of the event, its earlier versions, and a send for review once it is in an account", { events: true, looks: true, sends: true }, Math.ceil(COUNT / 2)],
  ])("%s", async (_what, beside, count) => {
    const wrong: string[] = [];
    const met = new Map<string, number>();
    let played = 0;
    for (let seed = FIRST; seed < FIRST + count && wrong.length < 5; seed += 1) {
      const session = await walked(seed, 40, { ...beside, accounts: true, enquiries: true });
      played += 1;
      for (const what of session.met) met.set(what, (met.get(what) ?? 0) + 1);
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    const [pressed, foundOut, atRest, older, same] = ["an enquiry pressed", "an enquiry found out about", "an enquiry at rest", "an older version is there", "this version is there"].map((what) => met.get(what) ?? 0);
    process.stdout.write(`${String(played)} of ${String(count)} sessions from number ${String(FIRST)} with an enquiry, ${String(wrong.length)} of them wrong; pressed in ${String(pressed)}, found out about in ${String(foundOut)}, sent at rest in ${String(atRest)}, an older version there in ${String(older)}, this one in ${String(same)}\n`);
    expect(wrong.join("\n\n")).toBe("");
    for (const times of [pressed, atRest, same]) expect(times).toBeGreaterThan(count / 5);
  }, 2_400_000);
});
