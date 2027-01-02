import { describe, expect, it } from "vitest";
import { walked } from "../../model/protocol/walk.js";

// The made-up sessions once more, about a plan that was made in this browser with nobody signed in: beside everything that
// happens in them it is put in an account, by a press or by way of the sign-in, while saves are on their way, answers are
// lost, somebody else takes it, and the page sleeps. The judge knows whose it is, and that nobody is given it unasked.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

describe("made-up sessions about a plan that is in no account yet", () => {
  it.each<readonly [what: string, beside: { readonly events?: boolean; readonly looks?: boolean }, count: number]>([
    ["it goes into an account only where somebody asked for that, nothing of it is lost, and each page says whose it is", {}, COUNT],
    ["and with what is said of the event, and its earlier versions", { events: true, looks: true }, Math.ceil(COUNT / 2)],
  ])("%s", async (_what, beside, count) => {
    const wrong: string[] = [];
    const met = new Map<string, number>();
    let played = 0;
    for (let seed = FIRST; seed < FIRST + count && wrong.length < 5; seed += 1) {
      const session = await walked(seed, 40, { ...beside, accounts: true });
      played += 1;
      for (const what of session.met) met.set(what, (met.get(what) ?? 0) + 1);
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    const [asked, signedIn, theirs, nobodys] = ["pressed by whoever is signed in", "signed in for it", "theirs at the end", "nobody's at the end"].map((what) => met.get(what) ?? 0);
    process.stdout.write(`${String(played)} of ${String(count)} sessions from number ${String(FIRST)} about an account, ${String(wrong.length)} of them wrong; pressed in ${String(asked)}, signed in for it in ${String(signedIn)}, theirs at the end in ${String(theirs)}, nobody's in ${String(nobodys)}\n`);
    expect(wrong.join("\n\n")).toBe("");
    for (const times of [asked, signedIn, theirs, nobodys]) expect(times).toBeGreaterThan(count / 20);
  }, 2_400_000);
});
