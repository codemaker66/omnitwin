import { PLAN_GUEST_NOTICE_VERSION, type PlanGuestCard, type PlanGuestNeeds, type PlanGuestSet } from "@omnitwin/types/plan-guests";
import { describe, expect, it } from "vitest";
import { sameGuests } from "../../core/records/guest-merge.js";
import { hasSaidYes } from "../../core/protocol/guests.js";
import { numbersFrom } from "../../model/protocol/walk.js";
import { all, at, Browser, namesOf, Platform, waits } from "./guests-at-a-page.js";

// ---------------------------------------------------------------------------
// Made-up days of two or three people who write down the guests of one plan,
// while answers are lost, connections go, pages are loaded again, records go
// by themselves and the venue takes a name away for somebody who asked. At the
// end everybody is at their page and connected, and a judge who has seen all
// of it holds what stands there to what each of them did: nobody is lost,
// nobody comes back, and no allergy stands beside somebody else's name.
// ---------------------------------------------------------------------------

const FIRST = Number(process.env["BRIDGE_SESSIONS_FROM"] ?? 1);
const COUNT = Number(process.env["BRIDGE_SESSIONS"] ?? 1_500);
const ACTS = 45;

/** What the judge knows of one name. */
interface Known {
  /** Who wrote them down, and who has changed anything of them since. */
  readonly by: number;
  readonly touched: Set<number>;
  readonly goneBy: Set<number>;
  erased: boolean;
  /** What was written of them, on this name or on the one it was corrected from. */
  readonly notes: Set<string>;
}

const guestsIn = ({ cards, waiting }: PlanGuestSet): readonly string[] => [...cards, ...waiting].map((guest) => JSON.stringify(guest));

class Day {
  readonly wrong: string[] = [];
  readonly story: string[] = [];
  readonly met = new Set<string>();
  private readonly platform = new Platform();
  private readonly browsers: Browser[] = [];
  private readonly known = new Map<string, Known>();
  private count = 0;
  /** Whom each of them has typed before they saw the plan. */
  private readonly both: string | null;
  /** Every guest as the platform has ever had them. */
  private readonly had = new Set<string>();
  /** The questions that have left already. A yes that is taken back later stops the next one. */
  private readonly left = new Set<object>();
  /** Of whom each save is that is still on its way, and when it went. */
  private readonly lateOf: { readonly n: number; readonly at: number }[] = [];
  /** How long each of them had been there before this page of theirs. */
  private readonly before: number[] = [];

  constructor(private readonly random: () => number) {
    if (this.chance(0.6)) this.platform.kept = { revision: 3, removals: 0, noticeVersion: PLAN_GUEST_NOTICE_VERSION, saves: [], set: all([1, 2].map((seat) => at(seat, this.named(-1))), [waits(1, this.named(-1))]) };
    // Nobody is kept with the plan yet, and each of them has typed the same guest: that is one guest, whoever is heard first.
    const both = this.platform.kept.revision === 0 && this.chance(0.4) ? this.named(0) : null;
    this.both = both;
    for (let n = 0; n < 2 + this.below(2); n += 1) {
      const browser = new Browser(this.platform, n + 1);
      if (both !== null) {
        this.of(both).touched.add(n);
        this.met.add("both");
        browser.adds(at(4 + this.below(3), both));
      }
      if (this.chance(0.3)) browser.adds(at(1 + this.below(3), this.named(n)));
      this.browsers.push(browser.opens());
    }
    this.seen();
  }

  private seen(): void { for (const guest of guestsIn(this.platform.kept.set)) this.had.add(guest); }

  private below(count: number): number { return Math.floor(this.random() * count); }
  private chance(part: number): boolean { return this.random() < part; }
  private pick<T>(from: readonly T[]): T | undefined { return from[this.below(from.length)]; }

  private named(by: number, notes: ReadonlySet<string> = new Set()): string {
    const name = `Guest ${String(++this.count)}`;
    this.known.set(name, { by, touched: new Set([by]), goneBy: new Set(), erased: false, notes: new Set(notes) });
    return name;
  }
  private of(name: string): Known {
    const known = this.known.get(name);
    if (known === undefined) throw new Error(`nobody has written ${name} down`);
    return known;
  }

  /** Taken out by somebody. While one of their records is missing that cannot be told from having been in it, and whoever it is comes back. */
  private takes(name: string, browser: Browser, n: number): void {
    const { missing } = browser.look;
    this.of(name).goneBy.add(n).add(missing.cards || missing.people ? -2 : n);
  }

  /** Somebody does something, or something happens to them. */
  act(): void {
    if (this.chance(0.2)) this.arrives();
    const n = this.below(this.browsers.length), browser = this.browsers[n];
    if (browser === undefined) return;
    const what = this.does(browser, n);
    this.story.push(`${String(n)} ${what}: here ${namesOf(browser.here).join(", ")} | there ${namesOf(this.platform.kept.set).join(", ")} (${String(this.platform.kept.revision)}.${String(this.platform.kept.removals)})`);
    this.met.add(what.split(" ")[0] ?? "");
    // A page that was loaded again may have sent something at once.
    this.holds(this.browsers[n] ?? browser, n);
  }

  private does(browser: Browser, n: number): string {
    const { here } = browser, turn = this.below(100), guest = this.pick([...here.cards, ...here.waiting]), free = [1, 2, 3, 4, 5, 6, 7].filter((seat) => !here.cards.some(({ seatId }) => seatId === at(seat, "").seatId)), seat = this.pick(free);
    const change = (next: (here: PlanGuestSet) => PlanGuestSet): void => { browser.writes(next); };
    const card = here.cards.find((one) => one === guest);
    if (turn < 14) {
      if (seat === undefined) return "nothing";
      const name = this.named(n);
      browser.adds(at(seat, name));
      return `adds ${name}`;
    }
    if (turn < 18) {
      const name = this.named(n), id = `3000000${String(n)}-0000-4000-8000-${String(this.count).padStart(12, "0")}`;
      change((now) => all(now.cards, [...now.waiting, { ...waits(1, name), id }]));
      return `writes ${name} down without a seat`;
    }
    if (turn < 25) {
      if (guest === undefined) return "nothing";
      this.takes(guest.guestName, browser, n);
      browser.removes(guest.guestName);
      return `removes ${guest.guestName}`;
    }
    if (turn < 31) {
      if (guest === undefined || seat === undefined) return "nothing";
      this.of(guest.guestName).touched.add(n);
      change((now) => all([...now.cards.filter((one) => one !== guest && one.guestName !== guest.guestName), { ...at(seat, guest.guestName), guestNeeds: guest.guestNeeds }], now.waiting.filter((one) => one.guestName !== guest.guestName)));
      return `seats ${guest.guestName} at ${String(seat)}`;
    }
    if (turn < 37) {
      if (card === undefined) return "nothing";
      const note = `n${String(++this.count)}`, known = this.of(card.guestName);
      known.touched.add(n);
      known.notes.add(note);
      const guestNeeds: PlanGuestNeeds = { ...card.guestNeeds, allergy: true, guestAllergens: card.guestNeeds.guestAllergens === "" ? note : `${card.guestNeeds.guestAllergens}; ${note}` };
      if (guestNeeds.guestAllergens.length > 100) return "nothing";
      change((now) => all(now.cards.map((one): PlanGuestCard => (one.seatId === card.seatId ? { ...one, guestNeeds } : one)), now.waiting));
      return `notes ${note} of ${card.guestName}`;
    }
    if (turn < 41) {
      if (card === undefined) return "nothing";
      const before = this.of(card.guestName), name = this.named(n, before.notes);
      this.takes(card.guestName, browser, n);
      change((now) => all(now.cards.map((one): PlanGuestCard => (one.seatId === card.seatId ? { ...one, guestName: name } : one)), now.waiting));
      return `corrects ${card.guestName} to ${name}`;
    }
    if (turn < 44) { browser.says("keep"); return "keeps them with the plan"; }
    if (turn < 45) {
      if (guest === undefined) return "nothing";
      // Also whoever this page knows to be with the plan, or may be by a save that nobody has answered, and whose record has gone from here by itself.
      const { record } = browser.look, there = record.kind === "record" ? [...(record.record.base === null ? [] : [record.record.base.set]), ...record.record.unanswered.map(({ set }) => set)] : [];
      for (const name of new Set([here, ...there].flatMap((set) => [...set.cards, ...set.waiting].map(({ guestName }) => guestName)))) this.takes(name, browser, n);
      browser.says("remove-all");
      return "everybody out";
    }
    if (turn < 62) { browser.passes([500, 2_000, 6_000, 20_000][this.below(4)] ?? 0); return "waits"; }
    if (turn < 80) return this.answers(browser, n);
    if (turn < 86) { browser.minute(); return "minute"; }
    if (turn < 89) { browser.place.online = !browser.place.online; browser.says("looked"); return browser.place.online ? "online" : "offline"; }
    if (turn < 93) return this.reloads(browser, n);
    if (turn < 95) {
      const name = this.pick(["cards", "people"] as const);
      if (name === undefined || browser.store.read(name) === null) return "nothing";
      browser.store.remove(name);
      // What was typed in it and never sent is gone with it, and so is that somebody was taken out of it: nobody is to blame for that here.
      for (const { guestName } of [...here.cards, ...here.waiting]) if (!this.isThere(guestName)) this.of(guestName).goneBy.add(-2);
      for (const known of this.known.values()) if (known.goneBy.has(n)) known.goneBy.add(-2);
      return `loses its ${name}`;
    }
    if (turn < 97) { browser.opens(); return "reads the plan"; }
    const erased = this.pick([...this.platform.kept.set.cards, ...this.platform.kept.set.waiting]);
    if (erased === undefined) return "nothing";
    this.of(erased.guestName).erased = true;
    this.platform.erases(erased.guestName);
    return `venue erases ${erased.guestName}`;
  }

  /** What its page has given up arrives after all, or never: no request is on its way for a minute. */
  private arrives(): void {
    if (this.lateOf.length === 0) return;
    const isInTime = this.lateOf.every(({ n, at: went }) => this.passed(n) - went < 50_000);
    this.lateOf.length = 0;
    if (isInTime) this.platform.arrives();
    else this.platform.late.length = 0;
    this.story.push(`what was late ${isInTime ? "arrives" : "never arrives"}: there ${namesOf(this.platform.kept.set).join(", ")} (${String(this.platform.kept.revision)}.${String(this.platform.kept.removals)})`);
  }

  private isThere(name: string): boolean {
    return [...this.platform.kept.set.cards, ...this.platform.kept.set.waiting].some(({ guestName }) => guestName === name);
  }

  private answers(browser: Browser, n: number): string {
    const { asks } = browser;
    if (asks === null) return "nothing";
    if (!browser.place.online || this.chance(0.15)) { browser.answered("is lost"); return "lost on its way"; }
    if (asks.save !== null && this.chance(0.25)) {
      browser.answered("answer is lost");
      return "unanswered";
    }
    if (asks.save !== null && this.chance(0.2)) {
      this.lateOf.push({ n, at: this.passed(n) });
      browser.answered("is late");
      return "late";
    }
    browser.answered();
    return "answered";
  }

  private passed(n: number): number { return (this.before[n] ?? 0) + (this.browsers[n]?.page.passed ?? 0); }

  private reloads(browser: Browser, n: number): string {
    this.before[n] = this.passed(n);
    browser.store.end();
    const next = new Browser(this.platform, 1_000 * (n + 1) + this.story.length, browser.device);
    next.place.online = browser.place.online;
    if (next.place.online) next.opens();
    this.browsers[n] = next;
    return "reloads";
  }

  /** At every moment: nobody is sent without a yes, and nothing stands beside a name that was not written of them. */
  private holds(browser: Browser, n: number): void {
    const { asks } = browser;
    this.seen();
    // Without a yes of theirs somebody may have been taken out, and nothing goes that the platform has not had word for word.
    const isNew = asks !== null && !this.left.has(asks);
    if (asks !== null) this.left.add(asks);
    if (isNew && asks.save !== null && !hasSaidYes(browser.look) && !guestsIn(asks.save).every((guest) => this.had.has(guest))) this.wrong.push(`${String(n)} sends names that nobody has said yes for`);
    for (const { guestName, guestNeeds } of [...browser.here.cards, ...browser.here.waiting, ...this.platform.kept.set.cards, ...this.platform.kept.set.waiting]) {
      const { notes } = this.of(guestName), others = guestNeeds.guestAllergens.split(/[;,] /u).filter((note) => note !== "" && !notes.has(note));
      if (others.length > 0) this.wrong.push(`${others.join(", ")} stands beside ${guestName}, of whom nobody wrote it`);
    }
  }

  /** Everybody is connected, has said yes, and looks at the page until nothing moves any more. */
  ends(): void {
    this.arrives();
    for (let turns = 0; turns < 3; turns += 1) for (const browser of this.browsers) {
      browser.place.online = true;
      browser.opens().says("keep").says("looked").rests().minute().rests();
    }
    const there = this.platform.kept.set, names = [...there.cards, ...there.waiting].map(({ guestName }) => guestName);
    this.story.push(`at the end ${namesOf(there).join(", ")}`);
    this.browsers.forEach((browser, n) => {
      if (!sameGuests(browser.here, there)) this.wrong.push(`${String(n)} has others than the platform: ${browser.names.join(", ")}`);
      if (browser.owed !== "nothing" || browser.guests.state.stop !== null) this.wrong.push(`${String(n)} does not come to rest`);
    });
    for (const [name, { touched, goneBy, erased, by }] of this.known) {
      const times = names.filter((one) => one === name).length, others = [...touched].filter((one) => one !== by);
      // Each of three has typed them, and the one who was heard first has had them erased: the other two meet over guests that both know by then, and nobody is taken for another.
      const isTypedByTwoMore = erased && name === this.both && touched.size > 2;
      // Taken out by one while two others each changed them: what each of the two wrote stands. They may be two of one name, and nobody is taken for another.
      // A list that went by itself and brought somebody back counts as one who changed them.
      const kept = isTypedByTwoMore ? 2 : goneBy.size === 0 ? 1 : Math.max(1, [...touched].filter((one) => one >= 0 && !goneBy.has(one)).length + (goneBy.has(-2) ? 1 : 0));
      if (times > 1) this.met.add("twice");
      if (times > kept) this.wrong.push(`${name} is there ${String(times)} times`);
      if (times === 0 && goneBy.size === 0 && !erased) this.wrong.push(`${name} is lost`);
      // Of whoever somebody had typed by themselves nothing at their device says that the plan ever had them.
      if (times > 0 && erased && name !== this.both) this.wrong.push(`${name} is back, whom the platform has taken away`);
      if (times === 0 || goneBy.size === 0 || goneBy.has(-2)) continue;
      // Whoever somebody else has changed meanwhile stays.
      if (others.length > 0 || (touched.size > 0 && !goneBy.has(by) && by !== -1)) this.met.add("stays");
      else this.wrong.push(`${name} is back, whom ${[...goneBy].map(String).join(" and ")} had taken out`);
    }
  }
}

function lived(seed: number): Day {
  const day = new Day(numbersFrom(seed));
  for (let n = 0; n < ACTS && day.wrong.length === 0; n += 1) day.act();
  if (day.wrong.length === 0) day.ends();
  return day;
}

describe("made-up days of guests that are kept with a plan", () => {
  it("nobody is lost, nobody comes back, and what was written of one stands beside nobody else", () => {
    const wrong: string[] = [], met = new Map<string, number>();
    let played = 0;
    for (let seed = FIRST; seed < FIRST + COUNT && wrong.length < 5; seed += 1) {
      const day = lived(seed);
      played += 1;
      for (const one of day.met) met.set(one, (met.get(one) ?? 0) + 1);
      if (day.wrong.length > 0) wrong.push(`day ${String(seed)}: ${day.wrong.join("; ")}\n  ${day.story.join("\n  ")}`);
    }
    process.stdout.write(`${String(played)} of ${String(COUNT)} sessions from number ${String(FIRST)} of guests, ${String(wrong.length)} of them wrong; ${[...met].map(([one, times]) => `${one} in ${String(times)}`).join(", ")}\n`);
    expect(wrong.join("\n\n")).toBe("");
    for (const one of ["removes", "corrects", "notes", "unanswered", "late", "lost", "reloads", "loses", "venue", "offline", "everybody", "both"]) expect(met.get(one) ?? 0, one).toBeGreaterThan(COUNT / 8);
  }, 2_400_000);
});
