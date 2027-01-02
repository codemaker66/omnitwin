import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addressOf, detailsAddressOf, planAddressOf, sheetAddressOf, viewAddressOf, wholeAddressOf } from "../../browser/addresses.js";
import { browserPage, type Leave, type PageWindow } from "../../browser/page.js";
import type { PageTarget } from "../../ports/index.js";

const PLAN = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
const PAGE = `https://venue.example/studio/index.html?plan=ABC234&view=room&draft=local-7&tables=12#seat`;
const web = (path: string): URL => new URL(`../../../../web/src/${path}`, import.meta.url);

class MadeUpPage extends EventTarget {
  readonly went: string[] = [];
  readonly document = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  readonly navigator = { onLine: true, storage: { persist: (): Promise<boolean> => { this.went.push("asked to keep"); return Promise.reject(new Error("no")); } } };
  readonly location = { href: PAGE, assign: (to: string): void => { this.went.push(to); }, reload: (): void => { this.went.push("reload"); } };

  become(state: DocumentVisibilityState): void {
    this.document.visibilityState = state;
    this.document.dispatchEvent(new Event("visibilitychange"));
  }
  /** Whether the browser would ask the person before it lets the page go. */
  asks(): boolean {
    const event = Object.defineProperty(new Event("beforeunload", { cancelable: true }), "returnValue", { value: "", writable: true });
    this.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(event.returnValue as unknown === true);
    return event.defaultPrevented;
  }
}
const windowOf = (page: object): PageWindow => page as PageWindow;
const adapt = (page: MadeUpPage, leave?: Leave): ReturnType<typeof browserPage> => browserPage(windowOf(page), leave);

describe("where a page can be sent", () => {
  const addresses: readonly (readonly [PageTarget, string])[] = [
    [{ kind: "plan", ref: OTHER }, `/studio/index.html?view=room&tables=12&plan=${OTHER}`],
    [{ kind: "device-draft" }, "/studio/index.html?view=room&tables=12"],
    [{ kind: "sign-in" }, `/login?returnTo=${encodeURIComponent("/studio/index.html?plan=ABC234&view=room&draft=local-7&tables=12")}`],
    [{ kind: "earlier-planner", planId: PLAN }, `/plan/${PLAN}`],
    [{ kind: "home" }, "/app"],
    [{ kind: "review", planId: PLAN }, `/dashboard?view=reviews&config=${PLAN}`],
  ];
  it.each(addresses)("each of the six targets gives the address the table has: %o", (to, address) => {
    expect(addressOf(to, PAGE)).toBe(address);
  });

  it("the web application takes the way back from its sign-in as it is given", async () => {
    const { getAuthReturnTo } = await import(web("lib/auth-return.ts").href) as { readonly getAuthReturnTo: (search: string) => string | null };
    const address = new URL(addressOf({ kind: "sign-in" }, PAGE), PAGE);
    expect(getAuthReturnTo(address.search)).toBe("/studio/index.html?plan=ABC234&view=room&draft=local-7&tables=12");
  });

  it("a link that only shows a plan is a whole address on the page's own site, and holds nothing of the page it was made on", () => {
    expect(viewAddressOf("a-token_1", PAGE)).toBe(`${new URL(PAGE).origin}/plan-view/a-token_1`);
  });

  it("a plan's own address is the one that leads to whichever planner opens it, and holds nothing of the page it was read on", () => {
    expect(wholeAddressOf("k7m2pq", PAGE)).toBe(`${new URL(PAGE).origin}/plan/k7m2pq`);
  });

  it("another plan opens on this page, and nothing goes along of the room that this one is looked at in", () => {
    expect(planAddressOf("0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d02", true, PAGE)).toBe("/studio/index.html?plan=0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d02");
    // One in a room that only the earlier planner lays out is opened there.
    expect(planAddressOf("0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d02", false, PAGE)).toBe("/plan/0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d02");
    // Opened at the version that a part of an event's day goes by. The earlier planner has no such way in.
    expect(planAddressOf(PLAN, true, PAGE, OTHER)).toBe(`/studio/index.html?plan=${PLAN}&act=${OTHER}`);
    expect(planAddressOf(PLAN, false, PAGE, OTHER)).toBe(`/plan/${PLAN}`);
    // That goes along to the sign-in and back, and not to another plan.
    const at = `https://venue.example/studio/index.html?plan=${PLAN}&act=${OTHER}`;
    expect([addressOf({ kind: "sign-in" }, at), addressOf({ kind: "plan", ref: OTHER }, at)]).toEqual([`/login?returnTo=${encodeURIComponent(`/studio/index.html?plan=${PLAN}&act=${OTHER}`)}`, `/studio/index.html?plan=${OTHER}`]);
  });

  it("a new plan has a word in the place of a plan, and an address like any other's", () => {
    expect(planAddressOf("new", true, PAGE)).toBe("/studio/index.html?plan=new");
    expect(addressOf({ kind: "plan", ref: "new" }, PAGE)).toBe("/studio/index.html?view=room&tables=12&plan=new");
    // One that is not this one again takes nothing along of how this one was looked at.
    expect([addressOf({ kind: "plan", ref: "new", afresh: true }, PAGE), addressOf({ kind: "plan", ref: PLAN, afresh: true }, PAGE)]).toEqual(["/studio/index.html?plan=new", `/studio/index.html?plan=${PLAN}`]);
  });

  it("a plan's details for the venue have the plan's own address and one word more", () => {
    expect(detailsAddressOf(PLAN)).toBe(`${addressOf({ kind: "earlier-planner", planId: PLAN }, PAGE)}/details`);
  });

  it("the setup sheet is where the web application has it, and lets in whom the platform calls the venue's people", () => {
    const router = readFileSync(web("router.tsx"), "utf8");
    const [, path, roles] = /path: "(\/hallkeeper\/):configId",[\s\S]*?allowedRoles=\{(\w+)\}/u.exec(router) ?? [];
    expect(sheetAddressOf(PLAN)).toBe(`${path ?? "nowhere"}${PLAN}`);
    const listed = (file: URL, name: string): readonly string[] =>
      [...(new RegExp(`${name}[^=]*= (?:new Set\\()?\\[([^\\]]*)\\]`, "u").exec(readFileSync(file, "utf8"))?.[1] ?? "").matchAll(/"(\w+)"/gu)].map((match) => match[1] ?? "");
    const floor = listed(new URL("../../../../api/src/utils/query.ts", import.meta.url), "VENUE_FLOOR_ROLES");
    expect(floor.length).toBeGreaterThan(2);
    expect(listed(web("lib/role-capabilities.ts"), roles ?? "none")).toEqual(expect.arrayContaining([...floor]));
  });

  it("the sign-in, the older planner, a plan's link and the way to somebody's own page are where the web application's own router has them", () => {
    const paths = [...readFileSync(web("router.tsx"), "utf8").matchAll(/^\s+path: "([^"]+)"/gmu)].map((match) => match[1]);
    expect(paths).toEqual(expect.arrayContaining(["/login", "/plan/:code", "/plan-view/:token", "/app"]));
  });

  it("the venue answers a plan where the platform's own email sends it", () => {
    const [, path] = /`\$\{baseFeUrl\}(\/dashboard[^`]*)\$\{config\.id\}`/u.exec(readFileSync(new URL("../../../../api/src/routes/configuration-reviews.ts", import.meta.url), "utf8")) ?? [];
    expect(addressOf({ kind: "review", planId: PLAN }, PAGE)).toBe(`${path ?? "nowhere"}${PLAN}`);
    expect(readFileSync(web("router.tsx"), "utf8")).toMatch(/^\s+staffPage\("\/dashboard", DashboardPage,/mu);
  });
});

describe("the page", () => {
  it("says when it is seen, hidden, going, back, on the line and off it", () => {
    const page = new MadeUpPage();
    const heard: string[] = [];
    const stops = (["visible", "hidden", "online", "offline", "restored"] as const).map((what) => adapt(page).on(what, () => { heard.push(what); }));
    page.become("hidden");
    page.become("visible");
    page.dispatchEvent(new Event("offline"));
    page.dispatchEvent(new Event("online"));
    page.dispatchEvent(new Event("pagehide"));
    page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false }));
    expect(heard).toEqual(["hidden", "visible", "offline", "online", "hidden", "restored"]);
    // Hidden first and then gone is one going, not two.
    page.become("hidden");
    page.dispatchEvent(new Event("pagehide"));
    expect(heard.slice(6)).toEqual(["hidden"]);
    for (const stop of stops) stop();
    page.become("visible");
    expect(heard).toHaveLength(7);
  });

  it("has the browser ask before it goes only while it is told to", () => {
    const page = new MadeUpPage();
    const port = adapt(page);
    expect(page.asks()).toBe(false);
    port.askBeforeLeaving(true);
    port.askBeforeLeaving(true);
    expect(page.asks()).toBe(true);
    port.askBeforeLeaving(false);
    expect(page.asks()).toBe(false);
  });

  it("is left the way its opener asks for, and by itself where nobody does", () => {
    const [plain, told] = [new MadeUpPage(), new MadeUpPage()];
    adapt(plain).reload();
    adapt(plain).go({ kind: "earlier-planner", planId: PLAN });
    expect(plain.went).toEqual(["reload", `/plan/${PLAN}`]);
    const waiting: (readonly [() => void, string | null])[] = [];
    const port = adapt(told, (go, to) => { waiting.push([go, to]); });
    port.reload();
    port.go({ kind: "earlier-planner", planId: PLAN });
    // An opener that goes there by a link of its own is told where, and never has to read it from the function.
    expect([told.went, waiting.map(([, to]) => to)]).toEqual([[], [null, `/plan/${PLAN}`]]);
    for (const [go] of waiting) go();
    expect(told.went).toEqual(["reload", `/plan/${PLAN}`]);
  });

  it("gets the address of the plan that it has begun without being left, and Back leads where it led before", () => {
    const page = new MadeUpPage(), was: unknown = { from: "the home page" }, now: unknown[] = [];
    page.location.href = PAGE.replace("plan=ABC234", "plan=last");
    Object.assign(page, { history: { state: was, replaceState: (state: unknown, title: string, address: string) => { now.push([state, title, address]); } } });
    adapt(page).becomes(PLAN);
    expect([now, page.went]).toEqual([[[was, "", `/studio/index.html?view=room&tables=12&plan=${PLAN}`]], []]);
  });

  it("asks the browser to keep the storage, and a browser that will not, or cannot be asked, changes nothing", async () => {
    const page = new MadeUpPage();
    adapt(page).askToKeepStorage();
    await Promise.resolve();
    expect(page.went).toEqual(["asked to keep"]);
    expect(() => { adapt(Object.defineProperty(new MadeUpPage(), "navigator", { value: { onLine: true } })).askToKeepStorage(); }).not.toThrow();
  });
});
