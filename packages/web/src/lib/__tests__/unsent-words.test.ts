import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { letPageGo } from "../page-leave.js";
import { forgetUnsentWords, unsentWords, unsentWordsNamed } from "../unsent-words.js";

// Words typed and not yet sent stay with the person and the place they were
// typed in, and leave only once they were sent.

const elaine: AuthUser = {
  id: "00000000-0000-4000-8000-0000000000ff", name: "Elaine", email: "elaine@example.test", role: "hallkeeper", platformRole: "none", venueId: null,
};
const FIONA = "00000000-0000-4000-8000-0000000000f1";
const notes = unsentWords<string>((words) => words.trim() === "" ? 0 : 1, (count) => count === 1 ? "a note" : `${String(count)} notes`);
const asks = unsentWords<readonly string[]>((lines) => lines.length, (count) => count === 1 ? "a line" : `${String(count)} lines`);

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

  it("has the browser ask too while the person's access is checked, or could not be", () => {
    notes.change(elaine.id, "slot/floor", () => "Keep door 3 shut.");
    for (const accessStatus of ["checking", "error"] as const) {
      useAuthStore.setState({ user: null, accessStatus });
      expect(reloadIsAsked(), accessStatus).toBe(true);
    }
    forgetUnsentWords();
    expect(reloadIsAsked()).toBe(false);
  });

  it("has it ask with nobody signed in too for words whose person can still have them back here, but not over a sign-out", () => {
    const sheet = unsentWords<string>(() => 1, () => "a sheet", { signedOutToo: true });
    sheet.change(elaine.id, "layout", () => "Door 3");
    useAuthStore.getState().setUser(null);
    expect(reloadIsAsked()).toBe(true);
    letPageGo(true);
    expect(reloadIsAsked()).toBe(false);
    letPageGo(false);
    // Somebody else at the screen is not asked about them.
    useAuthStore.getState().setUser({ ...elaine, id: FIONA });
    expect(reloadIsAsked()).toBe(false);
    useAuthStore.getState().setUser(null);
    sheet.change(elaine.id, "layout", () => null);
    notes.change(elaine.id, "slot/floor", () => "Keep door 3 shut.");
    expect(reloadIsAsked()).toBe(false);
  });

  it("names what a person has not sent, and forgets only theirs", () => {
    expect(unsentWordsNamed(elaine.id)).toEqual([]);
    notes.change(elaine.id, "slot/floor", () => "Keep door 3 shut.");
    notes.change(elaine.id, "slot/client", () => "  ");
    asks.change(elaine.id, "event", () => ["Chairs", "Tables"]);
    notes.change(FIONA, "slot/floor", () => "Hers.");
    expect(unsentWordsNamed(elaine.id)).toEqual(["a note", "2 lines"]);
    forgetUnsentWords(elaine.id);
    expect(unsentWordsNamed(elaine.id)).toEqual([]);
    expect(notes.recall(FIONA, "slot/floor")).toBe("Hers.");
  });
});
