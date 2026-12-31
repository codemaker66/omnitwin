import { createHash, randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PlanIdSchema } from "../plan-document.js";
import { PLAN_NEW_ID_DOMAIN_PREFIX, isIdOfASecret, planIdOfSecret } from "../plan-new-id.js";
import { planSaveIdKind } from "../plan-save-id.js";

// ---------------------------------------------------------------------------
// The id of a plan made with nobody signed in is worked out from its browser's
// secret, the same in every browser and on the server, for as long as a device
// may ask again. So it is held to the standard library, by the rule written
// here apart from the function, and to values that may never change.
// ---------------------------------------------------------------------------

/** The same rule by the standard library: the first sixteen bytes, version 8 in the seventh and the variant in the ninth. */
function standardId(secret: string): string {
  const bytes = createHash("sha256").update(`venviewer.plan-id.v1:${secret}`, "utf8").digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

describe("the id a browser's secret gives", () => {
  it("is what it was: these three may never change", () => {
    expect(PLAN_NEW_ID_DOMAIN_PREFIX).toBe("venviewer.plan-id.v1:");
    expect([
      planIdOfSecret("TEST ONLY the first secret"),
      planIdOfSecret("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"),
      planIdOfSecret("é€😀 sixteen or more"),
    ])
      // Worked out with Node's own hash and again with Python's, neither of them this function.
      .toEqual(["af24b291-a8ad-8eb6-b5d8-bbdc5d616dd3", "32265b9b-a847-80ba-b18b-c5de14e45499", "4900ee47-6f78-8500-a273-119b0ee9d9ab"]);
  });

  it("is the standard library's for secrets of every length a secret may have, and an id that every plan's address takes", () => {
    const met = new Set<string>();
    for (let length = 16; length <= 256; length += 1) {
      const secret = randomBytes(256).toString("base64url").slice(0, length);
      const id = planIdOfSecret(secret);
      expect(id, secret).toBe(standardId(secret));
      expect(PlanIdSchema.safeParse(id).success, id).toBe(true);
      expect(isIdOfASecret(id), id).toBe(true);
      met.add(id.charAt(19));
    }
    // Every variant an id of this form may have is met, and each is a form it may have.
    expect([...met].sort()).toEqual(["8", "9", "a", "b"]);
  });

  it("is another for any other secret, and is not the start of the hash that the database keeps", () => {
    const secret = randomBytes(32).toString("base64url");
    const others = [`${secret} `, ` ${secret}`, secret.toUpperCase(), secret.slice(1), `${secret}${secret}`];
    expect(new Set([secret, ...others].map(planIdOfSecret)).size).toBe(others.length + 1);
    const stored = createHash("sha256").update(secret, "utf8").digest("hex");
    expect(stored).not.toContain(planIdOfSecret(secret).replaceAll("-", "").slice(0, 12));
  });
});

describe("whether an id is a secret's", () => {
  it("a random id, a save's id and anything that is no id are not", () => {
    const own = planIdOfSecret("TEST ONLY the first secret");
    for (const id of [randomUUID(), "133e2dbe-73c4-574c-a0f0-acb36d6d58a4", "00000000-0000-0000-0000-000000000000", own.toUpperCase(), `${own}0`, own.replaceAll("-", ""), "", "a plan"]) {
      expect(isIdOfASecret(id), id).toBe(false);
    }
    // Nor is a secret's id ever taken for a save's.
    expect(planSaveIdKind(own)).toBeNull();
  });
});
