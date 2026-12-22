import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { letPageGo } from "../page-leave.js";
import { forgetUnsentWords, unsentWords, wordsStillUnsent } from "../unsent-words.js";

// Words typed and not yet sent stay with the person and the place they were
// typed in, and leave only once they were sent.

const elaine: AuthUser = {
  id: "00000000-0000-4000-8000-0000000000ff", name: "Elaine", email: "elaine@example.test", role: "hallkeeper", platformRole: "none", venueId: null,
};
const FIONA = "00000000-0000-4000-8000-0000000000f1";
const notes = unsentWords<string>((words) => words.trim() !== "");

function reloadIsAsked(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => { forgetUnsentWords(); useAuthStore.getState().setUser(elaine); });
afterEach(() => { forgetUnsentWords(); letPageGo(false); useAuthStore.getState().setUser(null); });

describe("words kept where they were typed", () => {
  it("hands them back to the same person in the same place, and to nobody else", () => {
    notes.change(elaine.id, "slot/floor", () => "Keep door 3 shut.");
    expect(notes.recall(elaine.id, "slot/floor")).toBe("Keep door 3 shut.");
    expect(notes.recall(elaine.id, "slot/client")).toBeNull();
    expect(notes.recall(FIONA, "slot/floor")).toBeNull();
    notes.change(elaine.id, "slot/floor", () => null);
    expect(notes.recall(elaine.id, "slot/floor")).toBeNull();
  });

  it("has the browser ask before a reload while the person signed in has words here, and only then", () => {
    expect(reloadIsAsked()).toBe(false);
    notes.change(elaine.id, "slot/floor", () => "  ");
    expect(reloadIsAsked()).toBe(false);
    notes.change(elaine.id, "slot/floor", () => "Keep door 3 shut.");
    expect(reloadIsAsked()).toBe(true);
    // Another person's words are not theirs to be asked about.
    useAuthStore.getState().setUser({ ...elaine, id: FIONA });
    expect(reloadIsAsked()).toBe(false);
    useAuthStore.getState().setUser(null);
    expect(reloadIsAsked()).toBe(false);
    useAuthStore.getState().setUser(elaine);
    letPageGo(true);
    expect(reloadIsAsked()).toBe(false);
    letPageGo(false);
    notes.change(elaine.id, "slot/floor", () => null);
    expect(reloadIsAsked()).toBe(false);
  });
});

describe("what is still unsent once a send has landed", () => {
  it.each([
    ["the same words", "Doors at six.", "Doors at six.", ""],
    ["the same words with spaces round them", "  Doors at six. \n", "Doors at six.", ""],
    ["words typed after them", "Doors at six.\nChairs out by five.", "Doors at six.", "Chairs out by five."],
    ["other words that begin alike", "Yesterday was fine.", "Yes", "Yesterday was fine."],
    ["other words", "Doors at seven.", "Doors at six.", "Doors at seven."],
  ])("%s", (_name, current, sent, left) => {
    expect(wordsStillUnsent(current, sent)).toBe(left);
  });
});
