import type { Check, Checked, Report } from "./surface.js";

// ---------------------------------------------------------------------------
// How a check looks at what it is given. A check never passes for want of
// evidence: what is missing is a line of its own, and says what is wanted.
// A line holds names and counts, and never a value from a plan.
// ---------------------------------------------------------------------------

export class Looking {
  readonly lines: string[] = [];

  constructor(readonly report: Report, private readonly seen: Readonly<Record<string, unknown>>) {}

  /** A line for a thing that is not as it must be. */
  must(holds: boolean, line: string): boolean {
    if (!holds) this.lines.push(line);
    return holds;
  }

  private asked<Given>(name: string, wanted: string, isOne: (value: unknown) => value is Given): Given | null {
    const value = this.seen[name];
    if (isOne(value)) return value;
    this.lines.push(`wanted: seen.${name}, ${wanted}`);
    return null;
  }

  /** One of a closed list of words. */
  one<Word extends string>(name: string, words: readonly Word[], what: string): Word | null {
    return this.asked(name, `${what}: ${words.map((word) => `"${word}"`).join(", ")}`, (value): value is Word => words.some((word) => word === value));
  }

  value<Given>(name: string, what: string, isOne: (value: unknown) => value is Given): Given | null {
    return this.asked(name, what, isOne);
  }

  text(name: string, what: string): string | null {
    return this.asked(name, what, (value): value is string => typeof value === "string" && value !== "");
  }

  yesOrNo(name: string, what: string): boolean | null {
    return this.asked(name, `true or false: ${what}`, (value): value is boolean => typeof value === "boolean");
  }

  /** A list of texts. One that must not be empty is evidence that somebody looked. */
  list(name: string, what: string, empty: "may be empty" | "not empty"): readonly string[] | null {
    return this.asked(name, `${what} (a list of texts, ${empty})`, (value): value is readonly string[] => isTexts(value) && (empty === "may be empty" || value.length > 0));
  }

  rows<Row>(name: string, what: string, isRow: (value: unknown) => value is Row): readonly Row[] | null {
    return this.asked(name, what, (value): value is readonly Row[] => Array.isArray(value) && value.length > 0 && value.every(isRow));
  }

  /** Something under each of several names. */
  under<Given>(name: string, keys: readonly string[], what: string, isOne: (value: unknown) => value is Given): ReadonlyMap<string, Given> | null {
    const value = this.seen[name];
    const found = keys.map((key) => [key, isRecord(value) ? value[key] : undefined] as const);
    const missing = found.filter(([, one]) => !isOne(one)).map(([key]) => key);
    if (missing.length > 0) {
      this.lines.push(`wanted: seen.${name}, ${what}, for ${missing.join(", ")}`);
      return null;
    }
    return new Map(found.flatMap(([key, one]) => (isOne(one) ? [[key, one] as const] : [])));
  }

  /** What was given under a name, whatever it is, for a thing that may be left out. */
  seenOf(name: string): unknown {
    return this.seen[name];
  }

  /** The plan was opened, so that there is something to judge. */
  open(): boolean {
    return this.must(this.report.outcome?.hasPlan === true, "no plan is open here");
  }
}

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
export const isTexts = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every((one) => typeof one === "string");

export const check = (judge: (looking: Looking) => void): Check => (report, seen = {}): Checked => {
  const looking = new Looking(report, seen);
  judge(looking);
  return { ok: looking.lines.length === 0, lines: looking.lines };
};

/** The two lists hold the same, whatever their order. */
export function alike(a: readonly string[], b: readonly string[]): boolean {
  const held = new Set(a);
  return a.length === b.length && held.size === new Set(b).size && b.every((one) => held.has(one));
}

/** Names and how often each came, for a line. */
export function counted(names: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, times]) => (times === 1 ? name : `${name} x${String(times)}`)).join(", ");
}
