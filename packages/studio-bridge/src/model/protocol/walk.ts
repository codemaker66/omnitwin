import { deviceKey, NOBODY, scopeOf, type Scope } from "../../core/records/scope.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { isOutOfReach } from "../../core/protocol/phase.js";
import type { Cause } from "../../core/protocol/state.js";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { PLAN_ERASED_WORD, planListedTexts, type PlanListedText } from "@omnitwin/types/plan-texts";
import type { ActionId } from "../../ports/studio-surface.js";
import type { NetworkAnswer } from "../../ports/index.js";
import { atVenue, fromOf, layoutOf, wrongIn } from "./account.js";
import { documentOf, piece, pieceId, PLAN, planOf } from "./made-up.js";
import { heldHere, ModelRecords, type ModelDevice } from "./records.js";
import { currentOf, mapped, serverWith, VENUE, type ServerPlan } from "./server.js";
import { Session, type Tab } from "./session.js";

// ---------------------------------------------------------------------------
// Made-up sessions by the thousand. One number makes one session: what the
// people at two devices do, what the network loses, delays and refuses, what
// a colleague saves, who signs out, and when words are taken out of the plan.
// The same number always makes the same one, so a fault found is a case.
// ---------------------------------------------------------------------------

export interface Walked { readonly wrong: readonly string[]; readonly story: readonly string[]; readonly met: readonly string[]; readonly saves: number; readonly sends: number }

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
const NAME = /Mary Smith\d+/gu;
/** The name itself, and not the beginning of a longer one: "Mary Smith1" is nobody in "Mary Smith11". */
const whole = (name: string): RegExp => new RegExp(`${name}(?!\\d)`, "gu");
const textsOf = (room: string): readonly PlanListedText[] => planListedTexts(JSON.parse(room) as PlanSentDocumentV1);

/** Why a plan that somebody sent, or the venue has answered, can only be looked at. */
const LOOKED_AT: Readonly<Partial<Record<ServerPlan["review"], string>>> = { submitted: "sent", under_review: "in-review", approved: "approved", archived: "archived" };

const NOBODY_COULD_CHECK: NetworkAnswer = { kind: "response", status: 503, isJson: true, json: { error: "We couldn't check your sign-in.", code: "SIGN_IN_UNAVAILABLE" } };

/** What went from the plan and must not come back, kept by the judge as it happens and read off nothing of the bridge's. */
class Words {
  readonly notes = new Set<string>();
  readonly names = new Set<string>();
  /** What a person wrote again by an undo, or said should stay: theirs from then on. */
  readonly own = new Set<string>();
  readonly letGo = new Set<string>();
  /** Every text somebody has typed: at which device, and in which order. */
  readonly typed = new Map<string, { readonly device: number; readonly count: number }>();
  /** Every text the platform has held, as it first held it, and who stored it first. */
  readonly stored = new Map<string, string>();

  /**
   * Whether a text of this device's is one that was taken out. Words that only one tab held, and stored, can stand in
   * an older copy on the device: nothing there says that the platform ever had them, so that copy is not judged by them.
   */
  taken({ text, field }: PlanListedText, by: string): boolean {
    const first = this.stored.get(text) ?? "";
    if (this.own.has(text) || (first !== by && first.startsWith(`${by}, only in`))) return false;
    return this.wentOut({ text, field });
  }

  /** What stands now was typed at this device after the text it stands in place of. */
  typedOver(now: string | undefined, text: string, device: number): boolean {
    const typed = this.typed.get(now ?? "");
    return typed?.device === device && typed.count > (this.typed.get(text)?.count ?? 0);
  }

  wentOut({ text, field }: Pick<PlanListedText, "text" | "field">): boolean {
    return (field === "notes" && this.notes.has(text)) || [...this.names].some((name) => whole(name).test(text));
  }

  /** Whether the platform has held it, as it was stored or as an erasure left it there. */
  held(text: string): boolean {
    return this.stored.has(text) || [...this.stored.keys()].some((stored) => this.erased(stored) === text);
  }

  /** The text with every erased name taken out. */
  erased(text: string): string {
    return [...this.names].reduce((rest, name) => rest.replaceAll(whole(name), PLAN_ERASED_WORD), text);
  }
}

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

  constructor(private readonly random: () => number, readonly session: Session, private readonly person: string | null, private readonly sleeps: boolean, private readonly sends: (() => number) | null) {}

  private below(count: number): number { return Math.floor(this.random() * count); }
  private one<T>(from: readonly T[]): T | undefined { return from[this.below(from.length)]; }
  private get scope(): Scope { return scopeOf(this.person ?? NOBODY, VENUE.id, PLAN); }
  private get plan(): ServerPlan {
    const plan = this.session.server.plans[PLAN];
    if (plan === undefined) throw new Error("The plan is gone");
    return plan;
  }

  async start(devices: number): Promise<void> {
    for (let device = 0; device < devices; device += 1) this.tabs.push(await this.session.open(PLAN, { device, person: this.person }));
    this.session.answers = false;
    this.look("the plan is opened");
  }

  /** Judges the moment, and stops the story at the first thing that is wrong. */
  private look(act: string): void {
    this.story.push(act);
    for (const tab of this.tabs) if (tab.status !== null) this.met.add(`${tab.status.state} ${tab.status.cause ?? ""}`.trim());
    if (this.sends !== null) for (const tab of this.tabs) for (const line of saysOfSend(tab)) this.met.add(line);
    const { versions } = this.plan;
    for (; this.counted < versions.length; this.counted += 1) {
      const version = versions[this.counted];
      if (version === undefined) continue;
      for (const { text } of planListedTexts(version.document)) if (!this.words.stored.has(text)) this.words.stored.set(text, version.by);
      if (version.saveId === null) continue;
      for (const text of planListedTexts(version.document)) {
        if (this.words.taken(text, version.by)) this.wrong.push(`words: "${text.text}" was taken out, and ${version.by} stored it again`);
        // Such an older copy, saved, puts them back: whoever reads the plan from then on has them from there.
        else if (this.words.wentOut(text)) this.words.own.add(text.text);
      }
    }
    this.wrong.push(...wrongIn(this.session.seen()), ...this.tabs.filter(({ asleep }) => !asleep).flatMap((tab) => [...tab.wrongOfTyped, ...tab.wrongOfScreen]));
  }

  private text(kind: "notes" | "label" | "centerpiece", device: number): string {
    this.written += 1;
    const text = kind === "label" ? `The table of Mary Smith${String(this.written)}` : kind === "notes" ? `Allergy number ${String(this.written)}` : `Flowers number ${String(this.written)}`;
    this.words.typed.set(text, { device, count: this.written });
    return text;
  }

  private async change(tab: Tab): Promise<string> {
    const pieces = (JSON.parse(tab.plan?.store.read("room") ?? '{"room":{"pieces":[]}}') as PlanSentDocumentV1).room.pieces;
    const at = this.one(pieces);
    // A piece whose note this person is not shown is given no other, and one they wrote themselves is sent once: how they go on changing it is not settled yet (contract 4.6).
    const sentOnce = this.person === null && at !== undefined && ((at.notes ?? "") !== "" || this.noted.has(at.id) || (tab.plan?.held.ids() ?? []).includes(at.id) || this.recordHere(tab)?.base?.heldIds.includes(at.id) === true);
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
    const before = new Set(textsOf(tab.plan?.store.read("room") ?? JSON.stringify(currentOf(this.plan).document)).map((text) => text.text));
    // What this device has sent last may be what the platform is about to have, where it has not arrived yet.
    const sent = this.session.wire.flatMap((one) => (one.tab.device === tab.device && one.asked.what === "save" && one.answer === null ? [(one.asked.body as { readonly document: PlanSentDocumentV1 }).document] : [])).at(-1);
    if (!await tab.undo()) return "";
    const gone = [currentOf(this.plan).document, ...(sent === undefined ? [] : [sent])].map((document) => new Set(planListedTexts(document).map((text) => text.text)));
    const room = tab.plan?.store.read("room") ?? this.session.deviceOf(tab).kept.get(deviceKey(this.scope, "studio", "room"));
    // Words brought back after the platform no longer had them are written by the person's own act.
    for (const { text } of room === undefined ? [] : textsOf(room)) if (!before.has(text) && gone.some((texts) => !texts.has(text))) this.words.own.add(text);
    return "undoes it";
  }

  private async press(tab: Tab): Promise<string> {
    const action = this.one(tab.offers.filter((id) => !["sign-in", "open-device-draft", "open-earlier-planner", "keep-as-new-plan"].includes(id)));
    return action === undefined ? "" : this.pressed(tab, action);
  }

  private async pressed(tab: Tab, action: ActionId, mayStay = true): Promise<string> {
    const room = tab.plan?.store.read("room") ?? null;
    if (action === "words-stay" && room !== null) for (const { text } of textsOf(room)) this.words.own.add(text);
    if (action === "words-go" && room !== null) for (const { text } of textsOf(room)) this.words.letGo.add(text);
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
      case 0:
      case 1: {
        this.written += 1;
        session.act({ type: "colleague-adds", planId: PLAN, piece: piece(1000 + this.written, this.below(2) === 0 ? {} : { notes: `Allergy number ${String(this.written)}` }) });
        return "a colleague puts a piece in";
      }
      case 2: {
        const at = this.one(current.room.pieces);
        this.written += 1;
        const label = `The table of Mary Smith${String(this.written)}`;
        session.act({ type: "colleague-saves", planId: PLAN, document: mapped(current, (one) => (one.id === at?.id ? { ...one, label } : one)) });
        return `a colleague writes "${label}" on ${at?.id.slice(-2) ?? ""}`;
      }
      case 3:
      case 4:
        for (const { document } of this.plan.versions) for (const text of planListedTexts(document)) if (text.field === "notes") this.words.notes.add(text.text);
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
        if (this.person === null) return "";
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
        const label = `The table of Mary Smith${String(this.written)}`;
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
    this.words.names.add(name);
    this.session.act({ type: "erasure", planId: PLAN, name });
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
    return luck > 11 && tab.offers.includes("withdraw") ? this.pressed(tab, "withdraw") : "";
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

  /** Everything works again and nobody does anything more: each page comes to rest, and says what is so. */
  async rest(): Promise<void> {
    const { session } = this;
    session.answers = true;
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "open", ...(this.sends === null ? {} : { sendRoute: "open" }) } });
    session.devices.forEach((device) => { device.full = false; });
    if (this.person !== null && this.plan.owner !== this.person) session.act({ type: "claim", planId: PLAN, by: this.person });
    await this.allOnScreen();
    if (this.person !== null) for (const device of session.devices.keys()) await session.signIn(device, { kind: "signed-in", personId: this.person });
    await session.settle();
    // One that slept in the background may have been opened again just now, because its device's records had gone.
    await this.allOnScreen();
    await session.pass(180_000);
    this.look("everything works again, and three minutes go by");
    this.restsWell();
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
    else if (this.wrong.length === 0) await this.chosen();
  }

  private async allOnScreen(): Promise<void> {
    for (const tab of this.tabs.filter(({ asleep }) => !asleep)) {
      if (!tab.online) await tab.page("online");
      if (!tab.visible) await tab.page("visible");
    }
  }

  /** What each page that is awake says once nothing is in the way any more: a tab that sleeps holds up none of the others. */
  private restsWell(): void {
    for (const tab of this.tabs.filter(({ asleep }) => !asleep)) {
      if (tab.status === null) {
        if (tab.outcome === null) this.wrong.push(`ends: ${tab.name} never opened`);
        continue;
      }
      const { state, cause, readOnly, words } = tab.status;
      // The device's records of the plan went from under this page: it sends nothing and asks for a reload, which is all it can know (rows 22 and 44).
      if (this.recordHere(tab) === null) {
        if (state !== "not-saved" || cause !== "refused" || !tab.offers.includes("reload")) this.wrong.push(`ends: ${tab.name} says "${words}", and its records of the plan are gone`);
        continue;
      }
      const lookedAt = LOOKED_AT[this.plan.review] ?? null;
      const isOver = readOnly?.reason === "saving-not-open" || (atVenue(readOnly?.reason ?? null) && readOnly?.reason !== lookedAt);
      if (isOver && words !== "View only") this.wrong.push(`ends: ${tab.name} says "${words}", and it is over`);
      if (isOver && lookedAt === null && !tab.offers.includes("reload")) this.wrong.push(`ends: ${tab.name} says "${words}", the plan can be changed again, and there is no way to`);
      if (lookedAt !== null && readOnly?.reason !== lookedAt) this.wrong.push(`ends: ${tab.name} says "${words}" and takes changes, and the plan is with the venue`);
      if (this.sends !== null) this.sendRests(tab);
      if (tab.shown.detail?.includes("A newer version is ready") === true && currentOf(this.plan).by !== "older planner" && this.recordHere(tab)?.base?.revision === currentOf(this.plan).revision) this.wrong.push(`ends: ${tab.name} offers a newer version, and has it already`);
      if (state === "saving" || state === "opening" || cause === "offline" || cause === "unreachable" || cause === "paused") this.wrong.push(`ends: ${tab.name} is left at ${state} ${cause ?? ""}`);
      if (cause !== null && (cause === "saving-not-open" || cause === "signed-out" || isOutOfReach(cause as Cause) || (cause === "sent" && lookedAt === null))) this.wrong.push(`ends: ${tab.name} still says ${cause}, and it is over`);
    }
  }

  /** And of a send: none is under way any more, what the form says of the plan is so, and a plan that can be sent has its button. */
  private sendRests(tab: Tab): void {
    const { button, form } = tab.sending;
    const record = this.recordHere(tab);
    const isThere = LOOKED_AT[this.plan.review] !== undefined;
    const says = (what: string): void => { this.wrong.push(`ends: ${tab.name} says "${[form?.title, ...form?.lines ?? [], form?.working].filter((text) => typeof text === "string").join(" ")}", and ${what}`); };
    if (form !== null && form.working !== null) says("three minutes have gone by");
    // A question about their words comes before anything is saved or read again, and the answer to it is looked at below.
    if (record !== null && record.sending !== null && tab.status?.cause !== "words-in-doubt") says("still keeps the key of a send, and the plan can be read");
    if (!isThere && (form?.title.startsWith("Sent to") === true || form?.lines.some((line) => line.includes("is already with")) === true)) says("the plan is not with the venue");
    if (isThere && form?.lines.some((line) => /^Not sent\.|\bnot with\b/u.test(line)) === true) says("the plan is with the venue");
    // The tab that sends may have to be loaded again first, and the others wait with it: that is pressed below, and looked at again.
    if (this.tabs.some((one) => one.device === tab.device && one.status !== null && one.offers.includes("reload"))) return;
    // Sending is opened once, and a page that was open then learns of it when it reads the plan again.
    const isSendable = !this.hasClosed && this.person !== null && !isThere && this.plan.format === 2 && this.plan.owner === this.person && currentOf(this.plan).document.room.pieces.length > 0 && tab.status?.state === "saved";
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
      const here = room === null ? null : layoutOf(JSON.parse(room) as PlanSentDocumentV1, false, this.person !== null);
      // What the older planner wrote in place, with no new revision, is seen at the next load, and no reload is offered for it.
      if (tab.status.state === "saved" && ![now.document, ...(now.before ?? [])].some((document) => layoutOf(document, false, this.person !== null) === here)) this.wrong.push(`ends: ${tab.name} says "Saved", and the plan has another version, which it was asked to open`);
      if (this.sends !== null) this.sendRests(tab);
    }
    this.lastWords();
  }

  /** Every question that still stands is answered, one tab after another and whichever way. Nobody else does anything, so there is an end to them. */
  private async chosen(): Promise<void> {
    const { session, tabs } = this;
    const answers = (tab: Tab): readonly ActionId[] => (tab.plan === null ? [] : tab.offers.filter((id) => ["mine", "theirs", "words-stay", "words-go", "withdraw-and-keep", "show-sent-plan", "retry", "reload"].includes(id)));
    for (let round = 0; round < 14 && this.wrong.length === 0; round += 1) {
      const asked = tabs.filter((tab) => answers(tab).length > 0);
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
    // What only a tab holds is replaced by nothing, however often that is asked for: such a page says so each time, and its work stays.
    const stays = (tab: Tab): boolean => tab.status?.keptOn === "tab" && tab.shown.detail?.includes("so nothing was replaced.") === true;
    for (const tab of tabs) if (answers(tab).length > 0 && !stays(tab)) this.wrong.push(`ends: ${tab.name} says "${tab.shown.words} ${tab.shown.detail ?? ""}" and asks again, however often it is answered`);
    if (this.sends !== null) for (const tab of tabs) if (tab.plan !== null && tab.status !== null) this.sendRests(tab);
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
      const doubts = new Set(record.inDoubt.map((word) => `${word.id} ${word.field}`));
      for (const text of textsOf(room)) if (words.taken(text, fromOf(at, this.person ?? NOBODY)) && !doubts.has(`${text.id} ${text.field}`)) this.wrong.push(`words: device ${String(at)} still has "${text.text}"`);
      this.untouched(at);
      this.setAside(at, device);
    }
  }

  /** The same of the versions set aside there, each by what its own record holds in doubt. */
  private setAside(at: number, device: ModelDevice): void {
    const versions = new ModelRecords(device, { memory: null, wrote: () => undefined }).versionsAsideNow(this.scope);
    for (const { id, texts, record } of versions) {
      const doubts = new Set(record.inDoubt.map((word) => `${word.id} ${word.field}`));
      for (const text of texts) if (this.words.taken(text, fromOf(at, this.person ?? NOBODY)) && !doubts.has(`${text.id} ${text.field}`)) this.wrong.push(`words: the version ${id.slice(-4)} that device ${String(at)} set aside still has "${text.text}"`);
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
    // They are its own as it is now, or as it was when this device last read it.
    const base = JSON.parse(session.devices[device]?.kept.get(deviceKey(this.scope, "bridge", "base")) ?? "null") as BridgeRecordV1 | null;
    const read = this.plan.versions.find((version) => version.revision === base?.base?.revision) ?? currentOf(this.plan);
    const standing = new Set([currentOf(this.plan).document, read.document].flatMap((document) => planListedTexts(document).map((text) => text.text)));
    // A name the device could only take for the erased one goes with it, and the text without it may be let go after that.
    const letGo = (text: PlanListedText): boolean => [text.text, words.erased(text.text), ...(words.names.size > 0 ? [text.text.replaceAll(NAME, PLAN_ERASED_WORD)] : [])].some((one) => words.letGo.has(one));
    const theirs = (text: PlanListedText, now: string | undefined): boolean => now !== undefined && words.held(text.text) && (standing.has(now) || (words.names.size > 0 && now === text.text.replaceAll(NAME, PLAN_ERASED_WORD)));
    const layout = layoutOf(JSON.parse(meant.room) as PlanSentDocumentV1, true);
    // Where the work is: on the device, in the newest version this device saved, or in one that a tab of it alone saved.
    const gone = [copy === undefined ? undefined : JSON.parse(copy) as PlanSentDocumentV1, ...saved].filter((one) => one !== undefined).filter((one) => layoutOf(one, true) === layout).map((document) => {
      const there = new Map(planListedTexts(document).map((text) => [`${text.id} ${text.field}`, text.text]));
      return textsOf(meant.room).flatMap((text) => {
        const now = there.get(`${text.id} ${text.field}`);
        // In a version that a tab alone saved, its person may have written on.
        return now === text.text || theirs(text, now) || (alone.includes(document) && words.typedOver(now, text.text, device)) || now === words.erased(text.text) || letGo(text) || (text.field === "notes" && words.notes.has(text.text)) ? [] : [`words: "${text.text}" is now "${now ?? ""}", and nobody took it out`];
      });
    });
    if (gone.every((one) => one.length > 0)) this.wrong.push(...gone.flat());
  }
}

/** The lines of a send on a page, without what stands for one plan alone. */
function saysOfSend(tab: Tab): readonly string[] {
  if (tab.plan === null) return [];
  const { form } = tab.sending;
  const lines = form === null ? [] : [form.title, ...(form.sendWords === null ? form.lines : form.lines.slice(0, 1)), form.working, form.name?.problem ?? null];
  return lines.flatMap((line) => (line === null ? [] : [`"${line.replace(/ (?:at|on) \d[^.]*(?=\.|$)/u, "").replace(/: The board.*$/u, "")}"`]));
}

/** The session of one number: so many things happen, and then everything works again. With `sends` it is about a plan that can be sent to its venue. */
export async function walked(seed: number, acts = 40, { sends = false }: { readonly sends?: boolean } = {}): Promise<Walked> {
  const random = numbersFrom(seed);
  const document = documentOf(piece(1, { notes: "Allergy number 0", label: "The table of Mary Smith0" }), piece(2), piece(3, { centerpiece: "Low flowers" }));
  // One in seven is about a plan that belongs to nobody, arranged by whoever has its link: they are shown no notes.
  const person = seed % 7 === 0 ? null : "anna";
  const open = { saveRoute: "open", adoption: "open", newPlans: "open" } as const;
  const session = new Session(serverWith([planOf(document, { format: seed % 5 === 0 ? 1 : 2, owner: person })], { switches: sends ? { ...open, sendRoute: "open" } : open }), { locks: seed % 11 !== 0 });
  // In one of four the browser puts tabs to sleep.
  const walk = new Walk(random, session, person, seed % 4 === 1, sends ? numbersFrom(seed * 104_729 + 7) : null);
  await walk.start(1 + (seed % 2));
  for (let act = 0; act < acts && walk.wrong.length === 0; act += 1) {
    await walk.next();
    await walk.sendsBesides();
  }
  if (walk.wrong.length === 0) await walk.rest();
  return { wrong: walk.wrong, story: walk.story, met: [...walk.met], saves: session.log.filter((one) => one.asked.what === "save").length, sends: session.sent("send").length };
}
