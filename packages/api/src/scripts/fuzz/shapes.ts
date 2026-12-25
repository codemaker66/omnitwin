import { z } from "zod";
import { EXTREME_DATES, EXTREME_NUMBERS, EXTREME_TEXTS, type Dice } from "./seeded.js";

// ---------------------------------------------------------------------------
// Bodies and queries made from a route's own contract.
//
// A route validates with Zod inside its handler, so the running app never
// says which schema belongs to which route. The fuzzer asks it: it sends a
// marked body and a marked query, and watchSchemas tells it which schema read
// them. Zod's own JSON Schema of that contract then says what a valid value
// looks like, optional fields included, and a new route needs nothing here.
// ---------------------------------------------------------------------------

/** A JSON value. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

type Shape = z.core.JSONSchema.BaseSchema;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Calls `note` with every schema that validates something and what it is given.
 * It replaces the two validating methods on Zod's own classes, for this process.
 */
export function watchSchemas(note: (schema: z.ZodType, data: unknown) => void): void {
  for (const [name, made] of Object.entries(z)) {
    if (!name.startsWith("Zod") || typeof made !== "function") continue;
    const prototype: unknown = Reflect.get(made, "prototype");
    if (typeof prototype !== "object" || prototype === null || !("safeParse" in prototype)) continue;
    Object.defineProperty(prototype, "safeParse", {
      configurable: true,
      value(this: z.ZodType, data: unknown, params?: z.core.ParseContext<z.core.$ZodIssue>) {
        note(this, data);
        return z.safeParse(this, data, params);
      },
    });
    Object.defineProperty(prototype, "parse", {
      configurable: true,
      value(this: z.ZodType, data: unknown, params?: z.core.ParseContext<z.core.$ZodIssue>) {
        note(this, data);
        return z.parse(this, data, params);
      },
    });
  }
}

/** Texts that fit the patterns contracts use; the first that matches is taken. */
const PATTERN_TEXTS: readonly string[] = [
  "abc", "abc-def", "2031-06-14", "18:30", "18:30:00", "2031-06-14T18:00:00.000Z", "2031-06-14T18:00", "a".repeat(64), `sha256:${"a".repeat(64)}`, "A".repeat(43), "GB", "GBP",
  "ABC123", "abc123", "#c9a24b", "+447700900412", "07700 900412", "1", "12.50", "1.0.0", "v1", "2031-06", "a@example.test", "https://example.test/a", "/a", "a.b", "a_b", "A1", "wrkspc_a",
  "a".repeat(32), "a".repeat(40), "A".repeat(22), "a".repeat(128), "image/png", "a/b.png", "0", "Abc", "P1D", "en-GB", "Europe/London", "event:abc", "abc:def",
];

/** Known ids for a field or a path parameter by its name, best first (the fuzz database's own rows). */
export type IdsFor = (name: string) => readonly string[];

export interface Maker {
  readonly roll: Dice;
  readonly idsFor: IdsFor;
}

function guessByName(name: string, maker: Maker): Json {
  const { roll } = maker;
  if (/id$/iu.test(name)) return maker.idsFor(name)[0] ?? "00000000-0000-4000-8000-000000000001";
  if (/(at|from|to|start|end|since|until|after|before|date|day)$/iu.test(name)) return roll.pick(["2031-06-14T18:00:00.000Z", "2031-06-14"]);
  if (/(count|limit|offset|page|minutes|guests|quantity|rank|version|revision)$/iu.test(name)) return roll.between(0, 5);
  return roll.pick<Json>(["abc", 1, true, "2031-06-14"]);
}

function textFor(shape: Shape, name: string, maker: Maker): string {
  const { roll } = maker;
  const format = typeof shape.format === "string" ? shape.format : "";
  if (format === "uuid" || format === "guid") {
    const known = maker.idsFor(name);
    const [first, ...rest] = known;
    return first === undefined ? "00000000-0000-4000-8000-000000000001" : roll.chance(0.7) ? first : roll.pick([first, ...rest]);
  }
  if (format === "date-time") return new Date(Date.UTC(2031, roll.between(0, 11), roll.between(1, 28), roll.between(0, 23), roll.pick([0, 15, 30]))).toISOString();
  if (format === "date") return `2031-${String(roll.between(1, 12)).padStart(2, "0")}-${String(roll.between(1, 28)).padStart(2, "0")}`;
  if (format === "time") return "18:30:00";
  if (format === "email") return `fuzz.${String(roll.between(1, 999_999))}@example.test`;
  if (format === "uri" || format === "url") return "https://example.test/a";
  const patterns = [shape.pattern, ...(shape.allOf ?? []).map((part) => (typeof part === "object" ? part.pattern : undefined))].filter((one): one is string => typeof one === "string");
  const least = shape.minLength ?? 0;
  const most = shape.maxLength ?? 200;
  if (patterns.length > 0) {
    const rules = patterns.map((pattern) => {
      try {
        return new RegExp(pattern, "u");
      } catch {
        return /[^]*/u;
      }
    });
    const fits = PATTERN_TEXTS.filter((text) => text.length >= least && text.length <= most && rules.every((rule) => rule.test(text)));
    const [first, ...rest] = fits;
    if (first !== undefined) return roll.pick([first, ...rest]);
  }
  const words = /(At|On|Date|date)$/u.test(name) ? "2031-06-14" : `Fuzz ${name} ${String(roll.between(1, 9999))}`;
  return words.padEnd(least, "a").slice(0, Math.max(most, least));
}

function numberFor(shape: Shape, whole: boolean, roll: Dice): number {
  const least = Math.max(shape.minimum ?? 0, typeof shape.exclusiveMinimum === "number" ? shape.exclusiveMinimum + (whole ? 1 : 0.01) : -Infinity);
  const most = Math.min(shape.maximum ?? least + 20, typeof shape.exclusiveMaximum === "number" ? shape.exclusiveMaximum - (whole ? 1 : 0.01) : Infinity);
  const value = least + roll.next() * Math.max(0, Math.min(most, least + 20) - least);
  if (!whole) return Math.round(value * 100) / 100;
  const step = shape.multipleOf ?? 1;
  return Math.ceil(value / step) * step;
}

function resolved(shape: Shape, root: Shape): Shape {
  if (typeof shape.$ref !== "string") return shape;
  if (shape.$ref === "#") return root;
  const name = shape.$ref.split("/").at(-1) ?? "";
  const found = root.$defs?.[name];
  return typeof found === "object" ? found : {};
}

/** One value that fits the shape as far as JSON Schema can say; `full` fills in every optional field. */
export function sample(shape: Shape | boolean, root: Shape, name: string, full: boolean, maker: Maker, depth = 0): Json {
  if (typeof shape === "boolean") return guessByName(name, maker);
  const { roll } = maker;
  const here = resolved(shape, root);
  if (here.const !== undefined) return z.json().catch(null).parse(here.const) as Json;
  if (here.enum !== undefined && here.enum.length > 0) return z.json().catch(null).parse(here.enum[roll.between(0, here.enum.length - 1)]) as Json;
  const choices = here.anyOf ?? here.oneOf;
  if (choices !== undefined && choices.length > 0) {
    const notNull = choices.filter((choice) => !(typeof choice === "object" && choice.type === "null"));
    const from = notNull.length > 0 && roll.chance(0.85) ? notNull : choices;
    return sample(from[roll.between(0, from.length - 1)] ?? {}, root, name, full, maker, depth);
  }
  const type = here.type;
  if (type === "object" || here.properties !== undefined) {
    const made: Record<string, Json> = {};
    for (const [key, part] of Object.entries(here.properties ?? {})) {
      const needed = here.required?.includes(key) === true;
      if (needed || (depth < 6 && (full || roll.chance(0.5)))) made[key] = sample(part, root, key, full, maker, depth + 1);
    }
    if (here.properties === undefined && typeof here.additionalProperties === "object" && depth < 6) {
      const key = typeof here.propertyNames === "object" ? sample(here.propertyNames, root, name, full, maker, depth + 1) : "abc";
      made[typeof key === "string" ? key : "abc"] = sample(here.additionalProperties, root, name, full, maker, depth + 1);
    }
    for (const part of here.allOf ?? []) {
      const more = sample(part, root, name, full, maker, depth);
      if (isRecord(more)) Object.assign(made, more);
    }
    return made;
  }
  if (type === "array") {
    const parts = here.prefixItems;
    if (parts !== undefined) return parts.map((part) => sample(part, root, name, full, maker, depth + 1));
    const items = here.items;
    const least = here.minItems ?? 0;
    const count = depth > 6 ? least : Math.max(least, Math.min(here.maxItems ?? 2, roll.between(full ? 1 : 0, 2)));
    const one: Shape | boolean = Array.isArray(items) ? {} : (items ?? {});
    return Array.from({ length: count }, () => sample(one, root, name.replace(/s$/u, ""), full, maker, depth + 1));
  }
  if (type === "string") return textFor(here, name, maker);
  if (type === "integer" || type === "number") return numberFor(here, type === "integer", roll);
  if (type === "boolean") return roll.chance(0.5);
  if (type === "null") return null;
  if (here.allOf !== undefined && here.allOf.length > 0) {
    const made = here.allOf.map((part) => sample(part, root, name, full, maker, depth));
    return made.every(isRecord) ? Object.assign({}, ...made) as Json : (made[0] ?? null);
  }
  return guessByName(name, maker);
}

/** The JSON Schema of what a contract accepts, or null for one that cannot be written down. */
export function shapeOf(schema: z.ZodType): Shape | null {
  try {
    return z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  } catch {
    return null;
  }
}

/** Whether the contract accepts a value; a contract that throws, or needs to wait, is taken to refuse. */
export function accepts(schema: z.ZodType, value: unknown): boolean {
  try {
    return z.safeParse(schema, value).success;
  } catch {
    return false;
  }
}

/** Up to `wanted` different values the contract accepts, with the fullest first. Rules JSON Schema cannot say are met by trying. */
export function validSamples(schema: z.ZodType, name: string, wanted: number, maker: Maker): Json[] {
  const shape = shapeOf(schema);
  if (shape === null) return [];
  const found: Json[] = [];
  const seen = new Set<string>();
  for (let attempt = 0; attempt < 160 && found.length < wanted; attempt += 1) {
    let value: Json = sample(shape, shape, name, attempt % 3 === 0, maker);
    for (let repair = 0; repair < 6; repair += 1) {
      const fixed = withoutRefusedFields(schema, value);
      if (fixed === undefined) break;
      value = fixed;
    }
    if (!accepts(schema, value)) continue;
    const text = JSON.stringify(value);
    if (seen.has(text)) continue;
    seen.add(text);
    found.push(value);
  }
  return found.sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length);
}

/** The value without the deepest fields the contract complains of; undefined when it accepts or nothing can go. */
function withoutRefusedFields(schema: z.ZodType, value: Json): Json | undefined {
  let issues: readonly z.core.$ZodIssue[];
  try {
    const read = z.safeParse(schema, value);
    if (read.success) return undefined;
    issues = read.error.issues;
  } catch {
    return undefined;
  }
  const copy = structuredClone(value);
  let dropped = false;
  for (const issue of issues) {
    const path = [...issue.path];
    const last = path.pop();
    if (last === undefined) {
      if (issue.code === "unrecognized_keys" && isRecord(copy)) for (const key of issue.keys) dropped = Reflect.deleteProperty(copy, key) || dropped;
      continue;
    }
    const parent = at(copy, path);
    if (typeof parent === "object" && parent !== null && !Array.isArray(parent) && last in parent) dropped = Reflect.deleteProperty(parent, last);
  }
  return dropped ? copy : undefined;
}

function at(value: Json, path: readonly PropertyKey[]): Json | undefined {
  let here: Json | undefined = value;
  for (const step of path) {
    if (typeof here !== "object" || here === null) return undefined;
    here = Reflect.get(here, step) as Json | undefined;
  }
  return here;
}

type Path = readonly (string | number)[];

/** Every place in a value: its leaves, and its lists and objects themselves. */
function places(value: Json, path: Path = []): { readonly path: Path; readonly value: Json }[] {
  const here = [{ path, value }];
  if (Array.isArray(value)) return value.slice(0, 1).reduce((all, item, index) => [...all, ...places(item, [...path, index])], here);
  if (isRecord(value)) return Object.entries(value).reduce((all, [key, item]) => [...all, ...places(item, [...path, key])], here);
  return here;
}

function replaced(value: Json, path: Path, next: Json): Json {
  if (path.length === 0) return next;
  const copy = structuredClone(value);
  const parent = at(copy, path.slice(0, -1));
  const last = path.at(-1);
  if (typeof parent === "object" && parent !== null && last !== undefined) Reflect.set(parent, last, next);
  return copy;
}

function deep(levels: number): Json {
  let made: Json = [];
  for (let level = 0; level < levels; level += 1) made = level % 2 === 0 ? [made] : { a: made };
  return made;
}

export interface Changed {
  readonly value: Json;
  /** What was changed, in words. */
  readonly how: string;
  /** Whether the contract still accepts it, so that it reaches the code behind. */
  readonly accepted: boolean;
  /** 0 is tried first. */
  readonly tier: number;
}

const shown = (value: Json): string => {
  const text = JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 57)}... (${String(text.length)})` : text;
};

/** The value with one place at a time made extreme. What the contract still accepts comes first: it is what reaches the database. */
export function changedOnePlace(schema: z.ZodType, value: Json): Changed[] {
  const made: Changed[] = [];
  const put = (path: Path, next: Json, tier: number): void => {
    const whole = replaced(value, path, next);
    made.push({ value: whole, how: `${path.length === 0 ? "the whole" : path.join(".")} = ${shown(next)}`, accepted: accepts(schema, whole), tier });
  };
  for (const place of places(value).slice(0, 80)) {
    if (typeof place.value === "string") {
      const dated = /^\d{4}-\d{2}/u.test(place.value) || /^\d{2}:\d{2}/u.test(place.value);
      EXTREME_TEXTS.forEach((text, index) => { put(place.path, text, Math.floor(index / 6)); });
      EXTREME_DATES.forEach((text, index) => { put(place.path, text, dated ? Math.floor(index / 12) : 8); });
      put(place.path, 1, 9);
    } else if (typeof place.value === "number") {
      EXTREME_NUMBERS.forEach((number, index) => { put(place.path, number, Math.floor(index / 8)); });
      put(place.path, "1", 9);
    } else if (typeof place.value === "boolean") {
      put(place.path, !place.value, 2);
    } else if (Array.isArray(place.value)) {
      put(place.path, [], 1);
      const [first] = place.value;
      if (first !== undefined) {
        put(place.path, [first, structuredClone(first)], 1);
        put(place.path, Array.from({ length: 1000 }, () => structuredClone(first)), 3);
      }
      put(place.path, {}, 9);
    } else if (isRecord(place.value)) {
      put(place.path, [], 9);
      put(place.path, deep(400), 9);
      put(place.path, { ...place.value, constructor: { prototype: { fuzz: true } }, "a\u0000b": "a\u0000b" }, 2);
    }
    put(place.path, null, 1);
  }
  return made;
}
