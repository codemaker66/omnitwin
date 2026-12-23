import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emptyAccessibilityRequirements, emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { layoutStandIn, type LayoutStandIn } from "../../../test/event-details-layout.js";

// T-1029: a contact, a door, a time or a whole section went from the sheet in
// one press with everything in it, and the only way back was to close the sheet
// and lose the rest of what was typed.

const { getConfigMock, patchMock } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));

const at = (hour: number): string => `2026-06-15T${String(hour).padStart(2, "0")}:00:00.000Z`;
const HELD: Partial<EventInstructions> = {
  specialInstructions: "Old text",
  dayOfContact: { name: "Sarah Reid", role: "Planner", phone: "0141 496 0000", email: "" },
  phaseDeadlines: [{ phase: "furniture", deadline: at(9), reason: "Tables first" }, { phase: "dress", deadline: at(12), reason: "" }],
  accessibility: { ...emptyAccessibilityRequirements(), wheelchairSpaces: 2 },
  dietary: { ...emptyDietarySummary(), vegan: 4, otherAllergies: "One guest: shellfish." },
  doorSchedule: { entries: [
    { label: "Front door", events: [{ at: at(8), kind: "open", note: "Caterers" }, { at: at(18), kind: "lock", note: "" }] },
    { label: "Side door", events: [] },
  ] },
  protectedPremises: { responsiblePerson: "The Trades House" },
};

let layout: LayoutStandIn;
// The page's clock: each press comes a second after the one before, but for the second of a double press.
let clock = 0;
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  layout = layoutStandIn(HELD);
  getConfigMock.mockReset().mockImplementation(() => layout.read());
  patchMock.mockReset().mockImplementation((...save: Parameters<LayoutStandIn["lands"]>) => layout.lands(...save));
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const press = (name: string, after = 1000): void => {
  clock += after;
  fireEvent.click(screen.getByRole("button", { name }));
};
const save = (): void => { fireEvent.click(within(footer()).getByRole("button", { name: "Save" })); };
const saved = async (): Promise<void> => { await within(footer()).findByText(/^Saved at /u); };
const unchanged = (): boolean => within(footer()).queryByText("No unsaved changes") !== null;
const undos = (): readonly string[] => screen.queryAllByRole("button", { name: /^Undo/u }).map((one) => document.getElementById(one.getAttribute("aria-labelledby")?.split(" ")[1] ?? "")?.textContent ?? "");
const type = (words: string): void => { fireEvent.change(screen.getByRole("textbox", { name: "Special instructions" }), { target: { value: words } }); };

async function openSheet(): Promise<{ readonly reopen: () => Promise<void> }> {
  const onClose = vi.fn();
  const { rerender } = render(<EventDetailsPanel open onClose={onClose} />);
  await screen.findByDisplayValue("Old text");
  return {
    reopen: async () => {
      rerender(<EventDetailsPanel open={false} onClose={onClose} />);
      rerender(<EventDetailsPanel open onClose={onClose} />);
      await screen.findByDisplayValue("Old text");
    },
  };
}

const EVERY: readonly (readonly [press: string, says: string, backOn: string])[] = [
  ["Remove contact", "Day-of contact removed.", "Day-of contact"],
  ["Remove accessibility block", "Accessibility removed.", "Accessibility"],
  ["Remove dietary block", "Dietary removed.", "Dietary"],
  ["Remove door schedule", "Door schedule removed.", "Door schedule"],
  ["Remove Martyn's Law block", "Martyn's Law readiness removed.", "Martyn's Law readiness"],
  ["Remove Deadline 1", "Deadline removed.", "Remove Deadline 1"],
  ["Remove Door 1, Front door", "Door removed: Front door.", "Remove Door 1, Front door"],
  ["Remove Door 1, Front door, time 2", "Time removed from Front door.", "Remove Door 1, Front door, time 2"],
];

describe("what was taken off the event details", () => {
  it.each(EVERY)("%s: is said where it stood, and Undo puts back exactly what was there", async (button, says, backOn) => {
    await openSheet();
    expect(unchanged()).toBe(true);
    press(button);
    expect(unchanged()).toBe(false);
    expect(undos()).toEqual([says]);
    // The button pressed has gone: the keyboard is on the way back, whose name says what went.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: `Undo ${says}` }));

    press(`Undo ${says}`);
    expect(undos()).toEqual([]);
    expect(unchanged()).toBe(true);
    const on = document.activeElement;
    expect(on?.getAttribute("aria-label") ?? on?.textContent).toBe(backOn);
  });

  it("stays off after a double press, whose second press lands on Undo; and stays back after a double press on Undo", async () => {
    await openSheet();
    press("Remove Door 1, Front door");
    press("Undo Door removed: Front door.", 120);
    expect(undos()).toEqual(["Door removed: Front door."]);
    press("Undo Door removed: Front door.", 500);
    expect(undos()).toEqual([]);
    press("Remove Door 1, Front door", 120);
    expect(undos()).toEqual([]);
    expect(unchanged()).toBe(true);
    press("Remove Door 1, Front door", 500);
    expect(undos()).toEqual(["Door removed: Front door."]);
  });

  it("takes a press on anything else for a press of its own, however soon it comes after an Undo", async () => {
    await openSheet();
    press("Remove Door 1, Front door");
    press("Undo Door removed: Front door.");
    press("Remove contact", 120);
    expect(undos()).toEqual(["Day-of contact removed."]);
    press("Undo Day-of contact removed.");
    press("Remove Door 2, Side door", 120);
    expect(undos()).toEqual(["Door removed: Side door."]);
  });

  it("keeps all of what came back after a double press on Undo, whose second press lands on a part of it", async () => {
    await openSheet();
    press("Remove door schedule");
    press("Undo Door schedule removed.");
    press("Remove Door 1, Front door", 120);
    expect(undos()).toEqual([]);
    press("Remove Door 1, Front door");
    press("Undo Door removed: Front door.");
    press("Remove Door 1, Front door, time 1", 120);
    expect(undos()).toEqual([]);
    expect(unchanged()).toBe(true);
  });

  it("ticks and unticks nothing after a double press on Undo, whose second press lands on a box of what came back", async () => {
    await openSheet();
    const loop = (): HTMLInputElement => screen.getByRole<HTMLInputElement>("checkbox", { name: "Hearing loop required" });
    const pressTheBox = (after: number): void => { clock += after; fireEvent.click(loop()); };
    press("Remove accessibility block");
    press("Undo Accessibility removed.");
    pressTheBox(120);
    expect(loop().checked).toBe(false);
    expect(unchanged()).toBe(true);
    pressTheBox(500);
    expect(loop().checked).toBe(true);
    expect(unchanged()).toBe(false);

    // A box of another section is not what came back: it takes the press.
    press("Remove dietary block");
    press("Undo Dietary removed.");
    pressTheBox(120);
    expect(loop().checked).toBe(false);
  });

  it("leaves the keyboard on its section when a save lands and takes the Undo it was on", async () => {
    await openSheet();
    press("Remove Door 1, Front door");
    save();
    await saved();
    expect(undos()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Door schedule" }));
  });

  it("leaves the keyboard on the Undo of what went while the save was on its way", async () => {
    await openSheet();
    let answer: () => void = () => undefined;
    patchMock.mockImplementationOnce(async (...sent: Parameters<LayoutStandIn["lands"]>) => {
      await new Promise<void>((resolve) => { answer = resolve; });
      return layout.lands(...sent);
    });
    press("Remove Door 1, Front door");
    save();
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    press("Remove Door 1, Side door");
    await act(async () => { answer(); await Promise.resolve(); });
    await within(footer()).findByText("Unsaved changes");
    expect(undos()).toEqual(["Door removed: Side door."]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Undo Door removed: Side door." }));
  });

  it("goes for good when a save lands, and no Undo offers what is saved as gone", async () => {
    await openSheet();
    press("Remove Door 1, Front door");
    press("Remove contact");
    save();
    await saved();
    expect(layout.details().doorSchedule?.entries.map(({ label }) => label)).toEqual(["Side door"]);
    expect(layout.details().dayOfContact).toBeNull();
    expect(undos()).toEqual([]);
  });

  it("can still be put back after a save that did not land", async () => {
    await openSheet();
    patchMock.mockImplementationOnce(() => Promise.reject(new Error("Not now")));
    press("Remove contact");
    save();
    await within(footer()).findByRole("alert");
    expect(undos()).toEqual(["Day-of contact removed."]);
    press("Undo Day-of contact removed.");
    expect(screen.getByLabelText("Phone")).toHaveProperty("value", "0141 496 0000");
  });

  it("can be put back where it went while a save was on its way: that save did not carry it off", async () => {
    await openSheet();
    let answer: () => void = () => undefined;
    patchMock.mockImplementationOnce(async (...sent: Parameters<LayoutStandIn["lands"]>) => {
      await new Promise<void>((resolve) => { answer = resolve; });
      return layout.lands(...sent);
    });
    press("Remove contact");
    save();
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    press("Remove dietary block");
    await act(async () => { answer(); await Promise.resolve(); });
    await waitFor(() => { expect(undos()).toEqual(["Dietary removed."]); });
    press("Undo Dietary removed.");
    expect(screen.getByLabelText("Vegan")).toHaveProperty("value", "4");
    save();
    await saved();
    expect(layout.details()).toMatchObject({ dayOfContact: null, dietary: HELD.dietary });
  });

  it("goes back beside what was typed since", async () => {
    await openSheet();
    press("Remove Deadline 1");
    type("New text");
    fireEvent.change(screen.getByLabelText("Deadline 1, reason"), { target: { value: "Florist" } });
    press("Undo Deadline removed.");
    expect(screen.getByLabelText("Deadline 1, reason")).toHaveProperty("value", "Tables first");
    expect(screen.getByLabelText("Deadline 2, reason")).toHaveProperty("value", "Florist");
    save();
    await saved();
    expect(layout.details()).toMatchObject({ specialInstructions: "New text", phaseDeadlines: [HELD.phaseDeadlines?.[0], { ...HELD.phaseDeadlines?.[1], reason: "Florist" }] });
  });

  it.each([
    ["Remove contact", "Undo Day-of contact removed."],
    ["Remove Door 1, Front door", "Undo Door removed: Front door."],
    ["Remove Door 1, Front door, time 1", "Undo Time removed from Front door."],
    ["Remove dietary block", "Undo Dietary removed."],
  ])("%s, put back and then saved: the layout holds it as it did, beside what else was typed", async (button, undo) => {
    await openSheet();
    press(button);
    press(undo);
    type("New text");
    save();
    await saved();
    expect(layout.details()).toEqual({ ...emptyEventInstructions(), ...HELD, specialInstructions: "New text" });
  });

  it("is no change of this person's once it is put back: what a colleague saved there meanwhile stays", async () => {
    await openSheet();
    press("Remove contact");
    press("Remove Door 1, Front door");
    const theirs: Partial<EventInstructions> = {
      dayOfContact: { name: "Sarah Reid", role: "Planner", phone: "0141 496 0111", email: "" },
      doorSchedule: { entries: [{ label: "Service door", events: [] }] },
    };
    layout.colleague(theirs);
    press("Undo Door removed: Front door.");
    press("Undo Day-of contact removed.");
    type("New text");
    save();
    await saved();
    expect(layout.details()).toMatchObject({ ...theirs, specialInstructions: "New text" });
  });

  it("asks, and writes over nothing, where it was put back and then changed after a colleague had saved there", async () => {
    await openSheet();
    press("Remove Door 1, Front door");
    layout.colleague({ doorSchedule: { entries: [{ label: "Service door", events: [] }] } });
    press("Undo Door removed: Front door.");
    fireEvent.change(screen.getByLabelText("Door 1, Front door, time 1, note"), { target: { value: "Florist" } });
    save();
    await within(footer()).findByRole("button", { name: "Use what is saved" });
    expect(layout.details().doorSchedule?.entries.map(({ label }) => label)).toEqual(["Service door"]);
  });

  // Where the lost save never arrived there is nothing left to write once all is put back: nothing is sent, or called saved.
  it.each([["storedButLost", 2, /Saved at /u], ["neverArrives", 1, /No unsaved changes/u]] as const)("is on the layout when it is put back after a save with no answer, which %s", async (how, sends, says) => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    await openSheet();
    press("Remove contact");
    press("Remove Door 1, Front door");
    patchMock.mockImplementationOnce((...sent: Parameters<LayoutStandIn["lands"]>) => layout[how](...sent));
    save();
    await within(footer()).findByRole("alert");
    expect(layout.details().dayOfContact === null).toBe(how === "storedButLost");
    press("Undo Day-of contact removed.");
    press("Undo Door removed: Front door.");
    save();
    await act(async () => { await vi.advanceTimersByTimeAsync(12_500); });
    await waitFor(() => { expect(footer().textContent).toMatch(says); });
    expect(patchMock).toHaveBeenCalledTimes(sends);
    expect(layout.details()).toMatchObject({ dayOfContact: HELD.dayOfContact, doorSchedule: HELD.doorSchedule });
  });

  it("comes back one press at a time, the last first", async () => {
    await openSheet();
    press("Remove Door 1, Front door, time 1");
    press("Remove Door 2, Side door");
    press("Remove door schedule");
    for (const says of ["Door schedule removed.", "Door removed: Side door.", "Time removed from Front door."]) {
      expect(undos()).toEqual([says]);
      press(`Undo ${says}`);
    }
    expect(undos()).toEqual([]);
    expect(unchanged()).toBe(true);
  });

  it("offers no Undo for a section with nothing in it, and leaves the keyboard on its Add button", async () => {
    layout = layoutStandIn({ specialInstructions: "Old text" });
    await openSheet();
    press("+ Add dietary counts");
    press("Remove dietary block");
    expect(undos()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "+ Add dietary counts" }));
  });

  it("offers no Undo over a contact somebody has begun again", async () => {
    await openSheet();
    press("Remove contact");
    press("+ Add day-of contact");
    expect(undos()).toEqual(["Day-of contact removed."]);
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "07700 900 000" } });
    expect(undos()).toEqual([]);
  });

  it("does not come back into a list the person has taken as a colleague saved it", async () => {
    await openSheet();
    layout.colleague({ phaseDeadlines: [{ phase: "final", deadline: at(20), reason: "Theirs" }] });
    press("Remove Deadline 1");
    press("Remove contact");
    save();
    fireEvent.click(await within(footer()).findByRole("button", { name: "Use what is saved" }));
    expect(screen.getByLabelText("Deadline 1, reason")).toHaveProperty("value", "Theirs");
    expect(undos()).toEqual(["Day-of contact removed."]);
  });

  it("is not offered on a sheet opened again", async () => {
    const { reopen } = await openSheet();
    press("Remove Door 1, Front door");
    press("Remove contact");
    await reopen();
    // The front door is there again as it is saved: an Undo left over would put a second one beside it.
    expect(undos()).toEqual([]);
    expect(screen.getAllByDisplayValue("Front door")).toHaveLength(1);
    expect(screen.getByLabelText("Phone")).toHaveProperty("value", "0141 496 0000");
  });
});
