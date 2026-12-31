import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NUMBERS_TOLD_CHANGED, NUMBER_DEPARTMENTS_MAX, type NumbersToldStanding } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { forgetAllDeskWords, unsavedWordsNamed } from "../../desk-words.js";
import { NumbersToldSettings } from "../NumbersToldSettings.js";

// ---------------------------------------------------------------------------
// Who is told the guest numbers, in Venue settings (T-1160): the venue writes
// its own names, reads what they come to before it saves, and never loses one
// half written; a colleague's newer list is not written over unseen.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({ mocks: { get: vi.fn(), save: vi.fn() } }));
vi.mock("../../../../api/numbers-seen.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/numbers-seen.js")>(),
  getNumbersTold: mocks.get,
  saveNumbersTold: mocks.save,
}));

const VENUE = "00000000-0000-4000-8000-000000000100";
const NONE: NumbersToldStanding = { rule: null, revision: 0, changedBy: null, changedAt: null };
const standing = (departments: readonly string[] | null, revision: number, changedBy = "Fiona Muir"): NumbersToldStanding =>
  ({ rule: departments === null ? null : { departments: [...departments] }, revision, changedBy, changedAt: "2026-12-12T09:30:00.000Z" });
const FOUR = ["Kitchen", "Bar", "Front of house", "Cleaning"];

const button = (name: string): HTMLElement => screen.getByRole("button", { name });
const named = (press: string): string => `${press}: Who is told the numbers`;
const box = (at: number): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(`Department ${String(at)}`);
const boxes = (): readonly string[] => screen.queryAllByRole<HTMLInputElement>("textbox").map((one) => one.value);
const type = (at: number, value: string): void => { fireEvent.change(box(at), { target: { value } }); };
const said = (): string | null => screen.queryByRole("status")?.textContent ?? null;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(NONE);
  useAuthStore.setState({ user: { id: "u1", email: "fiona@venue.test", role: "admin", platformRole: "none", venueId: VENUE, name: "Fiona Muir" } });
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  useAuthStore.setState({ user: null });
  window.history.replaceState(null, "", "/");
});

describe("NumbersToldSettings", () => {
  it("names nobody until the venue does, and says what the names come to before they are saved", async () => {
    mocks.save.mockResolvedValue(standing(["Kitchen", "Front of house"], 1));
    render(<NumbersToldSettings venueId={VENUE} canSet />);
    expect(await screen.findByText("No department is named. Only the floor is asked.")).toBeDefined();
    fireEvent.click(button(named("Name them")));
    expect(boxes()).toEqual([""]);
    expect(document.activeElement).toBe(box(1));
    expect(screen.getByText("Write a name. Each event with guest numbers will then ask about that department.")).toBeDefined();

    type(1, "Kitchen");
    fireEvent.click(button("Add another"));
    // The keyboard is in the new field, and nothing is lost of the first.
    expect(document.activeElement).toBe(box(2));
    type(2, "  Front  of house ");
    expect(screen.getByText("Each event with guest numbers will ask about Kitchen and Front of house.")).toBeDefined();
    fireEvent.click(button(named("Save the list")));
    expect(mocks.save).toHaveBeenCalledWith(VENUE, { rule: { departments: ["Kitchen", "Front of house"] }, seen: 0 });
    expect(await screen.findByText("Told the numbers: Kitchen and Front of house.")).toBeDefined();
    expect(screen.getByText("Set by Fiona Muir, 12 Dec 2026")).toBeDefined();
    expect(document.activeElement).toBe(button(named("Change the list")));
  });

  it("takes one off, keeps the keyboard in the list, and says that what was written down stays", async () => {
    mocks.get.mockResolvedValue(standing(FOUR, 1));
    mocks.save.mockResolvedValue(standing(["Kitchen", "Front of house", "Cleaning"], 2));
    render(<NumbersToldSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: named("Change the list") }));
    expect(boxes()).toEqual(FOUR);
    fireEvent.click(button("Take off: Bar"));
    expect(boxes()).toEqual(["Kitchen", "Front of house", "Cleaning"]);
    expect(document.activeElement).toBe(box(2));
    expect(screen.getByText("Each event with guest numbers will ask about Kitchen, Front of house and Cleaning. What was written down about Bar stays on record.")).toBeDefined();
    fireEvent.click(button(named("Save the list")));
    await waitFor(() => { expect(mocks.save).toHaveBeenCalledWith(VENUE, { rule: { departments: ["Kitchen", "Front of house", "Cleaning"] }, seen: 1 }); });
  });

  it("takes the last one off the end with the keyboard still in the list, and holds as many as it says", async () => {
    mocks.get.mockResolvedValue(standing(Array.from({ length: NUMBER_DEPARTMENTS_MAX - 1 }, (_, at) => `Department no. ${String(at)}`), 1));
    render(<NumbersToldSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: named("Change the list") }));
    fireEvent.click(button("Add another"));
    expect(boxes()).toHaveLength(NUMBER_DEPARTMENTS_MAX);
    expect(screen.queryByRole("button", { name: "Add another" })).toBeNull();
    expect(screen.getByText("That is as many as the list holds.")).toBeDefined();
    fireEvent.click(button(`Take off: Department ${String(NUMBER_DEPARTMENTS_MAX)}`));
    expect(document.activeElement).toBe(box(NUMBER_DEPARTMENTS_MAX - 1));
  });

  it("sends nothing with a mistake in it, says each one at its field, and goes to the first", async () => {
    render(<NumbersToldSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: named("Name them") }));
    fireEvent.click(button(named("Save the list")));
    expect(mocks.save).not.toHaveBeenCalled();
    const readOut = (at: number): string => (box(at).getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");
    expect(readOut(1)).toMatch(/ Write at least one name, or press Cancel\.$/u);
    expect(document.activeElement).toBe(box(1));
    type(1, "Bar");
    fireEvent.click(button("Add another"));
    type(2, " bar");
    fireEvent.click(button(named("Save the list")));
    expect(mocks.save).not.toHaveBeenCalled();
    expect([box(1).getAttribute("aria-invalid"), box(2).getAttribute("aria-invalid")]).toEqual(["false", "true"]);
    expect(readOut(2)).toMatch(/ bar is there twice\.$/u);
    expect(document.activeElement).toBe(box(2));
    // A field left empty is nobody, and no mistake.
    type(2, "");
    mocks.save.mockResolvedValue(standing(["Bar"], 1));
    fireEvent.click(button(named("Save the list")));
    await waitFor(() => { expect(mocks.save).toHaveBeenCalledWith(VENUE, { rule: { departments: ["Bar"] }, seen: 0 }); });
  });

  it("asks before it takes them all off, and says what stays", async () => {
    mocks.get.mockResolvedValue(standing(FOUR, 4));
    mocks.save.mockResolvedValue(standing(null, 5));
    render(<NumbersToldSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: named("Take them all off") }));
    expect(screen.getByText("From now on only the floor is asked. What was written down about each department stays on record.")).toBeDefined();
    fireEvent.click(button("Keep the list"));
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(button(named("Take them all off")));
    fireEvent.click(button(named("Take them all off")));
    expect(mocks.save).toHaveBeenCalledWith(VENUE, { rule: null, seen: 4 });
    expect(await screen.findByText("Taken off by Fiona Muir, 12 Dec 2026")).toBeDefined();
  });

  it("keeps a name typed before they took them all off themselves, and does not call that somebody else's change", async () => {
    mocks.get.mockResolvedValue(standing(["Kitchen"], 1));
    mocks.save.mockResolvedValueOnce(standing(null, 2)).mockResolvedValueOnce(standing(["Kitchen", "Bar"], 3));
    render(<NumbersToldSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: named("Change the list") }));
    fireEvent.click(button("Add another"));
    type(2, "Bar");
    fireEvent.keyDown(box(2), { key: "Escape" });
    fireEvent.click(button(named("Take them all off")));
    fireEvent.click(button(named("Take them all off")));
    fireEvent.click(await screen.findByRole("button", { name: named("Name them") }));
    expect(boxes()).toEqual(["Kitchen", "Bar"]);
    expect(said()).toBeNull();
    fireEvent.click(button(named("Save the list")));
    await waitFor(() => { expect(mocks.save).toHaveBeenLastCalledWith(VENUE, { rule: { departments: ["Kitchen", "Bar"] }, seen: 2 }); });
  });

  it("still says that it was somebody else, where a colleague had changed the list before they took it off", async () => {
    const desk = render(<NumbersToldSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: named("Name them") }));
    type(1, "Bar");
    desk.unmount();
    mocks.get.mockResolvedValue(standing(["Cellar"], 1, "Struan Kerr"));
    mocks.save.mockResolvedValueOnce(standing(null, 2));
    render(<NumbersToldSettings venueId={VENUE} canSet />);
    await waitFor(() => { expect(boxes()).toEqual(["Bar"]); });
    fireEvent.keyDown(box(1), { key: "Escape" });
    fireEvent.click(button(named("Take them all off")));
    fireEvent.click(button(named("Take them all off")));
    fireEvent.click(await screen.findByRole("button", { name: named("Name them") }));
    expect(boxes()).toEqual(["Bar"]);
    expect(said()).toMatch(/^Somebody changed the list since you opened it\./u);
  });

  it("shows a colleague's newer list beside what was typed, and saves over it only when asked again", async () => {
    mocks.save.mockRejectedValueOnce(new ApiError(409, "The list was changed", NUMBERS_TOLD_CHANGED, standing(["Kitchen", "Cellar"], 2, "Struan Kerr")))
      .mockResolvedValueOnce(standing(["Kitchen"], 3));
    render(<NumbersToldSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: named("Name them") }));
    type(1, "Kitchen");
    fireEvent.click(button(named("Save the list")));
    await waitFor(() => { expect(said()).toMatch(/^Somebody changed the list since you opened it\./u); });
    expect(screen.getByText("Told the numbers: Kitchen and Cellar.")).toBeDefined();
    expect(screen.getByText("Each event with guest numbers will ask about Kitchen. What was written down about Cellar stays on record.")).toBeDefined();
    fireEvent.click(button(named("Save the list")));
    expect(mocks.save).toHaveBeenLastCalledWith(VENUE, { rule: { departments: ["Kitchen"] }, seen: 2 });
  });

  it("keeps the names while another desk is open, names them at Sign Out, and lets them go with Cancel", async () => {
    const desk = render(<NumbersToldSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: named("Name them") }));
    expect(unsavedWordsNamed("u1")).toEqual([]);
    type(1, "Kitchen");
    desk.unmount();
    expect(unsavedWordsNamed("u1")).toEqual(["the list of who is told the guest numbers"]);
    render(<NumbersToldSettings venueId={VENUE} canSet />);
    await waitFor(() => { expect(boxes()).toEqual(["Kitchen"]); });
    fireEvent.keyDown(box(1), { key: "Escape" });
    expect(said()).toBe("What you typed is not saved. It is still here when you open the list again.");
    fireEvent.click(button(named("Name them")));
    fireEvent.click(button("Cancel"));
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("says that a colleague changed the list while names waited, keeps them, and shows them to nobody else", async () => {
    const desk = render(<NumbersToldSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: named("Name them") }));
    type(1, "Kitchen");
    desk.unmount();
    mocks.get.mockResolvedValue(standing(["Cellar"], 1, "Struan Kerr"));
    const back = render(<NumbersToldSettings venueId={VENUE} canSet />);
    await waitFor(() => { expect(boxes()).toEqual(["Kitchen"]); });
    expect(said()).toMatch(/^Somebody changed the list since you opened it\./u);
    expect(screen.getByText("Told the numbers: Cellar.")).toBeDefined();
    back.unmount();

    useAuthStore.setState({ user: { id: "u2", email: "struan@venue.test", role: "manager", platformRole: "none", venueId: VENUE, name: "Struan Kerr" } });
    render(<NumbersToldSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: named("Change the list") }));
    expect(boxes()).toEqual(["Cellar"]);
    expect(said()).toBeNull();
  });

  it("shows the list to whoever does not name them, with no press, and says who does", async () => {
    mocks.get.mockResolvedValue(standing(FOUR, 1));
    render(<NumbersToldSettings venueId={VENUE} canSet={false} />);
    expect(await screen.findByText("Told the numbers: Kitchen, Bar, Front of house and Cleaning.")).toBeDefined();
    expect(screen.getByText("The venue’s administrators and managers name the departments.")).toBeDefined();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("says that nothing was saved when the API refuses, and that nobody can tell when no answer comes", async () => {
    mocks.save.mockRejectedValueOnce(new ApiError(403, "Insufficient permissions", "FORBIDDEN")).mockRejectedValue(new TypeError("Failed to fetch"));
    render(<NumbersToldSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: named("Name them") }));
    type(1, "Kitchen");
    fireEvent.click(button(named("Save the list")));
    await waitFor(() => { expect(said()).toBe("The venue’s administrators and managers name the departments. Nothing has changed."); });
    mocks.get.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(button(named("Save the list")));
    await waitFor(() => { expect(said()).toMatch(/^Nobody can tell yet whether that was saved: no answer came, and the list could not be read again\./u); });
    fireEvent.click(button(named("Save the list")));
    await waitFor(() => { expect(said()).toMatch(/^That was not saved, and the list is as it was\./u); });
    expect(boxes()).toEqual(["Kitchen"]);
  });
});
