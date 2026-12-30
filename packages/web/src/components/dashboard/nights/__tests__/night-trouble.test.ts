import { describe, expect, it } from "vitest";
import { ApiError } from "../../../../api/client.js";
import { notClosedWords, notReadWords, notSavedWords, notSeenWords, troubleOf } from "../night-trouble.js";

describe("why a press on a night did not come through", () => {
  it.each([
    [new Error("the line dropped"), "no-answer"], [new ApiError(0, "", "NETWORK_ERROR"), "no-answer"], [new ApiError(408, "", ""), "no-answer"], [new ApiError(502, "", ""), "no-answer"],
    [new ApiError(401, "", "UNAUTHORIZED"), "signed-out"], [new ApiError(403, "", "FORBIDDEN"), "not-allowed"], [new ApiError(429, "", ""), "too-many"],
    [new ApiError(409, "", "NIGHT_CHANGED"), "changed"], [new ApiError(409, "", "NIGHT_NOT_CLOSED"), "not-closed"], [new ApiError(400, "", "VALIDATION_ERROR"), "refused"],
  ] as const)("%#", (error, trouble) => { expect(troubleOf(error)).toBe(trouble); });

  it("says of every refusal that nothing was saved and where what was typed is, and of a lost answer that nobody can tell", () => {
    for (const trouble of ["signed-out", "not-allowed", "too-many", "refused", "changed", "not-closed"] as const) {
      expect(notSavedWords(trouble)).toMatch(/nothing was saved\. What you typed is still here/iu);
      expect(notSavedWords(trouble, true)).toMatch(/nothing was saved\. What you typed is kept on the Nights page/iu);
    }
    expect(notSavedWords("no-answer")).toBe("No answer came, so nobody can tell whether this was saved. What you typed is still here.");
    expect([notSeenWords(), notSeenWords(true)]).toEqual([
      "No answer came, and the night does not show what you chose. It is still here: press again.",
      "No answer came, and the night does not show what you chose. It is kept on the Nights page: press again.",
    ]);
  });

  it("gives the venue's own sentence for a close it refused, and its own words where there is none", () => {
    expect(notClosedWords("refused", "That night is too long ago to write on.")).toBe("That night is too long ago to write on.");
    expect(notClosedWords("refused", null)).toBe("The venue did not take this, so the night was not closed.");
    expect(notClosedWords("no-answer", null)).toBe("No answer came, so nobody can tell whether the night was closed.");
  });

  it("names what could not be read", () => {
    expect([notReadWords("no-answer", "This night"), notReadWords("signed-out", "The nights")]).toEqual([
      "This night could not be read.", "Your sign-in has run out, so the nights could not be read. Sign in again.",
    ]);
  });
});
