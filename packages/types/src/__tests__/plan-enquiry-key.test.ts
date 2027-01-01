import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PLAN_ENQUIRY_KEY_DOMAIN_PREFIX, digestOfEnquiryKey } from "../plan-enquiry-key.js";

// ---------------------------------------------------------------------------
// A page keeps the key of a press and compares its digest with the platform's,
// days later and from another release. So both are held to the standard library
// and to a value that may never change.
// ---------------------------------------------------------------------------

describe("the digest of the key that an enquiry went under", () => {
  it("is what it was: this one may never change", () => {
    expect(PLAN_ENQUIRY_KEY_DOMAIN_PREFIX).toBe("venviewer.enquiry-key.v1:");
    expect(digestOfEnquiryKey("0b1f6a52-3c1e-4a78-9d6b-52f0a1c7e9d4")).toBe("fc401a387e66d4d8d683cf9b4eda9d12b386e747ca8fb6035603b5e07b082080");
  });

  it("is the standard library's, one for each key, in whichever letters the key is written", () => {
    const keys = Array.from({ length: 200 }, () => randomUUID());
    for (const key of keys) {
      expect(digestOfEnquiryKey(key), key).toBe(createHash("sha256").update(`venviewer.enquiry-key.v1:${key}`, "utf8").digest("hex"));
      expect(digestOfEnquiryKey(key.toUpperCase())).toBe(digestOfEnquiryKey(key));
    }
    expect(new Set(keys.map(digestOfEnquiryKey)).size).toBe(keys.length);
  });
});
