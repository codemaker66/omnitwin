import { describe, expect, it } from "vitest";
import {
  EVIDENCE_CHIP_LABELS,
  PROVENANCE_BADGE_LABELS,
  evidenceChipStateFromTruthTone,
  evidenceChipStateFromVerificationState,
} from "../evidence-chip-model.js";

// CARD A4 (G2b): the chip grammar's pure core. State names must match
// 01 §9 exactly: Current · Review required · Stale · Missing.

describe("EVIDENCE_CHIP_LABELS", () => {
  it("uses the 01 §9 canonical names exactly", () => {
    expect(EVIDENCE_CHIP_LABELS).toEqual({
      current: "Current",
      "review-required": "Review required",
      stale: "Stale",
      missing: "Missing",
    });
  });
});

describe("PROVENANCE_BADGE_LABELS", () => {
  it("covers the four provenance badges from the card", () => {
    expect(PROVENANCE_BADGE_LABELS).toEqual({
      operator: "Operator",
      "machine-checked": "Machine checked",
      ai: "AI",
      simulated: "Simulated",
    });
  });
});

describe("evidenceChipStateFromTruthTone", () => {
  it("maps the truth rail's row tones onto the canonical states", () => {
    expect(evidenceChipStateFromTruthTone("neutral")).toBe("current");
    expect(evidenceChipStateFromTruthTone("warning")).toBe("review-required");
  });
});

describe("evidenceChipStateFromVerificationState", () => {
  it("maps the truth-mode verification vocabulary honestly", () => {
    expect(evidenceChipStateFromVerificationState("verified")).toBe("current");
    expect(evidenceChipStateFromVerificationState("expired")).toBe("stale");
    // Unverified, contested, and suppressed evidence all still need review —
    // none may read Current, and none is Missing (the evidence exists).
    expect(evidenceChipStateFromVerificationState("unverified")).toBe("review-required");
    expect(evidenceChipStateFromVerificationState("contested")).toBe("review-required");
    expect(evidenceChipStateFromVerificationState("suppressed")).toBe("review-required");
  });
});
