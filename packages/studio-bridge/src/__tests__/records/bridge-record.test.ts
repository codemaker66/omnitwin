import { PLAN_DOCUMENT_LIMITS } from "@omnitwin/types/plan-document";
import { describe, expect, it } from "vitest";
import { keepText, ownRecordKey, ownRecordText, readOwnRecord } from "../../core/records/own-record.js";
import { scopeOf } from "../../core/records/scope.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { PLAN, pieceId } from "../../model/protocol/made-up.js";
import { VENUE } from "../../model/protocol/server.js";
import { Session } from "../../model/protocol/session.js";
import { walked } from "../../model/protocol/walk.js";
import { atEveryWrite, Device, TROUBLES } from "../../model/records/device.js";

const AT = "2026-12-24T09:30:00.000Z";
const digest = (letter: string): string => letter.repeat(64);
const notes = { id: pieceId(1), field: "notes", text: "Ask Anna" } as const;

/** Every part of the record with something in it. */
const record: BridgeRecordV1 = {
  v: 1,
  about: {
    id: PLAN, code: "event2", name: "Anna's dinner", class: "owned", revision: 7, format: 2, guestCount: 80,
    venue: { id: VENUE.id, slug: VENUE.slug, name: "Trades Hall" },
    space: { slug: "grand-hall", name: "Grand Hall", widthM: 21.14, lengthM: 10.59, heightM: 7, outline: [{ x: 0, y: 0 }] },
    reader: "owner", mode: "edit", viewReason: "in-review", reviewStatus: "draft", canWithdraw: false,
    canSend: "review", changesUnderReview: true, canShare: true, answeredAt: AT, sentAt: AT, savedSinceSent: true, sentVersion: 3, approvedVersion: 2, enquiry: { at: AT, revision: 3, by: digest("f"), version: 1 }, canClaim: true, removedAfterHours: 72,
    limits: { pieces: PLAN_DOCUMENT_LIMITS.pieces, bodyBytes: 900_000 },
    decisions: [{ id: pieceId(1), kind: "kept-on-server", field: "label", memberOf: null }, { id: pieceId(2), kind: "group-opaque", field: "groupId", memberOf: pieceId(1) }],
    olderTableNumbers: [{ id: pieceId(1), place: 1, number: 4, from: "sign" }, { id: pieceId(2), place: 2, number: null, from: "words" }], tableNumbering: "agrees",
  },
  base: {
    revision: 7, digest: digest("a"), layout: digest("b"), removals: 1, withheld: ["notes"], texts: [notes],
    heldIds: [pieceId(2)], heldToken: "one", savedAt: AT, checkedAt: AT, ownLastSave: true,
  },
  unanswered: [{ saveId: `s${digest("c")}`, expectedRevision: 7, digest: digest("c"), texts: [{ ...notes, field: "label" }], chosen: false }],
  dropped: { any: true, texts: [{ ...notes, field: "centerpiece" }] },
  setAside: [{ id: "one", at: AT, until: AT, why: "theirs" }],
  inDoubt: [{ id: pieceId(1), field: "chairStyle", text: "Mary Smith's", instead: null, own: false }, { id: pieceId(1), field: "notes", text: "Mary Smith", instead: "Ask Erased", own: true }],
  choice: { revision: 8, digest: digest("d") },
  personDecides: true,
  fromNobody: { plan: digest("e"), rest: null, later: true },
  sending: { key: "e0000000-0000-4000-8000-000000000001", revision: 7, digest: digest("a"), removals: 1, name: "Anna's autumn dinner", pressedAt: AT },
};
/** What a record written before a plan could be sent from here has none of: each may be missing, and none may be of another kind. */
const LATER: readonly string[] = ["about.venue.name", "about.canSend", "about.changesUnderReview", "about.canShare", "about.answeredAt", "about.sentAt", "about.savedSinceSent", "about.sentVersion", "about.approvedVersion", "about.enquiry", "about.enquiry.version", "about.canClaim", "about.removedAfterHours", "sending", "sending.name"];
type Holder = Record<string, unknown>;
const text = ownRecordText(record);

/** Every place in the record, as the record that holds it and the key it is under, each in a copy of its own. */
function everyPlace(): readonly { readonly place: string; readonly change: (to: (holder: Holder, key: string) => void) => string }[] {
  const places: string[][] = [];
  const walk = (value: unknown, path: string[]): void => {
    if (typeof value !== "object" || value === null) return;
    for (const [key, inner] of Object.entries(value)) {
      places.push([...path, key]);
      walk(inner, [...path, key]);
    }
  };
  walk(record, []);
  return places.map((path) => ({
    place: path.join("."),
    change(to) {
      const copy = JSON.parse(text) as Holder;
      to(path.slice(0, -1).reduce<Holder>((holder, key) => holder[key] as Holder, copy), path.at(-1) ?? "");
      return JSON.stringify(copy);
    },
  }));
}

describe("the bridge's own record of a working copy", () => {
  it("is read back as it was written, and nothing there is nothing", () => {
    expect(readOwnRecord(text)).toEqual({ kind: "record", record });
    expect(readOwnRecord(ownRecordText({ ...record, base: null, choice: null, about: { ...record.about, code: null, viewReason: null } }))).toMatchObject({ kind: "record", record: { base: null, choice: null } });
    expect(readOwnRecord(null)).toEqual({ kind: "none" });
  });

  it("a record of a later version is unreadable, never nothing", () => {
    for (const v of [2, 1.5, 0, "1", null, undefined, true]) expect(readOwnRecord(JSON.stringify({ ...record, v })), String(v)).toEqual({ kind: "unreadable" });
    for (const broken of ["", "{", "null", "[]", "1", "{}", '{"v":1}', text.slice(0, -1)]) expect(readOwnRecord(broken), broken).toEqual({ kind: "unreadable" });
  });

  it("one with any part missing, or of another kind, is unreadable: nothing is made up for it", () => {
    const places = everyPlace();
    expect(places.length).toBeGreaterThan(90);
    const taken: string[] = [];
    for (const { place, change } of places) {
      // The outline is the server's own drawing of the room, kept as it came and handed on.
      if (place.startsWith("about.space.outline")) continue;
      const inAList = /\.\d+$/u.test(place);
      const missing = change((holder, key) => { if (Array.isArray(holder)) holder.splice(Number(key), 1); else Reflect.deleteProperty(holder, key); });
      if (LATER.includes(place)) expect(readOwnRecord(missing).kind, place).toBe("record");
      else if (readOwnRecord(missing).kind !== "unreadable" && !inAList) taken.push(`${place} missing`);
      const wrongs: readonly unknown[] = [{ wrong: true }, "wrong", [], -7.5];
      for (const wrong of wrongs) {
        const read = readOwnRecord(change((holder, key) => { holder[key] = wrong; }));
        const was = change(() => undefined);
        const same = (value: unknown): string => (Array.isArray(value) ? "list" : typeof value);
        const stood = place.split(".").reduce<unknown>((holder, key) => (holder as Holder)[key], JSON.parse(was));
        // A text for a text and a number for a number are of the right kind, unless only some of them will do.
        if (read.kind !== "unreadable" && same(stood) !== same(wrong) && stood !== null) taken.push(`${place} as ${JSON.stringify(wrong)}`);
      }
    }
    expect(taken).toEqual([]);
  });

  it("one with a word nobody knows, where only some will do, is unreadable too", () => {
    const words = ["about.format", "about.reader", "about.mode", "about.viewReason", "about.reviewStatus", "about.canSend", "about.tableNumbering", "about.olderTableNumbers.0.from", "about.decisions.0.kind", "about.decisions.0.field", "base.withheld.0", "base.texts.0.field", "setAside.0.why", "inDoubt.0.field"];
    const places = new Map(everyPlace().map((one) => [one.place, one]));
    for (const place of words) expect(readOwnRecord(places.get(place)?.change((holder, key) => { holder[key] = key === "format" ? 3 : "a later word"; }) ?? ""), place).toEqual({ kind: "unreadable" });
  });

  it("one written before a plan could be sent from here reads as one with nothing under way, and nothing said of sending", () => {
    const { sending: _sending, about: { canSend: _canSend, changesUnderReview: _changes, canShare: _canShare, answeredAt: _answeredAt, sentAt: _sentAt, savedSinceSent: _since, enquiry: _enquiry, canClaim: _canClaim, removedAfterHours: _hours, venue: { name: _name, ...venue }, ...about }, ...rest } = record;
    expect(readOwnRecord(JSON.stringify({ ...rest, about: { ...about, venue } }))).toEqual({
      kind: "record", record: { ...record, sending: null, about: { ...record.about, venue: { ...record.about.venue, name: null }, canSend: null, changesUnderReview: false, canShare: false, answeredAt: null, sentAt: null, savedSinceSent: null, enquiry: null, canClaim: false, removedAfterHours: null } },
    });
  });

  it("a part this version does not know is kept, for the build that wrote it", () => {
    const read = readOwnRecord(JSON.stringify({ ...record, later: { kept: true } }));
    expect(read).toEqual({ kind: "record", record: { ...record, later: { kept: true } } });
  });

  it("every record the saving half writes in its made-up sessions is read, each as it was written", async () => {
    const written = new Set<string>();
    const key = ownRecordKey(scopeOf("anna", VENUE.id, PLAN));
    // eslint-disable-next-line @typescript-eslint/unbound-method -- it is put back as it was, and called with its own session
    const { seen } = Session.prototype;
    Session.prototype.seen = function heard(this: Session) {
      for (const { kept } of this.devices) if (kept.has(key)) written.add(String(kept.get(key)));
      return seen.call(this);
    };
    try {
      for (let seed = 1; seed <= 24; seed += 1) await walked(seed);
    } finally {
      Session.prototype.seen = seen;
    }
    expect(written.size).toBeGreaterThan(60);
    for (const one of written) expect(readOwnRecord(one)).toEqual({ kind: "record", record: JSON.parse(one) });
  });
});

describe("one text, kept on the device", () => {
  const scope = scopeOf("anna", VENUE.id, PLAN);
  const key = ownRecordKey(scope);
  const old = ownRecordText({ ...record, setAside: [] });

  it("counts as kept when the device gives the same text back, and is under the scope's own key", () => {
    const device = new Device();
    expect(keepText(device.tab(), key, text)).toBe(true);
    expect([...device.kept]).toEqual([[`vv:bridge:1:${scope.id}/bridge/base`, text]]);
    expect(readOwnRecord(device.tab().get("local", key))).toEqual({ kind: "record", record });
  });

  it("whatever the device does instead, the answer is no, nothing is thrown, and the old text stands", () => {
    const met = atEveryWrite(new Device([[key, old]]), (tab) => keepText(tab, key, text));
    expect(met.map(({ trouble }) => trouble)).toEqual([...TROUBLES]);
    for (const { trouble, answer, threw, device } of met) {
      if (trouble !== "dies") expect([trouble, answer, threw]).toEqual([trouble, false, null]);
      expect(device.kept.get(key), trouble).toBe(old);
    }
    const refusing = new Device([[key, old]]);
    refusing.refuses = true;
    expect(keepText(refusing.tab(), key, text)).toBe(false);
  });
});
