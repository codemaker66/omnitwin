import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "../../../stores/auth-store.js";
import { tellDeskOnScreen, useLeftSave } from "../left-save.js";
import type { RotaEnd } from "../rota/rota-unsaved.js";

// ---------------------------------------------------------------------------
// A desk that has gone tells the one on screen that its save has ended. It is
// heard once, by the same person at the same venue, for as long as the desk is
// on screen; each desk's own tests show what it then does.
// ---------------------------------------------------------------------------

const END: RotaEnd = { form: "staff", saved: null };
const ELAINE = { person: "u1", venueId: "v1" };
const signIn = (person: string): void => {
  useAuthStore.getState().setUser({ id: person, name: "Elaine MacGregor", email: `${person}@example.test`, role: "admin", platformRole: "none", venueId: "v1" });
};

beforeEach(() => { signIn("u1"); });
afterEach(() => { cleanup(); useAuthStore.getState().setUser(null); });

describe("a save that ends after its desk was left", () => {
  it("is told once to the desk on screen, whose answer says whether the person was told there", () => {
    const heard = vi.fn((_end: RotaEnd) => true);
    renderHook(() => { useLeftSave("rota", "v1", heard); });
    expect(tellDeskOnScreen("rota", ELAINE, END)).toBe(true);
    expect(heard.mock.calls).toEqual([[END]]);
    heard.mockReturnValue(false);
    expect(tellDeskOnScreen("rota", ELAINE, END)).toBe(false);
  });

  it("is not told for another person or another venue, or to another desk", () => {
    const rota = vi.fn(() => true);
    const staff = vi.fn(() => true);
    renderHook(() => { useLeftSave("rota", "v1", rota); useLeftSave("staff", "v1", staff); });
    expect(tellDeskOnScreen("rota", { person: "u2", venueId: "v1" }, END)).toBe(false);
    expect(tellDeskOnScreen("rota", { person: "u1", venueId: "v2" }, END)).toBe(false);
    expect(rota).not.toHaveBeenCalled();
    // The next person signed in at the same desk hears nothing of the one before.
    act(() => { signIn("u2"); });
    expect(tellDeskOnScreen("rota", ELAINE, END)).toBe(false);
    expect(rota).not.toHaveBeenCalled();
    expect(tellDeskOnScreen("rota", { person: "u2", venueId: "v1" }, END)).toBe(true);
    expect(staff).not.toHaveBeenCalled();
  });

  it("is heard as the desk now stands, and not at all once that has gone too", () => {
    const first = vi.fn(() => true);
    const second = vi.fn(() => true);
    const shown = renderHook(({ heard }) => { useLeftSave("rota", "v1", heard); }, { initialProps: { heard: first } });
    shown.rerender({ heard: second });
    tellDeskOnScreen("rota", ELAINE, END);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    shown.unmount();
    expect(tellDeskOnScreen("rota", ELAINE, END)).toBe(false);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
