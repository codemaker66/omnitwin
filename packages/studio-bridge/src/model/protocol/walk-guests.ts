import { PLAN_GUEST_NO_NEEDS, PLAN_GUEST_NOTICE_VERSION, type PlanGuestSet } from "@omnitwin/types/plan-guests";
import { dayAndYear } from "../../core/protocol/words.js";
import { guestTexts, readGuests, type GuestTexts } from "../../core/records/guest-cards.js";
import { sameGuests } from "../../core/records/guest-merge.js";
import { NOBODY } from "../../core/records/scope.js";
import type { GuestsLook } from "../../core/records/types.js";
import { NO_GUESTS } from "./kept-guests.js";
import { PLAN, pieceId } from "./made-up.js";
import { HeldPieceStays } from "./records.js";
import { guestDays, tokenOf, type ServerGuests } from "./server.js";
import type { Session, Tab } from "./session.js";

// ---------------------------------------------------------------------------
// The guests in a made-up session: whoever is at a page writes some of them
// down, takes them out, says yes to the notice or takes everybody away, and
// the venue takes one off for somebody who asked, or moves the event in its
// diary, whatever else is under way in the plan. What is kept there and here is held to what each of them did.
// ---------------------------------------------------------------------------

export const SLOT = "46182ec0-35de-4218-a8dd-000000000100";
const TABLE = pieceId(1), SEATS = [1, 2, 3, 4, 5, 6, 7];
const seatId = (seat: number): string => `a1000000-0000-4000-8000-${String(seat).padStart(12, "0")}`;
const guestId = (count: number): string => `a2000000-0000-4000-8000-${String(count).padStart(12, "0")}`;
const A_GUEST = /Guest \d+/gu;
/** To which days the venue moves the event. Null: it is in no diary any more. */
const DAYS = ["2027-02-12", "2027-06-24", "2026-12-20", null] as const;
/** Which day somebody at a page says that the event is on now. Whoever was at the last of them would be gone by then. */
const SAID = ["2027-05-05", "2027-09-10", "2026-10-01"] as const;
/** Where their names may stand on a device, and nowhere else. */
const OF_GUESTS = /\/(?:studio\/(?:cards|people)|bridge\/guests)$/u;

type Store = NonNullable<Tab["plan"]>["store"];
const textsIn = (store: Store): GuestTexts => ({ cards: store.read("cards"), people: store.read("people") });

/** Everybody who is written down on this page's device, or null where that cannot be read. */
export function guestsAt(store: Store): PlanGuestSet | null {
  const set = readGuests(textsIn(store), { slot: SLOT, room: store.read("room"), known: null });
  return set === "guests-unreadable" ? null : set;
}

/** Somebody writes guests down as Studio does: both records in one change, and the whole set each time. */
export function writesGuests(store: Store, set: PlanGuestSet, now: string): boolean {
  const text = guestTexts(set, textsIn(store), { slot: SLOT, room: store.read("room"), known: null }, { eventDate: null, now: Date.parse(now) });
  if (text === "guests-unreadable") return false;
  store.transaction("seating", (tx) => {
    tx.write("cards", text.cards);
    if (text.people !== null) tx.write("people", text.people);
    else if (store.read("people") !== null) tx.remove("people");
  });
  return true;
}

const everybody = (set: PlanGuestSet | null): readonly string[] => (set === null ? [] : [...set.cards, ...set.waiting].map((guest) => JSON.stringify(guest)));

/** Whether this device has guests otherwise than the platform had them when it last said so. */
export const owesGuests = ({ record, here }: GuestsLook): boolean =>
  here !== "guests-unreadable" && !sameGuests(here, record.kind === "record" && record.record.base !== null ? record.record.base.set : { cards: [], waiting: [] });

/** Whether the page says itself that some of them are on no platform. */
const isOnlyHere = (line: string | null): boolean => /\bonly (?:on this device|in this tab)\b/u.test(line ?? "");

const namesOf = (set: PlanGuestSet | null): readonly string[] => (set === null ? [] : [...set.cards, ...set.waiting].map(({ guestName }) => guestName).sort());

/** Two that came with the plan, for every other story. */
export const guestsBefore = (): Readonly<Record<string, ServerGuests>> => ({
  [PLAN]: { ...NO_GUESTS, revision: 3, noticeVersion: PLAN_GUEST_NOTICE_VERSION, changedOn: "2026-12-20", set: {
    cards: [{ tableId: TABLE, seatId: seatId(1), guestName: "Guest 901", guestNeeds: PLAN_GUEST_NO_NEEDS }],
    waiting: [{ id: guestId(902), guestName: "Guest 902", guestNeeds: PLAN_GUEST_NO_NEEDS, guestParty: "", was: null }],
  } },
});

/** A yes stands on the device. Where that takes nothing more it is this tab's, and goes with it: then the one on the device stands again. */
const saidAt = (tab: Tab): string => `${tab.person} at ${tab.status?.keptOn === "tab" ? `${tab.name} ${String(tab.life)}` : String(tab.device)}`;

export class GuestsBeside {
  readonly met = new Set<string>();
  private count = 0;
  private judged = 0;
  /** Every guest as the platform has ever had them: those may go to it again with nobody's yes. */
  private readonly had = new Set<string>();
  /** Where, and by whom, the notice was said yes to, and not taken back since. Who sees guests that are kept with the plan already has theirs with them. */
  private readonly yes = new Set<string>();
  /** Everybody whom the platform has ever had, and of those whoever has gone from it since. */
  private readonly stored = new Set<string>();
  private readonly went = new Set<string>();
  /**
   * On a device that takes nothing more a page goes on in its tab, and what the device has of them stays as it was. Who was
   * sent from that tab is not known to the next page to have been with the plan, and is written down there still: they go
   * once more, also where somebody took them out meanwhile. Nothing can be noted on such a device.
   */
  private readonly olderHere = new Set<string>();
  /** Whom somebody has taken out at a page, or with everybody else, and whom the venue took off. */
  private readonly takenOut = new Set<string>();
  private readonly erased = new Set<string>();

  /** Every day until which the platform has said, or would have said, that it keeps them. */
  private readonly days = new Set<string>();
  /** The venue has moved the event: a page hears of that as it is loaded or looked at again. */
  private hasMoved = false;

  constructor(private readonly session: Session, private readonly luck: () => number) {}

  private below(count: number): number { return Math.floor(this.luck() * count); }
  private get kept(): PlanGuestSet | null { return this.session.server.guests?.[PLAN]?.set ?? null; }

  /** One thing more, at a page that is awake or on the way to it. Nothing where it could not be. */
  async act(tabs: readonly Tab[]): Promise<string> {
    const { session } = this, tab = tabs[this.below(tabs.length)], turn = this.below(24), { plan = null } = tab ?? {};
    if (turn === 22) {
      const day = DAYS[this.below(DAYS.length)] ?? null, { diaryDays: _before, ...server } = session.server;
      this.hasMoved = true;
      session.server = day === null ? server : { ...server, diaryDays: { [PLAN]: day } };
      return day === null ? "the venue takes the event out of its diary" : `the venue moves the event to ${day}`;
    }
    // Seldom can anybody say it, and then it is said often.
    if (tab !== undefined && plan !== null && tab.guests !== null && tab.guests.day !== null && this.below(4) === 0) return this.saysTheDay(tab);
    if (turn > 14) return turn > 21 ? "" : this.travels();
    if (turn === 14) {
      const { guestsClosed, ...server } = session.server;
      session.server = guestsClosed === true ? server : { ...server, guestsClosed: true };
      return guestsClosed === true ? "guests are kept with plans again" : "no guests are kept with plans any more";
    }
    if (turn === 13) {
      const names = namesOf(this.kept), name = names[this.below(names.length)];
      if (name === undefined) return "";
      this.erased.add(name);
      session.act({ type: "erasure", planId: PLAN, name });
      return `the venue takes ${name} off`;
    }
    if (tab === undefined || plan === null) return "";
    const set = guestsAt(plan.store), name = `Guest ${String(this.count + 1)}`;
    if (set === null) return "";
    if (turn > 10) {
      const way = tab.guests === null ? null : turn === 11 ? tab.guests.offer : tab.guests.remove;
      if (way === null) return "";
      const at = saidAt(tab);
      if (turn === 11) this.yes.add(at);
      // Whoever is on the platform by now goes too, as far as this page knows of them.
      else {
        this.yes.delete(at);
        for (const one of [...namesOf(set), ...namesOf(this.kept)]) this.takenOut.add(one);
      }
      plan.guests.use(turn === 11 ? "keep" : "remove-all");
      await session.settle();
      this.met.add(turn === 11 ? "a yes" : "everybody taken out");
      return `${tab.name} ${turn === 11 ? "keeps the guests with the plan" : "takes every guest out"}`;
    }
    const free = SEATS.filter((seat) => !set.cards.some((card) => card.seatId === seatId(seat))), seat = free[this.below(free.length)], goes = namesOf(set)[this.below(namesOf(set).length)];
    if (turn > 7 ? goes === undefined : turn > 1 && seat === undefined) return "";
    const next: PlanGuestSet = turn > 7 ? { cards: set.cards.filter(({ guestName }) => guestName !== goes), waiting: set.waiting.filter(({ guestName }) => guestName !== goes) }
      : turn > 1 ? { ...set, cards: [...set.cards, { tableId: TABLE, seatId: seatId(seat ?? 0), guestName: name, guestNeeds: PLAN_GUEST_NO_NEEDS }] }
        : { ...set, waiting: [...set.waiting, { id: guestId(this.count + 1), guestName: name, guestNeeds: PLAN_GUEST_NO_NEEDS, guestParty: "", was: null }] };
    const isLocked = plan.status.get().readOnly !== null;
    try {
      if (!writesGuests(plan.store, next, session.now())) return "";
    } catch (refusal) {
      // A plan that takes no change takes none of its guests either, unless the venue has it: then those who may see them go on.
      if (refusal instanceof HeldPieceStays || isLocked) return "";
      throw refusal;
    }
    if (isLocked) this.met.add("written while the venue has it");
    if (turn > 7) this.takenOut.add(goes ?? ""); else this.count += 1;
    await session.settle();
    return `${tab.name} ${turn > 7 ? `takes ${goes ?? ""} out` : `writes ${name} down${turn > 1 ? ` at seat ${String(seat)}` : ""}`}`;
  }

  /** The event has moved, and the plan's own date is shut. */
  private async saysTheDay(tab: Tab): Promise<string> {
    const { plan, guests } = tab, day = SAID[this.below(SAID.length)] ?? "";
    if (plan === null || guests === null || guests.day === null) return "";
    this.met.add("the event has moved, and a page says so");
    plan.guests.movedTo(day);
    await this.session.settle();
    return `${tab.name} says that the event is on ${day} now`;
  }

  /** What was asked of the guests arrives, is answered, or is lost. */
  private async travels(): Promise<string> {
    const { session } = this, one = session.wire.find(({ asked, alone }) => (asked.what === "guests" || asked.what === "guests-day") && !alone);
    if (one === undefined) return "";
    const how = this.below(8);
    if (how < 2) session.lose(one, how === 0 ? "failed" : "timeout");
    else {
      session.arrive(one);
      const back = session.wire.find(({ answered }) => answered === one.answered);
      if (how > 2 && back !== undefined) session.answer(back);
    }
    await session.settle();
    return `the guests of ${one.tab.name} ${how === 0 ? "never set out" : how === 1 ? "are given up, and are on their way still" : how === 2 ? "arrive" : "arrive and are answered"}`;
  }

  /** What is wrong at this moment, whatever was done. */
  wrong(tabs: readonly Tab[]): readonly string[] {
    const { session, stored, went } = this, wrong: string[] = [], there = namesOf(this.kept), { removeOn, byEvent } = guestDays(session.server, PLAN, session.now());
    for (const day of [removeOn, byEvent]) if (day !== null) this.days.add(day);
    for (const device of session.devices) if (device.full) for (const [key, text] of device.kept) if (OF_GUESTS.test(key)) for (const name of text.match(A_GUEST) ?? []) this.olderHere.add(name);
    for (const name of there) {
      stored.add(name);
      if (this.olderHere.has(name) && (went.has(name) || this.erased.has(name))) {
        this.met.add("back from a device that was full");
        continue;
      }
      if (went.has(name)) wrong.push(`guests: ${name} had gone from the platform, and is back`);
      if (this.erased.has(name)) wrong.push(`guests: ${name} was taken off for good, and is back`);
    }
    if (new Set(there).size < there.length) wrong.push(`guests: somebody is there twice: ${there.join(", ")}`);
    for (const name of stored) if (!there.includes(name)) {
      if (!went.has(name) && !this.takenOut.has(name) && !this.erased.has(name)) wrong.push(`guests: nobody took ${name} out, and they are gone from the platform`);
      went.add(name);
    }
    // No name leaves a device before its yes, and with each goes which words were said yes to.
    const isNew = (guest: string): boolean => !this.had.has(guest);
    for (; this.judged < session.asked.length; this.judged += 1) {
      const asked = session.asked[this.judged];
      if (asked?.what !== "guests") continue;
      const guests = everybody(asked.body);
      if (guests.length > 0) this.met.add("sent");
      if (guests.length > 0 && asked.body.noticeVersion !== PLAN_GUEST_NOTICE_VERSION) wrong.push("guests: names were sent under other words than those that were said yes to");
      if (guests.some(isNew) && ![...this.yes].some((at) => tokenOf(at.split(" at ")[0] ?? "") === asked.auth.token)) wrong.push(`guests: names were sent, and nobody has said yes: ${namesOf(asked.body).join(", ")}`);
    }
    for (const guest of everybody(this.kept)) this.had.add(guest);
    for (const [at, device] of session.devices.entries()) for (const [key, text] of device.kept) {
      if (!OF_GUESTS.test(key)) for (const name of text.match(A_GUEST) ?? []) wrong.push(`guests: ${name} stands on device ${String(at)} under ${key}`);
    }
    for (const tab of tabs) {
      const { guests, plan, status } = tab;
      if (plan === null || guests === null) continue;
      this.met.add(`guests: ${guests.where}`);
      // A page that says of the names on it that they are kept with the plan has said it to whoever writes the next one down.
      const says = saidAt(tab);
      if (guests.where === "device") this.yes.delete(says);
      else if (guests.where === "plan" && guests.offer === null && !isOnlyHere(guests.line) && namesOf(guestsAt(plan.store)).length > 0) this.yes.add(says);
      if (session.signIns.get(tab.device)?.kind === "signed-out") wrong.push(`guests: ${tab.name} tells of them with nobody signed in`);
      if (guests.moved.length > 0) this.met.add("somebody else had the seat");
      if (guests.detail !== null) this.met.add("something in the way");
      // What was not saved is read once and goes as well, where the day can't be given again: it says nothing of a day.
      if (guests.dayTold?.text.startsWith("Day saved") === true) {
        this.met.add("the new day was taken");
        // A page that says it knows the day until which they are kept now, and by which day of the event.
        if (guests.until === null && guests.where === "plan") wrong.push(`guests: ${tab.name} says "${guests.dayTold.text}", and not until when they are kept`);
        if (guests.day !== null && !guests.dayTold.text.includes(dayAndYear(guests.day.asks.value ?? ""))) wrong.push(`guests: ${tab.name} says "${guests.dayTold.text}", and goes by ${String(guests.day.asks.value)}`);
      }
      if (guests.until !== null && !this.days.has(guests.until)) wrong.push(`guests: ${tab.name} says that they are kept until ${guests.until}, which nobody has said`);
      // While something holds them up nobody is told that others can see whom only this device has.
      if (guests.line?.includes("can see them") === true && (status?.state === "not-saved" || status?.state === "changed-elsewhere")) {
        for (const name of namesOf(guestsAt(plan.store))) if (!stored.has(name)) wrong.push(`guests: ${tab.name} says "${guests.line}", and the platform has never had ${name}`);
      }
      if (status?.state !== "saved" || guests.where !== "plan" || guests.offer !== null || guests.detail !== null || isOnlyHere(guests.line)) continue;
      for (const name of namesOf(guestsAt(plan.store))) if (!stored.has(name)) wrong.push(`guests: ${tab.name} says "Saved", and the platform has never had ${name}`);
    }
    return wrong;
  }

  /** Before everything works again: who is meant to be on the platform once it has. It may be looked at twice, and the second time every question has been answered. */
  rests(tabs: readonly Tab[]): (tabs: readonly Tab[], when?: string) => readonly string[] {
    const { guestsClosed, ...server } = this.session.server;
    if (guestsClosed === true) this.session.server = server;
    const meant = tabs.flatMap((tab) => (tab.plan === null || tab.person === NOBODY || tab.guests?.where !== "plan" || tab.guests.offer !== null || isOnlyHere(tab.guests.line) ? []
      : [{ tab, life: tab.life, person: tab.person, isOnDevice: tab.status?.keptOn === "device", names: namesOf(guestsAt(tab.plan.store)) }]));
    return (now, when = "guests at rest") => {
      const there = namesOf(this.kept), wrong: string[] = [];
      for (const tab of now) {
        const { guests, plan, status } = tab;
        if (plan === null || guests?.where !== "plan" || guests.offer !== null || isOnlyHere(guests.line) || guests.detail !== null || status === null || !["saved", "view-only"].includes(status.state)) continue;
        // Where the page that saves for this device waits for a reload, the others show what it had before that.
        if (now.some((one) => one.device === tab.device && one.status !== null && one.offers.includes("reload"))) continue;
        this.met.add(when);
        const here = namesOf(guestsAt(plan.store));
        const { removeOn, eventDay } = guestDays(this.session.server, PLAN, this.session.now());
        if (!this.hasMoved && here.length > 0 && guests.until !== removeOn) wrong.push(`guests: at rest ${tab.name} says that they are kept until ${String(guests.until)}, and the platform keeps them until ${String(removeOn)}`);
        // The window that asks for the day is filled in with the one that counts: whoever only looks and says yes changes nothing.
        if (!this.hasMoved && guests.day !== null && guests.day.asks.value !== eventDay) wrong.push(`guests: at rest ${tab.name} asks for the event's day with ${String(guests.day.asks.value)} in it, and the platform goes by ${String(eventDay)}`);
        if (here.join() !== there.join()) wrong.push(`guests: at rest ${tab.name} has ${here.join(", ") || "nobody"}, and the platform ${there.join(", ") || "nobody"}`);
        // What the device keeps is there after a reload too, in whichever of its tabs.
        for (const { names } of meant.filter((one) => (one.tab === tab && one.life === tab.life) || (one.isOnDevice && one.person === tab.person && one.tab.device === tab.device))) {
          for (const name of names) if (!there.includes(name) && !this.takenOut.has(name) && !this.erased.has(name)) wrong.push(`guests: ${name} was written down at ${tab.name} to be kept with the plan, and never was`);
        }
      }
      return wrong;
    };
  }
}
