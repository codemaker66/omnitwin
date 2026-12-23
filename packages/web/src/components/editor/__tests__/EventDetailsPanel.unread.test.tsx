import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emptyDietarySummary, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { layoutStandIn, type LayoutStandIn } from "../../../test/event-details-layout.js";

// T-1016: a stored field that no longer reads as event details, as a person's
// erasure left one until T-993, used to open the whole sheet empty with Save on
// offer.
// The sheet now shows everything that reads, names the field that can't be
// shown, and leaves it as it is stored unless the person puts something there.

const { getConfigMock, patchMock } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));

const TOO_LONG = "x".repeat(4001);
const NO_ADDRESS = "anna.Erased";
const DEADLINE = { phase: "furniture" as const, deadline: "2026-12-12T16:30:00.000Z", reason: "" };
const HELD: Partial<EventInstructions> = {
  specialInstructions: TOO_LONG,
  accessNotes: "South door.",
  dayOfContact: { name: "Anna Reid", role: "Planner", phone: "0141 000 0000", email: NO_ADDRESS },
  dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "One guest: shellfish." },
};
const STAYS = "What is saved here can't be shown. It stays saved as it is, unless you put something in its place.";
const EMAIL_STAYS = "What is saved under Email can't be shown. It stays saved as it is, unless you put something in its place.";

let layout: LayoutStandIn;
function holding(details: Partial<EventInstructions>): void { layout = layoutStandIn(details); }

beforeEach(() => {
  vi.clearAllMocks();
  holding(HELD);
  getConfigMock.mockReset().mockImplementation(() => layout.read());
  patchMock.mockReset().mockImplementation((...save: Parameters<LayoutStandIn["lands"]>) => layout.lands(...save));
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const press = (name: string): void => { fireEvent.click(within(footer()).getByRole("button", { name })); };
const instructions = (): HTMLElement => screen.getByPlaceholderText(/^e\.g\. Fire exits/u);
const access = (): HTMLElement => screen.getByPlaceholderText(/^Service entrance/u);
const type = (field: HTMLElement, words: string): void => { fireEvent.change(field, { target: { value: words } }); };
const saved = async (): Promise<void> => { await within(footer()).findByText(/^Saved at /u); };
const notice = (): HTMLElement | null => within(footer()).queryByRole("group");
/** What a screen reader says about a field once it has named it. */
const saidOf = (field: HTMLElement): string => (field.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();

async function openSheet(): Promise<void> {
  render(<EventDetailsPanel open onClose={() => undefined} />);
  await waitFor(() => { expect(instructions()).toBeTruthy(); });
}

describe("stored details that do not read (T-1016)", () => {
  it("open with everything that does, and the ones that can't be shown named", async () => {
    await openSheet();

    expect(access()).toHaveProperty("value", "South door.");
    expect(screen.getByLabelText("Phone")).toHaveProperty("value", "0141 000 0000");
    expect(screen.getByLabelText("Other allergies / notes")).toHaveProperty("value", "One guest: shellfish.");
    expect(screen.getByLabelText("Vegetarian")).toHaveProperty("value", "4");
    expect(instructions()).toHaveProperty("value", "");
    expect(saidOf(instructions())).toBe(STAYS);
    expect(screen.getByLabelText("Email")).toHaveProperty("value", "");
    expect(saidOf(screen.getByLabelText("Email"))).toBe(EMAIL_STAYS);
    expect(saidOf(access())).toBe("");
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();
  });

  it("stay as they are stored when another field is saved, with everything else on the layout", async () => {
    await openSheet();
    type(access(), "Side door only.");
    type(screen.getByLabelText("Phone"), "0141 552 2418");
    press("Save");
    await saved();

    expect(layout.details()).toMatchObject({
      ...HELD, accessNotes: "Side door only.", dayOfContact: { ...HELD.dayOfContact, phone: "0141 552 2418" },
    });
    expect(notice()).toBeNull();
    expect(screen.getByText(STAYS)).toBeTruthy();
    expect(screen.getByText(EMAIL_STAYS)).toBeTruthy();
  });

  it("are written over where the person puts something in their place, told so first and asked nothing", async () => {
    await openSheet();
    type(instructions(), "Board arrives 18:45.");
    expect(saidOf(instructions())).toBe("Saving replaces what is saved here, which can't be shown.");
    press("Save");
    await saved();

    expect(notice()).toBeNull();
    expect(layout.details()).toMatchObject({ ...HELD, specialInstructions: "Board arrives 18:45." });
    expect(instructions()).toHaveProperty("value", "Board arrives 18:45.");
    expect(saidOf(instructions())).toBe("");
    // The other one is still told of.
    expect(screen.getByText(EMAIL_STAYS)).toBeTruthy();
  });

  it("stay when the person takes their own words out again", async () => {
    await openSheet();
    type(instructions(), "Board arrives 18:45.");
    type(instructions(), "");
    expect(saidOf(instructions())).toBe(STAYS);
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();
    type(access(), "Side door only.");
    press("Save");
    await saved();
    expect(layout.details().specialInstructions).toBe(TOO_LONG);
  });

  it("go with their section when the person removes that, who is told so", async () => {
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Remove contact" }));
    expect(screen.getByText("Saving also removes what is saved under Email, which can't be shown.")).toBeTruthy();
    press("Save");
    await saved();
    expect(notice()).toBeNull();
    expect(layout.details()).toMatchObject({ ...HELD, dayOfContact: null });
    expect(screen.queryByText(/under Email/u)).toBeNull();
  });

  it("are asked about where they have changed since the sheet told of them", async () => {
    await openSheet();
    layout.colleague({ specialInstructions: "Theirs, short enough." });
    type(instructions(), "Mine.");
    press("Save");
    await waitFor(() => { expect(notice()?.textContent).toContain("Theirs, short enough."); });
    expect(layout.details().specialInstructions).toBe("Theirs, short enough.");

    press("Use what is saved");
    expect(instructions()).toHaveProperty("value", "Theirs, short enough.");
    expect(saidOf(instructions())).toBe("");
  });

  it("are a whole list where one entry does not read, kept unless the person begins a new one", async () => {
    holding({ ...HELD, specialInstructions: "Old text", dayOfContact: null, phaseDeadlines: [DEADLINE, { ...DEADLINE, reason: "x".repeat(201) }] });
    await openSheet();
    expect(screen.getByText(STAYS)).toBeTruthy();
    type(access(), "Side door only.");
    press("Save");
    await saved();
    expect(layout.details().phaseDeadlines).toHaveLength(2);
  });

  it("are named after a save during which they stopped reading, and never put back from this sheet", async () => {
    holding({ ...HELD, specialInstructions: "Li Na arrives first.", dayOfContact: null });
    await openSheet();
    layout.colleague({ specialInstructions: TOO_LONG });
    type(access(), "Side door only.");
    press("Save");
    await saved();
    expect(layout.details()).toMatchObject({ specialInstructions: TOO_LONG, accessNotes: "Side door only." });
    expect(instructions()).toHaveProperty("value", "");
    expect(saidOf(instructions())).toBe(STAYS);
  });

  it.each(["storedButLost", "neverArrives"] as const)("can be written over by the next save when the one that did so was %s", async (how) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openSheet();
    type(instructions(), "Mine.");
    patchMock.mockImplementationOnce((...save: Parameters<LayoutStandIn["lands"]>) => layout[how](...save));
    press("Save");
    await within(footer()).findByRole("alert");

    type(instructions(), "Mine, and more.");
    press("Save");
    await act(async () => { await vi.advanceTimersByTimeAsync(12_500); });
    await saved();
    expect(notice()).toBeNull();
    expect(layout.details()).toMatchObject({ ...HELD, specialInstructions: "Mine, and more." });
  });

  it("are named as the layout was last read, also where the save that followed that reading has no answer either", async () => {
    await openSheet();
    patchMock.mockImplementation((...save: Parameters<LayoutStandIn["lands"]>) => layout.neverArrives(...save));
    type(access(), "Side door only.");
    press("Save");
    await within(footer()).findByRole("alert");
    expect(screen.getByText(EMAIL_STAYS)).toBeTruthy();

    // Somebody else puts a whole address there meanwhile.
    layout.colleague({ dayOfContact: { name: "Anna Reid", role: "Planner", phone: "0141 000 0000", email: ["anna", "example.test"].join("@") } });
    press("Save");
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(2); });
    await within(footer()).findByRole("alert");
    expect(screen.queryByText(EMAIL_STAYS)).toBeNull();
    expect(saidOf(instructions())).toBe(STAYS);
  });

  it("are no reason to open empty when it is something beside the event details that does not read", async () => {
    holding({ specialInstructions: "Old text", accessNotes: "South door." });
    layout.written({}, { eventKind: "gala" });
    await openSheet();
    expect(instructions()).toHaveProperty("value", "Old text");
    type(access(), "Side door only.");
    press("Save");
    await saved();
    expect(layout.details()).toMatchObject({ specialInstructions: "Old text", accessNotes: "Side door only." });
  });
});
