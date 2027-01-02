import { describe, expect, it, vi } from "vitest";
import { PLAN_VIEW_LINK_LIMIT } from "@omnitwin/types";
import { addressOf } from "../../core/protocol/share-sheet.js";
import { ADDRESS_WORDS, PAPER_WORDS, SHARE_WORDS } from "../../core/protocol/words.js";
import { annasPlan, documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { handle, type Asked, type ServerPlan, type ServerState } from "../../model/protocol/server.js";
import { Session, type Sending, type Tab } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import type { SharingSheet } from "../../ports/studio-surface.js";
import { allIsWell, isHere, reads } from "./at-the-page.js";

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
    "Anyone with the link can look, not change. They see the room and the plan’s name, “A made-up plan”, as last saved, with changes you make later. No guests, notes, date or running order.",
    "It works for 30 days. You can stop it sooner.",
  ],
  links: [], working: null, news: null, problem: null, makeWords: "Make a link", againWords: null, closeWords: "Close", actions: [],
  paper: { title: PAPER_WORDS.title, line: PAPER_WORDS.holds, working: null, problem: null, file: null, makeWords: "Make a PDF" },
  address: {
    title: "On another device", first: null, line: "This address opens the plan itself, wherever you sign in. Apart from you, only the venue’s own people and Venviewer’s administrators can open it.",
    words: "venue.example/plan/event2", whole: "https://venue.example/plan/event2", copyWords: "Copy the address",
  },
};

describe("a link that only shows the plan", () => {
  it("says before anything is made what whoever has it sees, makes one, gives its address, and stops it", async () => {
    const { session, tab } = await sheetOf();
    expect(tab.sharing).toEqual({ button: "Share", sheet: PLAIN });
    await tab.makesLink();
    const [address] = works(session);
    expect(works(session)).toHaveLength(1);
    expect(tab.sheet).toEqual({
      // They have read what it shows. Now they are to copy it.
      ...PLAIN, lines: [], news: "Your link is ready.", makeWords: "Make another link",
      links: [{
        id: makes(session)[0], address, words: "Made today at 12:00 · works until 23 January", copyWords: "Copy it now. It can’t be shown again after you leave this page.",
        stopWords: "Stop this link", stopAsks: "Stop this link? Whoever has it can no longer open the plan.",
      }],
    });
    await tab.stopsLink(tab.sheet.links?.[0]?.id ?? "");
    expect(works(session)).toEqual([]);
    expect(tab.sheet).toEqual({ ...PLAIN, news: "The link made today at 12:00 is stopped. Nobody can open the plan with it any more." });
    await tab.shutsSheet();
    expect(tab.sharing).toEqual({ button: "Share", sheet: null });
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
    expect(tab.sheet.links).toMatchObject([{ address: null, copyWords: null, stopWords: "Stop this link" }]);
    expect(tab.sheet.links?.[0]?.words).toMatch(/^Made .+ · works until 23 January\. Its address can’t be shown again\. If you need it, make another link\.$/u);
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

  it("a link is not stopped by a press while another is being made: the one that is made keeps its address, and then the stop is asked for", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesLink();
    const first = tab.sheet.links?.[0]?.id ?? "";
    session.answers = false;
    await tab.makesLink();
    const before = asked(session).length;
    await tab.stopsLink(first);
    expect(asked(session)).toHaveLength(before);
    await answered(session);
    expect(addresses(tab)).toEqual(works(session));
    expect(tab.sheet).toMatchObject({ news: "Your link is ready.", problem: null });
    expect(tab.sheet.links).toHaveLength(2);
    session.answers = true;
    await tab.stopsLink(first);
    expect(tab.sheet.links?.map(({ id }) => id)).not.toContain(first);
    expect(tab.sheet.links).toHaveLength(1);
    allIsWell(session);
  });

  it("with no connection nothing is asked and nothing is claimed; back again, the list is read by itself, and the press is said to have made none", async () => {
    const { session, tab } = await sheetOf();
    await tab.page("offline");
    const before = asked(session).length;
    await tab.makesLink();
    expect(tab.sheet).toMatchObject({ problem: "You’re offline. Make the link when you’re back online.", working: null, news: null });
    expect(asked(session)).toHaveLength(before);
    await tab.page("online");
    await session.pass(100);
    expect(tab.sheet).toMatchObject({ problem: "No link was made. Press again to make one.", links: [], makeWords: "Make a link" });
    await tab.makesLink();
    expect(tab.sheet).toMatchObject({ problem: null, news: "Your link is ready." });
    allIsWell(session);
  });

  it("so it is with a stop: back again, the sheet says that the link goes on, or that somebody has stopped it meanwhile", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesLink();
    const link = tab.sheet.links?.[0]?.id ?? "";
    await tab.page("offline");
    await tab.stopsLink(link);
    expect(tab.sheet).toMatchObject({ problem: SHARE_WORDS.offline.stop, news: null });
    await tab.page("online");
    await session.pass(100);
    expect(tab.sheet).toMatchObject({ problem: "The link was not stopped. Press again to stop it.", news: null });
    expect([works(session).length, addresses(tab)]).toEqual([1, works(session)]);
    await tab.page("offline");
    await tab.stopsLink(link);
    session.server = { ...session.server, links: session.server.links?.map((one) => ({ ...one, stopped: true })) ?? [] };
    await tab.page("online");
    await session.pass(100);
    expect(tab.sheet).toMatchObject({ links: [], problem: null, news: "The link made today at 12:00 is stopped. Nobody can open the plan with it any more." });
    allIsWell(session);
  });

  it("an earlier press whose answer was lost is still in question after one with no connection", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesLink();
    for (const wait of [1_000, 3_000, 0]) {
      await answered(session, { kind: "none", why: "timeout" });
      if (wait > 0) await session.pass(wait);
    }
    await answered(session);
    await tab.page("offline");
    await tab.makesLink();
    expect(tab.sheet.problem).toBe(SHARE_WORDS.offline.make);
    session.answers = true;
    await tab.page("online");
    await session.pass(100);
    expect(tab.sheet.problem).toBe(SHARE_WORDS.noAnswer.make);
    await tab.makesLink();
    expect([addresses(tab), new Set(makes(session)).size]).toEqual([works(session), 1]);
  });

  it("an answer that says neither that the link has stopped nor that it has not is taken for none", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesLink();
    session.answers = false;
    await tab.stopsLink(tab.sheet.links?.[0]?.id ?? "");
    await answered(session, { kind: "response", status: 200, isJson: true, json: { data: {} } });
    expect(tab.sheet).toMatchObject({ news: null, problem: null });
    expect(addresses(tab)).toEqual(works(session));
    await session.pass(1_000);
    expect(asked(session).filter(({ does }) => does.what === "stop")).toHaveLength(2);
  });

  it("coming back to a page whose sheet is shut opens nothing and asks for nothing", async () => {
    const { session, tab } = await sheetOf();
    await tab.shutsSheet();
    const before = asked(session).length;
    for (const event of ["hidden", "visible", "offline", "online", "restored"] as const) await tab.page(event);
    await session.pass(1_000);
    expect([tab.sharing, asked(session).length]).toEqual([{ button: "Share", sheet: null }, before]);
  });

  it("the last day is the venue's, by whose clock whoever gets the link reads it too", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesLink();
    await answered(session);
    const link = { id: makes(session)[0], prefix: "abcdefgh", createdAt: "2026-12-24T12:00:00.000Z", expiresAt: "2027-01-23T23:30:00.000Z" };
    for (const [timezone, day] of [["Europe/London", "23 January"], ["Europe/Madrid", "24 January"], ["America/New_York", "23 January"]] as const) {
      await tab.opensSheet();
      await answered(session, { kind: "response", status: 200, isJson: true, json: { data: [{ ...link, timezone }], roomInUse: true } });
      expect(tab.sheet.links?.[0]?.words).toMatch(new RegExp(`works until ${day}$`, "u"));
    }
  });

  it("an address is nowhere in what the page writes to the browser's console, however its request ends", async () => {
    const said: unknown[] = [];
    for (const how of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, how).mockImplementation((...words: unknown[]) => { said.push(...words); });
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesLink();
    const make = asked(session).at(-1)?.does;
    for (const ends of [{ kind: "none", why: "failed" }, refused(500, "INTERNAL"), refused(400, "VALIDATION_ERROR")] as const) {
      await answered(session, ends);
      await session.pass(3_000);
    }
    session.answers = true;
    await session.pass(10_000);
    await tab.makesLink();
    vi.restoreAllMocks();
    expect(works(session)).toHaveLength(1);
    expect(make?.what).toBe("make");
    for (const link of session.server.links ?? []) expect(said.map(String).join(" ")).not.toContain(link.token);
  });

  /** A colleague has saved a newer version, and the page is to be loaded again as soon as it is at rest. */
  async function waitsForAReload(session: Session, tab: Tab): Promise<void> {
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(60_000);
    expect(tab.offers).toContain("reload");
  }

  it("a newer version waits while an address stands on the page, and comes in once the sheet is shut", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesLink();
    // Studio itself has nothing under way.
    await tab.rests(true);
    await waitsForAReload(session, tab);
    expect([tab.reloads, addresses(tab)]).toEqual([0, works(session)]);
    expect(isHere(tab, 9)).toBe(false);
    await tab.shutsSheet();
    expect([tab.reloads, isHere(tab, 9)]).toEqual([0, true]);
  });

  it("nor is it loaded again over a link that is being made, or that nobody can say was made", async () => {
    const { session, tab } = await sheetOf();
    await tab.rests(true);
    session.answers = false;
    await tab.makesLink();
    const make = onItsWay(session);
    session.wire = session.wire.filter((one) => one !== make);
    session.answers = true;
    await waitsForAReload(session, tab);
    expect(tab.reloads).toBe(0);
  });

  it("a sheet with no address on it holds nothing up", async () => {
    const { session, tab } = await sheetOf();
    await tab.rests(true);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(60_000);
    expect([tab.reloads, isHere(tab, 9)]).toEqual([0, true]);
  });

  it("the sheet opened with no connection says so, offers to read again, and does so", async () => {
    const session = new Session(theServer());
    const tab = await session.open(PLAN);
    await tab.page("offline");
    await tab.opensSheet();
    await session.pass(5_000);
    expect(tab.sheet).toMatchObject({ links: null, problem: "You’re offline, so your links can’t be shown.", againWords: "Show my links again", working: null });
    tab.online = true;
    await tab.opensSheet();
    expect(tab.sheet).toMatchObject({ links: [], problem: null, againWords: null });
  });

  it("five links are all it can have: it says so, offers no sixth, and offers one again once another is stopped", async () => {
    const { session, tab } = await sheetOf();
    for (let count = 0; count < PLAN_VIEW_LINK_LIMIT; count += 1) await tab.makesLink();
    expect(works(session)).toHaveLength(5);
    // The fifth was made with this very press, and its address stands there; what is said is that there is no sixth.
    expect(tab.sheet).toMatchObject({ makeWords: null, news: null, problem: "This plan has 5 links, and that is the most it can have. Stop one to make another." });
    await tab.stopsLink(tab.sheet.links?.[4]?.id ?? "");
    expect(tab.sheet).toMatchObject({ makeWords: "Make another link", problem: null });
    expect(addresses(tab)).toEqual(works(session));
  });

  it("a press with no connection, while another window makes the last link there can be: the sheet says why there is no more, and never to press again", async () => {
    const { session, tab } = await sheetOf();
    for (let count = 1; count < PLAN_VIEW_LINK_LIMIT; count += 1) await tab.makesLink();
    const other = await session.open(PLAN);
    await other.opensSheet();
    await tab.page("offline");
    await tab.makesLink();
    expect(tab.sheet).toMatchObject({ problem: "You’re offline. Make the link when you’re back online.", makeWords: "Make another link" });
    await other.makesLink();
    await tab.page("online");
    await session.pass(100);
    const isFull = { makeWords: null, problem: "This plan has 5 links, and that is the most it can have. Stop one to make another." };
    expect([tab.sheet, tab.sheet.links?.length, works(session).length]).toMatchObject([isFull, 5, 5]);
    // A place is free again, and the sheet speaks of the stop alone.
    await tab.stopsLink(tab.sheet.links?.[4]?.id ?? "");
    expect(tab.sheet).toMatchObject({ makeWords: "Make another link", problem: null, news: "The link made today at 12:00 is stopped. Nobody can open the plan with it any more." });
    allIsWell(session);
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

  it("beside a link of the older planner's, whoever made a plan with no account reads that this one ends as they save it to one", async () => {
    const at = "2026-12-20T12:00:00.000Z";
    const session = new Session(theServer({ owner: null, secret }, { links: [{ id: "c0000000-0000-4000-8000-000000000001", planId: PLAN, token: "o".repeat(43), at, until: "2027-01-19T12:00:00.000Z", stopped: false, endsAtTheClaim: true }] }));
    session.deviceAt(0).secrets.set(PLAN, secret);
    const tab = await session.open(PLAN, { person: null });
    await tab.opensSheet();
    expect(tab.sheet.lines).toEqual([...PLAIN.lines.slice(0, 1), "It works for 30 days, even after you save the plan to an account. You can stop it sooner."]);
    await tab.makesLink();
    expect(tab.sheet.links?.map(({ words }) => words)).toEqual([
      expect.stringMatching(/^Made .+ · works until 23 January$/u),
      expect.stringMatching(/^Made .+ · works until 19 January or until you save the plan to an account\. Its address can’t be shown again\. If you need it, make another link\.$/u),
    ]);
    await tab.reopen();
    await tab.opensSheet();
    expect(tab.sheet.links?.[0]?.words).toMatch(/^Made .+ · works until 23 January\. Its address/u);
    // As the sheet said.
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    await tab.reopen();
    await tab.opensSheet();
    expect(tab.sheet.links?.map(({ words }) => words)).toEqual([expect.stringMatching(/works until 23 January\. Its address/u)]);
  });

  it("a plan that nobody has named: a name that it gets later is seen too, and the sheet says so", async () => {
    const { tab } = await sheetOf(theServer({ name: "Untitled Layout" }));
    expect(tab.sheet.lines[0]).toBe("Anyone with the link can look, not change. They see the room and the plan’s name, once it has one, as last saved, with changes you make later. No guests, notes, date or running order.");
  });

  it("whoever made a plan with no account may, and reads that the link goes on after the plan is saved to one", async () => {
    const session = new Session(theServer({ owner: null, secret }));
    session.deviceAt(0).secrets.set(PLAN, secret);
    const tab = await session.open(PLAN, { person: null });
    await tab.opensSheet();
    expect(tab.sheet.lines.at(-1)).toBe("It works for 30 days, even after you save the plan to an account. You can stop it sooner.");
    await tab.makesLink();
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

  it("a plan in no account: by its short address it opens on another device, where the room can be changed and nothing more, and the venue reads its notes, as the sheet says", async () => {
    const server = theServer({ owner: null, secret, code: "k7m2pq", versions: planOf(documentOf(piece(1, { notes: "Nut allergy" }), piece(2))).versions }, { staff: ["ben"], platform: ["dora"], names: { anna: "Anna", ben: "Ben", dora: "Dora" } });
    const session = new Session(server);
    session.deviceAt(0).secrets.set(PLAN, secret);
    const tab = await session.open(PLAN, { person: null });
    await tab.opensSheet();
    expect(tab.sheet.address).toEqual({
      title: "On another device",
      first: "This address is for you. Until you save the plan to an account, anyone who has it can change the room.",
      line: "They don’t see your notes or the event’s details, but the venue does. Only this browser can send the plan or save it to an account.",
      words: "venue.example/plan/k7m2pq", whole: "https://venue.example/plan/k7m2pq", copyWords: "Copy the address",
    });
    const other = await session.open("k7m2pq", { device: 1, person: null });
    expect(other.plan?.about.id).toBe(PLAN);
    expect(session.server.plans[PLAN]?.versions.at(-1)?.revision).toBe(1);
    const reads = (at: Tab): readonly [isThere: boolean | undefined, isHeld: boolean] => [at.plan?.store.read("room")?.includes("Nut allergy"), at.plan?.held.ids().length === 1];
    // Only the browser that made it sends it, or puts it in an account.
    expect([reads(tab), tab.sending.button, tab.offers]).toEqual([[true, false], "Send to The venue", ["to-account"]]);
    expect([reads(other), other.sending.button, other.offers]).toEqual([[false, true], null, []]);
    for (const [device, person] of [[2, "ben"], [3, "dora"]] as const) expect(reads(await session.open("k7m2pq", { device, person }))).toEqual([true, false]);
    await other.change(moved(3));
    await session.pass(10_000);
    expect(session.server.plans[PLAN]?.versions.at(-1)?.revision).toBe(2);
    expect(other.sharing.button).toBeNull();
  });

  it("once it is in an account only its owner and the venue's people can open it by that address, and the sheet says that", async () => {
    const { session, tab } = await sheetOf(theServer({ code: "k7m2pq" }, { staff: ["ben"], platform: ["dora"], names: { anna: "Anna", ben: "Ben", dora: "Dora" } }));
    expect(tab.sheet.address?.line).toBe("This address opens the plan itself, wherever you sign in. Apart from you, only the venue’s own people and Venviewer’s administrators can open it.");
    expect((await session.open("k7m2pq", { device: 1, person: "anna" })).plan?.about.id).toBe(PLAN);
    expect((await session.open("k7m2pq", { device: 2, person: "ben" })).plan?.about.id).toBe(PLAN);
    const stranger = await session.open("k7m2pq", { device: 3, person: "carl" });
    expect([stranger.plan, stranger.outcome?.kind]).toEqual([null, "no-access"]);
    const administrator = await session.open("k7m2pq", { device: 4, person: "dora" });
    expect([administrator.plan?.about.id, administrator.outcome?.kind]).toEqual([PLAN, "plan"]);
  });

  it("a plan that is the venue's own: the address is for its people. One that has no short code goes by its id", () => {
    expect(ADDRESS_WORDS.venues).toBe("This address opens the plan itself, for you and your colleagues, wherever you sign in.");
    const at = (ref: string): string => `http://127.0.0.1:3196/plan/${ref}`;
    expect(addressOf({ id: PLAN, code: "k7m2pq", class: "venue" }, at)).toMatchObject({ line: ADDRESS_WORDS.venues, words: "127.0.0.1:3196/plan/k7m2pq", whole: at("k7m2pq") });
    expect(addressOf({ id: PLAN, code: null, class: "owned" }, at)).toMatchObject({ line: ADDRESS_WORDS.owned, words: `127.0.0.1:3196/plan/${PLAN}` });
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
    // The sheet stood open all the while, and nobody has pressed anything.
    expect(tab.sheet).toMatchObject({ problem: null, makeWords: "Make another link", links: [{ address: null, stopWords: "Stop this link" }] });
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
    expect(session.askedAfresh).toBe(1);
    const states = session.sent("state").length;
    await answered(session, refused(401, "SIGN_IN_ENDED"));
    expect(tab.sheet).toMatchObject({ links: null, problem: "Your sign-in has ended. Sign in to share this plan.", working: null });
    expect(session.sent("state").length).toBe(states + 1);
    // It was a moment's trouble. They come back to the page, and are given the list: their sign-in has not ended.
    session.answers = true;
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(1_000);
    expect(tab.sheet).toMatchObject({ links: [], problem: null, actions: [], makeWords: "Make a link" });
  });

  it("the platform says that it is not theirs to share: the button and every link go, and the sheet opens no more until it says otherwise", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesLink();
    session.answers = false;
    await tab.opensSheet();
    await answered(session, refused(403, "PLAN_NOT_YOURS_TO_SHARE"));
    expect(tab.sharing).toMatchObject({ button: null, sheet: { lines: [], links: null, makeWords: null, againWords: null, problem: "This plan is not yours to share any more." } });
    // Whoever looks again is given what is so by then.
    session.answers = true;
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(1_000);
    expect(tab.sharing).toMatchObject({ button: "Share", sheet: { problem: null, makeWords: "Make another link", links: [{ address: null }] } });
    session.answers = false;
    await tab.opensSheet();
    await answered(session, refused(404, "PLAN_NOT_FOUND"));
    await tab.shutsSheet();
    const before = asked(session).length;
    tab.plan?.sharing.open();
    await session.settle();
    expect([tab.sharing, asked(session).length]).toEqual([{ button: null, sheet: null }, before]);
  });

  it.each([[null, "a few minutes"], [5, "a minute"], [60, "a minute"], [61, "2 minutes"], [1_140, "19 minutes"], [3_300, "55 minutes"], [3_301, "an hour"], [3_600, "an hour"]] as const)("asked too often, %s seconds to go: try again in %s", (seconds, said) => {
    expect(SHARE_WORDS.busy(seconds)).toBe(`That was asked for too often in a short time. Try again in ${said}.`);
  });

  it("busy: how long it will be, and the press is still theirs to make", async () => {
    const { session, tab } = await sheetOf();
    session.answers = false;
    await tab.makesLink();
    await answered(session, refused(429, "RATE_LIMITED", { retryAfterSeconds: 40 }));
    expect(tab.sheet).toMatchObject({ problem: "That was asked for too often in a short time. Try again in a minute.", makeWords: "Make a link", working: null });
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
    // The list says the same, and offers none until the room is back.
    await answered(session, { kind: "response", status: 200, isJson: true, json: { data: [], roomInUse: false } });
    expect(tab.sheet).toMatchObject({ problem: "The venue is not using this room now, so a plan of it cannot be shared.", links: [], makeWords: null });
    session.answers = true;
    await tab.opensSheet();
    expect(tab.sheet).toMatchObject({ problem: null, links: [], makeWords: "Make a link" });
  });

  it("links to a plan of such a room are listed as what they are: there, and opening nothing", async () => {
    const { session, tab } = await sheetOf();
    await tab.makesLink();
    session.answers = false;
    await tab.opensSheet();
    const link = { id: makes(session)[0], prefix: "abcdefgh", createdAt: "2026-12-24T12:00:00.000Z", expiresAt: "2027-01-23T12:00:00.000Z", timezone: "Europe/London" };
    await answered(session, { kind: "response", status: 200, isJson: true, json: { data: [link], roomInUse: false } });
    expect(tab.sheet).toMatchObject({ problem: "The venue is not using this room now. Until it does, your links open nothing, and you cannot make another.", makeWords: null, links: [{ stopWords: "Stop this link" }] });
  });
});
