import { describe, expect, it } from "vitest";
import { walked } from "../../model/protocol/walk.js";

// The made-up sessions again, about a plan that can be sent: beside everything that happens in them somebody opens the
// form, presses "Send it now", once or twice, types another name, shuts it halfway or takes the plan back; the venue asks
// for changes, approves or turns down; sending closes and opens; and a name is erased between the press and the send.
// The judge has an account of its own of who pressed, when, and what was on their screen then (model/protocol/sends.ts).
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

// Each of these once went wrong.
const ONCE_WRONG = [
  // A tab slept while the one that sent was closed, and its form went without a word.
  2461,
  // One tab went on saying that the plan was not sent, when it had gone from another device since.
  3414,
  // The sign-in ended before the save that a send waited for was answered: the key stayed, and the button never came back.
  10182,
  // A tab read the plan before it heard that another had opened the newer version, and went on offering it.
  32023,
  // "It was not sent again", of a plan that the venue has approved: the judge took it for a word on the send that went.
  235923,
  // The sign-in ended before the plan was read after its first save as a document: signed in again there was no button.
  6022155,
  // The venue had given the plan back, and a tab that opened the saved version went on saying that it was sent.
  6036659,
  // A version set aside lost a name and kept its old digest: brought back, it was taken for a clash with somebody else.
  // Over the made-up records it goes well: it went wrong over the device's real ones.
  6108089,
  // With no lock, one tab was told which words stay, and the other went on asking: it had no button, and would not have saved.
  7300304,
] as const;

describe("made-up sessions with a send", () => {
  it.each(ONCE_WRONG)("number %i, which once went wrong", async (seed) => {
    const { wrong, story } = await walked(seed, 40, { sends: true });
    expect(wrong, story.join("\n")).toEqual([]);
  });

  it(`${String(COUNT)} of them: the venue gets what was on screen at the press, once, and nobody is told what nobody knows`, async () => {
    const met = new Map<string, number>();
    const wrong: string[] = [];
    let sends = 0;
    let played = 0;
    for (let seed = FIRST; seed < FIRST + COUNT && wrong.length < 5; seed += 1) {
      const session = await walked(seed, 40, { sends: true });
      played += 1;
      sends += session.sends;
      for (const state of session.met) met.set(state, (met.get(state) ?? 0) + 1);
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    process.stdout.write(`${String(played)} of ${String(COUNT)} sessions from number ${String(FIRST)} with a send, ${String(wrong.length)} of them wrong, ${String(sends)} sends sent; how many met each state: ${JSON.stringify(Object.fromEntries(met))}\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(sends).toBeGreaterThan(0);
  }, 2_400_000);
});
