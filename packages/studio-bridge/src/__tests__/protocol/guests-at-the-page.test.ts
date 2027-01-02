import { PLAN_GUEST_LIMITS, PLAN_GUEST_NOTICE_VERSION, type PlanGuestCard, type PlanGuestSet, type PlanWaitingGuest } from "@omnitwin/types/plan-guests";
import { describe, expect, it } from "vitest";
import { dayAndYear, GUEST_WORDS, RELOAD_WORDS } from "../../core/protocol/words.js";
import { guestTexts, readGuests } from "../../core/records/guest-cards.js";
import { NO_GUESTS, takenAway } from "../../model/protocol/kept-guests.js";
import { annasPlan, moved, piece, PLAN, said } from "../../model/protocol/made-up.js";
import type { ServerGuests, ServerPlan, ServerState } from "../../model/protocol/server.js";
import { Session, type Sending, type Tab } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import { allIsWell, place, reads, revision } from "./at-the-page.js";
import { all, at, EWAN, ISLA, namesOf, NOBODY, RORY, SLOT, waits } from "./guests-at-a-page.js";

// ---------------------------------------------------------------------------
// Guests' names on the page (contract 7): what the person is told and asked,
// what leaves their device and when, who else sees it, and that the plan's own
// line never says more than is so.
// ---------------------------------------------------------------------------

const VENUE = "The venue", WEDDING = "2027-06-24", GOES = dayAndYear("2027-07-24");
const YES: ServerGuests = { ...NO_GUESTS, revision: 3, noticeVersion: PLAN_GUEST_NOTICE_VERSION, changedOn: "2026-12-20" };
const keeps = (set: PlanGuestSet): Readonly<Record<string, ServerGuests>> => ({ [PLAN]: { ...YES, set } });
/** The platform keeps guests, and nobody has any yet, but for what a case says. */
const theServer = (guests: Readonly<Record<string, ServerGuests>> = {}, more: Partial<ServerPlan> = {}, server: Partial<Omit<ServerState, "plans">> = {}): ServerState => annasPlan(more, { staff: ["ben", "cara"], floor: ["cara"], names: { anna: "Anna", ben: "Ben", cara: "Cara" }, guests, ...server });

async function opened(state: ServerState = theServer(), person: string | null = "anna", device = 0): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(state);
  return { session, tab: await session.open(PLAN, { person, device }) };
}
const store = (tab: Tab): NonNullable<Tab["plan"]>["store"] => {
  if (tab.plan === null) throw new Error("no plan is open");
  return tab.plan.store;
};
function here(tab: Tab): PlanGuestSet {
  const set = readGuests({ cards: store(tab).read("cards"), people: store(tab).read("people") }, { slot: SLOT, room: store(tab).read("room"), known: null });
  if (set === "guests-unreadable") throw new Error("cannot be read");
  return set;
}
/** Somebody writes guests down as Studio does: the whole set from now on. */
async function writes(session: Session, tab: Tab, change: (set: PlanGuestSet) => PlanGuestSet, beside: { readonly tableNames?: boolean; readonly apart?: boolean } = {}): Promise<void> {
  const to = store(tab), text = guestTexts(change(here(tab)), { cards: to.read("cards"), people: to.read("people") }, { slot: SLOT, room: to.read("room"), known: null }, { eventDate: null, now: Date.parse(session.now()) });
  if (text === "guests-unreadable") throw new Error("cannot be read");
  const more = (kept: string | null, fields: object): string => JSON.stringify({ ...(kept === null ? { version: 1, planId: SLOT, revision: 1, eventDate: null, updatedAt: session.now(), waiting: [] } : JSON.parse(kept) as object), ...fields });
  const cards = beside.tableNames === true ? more(text.cards, { tableNames: [{ tableId: ISLA.tableId, name: "The Reids" }] }) : text.cards;
  const people = beside.apart === true ? more(text.people, { apart: [["Isla Munro", "Rory Baird"]] }) : text.people;
  to.transaction("seating", (tx) => {
    tx.write("cards", cards);
    if (people !== null) tx.write("people", people);
    else if (to.read("people") !== null) tx.remove("people");
  });
  await session.settle();
}
const adds = (session: Session, tab: Tab, ...cards: readonly PlanGuestCard[]): Promise<void> => writes(session, tab, (set) => all([...set.cards.filter(({ seatId }) => !cards.some((card) => card.seatId === seatId)), ...cards], set.waiting));
async function uses(session: Session, tab: Tab, what: "keep" | "remove-all"): Promise<void> {
  tab.plan?.guests.use(what);
  await session.settle();
}
/** The quiet after a change, and what is sent after it. */
const quiet = (session: Session): Promise<void> => session.pass(6_000);
const names = (tab: Tab): readonly string[] => namesOf(here(tab));
const there = (session: Session): readonly string[] => namesOf(session.server.guests?.[PLAN]?.set ?? NOBODY);
const wentOut = (session: Session): number => session.asked.filter(({ what }) => what === "guests").length;
const erased = (session: Session, name: string): void => { session.act({ type: "erasure", planId: PLAN, name }); };
const standing = (tab: Tab): readonly string[] => tab.status?.deviceOnly ?? [];
const ONLY_HERE = "Guest names stay on this device";
/** The guests, or the question how they stand. */
function onItsWay(session: Session): Sending {
  const one = session.wire.find((sending) => ["guests", "load"].includes(sending.asked.what) && !sending.alone);
  if (one === undefined) throw new Error("no guests are on their way");
  return one;
}
const refusal = (status: number, code: string): NetworkAnswer => ({ kind: "response", status, isJson: true, json: { error: "No.", code } });

describe("before anybody has said that they are kept with the plan", () => {
  it("a platform that keeps none leaves everything as it was, and nothing is sent", async () => {
    const { session, tab } = await opened(annasPlan());
    await adds(session, tab, ISLA);
    await quiet(session);
    expect([tab.guests, reads(tab), standing(tab), wentOut(session)]).toEqual([null, "Saved", [ONLY_HERE], 0]);
    await uses(session, tab, "keep");
    await quiet(session);
    expect([tab.guests, wentOut(session)]).toEqual([null, 0]);
    allIsWell(session);
  });

  it("an empty plan says nothing of guests, and with the first of them where they are, and offers to keep them", async () => {
    const { session, tab } = await opened();
    expect(tab.guests).toEqual({ where: "device", canWrite: true, line: null, detail: null, taken: null, moved: [], until: null, offer: null, remove: null, day: null, dayTold: null, gone: 0 });
    await adds(session, tab, ISLA);
    await session.pass(600_000);
    expect([tab.guests?.where, tab.guests?.line, tab.guests?.offer?.label, tab.guests?.remove]).toEqual(["device", "Only on this device.", "Keep them with the plan", null]);
    // Ten minutes later nothing has left, and the plan is saved and says what is not in it.
    expect([wentOut(session), there(session), reads(tab), standing(tab)]).toEqual([0, [], "Saved", [ONLY_HERE]]);
    allIsWell(session);
  });

  it("the notice says who sees them and until when, by the plan's own date or without one", async () => {
    const { session, tab } = await opened();
    await adds(session, tab, ISLA);
    const until = (): string | undefined => tab.guests?.offer?.notice.lines.find(({ lead }) => lead === GUEST_WORDS.notice.when)?.text;
    const who = (of: Tab): string | undefined => of.guests?.offer?.notice.lines.find(({ lead }) => lead === GUEST_WORDS.notice.who)?.text;
    expect([who(tab), until()]).toEqual([GUEST_WORDS.notice.seenByOwner(VENUE), GUEST_WORDS.notice.untilNone]);
    await tab.change(said({ date: WEDDING }));
    await quiet(session);
    expect(until()).toBe(GUEST_WORDS.notice.untilSome);
    const bens = await session.open(PLAN, { device: 1, person: "ben" });
    await adds(session, bens, RORY);
    // The platform knows the day by now, and has said which it is.
    expect([who(bens), bens.guests?.offer?.notice.lines.find(({ lead }) => lead === GUEST_WORDS.notice.when)?.text]).toEqual([GUEST_WORDS.notice.seenByClient, GUEST_WORDS.notice.untilAfter(GOES)]);
  });

  it("somebody with no account is offered nothing, and neither is a reader by a link", async () => {
    const { session, tab } = await opened(theServer({}, { owner: null, secret: "the maker's" }), null);
    await adds(session, tab, ISLA).catch(() => undefined);
    expect([tab.guests, wentOut(session)]).toEqual([null, 0]);
  });
});

describe("after the yes", () => {
  it("they are saved, the plan says so only then, and the line says who sees them and until when", async () => {
    const { session, tab } = await opened(theServer({}, {}));
    await tab.change(said({ date: WEDDING }));
    await quiet(session);
    await adds(session, tab, ISLA);
    session.answers = false;
    await uses(session, tab, "keep");
    await quiet(session);
    expect([reads(tab), wentOut(session), tab.guests?.offer]).toEqual(["Saving", 1, null]);
    session.answers = true;
    await session.settle();
    expect([reads(tab), there(session), tab.guests?.where, tab.guests?.line]).toEqual(["Saved", ["Isla Munro 1"], "plan", `You and The venue can see them. They are removed on ${GOES}.`]);
    expect(standing(tab)).toEqual([]);
    // From now on each goes by itself.
    await adds(session, tab, RORY);
    expect(reads(tab)).toBe("Saving");
    await quiet(session);
    expect([reads(tab), there(session)]).toEqual(["Saved", ["Isla Munro 1", "Rory Baird 2"]]);
    allIsWell(session);
  });

  it("what no plan takes along stays, and is said to", async () => {
    const { session, tab } = await opened(theServer(keeps(NOBODY)));
    await writes(session, tab, () => all([ISLA]), { tableNames: true, apart: true });
    await uses(session, tab, "keep");
    await quiet(session);
    expect([reads(tab), standing(tab)]).toEqual(["Saved", ["Names of tables and notes of who sits apart stay on this device"]]);
  });

  it("another device has them, and a colleague at the venue, and nobody else does", async () => {
    const { session, tab } = await opened(theServer(keeps(all([ISLA], [waits(1, "Flora Reid")]))));
    const bens = await session.open(PLAN, { device: 1, person: "ben" }), caras = await session.open(PLAN, { device: 2, person: "cara" });
    expect([names(tab), names(bens), names(caras)]).toEqual([["Flora Reid waits", "Isla Munro 1"], ["Flora Reid waits", "Isla Munro 1"], []]);
    expect([bens.guests?.line, caras.guests]).toEqual([
      expect.stringContaining("The client and your office can see them."),
      { where: "seats", canWrite: false, line: "1 seat is taken. Only the plan’s owner and the venue’s office see by whom.", detail: null, taken: [{ tableId: ISLA.tableId, seatId: ISLA.seatId }], moved: [], until: null, offer: null, remove: null, day: null, dayTold: null, gone: 0 },
    ]);
    // Whoever sets out the room writes one down all the same: it stays with them, and nothing is asked of them.
    await adds(session, caras, RORY);
    await uses(session, caras, "keep");
    await quiet(session);
    expect([there(session), wentOut(session), reads(caras), standing(caras)]).toEqual([["Flora Reid waits", "Isla Munro 1"], 0, "Saved", [ONLY_HERE]]);
  });

  it("two people give one seat away: the first saved has it, the other guest waits, and both are told", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    const bens = await session.open(PLAN, { device: 1, person: "ben" });
    await bens.page("offline");
    await adds(session, bens, EWAN);
    await quiet(session);
    expect(reads(bens)).toBe(`Offline: kept on this device | ${GUEST_WORDS.stopped.offline}`);
    await adds(session, tab, ISLA);
    await quiet(session);
    await bens.page("online");
    await quiet(session);
    expect([there(session), names(bens), bens.guests?.moved, reads(bens)]).toEqual([
      ["Ewan Reid waits", "Isla Munro 1", "Rory Baird 2"], ["Ewan Reid waits", "Isla Munro 1", "Rory Baird 2"], ["Isla Munro had been given the seat of Ewan Reid, who is now among the guests without a seat."], "Saved",
    ]);
    await session.pass(61_000);
    expect(names(tab)).toEqual(names(bens));
  });

  it("no answer comes: after the third time it is said, a press asks again, and it goes by itself once one does", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    await adds(session, tab, ISLA);
    session.answers = false;
    for (let times = 0; times < 3; times += 1) {
      await session.pass(6_000);
      session.lose(onItsWay(session), "failed");
      await session.settle();
      if (times < 2) expect(reads(tab)).toBe("Saving");
    }
    expect([reads(tab), tab.guests?.detail, tab.offers]).toEqual([`Offline: kept on this device | ${GUEST_WORDS.stopped["no-answer"]}`, GUEST_WORDS.stopped["no-answer"], ["retry"]]);
    session.answers = true;
    await tab.press("retry");
    await quiet(session);
    expect([reads(tab), there(session), tab.offers, place(session)]).toEqual(["Saved", ["Isla Munro 1", "Rory Baird 2"], [], 0]);
  });

  it("one that is refused says so and is not sent again, and the next change goes", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    await adds(session, tab, ISLA);
    session.answers = false;
    await session.pass(6_000);
    session.answer(onItsWay(session), refusal(422, "GUESTS_INVALID"));
    await session.settle();
    session.answers = true;
    await session.pass(600_000);
    expect([reads(tab), wentOut(session), names(tab)]).toEqual([`Guests’ names not saved | ${GUEST_WORDS.stopped.refused}`, 1, ["Isla Munro 1", "Rory Baird 2"]]);
    // The plan itself goes on being saved.
    await tab.change(moved(4));
    await quiet(session);
    expect(place(session)).toBe(4);
    await adds(session, tab, at(3, "Flora Reid"));
    await quiet(session);
    expect([reads(tab), there(session)]).toEqual(["Saved", ["Flora Reid 3", "Isla Munro 1", "Rory Baird 2"]]);
  });
});

describe("what stands in the way", () => {
  it("words of another version: they stay here, the page asks for the reload, and after it somebody has to say yes to the new ones", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    await adds(session, tab, ISLA);
    session.answers = false;
    await session.pass(6_000);
    session.answer(onItsWay(session), { kind: "response", status: 422, isJson: true, json: { error: "No.", code: "NOTICE_NEEDED", details: { noticeVersion: "2028-01-01" } } });
    session.answers = true;
    await session.settle();
    await session.pass(300_000);
    expect([reads(tab), tab.offers, wentOut(session), names(tab)]).toEqual([`Guests’ names not saved | ${GUEST_WORDS.stopped["out-of-date"]}`, ["reload"], 1, ["Isla Munro 1", "Rory Baird 2"]]);
  });

  it("keeping them is closed after the yes: what is written stays here and says so, and it goes once it is open again", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    session.server = { ...session.server, guestsClosed: true };
    await adds(session, tab, ISLA);
    await quiet(session);
    expect([reads(tab), tab.guests?.detail, names(tab)]).toEqual([`Guests’ names not saved | ${GUEST_WORDS.stopped.closed}`, GUEST_WORDS.stopped.closed, ["Isla Munro 1", "Rory Baird 2"]]);
    await tab.change(moved(4));
    await quiet(session);
    expect(place(session)).toBe(4);
    const { guestsClosed: _closed, ...server } = session.server;
    session.server = server;
    await session.pass(61_000);
    await quiet(session);
    expect([reads(tab), there(session)]).toEqual(["Saved", ["Isla Munro 1", "Rory Baird 2"]]);
  });

  it("more than a plan keeps: it says how many it does, and with fewer they go", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    const bens = await session.open(PLAN, { device: 1, person: "ben" }), half = PLAN_GUEST_LIMITS.waiting / 2;
    const many = (from: number, count: number): readonly PlanWaitingGuest[] => Array.from({ length: count }, (_, n) => waits(from + n, `Guest ${String(from + n)}`));
    await writes(session, bens, (set) => all(set.cards, many(1, half)));
    await quiet(session);
    // Each of them has fewer than it keeps, and both together have one more.
    await writes(session, tab, (set) => all(set.cards, many(half + 1, half + 1)));
    await quiet(session);
    expect([reads(tab), there(session).length]).toEqual([`Guests’ names not saved | ${GUEST_WORDS.stopped["too-many"]}`, half + 1]);
    await writes(session, tab, (set) => all(set.cards, set.waiting.slice(1)));
    await quiet(session);
    expect([reads(tab), there(session).length]).toEqual(["Saved", PLAN_GUEST_LIMITS.waiting + 1]);
  });

  it("no space is left to write down what came from the plan: it says so, and a press looks again", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    const bens = await session.open(PLAN, { device: 1, person: "ben" });
    session.deviceOf(tab).room = 0;
    await adds(session, bens, ISLA);
    await quiet(session);
    await session.pass(61_000);
    expect([names(tab), tab.guests?.detail, tab.offers]).toEqual([["Rory Baird 2"], GUEST_WORDS.stopped["no-room"], ["retry"]]);
    session.deviceOf(tab).room = null;
    await tab.press("retry");
    await quiet(session);
    expect([names(tab), tab.guests?.detail, reads(tab)]).toEqual([["Isla Munro 1", "Rory Baird 2"], null, "Saved"]);
  });

  it("names that a later planner wrote here in a shape this page does not know: nothing is written over them, and nothing goes", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    const later = JSON.stringify({ version: 9, people: "in another shape" });
    store(tab).write("cards", later);
    await session.settle();
    session.server = { ...session.server, guests: keeps(all([RORY, ISLA])) };
    await session.pass(300_000);
    expect([store(tab).read("cards"), tab.guests?.detail, wentOut(session)]).toEqual([later, GUEST_WORDS.stopped.unreadable, 0]);
    expect(there(session)).toEqual(["Isla Munro 1", "Rory Baird 2"]);
  });
});

describe("beside another tab, and on a device that keeps nothing", () => {
  it("the tab that does not save says what stands in the way of the one that does", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY])))), beside = await session.open(PLAN);
    await adds(session, beside, ISLA);
    expect([names(tab), reads(beside)]).toEqual([["Isla Munro 1", "Rory Baird 2"], "Saving"]);
    session.answers = false;
    await session.pass(6_000);
    session.answer(onItsWay(session), refusal(422, "GUESTS_INVALID"));
    await session.settle();
    const refused = `Guests’ names not saved | ${GUEST_WORDS.stopped.refused}`;
    expect([reads(tab), reads(beside)]).toEqual([refused, refused]);
    // What is taken out in the one goes from the other, and with the next save nothing stands in the way of either.
    session.answers = true;
    await writes(session, beside, (set) => all(set.cards.filter(({ guestName }) => guestName !== "Isla Munro")));
    await adds(session, beside, EWAN);
    await quiet(session);
    expect([reads(tab), reads(beside), there(session)]).toEqual(["Saved", "Saved", ["Ewan Reid 1", "Rory Baird 2"]]);
  });

  it("names that only this tab has are asked about before it is left, and not once they are on the platform", async () => {
    const session = new Session(theServer(keeps(all([RORY]))));
    session.deviceAt(0).full = true;
    const tab = await session.open(PLAN);
    await quiet(session);
    expect([tab.status?.keptOn, names(tab), tab.asksBeforeLeaving]).toEqual(["tab", ["Rory Baird 2"], false]);
    await adds(session, tab, ISLA);
    expect([tab.asksBeforeLeaving, reads(tab)]).toEqual([true, "Saving"]);
    await quiet(session);
    expect([tab.asksBeforeLeaving, reads(tab), there(session)]).toEqual([false, "Saved", ["Isla Munro 1", "Rory Baird 2"]]);
  });
});

describe("a page that the browser had put aside", () => {
  it("asks again for what it was asking then, and saves who was written down: no answer comes to a question of before", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    await adds(session, tab, ISLA);
    session.answers = false;
    await session.pass(6_000);
    // The answer to the save is lost, and what the plan has is asked for: that is on its way as the page is put aside.
    session.lose(onItsWay(session), "timeout");
    await session.settle();
    await session.pass(2_000);
    expect(session.wire.filter(({ alone }) => !alone).map(({ asked }) => asked.what)).toEqual(["load"]);
    await tab.page("restored");
    session.answers = true;
    await session.pass(60_000);
    expect([reads(tab), there(session)]).toEqual(["Saved", ["Isla Munro 1", "Rory Baird 2"]]);
    allIsWell(session);
  });
});

describe("a page that is put away", () => {
  const ALL = ["Isla Munro 1", "Rory Baird 2"];

  it("has saved whoever was written down a moment before, and whoever is written down only as it goes", async () => {
    const before = await opened(theServer(keeps(all([RORY]))));
    await adds(before.session, before.tab, ISLA);
    await before.tab.page("hidden");
    expect([there(before.session), before.tab.status?.state]).toEqual([ALL, "saved"]);
    // The editor of the name cards writes a half-typed name down as it hears that the page goes, and that may be after this has heard it.
    const after = await opened(theServer(keeps(all([RORY]))));
    await after.tab.page("hidden");
    await adds(after.session, after.tab, ISLA);
    expect(there(after.session)).toEqual(ALL);
  });

  it("saves whoever was written down with no connection as soon as there is one, and lets another tab save after that", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    await tab.page("offline");
    await adds(session, tab, ISLA);
    await tab.page("hidden");
    await session.pass(600_000);
    expect(there(session)).toEqual(["Rory Baird 2"]);
    await tab.page("online");
    await quiet(session);
    expect(there(session)).toEqual(ALL);
    const beside = await session.open(PLAN);
    await adds(session, beside, EWAN);
    await quiet(session);
    expect(there(session)).toEqual(["Ewan Reid 1", "Rory Baird 2"]);
  });
});

describe("written down before somebody signed in", () => {
  const ANNA = { kind: "signed-in", personId: "anna" } as const;
  async function signsIn(guests: Readonly<Record<string, ServerGuests>> = {}): Promise<{ readonly session: Session; readonly tab: Tab }> {
    const session = new Session(theServer(guests, { owner: null, secret: "the maker's" })), made = await session.open(PLAN, { person: null });
    await adds(session, made, ISLA, RORY);
    await quiet(session);
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    made.close();
    await session.signIn(0, ANNA);
    const tab = await session.open(PLAN);
    await quiet(session);
    return { session, tab };
  }

  it("they come when they are asked for, beside whoever is here by then: nobody is lost, and nobody is kept with the plan unasked", async () => {
    const { session, tab } = await signsIn(keeps(all([EWAN])));
    expect([names(tab), tab.offers]).toEqual([["Ewan Reid 1"], ["bring-along"]]);
    await adds(session, tab, at(3, "Flora Reid"));
    await quiet(session);
    await tab.press("bring-along");
    await quiet(session);
    // The seat is whoever's had it here first.
    expect([names(tab), tab.offers]).toEqual([["Ewan Reid 1", "Flora Reid 3", "Isla Munro waits", "Rory Baird 2"], []]);
    expect([there(session), tab.guests?.offer?.label]).toEqual([["Ewan Reid 1", "Flora Reid 3"], "Keep them with the plan"]);
    await uses(session, tab, "keep");
    await quiet(session);
    expect([there(session), reads(tab)]).toEqual([names(tab), "Saved"]);
    allIsWell(session);
  });

  it("they go on being named and offered where the press could not be carried out", async () => {
    const { session, tab } = await signsIn(keeps(all([EWAN])));
    session.deviceOf(tab).room = 0;
    await tab.press("bring-along");
    await quiet(session);
    session.deviceOf(tab).room = null;
    await tab.reopen();
    await quiet(session);
    expect([names(tab), tab.offers, standing(tab)]).toEqual([["Ewan Reid 1"], ["bring-along"], ["This device holds work on this plan from when nobody was signed in"]]);
    await tab.press("bring-along");
    await quiet(session);
    expect(names(tab)).toEqual(["Ewan Reid 1", "Isla Munro waits", "Rory Baird 2"]);
  });

  it("and who is here already, by the same names, is not named to them again", async () => {
    const { tab } = await signsIn(keeps(all([at(4, "Isla Munro"), RORY])));
    expect([tab.offers, standing(tab)]).toEqual([[], []]);
  });
});

describe("whoever may no longer see them", () => {
  it("has none of them on this device once the platform has said so, and keeps whoever was never with the plan", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))), "ben");
    session.answers = false;
    await adds(session, tab, ISLA);
    session.server = { ...session.server, staff: ["cara"] };
    session.answers = true;
    await session.pass(61_000);
    await quiet(session);
    expect([names(tab), tab.guests]).toEqual([["Isla Munro 1"], null]);
    expect([...session.deviceOf(tab).kept.values()].join("\n")).not.toContain("Rory");
  });

  it("is told of names that only this device has, where the others are seats to them, and can take them out", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))), "ben");
    await tab.page("offline");
    await adds(session, tab, ISLA);
    session.server = { ...session.server, floor: ["ben", "cara"] };
    await tab.page("online");
    await tab.reopen();
    await quiet(session);
    expect([tab.guests?.where, tab.guests?.line, tab.guests?.remove?.label, tab.guests?.canWrite]).toEqual(["seats", `${GUEST_WORDS.seats(1)} ${GUEST_WORDS.stillHere}`, GUEST_WORDS.removeHere.label, false]);
    expect(tab.plan?.guests.use("remove-all")).toBe(GUEST_WORDS.removed.here);
    await quiet(session);
    expect([names(tab), there(session), tab.guests?.line, tab.guests?.remove]).toEqual([[], ["Rory Baird 2"], GUEST_WORDS.seats(1), null]);
  });

  it("leaves a page that only the tab had records for, as they sign out, where all of its guests are with the plan", async () => {
    const session = new Session(theServer(keeps(all([RORY]))));
    session.deviceAt(0).full = true;
    const tab = await session.open(PLAN);
    await adds(session, tab, ISLA);
    await quiet(session);
    expect([tab.status?.keptOn, there(session)]).toEqual(["tab", ["Isla Munro 1", "Rory Baird 2"]]);
    await session.signIn(0, { kind: "signed-out" });
    await quiet(session);
    expect([tab.reloads, tab.plan === null ? [] : names(tab)]).toEqual([1, []]);
  });
});

describe("what is said of them", () => {
  const until = (tab: Tab): string | undefined => tab.guests?.offer?.notice.lines.find(({ lead }) => lead === GUEST_WORDS.notice.when)?.text;

  it("until when, before the yes: the day where the event has one, in the plan or in the venue's diary, and the rule where every change would move it", async () => {
    const none = await opened(theServer(keeps(all([RORY]))), "ben");
    await adds(none.session, none.tab, ISLA);
    expect(until(none.tab)).toBeUndefined();
    const fresh = await opened(theServer({ [PLAN]: { ...YES, set: all([RORY]), noticeVersion: "an earlier one" } }));
    await adds(fresh.session, fresh.tab, ISLA);
    expect(until(fresh.tab)).toBe(GUEST_WORDS.notice.untilNone);
    const booked = await opened(theServer({ [PLAN]: { ...YES, set: all([RORY]), noticeVersion: "an earlier one" } }, {}, { diaryDays: { [PLAN]: WEDDING } }));
    await adds(booked.session, booked.tab, ISLA);
    expect(until(booked.tab)).toBe(GUEST_WORDS.notice.untilAfter(GOES));
  });

  it("the day by the venue's diary, and not by an earlier date that the plan has of itself", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY])), {}, { diaryDays: { [PLAN]: WEDDING } }));
    await tab.change(said({ date: "2026-11-02" }));
    await session.pass(600_000);
    await tab.reopen();
    await session.pass(600_000);
    expect([names(tab), tab.guests?.until, tab.guests?.line, tab.guests?.detail]).toEqual([["Rory Baird 2"], "2027-07-24", `You and The venue can see them. They are removed on ${GOES}.`, null]);
    expect(session.asked.filter(({ what }) => what === "load").length).toBeLessThan(6);
  });

  it("that none of them are with the plan yet, from the yes until the first of them is saved", async () => {
    const { session, tab } = await opened(theServer());
    await adds(session, tab, ISLA);
    await quiet(session);
    session.answers = false;
    await uses(session, tab, "keep");
    expect([there(session), tab.guests?.line, tab.guests?.where]).toEqual([[], GUEST_WORDS.noneYet, "plan"]);
    session.answers = true;
    await session.settle();
    expect([there(session), tab.guests?.line === GUEST_WORDS.noneYet]).toEqual([["Isla Munro 1"], false]);
  });

  it("that the last changes are not with the plan yet, while the plan itself waits for somebody to choose", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(3) });
    await tab.change(moved(1, 2));
    await quiet(session);
    expect(tab.status?.state).toBe("changed-elsewhere");
    await adds(session, tab, ISLA);
    await quiet(session);
    expect([tab.guests?.line, there(session)]).toEqual([GUEST_WORDS.notAllYet, ["Rory Baird 2"]]);
  });

  it("where nobody here has said yes: what was changed of the plan's guests is here alone, apart from who is here alone", async () => {
    const { session, tab } = await opened(theServer({ [PLAN]: { ...YES, set: all([ISLA, RORY]), noticeVersion: "an earlier one" } }));
    await adds(session, tab, at(2, "Rory Baird", { diet: "vegan" }));
    await quiet(session);
    expect([tab.guests?.line, there(session)]).toEqual([GUEST_WORDS.changes, ["Isla Munro 1", "Rory Baird 2"]]);
    await adds(session, tab, at(3, "Flora Reid"));
    expect(tab.guests?.line).toBe(GUEST_WORDS.someAndChanges);
    await adds(session, tab, RORY);
    expect(tab.guests?.line).toBe(GUEST_WORDS.some);
  });

  it("who was taken out here and stays, because somebody else was changing their card", async () => {
    const { session, tab } = await opened(theServer(keeps(all([ISLA, RORY]))));
    const bens = await session.open(PLAN, { device: 1, person: "ben" });
    await adds(session, bens, at(2, "Rory Baird", { diet: "vegan" }));
    await quiet(session);
    await writes(session, tab, (set) => all(set.cards.filter(({ guestName }) => guestName !== "Rory Baird")));
    await quiet(session);
    expect([names(tab), tab.guests?.moved]).toEqual([["Isla Munro 1", "Rory Baird 2"], [GUEST_WORDS.stayed("Rory Baird")]]);
  });

  it("after everybody was taken out: where they are by then, and that nobody was where the device takes nothing", async () => {
    const online = await opened(theServer(keeps(all([RORY]))));
    expect(online.tab.plan?.guests.use("remove-all")).toBe(GUEST_WORDS.removed.going);
    const offline = await opened(theServer(keeps(all([RORY]))));
    await offline.tab.page("offline");
    expect([offline.tab.plan?.guests.use("remove-all"), offline.tab.guests?.line]).toEqual([GUEST_WORDS.removed.offline, GUEST_WORDS.stillThere]);
    const full = await opened(theServer(keeps(all([RORY]))));
    full.session.deviceOf(full.tab).room = 0;
    expect([full.tab.plan?.guests.use("remove-all"), names(full.tab), there(full.session)]).toEqual([GUEST_WORDS.removed.notHere, ["Rory Baird 2"], ["Rory Baird 2"]]);
    // A press that is not offered has nothing to say.
    expect(offline.tab.plan?.guests.use("remove-all")).toBeNull();
  });

  it("to somebody whose guests another person took out, that some of them were", async () => {
    const { session, tab } = await opened(theServer(keeps(all([ISLA, RORY])))), bens = await session.open(PLAN, { device: 1, person: "ben" });
    await uses(session, bens, "remove-all");
    await session.pass(61_000);
    expect([names(tab), tab.guests?.detail, tab.guests?.gone]).toEqual([[], GUEST_WORDS.takenOff, 1]);
  });
});

describe("while a newer version of the plan waits for a reload", () => {
  /** Anna has been at work here, and then the venue moves a table: her page is not loaded again under her hands. */
  async function left(): Promise<{ readonly session: Session; readonly tab: Tab }> {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    await tab.change(moved(1, 2));
    await quiet(session);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(3) });
    await session.pass(61_000);
    expect(reads(tab)).toBe("Saved | A newer version is ready. Reload to open it.");
    return { session, tab };
  }

  it("the guests that are written down meanwhile are saved all the same", async () => {
    const { session, tab } = await left();
    await adds(session, tab, ISLA);
    await quiet(session);
    expect([there(session), reads(tab), tab.guests?.detail]).toEqual([["Isla Munro 1", "Rory Baird 2"], "Saved | A newer version is ready. Reload to open it.", null]);
    allIsWell(session);
  });

  it("is the same where it waits because words were taken out for privacy: the platform has answered, and it is the reload that is asked for", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    await tab.change(moved(1, 2));
    await quiet(session);
    erased(session, "Mary Smith");
    await tab.change(moved(1, 3));
    await session.pass(61_000);
    expect(reads(tab)).toBe(`Saved | ${RELOAD_WORDS.removed}`);
    const bens = await session.open(PLAN, { device: 1, person: "ben" });
    await writes(session, bens, (set) => all(set.cards, [waits(1, "Flora Reid")]));
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(3) });
    await session.pass(61_000);
    await adds(session, tab, ISLA);
    await session.pass(180_000);
    expect([tab.guests?.detail, tab.offers, there(session)]).toEqual([GUEST_WORDS.stopped.behind, ["reload"], ["Flora Reid waits", "Rory Baird 2"]]);
    await tab.press("reload");
    await quiet(session);
    expect([there(session), tab.status?.state, tab.guests?.detail]).toEqual([["Flora Reid waits", "Isla Munro 1", "Rory Baird 2"], "saved", null]);
    allIsWell(session);
  });

  it("where others have written guests down too, it is said that these are not saved yet, and with the reload everybody is there", async () => {
    const { session, tab } = await left();
    const bens = await session.open(PLAN, { device: 1, person: "ben" });
    await writes(session, bens, (set) => all(set.cards, [waits(1, "Flora Reid")]));
    await quiet(session);
    await adds(session, tab, ISLA);
    await quiet(session);
    const asked = session.asked.length;
    expect([there(session), names(tab), reads(tab), tab.offers, tab.guests?.detail]).toEqual([
      ["Flora Reid waits", "Rory Baird 2"], ["Isla Munro 1", "Rory Baird 2"], `Guests’ names not saved | ${GUEST_WORDS.stopped.behind}`, ["reload"], GUEST_WORDS.stopped.behind,
    ]);
    // It is not asked for over and over meanwhile: once a minute how the plan stands, as ever.
    await session.pass(300_000);
    expect(session.asked.slice(asked).filter(({ what }) => what === "guests" || what === "load")).toEqual([]);
    void tab.plan?.choose("reload");
    await session.settle();
    await quiet(session);
    expect([there(session), names(tab), tab.status?.words, tab.guests?.detail]).toEqual([["Flora Reid waits", "Isla Munro 1", "Rory Baird 2"], ["Flora Reid waits", "Isla Munro 1", "Rory Baird 2"], "Saved", null]);
    allIsWell(session);
  });
});

describe("what can be done with a plan that has guests in it", () => {
  /** Anna's last change is not in the plan as the venue has it. */
  async function changedSinceItWent(guests: Readonly<Record<string, ServerGuests>>, card: PlanGuestCard | null): Promise<Tab> {
    const { session, tab } = await opened(theServer(guests));
    if (card !== null) await adds(session, tab, card);
    await quiet(session);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await tab.change(moved(4));
    await session.pass(61_000);
    expect(tab.status?.state).toBe("changed-elsewhere");
    return tab;
  }

  it("is the same wherever they are kept: a new plan of its room would be without them, and is not offered", async () => {
    const without = await changedSinceItWent({}, null);
    expect(without.offers).toEqual(["withdraw-and-keep", "show-sent-plan", "keep-as-new-plan"]);
    const onlyHere = await changedSinceItWent({}, ISLA), withThePlan = await changedSinceItWent(keeps(all([RORY])), ISLA);
    expect([onlyHere.guests?.where, withThePlan.guests?.where]).toEqual(["device", "plan"]);
    expect([onlyHere.offers, withThePlan.offers]).toEqual([["withdraw-and-keep", "show-sent-plan"], ["withdraw-and-keep", "show-sent-plan"]]);
  });
});

describe("while the venue has the plan", () => {
  it("its room stands still, and its guests are still written down and saved", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY])), { review: "submitted", sentAt: "2026-12-23T12:00:00.000Z" }));
    expect(tab.status?.readOnly?.reason).toBe("sent");
    const was = revision(session);
    expect(() => { store(tab).write("room", "{}"); }).toThrow();
    expect(tab.guests?.canWrite).toBe(true);
    await adds(session, tab, ISLA);
    expect(tab.status?.detail).toContain(GUEST_WORDS.saving);
    await quiet(session);
    expect([there(session), tab.status?.state, tab.status?.detail?.includes(GUEST_WORDS.saving) ?? false, revision(session)]).toEqual([["Isla Munro 1", "Rory Baird 2"], "view-only", false, was]);
  });

  it("where none are kept with plans, they stand still with it as before", async () => {
    const { session, tab } = await opened(annasPlan({ review: "submitted", sentAt: "2026-12-23T12:00:00.000Z" }));
    expect(tab.guests).toBeNull();
    await expect(adds(session, tab, ISLA)).rejects.toThrow();
  });
});

describe("the event moves while the venue has the plan", () => {
  const MOVED = "2027-09-10", THEN = dayAndYear("2027-10-10"), says = GUEST_WORDS.day;
  const lineUntil = (day: string): string => `${GUEST_WORDS.seenBy.owner(VENUE)} ${GUEST_WORDS.until(day)}`;
  const daysSaid = (session: Session): readonly string[] => session.asked.flatMap((asked) => (asked.what === "guests-day" ? [asked.day] : []));
  const dayOnItsWay = (session: Session): Sending => {
    const one = session.wire.find((sending) => sending.asked.what === "guests-day" && !sending.alone);
    if (one === undefined) throw new Error("no day is on its way");
    return one;
  };
  async function movedTo(session: Session, tab: Tab, day: string): Promise<string | null | undefined> {
    const wrong = tab.plan?.guests.movedTo(day);
    await session.settle();
    return wrong;
  }
  /** What is said where another press may do it. */
  const again = (is: "unheard" | "offline" | "refused", day = MOVED): { readonly text: string; readonly stays: true } => ({ text: `${says.said[is](dayAndYear(day))} ${says.again[is]}`, stays: true });
  const taken = (day = MOVED): { readonly text: string; readonly stays: false } => ({ text: says.said.taken(dayAndYear(day)), stays: false });
  /** A plan for a wedding in June that Anna has sent, with Rory in it. */
  async function sent(server: Partial<Omit<ServerState, "plans">> = {}, guests: PlanGuestSet = all([RORY])): Promise<{ readonly session: Session; readonly tab: Tab }> {
    const { session, tab } = await opened(theServer(keeps(guests), {}, server));
    await tab.change(said({ date: WEDDING }));
    await quiet(session);
    expect(tab.guests?.day).toBeNull();
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(61_000);
    expect(tab.status?.readOnly?.reason).toBe("sent");
    return { session, tab };
  }

  it("the day is asked for the guests alone: they are kept by it, for everybody who sees them, and the plan stays as it was", async () => {
    const { session, tab } = await sent({ staff: ["ben", "dan"], held: ["ben"], names: { anna: "Anna", ben: "Ben", dan: "Dan" } }), was = revision(session);
    expect(tab.guests?.day).toEqual({ label: says.label, asks: { title: says.title, text: `${says.text} ${says.notTold(VENUE)}`, field: says.field, value: WEDDING, yes: says.yes, no: says.no } });
    expect([tab.guests?.line, tab.guests?.dayTold]).toEqual([lineUntil(GOES), null]);
    expect(await movedTo(session, tab, MOVED)).toBeNull();
    expect([tab.guests?.line, tab.guests?.until, tab.guests?.dayTold]).toEqual([lineUntil(THEN), "2027-10-10", { text: says.said.taken(dayAndYear(MOVED)), stays: false }]);
    expect([tab.guests?.day?.asks.value, names(tab), there(session), revision(session), tab.status?.state]).toEqual([MOVED, ["Rory Baird 2"], ["Rory Baird 2"], was, "view-only"]);
    // Whoever is written down after it is kept by it too, and the office reads the same day.
    await adds(session, tab, ISLA);
    await quiet(session);
    const bens = await session.open(PLAN, { device: 1, person: "ben" }), dans = await session.open(PLAN, { device: 2, person: "dan" });
    expect([there(session).length, tab.guests?.until, bens.guests?.until]).toEqual([2, "2027-10-10", "2027-10-10"]);
    // Those of the venue whom the review holds can say it as well. Who can still change the plan changes its date.
    expect([bens.guests?.day?.asks.text, dans.status?.readOnly, dans.guests?.day]).toEqual([`${says.text} ${says.nothingElse}`, null, null]);
    expect(daysSaid(session)).toEqual([MOVED]);
    allIsWell(session);
  });

  it("where nobody has given a day yet, nothing is said to have moved: the day is asked for, and the names are kept by it", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(61_000);
    expect([tab.status?.readOnly?.reason, tab.guests?.day?.label, tab.guests?.day?.asks.title, tab.guests?.day?.asks.value]).toEqual(["sent", says.none.label, says.none.title, null]);
    await movedTo(session, tab, MOVED);
    expect([tab.guests?.until, tab.guests?.dayTold?.text, tab.guests?.day?.label]).toEqual(["2027-10-10", says.said.taken(dayAndYear(MOVED)), says.label]);
  });

  it("what is no day, or has a year of two digits, is said at once, and nothing is sent", async () => {
    const { session, tab } = await sent();
    for (const day of ["", "2027-02-30", "0027-09-10", "next June"]) expect([day, await movedTo(session, tab, day)]).toEqual([day, says.notADay]);
    expect([daysSaid(session), tab.guests?.dayTold, tab.guests?.line]).toEqual([[], null, lineUntil(GOES)]);
  });

  it("a day whose guests would be gone by now changes nothing, and that is said", async () => {
    const { session, tab } = await sent();
    await movedTo(session, tab, "2026-10-01");
    expect([tab.guests?.dayTold, tab.guests?.line, names(tab), there(session)]).toEqual([{ text: says.said.over(dayAndYear("2026-10-01")), stays: true }, lineUntil(GOES), ["Rory Baird 2"], ["Rory Baird 2"]]);
  });

  it("it is asked of nobody else: not while the plan can still be changed, not where the diary has the day, not with nobody in it, and not of whoever sets out the room", async () => {
    const free = await opened(theServer(keeps(all([RORY]))));
    const diary = await sent({ diaryDays: { [PLAN]: "2027-08-01" } }), empty = await sent({}, NOBODY);
    const caras = await diary.session.open(PLAN, { device: 1, person: "cara" }), beside = await sent();
    const second = await beside.session.open(PLAN);
    expect([free.tab.guests?.day, diary.tab.guests?.day, empty.tab.guests?.day, caras.guests?.day]).toEqual([null, null, null, null]);
    // A press in a window that was still open sends nothing either, and it is said there that nothing was saved.
    for (const { session, tab } of [free, empty]) {
      expect(await movedTo(session, tab, MOVED)).toBe(says.notHere);
      expect([daysSaid(session), tab.guests?.dayTold]).toEqual([[], null]);
    }
    expect([await movedTo(diary.session, diary.tab, MOVED), daysSaid(diary.session)]).toEqual([says.said["in-diary"](dayAndYear(MOVED), VENUE), []]);
    expect([beside.tab.guests?.day?.label, second.guests?.day]).toEqual([says.label, null]);
    // Their yes goes on after the last guest was taken out, and there is nobody whose day it could be.
    await writes(beside.session, beside.tab, () => NOBODY);
    await quiet(beside.session);
    expect([there(beside.session), beside.tab.guests?.where, beside.tab.guests?.day]).toEqual([[], "plan", null]);
  });

  it("without an answer nobody claims to know, it does not go again by itself, and the next reading says whether it was taken", async () => {
    for (const arrived of [true, false]) {
      const { session, tab } = await sent();
      session.answers = false;
      await movedTo(session, tab, MOVED);
      expect(tab.guests?.dayTold).toEqual({ text: says.said.goes(), stays: true });
      const one = dayOnItsWay(session);
      if (arrived) session.arrive(one);
      session.lose(one, arrived ? "timeout" : "failed");
      await session.settle();
      expect(tab.guests?.dayTold).toEqual(again("unheard"));
      session.answers = true;
      await quiet(session);
      await session.pass(61_000);
      const told = arrived ? taken() : again("unheard");
      expect([arrived, tab.guests?.dayTold, tab.guests?.until, daysSaid(session)]).toEqual([arrived, told, arrived ? "2027-10-10" : "2027-07-24", [MOVED]]);
      // The same once more does no harm.
      await movedTo(session, tab, MOVED);
      expect([tab.guests?.until, tab.guests?.dayTold?.stays]).toEqual(["2027-10-10", false]);
    }
  });

  it("offline it is not sent, and not kept for later: they are told to give it again", async () => {
    const { session, tab } = await sent();
    await tab.page("offline");
    await movedTo(session, tab, MOVED);
    expect(tab.guests?.dayTold).toEqual(again("offline"));
    await tab.page("online");
    await quiet(session);
    expect([daysSaid(session), tab.guests?.until]).toEqual([[], "2027-07-24"]);
  });

  it("the venue has put the event in its diary meanwhile: its day there counts, and that is said", async () => {
    const { session, tab } = await sent();
    session.server = { ...session.server, diaryDays: { [PLAN]: "2027-08-01" } };
    await movedTo(session, tab, MOVED);
    await quiet(session);
    expect([tab.guests?.dayTold, tab.guests?.day, tab.guests?.line]).toEqual([{ text: says.said["in-diary"](dayAndYear(MOVED), VENUE), stays: true }, null, lineUntil(dayAndYear("2027-08-31"))]);
  });

  it("a refusal is none that nobody heard: the day was not saved, and the same press does it later", async () => {
    for (const no of [refusal(429, "RATE_LIMITED"), refusal(409, "RETRY"), refusal(422, "GUESTS_INVALID")]) {
      const { session, tab } = await sent();
      session.answers = false;
      await movedTo(session, tab, MOVED);
      session.answer(dayOnItsWay(session), no);
      session.answers = true;
      await session.settle();
      expect(tab.guests?.dayTold).toEqual(again("refused"));
      await movedTo(session, tab, MOVED);
      expect([tab.guests?.until, tab.guests?.dayTold?.stays]).toEqual(["2027-10-10", false]);
    }
  });

  it("keeping guests was shut meanwhile: the day was not saved, and nobody is lost here", async () => {
    const { session, tab } = await sent();
    session.server = { ...session.server, guestsClosed: true };
    await movedTo(session, tab, MOVED);
    expect([tab.guests?.dayTold, tab.guests?.day, names(tab)]).toEqual([{ text: says.said.closed(), stays: true }, null, ["Rory Baird 2"]]);
  });

  it("guests that are on their way go first, and the day after them", async () => {
    const { session, tab } = await sent();
    session.answers = false;
    await adds(session, tab, ISLA);
    await quiet(session);
    await movedTo(session, tab, MOVED);
    expect([wentOut(session), daysSaid(session), tab.guests?.dayTold?.text]).toEqual([1, [], says.said.goes()]);
    session.answers = true;
    await session.settle();
    await quiet(session);
    expect([there(session), daysSaid(session), tab.guests?.until]).toEqual([["Isla Munro 1", "Rory Baird 2"], [MOVED], "2027-10-10"]);
    allIsWell(session);
  });

  it("a phone that slept through the answer reads what became of it, and does not send the day again", async () => {
    const { session, tab } = await sent();
    session.answers = false;
    await movedTo(session, tab, MOVED);
    session.arrive(dayOnItsWay(session));
    session.answers = true;
    await tab.page("restored");
    await quiet(session);
    expect([daysSaid(session), tab.guests?.until, tab.guests?.dayTold]).toEqual([[MOVED], "2027-10-10", { text: says.said.taken(dayAndYear(MOVED)), stays: false }]);
  });

  it("a slip that is put right while the first day is on its way: both go, one after the other, and the second counts", async () => {
    for (const isHeard of [true, false]) {
      const { session, tab } = await sent();
      session.answers = false;
      await movedTo(session, tab, MOVED);
      await movedTo(session, tab, "2027-10-20");
      const first = dayOnItsWay(session);
      session.arrive(first);
      const back = session.wire.find(({ answered }) => answered === first.answered);
      if (isHeard && back !== undefined) session.answer(back);
      else session.lose(first, "timeout");
      await session.settle();
      expect([isHeard, daysSaid(session), tab.guests?.dayTold]).toEqual([isHeard, [MOVED, "2027-10-20"], { text: says.said.goes(), stays: true }]);
      session.answers = true;
      await session.settle();
      await quiet(session);
      expect([isHeard, daysSaid(session), tab.guests?.until, tab.guests?.dayTold]).toEqual([isHeard, [MOVED, "2027-10-20"], "2027-11-19", taken("2027-10-20")]);
    }
  });

  it("another tab that was open before it goes by the day too, once that one saves, and so does the first", async () => {
    const { session, tab } = await sent(), second = await session.open(PLAN);
    await session.pass(61_000);
    await movedTo(session, tab, MOVED);
    expect([tab.guests?.until, second.guests?.until]).toEqual(["2027-10-10", "2027-10-10"]);
    await tab.page("hidden");
    await second.page("visible");
    await session.pass(61_000);
    expect([tab.guests?.until, second.guests?.until, second.guests?.day?.asks.value]).toEqual(["2027-10-10", "2027-10-10", MOVED]);
    // A later day is given there: the first tab says no longer that its own counts.
    await movedTo(session, second, "2027-10-20");
    expect([tab.guests?.until, tab.guests?.dayTold, second.guests?.dayTold]).toEqual(["2027-11-19", null, taken("2027-10-20")]);
    // Back at the first, its window has the day that counts now: one press there would put the earlier one back.
    await second.page("hidden");
    await tab.page("visible");
    await session.settle();
    expect([tab.guests?.until, tab.guests?.day?.asks.value, second.guests?.day, session.server.guests?.[PLAN]?.said?.day]).toEqual(["2027-11-19", "2027-10-20", null, "2027-10-20"]);
    // It is read once, and not again and again.
    const reads = (): number => session.asked.filter(({ what }) => what !== "state").length, before = reads();
    await session.pass(10_000);
    expect(reads()).toBe(before);
    allIsWell(session);
  });

  it("the first day of all is given in another tab: the first one offers to move it then, and not to give it", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY])))), second = await session.open(PLAN);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(61_000);
    expect(tab.guests?.day?.label).toBe(says.none.label);
    await tab.page("hidden");
    await second.page("visible");
    await session.pass(61_000);
    await movedTo(session, second, MOVED);
    await second.page("hidden");
    await tab.page("visible");
    await session.settle();
    expect([tab.guests?.day?.label, tab.guests?.day?.asks.value, tab.guests?.until]).toEqual([says.label, MOVED, "2027-10-10"]);
  });

  it("on a device that takes nothing more a day that was saved is said all the same, and they are kept by it", async () => {
    const { session, tab } = await sent();
    session.deviceOf(tab).room = 0;
    await movedTo(session, tab, MOVED);
    expect([session.server.guests?.[PLAN]?.said?.day, tab.guests?.dayTold, tab.guests?.until, tab.guests?.line, tab.guests?.detail]).toEqual([MOVED, taken(), "2027-10-10", lineUntil(THEN), GUEST_WORDS.stopped["no-room"]]);
  });

  /** The venue takes the plan up, and the page reads it: what it is told was so before anything that is given there now. */
  async function readingOnItsWay(session: Session): Promise<Sending> {
    session.act({ type: "review", planId: PLAN, status: "under_review" });
    session.answers = false;
    await session.pass(61_000);
    const state = session.wire.find(({ asked }) => asked.what === "state");
    if (state !== undefined) {
      session.arrive(state);
      session.answer(session.wire.find(({ answered }) => answered === state.answered) ?? state);
      await session.settle();
    }
    const reading = session.wire.find(({ asked }) => asked.what === "load");
    if (reading === undefined) throw new Error("the plan is not read");
    session.arrive(reading);
    return reading;
  }

  it("a day was taken, and the next word is a no: what was read before both says nothing any more, and nobody misses what became of theirs", async () => {
    const late = "2026-10-01", diary = "2027-08-01";
    for (const how of ["a second day is over", "the diary has it", "the phone is put away"] as const) {
      const { session, tab } = await sent(), reading = await readingOnItsWay(session);
      const heard = async (one: Sending): Promise<void> => {
        session.arrive(one);
        session.answer(session.wire.find(({ answered }) => answered === one.answered) ?? one);
        await session.settle();
      };
      if (how === "the diary has it") session.server = { ...session.server, diaryDays: { [PLAN]: diary } };
      await movedTo(session, tab, MOVED);
      const first = dayOnItsWay(session);
      if (how === "the phone is put away") await tab.page("hidden");
      await heard(first);
      if (how === "a second day is over") {
        await movedTo(session, tab, late);
        await heard(dayOnItsWay(session));
      }
      await heard(reading);
      session.answers = true;
      await session.settle();
      await tab.page("visible");
      await quiet(session);
      const told = how === "a second day is over" ? { text: says.said.over(dayAndYear(late)), stays: true } : how === "the diary has it" ? { text: says.said["in-diary"](dayAndYear(MOVED), VENUE), stays: true } : taken();
      expect([how, tab.guests?.dayTold, tab.guests?.until]).toEqual([how, told, how === "the diary has it" ? "2027-08-31" : "2027-10-10"]);
      expect([how, tab.guests?.day?.asks.value]).toEqual([how, how === "the diary has it" ? undefined : MOVED]);
      allIsWell(session);
    }
  });

  it("a reading of the plan that was on its way meanwhile is older than the day, whichever is heard first: it is read once more", async () => {
    for (const how of ["the day is heard first", "the reading is heard first, and the day's answer is lost"] as const) {
      const { session, tab } = await sent(), reading = await readingOnItsWay(session);
      await movedTo(session, tab, MOVED);
      const day = dayOnItsWay(session);
      session.arrive(day);
      const heard = (one: Sending): void => { session.answer(session.wire.find(({ answered }) => answered === one.answered) ?? one); };
      if (how === "the day is heard first") heard(day);
      await session.settle();
      heard(reading);
      await session.settle();
      if (how !== "the day is heard first") session.lose(session.wire.find(({ answered }) => answered === day.answered) ?? day, "timeout");
      session.answers = true;
      await session.settle();
      await quiet(session);
      expect([how, daysSaid(session), tab.guests?.until, tab.guests?.dayTold]).toEqual([how, [MOVED], "2027-10-10", taken()]);
      allIsWell(session);
    }
  });

  it("what was said of it is said no longer than it is so", async () => {
    // The day counted, until the venue put another into its diary.
    const diary = await sent();
    await movedTo(diary.session, diary.tab, MOVED);
    diary.session.server = { ...diary.session.server, diaryDays: { [PLAN]: "2027-08-01" } };
    diary.session.act({ type: "review", planId: PLAN, status: "under_review" });
    await diary.session.pass(61_000);
    await quiet(diary.session);
    expect([diary.tab.guests?.until, diary.tab.guests?.dayTold]).toEqual(["2027-08-31", null]);
    // The diary had it, and has it no more.
    const gone = await sent();
    gone.session.server = { ...gone.session.server, diaryDays: { [PLAN]: "2027-08-01" } };
    await movedTo(gone.session, gone.tab, MOVED);
    await quiet(gone.session);
    expect(gone.tab.guests?.dayTold?.text).toBe(says.said["in-diary"](dayAndYear(MOVED), VENUE));
    gone.session.server = { ...gone.session.server, diaryDays: {} };
    gone.session.act({ type: "review", planId: PLAN, status: "under_review" });
    await gone.session.pass(61_000);
    await quiet(gone.session);
    expect([gone.tab.guests?.day?.label, gone.tab.guests?.dayTold]).toEqual([says.label, null]);
    // Keeping was closed, and is open again.
    const closed = await sent(), { guestsClosed: _open, ...open } = closed.session.server;
    closed.session.server = { ...closed.session.server, guestsClosed: true };
    await movedTo(closed.session, closed.tab, MOVED);
    expect(closed.tab.guests?.dayTold?.text).toBe(says.said.closed());
    closed.session.server = open;
    await closed.session.pass(61_000);
    await quiet(closed.session);
    expect([closed.tab.guests?.day?.label, closed.tab.guests?.dayTold]).toEqual([says.label, null]);
  });

  it("nobody is told to give it again where they cannot: what became of it is read, and goes", async () => {
    const { session, tab } = await sent();
    await tab.page("offline");
    await movedTo(session, tab, MOVED);
    await tab.page("online");
    expect(tab.guests?.dayTold).toEqual(again("offline"));
    await writes(session, tab, () => NOBODY);
    await quiet(session);
    expect([tab.guests?.day, tab.guests?.dayTold]).toEqual([null, { text: says.said.offline(), stays: false }]);
  });

  it("guests that cannot be read here are kept by no day that is given here: it is not asked for, and a press says so", async () => {
    const { session, tab } = await sent();
    store(tab).transaction("seating", (tx) => { tx.write("cards", "{\"version\":99}"); });
    await session.settle();
    expect([tab.guests?.detail, tab.guests?.day, await movedTo(session, tab, MOVED), daysSaid(session)]).toEqual([GUEST_WORDS.stopped.unreadable, null, says.notHere, []]);
  });

  it("the phone is put away before the answer: what was heard meanwhile is said when they come back", async () => {
    for (const [day, no, told] of [["2026-10-01", null, { text: says.said.over(dayAndYear("2026-10-01")), stays: true }], [MOVED, refusal(429, "RATE_LIMITED"), again("refused")], [MOVED, null, taken()]] as const) {
      const { session, tab } = await sent();
      session.answers = false;
      await movedTo(session, tab, day);
      const one = dayOnItsWay(session);
      await tab.page("hidden");
      session.arrive(one);
      session.answer(session.wire.find(({ answered }) => answered === one.answered) ?? one, no);
      session.answers = true;
      await session.settle();
      await tab.page("visible");
      await quiet(session);
      expect([day, tab.guests?.dayTold]).toEqual([day, told]);
    }
  });

  it("a page that is put away with the day on its way goes on saving the plan until it has heard, and another one takes its place then", async () => {
    const { session, tab } = await sent(), other = await session.open(PLAN);
    await quiet(session);
    expect([tab.guests?.day === null, other.guests?.day]).toEqual([false, null]);
    session.answers = false;
    await movedTo(session, tab, MOVED);
    await tab.page("hidden");
    expect(other.guests?.day).toBeNull();
    session.arrive(dayOnItsWay(session));
    session.answer(dayOnItsWay(session));
    session.answers = true;
    await session.settle();
    expect([tab.guests?.day, other.guests?.day?.asks.value, session.server.guests?.[PLAN]?.said?.day]).toEqual([null, MOVED, MOVED]);
  });

  it("once the plan has another date of its own again, that one counts", async () => {
    const { session, tab } = await sent();
    await movedTo(session, tab, MOVED);
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    await session.pass(61_000);
    await quiet(session);
    const again = await session.open(PLAN, { device: 1, person: "anna" });
    await again.change(said({ date: "2027-12-01" }));
    await quiet(session);
    expect([again.guests?.day, again.guests?.until]).toEqual([null, "2027-12-31"]);
  });
});

describe("taken away", () => {
  it("all of them, once it is asked and answered: here, there and on the other device, and no undo brings one back", async () => {
    const { session, tab } = await opened(theServer(keeps(all([ISLA, RORY]))));
    const bens = await session.open(PLAN, { device: 1, person: "ben" }), beside = await session.open(PLAN);
    expect(tab.guests?.remove).toEqual({ label: "Remove all names", asks: { title: GUEST_WORDS.remove.title, text: GUEST_WORDS.remove.text, yes: "Remove them all", no: "Keep them" } });
    await uses(session, tab, "remove-all");
    await quiet(session);
    expect([names(tab), there(session), reads(tab), tab.guests?.gone, tab.guests?.remove]).toEqual([[], [], "Saved", 1, null]);
    // The other tab of this device lets go as well, and the other device when it next hears.
    expect([names(beside), beside.guests?.gone]).toEqual([[], 1]);
    await session.pass(61_000);
    expect(names(bens)).toEqual([]);
  });

  it("one that the venue takes off for somebody who asked goes here too, and it is said until the next thing is done about it", async () => {
    const { session, tab } = await opened(theServer(keeps(all([ISLA, RORY]))));
    erased(session, "Isla Munro");
    await session.pass(61_000);
    expect([names(tab), tab.guests?.detail, tab.guests?.gone]).toEqual([["Rory Baird 2"], GUEST_WORDS.takenOff, 1]);
  });

  it("not at once when the plan is given a date long gone: they stay a week, which the line says, and with the right date as long as before", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    await tab.change(said({ date: "2016-06-24" }));
    await quiet(session);
    expect([names(tab), there(session), tab.guests?.line]).toEqual([["Rory Baird 2"], ["Rory Baird 2"], `You and The venue can see them. They are removed on ${dayAndYear("2026-12-31")}.`]);
    await tab.change(said({ date: WEDDING }));
    await quiet(session);
    expect([names(tab), tab.guests?.line, tab.guests?.until]).toEqual([["Rory Baird 2"], `You and The venue can see them. They are removed on ${GOES}.`, "2027-07-24"]);
  });

  it("when their day has come: what went is said with its day, and names written after it stay on the device", async () => {
    // That day was known a week ago.
    const { session, tab } = await opened(theServer({ [PLAN]: { ...YES, set: all([RORY]), noted: { day: "2026-12-20", from: "2026-12-20" } } }));
    await tab.change(said({ date: "2026-11-20" }));
    await quiet(session);
    expect([names(tab), tab.guests?.line, tab.guests?.gone, tab.guests?.detail]).toEqual([[], GUEST_WORDS.went(dayAndYear("2026-12-20"), true), 1, null]);
    await adds(session, tab, ISLA);
    await quiet(session);
    expect([names(tab), reads(tab), standing(tab), tab.guests?.line, tab.guests?.offer, wentOut(session)]).toEqual([["Isla Munro 1"], "Saved", [ONLY_HERE], GUEST_WORDS.tooLate, null, 0]);
    // The date was wrong: with the right one it can be kept with the plan again, and is asked as the first time, for the yes went with the names. The platform has not taken anybody away yet, and gives them back.
    await tab.change(said({ date: WEDDING }));
    await quiet(session);
    await quiet(session);
    expect([names(tab), there(session), tab.guests?.line, tab.guests?.offer?.label]).toEqual([["Isla Munro 1", "Rory Baird 2"], ["Rory Baird 2"], GUEST_WORDS.some, "Keep them with the plan"]);
    await uses(session, tab, "keep");
    await quiet(session);
    expect([there(session).includes("Isla Munro 1"), reads(tab), standing(tab)]).toEqual([true, "Saved", []]);
  });
});

describe("what is not told", () => {
  it("nothing of a plan's guests once whoever is here has signed out", async () => {
    const { session, tab } = await opened(theServer(keeps(all([RORY]))));
    await session.signIn(0, { kind: "signed-out" });
    await quiet(session);
    expect(tab.guests).toBeNull();
  });

  it("no name stands in what a page says to the other tabs, or in an address", async () => {
    const { session, tab } = await opened(theServer(keeps(all([ISLA]))));
    await session.open(PLAN);
    await adds(session, tab, RORY);
    await quiet(session);
    const told = [...session.deviceOf(tab).kept].filter(([key]) => !/\/(?:studio\/(?:cards|people)|bridge\/guests)(?:$|\/)/u.test(key)).map(([, text]) => text).join("\n");
    expect(told).not.toMatch(/Isla|Rory|Munro|Baird/u);
  });

  it("a guest who was taken off is in none of this device's records", async () => {
    const kept = keeps(all([ISLA, RORY]))[PLAN] ?? YES;
    const { session, tab } = await opened(theServer({ [PLAN]: kept }));
    session.server = { ...session.server, guests: { [PLAN]: { ...kept, ...takenAway(kept, (guest) => guest.guestName === "Isla Munro", "Isla Munro") } } };
    await session.pass(61_000);
    expect([...session.deviceOf(tab).kept.values()].join("\n")).not.toContain("Isla");
  });
});
