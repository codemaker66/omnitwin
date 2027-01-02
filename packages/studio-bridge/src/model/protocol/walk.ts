import type { PlanAct, PlanAround } from "@omnitwin/types/plan-around";
import { deviceKey, NOBODY, scopeOf, type Scope } from "../../core/records/scope.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { isOutOfReach } from "../../core/protocol/phase.js";
import type { Cause } from "../../core/protocol/state.js";
import { ACT_WORDS, CHANGED_WORDS, HISTORY_WORDS, NOTICE_WORDS } from "../../core/protocol/words.js";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import type { PlanBrief } from "@omnitwin/types/plan-brief";
import { PLAN_BRIEF_TEXT_ID, planListedTexts, type PlanListedText } from "@omnitwin/types/plan-texts";
import type { ActionId, DiaryAct } from "../../ports/studio-surface.js";
import type { NetworkAnswer } from "../../ports/index.js";
import { atVenue, fromOf, isShown, layoutOf, wrongIn } from "./account.js";
import { activity, briefOf, documentOf, piece, pieceId, PLAN, planOf } from "./made-up.js";
import { hoursUntilRemoved } from "./claim.js";
import { isOfAnEnquiry } from "./enquired.js";
import { restsUntrue, saysOfAccount } from "./in-account.js";
import { heldHere, ModelRecords, type ModelDevice } from "./records.js";
import { planContentDigest, withNotesWithheld } from "@omnitwin/types/plan-document";
import { A_NAME } from "./review.js";
import { currentOf, erased, handle, mapped, serverWith, showsNotes, tokenOf, VENUE, type ServerPlan } from "./server.js";
import { Session, type Tab } from "./session.js";
import { NOW } from "./world.js";
import { traceOf, type SaveTraceV1 } from "./trace.js";
import { guestsBefore, GuestsBeside } from "./walk-guests.js";

// ---------------------------------------------------------------------------
// Made-up sessions by the thousand. One number makes one session: what the
// people at two devices do, what the network loses, delays and refuses, what
// a colleague saves, who signs out, and when words are taken out of the plan.
// The same number always makes the same one, so a fault found is a case.
// ---------------------------------------------------------------------------

export interface Walked {
  readonly wrong: readonly string[]; readonly story: readonly string[]; readonly met: readonly string[]; readonly saves: number; readonly sends: number;
  /** What it asked of the platform, and what else happened to the plan, in the order they reached it. */
  readonly trace: () => SaveTraceV1;
}

/** A small generator of numbers, the same for the same seed. */
export function numbersFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type Piece = PlanSentDocumentV1["room"]["pieces"][number];
/** The one event in the venue's diary, and two parts of its day. */
const THE_EVENT = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d01", DINNER = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d11", DRINKS = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d12";
/** What a page says of the dinner. */
const partOf = (tab: Tab): DiaryAct | undefined => tab.diary?.events[0]?.day?.acts.find(({ id }) => id === DINNER);
const NAME = /Mary Smith\d+/gu;
/** All that a made-up person is known by. */
const knownBy = (name: string): readonly string[] => [name, `${name.toLowerCase().replace(" ", ".")}@example.test`];
/** A label as people write one: with one name, with a name and an address, or with two people side by side. */
const labelOf = (count: number): string => {
  const [name = "", address = ""] = knownBy(`Mary Smith${String(count)}`);
  return `The table of ${count % 6 === 3 ? `${name}, ${address}` : count % 6 === 0 ? `${name} & Mary Smith${String(count - 1)}` : name}`;
};
/** What an activity is called, with somebody in it: there is room for thirty characters. */
const useOf = (count: number): string => `Mary Smith${String(count)} speaks`;
/** The text as it is once somebody in it has been erased: each of them alone, and all of them. */
const nameless = (text: string): readonly string[] => [...new Set(text.match(NAME) ?? [])].reduce<readonly string[]>((so, name) => [...so, ...so.map((one) => erased(one, knownBy(name)))], [text]).slice(1);
const wordsOf = (text: string): readonly string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const placeOf = ({ id, field }: Pick<PlanListedText, "id" | "field">): string => `${id} ${field}`;
const textsOf = (room: string): readonly PlanListedText[] => (room === "null" ? [] : planListedTexts(JSON.parse(room) as PlanSentDocumentV1));
const ofTheEvent = ({ field }: PlanListedText): boolean => field === "title" || field === "use";
/** What a record holds in doubt: the texts at those places. */
const doubtsOf = ({ inDoubt }: BridgeRecordV1): ((text: PlanListedText) => boolean) => {
  const places = new Set(inDoubt.map(placeOf));
  return (text) => places.has(placeOf(text));
};
/** The guests of a made-up session that a text names. */
const guestsIn = (text: string): readonly string[] => text.match(NAME) ?? [];
/** The pieces of a document on which nothing stands at a place that can hold words. */
const bareIn = (document: PlanSentDocumentV1): ((text: PlanListedText) => boolean) => {
  const [ids, texts] = [new Set([...document.room.pieces.flatMap((one) => [one, ...(one.stacked ?? [])]).map(({ id }) => id), PLAN_BRIEF_TEXT_ID, ...(document.brief?.schedule ?? []).map(({ key }) => key)]), new Set(planListedTexts(document).map((text) => `${text.id} ${text.field}`))];
  return (text) => ids.has(text.id) && !texts.has(`${text.id} ${text.field}`);
};

/** Why a plan that somebody sent, or the venue has answered, can only be looked at. */
const LOOKED_AT: Readonly<Partial<Record<ServerPlan["review"], string>>> = { submitted: "sent", under_review: "in-review", approved: "approved", archived: "archived" };

const NOBODY_COULD_CHECK: NetworkAnswer = { kind: "response", status: 503, isJson: true, json: { error: "We couldn't check your sign-in.", code: "SIGN_IN_UNAVAILABLE" } };

/** What went from the plan and must not come back, kept by the judge as it happens and read off nothing of the bridge's. */
class Words {
  /** Each note that went on the notes' day, with how often words had been taken out of the plan when it did. */
  readonly notes = new Map<string, number>();
  /** Each erased name, with how much had been written when it last went. */
  readonly names = new Map<string, number>();
  /** How often words had been taken out of the plan when each name last went. */
  readonly before = new Map<string, number>();
  /** Each version of the plan that a device has kept as the one its work is made from: whose it is, how often words had gone from it, and what it said. */
  readonly kept: { readonly from: string; readonly removals: number; readonly said: string }[] = [];
  /** Each text with a name in it, with how much had been written when it was: a colleague may write a name again that went before. */
  readonly born = new Map<string, number>();
  /** What a person said should stay: theirs from then on. */
  readonly own = new Set<string>();
  readonly letGo = new Set<string>();
  /** Every text somebody has typed: at which device, and in which order. */
  readonly typed = new Map<string, { readonly device: number; readonly count: number }>();
  /** Every text the platform has held, as it first held it, and who stored it first. */
  readonly stored = new Map<string, string>();
  /** Every word that has stood at a place there, or was sent to stand there. */
  readonly at = new Map<string, Set<string>>();
  /** Every text of a save that a page has asked for: where no answer came, nobody at the device can say whether it was stored. */
  readonly sent = new Set<string>();

  stands(document: PlanSentDocumentV1): void {
    for (const text of planListedTexts(document)) this.at.set(placeOf(text), new Set([...this.at.get(placeOf(text)) ?? [], ...wordsOf(text.text)]));
  }

  /** What the person may be asked to take out, as contract 4.6 has it: something the platform held or may hold, or that shares a word with what stood at its place there, or that has the name of somebody who was erased. */
  mayGo(text: PlanListedText): boolean {
    return this.stored.has(text.text) || this.sent.has(text.text) || this.erased(text.text) !== text.text || wordsOf(text.text).some((word) => this.at.get(placeOf(text))?.has(word) === true);
  }

  /** Whoever is named in it was named in the plan too, at any place: somebody is looked for wherever the person has written of them (contract 4.6, step 3). */
  namesSomebodyThere({ text }: PlanListedText): boolean {
    const there = new Set([...this.stored.keys()].flatMap((one) => one.match(NAME) ?? []));
    return (text.match(NAME) ?? []).some((name) => there.has(name));
  }

  /**
   * Whether a text of this device's is one that was taken out. Words that only one tab held, and stored, can stand in
   * an older copy on the device: nothing there says that the platform ever had them, so that copy is not judged by them,
   * nor what a later opening makes of it where the device is full still. It is where the device had kept a version with them before they went.
   * Nor does anything say so of a name that the person has typed by themselves, in words the platform never held, when
   * all that went was a colleague's own mention of it: that is told only by the version that this device has kept as the
   * one its work is made from (`had`, contract 4.6).
   */
  taken({ text, field }: PlanListedText, by: string): boolean {
    const first = this.stored.get(text) ?? "";
    const device = by.replace(/, only in .*$/u, "");
    const went = Math.max(field === "notes" ? this.notes.get(text) ?? -1 : -1, ...this.goneSince(text).map((name) => this.before.get(name) ?? -1));
    const older = first !== by && first.startsWith(`${device}, only in`) && !this.kept.some(({ from, removals, said }) => (from === by || from === device) && removals <= went && said.includes(text));
    if (this.own.has(text) || older) return false;
    if (!this.stored.has(text) && !(field === "notes" && this.notes.has(text)) && !this.goneSince(text).some((name) => text.includes(name) && this.had(by, name))) return false;
    return this.wentOut({ text, field });
  }

  private had(by: string, name: string): boolean {
    return this.kept.some(({ from, removals, said }) => (by.startsWith(from) || from.startsWith(by)) && removals <= (this.before.get(name) ?? -1) && said.includes(name));
  }

  /** What stands now was typed at this device after the text it stands in place of. */
  typedOver(now: string | undefined, text: string, device: number): boolean {
    const typed = this.typed.get(now ?? "");
    return typed?.device === device && typed.count > (this.typed.get(text)?.count ?? 0);
  }

  wentOut({ text, field }: Pick<PlanListedText, "text" | "field">): boolean {
    return (field === "notes" && this.notes.has(text)) || this.erased(text) !== text;
  }

  /** Whether the platform has held it, as it was stored or as an erasure left it there. */
  held(text: string): boolean {
    return this.stored.has(text) || [...this.stored.keys()].some((stored) => this.erased(stored) === text);
  }

  /** Whether this name stood in anything that the platform has held. */
  heldName(name: string): boolean {
    return [...this.stored.keys()].some((stored) => stored.match(NAME)?.includes(name) === true);
  }

  /** The names that have been erased since the text was written. */
  private goneSince(text: string): readonly string[] {
    const written = this.born.get(text) ?? 0;
    return [...this.names].filter(([, when]) => when >= written).map(([name]) => name);
  }

  /** The text with every name taken out that has been erased since it was written. */
  erased(text: string): string {
    return erased(text, this.goneSince(text));
  }

  /** Somebody is erased, when so much has been written. What an erasure leaves of a text is as old as the text. */
  erase(name: string, written: number, removals: number): void {
    for (const one of knownBy(name)) {
      this.names.set(one, written);
      this.before.set(one, removals);
    }
    for (const [text, when] of [...this.born]) {
      const left = this.erased(text);
      if (!this.born.has(left)) this.born.set(left, when);
    }
  }
}

/** What the sheet of earlier versions says where nothing was brought back. */
const DENIALS: ReadonlySet<string> = new Set([HISTORY_WORDS.changed, HISTORY_WORDS.locked, HISTORY_WORDS.notOpen, HISTORY_WORDS.offline, HISTORY_WORDS.heldNote, HISTORY_WORDS.unfit, HISTORY_WORDS.refused]);

class Walk {
  readonly story: string[] = [];
  readonly met = new Set<string>();
  readonly words = new Words();
  readonly wrong: string[] = [];
  private written = 0;
  /** The pieces a reader by link has put a note on, from any device. */
  private readonly noted = new Set<string>();
  private counted = 0;
  private readonly tabs: Tab[] = [];
  private hasClosed = false;
  /** Each press to bring an earlier version back: at which page, which version, and over which. */
  private broughtBack: readonly { readonly tab: Tab; readonly life: number; readonly by: string; readonly version: number; readonly over: number }[] = [];

  constructor(private readonly random: () => number, readonly session: Session, private person: string | null, private readonly sleeps: boolean, private readonly sends: (() => number) | null, private readonly events: (() => number) | null, private readonly looks: (() => number) | null, private readonly accounts: (() => number) | null, private readonly papers: (() => number) | null, private readonly diaries: (() => number) | null, private readonly enquiries: (() => number) | null, readonly guests: GuestsBeside | null = null, private readonly resting: (() => number) | null = null) {}

  /** Whether nothing was wrong so far. Asked anew after whatever may have found something. */
  private holds(): boolean {
    return this.wrong.length === 0;
  }

  private below(count: number): number { return Math.floor(this.random() * count); }
  private one<T>(from: readonly T[]): T | undefined { return from[this.below(from.length)]; }
  /** Whether they have the plan by its link alone: they are shown no notes then. */
  private get byLink(): boolean {
    return this.accounts === null ? this.person === null || this.plan.owner === null : !showsNotes(this.session.server, PLAN, { person: this.person, secret: this.session.deviceAt(0).secrets.get(PLAN) ?? null });
  }
  private get scope(): Scope { return scopeOf(this.person ?? NOBODY, VENUE.id, PLAN); }
  /** No review holds whoever is at this page: they go on changing a plan that the venue has. A page of nobody's stays one, also when somebody has signed in beside it. */
  private isFree(tab: Tab): boolean {
    const { staff, platform } = this.session.server;
    return tab.person !== NOBODY && this.person !== null && (staff.includes(this.person) || platform?.includes(this.person) === true);
  }
  private get plan(): ServerPlan {
    const plan = this.session.server.plans[PLAN];
    if (plan === undefined) throw new Error("The plan is gone");
    return plan;
  }

  /** Before the story: somebody has moved a piece at the first device with nobody signed in and no connection, has made a guest list, and has gone. */
  async strangerBefore(): Promise<void> {
    const { session } = this;
    const tab = await session.open(PLAN, { person: null });
    tab.online = false;
    await tab.page("offline");
    await tab.change((document) => mapped(document, (one) => (one.id === pieceId(1) ? { ...one, positionX: 9000 } : one)));
    if (this.below(2) === 0) await tab.types("list", '["Ada"]');
    const { events } = this;
    if (events !== null && events() < 0.5) {
      const { change, words } = this.saysOf((count) => Math.floor(events() * count), 0);
      if (await tab.change((document) => ({ ...document, brief: change(document.brief) }))) this.story.push(`somebody ${words}`);
    }
    await session.pass(this.below(2) === 0 ? 300 : 5000);
    tab.close();
    if (this.person !== null) await session.signIn(0, { kind: "signed-in", personId: this.person });
    this.look("somebody moves 01 to 9000 at device 0 with nobody signed in, and goes");
  }

  async start(devices: number): Promise<void> {
    for (let device = 0; device < devices; device += 1) this.tabs.push(await this.session.open(PLAN, { device, person: this.person }));
    this.session.answers = false;
    this.look("the plan is opened");
  }

  /** Judges the moment, and stops the story at the first thing that is wrong. */
  private look(act: string): void {
    this.story.push(act);
    for (const tab of this.tabs) {
      if (tab.status === null) continue;
      this.met.add(`${tab.status.state} ${tab.status.cause ?? ""}`.trim());
      if (tab.offers.includes("bring-along")) this.met.add("from-nobody");
      if (tab.shown.detail?.includes(CHANGED_WORDS.fromNobody) === true) this.met.add("from-nobody, opened");
      if (this.sends !== null) for (const line of saysOfSend(tab)) this.met.add(line);
    }
    for (const tab of this.tabs) {
      const base = tab.asleep ? null : this.recordHere(tab)?.base ?? null;
      const said = base === null ? "" : JSON.stringify(base.texts);
      if (base !== null && !this.words.kept.some((one) => one.from === tab.whose && one.removals === base.removals && one.said === said)) this.words.kept.push({ from: tab.whose, removals: base.removals, said });
    }
    const { versions } = this.plan;
    this.words.stands(currentOf(this.plan).document);
    for (; this.counted < versions.length; this.counted += 1) {
      const version = versions[this.counted];
      if (version === undefined) continue;
      const texts = planListedTexts(version.document);
      // Only what a page of this session saved: a colleague may write what they like.
      for (const text of version.person === undefined ? [] : texts) {
        if (this.words.taken(text, version.by)) this.wrong.push(`words: "${text.text}" was taken out, and ${version.by} stored it again`);
        // Such an older copy, saved, puts them back: whoever reads the plan from then on has them from there.
        else if (this.words.wentOut(text)) this.words.own.add(text.text);
      }
      for (const { text } of texts) if (!this.words.stored.has(text)) this.words.stored.set(text, version.by);
    }
    this.wrong.push(...wrongIn(this.session.seen()), ...this.tabs.filter(({ asleep }) => !asleep).flatMap((tab) => [...tab.wrongOfTyped, ...tab.wrongOfScreen, ...this.wrongOfSheet(tab), ...this.wrongOfDiary(tab)]), ...this.asksOfOthers(), ...(this.guests?.wrong(this.tabs.filter(({ asleep }) => !asleep)) ?? []));
  }

  /** A label nobody has written before. */
  private label(): string {
    const label = labelOf(this.written);
    this.words.born.set(label, this.written);
    return label;
  }

  private text(kind: "notes" | "label" | "centerpiece", device: number): string {
    this.written += 1;
    const text = kind === "label" ? this.label() : kind === "notes" ? `Allergy number ${String(this.written)}` : `Flowers number ${String(this.written)}`;
    this.words.typed.set(text, { device, count: this.written });
    return text;
  }

  private async change(tab: Tab): Promise<string> {
    const pieces = (JSON.parse(tab.plan?.store.read("room") ?? '{"room":{"pieces":[]}}') as PlanSentDocumentV1).room.pieces;
    const at = this.one(pieces);
    // A piece whose note this person is not shown is given no other, and one they wrote themselves is sent once: how they go on changing it is not settled yet (contract 4.6).
    const unread = this.byLink || this.recordHere(tab)?.base?.withheld.includes("notes") === true;
    const sentOnce = unread && at !== undefined && ((at.notes ?? "") !== "" || this.noted.has(at.id) || (tab.plan?.held.ids() ?? []).includes(at.id) || this.recordHere(tab)?.base?.heldIds.includes(at.id) === true);
    const edit = (change: (one: Piece) => Piece) => (document: PlanSentDocumentV1): PlanSentDocumentV1 => mapped(document, (one) => (one.id === at?.id ? change(one as Piece) as typeof one : one));
    this.written += 1;
    const count = this.written;
    switch (this.below(7)) {
      case 0:
      case 1: {
        const field = this.one(["notes", "label", "centerpiece"] as const) ?? "notes";
        if (field === "notes" && sentOnce) return "";
        if (field === "notes" && at !== undefined) this.noted.add(at.id);
        const text = this.text(field, tab.device);
        return await tab.change(edit((one) => ({ ...one, [field]: text }))) ? `writes "${text}" on ${at?.id.slice(-2) ?? ""}` : "";
      }
      case 2: return at !== undefined && await tab.change((document) => ({ ...document, room: { ...document.room, pieces: [...document.room.pieces, { ...at, id: pieceId(100 + count), positionX: count }] } })) ? `copies ${at.id.slice(-2)}` : "";
      case 3: return pieces.length > 1 && await tab.change((document) => ({ ...document, room: { ...document.room, pieces: document.room.pieces.filter((one) => one.id !== at?.id) } })) ? `removes ${at?.id.slice(-2) ?? ""}` : "";
      default: return await tab.change(edit((one) => ({ ...one, positionX: count }))) ? `moves ${at?.id.slice(-2) ?? ""} to ${String(count)}` : "";
    }
  }

  /** Set-ups, which are never sent, beside every fourth change. No luck is drawn for it: the rest of a story stays as it was. */
  private async sets(tab: Tab): Promise<string> {
    return this.story.length % 4 === 0 && await tab.types("setups", `{"made":${String(this.story.length)}}`) ? ", and sets it up" : "";
  }

  private async undo(tab: Tab): Promise<string> {
    // What it brings back is no more theirs than it was: words that have gone since are asked about, as anywhere.
    if (!await tab.undo()) return "";
    for (const { text } of textsOf(tab.plan?.store.read("room") ?? "null").filter(ofTheEvent)) this.words.letGo.delete(text);
    return "undoes it";
  }

  private async press(tab: Tab): Promise<string> {
    const action = this.one(tab.offers.filter((id) => !["sign-in", "open-device-draft", "open-earlier-planner", "keep-as-new-plan", "to-account", "see-what-went"].includes(id)));
    return action === undefined ? "" : this.pressed(tab, action);
  }

  private async pressed(tab: Tab, action: ActionId, mayStay = true): Promise<string> {
    const room = tab.plan?.store.read("room") ?? null;
    if (action === "words-stay" && room !== null) for (const { text } of textsOf(room)) this.words.own.add(text);
    if (action === "words-go") for (const asked of this.session.asked) if (asked.what === "save") {
      const { document } = asked.body as { readonly document: PlanSentDocumentV1 };
      this.words.stands(document);
      for (const { text } of planListedTexts(document)) this.words.sent.add(text);
    }
    // What the plan has at that moment was not taken out of it, so it does not go with the rest; but what this page has asked them about does, also where somebody has put the same words back since.
    const there = new Set(planListedTexts(currentOf(this.plan).document).map(({ text }) => text));
    const record = this.recordHere(tab);
    const isAsked = record === null ? (): boolean => false : doubtsOf(record);
    if (action === "words-go" && room !== null) {
      const texts = textsOf(room);
      const goes = texts.filter((text) => (!there.has(text.text) || isAsked(text)) && (this.words.mayGo(text) || (isAsked(text) && this.words.namesSomebodyThere(text))));
      // Whoever is named in one that they are asked about is looked for in every other of theirs, wherever it stands (contract 4.6).
      const named = new Set(goes.filter(isAsked).flatMap(({ text }) => guestsIn(text)));
      for (const { text } of [...goes, ...texts.filter((one) => isAsked(one) && guestsIn(one.text).some((guest) => named.has(guest)))]) this.words.letGo.add(text);
    }
    // Where the browser asks whether to leave work that nothing else holds, every other person stays.
    tab.stays = mayStay && tab.asksBeforeLeaving && this.story.length % 2 === 0;
    const { reloads } = tab;
    await tab.press(action);
    const stayed = tab.stays && tab.reloads > reloads;
    tab.stays = false;
    return `presses ${action}${stayed ? ", is asked by the browser, and stays" : ""}`;
  }

  private async network(): Promise<string> {
    const { session } = this;
    const sending = this.one(session.wire);
    if (sending === undefined) return "";
    const name = `the ${sending.asked.what} of ${sending.tab.name}`;
    const said = (what: string): string => `${name} ${what}`;
    const luck = this.below(20);
    if (sending.answer === null && luck < 13) {
      session.arrive(sending);
      return said("arrives");
    }
    if (sending.alone) return "";
    if (sending.answer !== null && luck < 15) {
      session.answer(sending);
    } else if (luck < 17) {
      session.lose(sending, this.below(2) === 0 ? "timeout" : "failed");
    } else {
      const drawn = this.one<NetworkAnswer>([
        { kind: "response", status: 502, isJson: false, json: null },
        { kind: "response", status: 429, isJson: true, json: { error: "Too many.", code: "RATE_LIMITED", details: { retryAfterSeconds: 3 } } },
        { kind: "response", status: 409, isJson: true, json: { error: "Again.", code: "RETRY" } },
      ]);
      // Every other time the platform itself answers in the 502's place: it could not ask whose token that is. No luck is drawn for it.
      const { asked } = sending;
      const isUnasked = drawn?.kind === "response" && !drawn.isJson && sending.answer === null && this.story.length % 2 === 0 && asked.what !== "new-open" && asked.auth.token !== null;
      const answer = isUnasked ? NOBODY_COULD_CHECK : drawn;
      // Only what the platform never saw can have been refused by it.
      if (answer === undefined || (sending.answer !== null && answer.kind === "response" && answer.isJson)) return "";
      session.answer(sending, answer);
      await session.settle();
      return said(`is answered ${answer.kind === "response" ? String(answer.status) : ""}`);
    }
    await session.settle();
    return said(luck < 15 ? "is answered" : "is lost");
  }

  private world(): string {
    const { session } = this;
    const current = currentOf(this.plan).document;
    switch (this.below(11)) {
      case 0: {
        this.written += 1;
        session.act({ type: "colleague-adds", planId: PLAN, piece: piece(1000 + this.written, this.below(2) === 0 ? {} : { notes: `Allergy number ${String(this.written)}` }) });
        return "a colleague puts a piece in";
      }
      // The words on it are nobody's to keep out: whoever still has the piece may bring it back with them.
      case 1: {
        const at = this.one(current.room.pieces);
        if (at === undefined) return "";
        if ((at.notes ?? "") !== "" && this.below(2) === 0) {
          session.act({ type: "colleague-saves", planId: PLAN, document: mapped(current, (one) => (one.id === at.id ? { ...one, notes: "" } : one)) });
          return `a colleague clears the note on ${at.id.slice(-2)}`;
        }
        session.act({ type: "colleague-saves", planId: PLAN, document: { ...current, room: { ...current.room, pieces: current.room.pieces.filter((one) => one.id !== at.id) } } });
        return `a colleague takes ${at.id.slice(-2)} away`;
      }
      case 2: {
        const at = this.one(current.room.pieces);
        this.written += 1;
        const label = this.label();
        session.act({ type: "colleague-saves", planId: PLAN, document: mapped(current, (one) => (one.id === at?.id ? { ...one, label } : one)) });
        return `a colleague writes "${label}" on ${at?.id.slice(-2) ?? ""}`;
      }
      case 3:
      case 4:
        for (const { document } of this.plan.versions) for (const text of planListedTexts(document)) if (text.field === "notes") this.words.notes.set(text.text, this.plan.removals);
        session.act({ type: "retention-pass", planId: PLAN });
        return "the notes are taken out";
      case 5:
      case 6: {
        return this.erases(this.one(this.namesNow()));
      }
      case 7: {
        const open = session.server.switches.saveRoute === "open";
        session.act({ type: "switches", switches: { ...session.server.switches, saveRoute: open ? "closed" : "open", adoption: "open", newPlans: "open" } });
        return open ? "saving closes" : "saving opens";
      }
      case 8: {
        if (this.person === null || (this.plan.owner === null && (this.plan.inVenueWork === true || (this.enquiries?.() ?? 0) > 0.2))) return "";
        const theirs = this.plan.owner === this.person;
        session.act({ type: "claim", planId: PLAN, by: theirs ? "ben" : this.person });
        return theirs ? "the plan is no longer theirs" : "the plan is theirs again";
      }
      case 9: {
        // The older planner's routes write to a plan that nobody has saved here yet, and not each of them gives it a new revision.
        if (this.plan.format !== 1) return "";
        const movesRevision = this.below(2) === 0;
        const under = movesRevision ? "" : ", under the same revision";
        // Every other time it writes words only.
        if (this.written % 2 === 0) {
          session.act({ type: "older-route-writes", planId: PLAN, movesRevision });
          return `the older planner moves every piece${under}`;
        }
        this.written += 1;
        const label = this.label();
        session.act({ type: "older-route-writes", planId: PLAN, movesRevision, label });
        if (!this.words.stored.has(label)) this.words.stored.set(label, "older planner");
        return `the older planner writes "${label}" on the first piece${under}`;
      }
      default: {
        // The venue has answered it: nobody sends that one any more, and nobody takes it back.
        if (this.plan.review === "approved") return "";
        const status = LOOKED_AT[this.plan.review] === undefined ? "submitted" : "withdrawn";
        session.act({ type: "review", planId: PLAN, status });
        return `the plan is ${status}`;
      }
    }
  }

  private namesNow(): readonly string[] {
    return [...new Set(planListedTexts(currentOf(this.plan).document).flatMap((text) => text.text.match(NAME) ?? []))];
  }

  private erases(name: string | undefined): string {
    if (name === undefined) return "";
    this.words.erase(name, this.written, this.plan.removals);
    this.session.act({ type: "erasure", planId: PLAN, name: knownBy(name) });
    return `${name} is erased`;
  }

  /** What a story about sending has besides, after any act of it. Its luck is its own, so the rest of such a story is drawn as it always was. */
  async sendsBesides(): Promise<boolean> {
    const { sends, session } = this;
    if (sends === null || this.wrong.length > 0) return true;
    const below = (count: number): number => Math.floor(sends() * count);
    const awake = this.tabs.filter((tab) => !tab.asleep && tab.plan !== null);
    const [tab, luck] = [awake[below(awake.length)], below(24)];
    if (tab === undefined || luck >= 18) return true;
    const act = luck < 3 ? this.answersIt(below) : luck === 3 ? this.opensOrCloses() : luck === 4 && tab.sending.form?.working !== null ? this.erases(this.namesNow()[0]) : await this.atTheForm(tab, luck, below);
    if (act === "") return true;
    if (luck > 4) await session.settle();
    this.look(luck > 4 ? `${tab.name} ${act}` : act);
    return this.wrong.length === 0;
  }

  /** What a story about the plan's earlier versions has besides: somebody opens the sheet, reads on in it, looks at a version, brings it back or shuts the sheet, whatever else is under way. Its luck is its own too. */
  async looksBesides(): Promise<boolean> {
    const { looks, session } = this;
    if (looks === null || this.wrong.length > 0) return true;
    const below = (count: number): number => Math.floor(looks() * count);
    const awake = this.tabs.filter((tab) => !tab.asleep && tab.plan !== null);
    const [tab, luck] = [awake[below(awake.length)], below(12)];
    if (tab === undefined) return true;
    const asked = session.wire.filter((one) => one.asked.what === "history" && !one.alone);
    if (luck > 9) {
      // What the sheet has asked is answered sooner than the rest, or else hardly anybody would come as far as a version.
      for (const one of asked) {
        if (one.answer === null) session.arrive(one);
        if (below(4) > 0) session.answer(one);
      }
    } else if (luck === 9) {
      // Only over a plan that is saved can a room be brought back: now and then everything works for a while.
      session.answers = true;
      await session.settle();
      await session.pass(5000);
      this.look("everything works for a while");
      const first = await this.atTheSheet(tab, 4 + below(5), below);
      await session.pass(1000);
      if (first !== "") this.look(`${tab.name} ${first}`);
      session.answers = false;
      if (this.wrong.length > 0) return false;
    }
    const act = luck > 9 ? "" : await this.atTheSheet(tab, luck === 9 ? 4 : luck, below);
    await session.settle();
    if (act !== "") this.look(`${tab.name} ${act}`);
    else if (luck > 9 && asked.length > 0) this.look("what the earlier versions had asked is answered");
    return this.wrong.length === 0;
  }

  private async atTheSheet(tab: Tab, luck: number, below: (count: number) => number): Promise<string> {
    if (tab.plan === null || tab.asleep) return "";
    const { button, sheet } = tab.history;
    if (sheet === null) {
      if (luck % 2 === 0 && tab.offers.includes("see-what-went")) {
        await tab.press("see-what-went");
        return "looks at what went to the venue";
      }
      if (button === null) return "";
      await tab.looksBack((history) => { history.open(); });
      return "opens the earlier versions";
    }
    const { version, entries, moreWords } = sheet;
    if (luck === 0) {
      await tab.looksBack((history) => { history.close(); });
      return "shuts the earlier versions";
    }
    if (version !== null && luck > 3 && version.bringWords !== null) {
      this.broughtBack = [...this.broughtBack, { tab, life: tab.life, by: tab.whose, version: version.revision, over: this.recordHere(tab)?.base?.revision ?? 0 }];
      await tab.looksBack((history) => { history.bringBack(); });
      this.met.add("an earlier version brought back");
      return `brings version ${String(version.revision)} back`;
    }
    if (version !== null && luck > 1) {
      await tab.looksBack((history) => { history.look(null); });
      return "goes back to the list";
    }
    if (luck === 1 && moreWords !== null) {
      await tab.looksBack((history) => { history.more(); });
      return "reads further back";
    }
    const many = (entries ?? []).filter(({ savesWords }) => savesWords !== null);
    const sitting = many[below(Math.max(1, many.length))];
    if (luck < 4 && sitting !== undefined) {
      await tab.looksBack((history) => { history.saves(sitting.saves === null ? sitting.revision : null); });
      return sitting.saves === null ? `asks for each save up to version ${String(sitting.revision)}` : "puts the saves away";
    }
    const lines = (entries ?? []).flatMap((line) => line.saves ?? [line]);
    const line = lines[below(Math.max(1, lines.length))];
    if (line === undefined) return "";
    await tab.looksBack((history) => { history.look(line.revision); });
    return `looks at version ${String(line.revision)}`;
  }

  /** What the sheet, or the plan's line after it was shut, says of a version that was asked for there. */
  private wrongOfSheet(tab: Tab): readonly string[] {
    if (this.looks === null || tab.plan === null || tab.status === null) return [];
    const { problem = null } = tab.history.sheet ?? {};
    const pressed = this.broughtBack.filter((one) => one.tab === tab && one.life === tab.life).at(-1);
    const isDenied = (problem !== null && DENIALS.has(problem)) || tab.shown.detail?.includes(NOTICE_WORDS.notBroughtBack) === true;
    if (pressed === undefined || !isDenied) return [];
    const isThere = this.plan.versions.some(({ back, revision, by }) => back === pressed.version && revision === pressed.over + 1 && by === pressed.by);
    const byAnother = this.broughtBack.some((one) => one.tab !== tab && one.by === pressed.by && one.version === pressed.version && one.over === pressed.over);
    return isThere && !byAnother ? [`history: ${tab.name} says that version ${String(pressed.version)} was not brought back, and it was`] : [];
  }

  /** What a story about the plan on paper has besides: somebody opens the sheet of "Share this plan", has a PDF made, takes it away, or shuts the sheet over it. Its luck is its own too. */
  async papersBesides(): Promise<boolean> {
    const { papers, session } = this;
    if (papers === null || this.wrong.length > 0) return true;
    const below = (count: number): number => Math.floor(papers() * count);
    const awake = this.tabs.filter((tab) => !tab.asleep && tab.plan !== null);
    const [tab, luck] = [awake[below(awake.length)], below(10)];
    if (tab === undefined) return true;
    if (below(9) === 0) {
      // Hardly anybody would come as far as a file, were it not that now and then everything works for a while.
      session.answers = true;
      await session.settle();
      for (const then of [6, 5]) {
        const said = await this.atThePaper(tab, then);
        await session.pass(1000);
        if (said !== "") this.look(`${tab.name} ${said}, while everything works`);
      }
      session.answers = false;
      if (this.wrong.length > 0) return false;
    }
    const act = await this.atThePaper(tab, luck);
    const asked = session.wire.filter((one) => ["paper", "links"].includes(one.asked.what) && !one.alone);
    if (act === "" && luck > 5) {
      for (const one of asked) {
        if (one.answer === null) session.arrive(one);
        if (below(4) > 0) session.answer(one);
      }
    }
    await session.settle();
    if (act !== "") this.look(`${tab.name} ${act}`);
    else if (luck > 5 && asked.length > 0) this.look("what the sheet of links and the PDF had asked is answered");
    return this.wrong.length === 0;
  }

  private async atThePaper(tab: Tab, luck: number): Promise<string> {
    // While everything works, a page that had this to do loads itself again, and has nothing on it yet.
    if (tab.plan === null) return "";
    const { button, sheet } = tab.sharing;
    if (sheet === null) {
      if (button === null || luck > 6) return "";
      await tab.opensSheet();
      return "opens the sheet of links";
    }
    const { paper } = sheet;
    if (luck === 0) {
      await tab.shutsSheet();
      return "shuts the sheet of links";
    }
    if (paper === null) return "";
    if (paper.file !== null && luck < 5) {
      await tab.takesPaper(luck % 2 === 0 ? "send" : "save");
      this.met.add("a PDF taken away");
      return "takes the PDF away";
    }
    if (paper.makeWords === null || luck > 5) return "";
    await tab.makesPaper();
    return "has a PDF made";
  }

  /** Once everything works again nothing is still being made, and a PDF comes to whoever asks for one. */
  private async papersRest(): Promise<void> {
    if (this.papers === null) return;
    for (const tab of this.tabs) {
      if (tab.asleep || tab.plan === null || tab.sharing.sheet === null) continue;
      const { paper } = tab.sharing.sheet;
      if (paper !== null && paper.working !== null) this.wrong.push(`paper: ${tab.name} is still at work: ${paper.working}`);
      if (paper !== null && tab.shown.state === "saved") {
        await tab.makesPaper();
        if (tab.sharing.sheet.paper?.file === null) this.wrong.push(`paper: ${tab.name} has asked for a PDF where all works, and has none: ${String(tab.sharing.sheet.paper.problem)}`);
        else await tab.takesPaper("save");
        this.met.add("a PDF at rest");
      }
      await tab.shutsSheet();
    }
    await this.session.pass(1000);
    this.look("each sheet of links is shut");
  }

  /** What the venue has written down of the plan's event, for the time that it has been changed so often. Where its people choose layouts, it has two parts, one of them in another room. */
  diaryWith(count: number, chooses = false): Readonly<Record<string, PlanAround>> {
    this.chooses = chooses;
    const part = (id: string, name: string, isThisRoom: boolean): PlanAct => ({ id, name, startsAt: null, roomName: isThisRoom ? "Grand Hall" : "Saloon", isThisRoom, layout: null });
    const acts = !chooses ? null : this.session.server.around?.[PLAN]?.events[0]?.acts ?? [part(DINNER, "Dinner", true), part(DRINKS, "Drinks", false)];
    return { [PLAN]: { events: [{ id: THE_EVENT, name: `The diary, ${String(count)}`, isCalledOff: false, timeZone: "Europe/London", booked: [], layouts: [], acts, mayChoose: chooses }], further: 0, revision: null, stock: null } };
  }
  private diaryCount = 0;
  private chooses = false;
  /** Each press that chooses the plan for the dinner, at which page. What becomes of it that page has to say, for as long as it stands and is told of the diary. */
  private chose: readonly { readonly tab: Tab; readonly life: number }[] = [];

  /** Somebody of the venue's presses at a page, or a colleague chooses another layout, or none, somewhere else. */
  private async choosesOne(below: (count: number) => number): Promise<string> {
    const { session } = this, known = session.server.around?.[PLAN], [event] = known?.events ?? [];
    if (known === undefined || event === undefined) return "";
    if (below(14) === 0) {
      const layout = below(3) === 0 ? null : { planId: "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d09", name: "Long tables", isThisPlan: false, opensHere: true, chosenAt: session.now(), revision: null, isShown: true, hasChanged: false };
      session.server = { ...session.server, around: { ...session.server.around, [PLAN]: { ...known, events: [{ ...event, acts: event.acts?.map((one) => (one.id === DINNER ? { ...one, layout } : one)) ?? null }] } } };
      this.chose = [];
      return `a colleague chooses ${layout === null ? "no layout" : "another layout"} for the dinner`;
    }
    const can = this.tabs.filter((tab) => !tab.asleep && (partOf(tab)?.use ?? null) !== null), tab = can[below(can.length)];
    if (tab === undefined) return "";
    tab.plan?.diary.use(THE_EVENT, DINNER);
    this.chose = [...this.chose, { tab, life: tab.life }];
    this.met.add("pressed for a part of the day");
    await session.settle();
    return `${tab.name} chooses the plan for the dinner`;
  }

  /** Where their page still stands, whoever pressed is told what became of it: the dinner goes by this plan, or why it does not. */
  private wrongOfChosen(tab: Tab): readonly string[] {
    const part = partOf(tab), plan = this.session.server.plans[PLAN];
    if (!this.chooses || tab.diary === null || plan === undefined) return [];
    const { answer } = handle(this.session.server, { what: "around", ref: PLAN, auth: { token: tokenOf(tab.person), claimSecret: null } }, tab.whose, this.session.now());
    const there = answer.kind === "response" ? (answer.json as { readonly data: PlanAround }).data.events[0]?.acts?.find(({ id }) => id === DINNER) : undefined;
    // "As it is now" is a claim about the room on that page. Where the page has not opened the version that stands there, or the older planner has written into it since, "as it was" is as true.
    // What the older planner writes moves no version, so a page that is open hears nothing of it: of the room as it opened it, it goes on saying what was so.
    const room = tab.plan?.store.read("room") ?? null, now = currentOf(plan), roomOf = (document: PlanSentDocumentV1): string => layoutOf({ ...document, brief: null }, true);
    const isThatRoom = room !== null && [now.document, ...(now.before ?? [])].some((document) => roomOf(JSON.parse(room) as PlanSentDocumentV1) === roomOf(document)), isOpen = this.recordHere(tab)?.base?.revision === now.revision && (now.before ?? []).length === 0;
    const layout = there?.layout ?? null, was = "Uses this plan as it was";
    const right = there === undefined ? [undefined] : layout === null ? [ACT_WORDS.none] : !layout.isThisPlan ? [ACT_WORDS.byAnother("").slice(0, -1)] : layout.hasChanged || !isThatRoom ? [was] : isOpen ? [ACT_WORDS.byThis] : [ACT_WORDS.byThis, was];
    if (part !== undefined) this.met.add("a part of the day at rest");
    if (part !== undefined && layout?.isThisPlan === true) this.met.add("goes by this plan at rest");
    for (const [why, words] of Object.entries(ACT_WORDS.trouble)) if (part?.problem === words) this.met.add(`told why not: ${why}`);
    return [
      ...(right.some((words) => (words === undefined ? part === undefined : part?.stands.startsWith(words) === true)) ? [] : [`acts: ${tab.name} says "${part?.stands ?? "nothing"}" of the dinner at rest, and not "${right[0] ?? "nothing"}"`]),
      ...((part?.working ?? null) === null ? [] : [`acts: ${tab.name} still chooses at rest`]),
      ...(this.chose.some((one) => one.tab === tab && one.life === tab.life) && part !== undefined && part.problem === null && layout?.isThisPlan !== true ? [`acts: ${tab.name} was asked to choose the plan for the dinner. It was not chosen, and nothing is said of it`] : []),
    ];
  }

  /** What a story about the venue's diary has besides: the venue changes it, and what the pages ask of it comes, late or not at all. Its luck is its own too. */
  async diariesBesides(): Promise<boolean> {
    const { diaries, session } = this;
    if (diaries === null || this.wrong.length > 0) return true;
    const below = (count: number): number => Math.floor(diaries() * count), luck = below(10);
    let act = "";
    if (this.chooses && luck > 6) act = await this.choosesOne(below);
    else if (luck < 2) {
      this.diaryCount += 1;
      session.server = { ...session.server, around: this.diaryWith(this.diaryCount, this.chooses) };
      act = `the venue changes its diary, to ${String(this.diaryCount)}`;
    } else for (const one of session.wire.filter(({ asked, alone }) => ["around", "choose"].includes(asked.what) && !alone)) {
      const how = below(8);
      if (how > 5) continue;
      if (how === 0) session.lose(one, "failed");
      else {
        session.arrive(one);
        const back = session.wire.find(({ answered }) => answered === one.answered);
        if (how > 1 && back !== undefined) session.answer(back);
      }
      act = "what was asked of the venue's diary goes on its way";
    }
    await session.settle();
    if (act !== "") this.look(act);
    return this.wrong.length === 0;
  }

  /** What a story about guests has besides (walk-guests.ts). */
  async guestsBesides(): Promise<boolean> {
    if (this.guests === null || this.wrong.length > 0) return true;
    const act = await this.guests.act(this.tabs.filter((tab) => !tab.asleep && tab.plan !== null));
    if (act !== "") this.look(act);
    return this.wrong.length === 0;
  }

  /** Studio says whether anything is under way, people look away and back, and colleagues go on saving: what they save comes in without a reload wherever it can. */
  async restsBesides(): Promise<void> {
    const { resting, session } = this;
    const open = this.tabs.filter((tab) => !tab.asleep && tab.plan !== null);
    if (resting === null || this.wrong.length > 0) return;
    const luck = resting(), tab = open[Math.floor(resting() * open.length)], count = 2000 + this.story.length;
    if (tab === undefined) return;
    if (luck < 0.2) {
      const texts = resting() < 0.2 ? { notes: `Allergy number ${String(count)}` } : {};
      session.act({ type: "colleague-adds", planId: PLAN, piece: piece(count, texts) });
      this.look(`a colleague puts ${String(count)} in`);
    } else if (luck < 0.6) {
      const rests = resting() < 0.7;
      await tab.rests(rests);
      if (rests) tab.plan?.atRest();
      await session.settle();
      this.look(`${tab.name} is ${rests ? "at rest" : "in the middle of something"}`);
    } else if (luck < 0.75 && tab.visible) {
      await tab.page("hidden");
      await tab.page("visible");
      this.look(`somebody comes back to ${tab.name}`);
    } else if (luck > 0.85) {
      // Most answers of a story are late or lost: now and then everything works for a while, and a colleague saves just then.
      session.answers = true;
      await session.settle();
      await session.pass(5000);
      if (resting() < 0.7) session.act({ type: "colleague-adds", planId: PLAN, piece: piece(count) });
      if (tab.visible) {
        await tab.page("hidden");
        await tab.page("visible");
      }
      await session.pass(resting() < 0.5 ? 4000 : 61_000);
      this.look("everything works for a while, and a colleague may have saved");
      session.answers = false;
    }
    for (const one of open) if (one.plan !== null && one.status !== null && one.shown.detail?.includes(NOTICE_WORDS.cameIn) === true) this.met.add("came in");
  }

  /** A page says of the venue's diary only what the platform has told this person, and nothing once they are signed out. */
  private wrongOfDiary(tab: Tab): readonly string[] {
    const told = tab.plan === null || this.diaries === null ? null : tab.diary;
    // With what is not told any more goes what was said of a press.
    if (told === null) this.chose = this.chose.filter((one) => one.tab !== tab);
    if (told === null) return [];
    this.met.add("the diary told");
    const { log, signIns } = this.session, says = told.events.map(({ name }) => name).join();
    const wasTold = log.some(({ asked, answer }) => asked.what === "around" && asked.auth.token === tokenOf(tab.person) && answer.kind === "response" && answer.status === 200 && JSON.stringify(answer.json).includes(`"${says}"`));
    return [
      ...(wasTold ? [] : [`diary: ${tab.name} says "${says}", which the platform has not told ${tab.person}`]),
      ...(signIns.get(tab.device)?.kind === "signed-out" ? [`diary: ${tab.name} says "${says}" with nobody signed in`] : []),
    ];
  }

  /** Once everything works again each page that they come back to says what the venue's diary has now, where it is theirs to know. */
  private async diariesRest(): Promise<void> {
    if (this.diaries === null) return;
    const awake = this.tabs.filter((tab) => !tab.asleep && tab.plan !== null);
    for (const tab of awake) await tab.page("hidden");
    await this.session.pass(61_000);
    for (const tab of awake) await tab.page("visible");
    await this.session.settle();
    this.look("they come back to each page after a minute");
    for (const tab of awake) {
      const { plan } = tab;
      if (plan === null) continue;
      const theirs = this.plan.owner === tab.person, now = `The diary, ${String(this.diaryCount)}`, says = tab.diary?.events.map(({ name }) => name).join() ?? null;
      if (theirs) this.met.add("the diary at rest");
      // One that opened before the plan was theirs may not have read it again since.
      const right = theirs ? (["link", "maker"].includes(plan.reader) ? [now, null] : [now]) : [null];
      if (!right.includes(says)) this.wrong.push(`diary: ${tab.name} says "${String(says)}" at rest, and not "${String(right[0])}"`);
      this.wrong.push(...this.wrongOfChosen(tab));
    }
  }

  /** What a story about an enquiry has besides: whoever made the plan with nobody signed in writes to the venue, sends the plan with it, or shuts the form, and what the page asks comes, late or not at all. Its luck is its own too. */
  async enquiriesBesides(): Promise<boolean> {
    const { enquiries, session } = this;
    if (enquiries === null || this.wrong.length > 0) return true;
    const below = (count: number): number => Math.floor(enquiries() * count);
    const awake = this.tabs.filter((tab) => !tab.asleep && tab.plan !== null);
    const [tab, luck] = [awake[below(awake.length)], below(14)];
    if (tab === undefined) return true;
    if (below(9) === 0) {
      // Few would come as far as an answer, were it not that now and then everything works for a while.
      session.answers = true;
      await session.settle();
      await session.pass(5000);
      this.look("everything works for a while");
      for (const then of [5, 2, 8]) {
        const said = await this.atTheEnquiry(tab, then, below);
        await session.pass(1000);
        if (said !== "") this.look(`${tab.name} ${said}`);
      }
      session.answers = false;
      if (this.wrong.length > 0) return false;
    }
    const act = await this.atTheEnquiry(tab, luck, below);
    if (act !== "") this.look(`${tab.name} ${act}`);
    for (const one of session.wire.filter(({ asked, alone }) => asked.what === "enquire" && !alone)) {
      const how = below(10);
      if (how > 6) continue;
      if (how < 2) session.lose(one, how === 0 ? "failed" : "timeout");
      // One that has arrived already is refused by nobody any more: only its answer can still go wrong.
      else if (how === 2) session.answer(one, this.inItsPlace(one.answer === null ? below(4) : 1 + below(2)));
      else {
        session.arrive(one);
        const back = session.wire.find(({ answered }) => answered === one.answered);
        if (how > 3 && back !== undefined) session.answer(back, how === 4 ? this.inItsPlace(1 + below(2)) : null);
      }
      await session.settle();
      this.look("the enquiry goes on its way");
    }
    await session.settle();
    return this.wrong.length === 0;
  }

  /** What somebody between the page and the platform says, or the platform before it has looked at anything. */
  private inItsPlace(which: number): NetworkAnswer {
    if (which === 0) return { kind: "response", status: 429, isJson: true, json: { error: "Too many.", code: "RATE_LIMITED", details: { limit: "network", max: 60, retryAfterSeconds: 40 } } };
    if (which === 1) return { kind: "response", status: 502, isJson: false, json: null };
    if (which === 2) return { kind: "response", status: 500, isJson: true, json: { error: "No.", code: "INTERNAL_ERROR" } };
    return { kind: "response", status: 409, isJson: true, json: { error: "Again.", code: "RETRY" } };
  }

  private async atTheEnquiry(tab: Tab, luck: number, below: (count: number) => number): Promise<string> {
    if (tab.plan === null || tab.asleep) return "";
    const { button, form } = tab.sending;
    if (form === null) {
      if (button === null || luck > 9) return "";
      await tab.opensForm(luck > 6 ? `Is there a cloakroom for ${String(below(3) + 80)}?` : "");
      return `opens the form behind "${button}"`;
    }
    if (form.putRight !== null && luck === 3) {
      await tab.putsRight();
      this.met.add("an address put right");
      return `presses "${form.putRight}"`;
    }
    if (form.ask === null && (form.sendWords !== null || luck > 3)) return "";
    if (luck === 0 || form.ask === null) {
      await tab.shutsForm();
      return `shuts "${form.title}"`;
    }
    if (luck < 5 || (tab.asked.email === "" && luck < 12)) {
      const email = ["ella@example.com", "tom@example.com", "ella@example.com", "tom@example", ""][below(5)] ?? "";
      await tab.tells({ email, name: ["", "Ella Reid"][below(2)] ?? "", ...(below(3) === 0 ? { message: `We are ${String(below(200))}.` } : {}) }, below(4) * 1_000);
      return `writes to the venue as "${email}"`;
    }
    const twice = luck === 13;
    tab.pressesEnquiry();
    if (twice) tab.pressesEnquiry();
    await this.session.settle();
    this.met.add("an enquiry pressed");
    return `presses "${form.sendWords ?? ""}" under "${form.title}"${twice ? ", twice" : ""}`;
  }

  /** Once everything works again nobody is left to wonder: the page finds out what became of the last one, sends another, and says beside the plan which version they have. */
  private async enquiriesRest(): Promise<void> {
    const { session } = this;
    if (this.enquiries === null) return;
    const there = (): readonly { readonly revision: number }[] => this.plan.enquiries ?? [];
    // The tab that saves may have to be loaded again first, and the others wait with it, as for a send.
    const waits = (tab: Tab): boolean => this.tabs.some((one) => one.device === tab.device && one.status !== null && one.offers.includes("reload"));
    const isTheirs = (tab: Tab): boolean => !tab.asleep && tab.plan !== null && tab.status?.state === "saved" && !tab.offers.includes("reload") && this.recordHere(tab)?.about.canSend === "enquiry" && this.plan.owner === null && currentOf(this.plan).document.room.pieces.length > 0;
    for (const tab of this.tabs) {
      const says = (what: string): void => { this.wrong.push(`ends: ${tab.name} says "${[tab.sending.button, tab.sending.form?.title, ...tab.sending.form?.lines ?? [], tab.sending.form?.working].filter((text) => typeof text === "string").join(" | ")}", and ${what}`); };
      if (tab.asleep || tab.plan === null) continue;
      if (tab.sending.form?.working === "Saving your last changes first…" || tab.sending.form?.working === "The plan is on its way…") says("three minutes have gone by");
      if (!isTheirs(tab) || waits(tab)) continue;
      if (tab.sending.button === null) {
        says("the plan is saved, and there is no button to send it with");
        continue;
      }
      if (tab.sending.button.startsWith("Did it reach")) {
        if (tab.sending.form === null) await tab.opensForm();
        // With other words by now it goes as another, and that one needs an address in full.
        if (!tab.asked.email.trim().endsWith(".com")) await tab.tells({ email: "ella@example.com" });
        tab.pressesEnquiry();
        await session.settle();
        if (!/^(?:Not sent|Sent) to /u.test(tab.sending.form?.title ?? "")) says("where all works they can find out");
        this.met.add("an enquiry found out about");
        this.look(`${tab.name} finds out what became of its enquiry`);
      }
      if (tab.sending.form !== null) await tab.shutsForm();
      // What another tab has only just saved is known here within the minute.
      await session.pass(61_000);
      const before = there().length;
      // More than these the platform takes of no plan within an hour.
      if (before > 7 || !isTheirs(tab)) continue;
      if (waits(tab)) continue;
      await tab.opensForm();
      await tab.sendsEnquiry({ email: "ella@example.com" });
      if (tab.sending.form?.title.startsWith("Sent to") !== true || there().length !== before + 1) says(`the venue has ${String(there().length - before)} more, where all works`);
      await tab.shutsForm();
      this.met.add("an enquiry at rest");
      this.look(`${tab.name} sends the plan with an enquiry, and shuts the form`);
    }
    await session.pass(61_000);
    // What went from another tab a page learns once somebody looks at it again.
    for (const tab of this.tabs) if (!tab.asleep) await tab.page("visible");
    for (const tab of this.tabs) {
      const last = there().at(-1);
      if (last === undefined || !isTheirs(tab) || waits(tab)) continue;
      const { detail } = tab.shown, isOlder = last.revision !== currentOf(this.plan).revision;
      if (detail?.includes("Sent to ") !== true || detail.includes("It has changed since then.") !== isOlder) this.wrong.push(`ends: ${tab.name} says "${String(detail)}" beside the plan, and the venue has ${isOlder ? "an older version" : "this one"}`);
      this.met.add(isOlder ? "an older version is there" : "this version is there");
    }
  }

  /** Once everything works again an open sheet is the platform's own list, or says that it could not be read. Then it is shut. */
  private async sheetsRest(): Promise<void> {
    if (this.looks === null) return;
    const newest = this.plan.versions.at(-1)?.revision;
    for (const tab of this.tabs) {
      if (tab.asleep || tab.plan === null) continue;
      const { sheet } = tab.history;
      if (sheet === null) continue;
      if (sheet.working !== null) this.wrong.push(`history: ${tab.name} is still at work: ${sheet.working}`);
      const first = sheet.entries?.[0];
      const isNewest = first === undefined || first.revision === newest;
      // Beside a version that is looked at, it is said there.
      const isSaid = sheet.lines.length > 1 || (sheet.version?.lines ?? []).some((line) => line === HISTORY_WORDS.moved || line === HISTORY_WORDS.choose);
      if (sheet.entries === null ? sheet.problem === null : !isNewest && ((sheet.problem === null && !isSaid && tab.shown.state === "saved") || first.marks.includes(HISTORY_WORDS.now))) this.wrong.push(`history: ${tab.name} shows version ${String(first?.revision)} as the newest, and it is ${String(newest)}`);
      this.met.add("an open sheet at rest");
      await tab.looksBack((history) => { history.close(); });
    }
    await this.session.pass(1000);
    this.look("each sheet of earlier versions is shut");
    for (const tab of this.tabs) if (this.wrong.length === 0) await this.whatWentRests(tab);
  }

  /** The version that the venue has, while the plan is another one by now; null while it is that very one, or there is none. The platform's own records say so, and no page. */
  private wentBefore(): { readonly mark: "sent" | "approved"; readonly revision: number; readonly version: number } | null {
    const { review, sentAt, owner, sends = [], enquiries = [] } = this.plan, now = currentOf(this.plan).revision;
    const isHeld = LOOKED_AT[review] !== undefined;
    const went = isHeld ? sends.filter((one) => one.sentAt === sentAt).at(-1) : review === "draft" || owner === null ? enquiries.at(-1) : undefined;
    return went === undefined || went.revision === now ? null : { mark: isHeld && this.plan.frozen?.find((one) => one.version === went.version)?.approved === true ? "approved" : "sent", revision: went.revision, version: went.version };
  }

  /** What the venue has is mostly what stands on the page as a story ends: a colleague changes the plan once more, and then it is another version. */
  private async whatWentOnceChanged(): Promise<void> {
    const { session } = this;
    if (this.wrong.length > 0 || session.server.plans[PLAN] === undefined || LOOKED_AT[this.plan.review] === undefined) return;
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(999) });
    await this.whatWentSince("a colleague changes the plan that the venue has");
  }

  /** The venue takes a plan that it has only heard of, perhaps with an enquiry, and says no; then it is changed again, and put away. Each time every page speaks of one version, and shows that one. */
  private async whatWentOnceAnswered(): Promise<void> {
    const { session } = this;
    if (this.wrong.length > 0 || session.server.plans[PLAN] === undefined || this.plan.format === 1 || LOOKED_AT[this.plan.review] !== undefined) return;
    for (const [count, statuses, said] of [[998, ["submitted", "rejected"], "a colleague changes the plan, the venue takes it as it is, and turns it down"], [997, ["archived"], "a colleague changes it again, and it is put away"]] as const) {
      session.act({ type: "colleague-adds", planId: PLAN, piece: piece(count) });
      for (const status of statuses) session.act({ type: "review", planId: PLAN, status });
      await this.whatWentSince(said);
      if (this.wentBefore() !== null) this.met.add(`the venue ${count === 998 ? "turned it down" : "put it away"}, and it has another version`);
    }
  }

  private async whatWentSince(said: string): Promise<void> {
    const { session } = this;
    if (this.wrong.length > 0) return;
    await session.pass(61_000);
    for (const tab of this.tabs) if (!tab.asleep) await tab.page("visible");
    for (const tab of this.tabs) if (!tab.asleep && tab.status !== null && tab.offers.includes("reload")) await tab.press("reload");
    await session.pass(5000);
    this.look(said);
    for (const tab of this.tabs) if (this.wrong.length === 0) await this.whatWentRests(tab);
  }

  /** A page that shows the plan as it is offers to show what the venue has, where that is another version and nowhere else; and shows that one. What they have approved stands with their answer, and nowhere beside it. */
  private async whatWentRests(tab: Tab): Promise<void> {
    if (tab.asleep || tab.plan === null || tab.status === null) return;
    const { state } = tab.status, record = this.recordHere(tab), current = currentOf(this.plan);
    const isAsItIs = (state === "saved" || state === "view-only") && !this.tabs.some((one) => one.device === tab.device && one.status !== null && one.offers.includes("reload"));
    if (!isAsItIs || record === null || record.base?.revision !== current.revision || record.base.withheld.length > 0 || record.about.reader === "link" || tab.history.button === null) return;
    const went = this.wentBefore(), ways = [...tab.shown.actions, ...[tab.sending.answer?.see ?? null].flatMap((one) => one ?? [])].filter(({ id }) => id === "see-what-went"), offered = ways[0]?.label ?? null;
    if (ways.length > 1) this.wrong.push(`what went: ${tab.name} offers it twice`);
    const label = went === null ? null : `See what was ${went.mark}`;
    if (offered !== label) this.wrong.push(`what went: ${tab.name} offers ${offered ?? "nothing"}, and the venue has ${went === null ? "the plan as it is, or none" : `version ${String(went.revision)} (${went.mark}), and the plan is at ${String(current.revision)}`}`);
    if (offered === null || went === null || this.wrong.length > 0) return;
    await tab.press("see-what-went");
    await this.session.pass(1000);
    const placesOf = (pieces: readonly { readonly positionX: number }[]): string => pieces.map(({ positionX }) => positionX).join(" ");
    const there = this.plan.frozen?.find(({ version }) => version === went.version)?.document.room.pieces ?? [];
    const shown = tab.history.sheet?.version ?? null, places = shown === null ? null : placesOf((JSON.parse(shown.room) as { readonly objects: readonly { readonly positionX: number }[] }).objects);
    if (shown?.revision !== went.revision || places !== placesOf(there)) this.wrong.push(`what went: ${tab.name} shows version ${String(shown?.revision)} with pieces at ${places ?? "none"} as what was ${went.mark}, and that was version ${String(went.revision)} with pieces at ${placesOf(there)}: ${tab.history.sheet?.problem ?? ""}`);
    this.met.add(`what was ${went.mark} is looked at`);
    await tab.looksBack((history) => { history.close(); });
    await this.session.pass(1000);
    this.look(`${tab.name} has looked at what was ${went.mark}`);
  }

  /** What a story about the event has besides, after any act of it: something is said of it at a page, or by a colleague. Its luck is its own too. */
  async saysBesides(): Promise<boolean> {
    const { events, session } = this;
    if (events === null || this.wrong.length > 0) return true;
    const below = (count: number): number => Math.floor(events() * count);
    const awake = this.tabs.filter((tab) => !tab.asleep && tab.plan !== null);
    const [tab, luck] = [awake[below(awake.length)], below(12)];
    if (luck > 5) return true;
    if (luck === 5) {
      const { change, words } = this.saysOf(below, null);
      const { document } = currentOf(this.plan);
      const brief = change(document.brief);
      if (brief === document.brief) return true;
      session.act({ type: "colleague-saves", planId: PLAN, document: { ...document, brief } });
      this.look(`a colleague ${words}`);
      return this.wrong.length === 0;
    }
    if (tab === undefined) return true;
    const { change, words } = this.saysOf(below, tab.device);
    const before = tab.plan?.store.read("room") ?? null;
    if (!await tab.change((document) => ({ ...document, brief: change(document.brief) }))) return true;
    // What they have taken away themselves, or written over, nobody looks for any more.
    const now = new Set(textsOf(tab.plan?.store.read("room") ?? "null").map(({ text }) => text));
    if (before !== null) for (const { text } of textsOf(before).filter(ofTheEvent)) if (!now.has(text)) this.words.letGo.add(text);
    this.look(`${tab.name} ${words}`);
    return this.wrong.length === 0;
  }

  /** What a story about a plan of nobody's has besides, after any act of it: it is put in an account, or somebody goes to sign in for that, or it is taken elsewhere. Its luck is its own too. */
  async accountsBesides(): Promise<boolean> {
    const { accounts, session } = this;
    if (accounts === null || this.wrong.length > 0) return true;
    const below = (count: number): number => Math.floor(accounts() * count);
    const awake = this.tabs.filter((tab) => !tab.asleep && tab.plan !== null);
    // The page leaves once what was being saved has been.
    for (const gone of awake) if (gone.went.at(-1)?.kind === "sign-in") {
      await this.goesToSignIn(gone, below);
      return this.wrong.length === 0;
    }
    const [tab, luck] = [awake[below(awake.length)], below(60)];
    if (luck === 0 && below(2) === 0) {
      // In another window, by the older planner; or the venue makes an event of it.
      if (this.plan.owner !== null) return true;
      const isTaken = below(2) === 0;
      const { inVenueWork: atWork, ...free } = this.plan;
      const wasAtWork = atWork === true;
      // What the venue works with is nobody's to take. It may let the plan go again, and somebody takes it in that same minute.
      if (wasAtWork || !isTaken) session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: wasAtWork ? free : { ...free, inVenueWork: true } } };
      if (isTaken) session.act({ type: "claim", planId: PLAN, by: "ben" });
      if (wasAtWork && isTaken) this.met.add("let go by the venue, and taken");
      this.look(`${wasAtWork ? "the venue lets the plan go" : isTaken ? "somebody takes the plan" : "the venue takes the plan into its work"}${wasAtWork && isTaken ? ", and somebody takes it" : ""}`);
      return this.wrong.length === 0;
    }
    // Once it is in an account a visitor's own way to send it is over, so a story about that goes there seldom.
    if (tab === undefined || luck > (this.enquiries === null ? 24 : 1) || !tab.offers.includes("to-account")) return true;
    this.look(`${tab.name} ${await this.pressed(tab, "to-account")}`);
    this.met.add(`pressed ${this.person === null ? "with nobody signed in" : "by whoever is signed in"}`);
    return this.wrong.length === 0;
  }

  /** The page has left for the sign-in: they sign in there, or do not, and come back to it sooner or later. */
  private async goesToSignIn(tab: Tab, below: (count: number) => number): Promise<void> {
    const { session } = this;
    tab.close();
    tab.went.length = 0;
    const [how, late] = [below(6), below(8) === 0];
    if (late) await session.pass(1_900_000);
    else await session.pass(5000);
    if (how > 0) {
      this.person ??= "anna";
      await session.signIn(tab.device, { kind: "signed-in", personId: this.person });
      this.met.add("signed in for it");
    }
    tab.start();
    await session.settle();
    this.look(`${tab.name} comes back from the sign-in${how > 0 ? "" : " with nobody signed in"}${late ? ", long after" : ""}`);
  }

  /** One thing said of the event: its name, its day, how many come, or something that happens at it. `device`: where somebody types it; null for a colleague. */
  private saysOf(below: (count: number) => number, device: number | null): { readonly change: (brief: PlanBrief | null) => PlanBrief | null; readonly words: string } {
    this.written += 1;
    const count = this.written;
    const typed = (text: string): string => {
      this.words.born.set(text, count);
      if (device !== null) this.words.typed.set(text, { device, count });
      return text;
    };
    const which = below(4);
    /** One that is there already, or the first. */
    const at = (brief: PlanBrief | null): string | undefined => (brief === null ? undefined : brief.schedule[which % Math.max(brief.schedule.length, 1)]?.key);
    switch (below(8)) {
      case 0:
      case 1: {
        const title = typed(labelOf(count).replace("The table of", "The wedding of"));
        return { change: (brief) => briefOf({ title }, brief), words: `calls the event "${title}"` };
      }
      case 2: return { change: (brief) => (brief === null || brief.title === "" ? brief : briefOf({ title: "" }, brief)), words: "takes the event's name away" };
      case 3: return { change: (brief) => briefOf({ date: `2027-03-0${String(1 + which)}` }, brief), words: `says that it is on day ${String(1 + which)}` };
      case 4: return { change: (brief) => briefOf({ guests: String(100 + count) }, brief), words: `says that ${String(100 + count)} come` };
      case 5: return { change: (brief) => (at(brief) === undefined ? brief : briefOf({ schedule: brief?.schedule.filter(({ key }) => key !== at(brief)) ?? [] }, brief)), words: "takes something out of the event" };
      case 6: {
        const use = typed(useOf(count));
        return { change: (brief) => (at(brief) === undefined ? brief : briefOf({ schedule: brief?.schedule.map((one) => (one.key === at(brief) ? { ...one, use } : one)) ?? [] }, brief)), words: `calls something at the event "${use}"` };
      }
      default: {
        const use = which === 0 ? "Dinner" : typed(useOf(count));
        return { change: (brief) => ((brief?.schedule.length ?? 0) > 3 ? brief : briefOf({ schedule: [...brief?.schedule ?? [], activity(100 + count, { use, time: `1${String(which)}:00` })] }, brief)), words: `puts "${use}" into the event` };
      }
    }
  }

  /** The venue looks at a plan that it has, and answers. */
  private answersIt(below: (count: number) => number): string {
    if (!["submitted", "under_review"].includes(this.plan.review)) return "";
    const status = (["changes_requested", "changes_requested", "rejected", "approved", "under_review"] as const)[below(5)] ?? "rejected";
    if (status === this.plan.review) return "";
    this.session.act({ type: "review", planId: PLAN, status });
    this.met.add(`the venue: ${status}`);
    return `the venue says ${status}`;
  }

  private opensOrCloses(): string {
    const { switches } = this.session.server;
    const sendRoute = switches.sendRoute === "open" ? "closed" : "open";
    this.session.act({ type: "switches", switches: { ...switches, sendRoute } });
    this.hasClosed = true;
    return `sending is ${sendRoute}`;
  }

  private async atTheForm(tab: Tab, luck: number, below: (count: number) => number): Promise<string> {
    const { button, form } = tab.sending;
    // An enquiry is written elsewhere in the story.
    if (form !== null && form.ask !== null) return "";
    if (form !== null && form.sendWords !== null) {
      if (luck > 15) {
        await tab.shutsForm();
        return "shuts the form";
      }
      this.written += 1;
      const typed = [`The board's dinner, number ${String(this.written)}`, " ", "A plan ".repeat(40)][below(12)];
      const twice = below(4) === 0;
      tab.pressesSend(typed);
      // The field has gone with the first press; the second is made with what stood in it. The page itself can have gone: a device failed.
      if (twice && tab.plan !== null) tab.pressesSend(typed ?? form.name?.value ?? "");
      return `presses "${form.sendWords}"${twice ? " twice" : ""}${typed === undefined ? "" : ` with the name "${typed.slice(0, 30)}"`}`;
    }
    if (form !== null && luck > 11) {
      await tab.shutsForm();
      return form.working === null ? "shuts what it has read" : "shuts the form while it is under way";
    }
    if (form === null && button !== null) {
      await tab.opensForm();
      return `presses "${button}"`;
    }
    // Whoever reads that nobody knows whether it was withdrawn presses again before long.
    const again = tab.shown.detail?.includes(NOTICE_WORDS.withdrawnUnknown) === true;
    return luck > (again ? 6 : 11) && tab.offers.includes("withdraw") ? this.pressed(tab, "withdraw") : "";
  }

  private async somebody(tab: Tab): Promise<string> {
    const { session } = this;
    if (this.sleeps && this.below(3) === 0) return this.goesToSleep(tab);
    switch (this.below(9)) {
      case 0:
      case 1:
      case 2:
        await tab.reopen();
        return "closes the page and opens it again";
      case 3:
        await tab.page("restored");
        return "comes back to a page the browser froze";
      case 4:
        await tab.page(tab.online ? "offline" : "online");
        return tab.online ? "is connected again" : "loses the connection";
      case 5: {
        if (this.tabs.filter((one) => one.device === tab.device).length > 1) return "";
        this.tabs.push(await session.open(PLAN, { device: tab.device, online: tab.online }));
        return "opens the plan in a second tab";
      }
      case 6: {
        if (this.person === null) return "";
        const now = session.signIns.get(tab.device);
        await session.signIn(tab.device, now?.kind === "signed-in" ? { kind: "signed-out" } : { kind: "signed-in", personId: this.person });
        return now?.kind === "signed-in" ? "is signed out" : "signs in again";
      }
      case 7: {
        const device = session.deviceOf(tab);
        device.full = !device.full;
        return device.full ? "has a device that is full" : "has room on the device again";
      }
      default: {
        const { page } = { page: this.below(2) === 0 ? "hidden" as const : "visible" as const };
        await tab.page(page);
        return `has the page ${page}`;
      }
    }
  }

  /** Left for another tab first, or put away where it stands: with its lock, as older browsers and phones do it, or without. */
  private async goesToSleep(tab: Tab): Promise<string> {
    if (this.below(2) === 0) await tab.page("hidden");
    const lock = this.below(2) === 0 ? "kept" as const : "given-away" as const;
    tab.sleeps(lock);
    await this.session.settle();
    this.met.add("asleep");
    return `is put to sleep, its lock ${lock === "kept" ? "in its hand" : "given to the next"}`;
  }

  private async woken(tab: Tab): Promise<void> {
    const as = this.below(2) === 0 ? "restored" as const : "visible" as const;
    await tab.wakes(as, this.below(2) === 0);
    this.look(`${tab.name} wakes, and says that it ${as === "restored" ? "was restored" : "is on screen"}`);
  }

  /** One thing happens. False when it could not. */
  async next(): Promise<boolean> {
    const tab = this.one(this.tabs);
    if (tab === undefined) return false;
    if (tab.asleep) {
      if (this.below(3) > 0) return false;
      await this.woken(tab);
      return this.wrong.length === 0;
    }
    const luck = this.below(100);
    let act: string;
    if (luck < 22) {
      act = await this.change(tab);
      if (act !== "") act += await this.sets(tab);
    }
    else if (luck < 26) act = await this.undo(tab);
    else if (luck < 48) act = await this.network();
    else if (luck < 70) {
      const ms = this.one([300, 1500, 1500, 5000, 20_000, 61_000]) ?? 0;
      await this.session.pass(ms);
      act = `${String(ms / 1000)} seconds go by`;
    } else if (luck < 82) act = tab.plan === null ? "" : await this.press(tab);
    else if (luck < 91) act = await this.somebody(tab);
    else act = this.world();
    if (act === "") return false;
    this.look(luck < 26 || (luck >= 70 && luck < 91) ? `${tab.name} ${act}` : act);
    return this.wrong.length === 0;
  }

  /** Nobody has anything in hand any more, and Studio says so. */
  private async allLetGo(): Promise<void> {
    if (this.resting === null) return;
    for (const tab of this.tabs) if (!tab.asleep && tab.plan !== null) await tab.rests(true);
    for (const tab of this.tabs) if (!tab.asleep) tab.plan?.atRest();
    await this.session.settle();
  }

  /** Everything works again and nobody does anything more: each page comes to rest, and says what is so. */
  async rest(): Promise<void> {
    const { session } = this, guestsRest = this.guests?.rests(this.tabs.filter(({ asleep }) => !asleep));
    session.answers = true;
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "open", ...(this.sends === null && this.enquiries === null ? {} : { sendRoute: "open" }) } });
    session.devices.forEach((device) => { device.full = false; });
    if (this.person !== null && this.plan.owner !== this.person && (this.accounts === null || this.plan.owner !== null)) session.act({ type: "claim", planId: PLAN, by: this.person });
    await this.allOnScreen();
    if (this.person !== null) for (const device of session.devices.keys()) await session.signIn(device, { kind: "signed-in", personId: this.person });
    await session.settle();
    // One that slept in the background may have been opened again just now, because its device's records had gone.
    await this.allOnScreen();
    await this.allLetGo();
    await session.pass(180_000);
    this.look("everything works again, and three minutes go by");
    await this.sheetsRest();
    await this.papersRest();
    await this.diariesRest();
    await this.enquiriesRest();
    // A page that waited for a sheet to be shut is loaded again only now, and saves what it finds on the device.
    if (this.resting !== null) await session.pass(180_000);
    this.restsWell();
    this.wrong.push(...guestsRest?.(this.tabs.filter(({ asleep }) => !asleep)) ?? []);
    const sleepers = this.tabs.filter(({ asleep }) => asleep);
    if (sleepers.length > 0 && this.wrong.length === 0) {
      for (const tab of sleepers) {
        tab.online = true;
        await this.woken(tab);
      }
      await session.pass(180_000);
      this.look("three minutes more");
      this.restsWell();
    }
    this.lastWords();
    if (this.wrong.length === 0) await this.reloaded();
    const how = this.below(6);
    if (this.wrong.length === 0 && how < 2) await this.keptAsNew();
    if (this.wrong.length === 0 && how === 2) await this.goes();
    else if (this.wrong.length === 0) {
      await this.chosen();
      if (guestsRest !== undefined && this.holds()) {
        await session.pass(65_000);
        this.wrong.push(...guestsRest(this.tabs, "guests at rest, with every question answered"));
      }
    }
    // With what they were asked about settled, the plan can go to the venue from more pages.
    if (this.enquiries !== null && how > 2 && this.wrong.length === 0 && session.server.plans[PLAN] !== undefined) {
      await session.pass(61_000);
      await this.enquiriesRest();
    }
    if (this.looks !== null) {
      await this.whatWentOnceAnswered();
      await this.whatWentOnceChanged();
    }
  }

  private async allOnScreen(): Promise<void> {
    for (const tab of this.tabs.filter(({ asleep }) => !asleep)) {
      if (!tab.online) await tab.page("online");
      if (!tab.visible) await tab.page("visible");
    }
  }

  /** And of whose the plan is: what is so, and what can be done about it. */
  private accountRests(tab: Tab): void {
    const { state, reloadOffered } = tab.status ?? { state: null, reloadOffered: false };
    if ((state !== "saved" && state !== "view-only") || reloadOffered) return;
    const secret = this.session.deviceOf(tab).secrets.get(PLAN) ?? null;
    this.wrong.push(...restsUntrue(this.session.server, { name: tab.name, person: tab.person === NOBODY ? null : tab.person, planId: PLAN, secret, detail: tab.shown.detail, offers: tab.offers.includes("to-account"), now: this.session.now() }));
    if (hoursUntilRemoved(this.session.server, this.plan, this.session.now()) !== null) this.met.add("nobody's at the end");
    else if (this.plan.owner === tab.person) this.met.add("theirs at the end");
    if (saysOfAccount(tab.shown.detail).inAccount) this.met.add("said to be in their account at the end");
  }

  /** What each page that is awake says once nothing is in the way any more: a tab that sleeps holds up none of the others. */
  private restsWell(): void {
    for (const tab of this.tabs.filter(({ asleep }) => !asleep)) {
      if (tab.status === null) {
        if (tab.outcome === null) this.wrong.push(`ends: ${tab.name} never opened`);
        continue;
      }
      const { state, cause, readOnly, words } = tab.status;
      // With nobody signed in, a plan that somebody else has put in an account is out of their reach, and stays so.
      if (this.accounts !== null && this.person === null && this.plan.owner !== null) continue;
      // Somebody has signed in beside a page of nobody's, and what was made on it is in this tab alone: it stays as it is, and says where the work is and that there is a way to sign in.
      if (tab.person === NOBODY && tab.status.keptOn === "tab" && this.session.signIns.get(tab.device)?.kind === "signed-in" && cause === "sign-in-or-not-found" && tab.offers.includes("sign-in")) continue;
      // The device's records of the plan went from under this page: it sends nothing and asks for a reload, which is all it can know (rows 22 and 44).
      if (this.recordHere(tab) === null) {
        if (state !== "not-saved" || cause !== "refused" || !tab.offers.includes("reload")) this.wrong.push(`ends: ${tab.name} says "${words}", and its records of the plan are gone`);
        continue;
      }
      const lookedAt = this.isFree(tab) && this.plan.review !== "archived" ? null : LOOKED_AT[this.plan.review] ?? null;
      const isOver = readOnly?.reason === "saving-not-open" || (atVenue(readOnly?.reason ?? null) && readOnly?.reason !== lookedAt);
      if (isOver && words !== "View only") this.wrong.push(`ends: ${tab.name} says "${words}", and it is over`);
      if (isOver && lookedAt === null && !tab.offers.includes("reload")) this.wrong.push(`ends: ${tab.name} says "${words}", the plan can be changed again, and there is no way to`);
      if (lookedAt !== null && readOnly?.reason !== lookedAt) this.wrong.push(`ends: ${tab.name} says "${words}" and takes changes, and the plan is with the venue`);
      if (this.sends !== null) this.sendRests(tab);
      if (this.accounts !== null) this.accountRests(tab);
      // Whoever was read as a stranger, and has the notes from another window, is to open the plan again: an answer that comes late looks just like the one to somebody who has lost their place at the venue.
      const readAsAStranger = this.recordHere(tab)?.about.reader === "link" && this.recordHere(tab)?.base?.withheld.includes("notes") === false;
      if (tab.shown.detail?.includes("A newer version is ready") === true && !readAsAStranger && currentOf(this.plan).by !== "older planner" && this.recordHere(tab)?.base?.revision === currentOf(this.plan).revision) this.wrong.push(`ends: ${tab.name} offers a newer version, and has it already`);
      if (state === "saving" || state === "opening" || cause === "offline" || cause === "unreachable" || cause === "paused") this.wrong.push(`ends: ${tab.name} is left at ${state} ${cause ?? ""}`);
      if (cause !== null && (cause === "saving-not-open" || cause === "signed-out" || isOutOfReach(cause as Cause) || (cause === "sent" && lookedAt === null))) this.wrong.push(`ends: ${tab.name} still says ${cause}, and it is over`);
    }
  }

  /** And of a send: none is under way any more, what the form says of the plan is so, and a plan that can be sent has its button. */
  private sendRests(tab: Tab): void {
    const { button } = tab.sending;
    // What is left to say of an enquiry is looked at by that one's own judge.
    const form = isOfAnEnquiry(tab.sending.form) ? null : tab.sending.form;
    const record = this.recordHere(tab);
    const isThere = LOOKED_AT[this.plan.review] !== undefined;
    const says = (what: string): void => { this.wrong.push(`ends: ${tab.name} says "${[form?.title, ...form?.lines ?? [], form?.working].filter((text) => typeof text === "string").join(" ")}", and ${what}`); };
    if (form !== null && form.working !== null) says("three minutes have gone by");
    // A question about their words comes before anything is saved or read again, and the answer to it is looked at below.
    if (record !== null && record.sending !== null && tab.status?.cause !== "words-in-doubt") says("still keeps the key of a send, and the plan can be read");
    if (!isThere && (form?.title.startsWith("Sent to") === true || form?.lines.some((line) => line.includes("with them already")) === true)) says("the plan is not with the venue");
    if (isThere && form?.lines.some((line) => /^Not sent\.|\bnot with\b/u.test(line)) === true) says("the plan is with the venue");
    // The tab that sends may have to be loaded again first, and the others wait with it: that is pressed below, and looked at again.
    if (this.tabs.some((one) => one.device === tab.device && one.status !== null && one.offers.includes("reload"))) return;
    // Sending is opened once, and a page that was open then learns of it when it reads the plan again. So does one that read it while saving was closed.
    const isSendable = this.session.server.platform?.includes(this.person ?? "") !== true && !this.hasClosed && !this.tabs.some((one) => one.device === tab.device && one.readWhileClosed) && this.person !== null && !isThere && this.plan.format === 2 && this.plan.owner === this.person && currentOf(this.plan).document.room.pieces.length > 0 && tab.status?.state === "saved";
    if (isSendable && button === null) says("the plan is saved, and there is no button to send it with");
  }

  /** The plan is deleted, or swept away: no page goes on calling it saved, or asks what cannot be done any more, and the work stays on the device. */
  private async goes(): Promise<void> {
    const { session } = this;
    session.act({ type: "delete", planId: PLAN });
    await session.pass(65_000);
    this.story.push("the plan is deleted, and a minute goes by");
    this.met.add("deleted");
    for (const tab of this.tabs) {
      if (tab.status === null || tab.plan === null) continue;
      const { cause, readOnly, words } = tab.status;
      if (readOnly?.reason !== "refused-layout" && cause !== "gone" && cause !== "sign-in-or-not-found") this.wrong.push(`ends: ${tab.name} says "${words} ${tab.shown.detail ?? ""}", and the plan is gone`);
      if (tab.offers.some((id) => id !== "keep-as-new-plan" && id !== "sign-in" && id !== "words-stay" && id !== "words-go" && id !== "reload")) this.wrong.push(`ends: ${tab.name} offers ${tab.offers.join(" and ")}, and the plan is gone`);
    }
    this.wrong.push(...wrongIn(session.seen()));
  }

  /** Whoever can keep their work as a new plan does: what was taken out of the plan is not in that one either. */
  private async keptAsNew(): Promise<void> {
    const { session, words } = this;
    // Nobody can read the plan here since somebody else took it, so nothing here can know what was taken out of it after that.
    if (this.accounts !== null && this.person === null && this.plan.owner !== null) return;
    for (const tab of [...this.tabs]) {
      if (tab.plan === null || !tab.offers.includes("keep-as-new-plan")) continue;
      this.story.push(`${tab.name} ${await this.pressed(tab, "keep-as-new-plan")}`);
      await session.pass(5000);
      // That page has gone to the new plan.
      for (const one of this.tabs.filter(({ went }) => went.length > 0)) {
        one.close();
        this.tabs.splice(this.tabs.indexOf(one), 1);
      }
    }
    for (const planId of Object.keys(session.server.plans)) {
      if (planId === PLAN) continue;
      for (const [at, device] of session.devices.entries()) {
        const room = device.kept.get(deviceKey(scopeOf(this.person ?? NOBODY, VENUE.id, planId), "studio", "room"));
        if (room === undefined) continue;
        this.met.add("kept-as-new");
        for (const text of textsOf(room)) if (words.taken(text, fromOf(at, this.person ?? NOBODY))) this.wrong.push(`words: "${text.text}" was taken out, and device ${String(at)} took it into a new plan`);
      }
    }
  }

  private recordHere(tab: Tab): BridgeRecordV1 | null {
    const { record } = heldHere(this.session.deviceOf(tab), tab.memory.memory, tab.person, VENUE.id, PLAN);
    return record === null ? null : JSON.parse(record) as BridgeRecordV1;
  }

  /** Each reload that is offered is pressed, in whichever tab, and keeps its promise: nothing is left that only another one could bring in. */
  private async reloaded(): Promise<void> {
    const { session, tabs } = this;
    const offers = (tab: Tab): boolean => tab.plan !== null && tab.offers.includes("reload");
    // Three times at the most: a tab beside it that opens later may read a set of held pieces that is newer still.
    for (let round = 0; round < 3; round += 1) {
      for (const tab of tabs) if (offers(tab)) await tab.press("reload");
      await session.pass(65_000);
    }
    this.look("every reload that is offered is pressed, and three minutes go by");
    for (const tab of tabs) {
      if (tab.plan === null || tab.status === null) continue;
      if (offers(tab)) this.wrong.push(`ends: ${tab.name} says "${tab.status.detail ?? ""}", and has been loaded again`);
      const room = tab.plan.store.read("room");
      const now = currentOf(this.plan);
      // Read by its link and saved so, a page has the plan without its notes, and says nothing of them, until somebody tells it that they are shown them now.
      const withNotes = !this.byLink && this.recordHere(tab)?.base?.withheld.includes("notes") !== true;
      const here = room === null ? null : layoutOf(JSON.parse(room) as PlanSentDocumentV1, false, withNotes);
      // What the older planner wrote in place, with no new revision, is seen at the next load, and no reload is offered for it.
      if (tab.status.state === "saved" && ![now.document, ...(now.before ?? [])].some((document) => layoutOf(document, false, withNotes) === here)) this.wrong.push(`ends: ${tab.name} says "Saved", and the plan has another version, which it was asked to open`);
      if (this.sends !== null) this.sendRests(tab);
      if (this.accounts !== null) this.accountRests(tab);
    }
    this.lastWords();
  }

  /** Every question that still stands is answered, one tab after another and whichever way. Nobody else does anything, so there is an end to them. */
  private async chosen(): Promise<void> {
    const { session, tabs } = this;
    const answers = (tab: Tab): readonly ActionId[] => (tab.plan === null ? [] : tab.offers.filter((id) => ["mine", "theirs", "words-stay", "words-go", "withdraw-and-keep", "show-sent-plan", "retry", "reload", "bring-along"].includes(id)));
    // What only a tab holds is replaced by nothing, and nothing comes beside it, however often that is asked for: such a page says so each time, and its work stays.
    const stays = (tab: Tab): boolean => tab.status?.keptOn === "tab" && /so nothing was replaced\.|and nothing was replaced\./u.test(tab.shown.detail ?? "");
    for (let round = 0; round < 20 && this.wrong.length === 0; round += 1) {
      // Nor does its person go on asking while another page has a question that can be settled.
      const settles = tabs.filter((tab) => answers(tab).length > 0 && !stays(tab));
      const asked = settles.length > 0 ? settles : tabs.filter((tab) => answers(tab).length > 0);
      const tab = asked[round % Math.max(asked.length, 1)];
      if (tab === undefined) break;
      // Work that only a tab holds is not replaced, and no words are taken out of it, and the page says so; and somebody who goes back and forth stops doing so.
      const keeps = answers(tab).filter((id) => id !== "theirs" && id !== "show-sent-plan" && (id !== "words-go" || tab.status?.keptOn !== "tab" || round < 3));
      // A piece that has to be put back is put back by taking the other version.
      const putBack = tab.shown.detail?.includes("Put it back to save.") === true;
      const action = putBack && answers(tab).includes("theirs") ? "theirs" : this.one(keeps.length > 0 && (tab.status?.keptOn === "tab" || round > 5) ? keeps : answers(tab));
      if (action !== undefined) this.story.push(`${tab.name} ${await this.pressed(tab, action, round < 3)}`);
      await session.pass(65_000);
      this.look("a minute goes by");
    }
    for (const tab of tabs) if (answers(tab).length > 0 && !stays(tab)) this.wrong.push(`ends: ${tab.name} says "${tab.shown.words} ${tab.shown.detail ?? ""}" and asks again, however often it is answered`);
    if (this.sends !== null) for (const tab of tabs) if (tab.plan !== null && tab.status !== null) this.sendRests(tab);
    if (this.accounts !== null) for (const tab of tabs) if (tab.plan !== null && tab.status !== null) this.accountRests(tab);
    this.lastWords();
  }

  /** 4.6, at rest: no text that was taken out is left where the bridge has judged, and none that was not has changed. */
  private lastWords(): void {
    const { session, words } = this;
    const { removals } = this.plan;
    for (const [at, device] of session.devices.entries()) {
      const base = device.kept.get(deviceKey(this.scope, "bridge", "base"));
      const room = device.kept.get(deviceKey(this.scope, "studio", "room"));
      if (base === undefined || room === undefined) continue;
      const record = JSON.parse(base) as BridgeRecordV1;
      if (record.base?.removals !== removals) continue;
      const inDoubt = doubtsOf(record);
      const from = fromOf(at, this.person ?? NOBODY);
      for (const text of textsOf(room)) if (words.taken(text, from) && !inDoubt(text)) this.wrong.push(`words: device ${String(at)} still has "${text.text}"`);
      this.untouched(at);
      this.setAside(at, device);
    }
  }

  /** 4.6: the plan takes no change while words are in doubt, so what a person is asked about is what stands there, word for word. */
  private asksOfOthers(): readonly string[] {
    return this.session.devices.flatMap((device, at) => {
      const [base, room] = [device.kept.get(deviceKey(this.scope, "bridge", "base")), device.kept.get(deviceKey(this.scope, "studio", "room"))];
      const { inDoubt } = JSON.parse(base ?? "{}") as Partial<BridgeRecordV1>;
      if (room === undefined || inDoubt === undefined || inDoubt.length === 0) return [];
      const there = new Map(textsOf(room).map((text) => [placeOf(text), text.text]));
      return inDoubt.flatMap((word) => (there.get(placeOf(word)) === word.text ? [] : [`words: device ${String(at)} asks about "${word.text}", and "${there.get(placeOf(word)) ?? ""}" stands there`]));
    });
  }

  /** The same of the versions set aside there, each by what its own record holds in doubt. */
  private setAside(at: number, device: ModelDevice): void {
    const versions = new ModelRecords(device, { memory: null, wrote: () => undefined }).versionsAsideNow(this.scope);
    for (const { id, texts, record } of versions) {
      // One that a tab put there from its own older reading is gone through once the plan is opened there again, and that tab asks to be loaded again.
      if (record.base !== null && record.base.removals !== this.plan.removals && this.session.tabsAt(at).some((tab) => tab.plan !== null && tab.offers.includes("reload"))) continue;
      const inDoubt = doubtsOf(record);
      const from = fromOf(at, this.person ?? NOBODY);
      for (const text of texts) if (this.words.taken(text, from) && !inDoubt(text)) this.wrong.push(`words: the version ${id.slice(-4)} that device ${String(at)} set aside still has "${text.text}"`);
    }
  }

  private untouched(device: number): void {
    const { session, words } = this;
    const from = fromOf(device, this.person ?? NOBODY);
    // A tab that held it alone, on a device that keeps nothing, may have been the one that saved it, and may have gone on from there.
    const { versions } = this.plan;
    const alone = versions.filter((version) => version.by.startsWith(`${from}, only in`)).map((version) => version.document);
    const saved = [[...versions].reverse().find((version) => version.by === from)?.document, ...alone];
    const copy = session.devices[device]?.kept.get(deviceKey(this.scope, "studio", "room"));
    const meant = session.meant.find((one) => one.from === from && !one.mayBeAside);
    if (meant === undefined) return;
    // Words the platform has held may be what went: where a colleague has changed them since, or a name that a colleague put there was erased, its own stand.
    // They are its own as it is now, or as it was when this device last read it: the older planner may have written over that very version since, more than once.
    const base = JSON.parse(session.devices[device]?.kept.get(deviceKey(this.scope, "bridge", "base")) ?? "null") as BridgeRecordV1 | null;
    const read = this.plan.versions.find((version) => version.revision === base?.base?.revision) ?? currentOf(this.plan);
    const stand = [currentOf(this.plan).document, read.document, ...(read.before ?? [])];
    const standing = new Set(stand.flatMap((document) => planListedTexts(document).map((text) => text.text)));
    const clearedThere = stand.map(bareIn);
    // A name the device could only take for the erased one goes with it, and the text without it may be let go after that.
    const letGo = (text: PlanListedText): boolean => [text.text, words.erased(text.text), ...(words.names.size > 0 ? nameless(text.text) : [])].some((one) => words.letGo.has(one));
    // Of what a copy that is known by its tables said of the event, a colleague may have taken the whole line out since.
    const lines = stand.map((document) => new Set((document.brief?.schedule ?? []).map(({ key }) => key)));
    const wentWithItsLine = (text: PlanListedText): boolean => meant.unread && ofTheEvent(text) && text.id !== PLAN_BRIEF_TEXT_ID && lines.some((keys) => !keys.has(text.id));
    // Words that were never saved are cleaned of it too, where the platform had held the name in others.
    const isCleaned = (text: string, now: string): boolean => words.names.size > 0 && nameless(text).includes(now) && (text.match(NAME) ?? []).every((name) => now.match(NAME)?.includes(name) === true || words.heldName(name));
    const theirs = (text: PlanListedText, now: string | undefined): boolean => (now !== undefined && isCleaned(text.text, now)) || words.held(text.text) && (now === undefined ? wentWithItsLine(text) || clearedThere.some((bare) => bare(text)) : standing.has(now));
    // Beside a plan whose event they are not shown theirs stands by itself, whatever becomes of the room; and whoever is shown it at last has theirs in the version that was set aside for it.
    const { aside } = heldHere(session.deviceAt(device), null, this.person ?? NOBODY, VENUE.id, PLAN);
    const isHere = new Set([...aside, copy ?? "null"].flatMap(textsOf).filter(ofTheEvent).map(({ text }) => text));
    // So the copy is known by its tables alone then: what they said of the event is in no version that was saved.
    const isUnshown = meant.unread || !isShown(session.server, meant);
    const known = (document: PlanSentDocumentV1): string => layoutOf(isUnshown ? { ...document, brief: null } : document, true);
    const layout = known(JSON.parse(meant.room) as PlanSentDocumentV1);
    // Once the device has gone on to a newer version, what was meant may be another's: an undo brought back the very version that stood, which the older planner may have written over since.
    if (copy !== undefined && known(JSON.parse(copy) as PlanSentDocumentV1) !== layout) saved.push(...versions.flatMap((version) => [version.document, ...(version.before ?? [])]));
    // Where the work is: on the device, in the newest version this device saved, or in one that a tab of it alone saved.
    const gone = [copy === undefined ? undefined : JSON.parse(copy) as PlanSentDocumentV1, ...saved].filter((one) => one !== undefined).filter((one) => known(one) === layout).map((document) => {
      const there = new Map(planListedTexts(document).map((text) => [`${text.id} ${text.field}`, text.text]));
      return textsOf(meant.room).flatMap((text) => {
        const now = there.get(`${text.id} ${text.field}`);
        // In a version that a tab alone saved, its person may have written on.
        return now === text.text || theirs(text, now) || (alone.includes(document) && words.typedOver(now, text.text, device)) || now === words.erased(text.text) || letGo(text) || (ofTheEvent(text) && [text.text, words.erased(text.text)].some((one) => isHere.has(one))) || (text.field === "notes" && words.notes.has(text.text)) ? [] : [`words: "${text.text}" is now "${now ?? ""}", and nobody took it out`];
      });
    });
    if (gone.every((one) => one.length > 0)) this.wrong.push(...gone.flat());
  }
}

/** When the plan had gone, in a story that begins with the plan at its venue. */
const SENT_BEFORE = "2026-12-19T10:00:00.000Z";

/** The secret of a plan that was made in this browser with nobody signed in. */
const MADE_HERE = "the secret of the browser that made it";

/** The lines of a send on a page, without what stands for one plan alone. */
function saysOfSend(tab: Tab): readonly string[] {
  if (tab.plan === null) return [];
  const { form } = tab.sending;
  const lines = form === null ? [] : [form.title, ...(form.sendWords === null ? form.lines : form.lines.slice(0, 1)), form.working, form.name?.problem ?? null];
  return lines.flatMap((line) => (line === null ? [] : [`"${line.replace(/ (?:at|on) \d[^.]*(?=\.|$)/u, "").replace(/: The board.*$/u, "")}"`]));
}

/** The session of one number: so many things happen, and then everything works again. With `events` somebody says what the event is. With `looks` somebody looks at its earlier versions, and brings them back. With `sends` it is about a plan that can be sent to its venue, or that the venue has when it begins. */
export async function walked(seed: number, acts = 40, { sends = false, events = false, looks = false, accounts = false, papers = false, diaries = false, chooses = false, enquiries = false, guests = false, rests = false }: { readonly sends?: boolean | "the venue has it"; readonly events?: boolean; readonly looks?: boolean; readonly accounts?: boolean; readonly papers?: boolean; readonly diaries?: boolean; readonly chooses?: boolean; /** Only of a plan that is nobody's: with `accounts`. */ readonly enquiries?: boolean; readonly guests?: boolean; readonly rests?: boolean } = {}): Promise<Walked> {
  const random = numbersFrom(seed);
  const laid = documentOf(piece(1, { notes: "Allergy number 0", label: "The table of Mary Smith0" }), piece(2), piece(3, { centerpiece: "Low flowers" }));
  // Of every other event something has been said before.
  const document = events && seed % 2 === 0 ? { ...laid, brief: briefOf({ title: "The wedding of Mary Smith0", date: "2027-03-01", guests: "96", schedule: [activity(1), activity(2, { room: "saloon", use: "Mary Smith0 speaks", time: "21:00" })] }) } : laid;
  // One in seven is about a plan that belongs to nobody, arranged by whoever has its link: they are shown no notes.
  const isThere = sends === "the venue has it";
  const person = (accounts ? seed % 2 === 0 : seed % 7 === 0) && !isThere ? null : "anna";
  // One in thirteen starts at a computer that somebody else has used, at a plan that is open to whoever has its link.
  const shared = !accounts && person !== null && seed % 13 === 5;
  // No review holds the venue's administrator, one in nine of those that send, nor the platform's, another one: who can not send it.
  const isTeam = (nine: number): boolean => sends !== false && !shared && seed % 9 === nine;
  // Where somebody looks for what the venue has, that administrator is one in three: whoever else changes the plan meanwhile is a colleague.
  const roles = { staff: person !== null && (chooses || isTeam(7) || (isThere && looks && seed % 3 === 1)) ? [person] : [], platform: person !== null && isTeam(4) ? [person] : [] };
  const open = { saveRoute: "open", adoption: "open", newPlans: "open" } as const;
  // Somebody who looks at its earlier versions had worked on it on other days: with less in it, with one more table, and with nothing.
  const [less, more, empty] = [documentOf(piece(1, { label: "The table of Mary Smith0" })), documentOf(...laid.room.pieces, piece(4, { chairStyle: "Gold" })), documentOf()];
  const days = looks ? { versions: [less, more, empty, document].map((then, at) => ({ revision: at + 1, document: then, by: "the start", at: at < 3 ? `2026-12-2${String(at + 1)}T15:09:00.000Z` : NOW, saveId: null })) } : {};
  const start = serverWith([planOf(document, { ...days, format: seed % 5 === 0 && !isThere ? 1 : 2, owner: shared || accounts ? null : person, ...(accounts ? { secret: MADE_HERE } : {}), ...(isThere ? { review: "submitted", sentAt: SENT_BEFORE } : {}),
    // The version that went, as the platform keeps it.
    ...(isThere && looks ? { sends: [{ key: "before", revision: 4, version: 1, created: true, sentBy: "anna", sentAt: SENT_BEFORE }], frozen: [{ version: 1, revision: 4, document: withNotesWithheld(document), contentDigest: planContentDigest(withNotesWithheld(document)), frozenAt: SENT_BEFORE, name: A_NAME, approved: false }] } : {}) })], { switches: sends !== false || enquiries ? { ...open, sendRoute: "open" } : open, ...roles });
  // In one of four Studio speaks each time that it is told something, while the bridge is at it.
  const session = new Session(start, { locks: seed % 11 !== 0, speaks: seed % 4 === 2 });
  // In one of four the browser puts tabs to sleep.
  const walk = new Walk(random, session, person, seed % 4 === 1, sends !== false ? numbersFrom(seed * 104_729 + 7) : null, events ? numbersFrom(seed * 611_953 + 11) : null, looks ? numbersFrom(seed * 1_299_709 + 13) : null, accounts ? numbersFrom(seed * 2_750_159 + 17) : null, papers ? numbersFrom(seed * 1_500_450 + 19) : null, diaries ? numbersFrom(seed * 1_600_033 + 23) : null, enquiries ? numbersFrom(seed * 1_700_021 + 29) : null, guests ? new GuestsBeside(session, numbersFrom(seed * 1_800_017 + 31)) : null, rests ? numbersFrom(seed * 1_640_531 + 37) : null);
  if (guests) session.server = { ...session.server, guests: seed % 2 === 0 ? guestsBefore() : {} };
  if (diaries) session.server = { ...session.server, around: walk.diaryWith(0, chooses) };
  // They made the plan in this browser, with nobody signed in.
  if (accounts) session.deviceAt(0).secrets.set(PLAN, MADE_HERE);
  if (shared) await walk.strangerBefore();
  await walk.start(accounts ? 1 : 1 + (seed % 2));
  for (let act = 0; act < acts && walk.wrong.length === 0; act += 1) {
    await walk.next();
    await walk.sendsBesides();
    await walk.saysBesides();
    await walk.looksBesides();
    await walk.accountsBesides();
    await walk.papersBesides();
    await walk.diariesBesides();
    await walk.enquiriesBesides();
    await walk.guestsBesides();
    await walk.restsBesides();
  }
  if (walk.wrong.length === 0) await walk.rest();
  return {
    wrong: walk.wrong, story: walk.story, met: [...walk.met, ...walk.guests?.met ?? []], saves: session.log.filter((one) => one.asked.what === "save").length, sends: session.sent("send").length,
    trace: () => traceOf(`made-up session ${String(seed)}`, start, session.steps),
  };
}
