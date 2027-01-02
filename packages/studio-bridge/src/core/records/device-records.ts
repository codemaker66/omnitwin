import type { PlanDocumentV1 } from "@omnitwin/types/plan-document";
import type { Ports, StudioIssue, StudioPort } from "../../ports/index.js";
import { dueIn, sweepDated } from "./dated.js";
import { eventUnder, hasDetails, rewordEvent, staysOfEvent } from "./event.js";
import { guestsBrought, guestsIn, guestsLookedAt, guestsPut, wentByItself, wereTaken } from "./guests-record.js";
import { Looks } from "./looks.js";
import { isSent, recordNamed } from "./names.js";
import { olderPlannerDraftKeys, STUDIO_OWN_EVENTS, STUDIO_OWN_KEYS } from "./older-drafts.js";
import { isEventHeld, notAskedAfter, notTheirOwn, ownRecordText, readOwnRecord } from "./own-record.js";
import { placeDocument } from "./place.js";
import { renewIds } from "./renew.js";
import { rewordRoom } from "./reword.js";
import { BRIDGE_KEYS, deviceKey, type Scope } from "./scope.js";
import { PlanShelf, UndoShelf } from "./shelves.js";
import { RecordStore } from "./store.js";
import { isFields, parsed, readRoom, type StudioTexts } from "./studio-texts.js";
import { Together, type Changes } from "./together.js";
import type { BegunPlan, Beside, BridgeRecordV1, Brings, ComposeResult, DeviceLook, DeviceRecords, GuestsLook, KnownPlan, Placing, PlacingGuests, Said, SetAsideNote, Shown, StoreOptions, TextEdit, VersionAside } from "./types.js";
import { Undo } from "./undo.js";
import { VersionsAside } from "./versions-aside.js";
import { BASE, EXPIRES, GUESTS, JOURNAL, PLACED, STUDIO, withChanges, WorkingCopy, type PageMemory } from "./working-copy.js";

// ---------------------------------------------------------------------------
// The device's records: types.ts says what each call promises. Each reads the
// device afresh. That something was put there earlier is no reason to take it
// that it is there still: another tab, the person and the browser itself can
// each have taken it away.
// ---------------------------------------------------------------------------

const ROOM = `${STUDIO}room`;
const GROUPS = `${STUDIO}groups`;
const COUNT = `${STUDIO}count`;
const EVENT = `${STUDIO}event`;
const SEED = `${STUDIO}seed`;

const isTime = (text: unknown): text is string => typeof text === "string" && !Number.isNaN(Date.parse(text));
function begunPlan(plan: unknown): BegunPlan | null {
  if (!isFields(plan)) return null;
  const { planId, at, workedAt } = plan;
  return typeof planId === "string" && isTime(at) ? { planId, at, workedAt: isTime(workedAt) ? workedAt : null } : null;
}

type Texts = ReadonlyMap<string, string>;
type Parts = Pick<Ports, "device" | "large" | "clock">;
/** A store that Studio has: what this page knows of the records it is over, and where they are kept as far as it was told. */
interface Open { readonly options: StoreOptions; readonly store: RecordStore; known: Texts; keptOn: "device" | "tab"; /** Studio is being told of a change that is sent. Until it has been, the page does not show it. */ telling: boolean }

/** What a page has for itself, and what ends with it: the working copies only it holds, what it has worked out of texts, and the versions set aside that it has read. */
export interface PageOwn { readonly memory: PageMemory; readonly looks: Looks; readonly versions: Map<string, string> }

export function createDeviceRecords(parts: Parts, { memory = new Map<string, Texts>(), looks = new Looks(), versions = new Map<string, string>() }: Partial<PageOwn> = {}): DeviceRecords {
  return new Records(parts, { memory, looks, versions });
}

class Records implements DeviceRecords {
  /** What stands beside the plans: who was named here last, and which plan a reference names. */
  private readonly beyond: Together;
  private readonly undo: Undo;
  private readonly versions: VersionsAside;
  private readonly copies = new Map<string, WorkingCopy>();
  private readonly open = new Set<Open>();
  /** Where the bridge last found each copy, by its scope's id. */
  private readonly found = new Map<string, "device" | "tab">();
  /** The server's time as this page last heard it, and when that was by the clock that never goes back. */
  private server: { readonly time: number; readonly at: number } | null = null;
  /** The versions set aside from this page: when each was, by that same clock; the server's time then, once it is known; and one that it was not before. */
  private readonly made = new Map<string, { readonly at: number; from: number | null; readonly atLeast: number | null }>();

  constructor(private readonly parts: Parts, private readonly own: PageOwn) {
    this.beyond = new Together(parts.device, BRIDGE_KEYS, "journal");
    this.undo = new Undo(parts.device);
    this.versions = new VersionsAside(parts.large, own.versions);
  }

  // --- Which plans and which person are known here ----------------------------

  known(ref: string): KnownPlan | null {
    const plan = parsed(this.beyondText(`known/${ref}`) ?? "");
    if (!isFields(plan)) return null;
    const { planId, code, venueId } = plan;
    return typeof planId === "string" && typeof venueId === "string" && (code === null || typeof code === "string") ? { planId, code, venueId } : null;
  }

  remember({ planId, code, venueId }: KnownPlan): void {
    const text = JSON.stringify({ planId, code, venueId });
    this.beyond.change(new Map([planId, ...(code === null ? [] : [code])].map((ref) => [`known/${ref}`, text])));
  }

  begun(person: string): readonly BegunPlan[] {
    const plans = parsed(this.beyondText(`begun/${encodeURIComponent(person)}`) ?? "");
    return Array.isArray(plans) ? plans.flatMap((plan: unknown) => begunPlan(plan) ?? []) : [];
  }

  begunAre(person: string, plans: readonly BegunPlan[]): boolean {
    const kept = plans.map(({ planId, at, workedAt }) => ({ planId, at, workedAt }));
    return this.beyond.change(new Map([[`begun/${encodeURIComponent(person)}`, kept.length === 0 ? null : JSON.stringify(kept)]]));
  }

  lastPerson(): string | null {
    return this.beyondText("person");
  }

  rememberPerson(person: string | null): void {
    if (this.lastPerson() !== person) this.beyond.change(new Map([["person", person]]));
    this.undo.onlyOfPerson(person);
  }

  private beyondText(name: string): string | null {
    try {
      return this.beyond.read(name);
    } catch {
      return null;
    }
  }

  // --- The working copy -------------------------------------------------------

  shows(document: PlanDocumentV1, studio: Pick<StudioPort, "decode">): Shown {
    const issues: StudioIssue[] = [];
    try {
      const room: unknown = JSON.parse(placeDocument(document, "", new Date(0).toISOString(), NOTHING).room);
      // A room it reads with something to say of it is not shown as it is stored either.
      if (studio.decode(room, issues) !== null && issues.length === 0) return { ok: true };
    } catch {
      // Its reader failed, so it has not shown the room.
    }
    return { ok: false, issues };
  }

  look(scope: Scope): DeviceLook {
    const copy = this.copy(scope);
    const texts = copy.texts();
    const cannotSay = copy.unreadable() !== null;
    const bridge: DeviceLook["bridge"] = cannotSay ? { kind: "unreadable" } : readOwnRecord(texts.get(BASE) ?? null);
    const room = readRoom(texts.get(ROOM) ?? null);
    const look: DeviceLook = {
      mark: this.mark(copy),
      bridge: bridge.kind === "record" ? { kind: "record", record: withoutPast(bridge.record) } : bridge,
      copy: cannotSay ? { kind: "fault", fault: "room-unreadable" } : texts.has(ROOM) || texts.has(BASE) ? this.composed(texts) : null,
      writtenAt: typeof room === "string" ? null : room.when,
      names: staysHere(texts),
      keptOn: copy.keptOn,
    };
    this.found.set(scope.id, look.keptOn);
    return look;
  }

  write(scope: Scope, record: BridgeRecordV1, orInTab = true): boolean {
    this.hears(scope, record);
    return this.change(scope, new Map([[BASE, this.textOf(record)]]), orInTab) === "device";
  }

  place({ scope, over, put, record, orInTab }: Placing): "placed" | "moved" | "refused" {
    const copy = this.copy(scope);
    if (this.mark(copy) !== over) return "moved";
    const before = { room: copy.read(ROOM), event: copy.read(EVENT) };
    const was = recordIn(copy.texts());
    // To a reader who is not given the plan's event, and was not, what stands here of one is their own, and no version takes its place. What they were given once goes with the version that had it.
    const keepsEvent = isEventHeld(record) && (was === null || isEventHeld(was));
    const other = put.kind === "document" ? placeDocument(put.document, scope.layout, put.savedAt, before) : this.versions.texts(scope, put.id, before);
    const placed = other === null || !keepsEvent ? other : { ...other, event: before.event ?? other.event };
    return placed !== null && this.replace(scope, planOf(placed), was !== null && !isEventHeld(was) && hasDetails(placed.event) ? withTheirEvent(record) : record, orInTab, true) ? "placed" : "refused";
  }

  rewrite(scope: Scope, over: string, edits: readonly TextEdit[], record: (copy: ComposeResult) => BridgeRecordV1, orInTab: boolean): "placed" | "moved" | "refused" {
    const copy = this.copy(scope);
    if (this.mark(copy) !== over) return "moved";
    const plan = new Map<string, string | null>();
    for (const [name, reword] of edits.length === 0 ? [] : [[ROOM, rewordRoom], [EVENT, rewordEvent]] as const) {
      const before = copy.read(name);
      const now = before === null ? null : reword(before, edits);
      if (now === null && (before !== null || name === ROOM)) return "refused";
      if (now !== before) plan.set(name, now);
    }
    return this.replace(scope, plan, record(this.composed(withChanges(copy.texts(), plan))), orInTab, false) ? "placed" : "refused";
  }

  guests(scope: Scope, slot: string): GuestsLook {
    const copy = this.copy(scope);
    return { mark: this.guestsMark(copy), keptOn: copy.keptOn, ...guestsIn(copy.texts(), slot, copy.unreadable() !== null) };
  }

  placeGuests(placing: PlacingGuests): "placed" | "moved" | "refused" {
    const { scope, over, removal = false } = placing;
    const copy = this.copy(scope), texts = copy.texts();
    if (this.guestsMark(copy) !== over) return "moved";
    const changes = copy.unreadable() === null ? guestsPut(texts, placing, this.parts.clock.wallNow()) : null;
    if (changes === null) return "refused";
    const names = shortNames([...changes].filter(([name, text]) => (texts.get(name) ?? null) !== text).map(([name]) => name));
    if (this.change(scope, changes, copy.keptOn === "tab") === "none") return "refused";
    if (removal) this.undo.empty(scope);
    if (names.length > 0) for (const { store } of this.at(scope)) store.tell({ names, origin: "other-tab", cleared: false });
    return "placed";
  }

  renewInto(from: Scope, to: Scope, record: BridgeRecordV1, newId: () => string): boolean {
    const texts = textsIn(this.copy(from).texts());
    const renewed = renewIds(texts, "all", newId);
    return renewed !== null && this.replace(to, planOf({ ...renewed, count: texts.count, event: eventUnder(texts.event, to.layout, [texts.event]) }), record, false, true);
  }

  bringInto(from: Scope, to: Scope, { plan, given, guests = null }: Brings, over: readonly [string, string]): boolean {
    const [there, here] = [this.copy(from), this.copy(to)];
    if (this.mark(there) !== over[0] || this.mark(here) !== over[1] || there.keptOn === "tab" || here.keptOn === "tab") return false;
    const [left, own] = [there.texts(), here.texts()];
    const [record, mine] = [recordIn(left), recordIn(own)];
    if (record === null) return false;
    const setAside = mine?.setAside ?? [];
    const goes = new Map<string, string | null>();
    if (plan) {
      // It owes nothing: a save of its maker's that nobody has answered is still theirs to hear of. And it comes alone.
      // The latest version that this device knows of stays known, so that an older one still on its way is not taken for the plan.
      const latest = Math.max(record.about.revision, mine?.about.revision ?? 0, mine?.base?.revision ?? 0);
      const whole: BridgeRecordV1 = { ...record, about: { ...record.about, revision: latest }, setAside, unanswered: [], dropped: notAskedAfter(record), choice: null, personDecides: "opened", fromNobody: given, sending: mine?.sending ?? null };
      // An event of their own, beside one that they are not given, is in nobody's way. And what each of them wrote down beside it stays theirs: of two such notes the person's own is the one they are shown.
      const [there, here] = [left.get(EVENT) ?? null, own.get(EVENT) ?? null];
      const event = eventUnder(isEventHeld(mine) && hasDetails(here) ? here : there, to.layout, [here, there]);
      // Of a plan with no event they are asked about the one that was given here together with its tables.
      const asked = mine !== null && !isEventHeld(mine) && !hasDetails(here) && hasDetails(there) ? withTheirEvent(whole) : whole;
      for (const [name, text] of [...planOf({ ...textsIn(left), event }), [BASE, ownRecordText(asked)], [PLACED, nextPlaced(own, asked)]] as const) goes.set(name, text);
    } else {
      for (const name of neverSent(left).filter((one) => !own.has(STUDIO + one)).flatMap((one) => [STUDIO + one, EXPIRES + one])) if (left.has(name)) goes.set(name, left.get(name) ?? null);
      for (const [name, text] of (guests === null ? null : guestsBrought(left, own, guests, this.parts.clock.wallNow())) ?? []) goes.set(name, text);
      const [there, here] = [left.get(EVENT) ?? null, own.get(EVENT) ?? null];
      const stays = staysOfEvent(there, isEventHeld(record));
      // Of a plan with no event they are shown the one that was given here, and nothing of it is sent before they have said that it is theirs.
      const opens = stays.includes("event") && own.has(ROOM) && mine !== null && !hasDetails(here);
      if (stays.length > 0) goes.set(EVENT, eventUnder(opens ? there : here, to.layout, [here, there]));
      const more = record.setAside.filter(({ id }) => !setAside.some((note) => note.id === id));
      goes.set(BASE, ownRecordText({ ...(mine ?? withNoCopy(record)), ...(opens && !isEventHeld(mine) ? { personDecides: "opened" } : {}), setAside: [...setAside, ...notTheirOwn(more)], fromNobody: given }));
    }
    // What a tab remembers for an undo was made under the plan that stood there, and is read no more once another is placed.
    return this.change(to, goes, false) === "device";
  }

  restOf(scope: Scope): string | null {
    const texts = this.copy(scope).texts();
    const [names, versions] = [staysHere(texts), recordIn(texts)?.setAside.map(({ id }) => id) ?? []];
    return names.length + versions.length === 0 ? null : this.own.looks.digest([names.map((name) => [name, texts.get(STUDIO + (/^[^/]+/u.exec(name)?.[0] === "event" ? "event" : name))]), versions]);
  }

  drop(scope: Scope): void {
    this.change(scope, new Map([...this.copy(scope).texts().keys()].map((name) => [name, null])), false);
  }

  renew(scope: Scope, ids: readonly string[], newId: () => string): boolean {
    const renewed = renewIds(textsIn(this.copy(scope).texts()), ids, newId);
    return renewed !== null && this.replace(scope, new Map([[ROOM, renewed.room], [GROUPS, renewed.groups]]), null, false, false);
  }

  private copy(scope: Scope): WorkingCopy {
    const copy = this.copies.get(scope.id) ?? new WorkingCopy(this.parts.device, scope, this.own.memory, () => { this.soon(scope); });
    this.copies.set(scope.id, copy);
    return copy;
  }

  /** Of the plan's texts and the bridge's own. What stays on this device is no part of what is judged. */
  private mark(copy: WorkingCopy): string {
    const texts = copy.texts();
    return this.own.looks.mark([...[ROOM, GROUPS, COUNT, EVENT, BASE].map((name) => texts.get(name) ?? null), copy.unreadable()]);
  }

  private guestsMark(copy: WorkingCopy): string {
    return this.own.looks.mark([...guestsLookedAt(copy.texts()), copy.unreadable()]);
  }

  private composed(texts: Texts): ComposeResult {
    const record = recordIn(texts);
    return this.own.looks.composed(textsIn(texts), record?.base?.heldIds ?? [], isEventHeld(record));
  }

  /** Other records under Studio and, whole or not at all with them, the bridge's own. What a tab remembers for an undo was made under the ones before, and goes. */
  private replace(scope: Scope, plan: Changes, record: BridgeRecordV1 | null, orInTab: boolean, afresh: boolean): boolean {
    const before = this.copy(scope).texts();
    if (record !== null) this.hears(scope, record);
    const base: Changes = record === null ? new Map() : new Map([[BASE, this.textOf(record)]]);
    if (this.change(scope, new Map([...plan, ...base, [PLACED, nextPlaced(before, record)]]), orInTab, afresh) === "none") return false;
    this.undo.empty(scope);
    const names = shortNames([...plan].filter(([name, text]) => (before.get(name) ?? null) !== text).map(([name]) => name));
    if (names.length > 0) for (const { store } of this.at(scope)) store.tell({ names, origin: "bridge", cleared: false });
    return true;
  }

  private change(scope: Scope, changes: Changes, orInTab: boolean, afresh = false): "device" | "tab" | "none" {
    const at = this.copy(scope).change(changes, orInTab, afresh);
    if (at !== "none") for (const open of this.at(scope)) open.known = withChanges(open.known, changes);
    return at;
  }

  private readonly at = (scope: Scope): readonly Open[] => [...this.open].filter(({ options }) => options.scope.id === scope.id);

  // --- The versions set aside ---------------------------------------------------

  async setAside(scope: Scope, note: SetAsideNote, version: { readonly kind: "copy" } | { readonly kind: "server"; readonly document: PlanDocumentV1; readonly record: BridgeRecordV1 }): Promise<{ readonly mark: string } | null> {
    const copy = this.copy(scope);
    const mark = this.mark(copy);
    const change = copy.unreadable();
    const texts = version.kind === "server" ? placeDocument(version.document, scope.layout, version.record.base?.savedAt ?? note.at, NOTHING) : textsIn(copy.texts());
    if (texts.room === null && change === null) return null;
    const bridge = readOwnRecord(copy.read(BASE));
    const record = version.kind === "server" ? version.record : bridge.kind === "record" && change === null ? bridge.record : null;
    this.made.set(note.id, { at: this.parts.clock.monotonicNow(), from: null, atLeast: record === null ? null : checkedAt(record) });
    return await this.versions.keep(scope, this.promised(note), texts, record, version.kind === "copy" ? change : null) ? { mark } : null;
  }

  versionsAside(scope: Scope): Promise<readonly VersionAside[]> {
    return this.versions.all(scope);
  }

  copyAside(from: Scope, to: Scope, ids: readonly string[]): Promise<boolean> {
    return this.versions.copyInto(from, to, ids);
  }

  rewriteAside(scope: Scope, id: string, edits: readonly TextEdit[], record: BridgeRecordV1): Promise<boolean> {
    return this.versions.reword(scope, id, edits, record);
  }

  forgetAside(scope: Scope, id: string): Promise<void> {
    return this.versions.forget(scope, id);
  }

  // --- What stands beside it, and what the tabs say to each other ------------------

  /** By their keys alone: neither draft is the bridge's to read. */
  beside(planId: string, person: string): Beside {
    const has = (key: string): boolean => {
      try {
        return this.parts.device.keys("local", key).includes(key);
      } catch {
        return false;
      }
    };
    const hasAny = (prefix: string): boolean => {
      try {
        return this.parts.device.keys("local", prefix).length > 0;
      } catch {
        return false;
      }
    };
    const { own, nobodys } = olderPlannerDraftKeys(planId, person);
    return { olderOwn: own !== null && has(own), olderNobodys: has(nobodys), studioDraft: STUDIO_OWN_KEYS.some(has) || hasAny(STUDIO_OWN_EVENTS) };
  }

  /** Nothing is kept by it: a tab that did not hear asks again. A copy that only this page holds is nobody else's business. */
  say(scope: Scope, what: Said, text: string): void {
    if (this.copy(scope).keptOn === "tab") return;
    try {
      this.parts.device.set("local", deviceKey(scope, "bridge", what), text);
    } catch {
      // The device is full, or refuses: nobody is told.
    }
  }

  said(scope: Scope, what: Said): string | null {
    try {
      return this.parts.device.get("local", deviceKey(scope, "bridge", what));
    } catch {
      return null;
    }
  }

  // --- The store Studio is handed ----------------------------------------------------

  openStore(options: StoreOptions): ReturnType<DeviceRecords["openStore"]> {
    const { scope } = options;
    const copy = this.copy(scope);
    this.sweep(scope);
    const shelf = new PlanShelf(copy, options, (changes, names) => {
      if (this.change(scope, new Map([...changes, ...wentByItself(changes, copy.texts())]), true) === "none") return false;
      this.whereItIs(open);
      if (names.length > 0) options.onCommit(names);
      return true;
    }, () => { this.whereItIs(open); }, (names) => this.unheard(open, names));
    const open: Open = { options, store: new RecordStore(shelf), known: copy.texts(), keptOn: this.found.get(scope.id) ?? copy.keptOn, telling: false };
    const tab = new RecordStore(new UndoShelf(this.undo, scope, copy, options.readOnly));
    this.open.add(open);
    this.soon(scope);
    const stop = this.parts.device.onOtherTab((key, text) => { this.heard(open, key, text); });
    return {
      store: open.store.face, tab: tab.face,
      catchUp: () => this.catchUp(open, false),
      end: () => {
        stop();
        this.open.delete(open);
        open.store.end();
        tab.end();
      },
    };
  }

  /** Told once, when it has changed: the bridge first, so that its words are right when Studio asks for them. */
  private whereItIs(open: Open): void {
    const { keptOn } = this.copy(open.options.scope);
    if (keptOn === open.keptOn || !this.open.has(open)) return;
    open.keptOn = keptOn;
    open.options.onKeptOn(keptOn);
    open.store.tellKeptOn();
  }

  /** The same, found out while the bridge was at something of its own: once it is done with that. */
  private soon(scope: Scope): void {
    void Promise.resolve().then(() => { for (const open of this.at(scope)) this.whereItIs(open); });
  }

  private unheard(open: Open, names: readonly string[]): readonly string[] {
    const copy = this.copy(open.options.scope);
    const now = copy.texts();
    if (copy.keptOn === "tab") return [];
    const missed = names.filter((name) => (open.known.get(STUDIO + name) ?? null) !== (now.get(STUDIO + name) ?? null));
    if (missed.length > 0 || open.known.get(PLACED) !== now.get(PLACED)) this.catchUp(open, false);
    return missed;
  }

  /** A browser tells of one key at a time; a change of several is told once, when its first key is, because every one is read through what was written down of it. */
  private heard(open: Open, key: string | null, text: string | null): void {
    const { options } = open;
    const { scope } = options;
    const prefix = deviceKey(scope, "studio", "").slice(0, -STUDIO.length);
    if (key !== null && !key.startsWith(prefix)) return;
    for (const what of ["told", "asked"] as const) {
      if (key !== deviceKey(scope, "bridge", what)) continue;
      // As it was written: a press may have a question of the same tab's over it by now.
      if (text !== null) options.onSaid(what, text);
      return;
    }
    this.catchUp(open, key === null);
  }

  /** What another tab has written since this page was last told, however long ago: a page that the browser had put to sleep may not have heard of it. */
  private catchUp(open: Open, everything: boolean): boolean {
    const { options, store } = open;
    const { scope } = options;
    const copy = this.copy(scope);
    const now = copy.texts();
    this.whereItIs(open);
    const before = open.known;
    open.known = now;
    // What only this page holds is not touched by what another tab writes, nor by the device losing its own. What another tab had written before that came with the rest.
    // With its room gone the plan is not here any more. A sign-out leaves the bridge's own record of it, where that names a version set aside.
    const cleared = (everything && copy.keptOn === "device") || (before.has(ROOM) && !now.has(ROOM));
    const names = [...new Set([...before.keys(), ...now.keys()])].filter((name) => (before.get(name) ?? null) !== (now.get(name) ?? null));
    const isTaken = !cleared && wereTaken(before, now);
    if (names.includes(PLACED) || isTaken) this.undo.empty(scope);
    const studio = cleared ? [] : shortNames(names).sort();
    const all = [...studio, ...(!cleared && names.includes(BASE) ? ["bridge"] : []), ...(!cleared && names.includes(GUESTS) ? ["guests"] : []), ...(isTaken ? ["taken"] : [])];
    // Asked from inside the telling: what is being told is not on the screen yet.
    const outer = open.telling;
    if (!cleared && all.length === 0) return outer;
    open.telling = outer || (!cleared && studio.some(isSent));
    try {
      options.onOtherTab(all, cleared);
      if (cleared || studio.length > 0) store.tell({ names: studio, origin: "other-tab", cleared });
    } finally {
      open.telling = outer;
    }
    return outer || studio.some(isSent);
  }

  // --- What goes on its day ------------------------------------------------------------

  /** A record that is handed over with a later time of the server's than the one that stood came with an answer to this page. */
  private hears(scope: Scope, record: BridgeRecordV1): void {
    const bridge = readOwnRecord(this.copy(scope).read(BASE));
    const before = bridge.kind === "record" ? checkedAt(bridge.record) : null;
    const time = checkedAt(record);
    if (time !== null && (before === null || time > before)) this.server = { time, at: this.parts.clock.monotonicNow() };
  }

  private serverNow(): number | null {
    return this.server === null ? null : this.server.time + this.parts.clock.monotonicNow() - this.server.at;
  }

  /**
   * The note of a version set aside from this page, with a day as far off as it was meant to be: it was counted by the
   * device's clock, and where that is behind the server's time it is counted from that. A page that had not heard the time
   * by then finds it out with the next answer, and until then goes by the last answer that the copy has.
   */
  private promised(note: SetAsideNote): SetAsideNote {
    const made = this.made.get(note.id);
    if (made === undefined) return note;
    const server = this.serverNow();
    if (server !== null) made.from ??= server - (this.parts.clock.monotonicNow() - made.at);
    const at = Date.parse(note.at);
    const from = made.from ?? made.atLeast ?? at;
    return from > at ? { ...note, until: new Date(from + Date.parse(note.until) - at).toISOString() } : note;
  }

  private textOf(record: BridgeRecordV1): string {
    return ownRecordText({ ...record, setAside: record.setAside.map((note) => this.promised(note)) });
  }

  /** Only before Studio starts, when nobody has a record of these in front of them. By the server's time once this page has had an answer; until then a record goes by the device's clock, and a version set aside, which is somebody's work, does not go. */
  private sweep(scope: Scope): void {
    const { device, clock } = this.parts;
    this.undo.onlyOf(scope, this.copy(scope).read(PLACED));
    const server = this.serverNow();
    const now = server ?? clock.wallNow();
    sweepDated(device, now);
    const copy = this.copy(scope);
    if (copy.keptOn === "tab") copy.change(dueIn(copy.texts(), now), true);
    if (server !== null) void this.versions.sweep(server, (prefix, id) => this.staysPast(server, prefix, id));
  }

  /** Whether the record of the plan that a version belongs to promises it until a later day: its key was written before that was known. */
  private staysPast(time: number, prefix: string, id: string): boolean {
    const inPage = this.own.memory.get(prefix.slice(BRIDGE_KEYS.length, -1));
    const bridge = readOwnRecord(inPage === undefined ? new Together(this.parts.device, prefix, JOURNAL).read(BASE) : inPage.get(BASE) ?? null);
    return bridge.kind === "record" && bridge.record.setAside.some((note) => note.id === id && Date.parse(note.until) > time);
  }
}

const shortNames = (names: Iterable<string>): string[] => [...names].filter((name) => name.startsWith(STUDIO)).map((name) => name.slice(STUDIO.length));
/** The device-only records among them, by name. */
const neverSent = (texts: Texts): string[] => shortNames(texts.keys()).filter((name) => !isSent(name) && recordNamed(name)?.use !== "marker").sort();
/** What of all that is here stays here: those, and what the event's own record holds beside what is sent. */
const staysHere = (texts: Texts): string[] => [...neverSent(texts), ...staysOfEvent(texts.get(EVENT) ?? null, isEventHeld(recordIn(texts)))].sort();

/**
 * A version that was made without the plan's event comes to somebody who is given that by now. What it says of the event
 * itself is in the document from then on, so that they are asked about it like about the tables, and "Keep mine" sends it.
 */
function withTheirEvent(record: BridgeRecordV1): BridgeRecordV1 {
  if (record.base === null || !isEventHeld(record)) return record;
  const { eventHeld: _held, ...base } = record.base;
  return { ...record, base: { ...base, withheld: base.withheld.filter((section) => section !== "brief") } };
}
const NOTHING = { room: null, event: null } as const;
const textsIn = (texts: Texts): StudioTexts => ({ room: texts.get(ROOM) ?? null, groups: texts.get(GROUPS) ?? null, count: texts.get(COUNT) ?? null, event: texts.get(EVENT) ?? null });
/** A whole plan's records. With the marker there Studio makes no sample guest list. */
const planOf = ({ room, groups, count, event }: StudioTexts): Changes => new Map([[ROOM, room], [GROUPS, groups], [COUNT, count], [EVENT, event], [SEED, "true"]]);

/** The record of a plan that this scope has no copy of, for the versions it names: as a sign-out leaves it. */
const withNoCopy = ({ about }: BridgeRecordV1): BridgeRecordV1 => ({ v: 1, about, base: null, unanswered: [], dropped: { any: false, texts: [] }, setAside: [], inDoubt: [], choice: null, personDecides: false, fromNobody: null, sending: null });

/** Another text than the one before it, each time other records are put under Studio. */
const nextPlaced = (before: Texts, record: BridgeRecordV1 | null): string => `${String((Number(before.get(PLACED)?.split(" ")[0]) || 0) + 1)} ${record?.base?.digest ?? ""}`;

function recordIn(texts: Texts): BridgeRecordV1 | null {
  const bridge = readOwnRecord(texts.get(BASE) ?? null);
  return bridge.kind === "record" ? bridge.record : null;
}

function checkedAt({ base }: BridgeRecordV1): number | null {
  const time = base === null ? NaN : Date.parse(base.checkedAt);
  return Number.isNaN(time) ? null : time;
}

/** The record without its notes of versions whose day has passed, by the server's own time: they have gone, or go at the next opening, and count towards no limit. */
function withoutPast(record: BridgeRecordV1): BridgeRecordV1 {
  const time = checkedAt(record);
  const setAside = record.setAside.filter(({ until }) => time === null || !(Date.parse(until) <= time));
  return setAside.length === record.setAside.length ? record : { ...record, setAside };
}
