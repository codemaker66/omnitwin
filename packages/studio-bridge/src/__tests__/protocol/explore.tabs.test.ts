import { describe, expect, it } from "vitest";
import { explore } from "../../model/protocol/explorer.js";
import { annasPlan, documentOf, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";

// Every order of what can happen to two tabs at one plan on one device. The cases by name are in tabs.test.ts.

/** How many worlds each search sees before it stops, as in explore.save.test.ts. */
const STATES = Number(process.env["BRIDGE_SEARCH"] ?? 8_000);
const pages = [{ device: 0, person: "anna" }, { device: 0, person: "anna" }] as const;
const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;

/** Both pages are open and nothing is owed: a search from here spends its worlds on what happens after. */
const OPENED = [1, 2].flatMap((page) => [`the load of page ${String(page)} arrives`, `the answer to the load of page ${String(page)} is heard`]);

describe("two tabs on one device, searched", () => {
  it("in every order: one sends, both say the same, and nothing is lost", () => {
    const found = explore({ server: annasPlan(), planId: PLAN, pages, budget: { commits: 2, drops: 1, crashes: 1, presses: 1, acts: [colleague] } }, { depth: 40, states: STATES });
    process.stdout.write(`two tabs: ${String(found.states)} worlds, ${String(found.deepest)} steps deep; ${JSON.stringify(found.met)}\n`);
    expect(found.wrong).toEqual([]);
    expect(found.states).toBeGreaterThanOrEqual(8_000);
  });

  it("one is left for the other and looked at again, in every order: whoever is looked at sends, and nothing is lost", () => {
    const found = explore({ server: annasPlan(), planId: PLAN, pages, budget: { commits: 2, leaves: 2, drops: 1, presses: 1, acts: [colleague] } }, { depth: 40, states: STATES, since: OPENED });
    process.stdout.write(`two tabs, left and looked at: ${String(found.states)} worlds, ${String(found.deepest)} steps deep; ${JSON.stringify(found.met)}\n`);
    expect(found.wrong).toEqual([]);
    expect(found.states).toBeGreaterThanOrEqual(8_000);
  });

  it("the browser puts one to sleep, with its lock or without it, at any moment: the other is not held up, and the two never send against each other", () => {
    const found = explore({ server: annasPlan(), planId: PLAN, pages, budget: { commits: 2, sleeps: 2, drops: 1 } }, { depth: 40, states: STATES, since: OPENED, endsEvery: 5 });
    process.stdout.write(`two tabs, put to sleep: ${String(found.states)} worlds, ${String(found.deepest)} steps deep; ${JSON.stringify(found.met)}\n`);
    expect(found.wrong).toEqual([]);
    expect(found.states).toBeGreaterThanOrEqual(8_000);
  });

  it("the same, where what one tab writes and what the browser says of the lock are heard late and in any order", () => {
    const found = explore({ server: annasPlan(), planId: PLAN, pages, slowTabs: true, budget: { commits: 1, sleeps: 1, leaves: 1 } }, { depth: 40, states: STATES, since: OPENED, endsEvery: 5 });
    process.stdout.write(`two tabs, heard late: ${String(found.states)} worlds, ${String(found.deepest)} steps deep; ${JSON.stringify(found.met)}\n`);
    expect(found.wrong).toEqual([]);
    expect(found.states).toBeGreaterThanOrEqual(8_000);
  });

  it("with no lock, in every order of two tabs' changes", () => {
    const found = explore({ server: annasPlan(), planId: PLAN, pages, locks: false, budget: { commits: 2, drops: 1 } }, { depth: 40, states: STATES });
    process.stdout.write(`two tabs and no lock: ${String(found.states)} worlds, ${String(found.deepest)} steps deep; ${JSON.stringify(found.met)}\n`);
    expect(found.wrong).toEqual([]);
    expect(found.states).toBeGreaterThanOrEqual(1000);
  });

  it("with no lock, and the notes taken out in between: neither puts back what the other has gone through", () => {
    const server = serverWith([planOf(documentOf(piece(1, { notes: "Allergy" }), piece(2)))]);
    const found = explore({ server, planId: PLAN, pages, locks: false, budget: { commits: 1, crashes: 1, acts: [{ type: "retention-pass", planId: PLAN }] } }, { depth: 40, states: Math.max(STATES, 20_000) });
    process.stdout.write(`two tabs, no lock, and the notes go: ${String(found.states)} worlds, ${String(found.deepest)} steps deep${found.whole ? ", all of them" : ""}; ${JSON.stringify(found.met)}\n`);
    expect(found.wrong).toEqual([]);
    expect(found.states).toBeGreaterThanOrEqual(1000);
  });
});
