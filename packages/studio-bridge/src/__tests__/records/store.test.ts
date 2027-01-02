import { describe, expect, it } from "vitest";
import { deviceKey } from "../../core/records/scope.js";
import { removeCleanCopiesOf } from "../../core/records/sign-out.js";
import { documentOf, piece, pieceId } from "../../model/protocol/made-up.js";
import { Device } from "../../model/records/device.js";
import { ANNAS, changed, edit, Page, recordOf, refusal, SAVED } from "./a-page.js";
import { heldBase, heldMember } from "./documents.js";
import { withGlobals } from "./beside.js";

// ---------------------------------------------------------------------------
// The store Studio is handed, on a device that does what it is asked. What it
// says of itself is in the interface the two sides keep, sections 4.3 to 4.10.
// ---------------------------------------------------------------------------

const PLACED = documentOf(piece(1), piece(2, { label: "Table 2" }));
const page = (): Page => new Page(new Device()).place(PLACED);

describe("what is written and what is read", () => {
  it("the same text out, letter for letter", () => {
    const one = page();
    const store = one.start();
    for (const text of ["{\"title\": \"Zoë's  dinner\"}", "\u{1F384}", " ", "", "\ud800 half a letter", "null", "line\r\nbreak\u2028"]) {
      expect(store.write("event", text)).toEqual({ durable: true, names: ["event"], joined: false });
      expect([store.read("event"), one.kept("event")]).toEqual([text, text]);
    }
    const spaced = `${changed(store.read("room"))}  `;
    store.write("room", spaced);
    expect(store.read("room")).toBe(spaced);
  });

  it("a name that is not on the list is refused, and so is one of the other store's, and a browser's key", () => {
    const one = page();
    const store = one.start();
    const before = [...one.device.kept];
    for (const name of ["", "scenes/a", "printed/a", "meal/a", "light", "undo/room", "trial", "rooms", "room/2", "__proto__", "base", deviceKey(ANNAS, "studio", "room"), "market2"]) {
      expect([refusal(() => store.read(name)), refusal(() => store.write(name, "x")), refusal(() => store.remove(name))], name).toEqual(["unknown-name", "unknown-name", "unknown-name"]);
    }
    for (const name of ["room", "groups", "count", "seed", "event", "list", "cards", "setups", "market", "market/a", "people", "people/a", "request", "request/a", "printed", "meal", "scenes", "scenes:working", "lighting", "lighting/a", "marks"]) expect(refusal(() => store.read(name)), name).toBe("nothing");
    expect([refusal(() => store.tab.read("room")), refusal(() => store.tab.write("event", "x"))]).toEqual(["unknown-name", "unknown-name"]);
    expect([...one.device.kept]).toEqual(before);
  });

  it("the names there are, by how they begin and in order, and none of another plan's or another person's", () => {
    const device = new Device();
    const other = { ...ANNAS, id: ANNAS.id.replace("anna", "ben"), person: "ben" };
    new Page(device).place(PLACED, {}, other).start({ scope: other }).write("list", "Ben's guests");
    const one = new Page(device).place(PLACED);
    const store = one.start();
    store.write("market/b", "2");
    store.write("market", "0");
    store.write("market/a", "1");
    expect([store.names(), store.names("market"), store.names("market/"), store.names("list"), store.read("list")]).toEqual([
      ["market", "market/a", "market/b", "room", "seed"], ["market", "market/a", "market/b"], ["market/a", "market/b"], [], null,
    ]);
    store.transaction("inside", (tx) => {
      tx.remove("market");
      tx.write("cards", "x");
      expect(tx.names()).toEqual(["cards", "market/a", "market/b", "room", "seed"]);
      return false;
    });
    expect(store.names("market")).toEqual(["market", "market/a", "market/b"]);
  });
});

describe("a transaction", () => {
  it("commits whole, with one notice of what changed in the order it was written, and none when nothing did", () => {
    const one = page();
    const store = one.start();
    const room = changed(store.read("room"));
    expect(store.transaction("a chair change", (tx) => {
      tx.write("cards", "c1");
      tx.write("room", room);
      tx.write("list", "l1");
      tx.write("cards", "c2");
      tx.remove("market");
    })).toEqual({ durable: true, names: ["cards", "room", "list"], joined: false });
    expect([store.read("cards"), store.read("room"), store.read("list")]).toEqual(["c2", room, "l1"]);
    expect(store.transaction("the same again", (tx) => tx.write("cards", "c2"))).toEqual({ durable: true, names: [], joined: false });
    store.write("list", "l1");
    store.transaction("nothing", () => undefined);
    expect([one.told, one.studio]).toEqual([[["commit", "cards", "room", "list"]], []]);
  });

  it("sees what it wrote itself, and nobody else does before it is over", () => {
    const one = page();
    const store = one.start();
    store.write("event", "before");
    store.transaction("inside", (tx) => {
      tx.write("event", "inside");
      expect([tx.read("event"), store.read("event"), one.kept("event")]).toEqual(["inside", "inside", "before"]);
      tx.remove("event");
      expect(tx.read("event")).toBeNull();
    });
    expect(one.kept("event")).toBeNull();
  });

  it("that answers false is undone whole, and throws nothing; any other answer commits", () => {
    const one = page();
    const store = one.start();
    const before = [...one.device.kept];
    expect(store.transaction("undone", (tx) => {
      edit(tx);
      tx.write("list", "names");
      return false;
    })).toBeNull();
    expect([[...one.device.kept], one.told, store.lastRefusal]).toEqual([before, [], null]);
    for (const answer of [undefined, null, 0, "", true]) expect(store.transaction("made", (tx) => {
      tx.write("list", String(answer));
      return answer;
    })?.names, String(answer)).toEqual(["list"]);
  });

  it("that throws is undone whole, and the error is Studio's own", () => {
    const one = page();
    const store = one.start();
    const before = [...one.device.kept];
    const theirs = new Error("Studio's own");
    expect(() => store.transaction("thrown", (tx) => {
      edit(tx);
      throw theirs;
    })).toThrow(theirs);
    expect([[...one.device.kept], one.told]).toEqual([before, []]);
    expect(edit(store)).toMatchObject({ joined: false, names: ["room"] });
  });

  it("inside another is part of it, and so is a write by itself: nothing is kept before the outer one is over", () => {
    const one = page();
    const store = one.start();
    const receipt = store.transaction("outer", () => {
      expect(store.write("event", "bare")).toEqual({ durable: false, names: ["event"], joined: true });
      expect(store.transaction("inner", (tx) => tx.write("list", "inner"))?.joined).toBe(true);
      expect([one.kept("event"), one.kept("list")]).toEqual([null, null]);
    });
    expect([receipt, one.told]).toEqual([{ durable: true, names: ["event", "list"], joined: false }, [["commit", "event", "list"]]]);
  });

  it("with a part that was undone, or refused, is undone whole, also when Studio's code goes on after it", () => {
    const parts: readonly ((store: ReturnType<Page["start"]>) => unknown)[] = [
      (store) => store.transaction("inner", () => false),
      (store) => { try { store.transaction("inner", () => { throw new Error("caught by Studio"); }); } catch { /* and goes on */ } },
      (store) => { try { store.write("something else", "x"); } catch { /* and goes on */ } },
    ];
    for (const [index, part] of parts.entries()) {
      const one = page();
      const store = one.start();
      const before = [...one.device.kept];
      expect(store.transaction("outer", (tx) => {
        edit(tx);
        part(store);
        return true;
      }), String(index)).toBeNull();
      expect([[...one.device.kept], one.told], String(index)).toEqual([before, []]);
      expect(refusal(() => edit(store))).toBe("nothing");
    }
  });
});

describe("what a store refuses, with nothing written", () => {
  /** Refused, and then the records are as they were and the bridge was told nothing. */
  function refused(one: Page, act: () => unknown): unknown {
    const before = [...one.device.kept];
    const told = one.told.length;
    const why = refusal(act);
    expect([[...one.device.kept], one.told.length]).toEqual([before, told]);
    return why;
  }

  it("a room with a piece gone whose note this reader was not given, one that is a stack member among them; moving it is no removal", () => {
    for (const { document, name } of [{ document: heldBase.asLink, name: "a base" }, { document: heldMember.asLink, name: "a member" }]) {
      const one = new Page(new Device()).place(document);
      const store = one.start();
      const heldIds = document.room.pieces.flatMap((base) => [base, ...(base.stacked ?? [])]).filter((base) => base.noteHeld === true).map(({ id }) => id);
      expect(heldIds.length, name).toBeGreaterThan(0);
      expect(refused(one, () => edit(store, (objects) => objects.flatMap((base) => {
        if (heldIds.includes(String(base["id"]))) return [];
        const { stacked, ...rest } = base;
        const left = (stacked as readonly { readonly id: string }[] | undefined ?? []).filter(({ id }) => !heldIds.includes(id));
        return [left.length === 0 ? rest : { ...rest, stacked: left }];
      }))), name).toBe("held-piece-removed");
      expect(refused(one, () => store.remove("room")), name).toBe("room-not-placed");
      expect(refusal(() => edit(store)), name).toBe("nothing");
      expect(refusal(() => edit(store, (objects) => [...objects].reverse())), name).toBe("nothing");
      // Unstacked, it stands in the room by itself.
      expect(refusal(() => edit(store, (objects) => objects.flatMap(({ stacked, ...base }) => [base, ...(stacked as readonly Record<string, unknown>[] | undefined ?? [])]))), name).toBe("nothing");
    }
  });

  it("anything of a page whose held pieces are not the scope's any more, though the plan is the same to the letter", () => {
    const device = new Device();
    const one = new Page(device).place(documentOf(piece(1), piece(2)));
    const store = one.start();
    const { records } = new Page(device);
    const record = recordOf(documentOf(piece(1), piece(2)));
    if (record.base === null) throw new Error("a record that was just read has a base");
    // Somebody wrote a note on a piece: no revision, no other digest, and one more piece that must not go.
    records.write(ANNAS, { ...record, base: { ...record.base, heldIds: [pieceId(2)], heldToken: "another" } });
    expect([refused(one, () => edit(store)), refused(one, () => store.write("list", "x"))]).toEqual(["stale-sidecar", "stale-sidecar"]);
    expect(refusal(() => store.read("room"))).toBe("nothing");
    expect(refusal(() => new Page(device).start().write("list", "x"))).toBe("nothing");
  });

  it("anything beside a record of the bridge's that a later version of it wrote, or that nobody can read: whose copy this is cannot be told then", () => {
    for (const text of ["{\"v\":2}", "{", ""]) {
      const one = page();
      const store = one.start();
      one.device.kept.set(`vv:bridge:1:${ANNAS.id}/bridge/base`, text);
      expect([refused(one, () => edit(store)), refused(one, () => store.write("list", "x"))], text).toEqual(["stale-sidecar", "stale-sidecar"]);
      expect([store.read("room") === null, one.device.kept.get(`vv:bridge:1:${ANNAS.id}/bridge/base`)], text).toEqual([false, text]);
    }
  });

  it("not a page whose own note is held since it was saved: it goes on, and when that piece goes the plan says what is in the way", () => {
    const one = page();
    const store = one.start();
    edit(store, (objects) => objects.map((base, index) => (index === 0 ? { ...base, notes: "By the door" } : base)));
    const record = recordOf(PLACED);
    if (record.base === null) throw new Error("a record that was just read has a base");
    one.records.write(ANNAS, { ...record, base: { ...record.base, heldIds: [pieceId(1)], heldToken: "with mine", texts: [...record.base.texts, { id: pieceId(1), field: "notes", text: "By the door" }] } });
    expect(refusal(() => edit(store))).toBe("nothing");
    // Studio was never told that the piece is held, so it could not say why it stays.
    expect(refusal(() => edit(store, (objects) => objects.slice(1)))).toBe("nothing");
    expect(one.look().copy).toMatchObject({ kind: "refused", why: "held-piece-missing" });
  });

  it("not a page that takes more pieces to be held than are any longer: it goes on, and lets none of them go", () => {
    const one = page();
    const store = one.start({ held: { token: "with two", ids: [pieceId(1), pieceId(2)] } });
    expect(refusal(() => edit(store))).toBe("nothing");
    expect(refused(one, () => edit(store, (objects) => objects.slice(1)))).toBe("held-piece-removed");
  });

  it("any write while the plan can only be looked at, in either store but for a ticket; and what stays on the device can still go", () => {
    let readOnly = false;
    const one = page();
    const store = one.start({ readOnly: () => readOnly });
    store.write("list", "names");
    store.write("market/a", "stalls");
    store.tab.write("visit", "ticket");
    readOnly = true;
    for (const [name, act] of Object.entries({
      room: () => edit(store), groups: () => store.write("groups", "{}"), list: () => store.write("list", "x"), "the room gone": () => store.remove("room"), "the count gone": () => store.remove("count"),
      "a transaction": () => store.transaction("both", (tx) => { tx.remove("list"); tx.write("cards", "x"); }), "an undo of the room": () => store.tab.write("undo/room", "x"), "an undo of the event": () => store.tab.write("undo/event", "x"),
    })) expect(refused(one, act), name).toBe("read-only");
    // To look at the plan in another view, and to try a set-up without keeping it, asks for no more than looking does.
    for (const ticket of ["visit", "trial", "crew"]) {
      store.tab.write(ticket, "another");
      expect([store.tab.read(ticket), store.tab.names(ticket)], ticket).toEqual(["another", [ticket]]);
    }
    // What somebody draws on the floor is no change of the plan, and theirs to take away again.
    expect([store.write("marks", "a line").names, one.kept("marks"), store.remove("marks").names, one.kept("marks")]).toEqual([["marks"], "a line", ["marks"], null]);
    expect([store.remove("list").names, store.transaction("an expiry", (tx) => tx.remove("market/a"))?.names, store.tab.remove("visit").names]).toEqual([["list"], ["market/a"], ["visit"]]);
    expect([one.kept("list"), one.kept("market/a"), store.read("room")]).toEqual([null, null, one.kept("room")]);
  });

  it("a change of the plan while the person is asked about words of it, also in a window that has not heard so yet; what stays on the device is written still", () => {
    const device = new Device();
    const [one, other] = [new Page(device).place(PLACED), new Page(device)];
    const [store, second] = [one.start(), other.start()];
    const { bridge } = one.look();
    if (bridge.kind !== "record") throw new Error("There is a record");
    const word = { id: pieceId(2), field: "label", text: "Table 2", instead: null, own: false } as const;
    one.records.write(ANNAS, { ...bridge.record, inDoubt: [word] }, false);
    for (const [page_, asked] of [[one, store], [other, second]] as const) {
      for (const [name, act] of Object.entries({ room: () => edit(asked), groups: () => asked.write("groups", "{}"), "the count gone": () => asked.remove("count"), "a transaction": () => asked.transaction("both", (tx) => { tx.write("groups", "{}"); tx.write("cards", "x"); }) })) {
        expect(refused(page_, act), name).toBe("read-only");
      }
    }
    expect(second.write("list", "names").names).toEqual(["list"]);
    one.records.write(ANNAS, { ...bridge.record, inDoubt: [] }, false);
    expect(refusal(() => edit(second))).toBe("nothing");
  });

  it("a room that counts from one, as Studio's own sample does, and one that could not be read again", () => {
    const one = page();
    const store = one.start();
    const room = JSON.parse(store.read("room") ?? "") as object;
    for (const text of [JSON.stringify({ ...room, rev: 1 }), JSON.stringify({ ...room, rev: 0 }), JSON.stringify({ ...room, rev: "3" }), "", "{", "null", "{\"objects\":[]}", JSON.stringify({ ...room, when: "" })]) {
      expect(refused(one, () => store.write("room", text)), text).toBe("room-not-placed");
    }
  });

  it("the room taken away: by itself, with everything else, or with nothing unsent in it", () => {
    const one = page();
    const store = one.start();
    expect(refused(one, () => store.remove("room"))).toBe("room-not-placed");
    edit(store);
    const edited = store.read("room");
    expect(refused(one, () => store.remove("room"))).toBe("room-not-placed");
    expect(refused(one, () => store.transaction("undo the first layout", (tx) => { for (const name of tx.names()) tx.remove(name); }))).toBe("room-not-placed");
    expect([store.read("room"), one.kept("room")]).toEqual([edited, edited]);
    // An empty plan is one that Studio may leave.
    expect(refusal(() => edit(store, () => []))).toBe("nothing");
  });

  it("the records a plan is sent from, where the bridge has placed none", () => {
    const one = new Page(new Device());
    const store = one.start();
    for (const act of [() => store.write("room", changed(JSON.stringify({ objects: [], rev: 4, when: SAVED }))), () => store.write("groups", "{}"), () => store.write("count", "{\"n\":1}")]) expect(refused(one, act)).toBe("room-not-placed");
  });

  it("everything once the scope has ended, a transaction that was open and the other store too, and nobody is told anything more", () => {
    const one = page();
    const store = one.start();
    expect(refusal(() => store.transaction("open as it ends", (tx) => {
      edit(tx);
      store.end();
    }))).toBe("scope-ended");
    const other = new Page(one.device);
    edit(other.start());
    one.tab.hear();
    for (const act of [
      () => store.read("room"), () => store.write("list", "x"), () => store.remove("list"), () => store.names(), () => store.transaction("one", () => true),
      () => store.tab.read("visit"), () => store.tab.write("visit", "x"), () => store.tab.names(), () => store.tab.transaction("one", () => true),
    ]) expect(refused(one, act)).toBe("scope-ended");
    expect([one.told, one.studio]).toEqual([[], []]);
  });

  it("nothing of a call that is taken off the store and made by itself: Studio is handed these calls, and no way to end the store or to speak for the bridge", () => {
    const { store } = page().records.openStore({ scope: ANNAS, held: { token: "none", ids: [] }, readOnly: () => false, onCommit: () => undefined, onKeptOn: () => undefined, onOtherTab: () => undefined, onSaid: () => undefined });
    // eslint-disable-next-line @typescript-eslint/unbound-method -- that they work by themselves is the case
    const { read, write, transaction } = store;
    expect([write("event", "x").durable, read("event"), transaction("one", (tx) => tx.write("event", "y"))?.names]).toEqual([true, "x", ["event"]]);
    expect(Object.keys(store).sort()).toEqual(["keptOn", "lastRefusal", "names", "onKeptOn", "read", "remove", "subscribe", "transaction", "write"]);
  });

  it("and says why until something is kept again, naming the records and never what they say", () => {
    const one = page();
    const store = one.start();
    expect(store.lastRefusal).toBeNull();
    refusal(() => store.write("room", "{\"secret\":1}"));
    const { lastRefusal } = store;
    expect([lastRefusal?.name, lastRefusal?.message, lastRefusal]).toEqual(["StoreRefusal", "The store refused this: room-not-placed (room)", expect.objectContaining({ reason: "room-not-placed", names: ["room"], left: [] })]);
    expect(store.read("room")).not.toBeNull();
    store.transaction("undone", () => false);
    expect(store.lastRefusal).toBe(lastRefusal);
    edit(store);
    expect(store.lastRefusal).toBeNull();
  });
});

describe("another tab at the same plan", () => {
  it("its change is told once, by the short names and never by a browser's key, and this tab reads it at once", () => {
    const one = page();
    const store = one.start();
    const other = new Page(one.device);
    const theirs = other.start();
    theirs.transaction("a chair change", (tx) => {
      edit(tx);
      tx.write("groups", "{\"version\":1,\"current\":[],\"prior\":[]}");
      tx.write("cards", "c");
    });
    one.tab.hear();
    expect([one.told, one.studio]).toEqual([[["other tab", "cards", "groups", "room"]], [{ names: ["cards", "groups", "room"], origin: "other-tab", cleared: false }]]);
    expect(store.read("room")).toBe(theirs.read("room"));
    expect(JSON.stringify([one.told, one.studio])).not.toContain("vv:");
    other.tab.hear();
    expect(other.told).toEqual([["commit", "room", "groups", "cards"]]);
  });

  it("a commit that began before it is refused, whether that record was written or only read, and nothing of it is kept", () => {
    for (const reads of [true, false]) {
      const one = page();
      const store = one.start();
      const theirs = new Page(one.device).start();
      expect(refusal(() => store.transaction("two at once", (tx) => {
        const room = tx.read("room");
        if (reads) tx.write("cards", "for the room as it was");
        else tx.write("room", changed(room));
        edit(theirs);
      })), String(reads)).toBe("changed-in-another-tab");
      // It is told of the other change then, and once: not again when the browser says so.
      one.tab.hear();
      expect([one.kept("cards"), one.kept("room"), one.told]).toEqual([null, theirs.read("room"), [["other tab", "room"]]]);
      expect(refusal(() => edit(store))).toBe("nothing");
    }
  });

  it("a room written from the screen of a page that the browser has not told yet is refused, and the page is told of the other change there and then", () => {
    const one = page();
    const store = one.start();
    const screen = store.read("room");
    const theirs = new Page(one.device).start();
    edit(theirs);
    expect(refusal(() => store.write("room", changed(screen)))).toBe("changed-in-another-tab");
    expect([one.kept("room"), one.told, one.studio]).toEqual([theirs.read("room"), [["other tab", "room"]], [{ names: ["room"], origin: "other-tab", cleared: false }]]);
    // What nobody else has touched is written all the same.
    edit(theirs);
    expect(refusal(() => store.write("cards", "c"))).toBe("nothing");
  });

  it("a page that slept catches up with what was written meanwhile, and one with nothing to hear is told nothing", () => {
    const one = page();
    const opened = one.start();
    expect([opened.catchUp(), one.told, one.studio]).toEqual([false, [], []]);
    edit(new Page(one.device).start());
    expect([opened.catchUp(), opened.catchUp()]).toEqual([true, false]);
    expect([one.told, one.studio]).toEqual([[["other tab", "room"]], [{ names: ["room"], origin: "other-tab", cleared: false }]]);
  });

  it("whoever is told throws: a change that comes later is still told, and nothing is held back for good", () => {
    const one = new Page(new Device()).place(documentOf(piece(1), piece(2)));
    let isFirst = true;
    const opened = one.start({ onOtherTab: () => {
      if (!isFirst) return;
      isFirst = false;
      throw new Error("in the middle of it");
    } });
    const theirs = new Page(one.device).start();
    edit(theirs);
    expect(() => opened.catchUp()).toThrow("in the middle of it");
    expect([opened.catchUp(), opened.catchUp()]).toEqual([false, false]);
  });

  it("asked for again from inside the telling, the change is not taken for one that is on the screen", () => {
    const one = page();
    const opened = one.start();
    const theirs = new Page(one.device).start();
    const inside: boolean[] = [];
    opened.subscribe(({ names }) => {
      inside.push(opened.catchUp());
      // And what comes while it is being told, though that is nothing that is sent, takes nothing back.
      if (!names.includes("room")) return;
      theirs.write("cards", "c");
      inside.push(opened.catchUp());
    });
    edit(theirs);
    expect([opened.catchUp(), inside, opened.catchUp()]).toEqual([true, [true, true, true], false]);
  });

  it("what another tab wrote beside the plan is told as well, and is not called an older plan on the screen", () => {
    const one = page();
    const opened = one.start();
    new Page(one.device).start().write("cards", "c");
    expect([opened.catchUp(), one.told]).toEqual([false, [["other tab", "cards"]]]);
  });

  it("a sign-out in another tab takes the room away and leaves the record that names a version set aside: the plan is not here any more", () => {
    const one = page();
    const note = { id: "f0000000-0000-4000-8000-000000000001", at: SAVED, until: SAVED, why: "mine" as const };
    one.start();
    const { records, tab } = new Page(one.device);
    records.write(ANNAS, { ...recordOf(PLACED), setAside: [note] });
    one.tab.hear();
    expect(removeCleanCopiesOf(tab, "anna").removed).toBe(1);
    one.tab.hear();
    expect([one.told.at(-1), one.studio.at(-1), one.look().bridge.kind]).toEqual([["other tab", "cleared"], { names: [], origin: "other-tab", cleared: true }, "record"]);
  });

  it("the bridge's own record is told as the bridge's, to the bridge alone, and what the tabs say to each other is no change", () => {
    const one = page();
    one.start();
    const { records } = new Page(one.device);
    records.write(ANNAS, recordOf(PLACED, { revision: 8 }));
    records.say(ANNAS, "told", "{\"to\":null}");
    records.say(ANNAS, "asked", "{\"action\":\"facts\"}");
    one.tab.hear();
    expect([one.told, one.studio, records.said(ANNAS, "asked"), records.said(ANNAS, "told")]).toEqual([
      [["other tab", "bridge"], ["told", "{\"to\":null}"], ["asked", "{\"action\":\"facts\"}"]], [], "{\"action\":\"facts\"}", "{\"to\":null}",
    ]);
  });

  it("a press, and a question right behind it that takes its place on the device: the other tab hears both, each as it was written", () => {
    const one = page();
    one.start();
    const { records } = new Page(one.device);
    records.say(ANNAS, "asked", "{\"action\":\"mine\"}");
    records.say(ANNAS, "asked", "{\"action\":\"facts\"}");
    one.tab.hear();
    expect(one.told).toEqual([["asked", "{\"action\":\"mine\"}"], ["asked", "{\"action\":\"facts\"}"]]);
  });

  it("everything cleared while the page is open is told as that, once, and nothing is put in its place", () => {
    for (const whole of [true, false]) {
      const one = page();
      const store = one.start();
      one.device.clear({ told: true, prefix: whole ? "" : "vv:bridge:1:" });
      one.tab.hear();
      expect([one.told, one.studio], String(whole)).toEqual([[["other tab", "cleared"]], [{ names: [], origin: "other-tab", cleared: true }]]);
      expect([one.look().copy, one.look().bridge, one.device.kept.size, store.read("room"), store.names()], String(whole)).toEqual([null, { kind: "none" }, 0, null, []]);
      expect(refusal(() => store.write("room", changed(JSON.stringify({ objects: [], rev: 4, when: SAVED })))), String(whole)).toBe("room-not-placed");
    }
  });

  it("another plan's records, and this person's under another plan, are told to nobody here", () => {
    const one = page();
    one.start();
    const scope = { ...ANNAS, id: ANNAS.id.replace(/1$/u, "2") };
    edit(new Page(one.device).place(PLACED, {}, scope).start({ scope }));
    one.tab.hear();
    expect([one.told, one.studio]).toEqual([[], []]);
  });

  it("a listener of Studio's that throws stops nobody else's, and is reported as the page reports any error", () => {
    const one = page();
    const store = one.start();
    const reported: unknown[] = [];
    const theirs = new Error("Studio's own");
    const heard: string[] = [];
    store.subscribe(() => { throw theirs; });
    store.subscribe(() => { heard.push("the last one"); });
    edit(new Page(one.device).start());
    withGlobals({ reportError: (error: unknown) => { reported.push(error); } }, () => { one.tab.hear(); });
    expect([one.told.length, one.studio.length, heard, reported]).toEqual([1, 1, ["the last one"], [theirs]]);
  });
});

describe("this tab's own store", () => {
  it("keeps a record through a reload and gives it to no other tab, never says that it is kept, and tells the bridge nothing", () => {
    const one = page();
    const store = one.start();
    expect(store.tab.transaction("both", (tx) => {
      tx.write("undo/room", "rooms");
      tx.write("undo/event", "event");
    })).toEqual({ durable: false, names: ["undo/room", "undo/event"], joined: false });
    expect([store.tab.keptOn, store.tab.names(), one.told]).toEqual(["tab", ["undo/event", "undo/room"], []]);
    expect(new Page(one.device).start().tab.names()).toEqual([]);
    const again = new Page(one.device, one.tab.reload()).start();
    expect([again.tab.read("undo/room"), again.tab.names("undo/")]).toEqual(["rooms", ["undo/event", "undo/room"]]);
    expect([...one.device.kept.keys()].filter((key) => key.includes("undo"))).toEqual([]);
  });
});
