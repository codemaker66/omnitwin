import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  EventInstructionsSchema,
  PROTECTED_PREMISES_NOTES_MAX,
  emptyAccessibilityRequirements,
  emptyDietarySummary,
  emptyEventInstructions,
  type EventInstructions,
} from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { TEXT_BOXES } from "../../../lib/event-details-draft.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { layoutStandIn, type LayoutStandIn } from "../../../test/event-details-layout.js";

// T-1016: a text past its limit was cut off as it was typed or pasted, and
// nobody was told: the end of a pasted list of allergies was simply gone. The
// text now stays as it was put in, says how far over it is, and Save waits.

const { getConfigMock, patchMock } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));

const HELD: EventInstructions = {
  ...emptyEventInstructions(),
  specialInstructions: "seed special", accessNotes: "seed access",
  accessibility: { ...emptyAccessibilityRequirements(), notes: "seed accessibility" },
  dietary: { ...emptyDietarySummary(), otherAllergies: "seed allergies" },
  protectedPremises: { notes: "seed premises" },
};

interface Box { readonly seed: string; readonly at: string; readonly max: number; readonly place: string; readonly read: (details: EventInstructions) => string | undefined; readonly put: (text: string) => object }
const BOXES: readonly Box[] = [
  { seed: "seed special", at: "specialInstructions", max: 4000, place: "Special instructions", read: (d) => d.specialInstructions, put: (text) => ({ specialInstructions: text }) },
  { seed: "seed access", at: "accessNotes", max: 1500, place: "Access & load-in notes", read: (d) => d.accessNotes, put: (text) => ({ accessNotes: text }) },
  { seed: "seed accessibility", at: "accessibility.notes", max: 1000, place: "Accessibility, Notes", read: (d) => d.accessibility?.notes, put: (text) => ({ accessibility: { notes: text } }) },
  { seed: "seed allergies", at: "dietary.otherAllergies", max: 1000, place: "Dietary, Other allergies / notes", read: (d) => d.dietary?.otherAllergies, put: (text) => ({ dietary: { otherAllergies: text } }) },
  { seed: "seed premises", at: "protectedPremises.notes", max: PROTECTED_PREMISES_NOTES_MAX, place: "Martyn's Law readiness, Notes", read: (d) => d.protectedPremises?.notes, put: (text) => ({ protectedPremises: { notes: text } }) },
];

let layout: LayoutStandIn;
beforeEach(() => {
  vi.clearAllMocks();
  layout = layoutStandIn(HELD);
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
const type = (field: HTMLElement, value: string): void => { fireEvent.change(field, { target: { value } }); };
const saidOf = (field: HTMLElement): string => (field.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
const count = (n: number): string => n.toLocaleString("en-GB");

describe("a text longer than can be saved (T-1016)", () => {
  it("is measured by the API's own limits, in every text box of the sheet", async () => {
    expect(TEXT_BOXES.map(({ at, max }) => ({ at, max }))).toEqual(BOXES.map(({ at, max }) => ({ at, max })));
    for (const { max, put } of BOXES) {
      expect(EventInstructionsSchema.safeParse(put("x".repeat(max))).success).toBe(true);
      expect(EventInstructionsSchema.safeParse(put("x".repeat(max + 1))).success).toBe(false);
    }
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue("seed special");
    expect(document.querySelectorAll("textarea")).toHaveLength(BOXES.length);
  });

  it.each(BOXES)("stays whole in $at, says how much is over, and is saved once shortened", async ({ seed, max, place, read }) => {
    render(<EventDetailsPanel open onClose={() => undefined} />);
    const field = await screen.findByDisplayValue(seed);
    const pasted = `${"x".repeat(max - 6)}, sesame severe`;

    type(field, pasted);
    expect(field).toHaveProperty("value", pasted);
    expect(saidOf(field)).toContain(`9 characters over the ${count(max)} that can be saved. Shorten it to save.`);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(save()).toHaveProperty("disabled", true);
    expect(within(footer()).getByRole("status").textContent).toBe(`Too long to save: ${place}.`);

    type(field, pasted.slice(9));
    expect(saidOf(field)).toContain(`0 characters left of ${count(max)}.`);
    expect(field.getAttribute("aria-invalid")).toBeNull();
    fireEvent.click(save());
    await within(footer()).findByText(/^Saved at /u);
    expect(read(layout.details())).toBe(pasted.slice(9));
  });

  it("is counted only near the limit", async () => {
    render(<EventDetailsPanel open onClose={() => undefined} />);
    const field = await screen.findByDisplayValue("seed special");
    type(field, "x".repeat(3599));
    expect(saidOf(field)).toBe("");
    type(field, "x".repeat(3600));
    expect(saidOf(field)).toBe("400 characters left of 4,000.");
    type(field, "x".repeat(3999));
    expect(saidOf(field)).toBe("1 character left of 4,000.");
    type(field, "x".repeat(4001));
    expect(saidOf(field)).toBe("1 character over the 4,000 that can be saved. Shorten it to save.");
  });

  it.each(BOXES)("is counted in $at as the API counts it, an emoji as one character", async ({ seed, max, put, read }) => {
    const full = `\u{1F95C}${"x".repeat(max - 1)}`;
    expect(full).toHaveLength(max + 1);
    expect(EventInstructionsSchema.safeParse(put(full)).success).toBe(true);
    expect(EventInstructionsSchema.safeParse(put(`${full}x`)).success).toBe(false);
    render(<EventDetailsPanel open onClose={() => undefined} />);
    const field = await screen.findByDisplayValue(seed);
    type(field, `${full}x`);
    expect(saidOf(field)).toContain(`1 character over the ${count(max)} that can be saved.`);
    type(field, full);
    expect(saidOf(field)).toContain(`0 characters left of ${count(max)}.`);
    fireEvent.click(save());
    await within(footer()).findByText(/^Saved at /u);
    expect(read(layout.details())).toBe(full);
  });

  it("is asked about on closing, with no save offered that could not be made", async () => {
    render(<EventDetailsPanel open onClose={() => undefined} />);
    type(await screen.findByDisplayValue("seed special"), "x".repeat(4001));
    fireEvent.click(within(footer()).getByRole("button", { name: "Close" }));
    const question = within(footer()).getByRole("alertdialog");
    expect(question.textContent).toContain("Too long to save: Special instructions.");
    expect(within(question).queryByRole("button", { name: "Save and close" })).toBeNull();
    await waitFor(() => { expect(patchMock).not.toHaveBeenCalled(); });
  });

  it("cannot be put over a colleague's words either, until it is shortened", async () => {
    render(<EventDetailsPanel open onClose={() => undefined} />);
    const field = await screen.findByDisplayValue("seed special");
    layout.colleague({ specialInstructions: "Theirs" });
    type(field, "Mine");
    fireEvent.click(save());
    const notice = await within(footer()).findByRole("group");
    type(field, "x".repeat(4001));
    const mine = within(notice).getByRole("button", { name: "Replace with mine" });
    expect(notice.textContent).toContain("Too long to save: Special instructions.");
    fireEvent.click(mine);
    expect(patchMock).toHaveBeenCalledTimes(1);
  });
});
