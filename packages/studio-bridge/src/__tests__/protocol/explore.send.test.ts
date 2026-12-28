import { describe, expect, it } from "vitest";
import { step } from "../../core/protocol/step.js";
import { wrongIn } from "../../model/protocol/account.js";
import { explore, type Explored, type Limits } from "../../model/protocol/explorer.js";
import { annasPlan, documentOf, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { serverWith, type WorldAct } from "../../model/protocol/server.js";
import type { Setting } from "../../model/protocol/world.js";

// Every order of what can happen to a plan that is sent to its venue: what the venue gets is what was on screen at the
// press, and once; no page says that it went, or that it did not, while nobody knows; and left alone every send ends.
// The cases by name are in sending.test.ts, the judge's account of a send in model/protocol/sends.ts.

/** How many worlds each search sees before it stops, as in explore.save.test.ts. */
const STATES = Number(process.env["BRIDGE_SEARCH"] ?? 8_000);
/** For those with more beside the send. */
const LONGER = Math.max(STATES, 20_000);
const switches = (sendRoute: "open" | "closed"): Extract<WorldAct, { readonly type: "switches" }> => ({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute } });
const annas = (staff: readonly string[] = []) => annasPlan({}, { switches: switches("open").switches, staff });
const review = (status: Extract<WorldAct, { readonly type: "review" }>["status"]): WorldAct => ({ type: "review", planId: PLAN, status });
const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;
const anna = { device: 0, person: "anna" } as const;

const heard = (what: string, page = 1): readonly string[] => [`the ${what} of page ${String(page)} arrives`, `the answer to the ${what} of page ${String(page)} is heard`];
const OPENED = heard("load");
/** The form is open: a search from here spends its worlds on what happens after. */
const ASKING = [...OPENED, "page 1: the form of a send is opened"];
const BOTH_ASKING = [...OPENED, ...heard("load", 2), "page 1: the form of a send is opened", "page 2: the form of a send is opened"];

function searched(name: string, setting: Setting, limits: Limits, meets: readonly string[]): Explored {
  const found = explore(setting, { states: STATES, ...limits });
  process.stdout.write(`${name}: ${String(found.states)} worlds, ${String(found.deepest)} steps deep${found.whole ? ", all of them" : ""}; ${JSON.stringify(found.met)}\n`);
  expect(found.wrong).toEqual([]);
  if (!found.whole) expect(found.states).toBeGreaterThanOrEqual(8_000);
  for (const state of meets) expect(Object.keys(found.met), `the search met ${state}`).toContain(state);
  return found;
}

describe("every order of what can happen to a send", () => {
  it("one device: a change before it and one after, two lost answers, the page closed once", () => {
    searched("one device", { server: annas(), planId: PLAN, pages: [anna], budget: { sends: 1, commits: 2, drops: 2, crashes: 1 } }, { depth: 40, states: LONGER, since: ASKING },
      ["saved", "saving", "view-only", "send: asking", "send: saving-first", "send: sending", "send: sending, not known", "send: sent", "send: stopped not-finished"]);
  });

  it("a colleague saves in the same minute: what goes is what was on screen, or nothing", () => {
    searched("a colleague", { server: annas(), planId: PLAN, pages: [anna], budget: { sends: 2, commits: 1, drops: 1, presses: 1, stateReads: 1, acts: [colleague] } }, { depth: 40, states: LONGER, since: ASKING },
      ["changed-elsewhere newer", "send: saving-first", "send: sent", "send: stopped moved"]);
  });

  it("a name is erased between the save and the send", () => {
    const named = serverWith([planOf(documentOf(piece(1, { label: "Mary Smith", notes: "Allergy" }), piece(2)))], { switches: switches("open").switches });
    searched("words taken out", { server: named, planId: PLAN, pages: [anna], budget: { sends: 2, commits: 1, drops: 1, presses: 1, stateReads: 1, acts: [{ type: "erasure", planId: PLAN, name: "Mary Smith" }, { type: "retention-pass", planId: PLAN }] } }, { depth: 40, states: LONGER, since: ASKING },
      ["send: saving-first", "send: sent", "send: stopped words-removed"]);
  });

  it("two tabs: pressed in the one that does not send, with a change of its own, and either of them closed", () => {
    searched("two tabs", { server: annas(), planId: PLAN, pages: [anna, anna], budget: { sends: 2, commits: 1, drops: 1, crashes: 1 } }, { depth: 40, states: LONGER, since: BOTH_ASKING },
      ["send: saving-first", "send: sending", "send: sending, not known", "send: sent"]);
  });

  it("two tabs, and the browser puts either to sleep, with its lock or without it", () => {
    searched("two tabs, put to sleep", { server: annas(), planId: PLAN, pages: [anna, anna], budget: { sends: 1, commits: 1, drops: 1, sleeps: 2 } }, { depth: 40, states: LONGER, since: BOTH_ASKING, endsEvery: 5 },
      ["send: passing-on", "send: sending", "send: sent", "send: stopped not-finished"]);
  });

  it("a press that a sleeping tab hears of as it wakes, when the other one has taken its place and sent it: no new one, and never called not sent", () => {
    const taken = [...BOTH_ASKING, "page 1 is put to sleep", 'page 2: "Send it now" is pressed', "page 2: nobody has answered it"];
    for (const since of [[...taken, "page 2 is put to sleep, and its lock goes to the next", "the two minutes of a send go by"], [...taken, "page 2 is put to sleep, and its lock goes to the next"], taken]) {
      searched("heard as it wakes", { server: annas(), planId: PLAN, pages: [anna, anna], budget: { sends: 1, commits: 1, drops: 1, sleeps: 3 } }, { depth: 40, since, endsEvery: 5 }, ["send: sending", "send: sent"]);
    }
  });

  it("two tabs that hear each other late, and in any order", () => {
    searched("two tabs, heard late", { server: annas(), planId: PLAN, pages: [anna, anna], slowTabs: true, budget: { sends: 2, commits: 1, sleeps: 1 } }, { depth: 40, states: LONGER, since: BOTH_ASKING, endsEvery: 5 },
      ["send: passing-on", "send: sending", "send: sent"]);
  });

  it("pressed, and pressed again, in a tab that has not been told yet of what the other one changed: only what is on its screen goes", () => {
    searched("not told yet", { server: annas(), planId: PLAN, pages: [anna, anna], slowTabs: true, budget: { sends: 2, commits: 1 } }, { depth: 40, since: [...BOTH_ASKING, "page 2: a piece is moved"], endsEvery: 5 },
      ["send: sent", "send: stopped moved"]);
  });

  it("two tabs with no lock: each sends for itself, and the venue is told once of each version", () => {
    searched("two tabs and no lock", { server: annas(), planId: PLAN, pages: [anna, anna], locks: false, budget: { sends: 2, commits: 1, drops: 1 } }, { depth: 40, states: LONGER, since: BOTH_ASKING },
      ["send: sending", "send: sent"]);
  });

  it("two devices of one person, both pressed", () => {
    searched("two devices", { server: annas(), planId: PLAN, pages: [anna, { device: 1, person: "anna" }], budget: { sends: 2, commits: 1, drops: 1 } }, { depth: 40, states: LONGER, since: BOTH_ASKING },
      ["send: sending", "send: sent", "send: stopped already-there"]);
  });

  it("the venue has it: it is withdrawn, or the venue asks for changes, approves it or turns it down, and it is sent again", () => {
    const has = [...ASKING, 'page 1: "Send it now" is pressed', ...heard("send"), ...heard("load")];
    searched("the venue answers", { server: annas(), planId: PLAN, pages: [anna], budget: { sends: 2, presses: 2, drops: 1, stateReads: 2, acts: [review("changes_requested"), review("approved")] } }, { depth: 40, since: has },
      ["view-only", "saved", "send: sent", "send: asking"]);
    searched("withdrawn", { server: annas(), planId: PLAN, pages: [anna], budget: { sends: 2, presses: 3, commits: 1, drops: 1, crashes: 1, stateReads: 1, acts: [review("rejected")] } }, { depth: 40, since: has },
      ["view-only", "saved", "send: sent", "send: asking"]);
  });

  it("they sign out, and somebody else signs in: another person's send is never sent", () => {
    searched("people", { server: annas(["ben"]), planId: PLAN, pages: [anna], budget: { sends: 2, commits: 1, drops: 1, crashes: 1, signIns: 2 } }, { depth: 40, states: LONGER, since: ASKING },
      ["not-saved signed-out", "send: sending", "send: sent", "send: stopped signed-out", "send: stopped signed-out, not known"]);
  });

  it("sending closes, and opens", () => {
    searched("the switch", { server: annas(), planId: PLAN, pages: [anna], budget: { sends: 2, commits: 1, drops: 2, stateReads: 1, acts: [switches("closed"), switches("open")] } }, { depth: 40, since: ASKING },
      ["send: sending", "send: sent", "send: stopped not-open"]);
  });

  it("the device fills up, and keeps the key no longer", () => {
    searched("a full device", { server: annas(), planId: PLAN, pages: [anna], budget: { sends: 1, commits: 1, drops: 2, crashes: 1, full: 1 } }, { depth: 40, since: ASKING },
      ["send: sending", "send: sent"]);
  });

  it("the search can fail: with a lost answer taken for a no, it finds the plan that is said not to have gone and may still go", () => {
    const machine: typeof step = (state, event) => {
      const then = step(state, event);
      return then.state.send === null ? then : { ...then, state: { ...then.state, send: { ...then.state.send, unsaid: false } } };
    };
    const found = explore({ server: annas(), planId: PLAN, pages: [anna], machine, budget: { sends: 1, drops: 1 } }, { depth: 16, since: ASKING }, (seen) => wrongIn(seen).filter((what) => what.startsWith("sent:")));
    expect(found.wrong[0]?.what).toBe('sent: page 1 says "Not sent. Venviewer was busy. Try again.", and it can still arrive');
    expect(found.wrong[0]?.story.length).toBeLessThanOrEqual(8);
  });
});
