import { describe, expect, it } from "vitest";
import type { ActionId } from "../../ports/studio-surface.js";
import { wrongIn } from "../../model/protocol/account.js";
import { stuck } from "../../model/protocol/explorer.js";
import { annasPlan, documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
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
const noted = serverWith([planOf(documentOf(piece(1, { notes: "Allergy", label: "Mary Smith" }), piece(2)))]);
const taken = (server: ServerState): ServerState => ({ ...server, plans: { ...server.plans, [PLAN]: planOf(documentOf(piece(1), piece(2)), { owner: "ben" }) } });

const STORIES: readonly { readonly name: string; readonly server: ServerState; readonly before?: readonly Story[]; readonly story: Story }[] = [
  { name: "opening", server: sent, story: opens },
  { name: "an edit and its save", server: sent, story: edit },
  { name: "a save that meets another version", server: sent, before: [(world) => { world.act(colleague); }], story: edit },
  { name: "keep mine", server: sent, before: [editsBeside], story: press("mine") },
  { name: "show the other version", server: sent, before: [editsBeside], story: press("theirs") },
  { name: "restore", server: sent, before: [editsBeside, press("theirs")], story: press("restore") },
  { name: "opening after words were taken out", server: noted, before: [(world) => { world.move(pageNow(world)); world.act({ type: "retention-pass", planId: PLAN }); }], story: opens },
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
    expect(tab.shown.detail).toContain("Your version could not be kept on this device, so nothing was replaced.");
    session.meant = session.meant.map((one) => ({ ...one, mayBeAside: false }));
    allIsWell(session);
  });
});
