import type { PlanAround, PlanBooked } from "@omnitwin/types/plan-around";
import { describe, expect, it } from "vitest";
import { activity, added, annasPlan, briefOf, documentOf, moved, piece, PLAN, planOf, said } from "../../model/protocol/made-up.js";
import { serverWith, type ServerPlan, type ServerState } from "../../model/protocol/server.js";
import { Session, type Sending } from "../../model/protocol/session.js";
import type { Diary } from "../../ports/studio-surface.js";
import { allIsWell, revision } from "./at-the-page.js";

// What the venue's diary has of a plan's event, on the page (contract 6.8). The plan never waits for it, it is told to
// nobody but the plan's owner, the venue's people and the platform's, and what cannot be read is not said.

const EVENT = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d01", OTHER = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d02", PIECE = piece(1).assetDefinitionId;
const kept = (startsAt: string, endsAt: string): PlanBooked => ({ isConfirmed: true, roomName: "Grand Hall", roomSlug: "grand-hall", isThisRoom: true, startsAt, endsAt });
const NOTHING: PlanAround = { revision: null, events: [], further: 0, stock: null };
const AROUND: PlanAround = {
  ...NOTHING,
  events: [{ id: EVENT, name: "Reid wedding", isCalledOff: false, timeZone: "Europe/London", booked: [kept("2027-01-14T14:00:00.000Z", "2027-01-14T23:00:00.000Z")], layouts: [{ id: OTHER, name: "Ceremony", roomName: "Saloon", reviewStatus: "draft", opensHere: true }], acts: null, mayChoose: false }],
};
const TOLD: Diary = {
  events: [{
    id: EVENT, name: "Reid wedding", over: null, overAsks: null, booked: [{ room: "Grand Hall", when: "Thursday 14 January 2027, 14:00 to 23:00", held: null, isThisRoom: true }],
    clashes: [], layouts: [{ id: OTHER, name: "Ceremony", detail: "Saloon · Not sent yet", address: `/studio/?plan=${OTHER}` }], day: null,
  }],
  further: null,
  short: [],
};
const theServer = (more: Partial<ServerPlan> = {}, server: Partial<Omit<ServerState, "plans">> = {}, around: PlanAround = AROUND): ServerState => annasPlan(more, { around: { [PLAN]: around }, ...server });
const asks = (session: Session): number => session.asked.filter(({ what }) => what === "around").length;
function onItsWay(session: Session): Sending {
  const one = session.wire.find((sending) => sending.asked.what === "around" && !sending.alone);
  if (one === undefined) throw new Error("Nobody is reading the diary");
  return one;
}

describe("the venue's diary beside a plan", () => {
  it("is told to the plan's owner once it has been read, and to a page that listens for it", async () => {
    const session = new Session(theServer()), tab = await session.open(PLAN), heard: (Diary | null)[] = [];
    expect([tab.diary, asks(session)]).toEqual([TOLD, 1]);
    const stop = tab.plan?.diary.subscribe((diary) => { heard.push(diary); });
    await tab.change(moved(3));
    await session.pass(5000);
    // Nothing of it changed, and nothing was said again.
    expect(heard).toEqual([TOLD]);
    stop?.();
    // Nor is anything said to whoever no longer listens.
    session.server = { ...session.server, around: { [PLAN]: NOTHING } };
    await session.pass(300_000);
    expect([heard, tab.diary]).toEqual([[TOLD], { events: [], further: null, short: [] }]);
    allIsWell(session);
  });

  it("keeps nobody waiting: the plan opens and is saved while the diary has not answered, and it is told when it comes", async () => {
    const session = new Session(theServer());
    session.answers = false;
    const opening = session.open(PLAN);
    await session.settle();
    const load = session.wire.find(({ asked }) => asked.what === "load");
    if (load === undefined) throw new Error("The plan was not asked for");
    session.arrive(load);
    const back = session.wire.find(({ asked }) => asked.what === "load");
    if (back !== undefined) session.answer(back);
    await session.settle();
    const tab = await opening;
    expect([tab.shown.words, tab.diary, onItsWay(session).asked.what]).toEqual(["Saved", null, "around"]);
    await tab.change(moved(3));
    await session.pass(1500);
    expect(session.wire.map(({ asked }) => asked.what)).toEqual(["around", "save"]);
    session.answers = true;
    await session.settle();
    expect([tab.diary, revision(session)]).toEqual([TOLD, 2]);
    allIsWell(session);
  });

  it("says where the plan's own day and times are not those that are kept, soon after they change on the screen, with no connection too", async () => {
    const brief = briefOf({ title: "Reid wedding", date: "2027-01-14", schedule: [activity(1, { use: "Dinner", time: "18:00", finish: "22:30" })] });
    const session = new Session(serverWith([planOf({ ...documentOf(piece(1)), brief })], { around: { [PLAN]: AROUND } })), tab = await session.open(PLAN);
    const clashes = (): readonly string[] | undefined => tab.diary?.events[0]?.clashes;
    expect(clashes()).toEqual([]);
    await tab.change(said({ schedule: [activity(1, { use: "Dinner", time: "18:00", finish: "23:30" })] }));
    await session.pass(1500);
    expect(clashes()).toEqual(["Dinner in the Grand Hall goes on until 23:30. The room is booked until 23:00."]);
    tab.online = false;
    await tab.page("offline");
    await tab.change(said({ date: "2027-01-15" }));
    await session.pass(1500);
    expect(clashes()).toEqual(["This plan is for Friday 15 January 2027. The venue’s diary has no room for the event on that day."]);
    tab.online = true;
    await tab.page("online");
    await tab.change(said({ date: "2027-01-14", schedule: [] }));
    await session.pass(1500);
    expect(clashes()).toEqual([]);
    allIsWell(session);
  });

  it("so it is said to whoever may only look: the venue while it has the plan, and the platform's own", async () => {
    const brief = briefOf({ title: "Reid wedding", date: "2027-01-14", schedule: [activity(1, { use: "Dinner", time: "18:00", finish: "23:30" })] });
    const sent = serverWith([planOf({ ...documentOf(piece(1)), brief }, { review: "submitted", sentAt: "2026-12-01T10:00:00.000Z" })], { around: { [PLAN]: AROUND }, staff: ["ben"], held: ["ben"], platform: ["cleo"], names: { anna: "Anna", ben: "Ben", cleo: "Cleo" } });
    for (const person of ["ben", "cleo"]) {
      const session = new Session(sent), tab = await session.open(PLAN, { person });
      expect([tab.shown.readOnly !== null, tab.diary?.events[0]?.clashes], person).toEqual([person === "ben", ["Dinner in the Grand Hall goes on until 23:30. The room is booked until 23:00."]]);
    }
  });

  it("the venue's people are told what the plan has more of than the hall, as pieces come and go", async () => {
    const stock = [{ assetDefinitionId: PIECE, name: "Chiavari chair", usable: 2 }];
    const session = new Session(theServer({}, { staff: ["ben"] }, { ...NOTHING, stock })), tab = await session.open(PLAN, { person: "ben" });
    expect(tab.diary).toEqual({ events: [], further: null, short: [] });
    await tab.change(added(3));
    await session.pass(1500);
    expect(tab.diary?.short).toEqual(["Chiavari chair: this plan uses 3. The hall has 2, and other events may need some of them."]);
    // The ones that stand in a stack are there too.
    await tab.change(added(4, { stacked: [41, 42].map((count) => ({ ...piece(count, { assetDefinitionId: PIECE }), groupId: null })) }));
    await session.pass(1500);
    expect(tab.diary?.short).toEqual(["Chiavari chair: this plan uses 6. The hall has 2, and other events may need some of them."]);
    allIsWell(session);
  });

  it("nobody else is told anything, and nothing is asked for them", async () => {
    const nobodys = theServer({ owner: null, secret: "a secret of this browser" });
    const made = new Session(nobodys);
    made.deviceAt(0).secrets.set(PLAN, "a secret of this browser");
    const [maker, link] = [await made.open(PLAN, { person: null }), await made.open(PLAN, { person: null, device: 1 })];
    expect([maker.diary, link.diary, asks(made)]).toEqual([null, null, 0]);
    // Signed in, and still only somebody who has the link.
    const other = new Session(nobodys), theirs = await other.open(PLAN, { person: "ben" });
    expect([theirs.diary, asks(other)]).toEqual([null, 0]);
  });

  it("goes with whoever it was told to: signed out, or not given the plan any more, the page has none of it", async () => {
    const session = new Session(theServer()), tab = await session.open(PLAN), heard: (Diary | null)[] = [];
    tab.plan?.diary.subscribe((diary) => { heard.push(diary); });
    tab.online = false;
    await tab.page("offline");
    // Unsent work keeps the page open.
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    expect([tab.plan === null, tab.diary, heard]).toEqual([false, null, [TOLD, null]]);
    tab.online = true;
    await tab.page("online");
    await session.pass(120_000);
    expect([tab.diary, asks(session)]).toEqual([null, 1]);
    const taken = new Session(theServer()), hers = await taken.open(PLAN);
    taken.act({ type: "claim", planId: PLAN, by: "ben" });
    taken.server = { ...taken.server, plans: { [PLAN]: { ...(taken.server.plans[PLAN] as ServerPlan), owner: "ben" } } };
    await hers.change(moved(3));
    await taken.pass(5000);
    expect(hers.diary).toBeNull();
  });

  it("an answer that comes once they have gone is told to nobody", async () => {
    const session = new Session(theServer()), tab = await session.open(PLAN);
    await session.pass(61_000);
    session.answers = false;
    await tab.page("visible");
    const late = onItsWay(session);
    session.arrive(late);
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    const back = session.wire.find(({ asked }) => asked.what === "around");
    if (back !== undefined) session.answer(back);
    await session.settle();
    expect([back === undefined, tab.diary]).toEqual([false, null]);
  });

  it("is read again when they come back to the page after a minute, and what is new in it is told", async () => {
    const session = new Session(theServer()), tab = await session.open(PLAN);
    await tab.page("hidden");
    await session.pass(30_000);
    await tab.page("visible");
    expect(asks(session)).toBe(1);
    await tab.page("hidden");
    session.server = { ...session.server, around: { [PLAN]: NOTHING } };
    await session.pass(40_000);
    // A connection that comes back to a page that nobody looks at asks nothing.
    await tab.page("online");
    expect(asks(session)).toBe(1);
    await tab.page("visible");
    await session.settle();
    expect([asks(session), tab.diary]).toEqual([2, { events: [], further: null, short: [] }]);
    allIsWell(session);
  });

  it("is read again every five minutes on a page that stays in front, and not while nobody looks at it", async () => {
    const session = new Session(theServer()), tab = await session.open(PLAN);
    session.server = { ...session.server, around: { [PLAN]: NOTHING } };
    await session.pass(299_000);
    expect([asks(session), tab.diary]).toEqual([1, TOLD]);
    await session.pass(2_000);
    expect([asks(session), tab.diary]).toEqual([2, { events: [], further: null, short: [] }]);
    await session.pass(300_000);
    expect(asks(session)).toBe(3);
    await tab.page("hidden");
    await session.pass(3_600_000);
    expect(asks(session)).toBe(3);
    await tab.page("visible");
    await session.settle();
    expect(asks(session)).toBe(4);
    await session.pass(300_000);
    expect(asks(session)).toBe(5);
    allIsWell(session);
  });

  it("is told again to somebody who signs in again on the page that stayed, without leaving it first", async () => {
    const session = new Session(theServer()), tab = await session.open(PLAN);
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    tab.online = true;
    await tab.page("online");
    await session.settle();
    expect([tab.diary, asks(session)]).toEqual([null, 1]);
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    await session.pass(1);
    expect([tab.plan === null, tab.diary, asks(session)]).toEqual([false, TOLD, 2]);
    allIsWell(session);
  });

  it("where no answer comes it is asked for twice more, nothing is said of it, and a connection that is back asks again", async () => {
    const session = new Session(theServer());
    session.answers = false;
    const opening = session.open(PLAN);
    await session.settle();
    const [load] = session.wire;
    if (load === undefined) throw new Error("The plan was not asked for");
    session.arrive(load);
    const [back] = session.wire;
    if (back !== undefined) session.answer(back);
    await session.settle();
    const tab = await opening, shown = tab.shown;
    for (const wait of [5_000, 30_000, 60_000]) {
      session.lose(onItsWay(session), "failed");
      await session.settle();
      await session.pass(wait - 1);
      expect(session.wire.filter(({ asked }) => asked.what === "around")).toEqual([]);
      await session.pass(1);
    }
    expect([asks(session), tab.diary, tab.shown.words]).toEqual([3, null, shown.words]);
    session.answers = true;
    await tab.page("online");
    await session.settle();
    expect([asks(session), tab.diary]).toEqual([4, TOLD]);
  });
});
