import { deviceKey, scopeOf } from "../../core/records/scope.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { PLAN_ERASED_WORD, planListedTexts, type PlanListedText } from "@omnitwin/types/plan-texts";
import type { NetworkAnswer } from "../../ports/index.js";
import { fromOf, layoutOf, wrongIn } from "./account.js";
import { documentOf, piece, pieceId, PLAN, planOf } from "./made-up.js";
import { currentOf, mapped, serverWith, VENUE, type ServerPlan } from "./server.js";
import { Session, type Tab } from "./session.js";

// ---------------------------------------------------------------------------
// Made-up sessions by the thousand. One number makes one session: what the
// people at two devices do, what the network loses, delays and refuses, what
// a colleague saves, who signs out, and when words are taken out of the plan.
// The same number always makes the same one, so a fault found is a case.
// ---------------------------------------------------------------------------

export interface Walked { readonly wrong: readonly string[]; readonly story: readonly string[]; readonly met: readonly string[]; readonly saves: number }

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

/** What went from the plan and must not come back, kept by the judge as it happens and read off nothing of the bridge's. */
class Words {
  readonly notes = new Set<string>();
  readonly names = new Set<string>();
  /** What a person wrote again by an undo, or said should stay: theirs from then on. */
  readonly own = new Set<string>();
  readonly letGo = new Set<string>();
  /** Every text the platform has held, as it first held it, and who stored it first. */
  readonly stored = new Map<string, string>();

  /**
   * Whether a text of this device's is one that was taken out. Words that only one tab held, and stored, can stand in
   * an older copy on the device: nothing there says that the platform ever had them, so that copy is not judged by them.
   */
  taken({ text, field }: PlanListedText, by: string): boolean {
    const first = this.stored.get(text) ?? "";
    if (this.own.has(text) || (first !== by && first.startsWith(`${by}, only in`))) return false;
    return (field === "notes" && this.notes.has(text)) || [...this.names].some((name) => whole(name).test(text));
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
  private counted = 0;
  private readonly tabs: Tab[] = [];

  constructor(private readonly random: () => number, readonly session: Session) {}

  private below(count: number): number { return Math.floor(this.random() * count); }
  private one<T>(from: readonly T[]): T | undefined { return from[this.below(from.length)]; }
  private get plan(): ServerPlan {
    const plan = this.session.server.plans[PLAN];
    if (plan === undefined) throw new Error("The plan is gone");
    return plan;
  }

  async start(devices: number): Promise<void> {
    for (let device = 0; device < devices; device += 1) this.tabs.push(await this.session.open(PLAN, { device }));
    this.session.answers = false;
    this.look("the plan is opened");
  }

  /** Judges the moment, and stops the story at the first thing that is wrong. */
  private look(act: string): void {
    this.story.push(act);
    for (const tab of this.tabs) if (tab.status !== null) this.met.add(`${tab.status.state} ${tab.status.cause ?? ""}`.trim());
    const { versions } = this.plan;
    for (; this.counted < versions.length; this.counted += 1) {
      const version = versions[this.counted];
      if (version === undefined) continue;
      for (const { text } of planListedTexts(version.document)) if (!this.words.stored.has(text)) this.words.stored.set(text, version.by);
      if (version.saveId === null) continue;
      for (const text of planListedTexts(version.document)) if (this.words.taken(text, version.by)) this.wrong.push(`words: "${text.text}" was taken out, and ${version.by} stored it again`);
    }
    this.wrong.push(...wrongIn(this.session.seen()));
  }

  private text(kind: "notes" | "label" | "centerpiece"): string {
    this.written += 1;
    return kind === "label" ? `The table of Mary Smith${String(this.written)}` : kind === "notes" ? `Allergy number ${String(this.written)}` : `Flowers number ${String(this.written)}`;
  }

  private async change(tab: Tab): Promise<string> {
    const pieces = (JSON.parse(tab.plan?.store.read("room") ?? '{"room":{"pieces":[]}}') as PlanSentDocumentV1).room.pieces;
    const at = this.one(pieces);
    const edit = (change: (one: Piece) => Piece) => (document: PlanSentDocumentV1): PlanSentDocumentV1 => mapped(document, (one) => (one.id === at?.id ? change(one as Piece) as typeof one : one));
    this.written += 1;
    const count = this.written;
    switch (this.below(7)) {
      case 0:
      case 1: {
        const field = this.one(["notes", "label", "centerpiece"] as const) ?? "notes";
        const text = this.text(field);
        return await tab.change(edit((one) => ({ ...one, [field]: text }))) ? `writes "${text}" on ${at?.id.slice(-2) ?? ""}` : "";
      }
      case 2: return at !== undefined && await tab.change((document) => ({ ...document, room: { ...document.room, pieces: [...document.room.pieces, { ...at, id: pieceId(100 + count), positionX: count }] } })) ? `copies ${at.id.slice(-2)}` : "";
      case 3: return pieces.length > 1 && await tab.change((document) => ({ ...document, room: { ...document.room, pieces: document.room.pieces.filter((one) => one.id !== at?.id) } })) ? `removes ${at?.id.slice(-2) ?? ""}` : "";
      default: return await tab.change(edit((one) => ({ ...one, positionX: count }))) ? `moves ${at?.id.slice(-2) ?? ""} to ${String(count)}` : "";
    }
  }

  private async undo(tab: Tab): Promise<string> {
    const before = new Set(textsOf(tab.plan?.store.read("room") ?? JSON.stringify(currentOf(this.plan).document)).map((text) => text.text));
    if (!await tab.undo()) return "";
    const standing = new Set(planListedTexts(currentOf(this.plan).document).map((text) => text.text));
    // Words brought back after the platform no longer had them are written by the person's own act.
    for (const { text } of textsOf(tab.plan?.store.read("room") ?? "null")) if (!before.has(text) && !standing.has(text)) this.words.own.add(text);
    return "undoes it";
  }

  private async press(tab: Tab): Promise<string> {
    const action = this.one(tab.offers.filter((id) => !["sign-in", "open-device-draft", "open-earlier-planner", "keep-as-new-plan"].includes(id)));
    if (action === undefined) return "";
    const room = tab.plan?.store.read("room") ?? null;
    if (action === "words-stay" && room !== null) for (const { text } of textsOf(room)) this.words.own.add(text);
    if (action === "words-go" && room !== null) for (const { text } of textsOf(room)) this.words.letGo.add(text);
    await tab.press(action);
    return `presses ${action}`;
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
      const answer = this.one<NetworkAnswer>([
        { kind: "response", status: 502, isJson: false, json: null },
        { kind: "response", status: 429, isJson: true, json: { error: "Too many.", code: "RATE_LIMITED", details: { retryAfterSeconds: 3 } } },
        { kind: "response", status: 409, isJson: true, json: { error: "Again.", code: "RETRY" } },
      ]);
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
    switch (this.below(9)) {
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
        const name = this.one([...new Set(planListedTexts(current).flatMap((text) => text.text.match(NAME) ?? []))]);
        if (name === undefined) return "";
        this.words.names.add(name);
        session.act({ type: "erasure", planId: PLAN, name });
        return `${name} is erased`;
      }
      case 7: {
        const open = session.server.switches.saveRoute === "open";
        session.act({ type: "switches", switches: { saveRoute: open ? "closed" : "open", adoption: "open", newPlans: "open" } });
        return open ? "saving closes" : "saving opens";
      }
      default: {
        const status = this.plan.review === "submitted" ? "withdrawn" : "submitted";
        session.act({ type: "review", planId: PLAN, status });
        return `the plan is ${status}`;
      }
    }
  }

  private async somebody(tab: Tab): Promise<string> {
    const { session } = this;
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
        const now = session.signIns.get(tab.device);
        await session.signIn(tab.device, now?.kind === "signed-in" ? { kind: "signed-out" } : { kind: "signed-in", personId: "anna" });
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

  /** One thing happens. False when it could not. */
  async next(): Promise<boolean> {
    const tab = this.one(this.tabs);
    if (tab === undefined) return false;
    const luck = this.below(100);
    let act: string;
    if (luck < 22) act = await this.change(tab);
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
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "open" } });
    session.devices.forEach((device) => { device.full = false; });
    for (const tab of this.tabs) {
      if (!tab.online) await tab.page("online");
      if (!tab.visible) await tab.page("visible");
    }
    for (const device of session.devices.keys()) await session.signIn(device, { kind: "signed-in", personId: "anna" });
    await session.settle();
    await session.pass(180_000);
    this.look("everything works again, and three minutes go by");
    for (const tab of this.tabs) {
      if (tab.status === null) {
        if (tab.outcome === null) this.wrong.push(`ends: ${tab.name} never opened`);
        continue;
      }
      const { state, cause, readOnly, words } = tab.status;
      if (words !== "View only" && (readOnly?.reason === "saving-not-open" || (readOnly?.reason === "sent" && this.plan.review !== "submitted"))) this.wrong.push(`ends: ${tab.name} says "${words}", and it is over`);
      if (this.plan.review === "submitted" && readOnly?.reason !== "sent") this.wrong.push(`ends: ${tab.name} says "${words}" and takes changes, and the plan is with the venue`);
      if (state === "saving" || state === "opening" || cause === "offline" || cause === "unreachable" || cause === "paused") this.wrong.push(`ends: ${tab.name} is left at ${state} ${cause ?? ""}`);
      if (cause === "saving-not-open" || cause === "signed-out" || (cause === "sent" && this.plan.review !== "submitted")) this.wrong.push(`ends: ${tab.name} still says ${cause}, and it is over`);
    }
    this.lastWords();
  }

  /** 4.6, at rest: no text that was taken out is left where the bridge has judged, and none that was not has changed. */
  private lastWords(): void {
    const { session, words } = this;
    const { removals } = this.plan;
    for (const [at, device] of session.devices.entries()) {
      const base = device.kept.get(deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "base"));
      const room = device.kept.get(deviceKey(scopeOf("anna", VENUE.id, PLAN), "studio", "room"));
      if (base === undefined || room === undefined) continue;
      const record = JSON.parse(base) as BridgeRecordV1;
      if (record.base?.removals !== removals) continue;
      const doubts = new Set(record.inDoubt.map((word) => `${word.id} ${word.field}`));
      for (const text of textsOf(room)) if (words.taken(text, fromOf(at, "anna")) && !doubts.has(`${text.id} ${text.field}`)) this.wrong.push(`words: device ${String(at)} still has "${text.text}"`);
      this.untouched(at);
    }
  }

  private untouched(device: number): void {
    const { session, words } = this;
    const from = fromOf(device, "anna");
    const newest = [...this.plan.versions].reverse().find((version) => version.by === from)?.document;
    const copy = session.devices[device]?.kept.get(deviceKey(scopeOf("anna", VENUE.id, PLAN), "studio", "room"));
    const meant = session.meant.find((one) => one.from === from && !one.mayBeAside);
    if (meant === undefined) return;
    // Words the platform has held may be what went: where a colleague has changed them since, or a name that a colleague put there was erased, its own stand.
    const standing = new Set(planListedTexts(currentOf(this.plan).document).map((text) => text.text));
    const theirs = (text: PlanListedText, now: string | undefined): boolean => now !== undefined && words.stored.has(text.text) && (standing.has(now) || (words.names.size > 0 && now === text.text.replaceAll(NAME, PLAN_ERASED_WORD)));
    const layout = layoutOf(JSON.parse(meant.room) as PlanSentDocumentV1, true);
    // Where the work is: on the device, or in the newest version this device saved.
    const gone = [copy === undefined ? undefined : JSON.parse(copy) as PlanSentDocumentV1, newest].filter((one) => one !== undefined).filter((one) => layoutOf(one, true) === layout).map((document) => {
      const there = new Map(planListedTexts(document).map((text) => [`${text.id} ${text.field}`, text.text]));
      return textsOf(meant.room).flatMap((text) => {
        const now = there.get(`${text.id} ${text.field}`);
        return now === text.text || theirs(text, now) || now === words.erased(text.text) || words.letGo.has(text.text) || (text.field === "notes" && words.notes.has(text.text)) ? [] : [`words: "${text.text}" is now "${now ?? ""}", and nobody took it out`];
      });
    });
    if (gone.every((one) => one.length > 0)) this.wrong.push(...gone.flat());
  }
}

/** The session of one number: so many things happen, and then everything works again. */
export async function walked(seed: number, acts = 40): Promise<Walked> {
  const random = numbersFrom(seed);
  const document = documentOf(piece(1, { notes: "Allergy number 0", label: "The table of Mary Smith0" }), piece(2), piece(3, { centerpiece: "Low flowers" }));
  const session = new Session(serverWith([planOf(document, { format: seed % 5 === 0 ? 1 : 2 })]), { locks: seed % 11 !== 0 });
  const walk = new Walk(random, session);
  await walk.start(1 + (seed % 2));
  for (let act = 0; act < acts && walk.wrong.length === 0; act += 1) await walk.next();
  if (walk.wrong.length === 0) await walk.rest();
  return { wrong: walk.wrong, story: walk.story, met: [...walk.met], saves: session.log.filter((one) => one.asked.what === "save").length };
}
