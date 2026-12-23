import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  emptyAccessibilityRequirements,
  emptyDietarySummary,
  emptyEventInstructions,
  type EventInstructions,
} from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { layoutStandIn, type LayoutStandIn } from "../../../test/event-details-layout.js";

// T-1016: opening a section and typing nothing in it counted as a change. The
// footer called it unsaved, closing asked about it, and a save wrote an empty
// section to the layout. What somebody only added is no answer of theirs.

const { getConfigMock, patchMock } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));

let layout: LayoutStandIn;
const holding = (details: Partial<EventInstructions>): void => { layout = layoutStandIn({ specialInstructions: "Old text", ...details }); };

beforeEach(() => {
  vi.clearAllMocks();
  holding({});
  getConfigMock.mockReset().mockImplementation(() => layout.read());
  patchMock.mockReset().mockImplementation((...save: Parameters<LayoutStandIn["lands"]>) => layout.lands(...save));
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});
afterEach(cleanup);

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const save = (): HTMLElement => within(footer()).getByRole("button", { name: "Save" });
const press = (name: string): void => { fireEvent.click(within(footer()).getByRole("button", { name })); };
// A row's own Add button goes on to say which door it adds to.
const add = (name: string): void => { fireEvent.click(screen.getByRole("button", { name: (called) => called.startsWith(name) })); };
const text = (): HTMLElement => screen.getByPlaceholderText(/^e\.g\. Fire exits/u);
const labels = (): readonly HTMLElement[] => screen.getAllByPlaceholderText(/^Door label/u);
const type = (field: HTMLElement | undefined, value: string): void => { if (field === undefined) throw new Error("no field"); fireEvent.change(field, { target: { value } }); };
const saidOf = (field: HTMLElement | undefined): string => (field?.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
const unchanged = (): boolean => within(footer()).queryByText("No unsaved changes") !== null;

async function openSheet(): Promise<ReturnType<typeof vi.fn>> {
  const onClose = vi.fn();
  render(<EventDetailsPanel open onClose={onClose} />);
  await screen.findByDisplayValue("Old text");
  return onClose;
}
async function savesWith(words = "New text"): Promise<void> {
  type(text(), words);
  press("Save");
  await within(footer()).findByText(/^Saved at /u);
}

describe("a section added and left blank (T-1016)", () => {
  it.each<[string, keyof EventInstructions, readonly string[]]>([
    ["accessibility", "accessibility", ["+ Add accessibility requirements"]],
    ["dietary counts", "dietary", ["+ Add dietary counts"]],
    ["a door schedule", "doorSchedule", ["+ Add door schedule"]],
    ["a door", "doorSchedule", ["+ Add door schedule", "+ Add door"]],
    ["a door and a time on it", "doorSchedule", ["+ Add door schedule", "+ Add door", "+ Add open / lock event"]],
  ])("is no change to save, to close over or to store: %s", async (_what, section, buttons) => {
    const onClose = await openSheet();
    for (const button of buttons) add(button);
    expect(unchanged()).toBe(true);

    await savesWith();
    expect(layout.details()).toEqual({ ...emptyEventInstructions(), specialInstructions: "New text", [section]: null });
    press("Close");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each<[string, readonly string[], () => void, Partial<EventInstructions>]>([
    ["accessibility", ["+ Add accessibility requirements"], () => { fireEvent.click(screen.getByLabelText("Step-free access required")); },
      { accessibility: { ...emptyAccessibilityRequirements(), stepFreeRouteRequired: true } }],
    ["dietary counts", ["+ Add dietary counts"], () => { type(screen.getByLabelText("Vegan"), "3"); }, { dietary: { ...emptyDietarySummary(), vegan: 3 } }],
    ["a door", ["+ Add door schedule", "+ Add door"], () => { type(labels()[0], "Side door"); }, { doorSchedule: { entries: [{ label: "Side door", events: [] }] } }],
  ])("is saved once there is anything in it: %s", async (_what, buttons, fill, stored) => {
    await openSheet();
    for (const button of buttons) add(button);
    fill();
    expect(unchanged()).toBe(false);
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(layout.details()).toMatchObject(stored);
  });

  it("leaves a section stored empty as it is, and says nothing is unsaved", async () => {
    holding({ dietary: emptyDietarySummary(), accessibility: emptyAccessibilityRequirements(), doorSchedule: { entries: [] } });
    await openSheet();
    expect(unchanged()).toBe(true);
    await savesWith();
    expect(layout.details()).toMatchObject({ dietary: emptyDietarySummary(), accessibility: emptyAccessibilityRequirements(), doorSchedule: { entries: [] } });
  });

  it("is a change where the person has emptied one that was stored, and a colleague's count in it stays", async () => {
    holding({ dietary: { ...emptyDietarySummary(), vegetarian: 4 } });
    await openSheet();
    layout.colleague({ dietary: { ...emptyDietarySummary(), vegetarian: 4, vegan: 2 } });
    type(screen.getByLabelText("Vegetarian"), "0");
    expect(unchanged()).toBe(false);
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(within(footer()).queryByRole("group")).toBeNull();
    expect(layout.details().dietary).toEqual({ ...emptyDietarySummary(), vegan: 2 });
  });
});

describe("a door with no label (T-1016)", () => {
  it("starts with none, and is left out while it is blank", async () => {
    await openSheet();
    add("+ Add door schedule");
    add("+ Add door");
    expect(labels()[0]).toHaveProperty("value", "");
    expect(saidOf(labels()[0])).toBe("Left out until it has a label.");
    expect(save()).toHaveProperty("disabled", false);
  });

  it("holds Save once it has a time, and says why beside it and by Save", async () => {
    await openSheet();
    add("+ Add door schedule");
    add("+ Add door");
    add("+ Add open / lock event");
    type(document.querySelector<HTMLElement>('[data-part="doorSchedule"] input[type="datetime-local"]') ?? undefined, "2026-12-12T09:00");
    expect(saidOf(labels()[0])).toBe("Needs a label.");
    expect(save()).toHaveProperty("disabled", true);
    expect(within(footer()).getByRole("status").textContent).toBe("A door needs a label before this can be saved.");
    type(labels()[0], "Side door");
    expect(saidOf(labels()[0])).toBe("");
    press("Save");
    await waitFor(() => { expect(layout.details().doorSchedule?.entries).toEqual([{ label: "Side door", events: [{ at: "2026-12-12T09:00:00.000Z", kind: "open", note: "" }] }]); });
  });

  it("is asked for where it was stored, and never dropped because its label is empty for the moment", async () => {
    holding({ doorSchedule: { entries: [{ label: "Front door", events: [] }, { label: "Side door", events: [] }] } });
    await openSheet();
    type(labels()[1], "  ");
    expect(saidOf(labels()[1])).toBe("Needs a label.");
    expect(save()).toHaveProperty("disabled", true);
    press("Close");
    fireEvent.click(within(footer()).getByRole("button", { name: "Keep editing" }));
    // One added below it is still only left out.
    type(labels()[1], "Side door");
    add("+ Add door");
    expect(saidOf(labels()[2])).toBe("Left out until it has a label.");
    await savesWith();
    expect(layout.details().doorSchedule?.entries.map(({ label }) => label)).toEqual(["Front door", "Side door"]);
  });

  // The blank one then stands where the layout holds its first door: it was taken for that door with its label taken
  // out, and a save that had landed read as one that still waited.
  it("is still left out above one that has since been saved, and the save that landed is called saved", async () => {
    const onClose = await openSheet();
    add("+ Add door schedule");
    add("+ Add door");
    add("+ Add door");
    type(labels()[1], "Side door");
    press("Save");
    await waitFor(() => { expect(layout.details().doorSchedule?.entries).toEqual([{ label: "Side door", events: [] }]); });
    await within(footer()).findByText(/^Saved at /u);
    expect(saidOf(labels()[0])).toBe("Left out until it has a label.");
    expect(save()).toHaveProperty("disabled", false);
    press("Close");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("is still left out where a stored door above it was taken off", async () => {
    holding({ doorSchedule: { entries: [{ label: "Front door", events: [] }, { label: "Side door", events: [] }] } });
    await openSheet();
    add("+ Add door");
    fireEvent.click(screen.getByRole("button", { name: "Remove Door 1, Front door" }));
    expect(labels()).toHaveLength(2);
    expect(labels()[0]).toHaveProperty("value", "Side door");
    expect(saidOf(labels()[1])).toBe("Left out until it has a label.");
    await savesWith();
    expect(layout.details().doorSchedule?.entries.map(({ label }) => label)).toEqual(["Side door"]);
  });
});
