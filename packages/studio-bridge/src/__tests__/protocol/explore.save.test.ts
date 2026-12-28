import { describe, expect, it } from "vitest";
import { wrongIn, type Seen } from "../../model/protocol/account.js";
import { explore, type Explored, type Limits } from "../../model/protocol/explorer.js";
import { annasPlan, documentOf, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import type { Setting } from "../../model/protocol/world.js";
import { step } from "../../core/protocol/step.js";
import type { DeviceLook } from "../../core/records/types.js";

// Every order of the things that can happen, and in each of them: what a person made is kept, what the page says is so,
// nothing goes out that must not, and left alone it ends. Each search prints how many worlds it saw, and fails under a
// floor: a search of nothing proves nothing.

function searched(name: string, setting: Setting, limits: Limits, floor: number, meets: readonly string[], judge?: (seen: Seen) => readonly string[]): Explored {
  const found = explore(setting, limits, judge);
  process.stdout.write(`${name}: ${String(found.states)} worlds, ${String(found.deepest)} steps deep${found.whole ? ", all of them" : ""}; ${JSON.stringify(found.met)}\n`);
  expect(found.wrong).toEqual([]);
  expect(found.states).toBeGreaterThanOrEqual(floor);
  for (const state of meets) expect(Object.keys(found.met), `the search met ${state}`).toContain(state);
  return found;
}

const anna = (device: number): Setting["pages"][number] => ({ device, person: "anna" });
const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;
/** How many worlds each search sees before it stops. A longer look: `BRIDGE_SEARCH=120000`. */
const STATES = Number(process.env["BRIDGE_SEARCH"] ?? 8_000);

describe("every order of what can happen to a save", () => {
  it("one device: two changes and an undo, a lost answer, the page closed once, one press", () => {
    searched("one device", { server: annasPlan(), planId: PLAN, pages: [anna(0)], budget: { commits: 2, undos: 1, drops: 1, crashes: 1, presses: 1 } }, { depth: 40, states: STATES }, 1000, ["saved", "saving"]);
  });

  it("one device and a colleague's save: a clash, and each press", () => {
    searched("a colleague", { server: annasPlan(), planId: PLAN, pages: [anna(0)], budget: { commits: 2, drops: 1, presses: 2, stateReads: 1, acts: [colleague] } }, { depth: 40, states: STATES }, 1000, ["saved", "saving", "changed-elsewhere newer"]);
  });

  it("one device and two saves of a colleague's: each choice is about the newest, and none goes over a version the page never named", () => {
    const next = { type: "colleague-adds", planId: PLAN, piece: piece(8) } as const;
    searched("a colleague saves twice", { server: annasPlan(), planId: PLAN, pages: [anna(0)], budget: { commits: 1, drops: 1, presses: 3, stateReads: 2, acts: [colleague, next] } }, { depth: 40, states: Math.max(STATES, 20_000) }, 20_000, ["saved", "saving", "changed-elsewhere newer"]);
  });

  it("the same from the moment the choice stands, so that it is seen through to its end", () => {
    const next = { type: "colleague-adds", planId: PLAN, piece: piece(8) } as const;
    const heard = (what: string): readonly string[] => [`the ${what} of page 1 arrives`, `the answer to the ${what} of page 1 is heard`];
    const since = [...heard("load"), "page 1: a piece is moved", "colleague-adds", "page 1: quiet is over", ...heard("save"), ...heard("load")];
    searched("while the choice stands", { server: annasPlan(), planId: PLAN, pages: [anna(0)], budget: { commits: 2, drops: 1, presses: 3, stateReads: 2, acts: [colleague, next] } }, { depth: 40, states: Math.max(STATES, 20_000), since }, 20_000, ["saved", "saving", "changed-elsewhere newer"]);
  });

  it("two devices, three changes, two lost answers, one closed page and one colleague's save, in every order: kept, true, not exposed", () => {
    searched("two devices", { server: annasPlan(), planId: PLAN, pages: [anna(0), anna(1)], budget: { commits: 3, drops: 2, crashes: 1, presses: 1, acts: [colleague] } }, { depth: 40, states: Math.max(STATES, 20_000) }, 20_000, ["saved", "saving", "changed-elsewhere newer"]);
  });

  it("the same with one pass that takes the notes, and one erasure", () => {
    const words = serverWith([planOf(documentOf(piece(1, { notes: "Allergy" }), piece(2, { label: "Mary Smith" })))]);
    searched("words taken out", { server: words, planId: PLAN, pages: [anna(0)], budget: { commits: 2, drops: 1, crashes: 1, presses: 2, stateReads: 1, acts: [{ type: "retention-pass", planId: PLAN }, { type: "erasure", planId: PLAN, name: "Mary Smith" }, colleague] } },
      { depth: 40, states: Math.max(STATES, 20_000) }, 20_000, ["saved", "saving", "not-saved refused", "changed-elsewhere newer"]);
  });

  it("the same with one sign-out and one change of person", () => {
    searched("people", { server: annasPlan({}, { staff: ["ben"] }), planId: PLAN, pages: [anna(0)], budget: { commits: 2, drops: 1, crashes: 1, presses: 1, signIns: 2, acts: [colleague] } }, { depth: 40, states: Math.max(STATES, 20_000) }, 20_000, ["saved", "saving", "not-saved signed-out"]);
  });

  it("the same with the save route closing and opening", () => {
    const route = (saveRoute: "open" | "closed") => ({ type: "switches", switches: { saveRoute, adoption: "open", newPlans: "open" } }) as const;
    searched("the route closes", { server: annasPlan(), planId: PLAN, pages: [anna(0)], budget: { commits: 2, drops: 1, crashes: 1, presses: 1, stateReads: 1, acts: [route("closed"), route("open")] } }, { depth: 40, states: STATES }, 1000, ["saved", "saving", "not-saved saving-not-open"]);
  });

  it("the same with the page restored from the browser's cache while a request is on its way", () => {
    searched("restored", { server: annasPlan(), planId: PLAN, pages: [anna(0)], budget: { commits: 2, drops: 1, restores: 1, presses: 1, silences: 1, acts: [colleague] } }, { depth: 40, states: STATES }, 1000, ["saved", "saving", "changed-elsewhere newer"]);
  });

  it("the same with a plan sent to the venue, and withdrawn", () => {
    const review = (status: "submitted" | "withdrawn") => ({ type: "review", planId: PLAN, status }) as const;
    searched("sent", { server: annasPlan(), planId: PLAN, pages: [anna(0)], budget: { commits: 2, drops: 1, crashes: 1, presses: 2, stateReads: 1, acts: [review("submitted"), review("withdrawn")] } }, { depth: 40, states: STATES }, 1000, ["saved", "saving", "changed-elsewhere sent", "view-only"]);
  });

  it("the same with a device that fills up", () => {
    searched("a full device", { server: annasPlan(), planId: PLAN, pages: [anna(0)], budget: { commits: 2, drops: 1, crashes: 1, presses: 1, full: 1, acts: [colleague] } }, { depth: 40, states: STATES }, 1000, ["saved", "saving", "changed-elsewhere newer"]);
  });

  it("the search can fail: with a copy equal to its base called clean, it finds the undone change coming back in twelve steps or fewer", () => {
    const forgets = (look: DeviceLook): DeviceLook => {
      const { bridge, copy } = look;
      if (bridge.kind !== "record" || copy?.kind !== "document" || copy.digest !== bridge.record.base?.digest) return look;
      return { ...look, bridge: { kind: "record", record: { ...bridge.record, unanswered: [] } } };
    };
    const machine: typeof step = (state, event) => step(state, event.type === "looked" ? { ...event, look: forgets(event.look) } : event);
    const found = explore({ server: annasPlan(), planId: PLAN, pages: [anna(0)], machine, budget: { commits: 1, undos: 1, drops: 1, crashes: 1 } }, { depth: 12 },
      (seen) => wrongIn(seen).filter((what) => what.includes("the platform holds")));
    expect(found.wrong[0]?.what).toMatch(/^true: page \d+ says saved, and the platform holds a later save of this device's$/u);
    expect(found.wrong[0]?.story.length).toBeLessThanOrEqual(12);
  });

  it("recorded as it stands: the device cleared while a page holds unsent work, and the changes since the last confirmed save are gone", () => {
    const found = explore({ server: annasPlan(), planId: PLAN, pages: [anna(0)], budget: { commits: 1, clears: 1 } }, { depth: 6 });
    expect(found.wrong[0]?.what).toBe("kept: what device 0, anna made is nowhere");
    expect(found.wrong[0]?.story).toEqual([
      "the plan is opened", "the load of page 1 arrives", "the answer to the load of page 1 is heard", "page 1: a piece is moved", "device 0 is cleared",
    ]);
    // The page says so in the same moment, and no other fault is found.
    const told = explore({ server: annasPlan(), planId: PLAN, pages: [anna(0)], budget: { commits: 1, clears: 1 } }, { depth: 40 }, (seen) => wrongIn({ ...seen, meant: [] }));
    expect(told.wrong).toEqual([]);
    expect(told.met["not-saved refused"]).toBeGreaterThan(0);
  });
});
