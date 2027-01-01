import { describe, expect, it, vi } from "vitest";

vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));
const { walkedOnABadDevice } = await import("../../model/records/misfortunes.js");

// The made-up sessions with a send, on devices that fail as in bad-device.test.ts: the key of a send may not have been
// kept, the page may die between the key and the request, and everything may be cleared while the plan is on its way.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

// Each of these once went wrong.
const ONCE_WRONG = [
  // Cleared while a send waited for its save: ending the send wrote the plan's record back, without its room.
  412,
  // Cleared after a sign-out, with the send on its way: the page said that it had not gone.
  20142,
  // Set-ups that the device had in a change it had written down were taken for this tab's alone, by the judge.
  36415,
  // Another tab had read that the venue had given the plan back, and this one went on saying that it was with them.
  51153,
  // The records of the plan were gone, and so then was the plan: only the second was said, and no reload was offered.
  70248,
  // The tab that sends still took a plan that had been given back for one that the venue has, and did not send it.
  104497,
  // The device kept nothing any more, just after another tab's change: Studio was not told of that change.
  104631,
  // The judge took a version for lost whose place a change had taken that the device kept, though it refused the page.
  202196,
  // Another tab had opened a colleague's version while the send was on its way: ending the send wrote the older record
  // back beside it, and the colleague's change stood there as this person's own.
  207566,
  // Nobody looked at the page as the answer to a load came: what it said was thrown away.
  337780,
  // The note that it went was lost, and the venue gave the plan back while the other tab slept: that one woke, sent for both, and said that it was with them.
  1051297,
  // The sign-in ended before the plan was read after its first save as a document: three ways to no button.
  6202045,
  6222885,
  6235745,
  // A page that opened wrote the key of a send back beside a question about their words, and the judge did not wait for the answer to that question.
  6207086,
  // A tab that sends for itself does not hear of another tab's press, and the judge held it to that one.
  6209857,
  // The tab with the only record of a version set aside had gone, and a name that was erased since stayed in that version.
  6230265,
  // The tab that sends had to be loaded again first: the judge asked for a button in the other one before that.
  6244004,
  // Set-ups that the device had taken, just before it kept nothing any more, were taken for this tab's alone, by the judge.
  7202806,
  // Nobody looked at a page that slept in the background and was opened again at the very end, by the judge's own doing.
  7207657,
  // Asked whether two words stay, they said no; one of them had come back to the plan meanwhile, and the judge did not take that for their answer.
  12212881,
  // The browser refused to show the page anything it keeps, and the judge asked it for the work that lay there from before the sign-in.
  12245160,
  // One tab had only written down that a name goes when its device kept no more. The judge had the other tab undo to the room before that; the records themselves refuse it.
  9812064,
  // Two windows that nobody looked at, and a send with no answer: each told the other that it was still on its way, and they read the plan in turn without end.
  13229252,
  // One window read the plan while the other sent it, and read it once more, as nobody could tell which came later: the judge would not wait for that.
  14231338,
  // One window was still opening while another began to send, and went by what it had asked before: that the send was not finished.
  17252313,
] as const;

describe("made-up sessions with a send, on devices that fail", () => {
  it.each(ONCE_WRONG)("number %i, which once went wrong", async (seed) => {
    const { wrong, story } = await walkedOnABadDevice(seed, { sends: true });
    expect(wrong, story.join("\n")).toEqual([]);
  });

  it(`${String(COUNT)} of them: the venue gets what was on screen at the press, once, and each ends`, async () => {
    const met = new Map<string, number>();
    const wrong: string[] = [];
    let [played, sends] = [0, 0];
    for (let seed = FIRST; seed < FIRST + COUNT && wrong.length < 5; seed += 1) {
      const session = await walkedOnABadDevice(seed, { sends: true });
      played += 1;
      sends += session.sends;
      for (const state of session.met) met.set(state, (met.get(state) ?? 0) + 1);
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}\n  ${JSON.stringify(Object.fromEntries(session.struck))}`);
    }
    process.stdout.write(`${String(played)} of ${String(COUNT)} sessions from number ${String(FIRST)} with a send on devices that fail, ${String(wrong.length)} of them wrong, ${String(sends)} sends sent; how many met each state: ${JSON.stringify(Object.fromEntries(met))}\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(sends).toBeGreaterThan(0);
  }, 2_400_000);
});
