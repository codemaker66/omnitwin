import { describe, expect, it } from "vitest";
import {
  ACTION_ACTOR_KINDS,
  ACTION_INTENT_PATTERN,
  ActionSchema,
  JSON_VALUE_MAX_DEPTH,
  JsonValueSchema,
} from "../action.js";
import { ACTION_MAX_DEPTH, BoundedActionSchema, BoundedJsonValueSchema, jsonDepth } from "../action-log-batch.js";

// G4 Slice 1 (03 §1): the one Action envelope. Every mutation in the product
// serializes to this shape; the schema is the contract for the audit log,
// undo provenance, and (later) the copilot's tool API.

const VALID_ACTION = {
  id: "6f9619ff-8b86-4d01-b42d-00cf4fc964ff",
  actor: { kind: "operator" as const },
  intent: "object.place",
  payload: { added: [{ id: "obj-1", index: 0 }], label: "Place Round table" },
  inverse: { removed: [{ id: "obj-1", index: 0 }] },
  provenance: { surface: "planner_3d" },
  ts: "2026-07-16T19:00:00.000Z",
};

describe("ActionSchema", () => {
  it("accepts a complete, well-formed action", () => {
    const parsed = ActionSchema.parse(VALID_ACTION);
    expect(parsed.intent).toBe("object.place");
    expect(parsed.actor.kind).toBe("operator");
  });

  it("covers the three actor kinds and optional actor ref", () => {
    expect(ACTION_ACTOR_KINDS).toEqual(["operator", "ai", "system"]);
    for (const kind of ACTION_ACTOR_KINDS) {
      expect(ActionSchema.parse({
        ...VALID_ACTION,
        actor: { kind, ref: "user-123" },
      }).actor.ref).toBe("user-123");
    }
  });

  it("requires namespaced lowercase intents", () => {
    for (const good of ["object.place", "object.update", "history.undo", "log.summarized"]) {
      expect(ACTION_INTENT_PATTERN.test(good), good).toBe(true);
    }
    for (const bad of ["Place", "object", "object.Place", "OBJECT.MOVE", "object..move", ".move"]) {
      expect(ActionSchema.safeParse({ ...VALID_ACTION, intent: bad }).success, bad).toBe(false);
    }
  });

  it("requires a UUID id and an ISO timestamp", () => {
    expect(ActionSchema.safeParse({ ...VALID_ACTION, id: "not-a-uuid" }).success).toBe(false);
    expect(ActionSchema.safeParse({ ...VALID_ACTION, ts: "16/07/2026" }).success).toBe(false);
  });

  it("keeps payload and inverse JSON-serializable; inverse may be null for log-management records", () => {
    expect(ActionSchema.safeParse({
      ...VALID_ACTION,
      intent: "log.summarized",
      payload: { folded: 500, from: "2026-07-16T18:00:00.000Z", to: "2026-07-16T18:40:00.000Z" },
      inverse: null,
    }).success).toBe(true);
    // Functions are not serializable and must be rejected.
    expect(ActionSchema.safeParse({
      ...VALID_ACTION,
      payload: { callback: () => undefined },
    }).success).toBe(false);
  });

  it("rejects prototype-polluting record keys at every depth (slice-3 precondition)", () => {
    // JSON.parse creates OWN __proto__/constructor/prototype properties —
    // harmless in the parsed object itself, but poison for any downstream
    // spread/merge/assign over payloads. The server ingests these blobs;
    // the schema is the gate.
    const attacks = [
      '{"__proto__": {"polluted": true}}',
      '{"constructor": {"prototype": {"polluted": true}}}',
      '{"prototype": {"polluted": true}}',
      '{"nested": {"deep": {"__proto__": {"polluted": true}}}}',
      '{"list": [{"__proto__": {"polluted": true}}]}',
    ];
    for (const attack of attacks) {
      const payload: unknown = JSON.parse(attack);
      expect(ActionSchema.safeParse({ ...VALID_ACTION, payload }).success, attack).toBe(false);
      expect(ActionSchema.safeParse({ ...VALID_ACTION, inverse: payload }).success, attack).toBe(false);
    }
    // Benign keys that merely CONTAIN the words stay legal.
    const benign: unknown = JSON.parse('{"proto_notes": {"constructor_name": "Adam"}}');
    expect(ActionSchema.safeParse({ ...VALID_ACTION, payload: benign }).success).toBe(true);
  });

  it("rejects unknown envelope or provenance fields (strict contract)", () => {
    expect(ActionSchema.safeParse({ ...VALID_ACTION, extra: true }).success).toBe(false);
    expect(ActionSchema.safeParse({
      ...VALID_ACTION,
      provenance: { surface: "planner_3d", secret: "x" },
    }).success).toBe(false);
  });
});

/** `levels` records round `true`, each under the key "next": `levels + 1` deep. */
function nested(levels: number): unknown {
  let value: unknown = true;
  for (let level = 0; level < levels; level += 1) value = { next: value };
  return value;
}

/** A value as a request carries it: only JSON.parse makes a forbidden word a record's own key. */
function parsed(json: string): unknown {
  return JSON.parse(json) as unknown;
}

describe("JsonValueSchema: a value's shape is checked before the recursive schema reads it", () => {
  it("refuses a forbidden key with one issue that names the key and its place, and nothing nested under it", () => {
    const result = JsonValueSchema.safeParse(parsed('{"list":[1,{"deep":{"constructor":{"x":1}}}]}'));
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      { code: "custom", path: ["list", 1, "deep", "constructor"], message: "forbidden record key: constructor" },
    ]);
  });

  it("names the action's own field first, then the place inside it, for payload and inverse alike", () => {
    const value = parsed('{"added":[{"object":{"__proto__":{"x":1}}}]}');
    for (const field of ["payload", "inverse"] as const) {
      const result = ActionSchema.safeParse({ ...VALID_ACTION, [field]: value });
      expect(result.error?.issues).toEqual([
        { code: "custom", path: [field, "added", 0, "object", "__proto__"], message: "forbidden record key: __proto__" },
      ]);
    }
  });

  it("refuses a number that is not finite in the same way", () => {
    // A request can spell one: JSON.parse reads 1e999 as Infinity.
    const result = ActionSchema.safeParse({ ...VALID_ACTION, payload: parsed('{"positions":[[0,1e999]]}') });
    expect(result.error?.issues).toEqual([
      { code: "custom", path: ["payload", "positions", 0, 1], message: "a number that is not finite" },
    ]);
  });

  it("says as much about a value with many things to refuse as about a value with one", () => {
    const one = JsonValueSchema.safeParse(parsed('[{"constructor":0}]'));
    const many = JsonValueSchema.safeParse(Array.from({ length: 2_000 }, () => parsed('{"constructor":0}')));
    expect(one.error?.issues).toHaveLength(1);
    expect(many.error?.issues).toEqual(one.error?.issues);
    const numbers = JsonValueSchema.safeParse(Array.from({ length: 2_000 }, () => [[Number.POSITIVE_INFINITY]]));
    expect(numbers.error?.issues).toEqual([{ code: "custom", path: [0, 0, 0], message: "a number that is not finite" }]);
  });

  it("stops at the first refusal: nothing after it in the value is read", () => {
    let reads = 0;
    const later = { get member(): number { reads += 1; return 1; } };
    const result = JsonValueSchema.safeParse({ first: parsed('{"constructor":0}'), later });
    expect(result.success).toBe(false);
    expect(reads).toBe(0);
    // The same value without the forbidden key is read to its end, and taken.
    expect(JsonValueSchema.safeParse({ first: {}, later }).success).toBe(true);
    expect(reads).toBeGreaterThan(0);
  });

  it("looks a value over once, however deep it nests: the level-by-level schema does not look again", () => {
    let reads = 0;
    /** A list whose one member counts how often it is read, `levels` lists and records down. */
    const counted = (levels: number): unknown => {
      const list: unknown[] = [];
      Object.defineProperty(list, 0, { get: () => { reads += 1; return 1; }, enumerable: true });
      let value: unknown = list;
      for (let level = 0; level < levels; level += 1) value = level % 2 === 0 ? [value] : { next: value };
      return value;
    };
    const readsAt = (levels: number): number => {
      reads = 0;
      expect(JsonValueSchema.safeParse(counted(levels)).success).toBe(true);
      return reads;
    };
    const shallow = readsAt(0);
    expect(shallow).toBeGreaterThan(0);
    expect(readsAt(1)).toBe(shallow);
    expect(readsAt(20)).toBe(shallow);
  });

  it("takes a value exactly as deep as its limit and refuses one level more", () => {
    const atLimit = nested(JSON_VALUE_MAX_DEPTH - 1);
    expect(jsonDepth(atLimit)).toBe(JSON_VALUE_MAX_DEPTH);
    expect(JsonValueSchema.safeParse(atLimit).success).toBe(true);
    const over = JsonValueSchema.safeParse(nested(JSON_VALUE_MAX_DEPTH));
    expect(over.error?.issues.map(({ code, message }) => ({ code, message }))).toEqual([
      { code: "custom", message: `nested deeper than ${String(JSON_VALUE_MAX_DEPTH)} levels` },
    ]);
    expect(over.error?.issues[0]?.path).toHaveLength(JSON_VALUE_MAX_DEPTH);
  });

  it("answers for a value far deeper than a call stack with the same refusal, on its own and inside an action", () => {
    const abyss = nested(50_000);
    expect(JsonValueSchema.safeParse(abyss).error?.issues[0]?.message).toBe(`nested deeper than ${String(JSON_VALUE_MAX_DEPTH)} levels`);
    const action = ActionSchema.safeParse({ ...VALID_ACTION, inverse: abyss });
    expect(action.error?.issues.map((issue) => issue.message)).toEqual([`nested deeper than ${String(JSON_VALUE_MAX_DEPTH)} levels`]);
  });

  it("takes every depth the action log's bounded schemas take, and no value of theirs is refused here", () => {
    for (let depth = 1; depth <= ACTION_MAX_DEPTH; depth += 1) {
      expect(BoundedJsonValueSchema.safeParse(nested(depth - 1)).success, `a value ${String(depth)} deep`).toBe(true);
    }
    expect(BoundedJsonValueSchema.safeParse(nested(ACTION_MAX_DEPTH)).success).toBe(false);
    // An action is one level and its payload the next: the deepest action the
    // log takes holds a payload one level short of that.
    const deepest = { ...VALID_ACTION, payload: nested(ACTION_MAX_DEPTH - 2) };
    expect(jsonDepth(deepest)).toBe(ACTION_MAX_DEPTH);
    expect(BoundedActionSchema.safeParse(deepest).success).toBe(true);
    expect(BoundedActionSchema.safeParse({ ...VALID_ACTION, payload: nested(ACTION_MAX_DEPTH - 1) }).success).toBe(false);
  });

  it("refuses on its own a value one level deeper than the action log's bounded schemas take", () => {
    // Its limit is the action log's: a value the log refuses for depth is
    // refused by this schema alone, with its one short issue.
    const over = nested(ACTION_MAX_DEPTH);
    expect(jsonDepth(over)).toBe(ACTION_MAX_DEPTH + 1);
    expect(JsonValueSchema.safeParse(over).error?.issues.map((issue) => issue.message)).toEqual([
      `nested deeper than ${String(ACTION_MAX_DEPTH)} levels`,
    ]);
  });

  it("hands back what it takes as it was, and still refuses what is not JSON", () => {
    const value = parsed('{"added":[{"object":{"id":"obj-1","positionX":-8.123,"notes":"","clothed":true,"groupId":null},"index":0}],"label":"Place"}');
    expect(JsonValueSchema.parse(value)).toEqual(value);
    const notJson: readonly (readonly [string, unknown])[] = [
      ["undefined", undefined],
      ["a function", () => undefined],
      ["a symbol", Symbol("s")],
      ["a bigint", 10n],
      ["a list holding undefined", [undefined]],
      ["a record holding a date", { when: new Date(0) }],
    ];
    for (const [what, candidate] of notJson) {
      expect(JsonValueSchema.safeParse(candidate).success, what).toBe(false);
    }
  });
});
