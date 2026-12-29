import { describe, expect, it } from "vitest";
import { explore, type Explored, type Limits } from "../../model/protocol/explorer.js";
import { annasPlan, PLAN } from "../../model/protocol/made-up.js";
import type { Setting } from "../../model/protocol/world.js";
import { step } from "../../core/protocol/step.js";

// Every order of what can happen around a press that puts a plan of nobody's in an account: nobody asks for it without
// that press, what the page says of it has been so, and left alone it says what is so.

const SECRET = "the secret of the browser that made it";
const STATES = Number(process.env["BRIDGE_SEARCH"] ?? 8_000);
const page = (person: string | null, device = 0): Setting["pages"][number] => ({ device, person });
const nobodys = (more: Parameters<typeof annasPlan>[0] = {}): Setting["server"] => annasPlan({ owner: null, secret: SECRET, ...more });
const takenBy = (by: string) => ({ type: "claim", planId: PLAN, by }) as const;

function searched(name: string, setting: Omit<Setting, "planId" | "secret">, limits: Limits, floor: number): Explored {
  const found = explore({ planId: PLAN, secret: SECRET, ...setting }, { endsEvery: 5, ...limits });
  process.stdout.write(`${name}: ${String(found.states)} worlds, ${String(found.deepest)} steps deep${found.whole ? ", all of them" : ""}; ${JSON.stringify(found.met)}\n`);
  expect(found.wrong).toEqual([]);
  expect(found.states).toBeGreaterThanOrEqual(floor);
  return found;
}

describe("every order of what can happen to a plan that goes into an account", () => {
  it("one change, two presses, two lost answers, the page closed once", () => {
    searched("one page", { server: nobodys(), pages: [page("anna")], budget: { commits: 1, presses: 2, drops: 2, crashes: 1, stateReads: 1 } }, { depth: 40, states: STATES }, 1000);
  });

  it("the same while somebody else at this computer takes it", () => {
    searched("somebody else", { server: nobodys(), pages: [page("anna")], budget: { commits: 1, presses: 2, drops: 1, stateReads: 2, acts: [takenBy("ben")] } }, { depth: 40, states: STATES }, 1000);
  });

  it("two tabs, one press, and a tab put to sleep", () => {
    searched("two tabs", { server: nobodys(), pages: [page("anna"), page("anna")], slowTabs: true, budget: { commits: 1, presses: 1, drops: 1, sleeps: 1, leaves: 1 } }, { depth: 40, states: Math.max(STATES, 20_000) }, 20_000);
  });

  it("the page restored from the browser's cache, and a sign-in that ends", () => {
    searched("restored", { server: nobodys(), pages: [page("anna")], budget: { commits: 1, presses: 1, drops: 1, restores: 1, signIns: 2 } }, { depth: 40, states: Math.max(STATES, 20_000) }, 20_000);
  });

  it("the search can fail: where the page asks for it by itself, that is found at once", () => {
    const machine: typeof step = (state, event) => step(state.takes === null && state.record?.about.canClaim === true && state.person !== "anonymous" ? { ...state, takes: { plan: PLAN, at: event.at } } : state, event);
    const found = explore({ planId: PLAN, secret: SECRET, server: nobodys(), pages: [page("anna")], machine, budget: { stateReads: 1 } }, { depth: 12 });
    expect(found.wrong[0]?.what).toBe("exposed: a plan was to be put in an account, and nobody had asked for that");
  });
});
