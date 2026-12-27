import { describe, expect, it } from "vitest";
import { control, open, rows } from "../../kit/index.js";
import { watchPage } from "../../kit/raw-storage.js";
import type { OutcomeCode, OutcomeKind, ReadOnlyReason, Status } from "../../ports/studio-surface.js";
import { decode, FIRST_PLAN_NAMES, moved, pageAt, planNamed, REF, type Studio } from "./a-made-up-studio.js";

const nudge = (studio: Studio): boolean => studio.edit("a nudge", (now) => now.map((one, index) => (index === 0 ? moved(one) : one)));

describe("each end that opening can come to", () => {
  it.each<[OutcomeKind, OutcomeCode | undefined, OutcomeCode, boolean]>([
    ["plan", undefined, "", true], ["empty", undefined, "", true], ["refused", undefined, "", true],
    ["no-access", undefined, "not-yours", false], ["no-access", "sign-in", "sign-in", false],
    ["not-found", undefined, "not-found", false], ["not-found", "sign-in-or-not-found", "sign-in-or-not-found", false],
    ["unreachable", undefined, "server", false], ["unreachable", "offline", "offline", false], ["unreachable", "device", "device", false],
    ["unreachable", "sign-in-unchecked", "sign-in-unchecked", false], ["unreachable", "too-many", "too-many", false],
    ["newer", undefined, "unsupported", false], ["other-planner", undefined, "room-not-furnished", false],
  ])("%s %s", async (kind, asked, code, hasPlan) => {
    const { outcome } = await pageAt("dinner", { before: (kit) => { kit.answer(kind, asked); } });
    expect({ kind: outcome.kind, code: outcome.code, hasPlan: outcome.plan !== null }).toEqual({ kind, code, hasPlan });
    if (!hasPlan) expect(outcome.words).not.toBe("");
  });

  it("a page that nobody served a plan to finds none, and an end there is none of is refused in words", async () => {
    expect((await pageAt(null)).outcome.kind).toBe("not-found");
    expect(() => { control().answer("plan", "offline"); }).toThrow("No page comes to \"plan offline\"");
  });

  it("a second call for the same plan has the same answer, and one for another plan is refused", async () => {
    const kit = control();
    kit.serve(planNamed("dinner"));
    const first = open({ ref: REF, page: "3d", decode });
    expect(open({ ref: REF, page: "2d", decode })).toBe(first);
    await expect(open({ ref: "another", page: "3d", decode })).rejects.toThrow("This page has a plan open already");
  });

  it.each(["owner", "venue", "platform", "maker", "link"] as const)("read by %s", async (as) => {
    const { plan } = await pageAt("held-member", { as });
    expect(plan.reader).toBe(as);
    expect(plan.held.ids().length).toBe(as === "link" ? 1 : 0);
  });
});

describe("whether the plan can be changed", () => {
  it("not until it is said: no real platform gives an open plan before saving is open", async () => {
    const kit = control();
    kit.serve(planNamed("dinner"));
    const { plan } = await open({ ref: REF, page: "3d", decode });
    expect(plan?.status.get().readOnly?.reason).toBe("saving-not-open");
  });

  it.each<ReadOnlyReason>(["sent", "in-review", "approved", "archived", "snapshot", "saving-not-open"])("%s, at opening and while the page is open", async (reason) => {
    expect((await pageAt("dinner", { readOnly: reason })).plan.status.get().readOnly?.reason).toBe(reason);
    const page = await pageAt("dinner");
    expect(page.plan.status.get().readOnly).toBeNull();
    page.kit.readOnly(reason);
    await page.kit.tick(1_000);
    expect(page.plan.status.get().readOnly?.reason).toBe(reason);
    expect(nudge(page)).toBe(false);
    expect(page.kit.report()).toMatchObject({ triedWhileViewOnly: 1, notices: [] });
  });

  it("a reason that lies in the plan is not set by hand", () => {
    expect(() => { control().readOnly("too-many-pieces"); }).toThrow("serve(plans['over-ceiling'])");
  });
});

describe("saving, on the kit's own clock", () => {
  it("a change is saved after the pause that the bridge waits, and not before time goes by", async () => {
    const page = await pageAt("dinner");
    expect(nudge(page)).toBe(true);
    expect(page.plan.status.get().state).toBe("saving");
    await page.kit.tick(0);
    expect(page.plan.status.get().state).toBe("saving");
    await page.kit.tick(5_000);
    expect(page.plan.status.get().words).toBe("Saved");
  });

  it("a page loaded again with no connection has the work that the device kept", async () => {
    const page = await pageAt("dinner");
    nudge(page);
    const was = page.room().objects;
    page.kit.reload();
    page.kit.answer("unreachable", "offline");
    const { plan, kind } = await open({ ref: REF, page: "3d", decode });
    expect([kind, plan?.status.get().words, (JSON.parse(plan?.store.read("room") ?? "null") as { objects: unknown } | null)?.objects]).toEqual(["plan", "Offline: kept on this device", was]);
  });

  it("a page loaded again on the same device has the work that was saved", async () => {
    const page = await pageAt("dinner");
    nudge(page);
    await page.kit.tick(5_000);
    const was = page.room().objects;
    page.kit.reload();
    const { plan, kind } = await open({ ref: REF, page: "3d", decode });
    expect(kind).toBe("plan");
    expect((JSON.parse(plan?.store.read("room") ?? "null") as { objects: unknown }).objects).toEqual(was);
  });
});

describe("a device that fails", () => {
  it.each([["drop-next-write", 1], ["drop-next-write", 2], ["full", 1], ["full", 2]] as const)("%s at write %i: the plan is whole, and the fault was met", async (fault, write) => {
    const page = await pageAt("dinner");
    const before = page.room();
    page.kit.device(fault, write);
    const took = page.change("a group", (tx) => { page.group(tx); });
    const { faultsMet, notices } = page.kit.report();
    expect(faultsMet).toBe(1);
    // Kept in this tab, or not taken at all: never a part of it.
    expect(page.room().rev).toBe(took ? before.rev + 1 : before.rev);
    expect(page.groups().current.length).toBe(took ? 1 : 0);
    expect(notices.length).toBe(took ? 1 : 0);
  });

  it("one that keeps nothing: the work is in this tab, and the status says so", async () => {
    const page = await pageAt("dinner");
    page.kit.device("refuse");
    expect(nudge(page)).toBe(true);
    expect([page.plan.store.keptOn, page.plan.status.get().keptOn]).toEqual(["tab", "tab"]);
  });

  it("one that is cleared under the page: the store refuses, and the page starts again", async () => {
    const page = await pageAt("dinner");
    page.kit.device("clear");
    await page.kit.tick(20_000);
    expect(nudge(page)).toBe(false);
    expect(page.kit.report().left.length + Number(page.plan.status.get().reloadOffered)).toBeGreaterThan(0);
  });

  it("another tab's change is told to this one, and its load ends this one's hold", async () => {
    const told: (readonly string[])[] = [];
    const page = await pageAt("held-member", { as: "link" });
    page.plan.store.subscribe(({ names }) => { told.push(names); });
    page.kit.device("other-tab-commit");
    await page.kit.tick(100);
    expect(told.flat()).toContain("room");
    page.kit.device("other-tab-load");
    expect(nudge(page)).toBe(false);
    expect(page.kit.report().calls.some(({ refused }) => refused === "stale-sidecar")).toBe(true);
  });
});

describe("any row of the interface's table of words", () => {
  type Row = readonly [state: Status["state"], cause: string, words: string, detail: string | null, actions: readonly string[]];
  const TABLE: readonly Row[] = [
    ["opening", "", "Opening", null, []],
    ["saved", "", "Saved", null, []],
    ["saving", "", "Saving", null, []],
    ["not-saved", "offline", "Offline: kept on this device", null, ["Try again"]],
    ["not-saved", "unreachable", "Offline: kept on this device", null, ["Try again"]],
    ["not-saved", "paused", "Saving is paused for a moment. Kept on this device.", null, []],
    ["not-saved", "saving-not-open", "Not saved: kept on this device", "Changes stay on this device", []],
    ["not-saved", "signed-out", "Not saved: kept on this device", "Your sign-in has ended. Changes save when you sign in.", ["Sign in"]],
    ["not-saved", "no-access", "Not saved: kept on this device", "You can no longer change this plan.", ["Keep it as a new plan"]],
    ["not-saved", "gone", "Not saved: kept on this device", "This plan is no longer on Venviewer.", ["Keep it as a new plan"]],
    ["not-saved", "sign-in-or-not-found", "Not saved: kept on this device", "This plan was not found. If it is saved to an account, sign in to save these changes.", ["Sign in", "Keep it as a new plan"]],
    ["not-saved", "too-large", "Not saved: kept on this device", "This plan has 1,012 pieces. Venviewer keeps up to 1,000. Remove 12 to save.", []],
    ["not-saved", "refused", "Not saved", "3 pieces are outside the room as Venviewer has it. Move them in to save.", []],
    ["not-saved", "words-in-doubt", "Not saved: kept on this device", "Words on 2 pieces may have been removed from this plan for privacy: “A note, one”, “A note, another”. Do they stay? The plan can be changed again once you have answered.", ["They stay", "Take them out"]],
    ["changed-elsewhere", "newer", "Changed elsewhere", null, ["Keep mine", "Show the other version"]],
    ["changed-elsewhere", "sent", "Changed elsewhere", "This plan was sent to the venue, so it cannot be changed now. Your changes since then are kept on this device.", ["Withdraw and keep my changes", "Show the sent plan", "Keep it as a new plan"]],
    ["view-only", "sent", "View only: sent to the venue", null, []],
    ["view-only", "in-review", "View only: in review", null, []],
    ["view-only", "approved", "View only: approved", null, []],
    ["view-only", "archived", "View only: archived", null, []],
    ["view-only", "snapshot", "View only: the version that was sent", null, []],
    ["view-only", "saving-not-open", "View only: saving is not open yet", null, []],
    ["view-only", "refused-layout", "View only: this plan cannot be shown exactly", null, []],
    ["view-only", "newer-document", "View only", null, []],
    ["view-only", "too-many-pieces", "View only: this plan has 1,012 pieces. Venviewer keeps up to 1,000.", null, []],
    ["view-only", "older-table-numbers", "View only: this plan's tables would be numbered differently", null, []],
  ];

  it("the table has every row that can be asked for", () => {
    expect(TABLE.map(([state, cause]) => (cause === "" ? state : `${state} ${cause}`)).sort()).toEqual([...rows].sort());
  });

  it.each(TABLE)("%s %s", async (state, cause, words, detail, actions) => {
    const page = await pageAt("dinner");
    const heard: string[] = [];
    page.plan.status.subscribe((status) => { heard.push(status.words); });
    page.kit.status(state, cause);
    const shown = page.plan.status.get();
    expect({ state: shown.state, cause: shown.cause, words: shown.words }).toEqual({ state, cause: state === "view-only" || cause === "" ? null : cause, words });
    if (detail !== null) expect(shown.detail).toBe(detail);
    expect(shown.actions.map(({ label }) => label)).toEqual(actions);
    expect(heard.at(-1)).toBe(words);
    expect(page.kit.report().said).toContain(words);
    page.kit.status();
    expect(page.plan.status.get().words).toBe("Saved");
    expect(heard.at(-1)).toBe("Saved");
  });

  it("a row there is none of is refused in words", async () => {
    const page = await pageAt("dinner");
    expect(() => { page.kit.status("saved", "offline"); }).toThrow("The table has no row \"saved offline\"");
  });
});

describe("what the report holds", () => {
  it("a call on the browser's own storage for a plan's record, and none for a preference", async () => {
    const page = await pageAt("dinner");
    localStorage.setItem("vv:hall-review:06:2:room/somebody", "x");
    localStorage.getItem("vv:studio:motion");
    sessionStorage.removeItem("vv:studio:layout-trial");
    page.kit.watch(localStorage).clear();
    const { rawStorage, entryBeforeOpen } = page.kit.report();
    expect(rawStorage.slice(0, 2)).toEqual([{ key: "vv:hall-review:06:2:", call: "write" }, { key: "vv:studio:layout-trial", call: "remove" }]);
    expect(rawStorage.slice(2).every(({ call }) => call === "clear")).toBe(true);
    expect(rawStorage.length).toBeGreaterThan(2);
    expect(entryBeforeOpen).toBe(false);
  });

  it("a plain property on the browser's own storage is a call like the others, until the ear is taken away", () => {
    const own: Record<string, unknown> = { "vv:hall-review:06:2:room/somebody": "x" };
    const page = { localStorage: own };
    const heard: string[][] = [];
    const away = watchPage(page, (key, call) => { heard.push([key, call]); });
    page.localStorage["vv:hall-review:06:2:room/somebody"] = "y";
    delete page.localStorage["vv:bridge:1:somebody"];
    page.localStorage["vv:studio:motion"] = "calm";
    expect(heard).toEqual([["vv:hall-review:06:2:", "write"], ["vv:bridge:1:", "remove"]]);
    away();
    expect(page.localStorage).toBe(own);
    page.localStorage["vv:hall-review:06:2:room/somebody"] = "z";
    expect(heard).toHaveLength(2);
  });

  it("a change within another is told once, with the one it is in, and a refusal once however far out it is thrown on", async () => {
    const page = await pageAt("dinner");
    page.kit.forget();
    page.change("two at once", (tx) => {
      page.put(tx, (now) => now.map((one, index) => (index === 0 ? moved(one) : one)));
      page.change("the one within", () => { page.plan.store.write("count", "9"); });
    });
    expect(page.kit.report().notices.map(({ label }) => label)).toEqual(["two at once"]);
    page.kit.forget();
    page.change("a name nobody agreed", (tx) => { tx.write("something else", "x"); });
    expect(page.kit.report().calls.filter(({ refused }) => refused !== null)).toEqual([{ name: "something else", call: "write", refused: "unknown-name" }]);
  });

  it("a call before open has answered is told apart", async () => {
    const page = await pageAt("dinner", { before: () => { localStorage.getItem("vv:trades-hall:06:event:anything"); } });
    expect(page.kit.report().entryBeforeOpen).toBe(true);
  });

  it("names and counts, and no word that a person wrote", async () => {
    const page = await pageAt("dinner");
    page.change("cards", page.save('{"cards":["Morag at the top table"]}'));
    const report = page.kit.report();
    const written = JSON.stringify(report);
    for (const text of ["Speeches from here", "Top table", "Low winter greens", "Morag"]) expect(written).not.toContain(text);
    expect(report.notes).toBe(2);
    expect([report.holdsWords("Speeches from here. Keep the view to the fireplace clear."), report.holdsWords("2 notes will go")]).toEqual([true, false]);
  });

  it("what was done before it was told to forget is left out, and what has changed since is told against then", async () => {
    const page = await pageAt("dinner");
    nudge(page);
    expect(page.kit.report().records.filter(({ same }) => !same).map(({ name }) => name)).toEqual(["room"]);
    page.kit.forget();
    expect(page.kit.report()).toMatchObject({ calls: [], notices: [], rawStorage: [] });
    expect(page.kit.report().records.every(({ same }) => same)).toBe(true);
  });

  it("what Studio keeps for one tab is counted, and is no change of the plan", async () => {
    const page = await pageAt("dinner");
    page.plan.tab.write("undo/room", "[]");
    expect(page.kit.report()).toMatchObject({ notices: [], calls: [{ name: "undo/room", call: "write", refused: null }] });
  });

  it("a button that was pressed, and where it led", async () => {
    const { outcome, kit } = await pageAt("dinner", { before: (kit) => { kit.answer("no-access", "sign-in"); } });
    const [first] = outcome.actions;
    await outcome.act(first?.id ?? "");
    await kit.tick(0);
    expect(kit.report().chosen).toEqual([first?.id]);
    expect(kit.report().left[0]).toMatch(/^\/login\?returnTo=/u);
  });
});

describe("what Studio is handed is the bridge's own", () => {
  it("the plan's facts are read again each time, through the kit's ear as well", async () => {
    const page = await pageAt("older-table-2");
    expect([page.plan.about.format, page.plan.tableNumbering]).toEqual([1, "differs"]);
    // The first plan of the older planner's whose signs say what the bridge counts.
    let [agrees, named] = [page, ""];
    for (const name of FIRST_PLAN_NAMES) if (agrees.plan.tableNumbering !== "agrees") {
      const next = await pageAt(name);
      if (next.outcome.plan !== null) [agrees, named] = [next, name];
    }
    expect([agrees.plan.tableNumbering, agrees.plan.about.format]).toEqual(["agrees", 1]);
    expect(agrees.kit.report().signs).toBeNull();
    agrees.plan.signs([]);
    expect([agrees.plan.tableNumbering, agrees.plan.status.get().readOnly?.reason, agrees.kit.report().signs]).toEqual(["differs", "older-table-numbers", []]);
    // Once a change of it is saved, it is no longer a plan of the older planner's.
    const saved = await pageAt(named);
    expect([nudge(saved), saved.plan.about.format]).toEqual([true, 1]);
    await saved.kit.tick(5_000);
    expect([saved.plan.status.get().words, saved.plan.about.format]).toEqual(["Saved", 2]);
  });

  it("a row that is called up says where the work is: in this tab, once the device is full", async () => {
    const page = await pageAt("dinner");
    page.kit.status("not-saved", "offline");
    expect(page.plan.status.get()).toMatchObject({ words: "Offline: kept on this device", keptOn: "device" });
    page.kit.status();
    page.kit.device("full", 1);
    page.plan.store.write("event", "{}");
    page.kit.status("not-saved", "offline");
    expect(page.plan.status.get()).toMatchObject({ words: "Offline: kept in this tab", keptOn: "tab", deviceOnly: ["Event details stay in this tab"] });
  });

  it("an address that can be no plan's is not found, whatever is served", async () => {
    for (const ref of ["", "event22", "EVENT2"]) {
      const page = await pageAt("dinner", { request: { ref } });
      expect([page.outcome.kind, page.outcome.code, page.outcome.plan]).toEqual(["not-found", "not-found", null]);
    }
  });
});
