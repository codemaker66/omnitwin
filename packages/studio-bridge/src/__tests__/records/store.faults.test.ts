import { describe, expect, it } from "vitest";
import { scopeOf } from "../../core/records/scope.js";
import type { DeviceLook } from "../../core/records/types.js";
import { documentOf, OTHER_PLAN, piece, pieceId, PLAN } from "../../model/protocol/made-up.js";
import { VENUE } from "../../model/protocol/server.js";
import { atEveryWrite, Device, type Met } from "../../model/records/device.js";
import type { Receipt } from "../../ports/studio-surface.js";
import { ANNAS, changed, edit, Page, recordOf, refusal, SAVED } from "./a-page.js";

// ---------------------------------------------------------------------------
// The records on a device that fails: at each write of a change, in each way a
// browser can fail at one, the page dying there among them. Whoever opens the
// plan next finds a whole state of it, the one before or the one after. What
// this page shows is never less than the person has done, and "kept" is said of
// nothing the device does not give back.
// ---------------------------------------------------------------------------

const PLACED = documentOf(piece(1, { notes: "By the door" }), piece(2));
const NEWER = documentOf(piece(1, { positionX: 9 }), piece(3));
const SETS = (first: string, second: string): string => JSON.stringify({ version: 1, current: [[first, second]], prior: [] });
const NOTHING: DeviceLook["copy"] = null;

/** The plan is on the device with a guest list beside it, and it was opened once. */
function withPlan(): Device {
  const device = new Device();
  const store = new Page(device).place(PLACED).start();
  store.write("list", "Ada, Grace");
  store.write("groups", SETS(pieceId(1), pieceId(2)));
  return device;
}
/** The records somebody finds who opens the plan next, on a device that works again. */
function next(device: Device, scope = ANNAS): { readonly look: DeviceLook; readonly texts: readonly (string | null)[] } {
  const works = device.copy();
  works.refuses = false;
  const one = new Page(works);
  const store = one.records.openStore({ scope, held: { token: "none", ids: [] }, readOnly: () => false, onCommit: () => undefined, onKeptOn: () => undefined, onOtherTab: () => undefined, onSaid: () => undefined }).store;
  const { mark: _mark, ...look } = one.look(scope);
  return { look: { ...look, mark: "" }, texts: ["room", "groups", "count", "seed", "list", "cards"].map((name) => store.read(name)) };
}
/** Each failure of an act, with what the next one finds after it: the state before the act or the one after it, whole. */
function met<Answer>(before: Device, act: (page: Page) => Answer, each: (one: Met<Answer> & { readonly page: Page; readonly name: string; readonly now: "before" | "after" }) => void, scope = ANNAS): void {
  const done = before.copy();
  act(new Page(done));
  const [was, is] = [next(before, scope), next(done, scope)];
  expect(is).not.toEqual(was);
  let page = new Page(new Device());
  const all = atEveryWrite(before, (tab) => {
    page = new Page(tab.device, tab);
    return [page, act(page)] as const;
  });
  const seen = new Set<string>();
  for (const one of all) {
    const name = `${one.trouble} at write ${String(one.write)}`;
    const now = next(one.device, scope);
    const which = JSON.stringify(now) === JSON.stringify(is) ? "after" : "before";
    if (which === "before") expect(now, name).toEqual(was);
    expect(one.threw, name).toBeNull();
    seen.add(which);
    each({ ...one, answer: one.answer?.[1], page: one.answer?.[0] ?? page, name, now: which });
  }
  expect([...seen].sort()).toEqual(["after", "before"]);
}

describe("a change of Studio's on a device that fails at any write of it", () => {
  const act = (page: Page): { readonly receipt: Receipt | null; readonly shown: readonly (string | null)[]; readonly told: readonly unknown[]; readonly keptOn: string } => {
    const store = page.start();
    const receipt = store.transaction("a chair change", (tx) => {
      edit(tx);
      tx.write("groups", SETS(pieceId(2), pieceId(1)));
      tx.write("cards", "Ada at 1");
      tx.remove("list");
    });
    return { receipt, shown: ["room", "groups", "list", "cards"].map((name) => store.read(name)), told: [...page.told], keptOn: store.keptOn };
  };
  const whole = act(new Page(withPlan()));

  it("the whole change or none of it is on the device, and this page has the whole of it either way", () => {
    met(withPlan(), act, ({ answer, name, trouble }) => {
      if (trouble === "dies") expect(answer, name).toBeUndefined();
      else expect(answer?.shown, name).toEqual(whole.shown);
    });
  });

  it("\"kept\" is said when the device gives the whole of it back, and otherwise that it is in this tab: once, and before the change is told", () => {
    const ways = new Set<string>();
    met(withPlan(), act, ({ answer, name, now, device }) => {
      if (answer === undefined) return;
      const { receipt, told, keptOn } = answer;
      const kept = receipt?.durable === true;
      expect(now, name).toBe(kept ? "after" : "before");
      const commit = ["commit", "room", "groups", "cards", "list"];
      const lost = ["kept on", "tab"];
      // A device that gives nothing back any more once it had the change: that is said when it is found.
      expect([keptOn, told], name).toEqual(!kept ? ["tab", [lost, commit]] : device.refuses ? ["tab", [commit, lost]] : ["device", [commit]]);
      expect(receipt?.names, name).toEqual(["room", "groups", "cards", "list"]);
      ways.add(keptOn);
    });
    expect([...ways].sort()).toEqual(["device", "tab"]);
  });

  it("one record by itself: the same", () => {
    met(withPlan(), (page) => {
      const store = page.start();
      return { receipt: edit(store) as Receipt, room: store.read("room"), rev: JSON.parse(store.read("room") ?? "") as { readonly rev: number } };
    }, ({ answer, name, now, device }) => {
      if (answer === undefined) return;
      expect(answer.rev.rev, name).toBe(3);
      if (answer.receipt.durable) expect(now, name).toBe("after");
      else if (!device.refuses) expect(now, name).toBe("before");
    });
  });
});

describe("what the bridge puts under Studio, on a device that fails at any write of it", () => {
  const undone = (page: Page): unknown => {
    const store = page.start();
    store.tab.write("undo/room", "rooms");
    return store;
  };
  const place = (orInTab: boolean) => (page: Page): string => page.records.place({ scope: ANNAS, over: page.look().mark, put: { kind: "document", document: NEWER, savedAt: SAVED }, record: recordOf(NEWER, { revision: 8 }), orInTab });
  const digestOf = (look: DeviceLook): unknown => (look.copy?.kind === "document" ? look.copy.digest : look.copy);
  /** What the device's records make before any of this. */
  const asItWas = digestOf(new Page(withPlan()).look());
  const baseOf = (look: DeviceLook): unknown => (look.bridge.kind === "record" ? look.bridge.record.base?.digest : look.bridge);

  it("a version of the server's: with its record, or neither; and where the tab's memory will do, it is there with everything else of the plan's", () => {
    met(withPlan(), place(true), ({ answer, page, name, now }) => {
      if (answer === undefined) return;
      expect(answer, name).toBe("placed");
      const look = page.look();
      expect([digestOf(look), baseOf(look), look.names], name).toEqual([recordOf(NEWER).base?.digest, recordOf(NEWER).base?.digest, ["list"]]);
      if (look.keptOn === "device") expect(now, name).toBe("after");
    });
  });

  it("just before a reload the tab's memory is no place for it: it is refused, and this page has what it had", () => {
    met(withPlan(), place(false), ({ answer, page, name, now, device }) => {
      if (answer === undefined) return;
      const look = page.look();
      if (answer === "placed") expect([now, digestOf(look)], name).toEqual(["after", recordOf(NEWER).base?.digest]);
      else {
        expect([answer, digestOf(look), baseOf(look)], name).toEqual(["refused", asItWas, recordOf(PLACED).base?.digest]);
        if (!device.refuses) expect([now, look.keptOn], name).toEqual(["before", "device"]);
      }
    });
  });

  it("words taken out, and ids made anew: the same, with everything that names a piece", () => {
    const words = (page: Page): string => page.records.rewrite(ANNAS, page.look().mark, [{ id: pieceId(1), field: "notes", text: null }], () => recordOf(PLACED, { removals: 2 }), false);
    met(withPlan(), words, ({ answer, name, now, device }) => {
      if (answer === "placed") expect(now, name).toBe("after");
      if (answer === "refused" && !device.refuses) expect(now, name).toBe("before");
    });
    let made = 0;
    const renew = (page: Page): boolean => page.records.renew(ANNAS, [pieceId(1)], () => pieceId(90 + (made += 1)));
    const before = withPlan();
    for (const { answer, device, write, trouble } of atEveryWrite(before, (tab) => renew(new Page(tab.device, tab)))) {
      const { texts: [room = null, groups = null] } = next(device);
      const ids = (JSON.parse(room ?? "") as { readonly objects: readonly { readonly id: string }[] }).objects.map(({ id }) => id);
      expect(groups, `${trouble} at write ${String(write)}`).toBe(SETS(ids[0] ?? "", ids[1] ?? ""));
      if (!device.refuses && answer !== undefined) expect(ids.includes(pieceId(1)), `${trouble} at write ${String(write)}`).toBe(!answer);
    }
  });

  it("a copy for a new plan: all of it under that plan, or nothing there and nothing in this tab either; and the copy it was made from is as it was", () => {
    const to = scopeOf("anna", VENUE.id, OTHER_PLAN);
    const before = withPlan();
    const here = JSON.stringify(next(before));
    met(before, (page) => {
      let made = 0;
      return page.records.renewInto(ANNAS, to, recordOf(PLACED), () => pieceId(50 + (made += 1)));
    }, ({ answer, page, name, now, device }) => {
      expect(JSON.stringify(next(device)), name).toBe(here);
      if (answer === undefined) return;
      if (answer) expect(now, name).toBe("after");
      else if (!device.refuses) expect([now, page.look(to).copy, page.look(to).keptOn, page.look().keptOn], name).toEqual(["before", NOTHING, "device", "device"]);
    }, to);
  });

  it("the bridge's own record by itself: false where the device did not give it back, and then the whole copy is this tab's, as it stood", () => {
    met(withPlan(), (page) => page.records.write(ANNAS, recordOf(PLACED, { revision: 8 })), ({ answer, page, name, now }) => {
      if (answer === undefined) return;
      const look = page.look();
      expect([look.bridge.kind === "record" ? look.bridge.record.base?.revision : null, look.keptOn, digestOf(look), look.names], name).toEqual([8, answer ? "device" : "tab", asItWas, ["list"]]);
      if (answer) expect(now, name).toBe("after");
    });
  });

  it("what the tab remembers for an undo goes with the records it was made under, also when the page dies in between, and in every other tab", () => {
    for (const { device, tab, write, trouble, answer } of atEveryWrite(withPlan(), (own) => {
      const page = new Page(own.device, own);
      undone(page);
      return place(true)(page);
    })) {
      const name = `${trouble} at write ${String(write)}`;
      device.refuses = false;
      const page = new Page(device, answer === undefined ? tab.reload() : null);
      const revision = baseOf(page.look()) === recordOf(NEWER).base?.digest ? "newer" : "as it was";
      const again = page.start();
      if (revision === "newer") expect(again.tab.read("undo/room"), name).toBeNull();
    }
    const one = new Page(withPlan());
    const other = new Page(one.device);
    const theirs = other.start();
    theirs.tab.write("undo/room", "rooms");
    expect(place(true)(one)).toBe("placed");
    expect([theirs.tab.read("undo/room"), theirs.tab.names()]).toEqual([null, []]);
    theirs.tab.write("undo/room", "of the newer one");
    expect(theirs.tab.read("undo/room")).toBe("of the newer one");
  });
});

describe("once the device would not keep a change", () => {
  /** A page whose device is full, with a change in this tab only. */
  function inTab(): { readonly page: Page; readonly store: ReturnType<Page["start"]>; readonly kept: readonly (readonly [string, string])[] } {
    const page = new Page(withPlan());
    const store = page.start();
    page.device.room = page.device.size();
    const kept = [...page.device.kept];
    edit(store, (objects) => [...objects, { ...objects[1], id: pieceId(7) }]);
    return { page, store, kept };
  }

  it("the plan is this tab's from then on, every record of it, and nothing of it reaches the device while the page lives, also when there is room again", () => {
    const { page, store, kept } = inTab();
    page.device.room = null;
    expect(edit(store)).toEqual({ durable: false, names: ["room"], joined: false });
    store.write("list", "Ada");
    expect(page.records.write(ANNAS, recordOf(PLACED, { revision: 8 }))).toBe(false);
    page.records.say(ANNAS, "told", "to nobody");
    expect([[...page.device.kept], store.read("list"), store.names(), page.look().keptOn, page.records.said(ANNAS, "told")]).toEqual([kept, "Ada", ["groups", "list", "room", "seed"], "tab", null]);
    expect(page.told.filter(([what]) => what === "kept on")).toEqual([["kept on", "tab"]]);
    expect(page.studio).toEqual(["tab"]);
    expect([store.keptOn, page.look().copy]).toEqual(["tab", expect.objectContaining({ kind: "document", pieces: 3 })]);
  });

  it("what another tab writes, or the browser clears, is told to nobody here and changes nothing: the two are never mixed", () => {
    const { page, store } = inTab();
    page.device.room = null;
    const before = [store.read("room"), page.look().mark, page.told.length];
    const other = new Page(page.device);
    edit(other.start());
    page.tab.hear();
    expect([store.read("room"), page.look().mark, page.told.length]).toEqual(before);
    page.device.clear({ told: true });
    page.tab.hear();
    expect([store.read("room"), page.look().mark, page.told.length]).toEqual(before);
    expect(refusal(() => edit(store))).toBe("nothing");
  });

  it("what another tab had written just before has come into this one with the rest: Studio is told of it, and of nothing after it", () => {
    const page = new Page(withPlan());
    const store = page.start();
    const other = new Page(page.device).start();
    edit(other);
    page.device.room = page.device.size();
    expect(page.records.write(ANNAS, recordOf(PLACED, { revision: 1000 }))).toBe(false);
    page.device.room = null;
    page.tab.hear();
    const theirs = other.read("room");
    expect([store.keptOn, store.read("room"), page.studio]).toEqual(["tab", theirs, ["tab", { names: ["room"], origin: "other-tab", cleared: false }]]);
    edit(other);
    page.device.clear({ told: true });
    page.tab.hear();
    expect([store.read("room"), page.studio.length]).toEqual([theirs, 2]);
  });

  it("the browser had cleared everything just before, and this page had not heard of it: the plan is not in this tab either, and Studio is told that it is gone", () => {
    const page = new Page(withPlan());
    const store = page.start();
    page.device.clear({ told: true });
    page.device.room = 0;
    expect(page.records.write(ANNAS, recordOf(PLACED))).toBe(false);
    page.tab.hear();
    const gone = { names: [], origin: "other-tab", cleared: true };
    expect([store.keptOn, store.read("room"), page.told.at(-1), page.studio]).toEqual(["tab", null, ["other tab", "cleared"], ["tab", gone]]);
  });

  it("before Studio starts a newer version still takes its place there; just before a reload nothing does", () => {
    const { page } = inTab();
    const placing = (orInTab: boolean) => ({ scope: ANNAS, over: page.look().mark, put: { kind: "document", document: NEWER, savedAt: SAVED }, record: recordOf(NEWER), orInTab } as const);
    expect(page.records.place(placing(false))).toBe("refused");
    expect(page.records.rewrite(ANNAS, page.look().mark, [], () => recordOf(PLACED), false)).toBe("refused");
    expect(page.records.renew(ANNAS, [pieceId(1)], () => pieceId(70))).toBe(false);
    expect(page.look().copy).toMatchObject({ pieces: 3 });
    expect(page.records.place(placing(true))).toBe("placed");
    expect([page.look().copy, page.look().keptOn, page.look().names]).toEqual([expect.objectContaining({ pieces: 2, digest: recordOf(NEWER).base?.digest }), "tab", ["list"]]);
  });
});

describe("a device that gives nothing back", () => {
  it("from the start: no call throws, nothing is said to be there, and what is placed is this tab's", async () => {
    const device = new Device();
    device.refuses = true;
    const page = new Page(device);
    const { records } = page;
    records.remember({ planId: PLAN, code: "event2", venueId: VENUE.id });
    records.rememberPerson("anna");
    records.say(ANNAS, "told", "x");
    expect([records.known(PLAN), records.lastPerson(), records.said(ANNAS, "told"), records.beside(PLAN, "anna")]).toEqual([null, null, null, { olderOwn: false, olderNobodys: false, studioDraft: false }]);
    expect(page.look()).toMatchObject({ copy: null, bridge: { kind: "none" }, keptOn: "tab", names: [], writtenAt: null });
    page.place(PLACED);
    const store = page.start();
    store.tab.write("undo/room", "rooms");
    expect([edit(store), store.keptOn, store.tab.read("undo/room")]).toEqual([{ durable: false, names: ["room"], joined: false }, "tab", "rooms"]);
    expect(await records.setAside(ANNAS, { id: "one", at: SAVED, until: SAVED, why: "mine" }, { kind: "copy" })).toBeNull();
    expect([await records.versionsAside(ANNAS), await records.rewriteAside(ANNAS, "one", [], recordOf(PLACED))]).toEqual([[], false]);
    await records.forgetAside(ANNAS, "one");
  });

  it("from a moment while the page is open: everything of the plan's that this page last had is still there, and Studio and the bridge are told where it is", () => {
    for (const first of ["read", "write", "look", "names"] as const) {
      const page = new Page(withPlan());
      const store = page.start();
      page.device.refuses = true;
      if (first === "read") expect(store.read("list")).toBe("Ada, Grace");
      if (first === "write") expect(edit(store)).toMatchObject({ durable: false });
      if (first === "look") expect(page.look()).toMatchObject({ keptOn: "tab", copy: { pieces: 2 } });
      if (first === "names") expect(store.names()).toEqual(["groups", "list", "room", "seed"]);
      expect([store.read("list"), store.read("groups"), page.look().bridge.kind, page.look().keptOn], first).toEqual(["Ada, Grace", SETS(pieceId(1), pieceId(2)), "record", "tab"]);
      expect([page.told.filter(([what]) => what === "kept on"), page.studio], first).toEqual([[["kept on", "tab"]], ["tab"]]);
    }
  });

  it("found out by the bridge itself, or between its last look and the store's opening: it is told all the same, once, and after what it was doing", async () => {
    const moments: Readonly<Record<string, (page: Page) => void>> = {
      "at a look": (page) => {
        page.start();
        page.device.refuses = true;
        page.look();
      },
      "at a record of its own": (page) => {
        page.start();
        page.device.refuses = true;
        page.records.write(ANNAS, recordOf(PLACED));
      },
      "at a version to be set aside": (page) => {
        page.start();
        page.device.refuses = true;
        void page.records.setAside(ANNAS, { id: "one", at: SAVED, until: SAVED, why: "mine" }, { kind: "copy" });
      },
      "at a change that may not go into the page's memory": (page) => {
        page.start();
        const { mark } = page.look();
        page.device.refuses = true;
        expect(page.records.rewrite(ANNAS, mark, [], () => recordOf(PLACED), false)).toBe("refused");
      },
      "before the store was open": (page) => {
        const look = page.look();
        page.device.refuses = true;
        page.start({}, look);
      },
    };
    for (const [moment, comes] of Object.entries(moments)) {
      const page = new Page(withPlan());
      comes(page);
      expect(page.told, moment).toEqual([]);
      await Promise.resolve();
      expect([page.told, page.look().keptOn, page.studio], moment).toEqual([[["kept on", "tab"]], "tab", ["tab"]]);
    }
  });

  it("a store that was closed by then hears nothing more", async () => {
    const page = new Page(withPlan());
    const store = page.start();
    page.device.refuses = true;
    page.look();
    store.end();
    await Promise.resolve();
    expect([page.told, page.studio]).toEqual([[], []]);
  });
});

describe("a crash, and what the next page is told", () => {
  it("opening finds the copy and the bridge's record of one moment, before Studio starts and without writing anything", () => {
    for (const { device, tab, write } of atEveryWrite(withPlan(), (own) => {
      const store = new Page(own.device, own).start();
      return store.transaction("both", (tx) => {
        edit(tx);
        tx.write("groups", SETS(pieceId(2), pieceId(1)));
      });
    }, ["dies"])) {
      const page = new Page(device, tab.reload());
      const { copy } = page.look();
      const moved = copy?.kind === "document" && copy.document.room.pieces[0]?.positionX === 1;
      expect([copy?.kind, copy?.kind === "document" ? copy.document.rigidGroups?.current : null, page.tab.writes], String(write)).toEqual(["document", [moved ? [pieceId(2), pieceId(1)] : [pieceId(1), pieceId(2)]], 0]);
      const store = page.start();
      expect(refusal(() => store.write("room", changed(store.read("room")))), String(write)).toBe("nothing");
      expect([...device.kept.keys()].filter((key) => key.endsWith("journal")), String(write)).toEqual([]);
    }
  });

  it("a change that a later version of this code wrote down, and never finished, is not guessed at: the copy cannot be read, and a version that is placed takes its place whole", async () => {
    const page = new Page(withPlan());
    const journal = `vv:bridge:1:${ANNAS.id}/bridge/journal`;
    page.device.kept.set(journal, "{\"v\":2}");
    expect(page.look()).toMatchObject({ bridge: { kind: "unreadable" }, copy: { kind: "fault", fault: "room-unreadable" } });
    expect(page.records.rewrite(ANNAS, page.look().mark, [], () => recordOf(PLACED), true)).toBe("refused");
    expect([page.records.write(ANNAS, recordOf(PLACED)), page.device.kept.get(journal)]).toEqual([false, "{\"v\":2}"]);
    expect(await page.records.setAside(ANNAS, { id: "one", at: SAVED, until: "2027-01-23T09:30:00.000Z", why: "unreadable" }, { kind: "copy" })).toEqual({ mark: page.look().mark });
    expect([...page.device.large.values()].map((text) => JSON.parse(text) as unknown)).toEqual([expect.objectContaining({ change: "{\"v\":2}", record: null, room: page.kept("room") })]);
    page.place(NEWER);
    expect(page.look()).toMatchObject({ bridge: { kind: "record" }, copy: { kind: "document", digest: recordOf(NEWER).base?.digest } });
  });

  it("the same, come while a page is open: nothing more is kept from there, Studio is told so at each change, and nobody hears of one", () => {
    const page = new Page(withPlan());
    const store = page.start();
    const journal = `vv:bridge:1:${ANNAS.id}/bridge/journal`;
    page.device.kept.set(journal, "{\"v\":2}");
    const before = [...page.device.kept];
    expect([refusal(() => edit(store)), refusal(() => store.write("list", "x")), refusal(() => store.remove("list"))]).toEqual(["rolled-back", "rolled-back", "rolled-back"]);
    expect([[...page.device.kept], page.told, page.studio, store.read("list"), store.keptOn]).toEqual([before, [], [], "Ada, Grace", "device"]);
  });
});
