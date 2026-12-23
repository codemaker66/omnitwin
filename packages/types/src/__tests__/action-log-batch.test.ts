import { describe, expect, it } from "vitest";
import {
  ACTION_LOG_MAX_BATCH,
  ACTION_LOG_MAX_REQUEST_BYTES,
  ACTION_MAX_BYTES,
  ACTION_MAX_DEPTH,
  ActionLogBatchSchema,
  jsonDepth,
  storedJsonBytes,
  utf8ByteLength,
} from "../action-log-batch.js";
import { ACTION_INTENT_MAX_LENGTH } from "../action.js";

// G4 Slice 3 (precondition 2): the server-ingestion contract. The Action
// envelope's JsonValueSchema recurses via z.lazy — these bounds run BEFORE
// that recursion so adversarial nesting/size can never reach it. (Fastify's
// bodyLimit gates raw request size upstream; these are the semantic caps.)

const ACTION = {
  id: "6f9619ff-8b86-4d01-b42d-00cf4fc964ff",
  actor: { kind: "operator" as const },
  intent: "object.place",
  payload: { added: [{ id: "obj-1" }], label: "Place Round table" },
  inverse: { removed: [{ id: "obj-1" }] },
  provenance: { surface: "planner", tool: "markup" },
  ts: "2026-07-17T19:00:00.000Z",
};

function batch(actions: readonly unknown[]): unknown {
  return {
    batchId: "0d4d0b6e-3a63-4a5d-9c1e-2f6b8a7c5d4e",
    revision: 7,
    actions,
  };
}

function nested(depth: number): unknown {
  let value: unknown = true;
  for (let i = 0; i < depth; i += 1) value = { next: value };
  return value;
}

describe("jsonDepth", () => {
  it("measures nesting iteratively (no recursion to blow)", () => {
    expect(jsonDepth("x")).toBe(1);
    expect(jsonDepth({ a: 1 })).toBe(2);
    expect(jsonDepth({ a: { b: 1 } })).toBe(3);
    expect(jsonDepth([{ a: [1] }])).toBe(4);
    // A 100k-deep chain must return, not overflow the call stack.
    expect(jsonDepth(nested(100_000))).toBe(100_001);
  });
});

describe("ActionLogBatchSchema", () => {
  it("accepts a well-formed batch and exposes the caps", () => {
    const parsed = ActionLogBatchSchema.parse(batch([ACTION, { ...ACTION, id: "1d4d0b6e-3a63-4a5d-9c1e-2f6b8a7c5d4e", intent: "object.remove" }]));
    expect(parsed.actions).toHaveLength(2);
    expect(parsed.revision).toBe(7);
    expect(ACTION_LOG_MAX_BATCH).toBeGreaterThan(0);
    expect(ACTION_MAX_BYTES).toBeGreaterThan(1024);
    expect(ACTION_MAX_DEPTH).toBeGreaterThanOrEqual(8);
  });

  it("bounds the batch: empty and oversized both rejected", () => {
    expect(ActionLogBatchSchema.safeParse(batch([])).success).toBe(false);
    const oversized = Array.from({ length: ACTION_LOG_MAX_BATCH + 1 }, () => ACTION);
    expect(ActionLogBatchSchema.safeParse(batch(oversized)).success).toBe(false);
  });

  it("rejects an action whose serialized size exceeds the byte cap", () => {
    const fat = { ...ACTION, payload: { blob: "x".repeat(ACTION_MAX_BYTES + 1024) } };
    expect(ActionLogBatchSchema.safeParse(batch([fat])).success).toBe(false);
  });

  it("rejects nesting beyond the depth cap BEFORE the recursive envelope parse", () => {
    const deep = { ...ACTION, payload: nested(ACTION_MAX_DEPTH + 5) };
    const result = ActionLogBatchSchema.safeParse(batch([deep]));
    expect(result.success).toBe(false);
    // And a pathological chain must be rejected without a stack overflow.
    const abyss = { ...ACTION, payload: nested(50_000) };
    expect(ActionLogBatchSchema.safeParse(batch([abyss])).success).toBe(false);
  });

  it("rejects intra-batch duplicate action ids (reviewer HIGH — dedup semantics stay unambiguous)", () => {
    // The server dedups across batches by id (ON CONFLICT DO NOTHING);
    // duplicates WITHIN one batch would make the accepted/duplicates
    // accounting depend on Postgres's intra-statement conflict handling.
    // The contract forbids them outright.
    const duplicated = batch([ACTION, { ...ACTION, intent: "object.remove" }]);
    const result = ActionLogBatchSchema.safeParse(duplicated);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message.includes("duplicate"))).toBe(true);
    }
  });

  it("keeps the revision inside its PostgreSQL integer column", () => {
    expect(ActionLogBatchSchema.safeParse({ ...(batch([ACTION]) as object), revision: 2_147_483_647 }).success).toBe(true);
    expect(ActionLogBatchSchema.safeParse({ ...(batch([ACTION]) as object), revision: 2_147_483_648 }).success).toBe(false);
  });

  it("keeps the envelope contract: pollution and strictness still enforced through the batch", () => {
    const polluted = { ...ACTION, payload: JSON.parse('{"__proto__": {"x": 1}}') as unknown };
    expect(ActionLogBatchSchema.safeParse(batch([polluted])).success).toBe(false);
    expect(ActionLogBatchSchema.safeParse({ ...(batch([ACTION]) as object), extra: 1 }).success).toBe(false);
    expect(ActionLogBatchSchema.safeParse({ batchId: "not-a-uuid", revision: 0, actions: [ACTION] }).success).toBe(false);
    expect(ActionLogBatchSchema.safeParse({ ...(batch([ACTION]) as object), revision: -1 }).success).toBe(false);
  });
});

/** The batch's one action, refused or not. */
function takes(action: unknown): boolean {
  return ActionLogBatchSchema.safeParse(batch([action])).success;
}

/** An action whose JSON, as PostgreSQL stores it, is exactly `bytes` long in
 *  UTF-8, padded with four-, two- and one-byte characters so its UTF-16
 *  length is about half. */
function actionOfBytes(bytes: number): unknown {
  const base = storedJsonBytes({ ...ACTION, payload: { text: "" } });
  const room = bytes - base;
  const emoji = Math.max(0, Math.floor(room / 4) - 1);
  let rest = room - emoji * 4;
  const twoByte = Math.floor(rest / 2);
  rest -= twoByte * 2;
  const text = "\u{1F600}".repeat(emoji) + "é".repeat(twoByte) + "a".repeat(rest);
  return { ...ACTION, payload: { text } };
}

describe("what PostgreSQL cannot store is refused here, so the route answers 400 and never 500", () => {
  it("refuses a NUL anywhere in an action's text, keys and actor included", () => {
    expect(takes({ ...ACTION, payload: { notes: "Table 5\u0000" } })).toBe(false);
    expect(takes({ ...ACTION, payload: { "no\u0000te": "Table 5" } })).toBe(false);
    expect(takes({ ...ACTION, actor: { kind: "operator", ref: "a\u0000b" } })).toBe(false);
    expect(takes({ ...ACTION, provenance: { surface: "planner\u0000" } })).toBe(false);
    expect(takes({ ...ACTION, inverse: [["deep", { notes: "\u0000" }]] })).toBe(false);
  });

  it("refuses half of a surrogate pair anywhere, and takes a whole emoji", () => {
    expect(takes({ ...ACTION, payload: { notes: "Nut allergy \uD83E" } })).toBe(false);
    expect(takes({ ...ACTION, payload: { notes: "\uDD5C at the start" } })).toBe(false);
    expect(takes({ ...ACTION, payload: { ["k\uD83E"]: 1 } })).toBe(false);
    expect(takes({ ...ACTION, payload: { notes: "Nut allergy \u{1F95C}" } })).toBe(true);
  });

  it("refuses an intent longer than its 160-character column", () => {
    const exactly = `object.${"a".repeat(ACTION_INTENT_MAX_LENGTH - "object.".length)}`;
    expect(exactly).toHaveLength(160);
    expect(takes({ ...ACTION, intent: exactly })).toBe(true);
    expect(takes({ ...ACTION, intent: `${exactly}a` })).toBe(false);
  });

  it("refuses a time that is no date, or one outside the years PostgreSQL stores", () => {
    expect(takes({ ...ACTION, ts: "2026-13-45T99:99:99.000Z" })).toBe(false);
    expect(takes({ ...ACTION, ts: "2026-12-10Tlater" })).toBe(false);
    expect(takes({ ...ACTION, ts: "0000-01-01T00:00:00.000Z" })).toBe(false);
    expect(takes({ ...ACTION, ts: "0001-01-01T00:00:00.000Z" })).toBe(true);
    // The last moment of the year 9999 is taken; an hour west of it is the year 10000.
    expect(takes({ ...ACTION, ts: "9999-12-31T23:59:59.999Z" })).toBe(true);
    expect(takes({ ...ACTION, ts: "9999-12-31T23:59:59-01:00" })).toBe(false);
  });

  it("refuses a null payload by name: the column holds every action's payload", () => {
    const result = ActionLogBatchSchema.safeParse(batch([{ ...ACTION, payload: null }]));
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["actions", 0, "payload"]]);
    expect(takes({ ...ACTION, payload: 0 })).toBe(true);
    expect(takes({ ...ACTION, inverse: null })).toBe(true);
  });

  it("refuses one id written in two letter cases in one batch, as the database holds them as one", () => {
    const upper = { ...ACTION, id: ACTION.id.toUpperCase(), intent: "object.remove" };
    const result = ActionLogBatchSchema.safeParse(batch([ACTION, upper]));
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["actions", 1, "id"]]);
  });
});

describe("a number weighs what PostgreSQL writes for it", () => {
  it("counts the JSON PostgreSQL writes out: a space after each colon and comma, each number in full decimal", () => {
    const cases: readonly (readonly [unknown, string])[] = [
      [null, "null"],
      [true, "true"],
      [0, "0"],
      [-0, "0"],
      [123.456, "123.456"],
      [0.1 + 0.2, "0.30000000000000004"],
      [2 ** 60, "1152921504606846976"],
      [1e21, `1${"0".repeat(21)}`],
      [1.5e21, "1500000000000000000000"],
      [{ "é\"\n": 1 }, "{\"é\\\"\\n\": 1}"],
      [1e308, `1${"0".repeat(308)}`],
      [-1.5e-7, "-0.00000015"],
      [6.123233995736766e-17, `0.${"0".repeat(16)}6123233995736766`],
      [5e-324, `0.${"0".repeat(323)}5`],
      [Number.NaN, "null"],
      ["é \"quoted\" \\ \n\u0001", JSON.stringify("é \"quoted\" \\ \n\u0001")],
      [[], "[]"],
      [{}, "{}"],
      [{ a: 1, b: [1, 2, { c: null }] }, "{\"a\": 1, \"b\": [1, 2, {\"c\": null}]}"],
      [[1e21, "x"], `[1${"0".repeat(21)}, "x"]`],
    ];
    for (const [value, stored] of cases) {
      expect(storedJsonBytes(value)).toBe(utf8ByteLength(stored));
    }
  });

  it("never counts less than the JSON that travels", () => {
    for (const value of [ACTION, [1e308, 5e-324, -0, 2 ** 53 + 2], { text: "\u{1F600}é" }, actionOfBytes(4096)]) {
      expect(storedJsonBytes(value)).toBeGreaterThanOrEqual(utf8ByteLength(JSON.stringify(value)));
    }
  });

  it("refuses by name an action of numbers under the cap by its JSON and over it as stored", () => {
    const numbers = { ...ACTION, payload: Array.from({ length: 10_000 }, () => 1e308) };
    expect(utf8ByteLength(JSON.stringify(numbers))).toBeLessThan(ACTION_MAX_BYTES);
    expect(storedJsonBytes(numbers)).toBeGreaterThan(ACTION_MAX_BYTES);
    const result = ActionLogBatchSchema.safeParse(batch([numbers]));
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["actions", 0]]);
  });

  it("takes the small values the planner's own trigonometry leaves", () => {
    expect(takes({ ...ACTION, payload: { rotationY: 6.123233995736766e-17, x: -1.8369701987210297e-16 } })).toBe(true);
  });
});

describe("the cap, measured in UTF-8 bytes of the action's JSON as PostgreSQL stores it", () => {
  it("pins the cap and the request limit", () => {
    expect(ACTION_MAX_BYTES).toBe(1_900_000);
    expect(ACTION_LOG_MAX_REQUEST_BYTES).toBe(2_000_000);
  });

  it("counts bytes as UTF-8 does", () => {
    for (const text of ["", "plain", "été", "€9", "\u{1F600}\u{1F95C}", "half \uD83E", "\uDD5C"]) {
      expect(utf8ByteLength(text)).toBe(new TextEncoder().encode(text).length);
    }
  });

  it("takes an action exactly at the cap in multi-byte text and refuses one byte over", () => {
    const atCap = actionOfBytes(ACTION_MAX_BYTES);
    expect(storedJsonBytes(atCap)).toBe(ACTION_MAX_BYTES);
    expect(JSON.stringify(atCap).length).toBeLessThan(ACTION_MAX_BYTES);
    expect(takes(atCap)).toBe(true);
    const over = actionOfBytes(ACTION_MAX_BYTES + 1);
    expect(storedJsonBytes(over)).toBe(ACTION_MAX_BYTES + 1);
    expect(takes(over)).toBe(false);
  });

  it("refuses the cap's worth of characters when they are three bytes each", () => {
    const base = JSON.stringify({ ...ACTION, payload: { text: "" } }).length;
    const wide = { ...ACTION, payload: { text: "€".repeat(ACTION_MAX_BYTES - base) } };
    expect(JSON.stringify(wide).length).toBe(ACTION_MAX_BYTES);
    expect(takes(wide)).toBe(false);
  });

  it("lets an action at the cap travel alone in one request, whatever the batch's id and revision", () => {
    const largest = JSON.stringify({ batchId: "0d4d0b6e-3a63-4a5d-9c1e-2f6b8a7c5d4e", revision: 2_147_483_647, actions: [] });
    expect(utf8ByteLength(largest) + ACTION_MAX_BYTES).toBeLessThanOrEqual(ACTION_LOG_MAX_REQUEST_BYTES);
  });
});
