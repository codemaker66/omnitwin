import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentOf, OTHER_PLAN, piece } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { annasPlan, browser, decode, move, NO_STORAGE, outcomeOf, pageOf, pass, planIn, roomOf, stored } from "./a-studio-page.js";
import { MadeUpStorage, named } from "./made-up-browser.js";

// The front door, with nothing between it and a page.

beforeEach(() => { vi.useFakeTimers({ now: Date.parse("2026-12-25T12:00:00.000Z"), toFake: ["setTimeout", "clearTimeout", "Date", "performance"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("a plan opened from Studio's own page", () => {
  it("opens, takes a change and saves it, and a page opened later with no connection has it from the device", async () => {
    const here = browser(annasPlan());
    const first = pageOf(here);
    const plan = planIn(await outcomeOf(first.opens()));
    expect([plan.status.get().words, roomOf(plan).objects.length]).toEqual(["Saved", 2]);
    move(plan, 3);
    await pass(10_000);
    expect([stored(here), plan.status.get().words]).toEqual([[2, 3], "Saved"]);
    const later = pageOf(here, { answers: () => false });
    const again = planIn(await outcomeOf(later.opens(), 12_000));
    expect([roomOf(again).objects[0]?.["positionX"], again.status.get().keptOn]).toEqual([3, "device"]);
  });

  it("work the platform never answered for is on the device, and goes from the next page", async () => {
    const here = browser(annasPlan());
    let answers = true;
    const first = pageOf(here, { answers: () => answers });
    const plan = planIn(await outcomeOf(first.opens()));
    answers = false;
    move(plan, 4);
    await pass(12_000);
    expect(stored(here)).toEqual([1, 0]);
    const next = planIn(await outcomeOf(pageOf(here).opens()));
    expect(roomOf(next).objects[0]?.["positionX"]).toBe(4);
    await pass(10_000);
    expect([stored(here), next.status.get().words]).toEqual([[2, 4], "Saved"]);
  });

  it("a browser that gives the page no storage at all: the plan opens, says that only this tab has the work, and it is saved from there", async () => {
    const here = browser(annasPlan());
    let answers = true;
    const plan = planIn(await outcomeOf(pageOf(here, { window: NO_STORAGE, answers: () => answers }).opens()));
    answers = false;
    move(plan, 5);
    expect([plan.status.get().keptOn, plan.status.get().words]).toEqual(["tab", "Saving"]);
    await pass(12_000);
    expect([stored(here), plan.status.get().words]).toEqual([[1, 0], "Offline: kept in this tab"]);
    answers = true;
    await pass(60_000);
    expect([stored(here), plan.status.get().words]).toEqual([[2, 5], "Saved"]);
  });

  it("a full storage: the plan opens all the same, and a change is saved from the tab", async () => {
    const here = browser(annasPlan());
    here.storage.refuses = named("QuotaExceededError");
    const plan = planIn(await outcomeOf(pageOf(here).opens()));
    move(plan, 6);
    expect(plan.status.get().keptOn).toBe("tab");
    await pass(10_000);
    expect(stored(here)).toEqual([2, 6]);
  });
});

describe("what the front door promises", () => {
  it("one page opens one plan, once: the same answer to the same question, and no second plan", async () => {
    const here = browser(annasPlan());
    const page = pageOf(here);
    const [one, two] = [page.opens(), page.opens()];
    const plan = await outcomeOf(one);
    // What the venue's diary has beside it is asked once too, by the plan that is open.
    expect([await two === plan, page.sent.filter(({ path }) => path.startsWith("/plans/")).map(({ path }) => path.endsWith("/around"))]).toEqual([true, [false, true]]);
    await expect(page.open({ ref: OTHER_PLAN, page: "3d", decode })).rejects.toThrow("a plan open already");
  });

  it("nothing comes back from the platform and this device has no copy: it says so within its ten seconds, and a try leaves the page the opener's way", async () => {
    const left: (string | null)[] = [];
    const { opens, went } = pageOf(browser(annasPlan()), { answers: () => false, request: { leave: (go, to) => { left.push(to); go(); } } });
    const outcome = await outcomeOf(opens(), 11_000);
    expect([outcome.kind, outcome.plan, outcome.actions.map(({ id }) => id)]).toEqual(["unreachable", null, ["retry"]]);
    await outcome.act("retry");
    expect([left, went]).toEqual([[null], ["reload"]]);
  });

  it("to somebody who never signed in here no library is brought in, and their public plan opens", async () => {
    const page = pageOf(browser(annasPlan({ owner: null, secret: null }), null));
    expect([(await outcomeOf(page.opens())).kind, page.scripts.length]).toEqual(["plan", 0]);
  });

  it("whoever worked here is asked after by the library, though its cookie has gone", async () => {
    const here = browser(annasPlan());
    await outcomeOf(pageOf(here).opens());
    const { opens, scripts } = pageOf(here, { cookie: "" });
    expect([(await outcomeOf(opens())).kind, scripts.length]).toEqual(["plan", 1]);
  });

  it.each([["said", "studio 2026-12-25", "studio 2026-12-25"], ["not said", undefined, "not said"], ["far too long", "x".repeat(200), "x".repeat(80)]] as const)(
    "a save carries the bridge's version and Studio's, %s", async (_what, version, sent) => {
      const here = browser(annasPlan());
      const page = pageOf(here, { request: version === undefined ? {} : { version } });
      move(planIn(await outcomeOf(page.opens())), 2);
      await pass(10_000);
      const body = page.sent.find(({ method }) => method === "PUT")?.init.body;
      expect((JSON.parse(typeof body === "string" ? body : "{}") as { client: unknown }).client).toEqual({ bridge: "0.0.1+made-up", studio: sent });
      expect(stored(here)).toEqual([2, 2]);
    });
});

describe("every answer to an opening is an outcome, and none of them is an error", () => {
  const unknown = documentOf(piece(1));
  it.each([
    ["their own plan", annasPlan(), "anna", "plan", "", true],
    ["a plan with nothing in it", annasPlan({}, documentOf()), "anna", "empty", "", true],
    ["a plan with a piece that Studio does not know", annasPlan({}, unknown), "anna", "refused", "", true],
    ["somebody else's plan", annasPlan(), "ben", "no-access", "not-yours", false],
    ["no such plan", serverWith([]), "anna", "not-found", "not-found", false],
    ["a plan that is somebody's, with nobody signed in", annasPlan(), null, "not-found", "sign-in-or-not-found", false],
    ["a room that Studio does not furnish", annasPlan({ spaceSlug: "a-room-of-another-kind" }), "anna", "other-planner", "room-not-furnished", false],
  ] as const)("%s", async (_what, server, person, kindOfIt, code, hasPlan) => {
    const outcome = await outcomeOf(pageOf(browser(server, person)).opens());
    expect([outcome.kind, outcome.code, outcome.plan !== null]).toEqual([kindOfIt, code, hasPlan]);
    // What Studio prints where it starts nothing is the bridge's own: what is so as a heading, and what can be done about it.
    if (!hasPlan) {
      expect(outcome.words).toMatch(/^[A-Z].+[^.]$/u);
      expect(outcome.detail ?? "There is no more to say.").toMatch(/^[A-Z].+\.$/u);
    }
  });

  it.each([["and the next page opens as nobody's, and stays", {}, "plan"], ["though the browser keeps nothing: the next page asks once more", NO_STORAGE, "no-access"]] as const)(
    "a sign-in the platform refuses: \"Open without signing in\" leaves the page, %s", async (_what, window, kindOfNext) => {
      const here = browser(annasPlan({ owner: null }));
      const behaviour = { window, token: "one the platform does not take", tab: new MadeUpStorage() };
      const page = pageOf(here, behaviour);
      const outcome = await outcomeOf(page.opens());
      expect([outcome.kind, outcome.code, outcome.actions.map(({ id }) => id)]).toEqual(["no-access", "sign-in", ["sign-in", "open-without-sign-in"]]);
      await outcome.act("open-without-sign-in");
      expect(page.went).toEqual(["reload"]);
      const next = pageOf(here, behaviour);
      expect((await outcomeOf(next.opens())).kind).toBe(kindOfNext);
      // The library goes on naming the person whose sign-in was refused. That sends nobody away.
      await pass(10_000);
      expect(next.went).toEqual([]);
    });

  it("opened without signing in, while the library still names somebody: a change is saved as nobody's, and the next page of the tab asks how to open it again", async () => {
    const here = browser(annasPlan({ owner: null }));
    const behaviour = { token: "one the platform does not take", tab: new MadeUpStorage() };
    await (await outcomeOf(pageOf(here, behaviour).opens())).act("open-without-sign-in");
    const page = pageOf(here, behaviour);
    const plan = planIn(await outcomeOf(page.opens()));
    move(plan, 3);
    await pass(10_000);
    expect([plan.status.get().words, stored(here), page.went]).toEqual(["Saved", [2, 3], []]);
    expect(page.sent.map(({ headers }) => headers.get("authorization")).filter((one) => one !== null)).toEqual([]);
    expect((await outcomeOf(pageOf(here, behaviour).opens())).code).toBe("sign-in");
  });
});
