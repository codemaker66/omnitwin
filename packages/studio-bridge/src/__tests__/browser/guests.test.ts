import { PLAN_GUEST_NO_NEEDS, type PlanGuestSet } from "@omnitwin/types/plan-guests";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guestTexts, readGuests } from "../../core/records/guest-cards.js";
import { PLAN } from "../../model/protocol/made-up.js";
import type { ServerState } from "../../model/protocol/server.js";
import type { Plan } from "../../ports/studio-surface.js";
import { heldForPerson, removeCleanCopiesOf } from "../../sign-out.js";
import { annasPlan, browser, outcomeOf, pageOf, pass, planIn, roomOf, type Browser } from "./a-studio-page.js";
import { MadeUpWindow, windowOf } from "./made-up-browser.js";

// ---------------------------------------------------------------------------
// Guests' names in a whole page: written as the planner writes them, into the
// device's own records, and sent by the browser's own requests. What leaves,
// where it stands on the device, and that it is gone from there when it should.
// ---------------------------------------------------------------------------

const seatIds = [1, 2].map((n) => `20000000-0000-4000-8000-00000000000${String(n)}`), NAMES = /Isla|Munro|Rory|Baird|peanut/u;
const YEARS_LATER = "2027-06-24";

/** A plan for a day to come, on a platform that keeps guests. `person` is who sits at this browser. */
const house = (): ServerState => {
  const server = annasPlan();
  return { ...server, names: { ...server.names, cara: "Cara" }, staff: ["ben", "cara"], floor: ["cara"], guests: {} };
};
const beside = ({ state }: Browser, person: string): Browser => ({ ...browser(state.server, person), state });

function guestsHere(plan: Plan): PlanGuestSet {
  const set = readGuests({ cards: plan.store.read("cards"), people: plan.store.read("people") }, { slot: plan.room.slot ?? "", room: plan.store.read("room"), known: null });
  if (set === "guests-unreadable") throw new Error("They cannot be read");
  return set;
}
/** Studio writes its two records: these at the seats of the first table, and nobody else. */
function seat(plan: Plan, ...names: readonly string[]): void {
  const table = roomOf(plan).objects[0]?.["id"];
  if (typeof table !== "string") throw new Error("There is no table");
  const cards = names.map((guestName, at) => ({ tableId: table, seatId: seatIds[at] ?? "", guestName, guestNeeds: { ...PLAN_GUEST_NO_NEEDS, allergy: at === 0, guestAllergens: at === 0 ? "peanuts" : "" } }));
  const texts = guestTexts({ cards, waiting: [] }, { cards: plan.store.read("cards"), people: plan.store.read("people") }, { slot: plan.room.slot ?? "", room: plan.store.read("room"), known: null }, { eventDate: null, now: Date.now() });
  if (texts === "guests-unreadable") throw new Error("They cannot be read");
  plan.store.transaction("seating", (tx) => { tx.write("cards", texts.cards); });
}
const namesIn = ({ cards, waiting }: PlanGuestSet): readonly string[] => [...cards, ...waiting].map(({ guestName }) => guestName).sort();
const kept = ({ state }: Browser): readonly string[] => namesIn(state.server.guests?.[PLAN]?.set ?? { cards: [], waiting: [] });
const textsWithNames = ({ storage }: Browser): readonly string[] => [...storage.kept].filter(([, text]) => NAMES.test(text)).map(([key]) => key.split("/").slice(-2).join("/")).sort();

beforeEach(() => { vi.useFakeTimers({ now: Date.parse("2026-12-25T12:00:00.000Z"), toFake: ["setTimeout", "clearTimeout", "Date", "performance"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("guests' names in a browser", () => {
  it("nothing of them leaves before the yes; after it they go in one request, and stand on another device of hers, with what they need", async () => {
    const here = browser(house()), page = pageOf(here), plan = planIn(await outcomeOf(page.opens()));
    seat(plan, "Isla Munro");
    await pass(120_000);
    expect([kept(here), page.sent.filter(({ init, path }) => NAMES.test(`${path}${typeof init.body === "string" ? init.body : ""}`))]).toEqual([[], []]);
    expect([plan.guests.get()?.line, plan.status.get().words]).toEqual(["Only on this device.", "Saved"]);
    plan.guests.use("keep");
    await pass(10_000);
    const went = page.sent.filter(({ init }) => typeof init.body === "string" && NAMES.test(init.body));
    expect([kept(here), plan.status.get().words, went.map(({ method, path }) => `${method} ${path}`)]).toEqual([["Isla Munro"], "Saved", [`PUT /plans/${PLAN}/guests`]]);
    expect(page.sent.filter(({ path, headers }) => NAMES.test(`${decodeURIComponent(path)}${JSON.stringify([...headers])}`))).toEqual([]);

    const hers = planIn(await outcomeOf(pageOf(beside(here, "anna")).opens()));
    expect(guestsHere(hers).cards.map(({ guestName, guestNeeds }) => [guestName, guestNeeds.guestAllergens])).toEqual([["Isla Munro", "peanuts"]]);
    // Whoever sets out the room learns which chair is taken, and not by whom.
    const floor = beside(here, "cara"), caras = planIn(await outcomeOf(pageOf(floor).opens()));
    expect([caras.guests.get()?.where, caras.guests.get()?.taken?.map(({ seatId }) => seatId), textsWithNames(floor)]).toEqual(["seats", [seatIds[0]], []]);
  });

  it("they are the same after a reload, and what was written down with no connection goes with the next page", async () => {
    const here = browser(house());
    let answers = true;
    const plan = planIn(await outcomeOf(pageOf(here, { answers: () => answers }).opens()));
    seat(plan, "Isla Munro");
    plan.guests.use("keep");
    await pass(10_000);
    answers = false;
    seat(plan, "Isla Munro", "Rory Baird");
    await pass(5_000);
    expect(kept(here)).toEqual(["Isla Munro"]);
    const next = planIn(await outcomeOf(pageOf(here).opens()));
    expect(namesIn(guestsHere(next))).toEqual(["Isla Munro", "Rory Baird"]);
    await pass(70_000);
    expect([kept(here), next.status.get().words, next.guests.get()?.detail]).toEqual([["Isla Munro", "Rory Baird"], "Saved", null]);
  });

  it("at a sign-out those that the plan has leave the browser with the person, and those that only this device has are counted first", async () => {
    const here = browser(house()), elsewhere = () => windowOf(new MadeUpWindow(here.storage)), plan = planIn(await outcomeOf(pageOf(here).opens()));
    seat(plan, "Isla Munro");
    await pass(10_000);
    expect(heldForPerson("anna", elsewhere())).toEqual([{ planId: PLAN, why: "device-only-records" }]);
    plan.guests.use("keep");
    await pass(10_000);
    expect([heldForPerson("anna", elsewhere()), textsWithNames(here).length > 0]).toEqual([[], true]);
    expect(removeCleanCopiesOf("anna", elsewhere())).toEqual({ removed: 1, kept: [] });
    expect([textsWithNames(here), [...here.storage.kept.keys()].filter((key) => key.includes("anna"))]).toEqual([[], []]);
    // She signs in again, and there they are.
    expect(namesIn(guestsHere(planIn(await outcomeOf(pageOf(here).opens()))))).toEqual(["Isla Munro"]);
  });

  it("\"Remove all names\" leaves none behind: not with the plan, and not in any text of this browser", async () => {
    const here = browser(house()), plan = planIn(await outcomeOf(pageOf(here).opens()));
    seat(plan, "Isla Munro", "Rory Baird");
    plan.guests.use("keep");
    await pass(10_000);
    expect(kept(here)).toEqual(["Isla Munro", "Rory Baird"]);
    plan.guests.use("remove-all");
    await pass(10_000);
    expect([kept(here), namesIn(guestsHere(plan)), textsWithNames(here), plan.status.get().words]).toEqual([[], [], [], "Saved"]);
    // And the next one that is written down stays here until somebody says yes again.
    seat(plan, "Rory Baird");
    await pass(120_000);
    expect([kept(here), plan.guests.get()?.line, plan.guests.get()?.offer?.label]).toEqual([[], "Only on this device.", "Keep them with the plan"]);
  });

  it("thirty days after the event they are in no text of a browser that opens the plan again", async () => {
    const here = browser(house()), plan = planIn(await outcomeOf(pageOf(here).opens()));
    seat(plan, "Isla Munro");
    plan.guests.use("keep");
    await pass(10_000);
    const before = textsWithNames(here);
    vi.setSystemTime(Date.parse(`${YEARS_LATER}T12:00:00.000Z`));
    here.state.server = { ...here.state.server, guests: {} };
    await outcomeOf(pageOf(here).opens());
    await pass(10_000);
    expect([before.length > 0, textsWithNames(here)]).toEqual([true, []]);
  });
});
