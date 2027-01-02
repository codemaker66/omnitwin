import { PLAN_GUEST_NO_NEEDS, PLAN_GUEST_NOTICE_VERSION, type PlanGuestCard, type PlanGuestNeeds, type PlanGuestSet, type PlanWaitingGuest } from "@omnitwin/types/plan-guests";
import type { Heard } from "../../core/protocol/answers.js";
import { guestsInLoad, type CameGuests } from "../../core/protocol/guests-answers.js";
import { GuestsPage } from "../../core/protocol/guests-page.js";
import { guestsOwed, type GuestsAsk, type GuestsPlace } from "../../core/protocol/guests.js";
import { guestTexts } from "../../core/records/guest-cards.js";
import type { GuestsLook } from "../../core/records/types.js";
import { guestsMark, guestsShown, NO_GUESTS, savedGuests, takenAway, type GuestsAskedOf, type KeptGuests } from "../../model/protocol/kept-guests.js";
import { documentOf, piece } from "../../model/protocol/made-up.js";
import { Device } from "../../model/records/device.js";
import { ANNAS, Page } from "../records/a-page.js";

// ---------------------------------------------------------------------------
// A plan's guests at a page, for the tests: real records on a made-up device,
// and a platform that keeps guests as the real one does. A browser has one page
// open, and nothing is answered and no time passes until a test says so.
// ---------------------------------------------------------------------------

export const SLOT = "46182ec0-35de-4218-a8dd-000000000100", TODAY = "2026-12-24", LAST_DAY = "2027-03-14";
const id = (kind: number, n: number): string => `${String(kind)}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const needs = (more: Partial<PlanGuestNeeds>): PlanGuestNeeds => ({ ...PLAN_GUEST_NO_NEEDS, ...more });
export const at = (seat: number, guestName: string, more: Partial<PlanGuestNeeds> = {}): PlanGuestCard => ({ tableId: id(1, 1), seatId: id(2, seat), guestName, guestNeeds: needs(more) });
export const waits = (n: number, guestName: string): PlanWaitingGuest => ({ id: id(3, n), guestName, guestNeeds: needs({}), guestParty: "", was: null });
export const all = (cards: readonly PlanGuestCard[], waiting: readonly PlanWaitingGuest[] = []): PlanGuestSet => ({ cards: [...cards], waiting: [...waiting] });
export const ISLA = at(1, "Isla Munro"), RORY = at(2, "Rory Baird"), EWAN = at(1, "Ewan Reid"), NOBODY = all([]);
const lost: Heard = { kind: "none", why: "timeout" };
export const answer = (status: number, json: unknown): Heard => ({ kind: "response", status, isJson: true, json });

/** The platform, with one plan on it. */
export class Platform {
  kept: KeptGuests = NO_GUESTS;
  of: GuestsAskedOf = { shows: "names", isOpen: true, removeOn: LAST_DAY, dayOfNobody: LAST_DAY, today: TODAY };
  planRevision = 7;
  /** What was asked, in turn: "read", or the names that were sent. */
  readonly heard: string[] = [];
  now = `${TODAY}T10:00:00.000Z`;

  load(more: Partial<GuestsAskedOf> = {}): Heard {
    return answer(200, { data: { plan: { revision: this.planRevision }, serverNow: this.now, guestCards: guestsShown(this.kept, { ...this.of, ...more }) } });
  }
  answers({ save }: GuestsAsk): Heard {
    this.heard.push(save === null ? "read" : namesOf(save).join(", ") || "nobody");
    if (save === null) return this.load();
    const { kept, answer: said } = savedGuests(this.kept, JSON.parse(JSON.stringify(save)), this.of, this.now);
    this.kept = kept;
    return answer(said.status, said.json);
  }
  /** What went and was given up by its page, and is still on its way. */
  readonly late: GuestsAsk[] = [];
  arrives(): void {
    for (const ask of this.late.splice(0)) this.answers(ask);
  }
  /** Somebody asks for their name to be taken away. */
  erases(name: string): void {
    this.kept = takenAway(this.kept, (guest) => guest.guestName === name, name);
  }
}

export const namesOf = ({ cards, waiting }: PlanGuestSet): readonly string[] => [...cards.map((card) => `${card.guestName} ${card.seatId.slice(-1)}`), ...waiting.map((guest) => `${guest.guestName} waits`)].sort();

export class Browser {
  readonly page: Page;
  readonly guests: GuestsPage;
  readonly store: ReturnType<Page["start"]>;
  readonly place: { -readonly [key in keyof GuestsPlace]: GuestsPlace[key] } = { slot: SLOT, sends: true, online: true, isHidden: false, revision: 7, isBehind: false, isLeft: false, isSaved: true, isHeld: false };
  private ask: GuestsAsk | null = null;
  private due: number | null = null;
  checks = 0;
  private ids: number;

  constructor(private readonly platform: Platform, n = 1, readonly device = new Device()) {
    this.ids = 100 * n;
    this.page = new Page(device);
    if (this.page.look().copy === null) this.page.place(documentOf(piece(1), piece(2)));
    this.guests = new GuestsPage({
      records: this.page.records, now: () => this.page.passed, newId: () => id(3, ++this.ids), of: () => ({ scope: ANNAS, at: this.place }),
      ask: (ask) => { this.ask = ask; }, wait: (afterMs) => { this.due = this.page.passed + afterMs; }, checkPlan: () => { this.checks += 1; },
    });
    this.store = this.page.start({ onCommit: () => { this.guests.hears({ type: "changed" }); }, onOtherTab: () => { this.guests.hears({ type: "changed" }); } });
  }

  get look(): GuestsLook { return this.page.records.guests(ANNAS, SLOT); }
  get here(): PlanGuestSet {
    const { here } = this.look;
    if (here === "guests-unreadable") throw new Error("cannot be read");
    return here;
  }
  get names(): readonly string[] { return namesOf(this.here); }
  get owed(): "nothing" | "kept" | "goes" {
    const { goes, stays } = guestsOwed(this.guests.state, this.look);
    return goes ? "goes" : stays ? "kept" : "nothing";
  }
  get asks(): GuestsAsk | null { return this.ask; }

  /** The plan is read, as a page reads it when it opens. */
  opens(more: Partial<GuestsAskedOf> = {}): this {
    this.guests.hears({ type: "came", came: guestsInLoad(this.platform.load(more)) as CameGuests });
    return this;
  }
  /** Somebody writes guests down as Studio does: the room's set from now on. */
  writes(change: (here: PlanGuestSet) => PlanGuestSet): this {
    const written = guestTexts(change(this.here), { cards: this.store.read("cards"), people: this.store.read("people") }, { slot: SLOT, room: this.store.read("room"), known: null }, { eventDate: null, now: this.page.wall });
    if (written === "guests-unreadable") throw new Error("cannot be read");
    this.store.transaction("seating", (tx) => {
      tx.write("cards", written.cards);
      if (written.people !== null) tx.write("people", written.people);
      else if (this.store.read("people") !== null) tx.remove("people");
    });
    return this;
  }
  adds(...cards: readonly PlanGuestCard[]): this { return this.writes((here) => all([...here.cards.filter(({ seatId }) => !cards.some((card) => card.seatId === seatId)), ...cards], here.waiting)); }
  removes(name: string): this { return this.writes((here) => all(here.cards.filter((card) => card.guestName !== name), here.waiting.filter((guest) => guest.guestName !== name))); }
  says(type: "keep" | "remove-all" | "looked" | "stands" | "hidden" | "shut-out"): this {
    this.guests.hears({ type });
    return this;
  }
  /** The browser had put the page aside and shows it again: nothing that was on its way then is answered any more. */
  isRestored(): this {
    this.ask = null;
    this.guests.hears({ type: "looked", isRestored: true });
    return this;
  }
  /** What is on its way is answered: by the platform, by nobody although it arrived or will arrive, or with what is given. */
  answered(how: "arrives" | "answer is lost" | "is lost" | "is late" | Heard = "arrives"): this {
    const { ask } = this;
    if (ask === null) throw new Error("nothing is asked");
    this.ask = null;
    if (how === "is late") this.platform.late.push(ask);
    const heard = typeof how !== "string" ? how : how === "is lost" || how === "is late" ? lost : this.platform.answers(ask);
    this.guests.hears({ type: "answered", request: ask.request, answer: how === "answer is lost" ? lost : heard });
    return this;
  }
  /** Time passes, and every timer of it has its turn. Nothing is answered meanwhile. */
  passes(ms: number): this {
    const till = this.page.passed + ms;
    while (this.due !== null && this.due <= till) {
      this.page.passed = Math.max(this.due, this.page.passed);
      this.due = null;
      this.guests.hears({ type: "waited" });
    }
    this.page.passed = till;
    return this;
  }
  /** Everything that is on its way is answered, and everything that waits has its turn. */
  rests(): this {
    for (let turns = 0; turns < 60; turns += 1) {
      if (this.ask !== null) this.answered();
      else if (this.due !== null) this.passes(Math.max(0, this.due - this.page.passed));
      else return this;
    }
    throw new Error("it does not come to rest");
  }
  /** The plan is asked about, as once a minute. */
  minute(): this {
    this.passes(60_000);
    this.guests.hears({ type: "marked", mark: guestsMark(this.platform.kept, this.platform.of) });
    return this;
  }
}

/** A plan whose guests these are, as somebody has saved them, and as many browsers that have read it. */
export function kept(set: PlanGuestSet, browsers = 1): { readonly platform: Platform; readonly at: readonly Browser[] } {
  const platform = new Platform();
  platform.kept = { revision: 3, removals: 0, set, noticeVersion: PLAN_GUEST_NOTICE_VERSION, saves: [] };
  const pages = Array.from({ length: browsers }, (_, n) => new Browser(platform, n + 1).opens().rests());
  platform.heard.length = 0;
  return { platform, at: pages };
}
