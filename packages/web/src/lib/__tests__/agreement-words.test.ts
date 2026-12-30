import { ACCEPTED_BY_HAND_WAYS, SIGNED_BY_HAND_WAYS } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { acceptedByHandWords, signedByHandWords } from "../agreement-words.js";

describe("how an agreement was signed and a proposal accepted, away from the link", () => {
  it("has words for every way there is, and shows no way it does not know by its code", () => {
    expect(SIGNED_BY_HAND_WAYS.map(signedByHandWords)).toEqual(["on paper", "by email", "by phone"]);
    expect(ACCEPTED_BY_HAND_WAYS.map(acceptedByHandWords)).toEqual(["by phone", "by email", "on paper", "in person"]);
    for (const unknown of ["by_drone", "", null, undefined]) {
      expect(signedByHandWords(unknown)).toBeNull();
      expect(acceptedByHandWords(unknown)).toBeNull();
    }
  });
});
