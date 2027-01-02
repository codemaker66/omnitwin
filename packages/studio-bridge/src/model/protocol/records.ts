import { createHash } from "node:crypto";
import type { PlanReader } from "@omnitwin/types";
import { isEmptyPlanBrief } from "@omnitwin/types/plan-brief";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { planDocumentDigest, planPieceCount } from "@omnitwin/types/plan-document";
import { planIdOfSecret } from "@omnitwin/types/plan-new-id";
import { PLAN_BRIEF_TEXT_ID, PLAN_ERASED_WORD, planListedTexts, type PlanListedText } from "@omnitwin/types/plan-texts";
import { guestsBrought, guestsIn, guestsLookedAt, guestsPut } from "../../core/records/guests-record.js";
import { notTheirOwn } from "../../core/records/own-record.js";
import { deviceKey, NOBODY, scopeOf, type Scope } from "../../core/records/scope.js";
import type { Beside, BridgeRecordV1, Brings, ComposeResult, DeviceLook, DeviceRecords, GuestsLook, PlacingGuests, Said, StoreOptions, TextEdit } from "../../core/records/types.js";
import type { ClaimSecretsPort } from "../../ports/index.js";
import type { PlanStore, Receipt, StoreCalls, StoreChange } from "../../ports/studio-surface.js";
import { mapped, VENUE, type Asked } from "./server.js";

// ---------------------------------------------------------------------------
// One made-up device, and its records as the saving half asks for them.
//
// The real records are the next lane's. These keep the whole document in the
// one record called "room", so that what a person made can be read off the
// device by the judge without a line of the bridge's. A device can be full,
// refuse a version set aside, or lose everything.
// ---------------------------------------------------------------------------

/** Work the older planner keeps on a device: of which plan, and under whose account, or nobody's. */
export interface OlderDraft { readonly planId: string; readonly person: string }

export interface ModelDevice {
  /** The browser's lasting storage. */
  readonly kept: Map<string, string>;
  /** Its larger one, for versions set aside. */
  readonly large: Map<string, string>;
  /** Writes to the lasting storage are refused from now on. */
  full: boolean;
  /** How many more writes the lasting storage takes before it is full; null for any number. */
  room: number | null;
  /** Words that Studio's own record of a room cannot hold: written into it, they are not there when it is read. */
  loses: string | null;
  /** Versions are not taken by the larger one. */
  refusesAside: boolean;
  /** The larger store is slow: what is set aside is set aside once this is over. */
  asideWaits?: Promise<void>;
  /** The secrets of the plans this browser made with nobody signed in, by plan id. */
  readonly secrets: Map<string, string>;
  /** It keeps no new one. */
  refusesSecrets: boolean;
  /** The older planner's drafts here: of which plan, and whose. */
  olderDrafts: readonly OlderDraft[];
  studioDraft: boolean;
  /** How often other records were put under Studio's room, by the scope: what a tab remembers for an undo was made under the ones before. */
  readonly placed: Map<string, number>;
}

/** One tab at the device: what it holds in memory once the device will not keep it, and who hears of another tab's writes. */
export interface ModelTab {
  memory: Map<string, string> | null;
  /** Called for every other tab at the device. */
  readonly wrote: (key: string, text: string | null) => void;
  /** Who in this tab hears of another's writes, once the store is open. */
  hears?: StoreOptions;
}

/** What another tab's write says to a page at this scope: which records changed, or what the sending tab left for the others. */
export function toldByWrite(scope: Scope, key: string, text: string | null): { readonly names: readonly string[] } | { readonly said: Said; readonly text: string } | null {
  const studio = deviceKey(scope, "studio", "");
  const bridge = deviceKey(scope, "bridge", "");
  if (key.startsWith(studio)) return { names: [key.slice(studio.length)] };
  for (const said of ["told", "asked"] as const) if (key === `${bridge}${said}`) return text === null ? null : { said, text };
  // A day of a record's own is no news of the plan.
  if (key.startsWith(`${bridge}expires/`) || key.startsWith(`${bridge}gone/`)) return null;
  if (key === `${bridge}taken`) return { names: ["taken"] };
  return key.startsWith(bridge) ? { names: [key === `${bridge}guests` ? "guests" : "bridge"] } : null;
}

export function newDevice(): ModelDevice {
  return { kept: new Map(), large: new Map(), full: false, room: null, loses: null, refusesAside: false, secrets: new Map(), refusesSecrets: false, olderDrafts: [], studioDraft: false, placed: new Map() };
}
export const sameDevice = (device: ModelDevice): ModelDevice => ({ ...device, kept: new Map(device.kept), large: new Map(device.large), secrets: new Map(device.secrets), placed: new Map(device.placed) });

/** The secrets a device holds, as the port gives them. `newId` tells one made-up secret from the next. */
export const claimsOf = (device: () => ModelDevice, newId: () => string): ClaimSecretsPort => ({
  forPlan: (planId) => device().secrets.get(planId) ?? null,
  makeNew: () => {
    const { secrets, refusesSecrets } = device();
    if (refusesSecrets) return null;
    const secret = `a made-up secret, ${newId()}`;
    const planId = planIdOfSecret(secret);
    secrets.set(planId, secret);
    return planId;
  },
});

/** What is wrong with the secret a request goes with: one for another plan, one for a plan that is its person's by their token, or none for a new plan that nobody will own. */
export function secretWrong(asked: Exclude<Asked, { readonly what: "new-open" }>, { secrets }: ModelDevice): string | null {
  const { token, claimSecret } = asked.auth;
  if (asked.what !== "make") return claimSecret === null || claimSecret === secrets.get(asked.ref) ? null : "a request carried another plan's secret";
  if (token !== null) return claimSecret === null ? null : "a plan that its person will own was asked for with a secret";
  return claimSecret !== null && claimSecret === secrets.get(asked.body.id) ? null : "a plan that nobody will own was asked for without its own secret";
}

/** What goes into a tab's memory with the work: the plan's own records. What the tabs say to each other, and which plans and people are known here, stays the device's. */
const ofTheTab = (key: string): boolean => /\/(?:studio\/.+|bridge\/(?:base|guests|gone\/.+|expires\/.+))$/u.test(key);
function keptAt(device: ModelDevice, memory: Map<string, string> | null, key: string): string | null {
  return (memory !== null && ofTheTab(key) ? memory : device.kept).get(key) ?? null;
}

interface AsideText { readonly room: string; readonly record: BridgeRecordV1 }
const ROOM = "room";
const BRIDGE = "base";
const PLACED = "placed";
const IN_A_TAB = "/in-a-tab";
/** The days on which guests go are counted from this one here. */
const TODAY = Date.parse("2026-12-24T12:00:00.000Z");
const asidePrefix = (scope: Scope): string => deviceKey(scope, "bridge", "aside/");

const marks = new Map<string, string>();
/** The same texts have the same mark. */
function markOf(texts: readonly (string | null)[]): string {
  const text = JSON.stringify(texts);
  const known = marks.get(text) ?? createHash("sha256").update(text).digest("hex").slice(0, 12);
  marks.set(text, known);
  return known;
}

/** Whether the plan was read without its event's details: what a room has of an event is this reader's own then. */
const isEventHeld = (record: Pick<BridgeRecordV1, "base"> | null): boolean => record?.base?.withheld.includes("brief") === true;
const withEvent = (record: BridgeRecordV1): BridgeRecordV1 => ({ ...record, base: record.base === null ? null : { ...record.base, withheld: ["notes"], eventHeld: undefined } });
const briefIn = (room: string | null): PlanSentDocumentV1["brief"] => (room === null ? null : (JSON.parse(room) as PlanSentDocumentV1).brief);
const withBrief = (room: string, brief: PlanSentDocumentV1["brief"]): string => JSON.stringify({ ...JSON.parse(room) as PlanSentDocumentV1, brief });

const read = new Map<string, ComposeResult>();
/** The document the room's record makes, less the notes of the pieces whose note this reader was not given, and less an event of their own beside one that they were not given. */
function composed(room: string | null, held: readonly string[], eventHeld = false): ComposeResult {
  if (room === null) return { kind: "fault", fault: "room-missing" };
  const key = `${String(eventHeld)} ${held.join(" ")} ${room}`;
  const known = read.get(key);
  if (known !== undefined) return known;
  const result = composedNew(room, held, eventHeld);
  read.set(key, result);
  return result;
}

function composedNew(room: string, held: readonly string[], eventHeld: boolean): ComposeResult {
  let stored: PlanSentDocumentV1;
  try {
    stored = JSON.parse(room) as PlanSentDocumentV1;
  } catch {
    return { kind: "fault", fault: "room-unreadable" };
  }
  const document = mapped(eventHeld ? { ...stored, brief: null } : stored, (piece) => {
    const { notes, ...rest } = piece;
    return notes === undefined || notes === "" || held.includes(piece.id) ? rest as typeof piece : piece;
  });
  const pieces = planPieceCount(document);
  const standing = new Set(document.room.pieces.flatMap((piece) => [piece.id, ...(piece.stacked ?? []).map((member) => member.id)]));
  const texts = planListedTexts(document);
  const event = stored.brief === null ? "none" : eventHeld ? "here" : "sent";
  const keptTexts = planListedTexts(stored).filter((text) => (text.field === "notes" ? text.text !== "" && held.includes(text.id) : event === "here" && (text.field === "title" || text.field === "use")));
  if (held.some((id) => !standing.has(id))) return { kind: "refused", why: "held-piece-missing", paths: [], pieces, texts, keptTexts, event };
  return { kind: "document", document, digest: planDocumentDigest(document), pieces, texts, keptTexts, event, carriesNote: texts.some((text) => text.field === "notes") };
}

/** The room's record of a document: what Studio is given, and what the judge reads. */
export function roomOf(document: Parameters<typeof planDocumentDigest>[0] | PlanSentDocumentV1): string {
  return JSON.stringify(mapped(document, (piece) => {
    const { noteHeld: _mark, ...rest } = piece as typeof piece & { readonly noteHeld?: true };
    return rest as typeof piece;
  }));
}

function edited(room: string, edits: readonly TextEdit[]): string {
  if (edits.length === 0) return room;
  const stored = JSON.parse(room) as PlanSentDocumentV1;
  const { brief } = stored;
  const to = (id: string, field: "title" | "use", now: string): string => {
    const edit = edits.find((one) => one.id === id && one.field === field);
    return edit === undefined ? now : edit.text ?? "";
  };
  const reworded = brief === null ? null : { ...brief, title: to(PLAN_BRIEF_TEXT_ID, "title", brief.title), schedule: brief.schedule.map((one) => ({ ...one, use: to(one.key, "use", one.use) || PLAN_ERASED_WORD })) };
  const document = { ...stored, brief: reworded === null || isEmptyPlanBrief(reworded) ? null : reworded };
  return JSON.stringify(mapped(document, (piece) => edits.filter((edit) => edit.id === piece.id).reduce((now, { field, text }) =>
    ({ ...Object.fromEntries(Object.entries(now).filter(([name]) => name !== field)), ...(text === null ? {} : { [field]: text }) }) as typeof piece, piece)));
}

/** The document with every piece, or the named ones, under a new id. */
function renewedIds(room: string, ids: readonly string[] | null, newId: () => string): string {
  const document = JSON.parse(room) as PlanSentDocumentV1;
  return JSON.stringify(mapped(document, (piece) => (ids === null || ids.includes(piece.id) ? { ...piece, id: newId() } : piece)));
}

/** A room as a piece of Studio's store keeps it, from the device or from a tab's memory. */
export class ModelRecords implements DeviceRecords {
  /** The store that Studio has in this page. */
  private opened: { readonly scope: Scope; readonly store: ModelStore } | null = null;

  constructor(private readonly device: ModelDevice, private readonly tab: ModelTab) {}

  private get(key: string): string | null {
    return keptAt(this.device, this.tab.memory, key);
  }

  /** All of them on the device, or none. */
  private keep(texts: readonly (readonly [string, string | null])[]): boolean {
    const { device, tab } = this;
    const before = texts.map(([key]) => [key, device.kept.get(key)] as const);
    for (const [key, text] of texts) {
      if (device.full || device.room === 0) {
        for (const [name, old] of before) if (old === undefined) device.kept.delete(name); else device.kept.set(name, old);
        return false;
      }
      if (device.room !== null) device.room -= 1;
      if (text === null) device.kept.delete(key);
      else device.kept.set(key, text);
    }
    // A write that leaves a text as it was is not said to the other tabs: a browser fires no event for it.
    const stood = new Map(before);
    for (const [key, text] of texts) if ((stood.get(key) ?? null) !== text) tab.wrote(key, text);
    return true;
  }

  /** The same, and where the device will not keep them, every record of the plan's in this tab's memory from then on, as they stand at that moment. */
  private put(texts: readonly (readonly [string, string | null])[]): boolean {
    const { tab } = this;
    if (tab.memory === null && this.keep(texts)) return true;
    tab.memory ??= new Map([...this.device.kept].filter(([key]) => ofTheTab(key)));
    for (const [key, text] of texts) if (text === null) tab.memory.delete(key); else tab.memory.set(key, text);
    return false;
  }

  private readonly room = (scope: Scope): string | null => this.get(deviceKey(scope, "studio", ROOM));
  private readonly mark = (scope: Scope): string => markOf([this.room(scope), this.get(deviceKey(scope, "bridge", BRIDGE))]);

  known(ref: string): ReturnType<DeviceRecords["known"]> {
    const text = this.get(`vv:bridge:1:known/${ref}`);
    return text === null ? null : JSON.parse(text) as ReturnType<DeviceRecords["known"]>;
  }

  remember(plan: Parameters<DeviceRecords["remember"]>[0]): void {
    for (const ref of [plan.planId, ...(plan.code === null ? [] : [plan.code])]) {
      const text = JSON.stringify(plan);
      if (this.get(`vv:bridge:1:known/${ref}`) !== text) this.keep([[`vv:bridge:1:known/${ref}`, text]]);
    }
  }

  begun(person: string): ReturnType<DeviceRecords["begun"]> {
    const text = this.get(`vv:bridge:1:begun/${person}`);
    return text === null ? [] : JSON.parse(text) as ReturnType<DeviceRecords["begun"]>;
  }

  begunAre(person: string, plans: Parameters<DeviceRecords["begunAre"]>[1]): boolean {
    return this.keep([[`vv:bridge:1:begun/${person}`, plans.length === 0 ? null : JSON.stringify(plans)]]);
  }

  lastPerson(): string | null {
    return this.get("vv:bridge:1:person");
  }

  rememberPerson(person: string | null): void {
    if (this.lastPerson() !== person) this.keep([["vv:bridge:1:person", person]]);
  }

  shows(document: Parameters<DeviceRecords["shows"]>[0]): ReturnType<DeviceRecords["shows"]> {
    const index = document.room.pieces.findIndex((piece) => piece.label === "Studio cannot show this");
    return index < 0 ? { ok: true } : { ok: false, issues: [{ index, id: document.room.pieces[index]?.id ?? null, reason: "unknown" }] };
  }

  look(scope: Scope): DeviceLook {
    const record = this.get(deviceKey(scope, "bridge", BRIDGE));
    const room = this.room(scope);
    const bridge = record === null ? null : JSON.parse(record) as BridgeRecordV1;
    const prefix = deviceKey(scope, "studio", "");
    const names = [...(this.tab.memory ?? this.device.kept).keys()].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
    return {
      mark: this.mark(scope), bridge: bridge === null ? { kind: "none" } : { kind: "record", record: bridge },
      copy: room === null && record === null ? null : composed(room, bridge?.base?.heldIds ?? [], isEventHeld(bridge)),
      writtenAt: null, names: [...names.filter((name) => name !== ROOM), ...(isEventHeld(bridge) && briefIn(room) !== null ? ["event"] : [])].sort(), keptOn: this.tab.memory === null ? "device" : "tab",
    };
  }

  write(scope: Scope, record: BridgeRecordV1, orInTab = true): boolean {
    const written = [[deviceKey(scope, "bridge", BRIDGE), JSON.stringify(record)]] as const;
    return orInTab ? this.put(written) : this.keep(written);
  }

  place({ scope, over, put, record, orInTab }: Parameters<DeviceRecords["place"]>[0]): ReturnType<DeviceRecords["place"]> {
    if (this.mark(scope) !== over) return "moved";
    const other = put.kind === "document" ? roomOf(put.document) : this.aside(scope, put.id)?.room;
    if (other === undefined) return "refused";
    // An event of their own, beside one that they are not given, is in no version's way.
    const { bridge } = this.look(scope);
    const own = isEventHeld(record) && (bridge.kind !== "record" || isEventHeld(bridge.record)) ? briefIn(this.room(scope)) : null;
    const room = own === null ? other : withBrief(other, own);
    const { loses } = this.device;
    // Given the plan's event since, they are asked about what a version of theirs says of it, like about its tables.
    const isTheirs = isEventHeld(record) && bridge.kind === "record" && !isEventHeld(bridge.record) && briefIn(room) !== null;
    return this.both(scope, loses === null ? room : room.replaceAll(loses, ""), isTheirs ? withEvent(record) : record, orInTab) ? "placed" : "refused";
  }

  private both(scope: Scope, room: string | null, record: BridgeRecordV1, orInTab: boolean): boolean {
    const texts = [[deviceKey(scope, "studio", ROOM), room], [deviceKey(scope, "bridge", BRIDGE), JSON.stringify(record)]] as const;
    if (orInTab) this.put(texts);
    else if (this.tab.memory !== null || !this.keep(texts)) return false;
    this.placedUnder(scope);
    return true;
  }

  private placedUnder(scope: Scope): void {
    const key = deviceKey(scope, "bridge", PLACED);
    const of = this.tab.memory === null ? key : `${key}${IN_A_TAB}`;
    this.device.placed.set(of, (this.device.placed.get(of) ?? 0) + 1);
    if (this.opened?.scope.id === scope.id) this.opened.store.tell({ names: [ROOM], origin: "bridge", cleared: false });
  }

  rewrite(...[scope, over, edits, record, orInTab]: Parameters<DeviceRecords["rewrite"]>): ReturnType<DeviceRecords["rewrite"]> {
    if (this.mark(scope) !== over) return "moved";
    const room = this.room(scope);
    if (room === null && edits.length > 0) return "refused";
    const now = room === null ? null : edited(room, edits);
    const { bridge } = this.look(scope);
    return this.both(scope, now, record(composed(now, bridge.kind === "record" ? bridge.record.base?.heldIds ?? [] : [], bridge.kind === "record" && isEventHeld(bridge.record))), orInTab) ? "placed" : "refused";
  }

  /** The guests stand in Studio's own two records here too, and the bridge reads them as it does on a real device. */
  private guestTexts(scope: Scope): ReadonlyMap<string, string> {
    const prefix = deviceKey(scope, "studio", "").slice(0, -"studio/".length);
    return new Map(["studio/cards", "studio/people", "bridge/guests", "bridge/gone/cards", "bridge/gone/people", "bridge/gone/guests", "bridge/taken"].flatMap((name) => { const text = this.get(prefix + name); return text === null ? [] : [[name, text] as const]; }));
  }

  guests(scope: Scope, slot: string): GuestsLook {
    const texts = this.guestTexts(scope), date = briefIn(this.room(scope))?.date ?? "";
    // What is said of the event stands in the room's own record here.
    return { mark: markOf(guestsLookedAt(texts)), keptOn: this.tab.memory === null ? "device" : "tab", ...guestsIn(texts, slot, false), eventDate: date === "" ? null : date };
  }

  placeGuests(placing: PlacingGuests): ReturnType<DeviceRecords["placeGuests"]> {
    const { scope, over } = placing, texts = this.guestTexts(scope);
    if (markOf(guestsLookedAt(texts)) !== over) return "moved";
    const changes = guestsPut(texts, placing, TODAY);
    if (changes === null) return "refused";
    const prefix = deviceKey(scope, "studio", "").slice(0, -"studio/".length), written = [...changes].map(([name, text]) => [prefix + name, text] as const);
    if (this.tab.memory !== null) this.put(written); else if (!this.keep(written)) return "refused";
    const names = ["cards", "people"].filter((name) => (texts.get(`studio/${name}`) ?? null) !== (changes.get(`studio/${name}`) ?? null) && changes.has(`studio/${name}`));
    if (this.opened?.scope.id === scope.id && names.length > 0) this.opened.store.tell({ names, origin: "other-tab", cleared: false });
    return "placed";
  }

  renewInto(from: Scope, to: Scope, record: BridgeRecordV1, newId: () => string): boolean {
    const room = this.room(from);
    return room !== null && this.keep([[deviceKey(to, "studio", ROOM), renewedIds(room, null, newId)], [deviceKey(to, "bridge", BRIDGE), JSON.stringify(record)]]);
  }

  bringInto(from: Scope, to: Scope, { plan, given, guests = null }: Brings, over: readonly [string, string]): boolean {
    const [left, own] = [this.look(from), this.look(to)];
    if (this.tab.memory !== null || left.mark !== over[0] || own.mark !== over[1] || left.bridge.kind !== "record") return false;
    const { record } = left.bridge;
    const mine = own.bridge.kind === "record" ? own.bridge.record : null;
    const setAside = mine?.setAside ?? [];
    const mayHaveBeenThere = [...record.dropped.texts, ...record.unanswered.flatMap(({ texts }) => texts)];
    const owesNothing = { unanswered: [], dropped: { any: false, texts: mayHaveBeenThere }, choice: null, fromNobody: given, sending: mine?.sending ?? null };
    const [theirRoom, ownEvent] = [this.room(from), isEventHeld(mine) ? briefIn(this.room(to)) : null];
    // Of a plan with no event they are asked about nobody's together with the tables.
    const asked = mine !== null && !isEventHeld(mine) && isEventHeld(record) && briefIn(this.room(to)) === null && briefIn(theirRoom) !== null ? withEvent(record) : record;
    // The latest version that this device knows of stays known.
    const about = { ...asked.about, revision: Math.max(asked.about.revision, mine?.about.revision ?? 0, mine?.base?.revision ?? 0) };
    if (plan) {
      const done = this.keep([[deviceKey(to, "studio", ROOM), theirRoom === null || ownEvent === null ? theirRoom : withBrief(theirRoom, ownEvent)], [deviceKey(to, "bridge", BRIDGE), JSON.stringify({ ...asked, about, ...owesNothing, setAside, personDecides: "opened" })]]);
      // An undo that a tab still has in hand was made under the plan that stood there.
      if (done) this.placedUnder(to);
      return done;
    }
    const theirs = mine ?? { ...record, ...owesNothing, dropped: { any: false, texts: [] }, base: null, setAside, inDoubt: [], personDecides: false };
    const more = record.setAside.filter(({ id }) => !setAside.some((note) => note.id === id));
    // Of a plan with no event they are shown the one that was given with nobody signed in, and are asked before anything of it is sent.
    const [event, room] = [isEventHeld(record) ? briefIn(this.room(from)) : null, this.room(to)];
    const shown = event !== null && mine !== null && room !== null && briefIn(room) === null ? withBrief(room, event) : null;
    const asks = shown === null || isEventHeld(mine) ? {} : { personDecides: "opened" as const };
    const joined = guests === null ? null : guestsBrought(this.guestTexts(from), this.guestTexts(to), guests, TODAY), prefix = deviceKey(to, "studio", "").slice(0, -"studio/".length);
    return this.keep([
      ...[...(joined ?? [])].map(([name, text]) => [prefix + name, text] as const),
      ...(shown === null ? [] : [[deviceKey(to, "studio", ROOM), shown] as const]),
      ...left.names.filter((name) => name !== "event" && !own.names.includes(name)).map((name) => [deviceKey(to, "studio", name), this.get(deviceKey(from, "studio", name))] as const),
      [deviceKey(to, "bridge", BRIDGE), JSON.stringify({ ...theirs, ...asks, setAside: [...setAside, ...notTheirOwn(more)], fromNobody: given })],
    ]);
  }

  restOf(scope: Scope): string | null {
    const { names, bridge } = this.look(scope);
    const versions = bridge.kind === "record" ? bridge.record.setAside.map(({ id }) => id) : [];
    return names.length + versions.length === 0 ? null : markOf([JSON.stringify([names.map((name) => [name, name === "event" ? briefIn(this.room(scope)) : this.get(deviceKey(scope, "studio", name))]), versions])]);
  }

  drop(scope: Scope): void {
    this.keep([[deviceKey(scope, "studio", ROOM), null], [deviceKey(scope, "bridge", BRIDGE), null]]);
  }

  renew(scope: Scope, ids: readonly string[], newId: () => string): boolean {
    const room = this.room(scope);
    const done = room !== null && this.tab.memory === null && this.keep([[deviceKey(scope, "studio", ROOM), renewedIds(room, ids, newId)]]);
    if (done) this.placedUnder(scope);
    return done;
  }

  private aside(scope: Scope, id: string): AsideText | null {
    const text = this.device.large.get(`${asidePrefix(scope)}${id}`);
    return text === undefined ? null : JSON.parse(text) as AsideText;
  }

  setAside(...[scope, note, version]: Parameters<DeviceRecords["setAside"]>): ReturnType<DeviceRecords["setAside"]> {
    const { asideWaits } = this.device;
    return asideWaits === undefined ? Promise.resolve(this.setAsideNow(scope, note, version)) : asideWaits.then(() => this.setAsideNow(scope, note, version));
  }

  setAsideNow(...[scope, note, version]: Parameters<DeviceRecords["setAside"]>): { readonly mark: string } | null {
    const look = this.look(scope);
    const room = version.kind === "copy" ? this.room(scope) : roomOf(version.document);
    const record = version.kind === "server" ? version.record : look.bridge.kind === "record" ? look.bridge.record : null;
    if (this.device.refusesAside || room === null || record === null) return null;
    this.device.large.set(`${asidePrefix(scope)}${note.id}`, JSON.stringify({ room, record } satisfies AsideText));
    return { mark: look.mark };
  }

  versionsAside(scope: Scope): ReturnType<DeviceRecords["versionsAside"]> {
    return Promise.resolve(this.versionsAsideNow(scope));
  }

  versionsAsideNow(scope: Scope): Awaited<ReturnType<DeviceRecords["versionsAside"]>> {
    const prefix = asidePrefix(scope);
    return [...this.device.large.keys()].filter((key) => key.startsWith(prefix)).map((key) => {
      const id = key.slice(prefix.length);
      const { room, record } = this.aside(scope, id) ?? { room: "", record: null as never };
      // Every note is read here: none is left out of a version that nobody sends.
      const copy = composed(room, []);
      const texts: readonly PlanListedText[] = copy.kind === "fault" ? [] : copy.texts;
      return { id, record, texts };
    });
  }

  copyAside(from: Scope, to: Scope, ids: readonly string[]): Promise<boolean> {
    return Promise.resolve(this.copyAsideNow(from, to, ids));
  }

  copyAsideNow(from: Scope, to: Scope, ids: readonly string[]): boolean {
    if (this.device.refusesAside) return false;
    for (const id of ids) {
      const text = this.device.large.get(asidePrefix(from) + id);
      if (text !== undefined) this.device.large.set(asidePrefix(to) + id, text);
    }
    return true;
  }

  rewriteAside(scope: Scope, id: string, edits: readonly TextEdit[], record: BridgeRecordV1): Promise<boolean> {
    const aside = this.aside(scope, id);
    if (aside !== null) this.device.large.set(`${asidePrefix(scope)}${id}`, JSON.stringify({ room: edited(aside.room, edits), record } satisfies AsideText));
    return Promise.resolve(aside !== null);
  }

  forgetAside(scope: Scope, id: string): Promise<void> {
    this.device.large.delete(`${asidePrefix(scope)}${id}`);
    return Promise.resolve();
  }

  beside(planId: string, person: string): Beside {
    const of = (whose: string): boolean => this.device.olderDrafts.some((draft) => draft.planId === planId && draft.person === whose);
    return { olderOwn: person !== NOBODY && of(person), olderNobodys: of(NOBODY), studioDraft: this.device.studioDraft };
  }

  say(scope: Scope, what: Said, text: string): void {
    if (this.tab.memory === null) this.keep([[deviceKey(scope, "bridge", what), text]]);
  }

  said(scope: Scope, what: Said): string | null {
    return this.get(deviceKey(scope, "bridge", what));
  }

  /** A change of Studio's, whole or not at all. */
  commit(scope: Scope, texts: Readonly<Record<string, string | null>>): void {
    this.put(Object.entries(texts).map(([name, text]) => [deviceKey(scope, "studio", name), text]));
  }

  openStore(options: StoreOptions): ReturnType<DeviceRecords["openStore"]> {
    const store = new ModelStore(this, options, () => (this.tab.memory === null ? "device" : "tab"));
    this.opened = { scope: options.scope, store };
    this.tab.hears = {
      ...options,
      onOtherTab: (names, cleared) => {
        options.onOtherTab(names, cleared);
        store.tell({ names: names.filter((name) => !["bridge", "guests", "taken"].includes(name)), origin: "other-tab", cleared });
      },
    };
    return { store, tab: store, catchUp: () => store.unheard() && store.read(ROOM) !== null, end: () => { store.ended = true; } };
  }

  /** For the store: a record's text. */
  text(scope: Scope, name: string): string | null {
    return this.get(deviceKey(scope, "studio", name));
  }
}

/** The store's refusal of a change: it takes out a piece whose note this reader is not given (contract 3.6), or it was made from a room that another tab has changed since. */
export class HeldPieceStays extends Error {}

/** Enough of Studio's store for a page to commit through: it tells the bridge once for each whole change. */
class ModelStore implements PlanStore {
  ended = false;
  lastRefusal: Error | null = null;
  /** The room as this page last had it before it. */
  private known: string | null;
  private readonly listeners = new Set<(change: StoreChange) => void>();
  constructor(private readonly records: ModelRecords, private readonly options: StoreOptions, private readonly where: () => "device" | "tab") {
    this.known = this.read(ROOM);
  }

  tell(change: StoreChange): void {
    this.known = this.read(ROOM);
    for (const listener of [...this.listeners]) listener(change);
  }

  /** Whether another tab has written the room and this page was never told. It is told now. */
  unheard(): boolean {
    if (this.keptOn === "tab" || this.read(ROOM) === this.known) return false;
    this.options.onOtherTab([ROOM], this.read(ROOM) === null);
    this.tell({ names: [ROOM], origin: "other-tab", cleared: this.read(ROOM) === null });
    return true;
  }

  get keptOn(): "device" | "tab" { return this.where(); }

  private commit(texts: Readonly<Record<string, string | null>>): Receipt {
    const names = Object.keys(texts).filter((name) => this.records.text(this.options.scope, name) !== texts[name]);
    if (this.ended || names.some((name) => this.options.readOnly(name))) throw new Error("The store takes no change now");
    if (this.unheard()) throw new HeldPieceStays();
    const bridge = this.records.look(this.options.scope).bridge;
    if (bridge.kind === "record" && bridge.record.inDoubt.length > 0 && names.includes(ROOM)) throw new HeldPieceStays();
    const { held } = this.options;
    if (texts[ROOM] !== undefined && texts[ROOM] !== null && held.ids.length > 0) {
      const there = new Set((JSON.parse(texts[ROOM]) as PlanSentDocumentV1).room.pieces.flatMap((piece) => [piece.id, ...(piece.stacked ?? []).map((member) => member.id)]));
      if (held.ids.some((id) => !there.has(id))) throw new HeldPieceStays();
    }
    if (names.length === 0) return { durable: this.keptOn === "device", names, joined: false };
    const before = this.keptOn;
    this.records.commit(this.options.scope, texts);
    this.known = this.read(ROOM);
    if (this.keptOn !== before) this.options.onKeptOn(this.keptOn);
    this.options.onCommit(names);
    return { durable: this.keptOn === "device", names, joined: false };
  }

  read(name: string): string | null { return this.records.text(this.options.scope, name); }
  write(name: string, text: string): Receipt { return this.commit({ [name]: text }); }
  remove(name: string): Receipt { return this.commit({ [name]: null }); }
  names(): readonly string[] { return this.records.look(this.options.scope).names; }
  transaction(_label: string, work: (tx: StoreCalls) => unknown): Receipt | null {
    const texts: Record<string, string | null> = {};
    const receipt: Receipt = { durable: true, names: [], joined: true };
    const answer = work({
      read: (name) => (name in texts ? texts[name] ?? null : this.read(name)), names: () => this.names(),
      write: (name, text) => { texts[name] = text; return receipt; }, remove: (name) => { texts[name] = null; return receipt; },
    });
    return answer === false ? null : this.commit(texts);
  }
  subscribe(listener: (change: StoreChange) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  onKeptOn(_listener: (keptOn: "device" | "tab") => void): () => void { return () => undefined; }
}

/** Under which records an undo of this tab's is made now: another answer each time the bridge has put others in their place. */
export function placedHere(device: ModelDevice, memory: Map<string, string> | null, scope: Scope): string | null {
  const times = (of: string): number => device.placed.get(`${deviceKey(scope, "bridge", PLACED)}${of}`) ?? 0;
  return String(times("") + (memory === null ? 0 : times(IN_A_TAB)));
}

/** Who somebody is to the plan by what a page of theirs has kept of it. */
export function readerIn(device: ModelDevice | undefined, memory: Map<string, string> | null, person: string, planId: string): PlanReader | null {
  const text = device === undefined ? null : heldHere(device, memory, person, VENUE.id, planId).record;
  return text === null ? null : (JSON.parse(text) as BridgeRecordV1).about.reader;
}
/** Whether it stands there as a plan that is in no account yet. */
export function isInNoAccount(device: ModelDevice | undefined, memory: Map<string, string> | null, person: string, planId: string): boolean {
  const text = device === undefined ? null : heldHere(device, memory, person, VENUE.id, planId).record;
  return text !== null && (JSON.parse(text) as BridgeRecordV1).about.class === "preview";
}

/** Every version of the plan that this device holds for one person, as the judge reads them: the working copy, and the ones set aside. */
export function heldHere(device: ModelDevice, memory: Map<string, string> | null, person: string, venue: string, planId: string): { readonly copy: string | null; readonly aside: readonly string[]; readonly record: string | null } {
  const scope = scopeOf(person, venue, planId);
  const key = deviceKey(scope, "studio", ROOM);
  const bridge = deviceKey(scope, "bridge", BRIDGE);
  const prefix = asidePrefix(scope);
  return {
    copy: keptAt(device, memory, key),
    record: keptAt(device, memory, bridge),
    aside: [...device.large].filter(([name]) => name.startsWith(prefix)).map(([, text]) => (JSON.parse(text) as AsideText).room),
  };
}
