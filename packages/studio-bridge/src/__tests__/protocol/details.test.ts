import { describe, expect, it } from "vitest";
import { annasPlan, documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session } from "../../model/protocol/session.js";
import type { PlanPages } from "../../ports/studio-surface.js";
import { allIsWell } from "./at-the-page.js";

// What the venue has to know about a plan and the room does not show has a page of its own in the web application, and so has
// the setup sheet that its crew works from (contract 6.9). This page only says where they are, to whoever they are open to.

const DETAILS = { address: `/plan/${PLAN}/details`, words: "Details for the venue", holds: "A contact for the day, access and dietary needs. They can’t be changed while the venue has the plan." };
/** Where another plan is begun (3.11). */
const ANEW = { address: "/studio/?plan=new", words: "New plan" };
const THERE: PlanPages = { details: DETAILS, sheet: null, anew: ANEW };
const FOR_THE_VENUE: PlanPages = { details: DETAILS, sheet: { address: `/hallkeeper/${PLAN}`, words: "Setup sheet" }, anew: ANEW };
const SECRET = "a-secret-of-this-browser";

describe("the ways to a plan's pages in the web application", () => {
  it("the details are there for the plan's owner as soon as the plan is, and are said once; the crew's sheet is not theirs", async () => {
    const session = new Session(annasPlan()), tab = await session.open(PLAN), heard: (PlanPages | null)[] = [];
    expect(tab.pages).toEqual(THERE);
    const stop = tab.plan?.pages.subscribe((pages) => { heard.push(pages); });
    await tab.change(moved(3));
    await session.pass(5000);
    expect(heard).toEqual([THERE]);
    stop?.();
    allIsWell(session);
  });

  it("go by the plan's own id, also where the page was opened by its short code", async () => {
    const session = new Session(annasPlan({ code: "event2" }, { staff: ["ben"] }));
    expect((await session.open("event2")).pages).toEqual(THERE);
    expect((await session.open("event2", { device: 1, person: "ben" })).pages).toEqual(FOR_THE_VENUE);
  });

  it("are there while the venue has the plan, and once it is approved: what was told can still be read", async () => {
    for (const review of ["submitted", "under_review", "approved"] as const) {
      const session = new Session(annasPlan({ review }));
      expect((await session.open(PLAN)).pages, review).toEqual(THERE);
    }
  });

  it("the venue's people have the crew's sheet beside them, on a client's plan as on their own", async () => {
    const client = new Session(annasPlan({}, { staff: ["ben"] }));
    expect((await client.open(PLAN, { person: "ben" })).pages).toEqual(FOR_THE_VENUE);
    const own = new Session(annasPlan({ owner: "ben" }, { staff: ["ben"], held: ["ben"] }));
    expect((await own.open(PLAN, { person: "ben" })).pages).toEqual(FOR_THE_VENUE);
  });

  it("the platform's people have the details and not the sheet, whose page lets in the venue's roles alone", async () => {
    const session = new Session(annasPlan({}, { platform: ["ben"] }));
    expect((await session.open(PLAN, { person: "ben" })).pages).toEqual(THERE);
  });

  it("there are none for a plan in no account, neither in the browser that made it nor by its link: the pages would send them away", async () => {
    for (const isTheirs of [true, false]) {
      const session = new Session(serverWith([planOf(documentOf(piece(1)), { owner: null, secret: SECRET })]));
      if (isTheirs) session.deviceAt(0).secrets.set(PLAN, SECRET);
      const tab = await session.open(PLAN, { person: null });
      // Whoever made it can begin another. Whoever was sent the link only looks.
      expect([tab.plan === null, tab.pages]).toEqual([false, isTheirs ? { details: null, sheet: null, anew: ANEW } : null]);
    }
  });

  it("the venue's people have the crew's sheet for it, and no way to its details: that page would tell them to save the plan to an account", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1)), { owner: null, secret: SECRET })], { staff: ["ben"], platform: ["anna"] }));
    const venue = await session.open(PLAN, { person: "ben" });
    expect([venue.plan === null, venue.pages]).toEqual([false, { ...FOR_THE_VENUE, details: null }]);
    // The platform's people have neither page.
    const platform = await session.open(PLAN, { person: "anna", device: 1 });
    expect([platform.plan === null, platform.pages]).toEqual([false, { details: null, sheet: null, anew: ANEW }]);
  });

  it("go as soon as the person's sign-in has ended, also over work that has not left, and are said to be gone", async () => {
    const session = new Session(annasPlan()), tab = await session.open(PLAN), heard: (PlanPages | null)[] = [];
    tab.plan?.pages.subscribe((pages) => { heard.push(pages); });
    session.answers = false;
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    expect([tab.pages, heard]).toEqual([null, [THERE, null]]);
    // And are back with them.
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    expect(tab.pages).toEqual(THERE);
  });
});
