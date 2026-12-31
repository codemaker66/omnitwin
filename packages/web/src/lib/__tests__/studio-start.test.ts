import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRADES_HALL_DATABASE_VENUE_SLUG } from "@omnitwin/types/trades-hall-room-floors";
import { forgetSharedLists } from "../../api/spaces.js";
import { STUDIO_ANSWER_LIMIT_MS } from "../studio-open.js";
import { firstPlanStart, isSettledHere, knownFirst, lastWorkInStudio, settleHere, studioStart, type StudioStart, type WhereItOpens } from "../studio-start.js";

type Answer = Response | "nothing" | "never";
const HALL = { venueSlug: TRADES_HALL_DATABASE_VENUE_SLUG, spaceSlug: "grand-hall", another: false, isSignedIn: false };
const LAST = { there: "/studio/index.html?plan=last" }, NEW = { there: "/studio/index.html?plan=new" };
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const venue = (slug: string): unknown => ({ id: `venue-${slug}`, name: slug, slug, address: "85 Glassford Street", logoUrl: null, brandColour: null });
const OPEN = {
  site: () => json({ studio: "open" }), platform: () => json({ data: { open: true } }),
  venues: () => json({ data: [venue(HALL.venueSlug), venue("somewhere-else")], meta: { total: 2 } }),
};
const asked: string[] = [];

interface Given { readonly site?: () => Answer; readonly platform?: () => Answer; readonly venues?: () => Answer }
function answers({ site = OPEN.site, platform = OPEN.platform, venues = OPEN.venues }: Given): void {
  vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    asked.push(url);
    const answer = url.includes("/studio/state.json") ? site() : url.includes("/plans/new") ? platform() : venues();
    if (answer === "nothing") return Promise.reject(new TypeError("Failed to fetch"));
    if (answer !== "never") return Promise.resolve(answer);
    return new Promise<Response>((_, reject) => { init?.signal?.addEventListener("abort", () => { reject(new DOMException("Aborted", "AbortError")); }); });
  }));
}

const WORKED = "2026-12-30T18:00:00.000Z";
/** What the bridge in Studio keeps of the plans that somebody has begun with this browser. */
const begunInStudio = (person: string, ...plans: readonly { readonly workedAt: string | null }[]): void => {
  localStorage.setItem(`vv:bridge:1:begun/${encodeURIComponent(person)}`,
    JSON.stringify(plans.map((plan, at) => ({ planId: `plan-${String(at)}`, at: "2026-12-30T17:00:00.000Z", ...plan }))));
};
const first = (start: StudioStart | null): Promise<WhereItOpens> | null => start === null ? null : start.ask();

beforeEach(() => { asked.length = 0; forgetSharedLists(); localStorage.clear(); delete window.__vvStudioAsked; });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("where a new plan is begun", () => {
  it("is Studio, on the plan last worked on there, or on another where that is asked for", async () => {
    answers({});
    expect(await first(studioStart(HALL))).toEqual(LAST);
    expect(await first(studioStart({ ...HALL, another: true }))).toEqual(NEW);
  });

  it.each([
    ["a room that Studio does not furnish", { ...HALL, spaceSlug: "saloon" }],
    ["a room of the same name at another venue", { ...HALL, venueSlug: "somewhere-else" }],
  ])("is this planner for %s, and nobody is asked", (_what, room) => {
    answers({});
    expect(studioStart(room)).toBeNull();
    expect(asked).toEqual([]);
  });

  const NO: readonly [string, Given][] = [
    ["the site says that Studio is closed", { site: () => json({ studio: "closed" }) }],
    ["the site has no such pages", { site: () => new Response("<!doctype html>") }],
    ["the platform makes no such plans now", { platform: () => json({ data: { open: false } }) }],
    ["the platform is older and has no such answer", { platform: () => json({ error: "Not found", code: "NOT_FOUND" }, 404) }],
  ];
  const NOBODY_SAYS: readonly [string, Given][] = [
    ["the platform's answer can't be read", { platform: () => json({ data: { open: "yes" } }) }],
    ["the platform is in trouble", { platform: () => json({ error: "Down", code: "DOWN" }, 503) }],
    ["the platform has been asked too often", { platform: () => json({ error: "Too many", code: "TOO_MANY" }, 429) }],
    ["the platform can't be reached", { platform: () => "nothing" }],
    ["the site can't be reached", { site: () => "nothing" }],
  ];
  it.each([...NO, ...NOBODY_SAYS])("is this planner where %s", async (_what, given) => {
    answers(given);
    expect(await first(studioStart(HALL))).toBe("here");
  });

  it("is this planner where the platform says nothing in time", async () => {
    vi.useFakeTimers();
    answers({ platform: () => "never" });
    const heard = vi.fn();
    void first(studioStart(HALL))?.then(heard);
    await vi.advanceTimersByTimeAsync(STUDIO_ANSWER_LIMIT_MS - 1);
    expect(heard).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(heard).toHaveBeenCalledWith("here");
  });

  // Whoever was sent to Studio may have a plan there by now, whose page did not come.
  it.each(NOBODY_SAYS)("is not known once Studio was given and it is asked again, where %s", async (_what, given) => {
    answers({});
    const start = studioStart(HALL);
    expect(await first(start)).toEqual(LAST);
    answers(given);
    expect(await start?.ask()).toBe("unknown");
    answers({});
    expect(await start?.ask()).toEqual(LAST);
  });

  it.each(NO)("is this planner after all once Studio was given and it is asked again, where %s", async (_what, given) => {
    answers({});
    const start = studioStart(HALL);
    await first(start);
    answers(given);
    expect(await start?.ask()).toBe("here");
  });

  // Studio's own page can't begin a plan that nobody could come back to, and says so: this planner still works there.
  it("is this planner in a browser that keeps nothing for the site, and nobody is asked", async () => {
    answers({});
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new DOMException("Denied", "SecurityError"); } });
    expect(await first(studioStart(HALL))).toBe("here");
    expect(asked).toEqual([]);
  });

  it("leaves nothing behind in the browser", async () => {
    answers({});
    await first(studioStart(HALL));
    expect(localStorage).toHaveLength(0);
  });

  it("asks the platform nothing where the site has said already that Studio is not open", async () => {
    answers({});
    window.__vvStudioAsked = { at: Date.now(), answer: Promise.resolve("closed") };
    expect(await first(studioStart(HALL))).toBe("here");
    expect(asked).toEqual([]);
  });
});

describe("somebody who has laid out a plan in Studio with this browser", () => {
  it.each<[string, Given]>([
    ["the platform makes no new plans now", { platform: () => json({ data: { open: false } }) }],
    ["the platform can't be reached", { platform: () => "nothing" }],
  ])("is led back to it where %s, and only the site is asked", async (_what, given) => {
    begunInStudio("anonymous", { workedAt: WORKED });
    answers(given);
    expect(await first(studioStart(HALL))).toEqual(LAST);
    expect(asked).toHaveLength(1);
  });

  it("hears that nobody knows where the site can't be reached, and that Studio is closed where it says so: no empty room is begun here in its place", async () => {
    begunInStudio("anonymous", { workedAt: WORKED });
    answers({ site: () => "nothing" });
    expect(await first(studioStart(HALL))).toBe("unknown");
    answers({ site: () => json({ studio: "closed" }) });
    expect(await first(studioStart(HALL))).toBe("closed");
  });

  it("begins another like anybody else, where that is asked for", async () => {
    begunInStudio("anonymous", { workedAt: WORKED });
    answers({ platform: () => json({ data: { open: false } }) });
    expect(await first(studioStart({ ...HALL, another: true }))).toBe("here");
  });

  it("is known by the plans with something in them, that nobody or the person who is signed in has begun there", () => {
    expect(lastWorkInStudio(true)).toBeNull();
    begunInStudio("anonymous", { workedAt: null });
    expect(lastWorkInStudio(true)).toBeNull();
    begunInStudio("anonymous", { workedAt: null }, { workedAt: "2026-12-29T09:00:00.000Z" }, { workedAt: "2026-12-28T09:00:00.000Z" });
    expect(lastWorkInStudio(false)).toBe(Date.parse("2026-12-29T09:00:00.000Z"));
    begunInStudio("user/anna", { workedAt: WORKED });
    expect(lastWorkInStudio(true)).toBe(Date.parse("2026-12-29T09:00:00.000Z"));
    localStorage.setItem("vv:bridge:1:person", "user/anna");
    expect([lastWorkInStudio(true), lastWorkInStudio(false)]).toEqual([Date.parse(WORKED), Date.parse("2026-12-29T09:00:00.000Z")]);
  });

  it.each(["{", "null", "[null, 7, {}, {\"workedAt\": \"soon\"}]"])("is nobody where what is kept can't be read: %s", (kept) => {
    localStorage.setItem("vv:bridge:1:begun/anonymous", kept);
    expect(lastWorkInStudio(false)).toBeNull();
  });
});

describe("where a first visitor begins, from the address alone", () => {
  const PLAN = { venueSlug: undefined, spaceSlug: "grand-hall", another: false };

  it.each([
    ["the address names no venue", PLAN, LAST],
    ["it names this one", { ...PLAN, venueSlug: HALL.venueSlug }, LAST],
    ["another plan is asked for", { ...PLAN, another: true }, NEW],
  ])("is Studio where %s", async (_what, address, there) => {
    answers({});
    expect(await first(firstPlanStart(address))).toEqual(there);
    expect(asked).toHaveLength(3);
  });

  it("is this planner for a room that Studio furnishes nowhere, and nobody is asked", () => {
    answers({});
    expect(firstPlanStart({ ...PLAN, spaceSlug: "saloon" })).toBeNull();
    expect(asked).toEqual([]);
  });

  it.each<[string, string | undefined, Given]>([
    ["the address names another venue", "somewhere-else", {}],
    ["the address names a venue that isn't there", "nowhere", {}],
    ["there is no venue yet", undefined, { venues: () => json({ data: [], meta: { total: 0 } }) }],
    ["the venues can't be read", undefined, { venues: () => "nothing" }],
    ["the site says that Studio is closed", undefined, { site: () => json({ studio: "closed" }) }],
    ["the platform makes no such plans now", undefined, { platform: () => json({ data: { open: false } }) }],
  ])("is this planner where %s", async (_what, venueSlug, given) => {
    answers(given);
    expect(await first(firstPlanStart({ ...PLAN, venueSlug }))).toBe("here");
  });

  it("is this planner as soon as the site says no, whoever else is still silent", async () => {
    vi.useFakeTimers();
    answers({ site: () => json({ studio: "closed" }), platform: () => "never", venues: () => "never" });
    const heard = vi.fn();
    void first(firstPlanStart(PLAN))?.then(heard);
    await vi.advanceTimersByTimeAsync(1);
    expect(heard).toHaveBeenCalledWith("here");
  });

  it("is this planner where the venues don't come in time", async () => {
    vi.useFakeTimers();
    answers({ venues: () => "never" });
    const heard = vi.fn();
    void first(firstPlanStart(PLAN))?.then(heard);
    await vi.advanceTimersByTimeAsync(STUDIO_ANSWER_LIMIT_MS - 1);
    expect(heard).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(heard).toHaveBeenCalledWith("here");
  });

  it("is not known where the venues can't be read and their plan is in Studio", async () => {
    begunInStudio("anonymous", { workedAt: WORKED });
    answers({ venues: () => "nothing" });
    expect(await first(firstPlanStart(PLAN))).toBe("unknown");
  });
});

it("an asking that knows the first answer gives that, and then asks", async () => {
  const ask = vi.fn(() => Promise.resolve<WhereItOpens>("here"));
  const knows = knownFirst(LAST, ask);
  expect(await knows()).toEqual(LAST);
  expect(ask).not.toHaveBeenCalled();
  expect([await knows(), await knows()]).toEqual(["here", "here"]);
  expect(ask).toHaveBeenCalledTimes(2);
});

it("what was settled holds for that entry of the page's history alone", () => {
  settleHere("one");
  expect([isSettledHere("one"), isSettledHere("two")]).toEqual([true, false]);
});
