import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { forgetUnsentWords } from "../../../../lib/unsent-words.js";
import { dinner, SATURDAY, TWENTY_TO_ONE } from "../../../../test/night-board.js";
import { nightWith } from "../../../../test/quiet-nights.js";
import { newDraft, type ThingDraft } from "../night-drafts.js";
import { useNightForms } from "../use-night-forms.js";

const NIGHT = nightWith(SATURDAY, { rooms: [dinner()] });

afterEach(() => {
  cleanup();
  forgetUnsentWords();
});

describe("the forms of a night", () => {
  it("keep what was typed after one set out, and let go of it once that has gone too", () => {
    const { result } = renderHook(() => useNightForms("elaine", "place"));
    const typed = (words: string): ThingDraft => {
      act(() => { result.current.amend("damage", (draft) => ({ ...draft, words })); });
      const draft = result.current.now("damage");
      if (draft === undefined) throw new Error("No form in this case.");
      return draft;
    };
    act(() => { result.current.toggle("damage", () => newDraft("damage", NIGHT, TWENTY_TO_ONE)); });
    const first = typed("a gilt chair");
    const second = typed("a gilt chair, one leg");
    act(() => { result.current.sent("damage", first); });
    expect([result.current.now("damage")?.words, result.current.drafts.open]).toEqual(["a gilt chair, one leg", "damage"]);
    const left = result.current.now("damage");
    expect(left?.itemId).toBe(second.itemId);
    act(() => { if (left !== undefined) result.current.sent("damage", left); });
    expect([result.current.now("damage"), result.current.drafts.open]).toEqual([undefined, null]);
  });
});
