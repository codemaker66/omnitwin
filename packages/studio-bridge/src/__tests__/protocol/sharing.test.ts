import { describe, expect, it } from "vitest";
import { PLAN_VIEW_LINK_LIMIT } from "@omnitwin/types";
import { SHARE_WORDS } from "../../core/protocol/words.js";
import { annasPlan, moved, PLAN } from "../../model/protocol/made-up.js";
import { handle, type Asked, type ServerPlan, type ServerState } from "../../model/protocol/server.js";
import { Session, type Sending, type Tab } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import type { SharingSheet } from "../../ports/studio-surface.js";
import { allIsWell, reads } from "./at-the-page.js";

// Somebody gives out a link that only shows their plan (contract 6.5). What the sheet says of a link is what the platform
// knows of it; where nobody can tell, it says that. The address stands in this page alone.

const OPEN = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const;
const theServer = (more: Partial<ServerPlan> = {}, server: Partial<Omit<ServerState, "plans">> = {}): ServerState => annasPlan(more, { switches: OPEN, ...server });
async function sheetOf(server = theServer(), person: string | null = "anna"): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(server);
  const tab = await session.open(PLAN, { person });
  await tab.opensSheet();
  return { session, tab };
}
const refused = (status: number, code: string, more: object = {}): NetworkAnswer => ({ kind: "response", status, isJson: true, json: { error: "A sentence.", code, ...more } });
const works = (session: Session): readonly string[] => (session.server.links ?? []).filter((link) => !link.stopped).map((link) => `https://venue.example/plan-view/${link.token}`).reverse();
const addresses = (tab: Tab): readonly (string | null)[] => tab.sheet.links?.map((link) => link.address) ?? [];
type AskedOfLinks = Extract<Asked, { readonly what: "links" }>;
const asked = (session: Session): readonly AskedOfLinks[] => session.asked.filter((one) => one.what === "links");
const makes = (session: Session): readonly string[] => asked(session).flatMap(({ does }) => (does.what === "make" ? [does.body.id] : []));
/** The request of the sheet that is on its way. */
function onItsWay(session: Session): Sending {
  const one = session.wire.find((sending) => sending.asked.what === "links" && !sending.alone);
  if (one === undefined) throw new Error("Nothing of the sheet is on its way");
  return one;
}
async function answered(session: Session, by?: NetworkAnswer): Promise<void> {
  const one = onItsWay(session);
  if (by === undefined) {
    session.arrive(one);
    session.answer(onItsWay(session));
  } else one.answered(by);
  session.wire = session.wire.filter((other) => other.asked !== one.asked);
  await session.settle();
}
const PLAIN: SharingSheet = {
  title: "Share this plan",
  lines: [
    "Make a link and send it to whoever you like. They see the room, where each piece stands and the plan’s name, “A made-up plan”. They see no guests, notes or event details, and cannot change anything.",
    "It shows the plan as it is saved, also when you change it later.", "A link works for 30 days. You can stop it sooner.",
  ],
  links: [], working: null, news: null, problem: null, makeWords: "Make a link", againWords: null, closeWords: "Close", actions: [],
};

describe("a link that only shows the plan", () => {
  it("says before anything is made what whoever has it sees, makes one, gives its address, and stops it", async () => {
    const { session, tab } = await sheetOf();
    expect(tab.sharing).toEqual({ button: "Share this plan", sheet: PLAIN });
    await tab.makesLink();
    const [address] = works(session);
    expect(works(session)).toHaveLength(1);
    expect(tab.sheet).toEqual({
      ...PLAIN, news: "Your link is ready.", makeWords: "Make another link",
      links: [{
        id: makes(session)[0], address, words: "Works until 23 January. Copy it now: its address is only on this page, and goes when you leave it.",
        stopWords: "Stop this link", stopAsks: "Stop this link? Whoever has it can no longer open the plan.",
      }],
    });
    await tab.stopsLink(tab.sheet.links?.[0]?.id ?? "");
    expect(works(session)).toEqual([]);
    expect(tab.sheet).toEqual({ ...PLAIN, news: "Stopped. Nobody can open the plan by that link any more." });
    await tab.shutsSheet();
    expect(tab.sharing).toEqual({ button: "Share this plan", sheet: null });
    await tab.opensSheet();
    expect(tab.sheet).toEqual(PLAIN);
    expect(reads(tab)).toBe("Saved");
    allIsWell(session);
  });

  it("a page opened again lists the link, says that its address is not kept, and can stop it", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesLink();
    await tab.reopen();
    await tab.opensSheet();
    expect(tab.sheet.links).toMatchObject([{ address: null, stopWords: "Stop this link" }]);
    expect(tab.sheet.links?.[0]?.words).toMatch(/^Made .+, works until 23 January\. Its address is not kept\. If you need it again, make another link\.$/u);
    await tab.stopsLink(tab.sheet.links?.[0]?.id ?? "");
    expect([works(session), tab.sheet.links]).toEqual([[], []]);
    allIsWell(session);
  });

  it("the address is nowhere on the device, and in no word that another tab reads", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesLink();
    const [address = "none"] = works(session);
    const secret = address.slice(address.lastIndexOf("/") + 1);
    expect(JSON.stringify([[...session.deviceOf(tab).kept], [...session.deviceOf(tab).large], tab.shown])).not.toContain(secret);
    expect(addresses(tab)).toEqual([address]);
  });

  it("the answer is lost each time: nobody is told that it was or was not made; the list then says that it was, and its address works", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesLink();
    expect(tab.sheet).toMatchObject({ working: "Making the link…", makeWords: null });
    for (const wait of [1_000, 3_000, 0]) {
      session.arrive(onItsWay(session));
      await answered(session, { kind: "none", why: "failed" });
      if (wait > 0) {
        expect(tab.sheet).toMatchObject({ problem: null, news: null });
        await session.pass(wait);
        expect(tab.sheet.working).toBe("No answer yet. Asking again…");
      }
    }
    expect(tab.sheet).toMatchObject({ problem: "No answer came, so nobody can say yet whether the link was made. Press again: it will not be made twice.", news: null, working: null });
    // The list is read behind it, and has the link.
    await answered(session);
    expect(tab.sheet).toMatchObject({ problem: null, news: "Your link is ready." });
    expect(addresses(tab)).toEqual(works(session));
    expect([works(session).length, new Set(makes(session)).size, makes(session).length]).toEqual([1, 1, 3]);
    allIsWell(session);
  });

  it("they press again after no answer, and what was asked first arrives last: there is one link, with one address", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesLink();
    const first = onItsWay(session).asked;
    for (const wait of [1_000, 3_000, 0]) {
      await answered(session, { kind: "none", why: "timeout" });
      if (wait > 0) await session.pass(wait);
    }
    await answered(session);
    expect([works(session), tab.sheet.links, tab.sheet.problem]).toEqual([[], [], SHARE_WORDS.noAnswer.make]);
    await tab.makesLink();
    await answered(session);
    expect(addresses(tab)).toEqual(works(session));
    const before = works(session);
    session.server = handle(session.server, first, "the network", new Date(session.wall).toISOString()).server;
    expect(works(session)).toEqual(before);
    expect(new Set(makes(session)).size).toBe(1);
    allIsWell(session);
  });

  it("it was made, its answer was lost, and it was stopped from another page meanwhile: that is said, and the next press makes another", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesLink();
    for (const wait of [1_000, 3_000, 0]) {
      session.arrive(onItsWay(session));
      await answered(session, { kind: "none", why: "failed" });
      if (wait > 0) await session.pass(wait);
    }
    session.server = { ...session.server, links: session.server.links?.map((link) => ({ ...link, stopped: true })) ?? [] };
    session.answers = true;
    await session.pass(100);
    expect(tab.sheet).toMatchObject({ links: [], problem: SHARE_WORDS.noAnswer.make });
    await tab.makesLink();
    expect(tab.sheet).toMatchObject({ links: [], news: null, problem: "That link was made and has been stopped since. Press again to make another." });
    await tab.makesLink();
    expect(tab.sheet).toMatchObject({ news: "Your link is ready.", problem: null });
    expect([addresses(tab), new Set(makes(session)).size]).toEqual([works(session), 2]);
  });

  it("two presses at once make one, and an answer about another link says nothing of this one", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesLink();
    await tab.makesLink();
    expect(makes(session)).toHaveLength(1);
    const data = { id: "c0000000-0000-4000-8000-000000000001", prefix: "another1", createdAt: "2026-12-24T12:00:00.000Z", expiresAt: "2027-01-23T12:00:00.000Z" };
    await answered(session, { kind: "response", status: 201, isJson: true, json: { data } });
    expect(tab.sheet).toMatchObject({ news: null, links: [] });
    await session.pass(1_000);
    await answered(session);
    expect(addresses(tab)).toEqual(works(session));
  });

  it("with no connection nothing is asked and nothing is claimed; back again, the list is read by itself", async () => {
    const { session, tab } = await sheetOf();
    await tab.page("offline");
    const before = asked(session).length;
    await tab.makesLink();
    expect(tab.sheet).toMatchObject({ problem: "There is no connection. Press again once there is.", working: null, news: null });
    expect(asked(session)).toHaveLength(before);
    await tab.page("online");
    await session.pass(100);
    expect(tab.sheet).toMatchObject({ problem: null, links: [] });
    allIsWell(session);
  });

  it("the sheet opened with no connection says so, offers to read again, and does so", async () => {
    const session = new Session(theServer());
    const tab = await session.open(PLAN);
    await tab.page("offline");
    await tab.opensSheet();
    await session.pass(5_000);
    expect(tab.sheet).toMatchObject({ links: null, problem: "There is no connection, so your links cannot be shown.", againWords: "Read them again", working: null });
    tab.online = true;
    await tab.opensSheet();
    expect(tab.sheet).toMatchObject({ links: [], problem: null, againWords: null });
  });

  it("five links are all it can have: it says so, offers no sixth, and offers one again once another is stopped", async () => {
    const { session, tab } = await sheetOf();
    for (let count = 0; count < PLAN_VIEW_LINK_LIMIT; count += 1) await tab.makesLink();
    expect(works(session)).toHaveLength(5);
    expect(tab.sheet).toMatchObject({ makeWords: null, problem: "5 links to this plan work, and it can have no more. Stop one to make another." });
    await tab.stopsLink(tab.sheet.links?.[4]?.id ?? "");
    expect(tab.sheet).toMatchObject({ makeWords: "Make another link", problem: null });
    expect(addresses(tab)).toEqual(works(session));
  });

  it("two windows: a link stopped in one is gone from the other when they come back to it", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesLink();
    const other = await session.open(PLAN);
    await other.opensSheet();
    await other.stopsLink(other.sheet.links?.[0]?.id ?? "");
    await tab.page("hidden");
    await tab.page("visible");
    await session.settle();
    expect([tab.sheet.links, tab.sheet.news]).toEqual([[], null]);
    allIsWell(session);
  });

  it("changes that are not saved yet are not in it, and the sheet says so until they are", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.change(moved(3));
    expect(tab.sheet.lines).toContain("Your last changes are not saved yet. The link shows them once they are.");
    session.answers = true;
    await session.pass(10_000);
    expect(tab.sheet.lines).toEqual(PLAIN.lines);
    allIsWell(session);
  });
});

describe("who may give one out", () => {
  const secret = "a secret of this browser";

  it("whoever made a plan with no account may, and reads that the link goes on after the plan is saved to one", async () => {
    const session = new Session(theServer({ owner: null, secret }));
    session.deviceAt(0).secrets.set(PLAN, secret);
    const tab = await session.open(PLAN, { person: null });
    await tab.opensSheet();
    await tab.makesLink();
    expect(tab.sheet.lines.at(-1)).toBe("A link works for 30 days, also once you have saved the plan to an account. You can stop it sooner.");
    expect(addresses(tab)).toEqual(works(session));
    expect(asked(session).every(({ auth }) => auth.token === null && auth.claimSecret === secret)).toBe(true);
  });

  it("so may somebody who made it here before they signed in: the browser's secret goes with their token, as it does with the plan", async () => {
    const session = new Session(theServer({ owner: null, secret }));
    session.deviceAt(0).secrets.set(PLAN, secret);
    const tab = await session.open(PLAN, { person: "anna" });
    await tab.opensSheet();
    await tab.makesLink();
    expect([tab.sheet.news, tab.sheet.problem, addresses(tab)]).toEqual(["Your link is ready.", null, works(session)]);
  });

  it("whoever has a plan by its link has no button, and neither has the venue over a client's plan", async () => {
    const byLink = new Session(theServer({ owner: null, secret: "of another browser" }));
    expect((await byLink.open(PLAN, { person: null })).sharing).toEqual({ button: null, sheet: null });
    const venue = new Session(theServer({}, { staff: ["ben"] }));
    const tab = await venue.open(PLAN, { person: "ben" });
    expect(tab.sharing.button).toBeNull();
    await tab.opensSheet();
    await tab.makesLink();
    expect([tab.sharing.sheet, asked(venue)]).toEqual([null, []]);
  });

  it("their sign-in ends while the sheet is open: its links and their addresses go from the page", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesLink();
    session.answers = false;
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    expect(tab.sharing).toMatchObject({ button: null, sheet: { links: null, makeWords: null, lines: [], problem: "Your sign-in has ended. Sign in to share this plan." } });
    expect(tab.sheet.actions.map(({ id }) => id)).toEqual(["sign-in"]);
  });

  it("they sign in again on the same page: the link is there, and its address is not", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesLink();
    session.answers = false;
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    session.answers = true;
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    await session.pass(10_000);
    await tab.opensSheet();
    expect(tab.sheet.links).toMatchObject([{ address: null, stopWords: "Stop this link" }]);
    allIsWell(session);
  });

  it("they sign out before the press has left: nothing is asked in their name", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.change(moved(3));
    tab.plan?.sharing.make();
    await session.signIn(0, { kind: "signed-out" });
    expect(makes(session)).toEqual([]);
  });

  it("their sign-in ends while a link is being made: the answer that comes shows nobody anything", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.change(moved(3));
    await tab.makesLink();
    await session.signIn(0, { kind: "signed-out" });
    await answered(session);
    expect(works(session)).toHaveLength(1);
    expect(JSON.stringify(tab.sharing)).not.toContain("plan-view");
  });

  it("a token that is not taken is asked for afresh once, and then it is said; the plan's line finds out for itself", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesLink();
    await answered(session, refused(401, "SIGN_IN_ENDED"));
    expect(tab.sheet).toMatchObject({ working: "Making the link…", problem: null });
    const states = session.sent("state").length;
    await answered(session, refused(401, "SIGN_IN_ENDED"));
    expect(tab.sheet).toMatchObject({ links: null, problem: "Your sign-in has ended. Sign in to share this plan.", working: null });
    expect(session.sent("state").length).toBe(states + 1);
  });

  it("busy: how long it will be, and the press is still theirs to make", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesLink();
    await answered(session, refused(429, "RATE_LIMITED", { retryAfterSeconds: 40 }));
    expect(tab.sheet).toMatchObject({ problem: "Venviewer is busy. Try again in a minute.", makeWords: "Make a link", working: null });
    await tab.makesLink();
    await answered(session);
    expect([new Set(makes(session)).size, addresses(tab)]).toEqual([1, works(session)]);
  });

  it("a room that the venue does not use now: said, and nothing is made", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesLink();
    await answered(session, refused(409, "PLAN_ROOM_NOT_IN_USE"));
    expect(tab.sheet).toMatchObject({ problem: "The venue is not using this room now, so a plan of it cannot be shared.", links: [] });
  });
});
