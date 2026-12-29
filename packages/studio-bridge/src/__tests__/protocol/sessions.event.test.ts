import { describe, expect, it } from "vitest";
import { walked } from "../../model/protocol/walk.js";

// The made-up sessions again, in which somebody says what the event is: its name, its day, how many come and what
// happens at it, at a page or from a colleague's, beside everything else that happens in them. Some of them are given
// the plan's own, some have only its link, and some are given it on the way. The judge follows what each said of it by
// itself (model/protocol/account.ts): it is on the platform, or on their device, and there the page says so.
const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 400);

// Each of these once went wrong: by the judge's fault, but for the last, which was the page's.
const ONCE_WRONG = [
  // A record that nobody could read was taken for a plan with no event.
  9826328,
  // What they had said of the event stood with nobody's work that they opened, after they had been given the plan's own.
  9832100, 9832464, 9833361,
  // They took a line out of their event after their tables had been set aside, and brought the tables back.
  9837086,
  // Their event stood beside a plan whose own they had not been given, and the judge knew their saved work by no version of it.
  9845191,
  // A guest's name that they were asked about in the event's name was asked about at a table too, as the contract has it.
  9851420,
  // They chose the plan's version, and their own event stood where it was with nobody's work that they opened after that.
  15107110,
  // Words were taken out of the plan after they had chosen its version, and their own event passed for a change of it from then on.
  15403237,
] as const;

describe("made-up sessions in which somebody says what the event is", () => {
  it.each(ONCE_WRONG)("number %i, which once went wrong", async (seed) => {
    const { wrong, story } = await walked(seed, 40, { events: true });
    expect(wrong, story.join("\n")).toEqual([]);
  });

  it.each([
    ["nothing said of it is lost, sent to somebody who may not see it, or kept here without a word", false, COUNT],
    ["and with a plan that is sent to its venue", true, Math.ceil(COUNT / 2)],
  ] as const)("%s", async (_what, sends, count) => {
    const wrong: string[] = [];
    let [played, said, sent] = [0, 0, 0];
    for (let seed = FIRST; seed < FIRST + count && wrong.length < 5; seed += 1) {
      const session = await walked(seed, 40, { events: true, sends });
      played += 1;
      sent += session.sends;
      said += session.story.filter((line) => / the event\b/u.test(line)).length;
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    process.stdout.write(`${String(played)} of ${String(count)} sessions from number ${String(FIRST)} with an event${sends ? " and a send" : ""}, ${String(wrong.length)} of them wrong, ${String(sent)} sends sent, ${String(said)} times something said of it\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(said).toBeGreaterThan(count);
    if (sends) expect(sent).toBeGreaterThan(0);
  }, 2_400_000);
});
