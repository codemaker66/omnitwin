import { describe, expect, it } from "vitest";
import type { ActionId } from "../../ports/studio-surface.js";
import { wrongIn } from "../../model/protocol/account.js";
import { stuck } from "../../model/protocol/explorer.js";
import { annasPlan, documentOf, moved, piece, PLAN, planOf, said } from "../../model/protocol/made-up.js";
import { serverWith, type ServerState } from "../../model/protocol/server.js";
import { Session } from "../../model/protocol/session.js";
import { Stopped, World } from "../../model/protocol/world.js";
import { allIsWell, placeHere } from "./at-the-page.js";

// The page goes away after each single thing it does, in the middle of each story: the battery dies, the tab is closed.

const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;
type Story = (world: World) => void;

/** Whatever is on its way arrives and is answered, and every timer that saves has rung. */
function goesThrough(world: World): void {
  for (let turn = 0; turn < 60; turn += 1) {
    world.quiet();
    const answered = world.wire.findIndex((message) => message.answer !== null);
    const page = world.pages[0];
    if (page === undefined) return;
    if (answered >= 0) world.deliver(answered);
    else if (world.wire.length > 0) world.arrive(0);
    else if (page.tasks.length > 0) world.finish(page.id);
    else if (page.state.timers.quiet !== undefined) world.ring(page.id, "quiet");
    else if (page.state.timers.latest !== undefined) world.ring(page.id, "latest");
    else return;
  }
}
const pageNow = (world: World): number => world.pages[0]?.id ?? 0;
const press = (action: ActionId): Story => (world) => {
  world.press(pageNow(world), action);
  goesThrough(world);
};
const edit: Story = (world) => {
  world.move(pageNow(world));
  goesThrough(world);
};
const opens: Story = (world) => {
  world.crash(pageNow(world));
  goesThrough(world);
};
const editsBeside: Story = (world) => {
  world.act(colleague);
  edit(world);
};
const sent = annasPlan();
const canBeSent = annasPlan({}, { switches: { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } });
/** The form is opened, a piece is moved, and "Send it now" is pressed at once. */
const sends: Story = (world) => {
  world.take(pageNow(world), { type: "send-form", open: true });
  world.move(pageNow(world));
  world.pressSend(pageNow(world));
  goesThrough(world);
};
const noted = serverWith([planOf(documentOf(piece(1, { notes: "Allergy", label: "Mary Smith" }), piece(2)))]);
const taken = (server: ServerState): ServerState => ({ ...server, plans: { ...server.plans, [PLAN]: planOf(documentOf(piece(1), piece(2)), { owner: "ben" }) } });

/** What the event is, said by them and by a colleague; no piece is moved. */
const withEvent = serverWith([planOf(said({ title: "The winter dinner", guests: "96" })(documentOf(piece(1), piece(2))))]);
const says: Story = (world) => {
  world.change(pageNow(world), said({ title: "Our dinner" }));
  goesThrough(world);
};
const saysBeside: Story = (world) => {
  world.act({ type: "colleague-saves", planId: PLAN, document: said({ title: "The spring dinner" })(documentOf(piece(1), piece(2))) });
  says(world);
};

const STORIES: readonly { readonly name: string; readonly server: ServerState; readonly before?: readonly Story[]; readonly story: Story }[] = [
  { name: "opening", server: sent, story: opens },
  { name: "an edit and its save", server: sent, story: edit },
  { name: "a save that meets another version", server: sent, before: [(world) => { world.act(colleague); }], story: edit },
  { name: "keep mine", server: sent, before: [editsBeside], story: press("mine") },
  { name: "show the other version", server: sent, before: [editsBeside], story: press("theirs") },
  { name: "restore", server: sent, before: [editsBeside, press("theirs")], story: press("restore") },
  { name: "opening after words were taken out", server: noted, before: [(world) => { world.move(pageNow(world)); world.act({ type: "retention-pass", planId: PLAN }); }], story: opens },
  { name: "a send with a change that goes first", server: canBeSent, story: sends },
  { name: "a withdrawal", server: canBeSent, before: [sends], story: press("withdraw") },
  { name: "what the event is, and its save", server: withEvent, story: says },
  { name: "what the event is, with another version of it: keep mine", server: withEvent, before: [saysBeside], story: press("mine") },
  { name: "what the event is, with another version of it: show the other version", server: withEvent, before: [saysBeside], story: press("theirs") },
  { name: "what the event is, brought back", server: withEvent, before: [saysBeside, press("theirs")], story: press("restore") },
  { name: "keep it as a new plan", server: sent, before: [(world) => { world.server = taken(world.server); edit(world); }], story: press("keep-as-new-plan") },
];

describe("the page goes away after each thing it does", () => {
  it.each(STORIES)("$name: the next opening keeps the work and tells the truth", ({ server, before = [], story }) => {
    const ready = new World({ server, planId: PLAN, pages: [{ device: 0, person: "anna" }], budget: {} });
    goesThrough(ready);
    for (const first of before) first(ready);
    ready.ran = 0;
    const whole = ready.copy();
    story(whole);
    expect(wrongIn(whole.seen())).toEqual([]);
    expect(whole.ran).toBeGreaterThan(2);
    for (let point = 1; point <= whole.ran; point += 1) {
      const world = ready.copy();
      world.stopsAfter = point;
      try {
        story(world);
      } catch (stopped) {
        if (!(stopped instanceof Stopped)) throw stopped;
        world.stopsAfter = null;
        world.crash(stopped.page);
      }
      world.quiet();
      expect([point, wrongIn(world.seen()), stuck(world)]).toEqual([point, [], null]);
      goesThrough(world);
      expect([point, wrongIn(world.seen())]).toEqual([point, []]);
    }
  });
});

describe("a device that is slow to give back a version set aside", () => {
  it("a change made after Restore, and looked at before the version is there: it is not replaced, and the press says that it did nothing", () => {
    const world = new World({ server: sent, planId: PLAN, pages: [{ device: 0, person: "anna" }], budget: {} });
    goesThrough(world);
    editsBeside(world);
    press("theirs")(world);
    world.press(pageNow(world), "restore");
    world.move(pageNow(world));
    world.ring(pageNow(world), "quiet");
    world.finish(pageNow(world));
    expect(world.pages[0]?.state.notice).toEqual({ kind: "not-restored" });
    expect(wrongIn(world.seen())).toEqual([]);
    goesThrough(world);
    expect([world.pages[0]?.state.phase, wrongIn(world.seen())]).toEqual(["saved", []]);
  });
});

describe("a press while the plan is being read", () => {
  const another = { type: "colleague-adds", planId: PLAN, piece: piece(8) } as const;
  const asideAt = (world: World): number => world.devices[0]?.large.size ?? 0;
  const saysOf = (world: World): readonly unknown[] => [world.pages[0]?.state.phase, world.pages[0]?.state.record?.choice?.revision ?? null];
  const namedBySaves = (world: World): readonly number[] => (world.server.plans[PLAN]?.versions ?? []).filter(({ person }) => person === "anna").map(({ revision }) => revision - 1);
  const revisionOf = (world: World): number => world.server.plans[PLAN]?.versions.length ?? 0;

  /** Somebody has saved once more, a question of this page's has found it, and the load of that version is on its way. */
  function readsAgain(world: World): void {
    world.act(another);
    world.ring(pageNow(world), "state");
    world.arrive(0);
    world.deliver(0);
    expect(world.wire.map((message) => message.effect.what)).toEqual(["load"]);
    world.arrive(0);
  }
  function inAClash(): World {
    const world = new World({ server: sent, planId: PLAN, pages: [{ device: 0, person: "anna" }], budget: {} });
    goesThrough(world);
    editsBeside(world);
    expect(saysOf(world)).toEqual(["changed-elsewhere", 2]);
    return world;
  }

  it("Keep mine, and a newer version comes before the shown one is set aside: nothing is saved over the newer one, and they are asked about it", () => {
    const world = inAClash();
    readsAgain(world);
    world.press(pageNow(world), "mine");
    world.deliver(0);
    goesThrough(world);
    expect([namedBySaves(world), revisionOf(world), saysOf(world)]).toEqual([[], 3, ["changed-elsewhere", 3]]);
    press("mine")(world);
    expect([namedBySaves(world), saysOf(world), asideAt(world), wrongIn(world.seen())]).toEqual([[3], ["saved", null], 2, []]);
  });

  it("Keep mine comes to nothing, because the device would not take the other version: what was read meanwhile is what they are asked about, at once", () => {
    const world = inAClash();
    readsAgain(world);
    const [device] = world.devices;
    if (device !== undefined) device.refusesAside = true;
    world.press(pageNow(world), "mine");
    world.deliver(0);
    goesThrough(world);
    expect([saysOf(world), world.pages[0]?.state.notice, revisionOf(world)]).toEqual([["changed-elsewhere", 3], null, 3]);
    // Of the newest one they have been told nothing yet: the next press does not go on without it.
    press("mine")(world);
    expect([namedBySaves(world), world.pages[0]?.state.notice]).toEqual([[], { kind: "not-set-aside", whose: "theirs", full: false }]);
  });

  it("Show the other version, and a newer one comes meanwhile: their own is set aside once, and the plan opens as it now is", () => {
    const world = inAClash();
    readsAgain(world);
    world.press(pageNow(world), "theirs");
    world.deliver(0);
    goesThrough(world);
    expect([saysOf(world), asideAt(world), world.pages[0]?.state.record?.base?.revision, world.pages[0]?.state.record?.setAside.map((note) => note.why)]).toEqual([["saved", null], 1, 3, ["mine"]]);
    expect(wrongIn(world.seen())).toEqual([]);
  });

  it("Restore, and a newer version comes before the device has given it back: what was set aside comes back, and they are asked", () => {
    const world = inAClash();
    press("theirs")(world);
    const moved3 = [...(world.devices[0]?.large.values() ?? [])];
    readsAgain(world);
    world.press(pageNow(world), "restore");
    world.deliver(0);
    goesThrough(world);
    const room = JSON.stringify(world.recordsOf(pageNow(world)).look(world.pages[0]?.state.scope ?? ({} as never)).copy);
    expect([moved3.length, asideAt(world), saysOf(world), room.includes(piece(9).id)]).toEqual([1, 0, ["changed-elsewhere", 3], false]);
    expect(wrongIn(world.seen())).toEqual([]);
  });

  it("Show the sent plan, and a question asked before the press finds a newer one: nothing more is fetched in the middle of it, and theirs is set aside once", () => {
    const world = new World({ server: sent, planId: PLAN, pages: [{ device: 0, person: "anna" }], budget: {} });
    goesThrough(world);
    world.move(pageNow(world));
    world.act({ type: "review", planId: PLAN, status: "submitted" });
    goesThrough(world);
    const onTheWire = (): readonly string[] => world.wire.map((message) => message.effect.what);
    world.ring(pageNow(world), "state");
    world.press(pageNow(world), "show-sent-plan");
    expect(onTheWire()).toEqual(["state", "load"]);
    world.arrive(1);
    world.deliver(1);
    world.act(another);
    world.arrive(0);
    world.deliver(0);
    expect(onTheWire()).toEqual([]);
    goesThrough(world);
    const { record, readOnly } = world.pages[0]?.state ?? {};
    expect([asideAt(world), record?.setAside.map((note) => note.why), record?.base?.revision, readOnly, wrongIn(world.seen())]).toEqual([1, ["mine"], 2, "sent", []]);
  });
});

describe("a press just after a refusal, while the plan is being read", () => {
  /** "Keep mine" has been refused, because somebody saved once more, and the load that says what stands now is on its way. */
  function refused(): World {
    const world = new World({ server: sent, planId: PLAN, pages: [{ device: 0, person: "anna" }], budget: {} });
    goesThrough(world);
    editsBeside(world);
    world.press(pageNow(world), "mine");
    world.finish(pageNow(world));
    world.act({ type: "colleague-adds", planId: PLAN, piece: piece(8) });
    world.arrive(0);
    world.deliver(0);
    expect(world.wire.map((message) => message.effect.what)).toEqual(["load"]);
    return world;
  }
  const revisions = (world: World): readonly number[] => world.server.plans[PLAN]?.versions.map((version) => version.revision) ?? [];

  it("Show the other version: it opens, and theirs is set aside", () => {
    const world = refused();
    press("theirs")(world);
    const state = world.pages[0]?.state;
    expect([state?.phase, state?.record?.base?.revision, state?.record?.setAside.map((note) => note.why), revisions(world), wrongIn(world.seen())]).toEqual(["saved", 3, ["theirs", "mine"], [1, 2, 3], []]);
  });

  it("the same, and theirs cannot be set aside: Keep mine is not taken for a yes to the version that press had read", () => {
    const world = refused();
    const [device] = world.devices;
    if (device !== undefined) device.refusesAside = true;
    press("theirs")(world);
    if (device !== undefined) device.refusesAside = false;
    press("mine")(world);
    expect([world.pages[0]?.state.phase, world.pages[0]?.state.record?.choice?.revision, revisions(world)]).toEqual(["changed-elsewhere", 3, [1, 2, 3]]);
    press("mine")(world);
    expect([world.pages[0]?.state.phase, revisions(world), wrongIn(world.seen())]).toEqual(["saved", [1, 2, 3, 4], []]);
  });
});

describe("a press that is over, or that came too late", () => {
  it("the records are said to be gone while a version is being set aside: that press is over, and what it had set aside is not left behind", () => {
    const world = new World({ server: sent, planId: PLAN, pages: [{ device: 0, person: "anna" }], budget: {} });
    goesThrough(world);
    editsBeside(world);
    world.press(pageNow(world), "theirs");
    expect(world.devices[0]?.large.size).toBe(1);
    world.take(pageNow(world), { type: "other-tab", names: [], cleared: true });
    world.finish(pageNow(world));
    expect([world.devices[0]?.large.size, world.pages[0]?.state.reason?.kind, world.pages[0]?.state.pressing]).toEqual([0, "fault", null]);
  });

  it("Keep mine in a tab that has not heard of the newest version: nothing is chosen, both tabs ask about that one, and the next press goes over it", () => {
    const world = new World({ server: sent, planId: PLAN, pages: [{ device: 0, person: "anna" }, { device: 0, person: "anna" }], slowTabs: true, budget: {} });
    const tells = (): void => {
      goesThrough(world);
      while (world.post()) goesThrough(world);
    };
    const asks = (): readonly unknown[] => world.pages.map(({ state }) => [state.phase, state.record?.choice?.revision ?? null]);
    const other = (): number => world.pages[1]?.id ?? 0;
    const revisions = (): readonly number[] => world.server.plans[PLAN]?.versions.map((version) => version.revision) ?? [];
    tells();
    editsBeside(world);
    tells();
    expect(asks()).toEqual([["changed-elsewhere", 2], ["changed-elsewhere", 2]]);
    world.press(other(), "mine");
    world.act({ type: "colleague-adds", planId: PLAN, piece: piece(8) });
    world.ring(pageNow(world), "state");
    goesThrough(world);
    expect(asks()).toEqual([["changed-elsewhere", 3], ["changed-elsewhere", 2]]);
    tells();
    expect([asks(), revisions(), world.devices[0]?.large.size]).toEqual([[["changed-elsewhere", 3], ["changed-elsewhere", 3]], [1, 2, 3], 0]);
    world.press(other(), "mine");
    tells();
    expect([asks(), revisions(), wrongIn(world.seen())]).toEqual([[["saved", null], ["saved", null]], [1, 2, 3, 4], []]);
  });
});

describe("a device that takes some writes and not all", () => {
  it("a copy for a new plan whose second write fails changes nothing, and it says that no plan was made", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await tab.change(moved(3));
    await session.pass(5000);
    const device = session.deviceOf(tab);
    const before = [...device.kept];
    device.room = 1;
    await tab.press("keep-as-new-plan");
    expect([...device.kept].filter(([key]) => !key.endsWith("/told"))).toEqual(before.filter(([key]) => !key.endsWith("/told")));
    expect([tab.went, session.sent("make"), placeHere(tab)]).toEqual([[], [], 3]);
    expect(tab.shown.detail).toContain("The new plan was not made. Your work is kept on this device.");
    allIsWell(session);
  });

  it("show the other version, when the device would keep only half of it: nothing is replaced, and it says so", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.act(colleague);
    await tab.change(moved(3));
    await session.pass(5000);
    session.deviceOf(tab).room = 1;
    await tab.press("theirs");
    expect([tab.reloads, placeHere(tab), tab.offers]).toEqual([0, 3, ["mine", "theirs"]]);
    expect(tab.shown.detail).toContain("This device could not take the other version, so nothing was replaced.");
    session.meant = session.meant.map((one) => ({ ...one, mayBeAside: false }));
    allIsWell(session);
  });
});
