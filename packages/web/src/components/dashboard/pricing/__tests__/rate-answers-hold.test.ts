import { expect, it } from "vitest";
import { rateReplacements, standingRates } from "@omnitwin/types";
import type { PricingRule } from "../../../../api/pricing.js";
import type { DeskRule } from "../../../../api/pricing-desk.js";
import { chargeIsGone, draftOf, listedRates, type ListedRate } from "../pricing-desk-format.js";
import { besideOthersWords, draftToSave, replacesQuestion, sayWhichWords } from "../rate-replaces-format.js";

// ---------------------------------------------------------------------------
// A walk over price lists made at random, the same ones each time. Somebody
// puts rates on a list one after another, changes their dates, pauses and
// retires them, and answers each question truthfully: every rate is for one of
// three things, and is said to take the place of the one for the same thing.
// Then, date by date: what was said of a rate has to hold, and where a charge
// is off a quote, or on it twice, the page has to say so.
// ---------------------------------------------------------------------------

const TODAY = "2026-12-31";
const DATES = ["2027-03-03", "2027-06-05", "2027-06-12", "2027-12-30", "2027-12-31", "2028-03-03", "2028-06-05"];
const THINGS = ["Hire", "Cleaning", "Linen"] as const;
const EVERY = [null, null] as const;
/** The dates that a rate is for; those that are the more usual stand here more than once. */
const SPANS: readonly (readonly [string | null, string | null])[] = [
  EVERY, EVERY, EVERY, EVERY, ["2027-01-01", "2027-12-31"], ["2027-01-01", "2027-12-31"], ["2028-01-01", null], ["2028-01-01", "2028-12-31"],
  ["2027-06-01", "2027-06-30"], ["2027-06-12", "2027-06-12"], ["2027-12-31", "2027-12-31"], ["2027-12-31", "2027-12-31"],
];

/** Whole numbers from 0 up to `below`, the same ones each time for a seed (mulberry32). */
function numbers(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * below);
  };
}

const thingOf = (rate: PricingRule): string => rate.name.split(",")[0] ?? "";
const holds = (rate: DeskRule, date: string): boolean => (rate.validFrom ?? "") <= date && date <= (rate.validTo ?? "9999");
const days = ({ validFrom, validTo }: PricingRule): number =>
  (validTo === null ? 1e12 : Date.parse(validTo) / 86_400_000) - (validFrom === null ? -1e12 : Date.parse(validFrom) / 86_400_000);

/** The rate as the form keeps it, with every question answered truthfully. */
function kept(rate: DeskRule, before: DeskRule | null, others: readonly DeskRule[]): DeskRule {
  const typed = draftOf(rate);
  const ask = (draft: typeof typed) => replacesQuestion({ draft, rule: before, others, today: TODAY });
  const first = ask(typed);
  const draft = first?.needed === true ? { ...typed, replaces: first.choices.find((charge) => thingOf(charge) === thingOf(rate))?.id ?? "none" } : typed;
  const { replaces } = draftToSave(draft, ask(draft), before === null ? null : draftOf(before));
  return { ...rate, replaces: replaces === "" ? null : replaces === "none" ? { kind: "none" } : { kind: "rate", ruleId: replaces } };
}

/** A price list as it came to be, and how, for whoever reads a failure. */
function listFrom(seed: number): { readonly rates: readonly DeskRule[]; readonly how: string } {
  const below = numbers(seed);
  const pick = <T>(choices: readonly T[]): T => choices[below(choices.length)] as T;
  let rates: readonly DeskRule[] = [];
  const how: string[] = [];
  const live = (): readonly DeskRule[] => rates.filter(({ deletedAt }) => deletedAt === null);
  const save = (rate: DeskRule, before: DeskRule | null): void => {
    const now = kept(rate, before, live().filter(({ id }) => id !== rate.id));
    rates = before === null ? [...rates, now] : rates.map((other) => other.id === now.id ? now : other);
    how.push(`${before === null ? "add" : "change"} ${now.name} ${now.validFrom ?? ""}..${now.validTo ?? ""}${now.isActive ? "" : " (off)"} ${JSON.stringify(now.replaces)}`);
  };
  // Some lists have rates on them from before anybody was asked.
  const unasked = below(3) === 0 ? 2 : 0;
  for (let step = 0; step < 5 + below(5); step += 1) {
    const what = below(10);
    const one = live().length === 0 ? undefined : pick(live());
    if (what < 7 || one === undefined || step < unasked) {
      const [validFrom, validTo] = pick(SPANS);
      const thing = pick(THINGS);
      if (live().some((rate) => thingOf(rate) === thing && rate.validFrom === validFrom && rate.validTo === validTo)) continue;
      const rate: DeskRule = {
        id: `dddddddd-0000-4000-8000-${String(step).padStart(12, "0")}`, venueId: "v1", spaceId: "aaaaaaaa-0000-4000-8000-000000000001",
        name: `${thing}, rate ${String(step)}`, type: "flat_rate", amount: `${String(100 + step)}.00`, currency: "GBP",
        minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, appliesFrom: "19:00:00", appliesUntil: "00:30:00",
        isActive: true, validFrom, validTo, replaces: null,
        createdAt: `2026-12-01T10:${String(step).padStart(2, "0")}:00.000Z`, updatedAt: "2026-12-01T10:00:00.000Z", deletedAt: null, history: [],
      };
      if (step < unasked) {
        rates = [...rates, rate];
        how.push(`from before: ${rate.name} ${validFrom ?? ""}..${validTo ?? ""}`);
      } else save(rate, null);
    } else if (what === 7) {
      rates = rates.map((rate) => rate === one ? { ...rate, deletedAt: "2026-12-30T10:00:00.000Z" } : rate);
      how.push(`retire ${one.name}`);
    } else if (what === 8) {
      save({ ...one, isActive: !one.isActive }, one);
    } else {
      const [validFrom, validTo] = pick(SPANS);
      if (!live().some((rate) => rate !== one && thingOf(rate) === thingOf(one) && rate.validFrom === validFrom && rate.validTo === validTo)) save({ ...one, validFrom, validTo }, one);
    }
  }
  return { rates: live(), how: `list ${String(seed)}: ${how.join("; ")}` };
}

it("holds to what was said of each rate, and names every charge that is off a quote or on it twice", () => {
  const count = { said: 0, off: 0, byOneThatWasTold: 0, twice: 0 };
  for (let seed = 1; seed <= 800; seed += 1) {
    const { rates, how } = listFrom(seed);
    const panels = new Map(rates.map((rate) => [rate.id, besideOthersWords(rate, rates, TODAY).join(" ")]));
    const panel = (rate: PricingRule): string => panels.get(rate.id) ?? "";
    const list = new Map(rates.map((rate) => [rate.id, sayWhichWords(rate, rates, TODAY) ?? ""]));
    for (const date of DATES) {
      const valid = listedRates(rates.filter((rate) => rate.isActive && holds(rate, date)));
      const charged = standingRates(valid).map(({ rule }) => rule);
      const replaced = rateReplacements(valid);
      const where = `${how}\n${date}, charged: ${charged.map(({ name }) => name).join(", ")}`;

      // What was said of a rate: the charge it names is off, and the rate is on, unless one that is for it, or that nobody has told, has its place.
      const isFor = (rate: ListedRate, charge: ListedRate): boolean => {
        const said = rate.replaces ?? null;
        if (rate === charge || (said === null) || chargeIsGone(rate, valid)) return true;
        return said.kind === "rate" && valid.some((other) => other.id === said.ruleId && isFor(other, charge));
      };
      for (const rate of valid) {
        const said = rate.replaces ?? null;
        if (said === null || chargeIsGone(rate, valid)) continue;
        count.said += 1;
        if (said.kind === "rate") expect(charged.map(({ id }) => id), `${where}\n${rate.rule.name}: its charge is still on`).not.toContain(said.ruleId);
        if (!charged.includes(rate.rule)) expect(replaced.get(rate)?.some((other) => isFor(other, rate)), `${where}\n${rate.rule.name} is off`).toBe(true);
      }

      // Of each thing, the rate for the fewest dates is what an evening ought to be charged.
      for (const thing of THINGS) {
        const its = valid.filter(({ rule }) => thingOf(rule) === thing);
        const fewest = Math.min(...its.map(({ rule }) => days(rule)));
        for (const rate of its) {
          const { rule } = rate;
          const on = charged.includes(rule);
          if (on === (days(rule) === fewest)) continue;
          const what = `${where}\n${rule.name} is ${on ? "on as well" : "off"} and nothing says so\n${panel(rule)}\n${[...list.values()].join("\n")}`;
          if (on) {
            count.twice += 1;
            // Where nothing else for the same thing is charged, it stands in for one that is off, and that is said of that one.
            const beside = its.filter((other) => other !== rate && charged.includes(other.rule)).map((other) => other.rule);
            expect(beside.length === 0 || beside.some((other) => panel(rule).includes(`“${other.name}”`) || panel(other).includes(`“${rule.name}”`)), what).toBe(true);
            continue;
          }
          count.off += 1;
          const inList = [...list].some(([id, line]) => line.includes(rule.name) || (id === rule.id && line !== ""));
          const takers = panel(rule).split(". ").filter((line) => / takes? the place of this rate/u.test(line)).join(" ");
          const named = valid.filter((other) => other !== rate && takers.includes(`“${other.rule.name}”`));
          // Of many the panel names four and counts the rest: then the list has to name this one.
          expect(named.length > 0 || (/ and \d+ more take /u.test(takers) && inList), what).toBe(true);
          // Where one that was told what it is for has the place, it does more than anybody said: the list names this one, or asks of one that took its place.
          const told = replaced.get(rate)?.some((other) => other.replaces?.kind === "rate" && !chargeIsGone(other, valid)) === true;
          if (told) expect(inList || named.some((other) => list.get(other.rule.id) !== ""), what).toBe(true);
          if (told) count.byOneThatWasTold += 1;
        }
      }
    }
  }
  // The lists are worth asking about.
  expect(count.said).toBeGreaterThan(1500);
  expect(count.off).toBeGreaterThan(500);
  expect(count.byOneThatWasTold).toBeGreaterThan(25);
  expect(count.twice).toBeGreaterThan(100);
});
