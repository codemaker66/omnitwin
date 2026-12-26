import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BRIDGE_KEYS } from "../../core/records/scope.js";
import { PLAN } from "../../model/protocol/made-up.js";
import type { StorageWindow } from "../../browser/device.js";
import { heldForPerson, removeCleanCopiesOf } from "../../sign-out.js";
import { annasPlan, browser, move, NO_STORAGE, outcomeOf, pageOf, pass, planIn, type Browser } from "./a-studio-page.js";
import { MadeUpWindow, windowOf } from "./made-up-browser.js";

// What the web application's own sign-out calls, over what a page of Studio's really left in this browser.

/** A page of the web application in the same browser, with no plan open. */
const elsewhere = (here: Browser): StorageWindow => windowOf(new MadeUpWindow(here.storage));
const textsOf = (here: Browser, person: string): readonly string[] => [...here.storage.kept.keys()].filter((key) => key.startsWith(`${BRIDGE_KEYS}${person}/`));

beforeEach(() => { vi.useFakeTimers({ now: Date.parse("2026-12-25T12:00:00.000Z"), toFake: ["setTimeout", "clearTimeout", "Date", "performance"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("signing out on a computer that others use too", () => {
  it("a plan that is saved leaves the browser with the person, and nobody is taken to be here afterwards", async () => {
    const here = browser(annasPlan());
    move(planIn(await outcomeOf(pageOf(here).opens())), 2);
    await pass(10_000);
    expect([textsOf(here, "anna").length > 0, heldForPerson("anna", elsewhere(here))]).toEqual([true, []]);
    expect(removeCleanCopiesOf("anna", elsewhere(here))).toEqual({ removed: 1, kept: [] });
    expect(textsOf(here, "anna")).toEqual([]);
    expect([...here.storage.kept.values()].filter((text) => text.includes("anna"))).toEqual([]);
  });

  it("work that never reached the platform is counted before the act, stays through it, and is there when they sign in again", async () => {
    const here = browser(annasPlan());
    let answers = true;
    const plan = planIn(await outcomeOf(pageOf(here, { answers: () => answers }).opens()));
    answers = false;
    move(plan, 3);
    await pass(12_000);
    const held = [{ planId: PLAN, why: "unsent-work" }];
    expect(heldForPerson("anna", elsewhere(here))).toEqual(held);
    expect(removeCleanCopiesOf("anna", elsewhere(here))).toEqual({ removed: 0, kept: held });
    const again = planIn(await outcomeOf(pageOf(here).opens()));
    expect(again.store.read("room")).toContain('"positionX":3');
  });

  it("one person's sign-out neither counts nor removes another's", async () => {
    const here = browser(annasPlan());
    await outcomeOf(pageOf(here).opens());
    const before = textsOf(here, "anna");
    expect(before.length).toBeGreaterThan(0);
    expect([heldForPerson("ben", elsewhere(here)), removeCleanCopiesOf("ben", elsewhere(here)), textsOf(here, "anna")]).toEqual([[], { removed: 0, kept: [] }, before]);
  });

  it("a browser that gives the page no storage says so: nobody is told that nothing is held", () => {
    const page = windowOf(Object.defineProperties(new MadeUpWindow(browser(annasPlan()).storage), Object.getOwnPropertyDescriptors(NO_STORAGE)));
    expect(() => heldForPerson("anna", page)).toThrow("does not keep");
    expect(() => removeCleanCopiesOf("anna", page)).toThrow("does not keep");
  });
});
