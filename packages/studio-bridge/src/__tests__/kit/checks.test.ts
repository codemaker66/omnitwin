import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checks, forms, proposed } from "../../kit/index.js";
import { moved, newId, pageAt, planNamed, renewed, type Studio } from "./a-made-up-studio.js";

// ---------------------------------------------------------------------------
// Each check, on a page that keeps the interface and on the same page with one
// thing wrong. A check that passes a wrong page, or fails a right one, is worth
// nothing to the person whose page it is held to.
// ---------------------------------------------------------------------------

const CHECKS = { ...checks, ...proposed };
const READ_ME = readFileSync(new URL("../../kit/README.md", import.meta.url), "utf8").split(/\r?\n/u);
type Seen = Readonly<Record<string, unknown>>;
const judged = (name: string, page: Studio, seen: Seen = {}): readonly string[] => {
  const { ok, lines } = CHECKS[name]?.(page.kit.report(), seen) ?? { ok: false, lines: ["there is no such check"] };
  expect(ok).toBe(lines.length === 0);
  return lines;
};
const first = (index: number) => (now: Parameters<Parameters<Studio["edit"]>[1]>[0]) => now.map((one, at) => (at === index ? moved(one) : one));

/** The one line that a page with this wrong gets, and no other. */
interface Wrong { readonly says: string | RegExp; readonly seen?: Seen | ((page: Studio) => Seen); readonly page?: () => Promise<Studio>; readonly does?: (page: Studio) => void | Promise<void> }
function tried(name: string, right: { readonly page: () => Promise<Studio>; readonly does?: (page: Studio) => void | Promise<void>; readonly seen?: (page: Studio) => Seen }, wrong: Readonly<Record<string, Wrong>>): void {
  describe(name, () => {
    const run = async ({ page = right.page, does = right.does, seen }: Partial<Wrong> = {}): Promise<readonly string[]> => {
      const at = await page();
      await does?.(at);
      return judged(name, at, { ...right.seen?.(at), ...(typeof seen === "function" ? seen(at) : seen) });
    };
    it("a page that keeps the interface passes", async () => { expect(await run()).toEqual([]); });
    it.each(Object.entries(wrong))("%s", async (_what, ill) => {
      const lines = await run(ill);
      expect(lines).toHaveLength(1);
      if (typeof ill.says === "string") expect(lines[0]).toBe(ill.says);
      else expect(lines[0]).toMatch(ill.says);
    });
    it("with nothing said of what is on screen it fails, and says what it wants, and so does the read-me", async () => {
      const at = await right.page();
      await right.does?.(at);
      const wanted = judged(name, at).flatMap((line) => /^wanted: seen\.(\w+)/u.exec(line)?.[1] ?? []);
      expect(wanted.length).toBeGreaterThan(0);
      for (const one of wanted) expect(READ_ME.find((line) => line.startsWith(`| ${name} |`))).toContain(`\`${one}\``);
    });
  });
}

it("there are fourteen that both sides have had, and five that are put forward", () => {
  expect(Object.keys(checks)).toEqual(["K-GATE", "K-STORE", "K-SAMPLE", "K-STORED", "K-ONE", "K-WORDS", "K-RO", "K-2D", "K-STACK", "K-ISSUES", "K-COUNT", "K-MINI", "K-HELD", "K-BUSY"]);
  expect(Object.keys(proposed)).toEqual(["K-LIMIT", "K-SETS", "K-NUMBERS", "K-TABS", "K-SEND"]);
});

const dinner = () => pageAt("dinner");
const refusedPlan = () => pageAt("zero-scale");
const view = () => pageAt("dinner", { readOnly: "approved" });
const byLink = () => pageAt("held-member", { as: "link" });

tried("K-GATE", { page: dinner, seen: () => ({ entryImported: "after" }) }, {
  "a record is read before open has answered": {
    page: () => pageAt("dinner", { before: () => { localStorage.getItem("vv:trades-hall:06:event:x"); } }),
    says: "a call for a plan's record came before open had answered: vv:trades-hall:06:event",
  },
  "entry.js is imported before that": { seen: { entryImported: "before" }, says: "entry.js was imported before open had answered" },
  "it is imported for an end that starts nothing": { page: () => pageAt("dinner", { before: (kit) => { kit.answer("not-found"); } }), says: "entry.js was imported for \"not-found\", which starts nothing of Studio" },
  "it is never imported for a plan": { seen: { entryImported: "never" }, says: "entry.js was never imported for \"plan\", which starts Studio" },
});

const LINKS = ["index.html?plan=event2", "https://venue.example/studio/positions.html?view=stage&plan=event2#a"];
tried("K-STORE", { page: dinner, seen: () => ({ links: LINKS }) }, {
  "a record is written round the store": { does: () => { localStorage.setItem("vv:trades-hall:06:draft/x", "1"); }, says: "1 calls on the browser's own storage: write vv:trades-hall:06:draft/" },
  "the browser's storage is emptied": { does: () => { sessionStorage.clear(); }, says: "1 calls on the browser's own storage: clear every key" },
  "a link drops the reference": { seen: { links: [...LINKS, "positions.html"] }, says: "1 of 3 links drop the plan's reference" },
  "a link names another plan": { seen: { links: ["index.html?plan=event3"] }, says: "1 of 1 links drop the plan's reference" },
  "no link was looked at": { seen: { links: [] }, says: "wanted: seen.links, every link Studio built in this session, whole (a list of texts, not empty)" },
});

tried("K-SAMPLE", { page: refusedPlan, seen: () => ({ reached: [], miniature: [] }) }, {
  "a room starts again at counter 1": { page: dinner, does: (page) => { page.change("a sample", (tx) => { page.put(tx, () => [], 1); }); }, says: "a room was written at counter 1, or where the bridge had placed none" },
  "the mark of a placed room is touched": { page: dinner, does: (page) => { page.plan.store.write("seed", "false"); }, says: "the mark of a placed room was touched" },
  "a sample room is made": { seen: { reached: ["seedHall"] }, says: "a sample was reached: seedHall" },
  "a sample day is offered beside a plan that is not shown": { seen: { reached: ["eventSamples.js"] }, says: "a sample was reached: eventSamples.js" },
  "a sample day is offered on a plan to look at": { page: view, seen: { reached: ["eventSamples.js"] }, says: "a sample was reached: eventSamples.js" },
  "a sample day is written by itself": { page: dinner, does: (page) => { page.plan.store.write("event", "{}"); }, seen: { reached: ["eventSamples.js"] }, says: "a sample day was offered, and the event was written: take the report before anybody asks for one" },
  "the miniature draws a refused plan": { seen: { miniature: ["one", "another"] }, says: "the miniature draws 2 pieces for \"refused\"" },
});

it("K-SAMPLE: the desk may offer a sample day on a plan that can be changed", async () => {
  expect(judged("K-SAMPLE", await dinner(), { reached: ["eventSamples.js"] })).toEqual([]);
  expect(judged("K-SAMPLE", await dinner(), { reached: ["eventSamples.js", "initialTables"] })).toEqual(["a sample was reached: initialTables"]);
});

const atRest = (page: Studio): Seen => ({ poses: { room: page.poses(), miniature: page.poses() } });
const shifted = (page: Studio, by: Partial<Record<"x" | "z" | "angle", number>>) => page.poses().map((pose, index) => (index === 3 ? { ...pose, x: pose.x + (by.x ?? 0), z: pose.z + (by.z ?? 0), angle: pose.angle + (by.angle ?? 0) } : pose));
tried("K-STORED", { page: () => pageAt("former-theatre"), seen: atRest }, {
  "opening writes the room, though nothing in it is another": {
    does: (page) => { page.plan.store.write("room", page.plan.store.read("room") ?? ""); }, says: "opening wrote room",
  },
});
describe("K-STORED, where a piece is drawn", () => {
  it.each([
    ["two millimetres along", { x: 0.002 }, ["miniature: 1 of 64 pieces are drawn somewhere else than they are stored"]],
    ["two millimetres across", { z: -0.002 }, ["miniature: 1 of 64 pieces are drawn somewhere else than they are stored"]],
    ["turned a little", { angle: 0.01 }, ["miniature: 1 of 64 pieces are drawn somewhere else than they are stored"]],
    ["half a millimetre", { x: 0.0005 }, []],
    ["a whole turn", { angle: 2 * Math.PI }, []],
  ])("%s", async (_what, by, lines) => {
    const page = await pageAt("former-theatre");
    expect(judged("K-STORED", page, { poses: { room: page.poses(), miniature: shifted(page, by) } })).toEqual(lines);
  });

  it("a piece that is not drawn, a room that nobody looked at, and a room that was changed", async () => {
    const page = await pageAt("former-theatre");
    expect(judged("K-STORED", page, { poses: { room: page.poses().slice(1) } })).toEqual(["room: 1 of 64 pieces are not drawn"]);
    expect(judged("K-STORED", page, { poses: { miniature: page.poses() } })).toEqual(["wanted: seen.poses, where each piece is drawn, as { id, x, z, angle } in the room's metres and radians, for room"]);
    page.edit("the doors are cleared", first(0));
    expect(judged("K-STORED", page, atRest(page))).toEqual(["opening wrote room", "not the text it was: room"]);
  });
});

const grouped = (page: Studio): void => { page.change("a group", (tx) => { page.group(tx); }); };
tried("K-ONE", { page: dinner, does: grouped, seen: () => ({ change: "group with an entrance move" }) }, {
  "it is two changes": {
    does: (page) => {
      page.edit("the move", first(0));
      page.plan.store.write("groups", JSON.stringify({ version: 1, current: [[newId(), newId()]], prior: [] }));
    }, says: "expected 1 notice naming room, groups, got 2 notices: [room], [groups]",
  },
  "it is the whole change, and then one more": { does: (page) => { grouped(page); page.edit("a move after it", first(0)); }, says: "expected 1 notice naming room, groups, got 2 notices: [room, groups], [room]" },
  "nothing was committed": { does: () => undefined, says: "expected 1 notice naming room, groups, got 0 notices" },
  "it names a record that is not the change's": { does: (page) => { page.change("a group", (tx) => { page.group(tx); tx.write("event", "{}"); }); }, says: /^expected 1 notice naming room, groups, got 1 notices: \[/u },
  "it leaves out a record": { does: (page) => { page.edit("a group", first(0)); }, says: "expected 1 notice naming room, groups, got 1 notices: [room]" },
  "a change there is no row for": { seen: { change: "something else" }, says: /^wanted: seen\.change, the change that was made: "copy a rigid set", /u },
});

it("K-ONE: a day that moves takes the guests, the set-ups and the stalls filed under it along, in the same change", async () => {
  const page = await dinner();
  page.change("the day moves", (tx) => { for (const name of ["event", "list", "cards", "setups"]) tx.write(name, '{"date":"2027-04-17"}'); });
  expect(judged("K-ONE", page, { change: "running order" })).toEqual([]);
});

it.each([["bind a set-ups book", "setups"], ["bind a stall board", "market"]])("K-ONE: %s writes the event only where the activity gets its key with it, and then in the same change", async (change, book) => {
  const bound = async (...changes: readonly (readonly string[])[]): Promise<readonly string[]> => {
    const page = await dinner();
    for (const names of changes) page.change(change, (tx) => { for (const name of names) tx.write(name, '{"date":"2027-04-17"}'); });
    return judged("K-ONE", page, { change });
  };
  expect(await bound([book])).toEqual([]);
  expect(await bound(["event", book])).toEqual([]);
  expect(await bound(["event"], [book])).toEqual([`expected 1 notice naming ${book}, got 2 notices: [event], [${book}]`]);
  expect(await bound(["event"])).toEqual([`expected 1 notice naming ${book}, got 1 notices: [event]`]);
});

it("K-RO: a ticket to another page of Studio's is no change of the plan, written or taken", async () => {
  const page = await view();
  page.kit.forget();
  page.plan.tab.write("visit", "{}");
  page.plan.tab.remove("visit");
  expect(page.kit.report().triedWhileViewOnly).toBe(0);
  expect(judged("K-RO", page, { controlsWhenOpen: ["Place", "Undo"], controls: [] })).toEqual([]);
});

describe("K-ONE, a card save that fails half way: all of it, or none", () => {
  const seen = { change: "card save", failed: true, whole: ["cards", "list", "room"] };
  const without = (now: Parameters<Parameters<Studio["edit"]>[1]>[0]) => now.filter(({ stacked }) => stacked === undefined);
  it.each((["drop-next-write", "full"] as const).flatMap((fault) => [1, 2, 3, 4].map((write) => [fault, write] as const)))("%s at write %i: the bridge keeps it whole", async (fault, write) => {
    const page = await dinner();
    page.kit.device(fault, write);
    page.change("card save", page.save("{}"));
    expect(judged("K-ONE", page, seen)).toEqual([]);
  });

  it("the store refuses one of its three, and none is made", async () => {
    const page = await byLink();
    page.change("card save", (tx) => {
      tx.write("list", '{"rows":2}');
      tx.write("cards", "{}");
      page.put(tx, without);
    });
    expect(judged("K-ONE", page, seen)).toEqual([]);
  });

  it("three changes, of which the store refuses the last", async () => {
    const page = await byLink();
    page.plan.store.write("list", '{"rows":2}');
    page.plan.store.write("cards", "{}");
    page.edit("chairs", without);
    expect(judged("K-ONE", page, seen)).toEqual(["expected the whole change, as 1 notice naming cards, list, room, or none of it, got 2 notices: [list], [cards], and another text in cards, list"]);
  });

  it("one of the three on a device that is full", async () => {
    const page = await dinner();
    page.kit.device("full", 1);
    page.plan.store.write("cards", "{}");
    expect(judged("K-ONE", page, seen)).toEqual(["expected the whole change, as 1 notice naming cards, list, room, or none of it, got 1 notices: [cards], and another text in cards"]);
  });

  it("a layout that writes no groups is asked for none, and one that says so of a record it never writes is told", async () => {
    const page = await dinner();
    page.kit.device("full", 1);
    page.change("a layout", (tx) => { page.put(tx, (now) => now.slice(1)); tx.write("request", "{}"); });
    const laid = { change: "lay out", failed: true };
    expect(judged("K-ONE", page, { ...laid, whole: ["room", "request"] })).toEqual([]);
    expect(judged("K-ONE", page, { ...laid, whole: ["room", "request", "groups"] })).toEqual(["expected the whole change, as 1 notice naming room, request, groups, or none of it, got 1 notices: [room, request], and another text in room, request"]);
    for (const whole of [["request"], ["room", "event"]]) expect(judged("K-ONE", page, { ...laid, whole })).toEqual([`"lay out" names room, groups, request, people, list, cards, and not ${whole.join(", ")}`]);
    expect(judged("K-ONE", page, laid)).toEqual([expect.stringMatching(/^wanted: seen\.whole, /u)]);
  });

  it("nothing failed", async () => {
    const page = await dinner();
    page.change("card save", page.save("{}"));
    expect(judged("K-ONE", page, seen)).toEqual(["nothing failed, so nothing was tried"]);
  });
});

const PAGE = (page: Studio): Seen => ({ status: page.status(), page: `Winter dinner\n${page.status().join("\n")}\nTables and chairs` });
const withGuests = async (): Promise<Studio> => {
  const page = await pageAt("dinner");
  page.change("cards", page.save("{}"));
  return page;
};
tried("K-WORDS", { page: withGuests, seen: PAGE }, {
  "a line of Studio's own is in the status": { page: dinner, seen: { status: ["Saved", "All your work is safe"] }, says: "1 of 2 status lines are none of the bridge's" },
  "a line of the status is not on screen": { seen: { status: ["Saving"] }, says: "1 lines of the status that stands now are not on screen" },
  "a line of Studio's own says where work is kept": { seen: { page: "Saving\nGuest names stay on this device\nYour draft is kept in this browser. Open the 2D editor on this device." }, says: "Studio's own lines say \"this browser\", \"2D\", \"this device\"" },
});

it("K-WORDS: the buttons for a link and for earlier versions are the bridge's, and stand on the plan's line", async () => {
  const page = await pageAt("nine-tables");
  const { sharing, history } = page.plan;
  const buttons = [sharing.get().button, history.get().button];
  expect(buttons).toEqual([expect.any(String), expect.any(String)]);
  expect(judged("K-WORDS", page, { ...PAGE(page), status: [...page.status(), ...buttons.filter((one) => one !== null)] })).toEqual([]);
});

it("K-WORDS: one line of the bridge's that begins with another", async () => {
  const page = await dinner();
  for (const cause of ["refused", "signed-out"]) page.kit.status("not-saved", cause);
  expect(page.kit.report().said).toEqual(expect.arrayContaining(["Not saved", "Not saved: kept on this device"]));
  expect(judged("K-WORDS", page, PAGE(page))).toEqual([]);
});

tried("K-RO", { page: view, seen: () => ({ controlsWhenOpen: ["Place", "Undo"], controls: [] }) }, {
  "a control is still there": { seen: { controls: ["Undo"] }, says: "write controls on offer while the plan is view only: Undo" },
  "a change is tried": { does: (page) => { page.edit("a nudge", first(0)); }, says: "1 changes were tried while the plan is view only" },
  "the plan can be changed": { page: dinner, says: "the plan is not view only, so nothing is shown by this" },
  "nobody found a control on the open page either": { seen: { controlsWhenOpen: [] }, says: /^wanted: seen\.controlsWhenOpen/u },
});

tried("K-2D", { page: dinner, seen: () => ({ looked: ["links", "hash routes", "direct launches", "Reset demo"], found: [], editorLoaded: false }) }, {
  "a way is left": { seen: { found: ["Reset demo"] }, says: "still a way into the 2D editor: Reset demo" },
  "a way was not looked for": { seen: { looked: ["links", "hash routes", "Reset demo"] }, says: "not looked for: direct launches" },
  "the 2D page loads its editor": { seen: { editorLoaded: true }, says: "plan/index.html loads its editor for a bridged plan" },
});

const OFFERS = [{ members: "same", offered: true }, { members: "changed", offered: false }];
tried("K-STACK", { page: () => pageAt("stack-of-ten"), does: (page) => { page.edit("a replacement", (now) => now.map(renewed)); }, seen: () => ({ restores: OFFERS }) }, {
  "a replacement keeps one of the ten": {
    does: (page) => { page.edit("a replacement", (now) => now.map(({ stacked: _stacked, ...one }) => ({ ...one, id: newId() }))); }, says: "expected stacks of 10 after each change, got none",
  },
  "one is lost on the way": {
    does: (page) => { page.edit("a replacement", (now) => now.map((one) => { const next = renewed(one); return { ...next, stacked: next.stacked?.slice(1) }; })); }, says: "expected stacks of 10 after each change, got 9",
  },
  "nothing was replaced": { does: () => undefined, says: "the stack was not replaced" },
  "a restore is offered over other members": { seen: { restores: [{ members: "same", offered: true }, { members: "changed", offered: true }] }, says: "a restore is offered over a stack whose members have changed" },
  "a restore is never offered": { seen: { restores: OFFERS.map((offer) => ({ ...offer, offered: false })) }, says: "no restore is offered though every member is the one it was" },
  "only one of the two was looked for": { seen: { restores: [OFFERS[0]] }, says: "wanted: a restore looked for with the members changed" },
  "the plan has no stack": { page: dinner, says: "the plan that was served has no stack" },
});

const REVIEW = { editable: false, placedOutside: false, inspected: Array.from({ length: 36 }, (_, index) => String(index)) };
tried("K-ISSUES", { page: refusedPlan, seen: () => REVIEW }, {
  "the reader does not say which": { page: () => pageAt("zero-scale", { request: { decode: () => null } }), says: "expected row 28 scale, got none" },
  "the refused plan can be changed": { seen: { editable: true }, says: "a refused plan can be changed" },
  "the inspection leaves pieces out": { seen: { inspected: ["one"] }, says: "the inspection drawing holds 1 pieces, and 36 can be drawn" },
  "a piece can be put past the walls": { seen: { placedOutside: true }, says: "a piece can be put down past the walls" },
});
it("K-ISSUES: a reader that takes a piece it cannot draw", async () => {
  const page = await pageAt("zero-scale", { request: { decode: (record) => (record as { readonly objects: readonly unknown[] }).objects } });
  expect(judged("K-ISSUES", page, REVIEW)).toEqual(["expected the outcome \"refused\", got \"plan\"", "expected row 28 scale, got none"]);
});
describe("K-ISSUES, at the edge of the room", () => {
  it.each([["centre-at-limit", { placedOutside: false }], ["centre-past-limit", { ...REVIEW, inspected: ["1", "2", "3", "4", "5", "6"] }]])("%s", async (name, seen) => {
    expect(judged("K-ISSUES", await pageAt(name), seen)).toEqual([]);
  });
});

tried("K-COUNT", { page: byLink, seen: () => ({ warning: "This takes 1 note away." }) }, {
  "the held note is not counted": { seen: { warning: "This takes 0 notes away." }, says: "the warning does not say 1, held notes among them" },
  "no number is said": { seen: { warning: "This takes notes away." }, says: "the warning does not say 1, held notes among them" },
  "the plan has no held note": { page: dinner, says: "the plan has no held note, so nothing is shown by this" },
});
it("K-COUNT: a warning that shows a note's words", async () => {
  const page = await byLink();
  const [note] = planNamed("held-member").document.room.pieces.flatMap((one) => (one.stacked ?? []).flatMap(({ notes }) => (notes === undefined ? [] : [notes])));
  expect(judged("K-COUNT", page, { warning: `This takes 1 note away: ${String(note)}` })).toEqual(["the warning shows words from a note or a label"]);
});

const three = (page: Studio, more: Seen = {}): Seen => ({ drawn: { room: page.drawing(), miniature: page.drawing(), ...more }, invited: true });
tried("K-MINI", { page: () => pageAt("nine-tables"), seen: (page) => three(page) }, {
  "the invitation calls a furnished room empty": { seen: { invited: false }, says: "the invitation calls the room empty, and the plan has pieces" },
});
describe("K-MINI, one drawing that differs", () => {
  it("a piece left out, a lectern drawn as a table, a level of a stack left out, and a view that nobody looked at", async () => {
    const page = await pageAt("nine-tables");
    const { pieces, tables } = page.drawing();
    const lectern = page.room().objects[81]?.id ?? "";
    expect(judged("K-MINI", page, three(page, { miniature: { pieces: pieces.slice(1), tables } }))).toEqual(["the miniature draws 86 pieces, and the plan has 87"]);
    expect(judged("K-MINI", page, three(page, { miniature: { pieces, tables: [...tables, lectern] } }))).toEqual(["the miniature draws 10 dining tables, and the plan has 9"]);
    expect(judged("K-MINI", page, three(page, { room: { pieces: pieces.slice(0, -1), tables } }))).toEqual(["the room draws 86 pieces, and the plan has 87"]);
    expect(judged("K-MINI", page, three(page, { room: { pieces: [...pieces.slice(1), "another"], tables } }))).toEqual(["the room draws 87 pieces, and the plan has 87"]);
    expect(judged("K-MINI", page, { drawn: { room: page.drawing() }, invited: true })).toEqual([expect.stringMatching(/^wanted: seen\.drawn, .* for miniature$/u)]);
  });

  it("a refused plan is in neither, and its room is not called furnished", async () => {
    const page = await refusedPlan();
    const nothing = { pieces: [], tables: [] };
    expect(judged("K-MINI", page, { drawn: { room: nothing, miniature: nothing }, invited: false })).toEqual([]);
    expect(judged("K-MINI", page, { drawn: { room: nothing, miniature: nothing }, invited: true })).toEqual(["the invitation calls the room furnished, and there is nothing to show"]);
    expect(judged("K-MINI", page, { drawn: { room: nothing, miniature: page.drawing() }, invited: false }).length).toBe(2);
  });
});

tried("K-HELD", { page: byLink, seen: () => ({ tried: "remove" }) }, {
  "the store had to stop the removal": {
    does: (page) => { page.edit("a removal", (now) => now.filter(({ stacked }) => stacked === undefined)); }, says: "the removal was not stopped before the commit: 0 notices, 1 refusals by the store",
  },
  "the plan has no held note": { page: dinner, says: "the plan has no held note, so nothing is shown by this" },
});
describe("K-HELD, a copy and another tab's load", () => {
  const copied = async (): Promise<readonly [Studio, readonly string[]]> => {
    const page = await byLink();
    page.edit("a copy", (now) => [...now, ...now.slice(-1).map(renewed)]);
    const made = page.room().objects.at(-1);
    return [page, [made?.id ?? "", ...(made?.stacked ?? []).map(({ id }) => id)]];
  };
  it("a copy has no hold", async () => {
    const [page, made] = await copied();
    const holds = page.plan.held.ids();
    expect(judged("K-HELD", page, { tried: "copy", made, holds })).toEqual([]);
    expect(judged("K-HELD", page, { tried: "copy", made, holds: [...holds, made[3]] })).toEqual(["a piece that was made here is shown as held"]);
    expect(judged("K-HELD", page, { tried: "copy", made: [newId()], holds })).toEqual(["the pieces that were made are not in the room"]);
  });

  it("a mark on an object is told by its count", async () => {
    const page = await byLink();
    page.edit("a mark", (now) => now.map((one, index) => (index === 0 ? { ...one, noteHeld: true } : one)));
    expect(judged("K-HELD", page, { tried: "remove" })[0]).toBe("1 objects carry the platform's own mark");
  });

  it("a change under a stale token is stopped, and one that was never tried is not taken for it", async () => {
    const page = await byLink();
    page.kit.device("other-tab-load");
    expect(judged("K-HELD", page, { tried: "change after a stale token" })).toEqual(["a change under a stale token was not stopped: 0 notices"]);
    page.edit("a nudge", first(0));
    expect(judged("K-HELD", page, { tried: "change after a stale token" })).toEqual([]);
  });
});

const KINDS = ["a gesture", "a piece in hand", "typed work", "a preview", "an undo or a restore", "staging", "an upload", "a pending write"];
const during = Object.fromEntries(KINDS.map((kind) => [kind, true]));
tried("K-BUSY", { page: dinner, does: (page) => { page.plan.registerBusy(() => false); }, seen: () => ({ during }) }, {
  "nothing is registered": { does: () => undefined, says: "no function is registered with registerBusy" },
  "it is left stuck": { does: (page) => { page.plan.registerBusy(() => true); }, says: "the function answers true at rest" },
  "it does not know of one kind": { seen: { during: { ...during, staging: false } }, says: "the function answered false during staging" },
  "one kind was not tried": { seen: { during: { ...during, "an upload": undefined } }, says: "wanted: seen.during, what report().busy was, for an upload" },
  "a kind that every Studio has is left out": { seen: { without: ["typed work"] }, says: "Studio has every kind but an upload, and not even that where it takes files: typed work" },
});

it("K-BUSY: a Studio that takes no files says so, and answers for the other seven", async () => {
  const page = await dinner();
  page.plan.registerBusy(() => false);
  expect(judged("K-BUSY", page, { during: { ...during, "an upload": undefined }, without: ["an upload"] })).toEqual([]);
});

const full = () => pageAt("at-the-ceiling");
tried("K-LIMIT", { page: full, seen: () => ({ path: "place" }) }, {
  "one more is written": { does: (page) => { page.edit("a chair", (now) => [...now, ...now.slice(0, 1).map(renewed)]); }, says: "a room of 1001 pieces was written, and 1000 is the most there may be" },
  "the room is not full": { page: dinner, says: "the room has 37 pieces, and only one with 1000 shows this" },
});
tried("K-LIMIT", { page: () => pageAt("over-ceiling"), seen: (page) => ({ drawn: page.drawing().pieces, controls: [] }) }, {
  "a part of it is drawn": { seen: { drawn: ["one"] }, says: "1 of 1012 pieces are drawn" },
  "a control is on offer": { seen: { controls: ["Remove"] }, says: "write controls on offer while the plan is view only: Remove" },
  "a change is tried": { does: (page) => { page.edit("a removal", (now) => now.slice(12)); }, says: "1 changes were tried while the plan is view only" },
});
it("K-LIMIT: a stack's members count", async () => {
  const page = await full();
  page.edit("one more on the stack", (now) => now.map((one) => (one.stacked === undefined ? one : { ...one, stacked: [...one.stacked, ...one.stacked.slice(-1).map((above) => ({ ...above, id: newId() }))] })));
  expect(judged("K-LIMIT", page, { path: "stack one more" })[0]).toBe("a room of 1001 pieces was written, and 1000 is the most there may be");
});

tried("K-SETS", { page: () => pageAt("rigid-groups"), does: grouped, seen: () => ({ when: "changed" }) }, {
  "a group of the layout before is dropped": {
    does: (page) => { page.plan.store.write("groups", JSON.stringify({ ...page.groups(), prior: page.groups().prior.slice(1) })); }, says: "1 groups of the layout before were dropped",
  },
  "nothing was changed": { does: () => undefined, says: "nothing was changed" },
  "opening writes the groups": { seen: { when: "opened" }, says: "opening wrote the groups" },
  "a chair between two tables is guessed": { seen: { when: "equally near", reason: "Move it nearer to one of the two tables." }, says: "a chair as near to one table of its group as to another was written, and one of them was guessed" },
});
tried("K-SETS", { page: dinner, does: (page) => { page.edit("a chair is taken away", (now) => now.filter((_, index) => index !== 2)); }, seen: () => ({ when: "changed" }) }, {
  "a chair loses its table": { does: (page) => { page.edit("a nudge", (now) => now.map((one, index) => (index === 2 ? { ...one, groupId: null } : one))); }, says: "1 chairs lost the table they were at, and both are still in the room" },
  "every group is renewed by itself": {
    does: (page) => { page.edit("a nudge", (now) => now.map((one, index) => ({ ...one, groupId: `new-${String(index)}` }))); }, says: "32 chairs lost the table they were at, and both are still in the room",
  },
});

it("K-SETS: a chair between two tables is refused in words, and that nothing was written is not enough", async () => {
  const page = await pageAt("rigid-groups");
  expect(judged("K-SETS", page, { when: "equally near", reason: "Move it nearer to one of the two tables." })).toEqual([]);
  expect(judged("K-SETS", page, { when: "equally near" })).toEqual(["wanted: seen.reason, what Studio says in place of the change"]);
});

/** Studio has said what its signs say: tables by their place. */
function signed(page: Studio): Studio {
  page.plan.signs(page.plan.olderTableNumbers.map(({ id, place }) => ({ id, sign: `Table ${String(place)}` })));
  return page;
}
const second = async (): Promise<Studio> => signed(await pageAt("older-table-2"));
const NUMBERS = (page: Studio): Seen => ({ numbers: page.plan.olderTableNumbers.map(({ id, number }) => ({ id, numbers: [1, number] })), atFirstLook: true, beforeAnyControl: true, byNumber: [] });
tried("K-NUMBERS", { page: second, seen: NUMBERS }, {
  "only one of the two is shown": { seen: { numbers: [{ id: planNamed("older-table-2").document.room.pieces[0]?.id, numbers: [1] }] }, says: "1 tables are on screen without both of their numbers" },
  "the plan is on screen first": { seen: { atFirstLook: false }, says: "the plan is on screen before the numbers are" },
  "Studio does not say what its signs say": { page: () => pageAt("older-table-2"), says: "Studio has not said what its signs say, so nobody can tell whether a number changes" },
  "it leaves a table out": { page: async () => { const page = await pageAt("older-table-2"); page.plan.signs([]); return page; }, says: "Studio has said nothing of 1 of 1 dining tables" },
  "it says the sign of something that is no table": { page: async () => { const page = await pageAt("older-table-2"); page.plan.signs([{ id: "no table", sign: "" }]); return page; }, says: "Studio has said nothing of 1 of 1 dining tables" },
  "it says what the older planner called the table, and not what its own sign says": {
    page: async () => { const page = await pageAt("older-table-2"); page.plan.signs(page.plan.olderTableNumbers.map(({ id, number }) => ({ id, sign: `Table ${String(number)}` }))); return page; },
    says: "1 tables were said to bear another number than the one on their signs",
  },
  "a control comes first": { seen: { beforeAnyControl: false }, says: "a control is there before the numbers are" },
  "a card is found by a number": { seen: { byNumber: ["a card"] }, says: "found by a table's number: 1" },
  "a change is tried": { does: (page) => { page.edit("a nudge", first(0)); }, says: "1 changes were tried while the plan is view only for its numbers" },
  "the numbers agree": { page: async () => signed(await dinner()), says: "the plan is not view only for its table numbers, so nothing is shown by this" },
});

const elsewhere = (page: Studio): void => { page.kit.device("other-tab-commit"); };
tried("K-TABS", { page: dinner, does: elsewhere, seen: (page) => ({ poses: { room: page.poses(), miniature: page.poses() } }) }, {
  "one view still draws what was there": {
    // The other tab moved the first piece by five centimetres.
    seen: (page) => ({ poses: { room: page.poses(), miniature: page.poses().map((one, at) => (at === 0 ? { ...one, x: one.x - 0.05 } : one)) } }),
    says: "miniature: 1 of 37 pieces are drawn somewhere else than they are stored",
  },
  "it puts back what it had": { does: (page) => { elsewhere(page); page.edit("a redraw", first(0)); }, says: "drawing what another tab did wrote room" },
  "no other tab did anything": { does: () => undefined, says: "no other tab has changed the plan, so nothing is shown by this" },
  "it tries a change on what was there": { does: (page) => { page.kit.device("other-tab-commit-asleep"); for (const label of ["one", "another"]) page.edit(label, first(0)); }, says: "drawing what another tab did wrote room" },
  "it tries again and again on what it has not looked at": { does: (page) => { for (const label of ["one", "another"]) { page.kit.device("other-tab-commit-asleep"); page.edit(label, first(0)); } }, says: "2 changes were tried on a room that another tab had changed" },
  "that was before the report begins": { does: (page) => { elsewhere(page); page.kit.forget(); }, says: "no other tab has changed the plan, so nothing is shown by this" },
});

describe("K-TABS, a tab that slept", () => {
  const shows = (page: Studio): Seen => ({ poses: { room: page.poses(), miniature: page.poses() } });
  const asleep = async (): Promise<Studio> => {
    const page = await dinner();
    page.kit.device("other-tab-commit-asleep");
    return page;
  };

  it("it hears of the other's change by the store's refusal of its own, and draws that before it tries again", async () => {
    const page = await asleep();
    expect(page.edit("a move on what was there", first(1))).toBe(false);
    expect(judged("K-TABS", page, shows(page))).toEqual([]);
  });

  it("one refusal is no fault only where the tab had not been told of the other's change", async () => {
    const page = await asleep();
    page.edit("a move on what was there", first(1));
    const report = page.kit.report();
    expect(report.changedUnheard).toBe(1);
    page.kit.forget();
    expect(page.kit.report().changedUnheard).toBe(0);
    expect(CHECKS["K-TABS"]?.({ ...report, changedUnheard: 0 }, shows(page)).lines).toEqual(["1 changes were tried on a room that another tab had changed"]);
  });

  it("or by a look at the device, and then nothing is refused", async () => {
    const page = await asleep();
    const heard: (readonly string[])[] = [];
    page.plan.store.subscribe(({ names }) => { heard.push(names); });
    page.plan.look();
    expect(heard).toEqual([["room"]]);
    expect(judged("K-TABS", page, shows(page))).toEqual([]);
    expect(page.edit("a move", first(1))).toBe(true);
  });
});

const sendable = () => pageAt("dinner", { before: (kit) => { kit.sending("open"); } });
const asks = (page: Studio): void => { page.plan.sending.open(); };
const drawn = (more: Partial<ReturnType<Studio["send"]>> = {}) => (page: Studio): Seen => ({ send: { ...page.send(), ...more } });
const inState = (name: string) => (page: Studio): void => { page.kit.form(name); };
tried("K-SEND", { page: sendable, does: asks, seen: drawn() }, {
  "the button has words of Studio's own": { seen: drawn({ button: "Submit" }), says: "the button does not say what the bridge gives" },
  "the button is left out": { seen: drawn({ button: null }), says: "the bridge gives a button to send the plan, and it is not on screen" },
  "there is a button where no plan can be sent": { page: dinner, does: () => undefined, seen: drawn({ button: "Send to The venue" }), says: "a button to send the plan is on screen, and the bridge gives none" },
  "the form stays after it was shut": { does: () => undefined, seen: drawn({ form: ["Send this plan to The venue?"] }), says: "a form is on screen, and the bridge has none open" },
  "a line is left out": { seen: (page) => ({ send: { ...page.send(), form: page.send().form.slice(1) } }), says: "1 of 6 texts of the form are not on screen" },
  "a line of Studio's own is in it": { seen: (page) => ({ send: { ...page.send(), form: [...page.send().form, "We will email the venue"] } }), says: "1 of 7 texts in the form are none that the bridge gives now" },
  "it can still be pressed while it is under way": { does: inState("sending"), seen: (page) => ({ send: { ...page.send(), form: [...page.send().form, "Send it now"] } }), says: "1 of 5 texts in the form are none that the bridge gives now" },
  "the field holds a name of Studio's own": { seen: drawn({ name: "Untitled plan" }), says: "the field does not hold the name that the bridge gives" },
  "there is no field": { seen: drawn({ name: null }), says: "the field does not hold the name that the bridge gives" },
  "the field stays while it is under way": { does: inState("sending"), seen: drawn({ name: "A name" }), says: "a field for the plan's name is on screen, and the bridge gives none" },
  "nothing shows that it is under way": { does: inState("sending"), seen: drawn({ works: false }), says: "something is under way, and no sign of it is shown" },
  "what the venue asked for is left out": { does: inState("answer changes-asked"), seen: drawn({ answer: [] }), says: "what the venue has answered, or what it wrote, is not on screen whole" },
  "only that it asked is there, and not what": { does: inState("answer changes-asked"), seen: (page) => ({ send: { ...page.send(), answer: page.send().answer.slice(0, 1) } }), says: "what the venue has answered, or what it wrote, is not on screen whole" },
  "it is cut short": { does: inState("answer long"), seen: (page) => ({ send: { ...page.send(), answer: page.send().answer.map((text) => text.slice(0, 200)) } }), says: "what the venue has answered, or what it wrote, is not on screen whole" },
  "the answer stays when there is none any more": { seen: drawn({ answer: ["The venue asked for changes today at 12:00."] }), says: "an answer of the venue's is on screen, and the bridge gives none" },
  "something seems to be under way when nothing is": { seen: drawn({ works: true }), says: "a sign of something that works is shown, and nothing is under way" },
});

const asked = (page: Studio): readonly { readonly label: string; readonly text: string }[] => page.send().asked ?? [];
tried("K-SEND", { page: sendable, does: inState("enquiry asking filled-in"), seen: drawn() }, {
  "a field of the visitor's is left out": { seen: (page) => ({ send: { ...page.send(), asked: asked(page).slice(1) } }), says: "3 fields for a visitor are on screen, and the bridge gives 4, in its own order" },
  "they stand in another order": { seen: (page) => ({ send: { ...page.send(), asked: [...asked(page)].reverse() } }), says: "4 fields for a visitor are on screen, and the bridge gives 4, in its own order" },
  "the page does not say what stands in them": { seen: (page) => { const { asked: _asked, ...send } = page.send(); return { send }; }, says: "0 fields for a visitor are on screen, and the bridge gives 4, in its own order" },
  "one holds something else than was typed": { seen: (page) => ({ send: { ...page.send(), asked: asked(page).map((one, at) => (at === 0 ? { ...one, text: "ella@" } : one)) } }), says: "1 of those fields do not hold what was typed in them" },
  "the words at a field are left out": { seen: (page) => ({ send: { ...page.send(), form: page.send().form.filter((line) => line !== "Your email address") } }), says: "1 of 9 texts of the form are not on screen" },
  "the way to put the address right is left out": { does: inState("enquiry sent"), seen: (page) => ({ send: { ...page.send(), form: page.send().form.filter((line) => line !== "Use another email address") } }), says: "1 of 6 texts of the form are not on screen" },
  "they stay once it has gone": { does: inState("enquiry sent"), seen: drawn({ asked: [{ label: "Your email address", text: "ella@example.com" }] }), says: "1 fields for a visitor are on screen, and the bridge gives none" },
  "they stay after it was shut": { does: inState("enquiry button"), seen: drawn({ asked: [{ label: "Your email address", text: "" }] }), says: "a form is on screen, and the bridge has none open" },
});

it.each(forms)("K-SEND: a page that draws what it is given passes with the form in the state \"%s\"", async (name) => {
  const page = await sendable();
  page.kit.form(name);
  expect(judged("K-SEND", page, { send: page.send() })).toEqual([]);
});
