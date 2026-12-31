import { describe, expect, it } from "vitest";
import { annasPlan, piece, PLAN } from "../../model/protocol/made-up.js";
import { untrueOfSends } from "../../model/protocol/sends.js";
import { Session } from "../../model/protocol/session.js";
import { walked } from "../../model/protocol/walk.js";
import { allIsWell } from "./at-the-page.js";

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
  // A name that is too long was pressed last, and sending was closed: the judge took "Not sent" for a word on the send before it, which had gone.
  13034857,
  // One window heard from the other that the venue had turned the plan down: the judge went by what each had read for itself.
  9859213,
  // Open to them again after a while in which it was not, and the plan was being read: the judge wanted what is said of nobody's work before that.
  17221157,
] as const;

// And of those that begin with the plan at its venue.
const ONCE_WRONG_THERE = [
  // Taken back, and then not open to them for a while: the page said Saved from then on, and had no button to send the plan with.
  12041098,
  // Sent again in the very second in which it had been taken back: the judge told the one time from the other by the clock.
  12100433,
] as const;

describe("the judge of what a page says of a send that went", () => {
  it.each([
    ["Not sent. Try again.", 1],
    // Of a second press, or of none: it does not say that the first one did not go.
    ["The venue has approved this plan, so it was not sent again.", 0],
  ] as const)("“%s”", async (line, untrue) => {
    const session = new Session(annasPlan({}, { switches: { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } }));
    const tab = await session.open(PLAN);
    await tab.opensForm();
    await tab.sendsIt();
    await session.pass(4000);
    const { name, isAlone, device, person, form } = tab;
    expect(form.title).toMatch(/^Sent to The venue today at /u);
    expect(untrueOfSends(session.sends, session.server, [], { name, isAlone, device, person, planId: PLAN, form: { ...form, lines: [line] }, answer: null, knownAs: () => "owner", isAway: false, detail: null, isReading: false, mayNotSee: false }, session.wall)).toHaveLength(untrue);
  });

  it("the form that was opened anew after a plan had gone and come back: it says that this one was not sent, and nothing of the one before", async () => {
    const session = new Session(annasPlan({}, { switches: { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } }));
    const tab = await session.open(PLAN);
    await tab.opensForm();
    await tab.sendsIt();
    await session.pass(4000);
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    await session.pass(61_000);
    await tab.reopen();
    await tab.opensForm();
    expect([tab.asksAnew, tab.form.sendWords]).toEqual([true, "Send it now"]);
    session.server = { ...session.server, switches: { ...session.server.switches, sendRoute: "closed" } };
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await session.pass(200_000);
    expect(tab.form.title).toBe("Not sent to The venue");
    allIsWell(session);
    await tab.shutsForm();
  });

  // A press with a name that no plan can have goes nowhere, and only the page it was made in knows of it.
  it.each([["the page it was made in", 0], ["another page", 1]] as const)("“Not sent” after a second press with a name that is too long: %s", async (whose, untrue) => {
    const session = new Session(annasPlan({}, { switches: { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } }));
    const tab = await session.open(PLAN);
    await tab.opensForm();
    await tab.sendsIt();
    await session.pass(4000);
    const { name, isAlone, device, person, form } = tab;
    const [first] = session.sends.pressed;
    if (first === undefined) throw new Error("Nothing was pressed");
    const by = whose === "another page" ? "another page" : name;
    const sends = { ...session.sends, pressed: [...session.sends.pressed, { ...first, key: "the second press", by, name: "x".repeat(300), at: session.wall }] };
    expect(untrueOfSends(sends, session.server, [], { name, isAlone, device, person, planId: PLAN, form: { ...form, lines: ["Not sent. Try again."] }, answer: null, knownAs: () => "owner", isAway: false, detail: null, isReading: false, mayNotSee: false }, session.wall)).toHaveLength(untrue);
  });
});

describe("made-up sessions with a send", () => {
  it.each(ONCE_WRONG)("number %i, which once went wrong", async (seed) => {
    const { wrong, story } = await walked(seed, 40, { sends: true });
    expect(wrong, story.join("\n")).toEqual([]);
  });

  it.each(ONCE_WRONG_THERE)("number %i of those that begin with the plan at its venue, which once went wrong", async (seed) => {
    const { wrong, story } = await walked(seed, 40, { sends: "the venue has it" });
    expect(wrong, story.join("\n")).toEqual([]);
  });

  it.each([
    ["the venue gets what was on screen at the press, once, and nobody is told what nobody knows", true, COUNT],
    // Few of those above ever take a plan back. Here somebody presses it all the time, and most of its answers are lost, late or a refusal.
    ["that begin with the plan at its venue: nobody who has been told that it is theirs again reads that it is not", "the venue has it", Math.ceil(COUNT / 2)],
  ] as const)("%s", async (_what, sends, count) => {
    const met = new Map<string, number>();
    const wrong: string[] = [];
    let [played, sent, takenBack] = [0, 0, 0];
    for (let seed = FIRST; seed < FIRST + count && wrong.length < 5; seed += 1) {
      const session = await walked(seed, 40, { sends });
      played += 1;
      sent += session.sends;
      takenBack += session.story.filter((line) => line.endsWith(" presses withdraw")).length;
      for (const state of session.met) met.set(state, (met.get(state) ?? 0) + 1);
      if (session.wrong.length > 0) wrong.push(`session ${String(seed)}: ${session.wrong.join("; ")}\n  ${session.story.join("\n  ")}`);
    }
    process.stdout.write(`${String(played)} of ${String(count)} sessions from number ${String(FIRST)} ${sends === true ? "with a send" : "with the plan at its venue"}, ${String(wrong.length)} of them wrong, ${String(sent)} sends sent, ${String(takenBack)} times taken back; how many met each state: ${JSON.stringify(Object.fromEntries(met))}\n`);
    expect(wrong.join("\n\n")).toBe("");
    expect(sends === true ? sent : takenBack).toBeGreaterThan(0);
  }, 2_400_000);
});
