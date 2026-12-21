import { describe, expect, it } from "vitest";
import { jsonDepth } from "../action-log-batch.js";
import {
  JSON_SHAPE_PATH_KEY_MAX,
  checkJsonShape,
  type JsonShapeLimits,
  type JsonShapeRefusal,
} from "../json-shape.js";

// A value is looked over before any schema reads it: how deep it nests, which
// keys its records hold and whether its numbers are finite, in one walk that
// keeps its own stack. The walk stops at the first thing it refuses, and what
// it returns is small whatever the value was.

const KEYS = ["__proto__", "constructor", "prototype"] as const;

function limits(maxDepth: number, forbiddenKeys: readonly string[] = KEYS): JsonShapeLimits {
  return { maxDepth, forbiddenKeys };
}

/** `levels` lists round a leaf: the whole is `levels + 1` deep. */
function lists(levels: number, leaf: unknown = 1): unknown {
  let value = leaf;
  for (let level = 0; level < levels; level += 1) value = [value];
  return value;
}

/** `levels` records round a leaf, each under the key "next". */
function records(levels: number, leaf: unknown = true): unknown {
  let value = leaf;
  for (let level = 0; level < levels; level += 1) value = { next: value };
  return value;
}

/** A body as a request carries it: only JSON.parse makes `__proto__` a record's own key. */
function parsed(json: string): unknown {
  return JSON.parse(json) as unknown;
}

describe("checkJsonShape: what it takes", () => {
  it("takes every kind of value JSON holds, within its limits", () => {
    for (const value of [null, true, false, 0, -0, 1.5e300, 5e-324, "", "text", [], {}, [1, "a", null, [true]], { a: { b: [1, 2, { c: null }] } }]) {
      expect(checkJsonShape(value, limits(5)), JSON.stringify(value)).toBeNull();
    }
  });

  it("counts depth as jsonDepth does: a value that holds nothing is 1, each list or record round it adds one", () => {
    const cases: readonly (readonly [unknown, number])[] = [
      ["x", 1], [[], 1], [{}, 1], [[1], 2], [{ a: 1 }, 2], [[[]], 2], [{ a: { b: 1 } }, 3], [[{ a: [1] }], 4],
    ];
    for (const [value, depth] of cases) {
      expect(jsonDepth(value), JSON.stringify(value)).toBe(depth);
      expect(checkJsonShape(value, limits(depth)), JSON.stringify(value)).toBeNull();
      if (depth > 1) expect(checkJsonShape(value, limits(depth - 1))?.reason, JSON.stringify(value)).toBe("too-deep");
    }
  });

  it("takes a value exactly at the depth limit and refuses one level more, lists and records alike", () => {
    for (const maxDepth of [1, 2, 7, 32, 34]) {
      for (const chain of [lists, records]) {
        const atLimit = chain(maxDepth - 1);
        const over = chain(maxDepth);
        expect(jsonDepth(atLimit)).toBe(maxDepth);
        expect(checkJsonShape(atLimit, limits(maxDepth))).toBeNull();
        expect(jsonDepth(over)).toBe(maxDepth + 1);
        expect(checkJsonShape(over, limits(maxDepth))?.reason).toBe("too-deep");
      }
    }
  });

  it("takes a key that only holds a forbidden word, and a record that only inherits one", () => {
    expect(checkJsonShape(parsed('{"proto_notes":{"constructor_name":"Adam","prototypes":[1]}}'), limits(4))).toBeNull();
    // Every record inherits `constructor`; only a key of its own is refused.
    expect("constructor" in {}).toBe(true);
    expect(checkJsonShape({}, limits(4))).toBeNull();
    expect(checkJsonShape(Object.create(null), limits(4))).toBeNull();
    // Nothing is forbidden unless the caller says so.
    expect(checkJsonShape(parsed('{"constructor":{"prototype":1}}'), limits(4, []))).toBeNull();
  });
});

describe("checkJsonShape: what it refuses, and how it says so", () => {
  it("refuses a value past the depth limit, naming the first value that is too deep", () => {
    expect(checkJsonShape(lists(4), limits(4))).toEqual({
      reason: "too-deep",
      path: [0, 0, 0, 0],
      message: "nested deeper than 4 levels",
    });
    expect(checkJsonShape({ a: 1, b: { c: [true, { d: {} }] } }, limits(4))).toEqual({
      reason: "too-deep",
      path: ["b", "c", 1, "d"],
      message: "nested deeper than 4 levels",
    });
  });

  it("refuses a forbidden key as a record's own key, at the top and at any depth", () => {
    for (const key of KEYS) {
      expect(checkJsonShape(parsed(`{"${key}":0}`), limits(4))).toEqual({
        reason: "forbidden-key",
        path: [key],
        message: `forbidden record key: ${key}`,
      });
      expect(checkJsonShape(parsed(`{"list":[1,{"deep":{"${key}":{"x":1}}}]}`), limits(8))).toEqual({
        reason: "forbidden-key",
        path: ["list", 1, "deep", key],
        message: `forbidden record key: ${key}`,
      });
    }
  });

  it("refuses a forbidden key in the deepest record the limit takes", () => {
    for (const maxDepth of [2, 5, 32]) {
      // The record sits at the limit's last level but one, its member at the last.
      const value = records(maxDepth - 2, parsed('{"constructor":0}'));
      expect(jsonDepth(value)).toBe(maxDepth);
      expect(checkJsonShape(value, limits(maxDepth))?.reason).toBe("forbidden-key");
      expect(checkJsonShape(value, limits(maxDepth, []))).toBeNull();
    }
  });

  it("refuses a number that is not finite, wherever it is", () => {
    // A request can spell one: JSON.parse reads 1e999 as Infinity.
    expect(parsed("1e999")).toBe(Number.POSITIVE_INFINITY);
    expect(checkJsonShape(parsed("1e999"), limits(4))).toEqual({
      reason: "non-finite-number",
      path: [],
      message: "a number that is not finite",
    });
    expect(checkJsonShape(parsed('{"a":[0,{"b":-1e999}]}'), limits(4))).toEqual({
      reason: "non-finite-number",
      path: ["a", 1, "b"],
      message: "a number that is not finite",
    });
    expect(checkJsonShape([Number.NaN], limits(4))?.reason).toBe("non-finite-number");
    expect(checkJsonShape([Number.MAX_VALUE, -Number.MAX_VALUE, Number.MIN_VALUE], limits(4))).toBeNull();
  });

  it("stops at the first refusal in reading order, a record's own keys before its members", () => {
    expect(checkJsonShape(parsed('{"a":{"constructor":1},"b":1e999}'), limits(4))?.path).toEqual(["a", "constructor"]);
    expect(checkJsonShape(parsed('{"a":1e999,"b":{"constructor":1}}'), limits(4))?.path).toEqual(["a"]);
    expect(checkJsonShape(parsed('{"a":[[[[1]]]],"constructor":1}'), limits(4))?.path).toEqual(["constructor"]);
    expect(checkJsonShape(parsed('[[[[[1]]]],{"constructor":1}]'), limits(4))?.reason).toBe("too-deep");
  });

  it("returns a refusal whose size does not depend on the value: a path of at most the limit's steps, long keys cut", () => {
    const longKey = "k".repeat(10_000);
    const maxDepth = 34;
    // A long key at every level, down to a forbidden key, a number that is not finite, and past the limit.
    const chain = (levels: number, leaf: unknown): unknown => {
      let value = leaf;
      for (let level = 0; level < levels; level += 1) value = { [longKey]: value };
      return value;
    };
    const refusals = [
      checkJsonShape(chain(maxDepth - 2, parsed('{"constructor":0}')), limits(maxDepth)),
      checkJsonShape(chain(maxDepth - 1, Number.POSITIVE_INFINITY), limits(maxDepth)),
      checkJsonShape(chain(maxDepth + 50, 1), limits(maxDepth)),
    ];
    expect(refusals.map((refusal) => refusal?.reason)).toEqual(["forbidden-key", "non-finite-number", "too-deep"]);
    const cut = `${"k".repeat(JSON_SHAPE_PATH_KEY_MAX)}...`;
    for (const refusal of refusals) {
      expect(refusal?.path.length).toBeLessThanOrEqual(maxDepth);
      expect(refusal?.path[0]).toBe(cut);
      expect(JSON.stringify(refusal).length).toBeLessThan(maxDepth * (JSON_SHAPE_PATH_KEY_MAX + 8) + 200);
    }
    // A key of exactly the most a path carries is carried whole.
    const whole = "w".repeat(JSON_SHAPE_PATH_KEY_MAX);
    expect(checkJsonShape({ [whole]: Number.NaN }, limits(4))?.path).toEqual([whole]);
  });

  it("says the same, in as many bytes, however many values there are to refuse", () => {
    const one = checkJsonShape(parsed('[{"constructor":0}]'), limits(4));
    const many = checkJsonShape(Array.from({ length: 2_000 }, () => parsed('{"constructor":0}')), limits(4));
    expect(many).toEqual(one);
  });
});

describe("checkJsonShape: how it walks", () => {
  it("keeps its own stack: a chain far deeper than a call stack is walked to its end, and refused at once when over the limit", () => {
    for (const chain of [lists, records]) {
      const deep = chain(200_000);
      expect(checkJsonShape(deep, limits(250_000))).toBeNull();
      const refusal = checkJsonShape(deep, limits(32));
      expect(refusal?.reason).toBe("too-deep");
      expect(refusal?.path).toHaveLength(32);
    }
  });

  it("leaves the value as it was", () => {
    const value = parsed('{"a":[1,{"b":"text"}],"c":{"d":null}}');
    const before = JSON.stringify(value);
    checkJsonShape(value, limits(2));
    checkJsonShape(value, limits(8));
    expect(JSON.stringify(value)).toBe(before);
  });

  it("refuses to run with a depth limit that is no limit", () => {
    for (const maxDepth of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => checkJsonShape([], limits(maxDepth)), String(maxDepth)).toThrow(RangeError);
    }
  });
});

describe("checkJsonShape: a budget of values, when the caller gives one", () => {
  function budget(maxValues: number): JsonShapeLimits {
    return { maxDepth: 32, forbiddenKeys: KEYS, maxValues };
  }

  it("counts every value it looks at, the whole value included, and takes exactly the budget", () => {
    const value = parsed('{"a":[1,2],"b":{"c":null}}');
    // Six: the whole, "a", its 1 and 2, "b", its "c".
    expect(checkJsonShape(value, budget(6))).toBeNull();
    expect(checkJsonShape(value, budget(5))).toEqual({
      reason: "too-many-values",
      path: ["b", "c"],
      message: "holds more than 5 values",
    });
    expect(checkJsonShape(7, budget(1))).toBeNull();
    expect(checkJsonShape([7], budget(1))).toMatchObject({ reason: "too-many-values", path: [0] });
  });

  it("takes any number of values when no budget is given", () => {
    expect(checkJsonShape(Array.from({ length: 100_000 }, () => 0), limits(2))).toBeNull();
  });

  it("charges a sparse list its declared length, and stops at the budget without walking the rest", () => {
    expect(checkJsonShape(new Array(5), budget(6))).toBeNull();
    expect(checkJsonShape(new Array(5), budget(5))).toMatchObject({ reason: "too-many-values", path: [4] });
    // The list's positions the walk reads, counted: the budget's worth, not the declared length.
    let positionsRead = 0;
    const huge = new Proxy(new Array<unknown>(1_000_000_000), {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/u.test(key)) positionsRead += 1;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    expect(checkJsonShape(huge, budget(1_000))).toMatchObject({ reason: "too-many-values", path: [999] });
    expect(positionsRead).toBe(1_000);
  });

  it("reads a record's members only as it reaches them, so a budget stops it before the rest are read", () => {
    let membersRead = 0;
    const wide: Record<string, unknown> = {};
    for (let member = 0; member < 10_000; member += 1) {
      Object.defineProperty(wide, `k${String(member)}`, {
        enumerable: true,
        get: () => {
          membersRead += 1;
          return member;
        },
      });
    }
    // The whole, then k0, k1 and k2: the fourth value is past a budget of 3.
    expect(checkJsonShape(wide, budget(3))).toEqual({ reason: "too-many-values", path: ["k2"], message: "holds more than 3 values" });
    expect(membersRead).toBe(3);
    // With no budget, each member is read once.
    membersRead = 0;
    expect(checkJsonShape(wide, limits(2))).toBeNull();
    expect(membersRead).toBe(10_000);
  });

  it("charges a value it meets twice twice, as parsed JSON would hold two copies", () => {
    const shared = [1, 2, 3];
    // The whole, two lists, three members in each: 9.
    expect(checkJsonShape([shared, shared], budget(9))).toBeNull();
    expect(checkJsonShape([shared, shared], budget(8))).toMatchObject({ reason: "too-many-values", path: [1, 2] });
  });

  it("refuses to run with a budget that is no budget", () => {
    for (const maxValues of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => checkJsonShape([], budget(maxValues)), String(maxValues)).toThrow(RangeError);
    }
  });
});

/** The same judgement written the plain way, by recursion: the first refusal in reading order. */
function plainJudgement(
  value: unknown,
  maxDepth: number,
  path: readonly (string | number)[] = [],
): Pick<JsonShapeRefusal, "reason" | "path"> | null {
  if (path.length + 1 > maxDepth) return { reason: "too-deep", path };
  if (typeof value === "number") return Number.isFinite(value) ? null : { reason: "non-finite-number", path };
  if (value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const [index, member] of value.entries()) {
      const refusal = plainJudgement(member, maxDepth, [...path, index]);
      if (refusal !== null) return refusal;
    }
    return null;
  }
  const forbidden = KEYS.find((key) => Object.hasOwn(value, key));
  if (forbidden !== undefined) return { reason: "forbidden-key", path: [...path, forbidden] };
  for (const [key, member] of Object.entries(value)) {
    const refusal = plainJudgement(member, maxDepth, [...path, key]);
    if (refusal !== null) return refusal;
  }
  return null;
}

/** A small seeded generator, so a failure names a value that can be made again. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A value of lists, records and leaves up to `levels` deep; now and then a
 *  forbidden key or a number that is not finite. */
function generated(random: () => number, levels: number): unknown {
  const roll = random();
  if (levels <= 1 || roll < 0.3) {
    const leaves: readonly unknown[] = [null, true, 0, -12.5, "text", "", [], {}, Number.POSITIVE_INFINITY, Number.NaN];
    return leaves[Math.floor(random() * (random() < 0.9 ? 8 : leaves.length))];
  }
  const size = Math.floor(random() * 4);
  if (roll < 0.65) return Array.from({ length: size }, () => generated(random, levels - 1));
  const record: Record<string, unknown> = {};
  for (let member = 0; member < size; member += 1) {
    const key = random() < 0.06 ? KEYS[Math.floor(random() * KEYS.length)] ?? "constructor" : `k${String(member)}`;
    // Defined, not assigned: assigning `__proto__` would set the prototype and leave no key.
    Object.defineProperty(record, key, { value: generated(random, levels - 1), enumerable: true, writable: true, configurable: true });
  }
  return record;
}

describe("checkJsonShape: held to two other judgements on generated values", () => {
  it("refuses for depth exactly when jsonDepth measures more than the limit", () => {
    const random = seeded(20_261_219);
    let refused = 0;
    for (let round = 0; round < 1_500; round += 1) {
      const value = generated(random, 1 + Math.floor(random() * 9));
      const depth = jsonDepth(value);
      for (const maxDepth of [1, 2, 3, 5, 8, 12]) {
        // Depth alone: nothing forbidden, and a number that is not finite put aside.
        const refusal = checkJsonShape(value, limits(maxDepth, []));
        if (refusal?.reason === "non-finite-number") continue;
        expect(refusal === null, `depth ${String(depth)} at limit ${String(maxDepth)}`).toBe(depth <= maxDepth);
        if (refusal !== null) refused += 1;
      }
    }
    expect(refused).toBeGreaterThan(500);
  });

  it("gives the reason and the place a plain recursive reading gives, for every kind of refusal", () => {
    const random = seeded(929);
    const seen = new Map<string, number>();
    for (let round = 0; round < 3_000; round += 1) {
      const value = generated(random, 1 + Math.floor(random() * 9));
      for (const maxDepth of [2, 4, 6, 10]) {
        const refusal = checkJsonShape(value, limits(maxDepth));
        const plain = plainJudgement(value, maxDepth);
        expect(refusal === null ? null : { reason: refusal.reason, path: refusal.path }).toEqual(plain);
        const kind = refusal?.reason ?? "taken";
        seen.set(kind, (seen.get(kind) ?? 0) + 1);
      }
    }
    // The generator reached every outcome often enough to mean something.
    for (const kind of ["taken", "too-deep", "forbidden-key", "non-finite-number"]) {
      expect(seen.get(kind) ?? 0, kind).toBeGreaterThan(100);
    }
  });
});
