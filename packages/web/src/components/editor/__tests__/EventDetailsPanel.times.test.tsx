import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { layoutStandIn, type LayoutStandIn } from "../../../test/event-details-layout.js";

// T-1016: the sheet read and stored its deadlines and its doors' times by the
// clock of the device it was open on, and began each new one at half past four
// tomorrow, which nobody had said. Times are the venue's, and start empty.

const { getConfigMock, patchMock, getVenueMock } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn(), getVenueMock: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: getVenueMock }));

const STORED = "2026-06-15T15:30:00.000Z";
const HELD: Partial<EventInstructions> = {
  specialInstructions: "Old text",
  phaseDeadlines: [{ phase: "structure", deadline: STORED, reason: "Caterers at five" }],
  doorSchedule: { entries: [{ label: "Side door", events: [{ at: STORED, kind: "lock", note: "" }] }] },
  protectedPremises: { briefingAt: STORED },
};

let layout: LayoutStandIn;
const holding = (details: Partial<EventInstructions>): void => { layout = layoutStandIn(details); };
const before = process.env["TZ"];

beforeEach(() => {
  // A device on no venue's clock, unless a case says where it is.
  process.env["TZ"] = "UTC";
  vi.clearAllMocks();
  holding(HELD);
  getConfigMock.mockReset().mockImplementation(() => layout.read());
  patchMock.mockReset().mockImplementation((...save: Parameters<LayoutStandIn["lands"]>) => layout.lands(...save));
  getVenueMock.mockReset().mockResolvedValue({ id: "venue-1", timezone: "Europe/London" });
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", venueId: "venue-1", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});
afterEach(() => {
  cleanup();
  process.env["TZ"] = before;
  useEditorStore.setState({ venueId: null });
});

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const press = (name: string): void => { fireEvent.click(within(footer()).getByRole("button", { name })); };
const save = (): HTMLElement => within(footer()).getByRole("button", { name: "Save" });
const saved = async (): Promise<void> => { await within(footer()).findByText(/^Saved at /u); };
const part = (name: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(`[data-part="${name}"]`);
  if (found === null) throw new Error(`no ${name}`);
  return found;
};
const times = (name: string): readonly HTMLInputElement[] => [...part(name).querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')];
const lastTime = (name: string): HTMLInputElement => {
  const field = times(name).at(-1);
  if (field === undefined) throw new Error(`no time in ${name}`);
  return field;
};
const give = (field: HTMLElement, value: string): void => { fireEvent.change(field, { target: { value } }); };
const saidOf = (field: HTMLElement): string => (field.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
// A row's own Add button goes on to say which door it adds to.
const add = (name: string): void => { fireEvent.click(screen.getByRole("button", { name: (called) => called.startsWith(name) })); };

async function openSheet(): Promise<void> {
  render(<EventDetailsPanel open onClose={() => undefined} />);
  await waitFor(() => { expect(screen.getByPlaceholderText(/^e\.g\. Fire exits/u)).toBeTruthy(); });
}

describe.each([
  ["Pacific/Auckland", "Times here are UK time, by the venue's clock."],
  ["Europe/London", null],
  ["America/New_York", "Times here are UK time, by the venue's clock."],
])("the sheet's times, open on a device in %s (T-1016)", (device, clock) => {
  beforeEach(() => { process.env["TZ"] = device; });

  it("are the venue's, and say so where the device's clock says another", async () => {
    await openSheet();
    for (const name of ["phaseDeadlines", "doorSchedule", "protectedPremises"]) {
      expect(lastTime(name).value, name).toBe("2026-06-15T16:30");
      if (clock === null) expect(part(name).textContent, name).not.toContain("Times here are");
      else expect(part(name).textContent, name).toContain(clock);
    }
  });

  it("do not move when something else is saved", async () => {
    await openSheet();
    give(screen.getByPlaceholderText(/^e\.g\. Fire exits/u), "New text");
    press("Save");
    await saved();
    expect(layout.details()).toMatchObject({ ...HELD, specialInstructions: "New text" });
  });

  it("are stored as the venue's hour, across a change of the clocks", async () => {
    await openSheet();
    give(lastTime("phaseDeadlines"), "2027-03-28T16:30");
    give(lastTime("doorSchedule"), "2026-10-25T16:30");
    give(lastTime("protectedPremises"), "2026-12-12T09:00");
    press("Save");
    await saved();
    expect(layout.details().phaseDeadlines[0]?.deadline).toBe("2027-03-28T15:30:00.000Z");
    expect(layout.details().doorSchedule?.entries[0]?.events[0]?.at).toBe("2026-10-25T16:30:00.000Z");
    expect(layout.details().protectedPremises?.briefingAt).toBe("2026-12-12T09:00:00.000Z");
  });

  it("are the venue's in a refusal's words too", async () => {
    await openSheet();
    layout.colleague({ phaseDeadlines: [{ phase: "structure", deadline: "2026-06-15T14:00:00.000Z", reason: "" }] });
    give(lastTime("phaseDeadlines"), "2026-06-15T17:00");
    press("Save");
    const notice = await within(footer()).findByRole("group");
    expect(notice.textContent).toContain("Mon 15 Jun, 15:00");
    expect(notice.textContent).toContain("Mon 15 Jun, 17:00");
  });
});

it("follows the clock of a venue somewhere else (T-1016)", async () => {
  getVenueMock.mockResolvedValue({ id: "venue-1", timezone: "America/New_York" });
  await openSheet();
  await waitFor(() => { expect(lastTime("phaseDeadlines").value).toBe("2026-06-15T11:30"); });
  give(lastTime("phaseDeadlines"), "2026-06-15T12:30");
  press("Save");
  await saved();
  expect(layout.details().phaseDeadlines[0]?.deadline).toBe("2026-06-15T16:30:00.000Z");
});

it("keeps the house's clock, and says which, where the venue can't be read (T-1016)", async () => {
  getVenueMock.mockRejectedValue(new Error("offline"));
  await openSheet();
  expect(lastTime("phaseDeadlines").value).toBe("2026-06-15T16:30");
  expect(part("phaseDeadlines").textContent).toContain("Times here are UK time, by the venue's clock.");
});

describe("a time nobody has given (T-1016)", () => {
  it.each([
    ["a deadline", "phaseDeadlines", "+ Add deadline"],
    ["a door's time", "doorSchedule", "+ Add open / lock event"],
  ])("is empty on %s, changes nothing, and is left out of a save that says so", async (_what, name, button) => {
    await openSheet();
    add(button);
    expect(lastTime(name).value).toBe("");
    expect(saidOf(lastTime(name))).toBe("Left out until it has a date and a time.");
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();

    give(screen.getByPlaceholderText(/^e\.g\. Fire exits/u), "New text");
    expect(save()).toHaveProperty("disabled", false);
    press("Save");
    await saved();
    expect(layout.details()).toMatchObject({ ...HELD, specialInstructions: "New text" });
    // Still there to be filled in, and still saying so.
    expect(saidOf(lastTime(name))).toBe("Left out until it has a date and a time.");
  });

  it("is no part of what the person is shown as theirs, where a colleague changed the list", async () => {
    await openSheet();
    layout.colleague({ phaseDeadlines: [] });
    add("+ Add deadline");
    give(screen.getAllByPlaceholderText("Reason (optional)")[0] ?? document.body, "Caterers at six");
    press("Save");
    const notice = await within(footer()).findByRole("group");
    expect(notice.textContent).toContain("Caterers at six");
    expect(notice.textContent).not.toContain("no time yet");
  });

  it("closes the sheet without a question where that is all there is", async () => {
    const onClose = vi.fn();
    render(<EventDetailsPanel open onClose={onClose} />);
    await screen.findByDisplayValue("Old text");
    add("+ Add deadline");
    press("Close");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each<[string, string, string, string, (name: string) => void]>([
    ["a deadline with a reason", "phaseDeadlines", "+ Add deadline", "A phase deadline needs a date and a time before this can be saved.",
      () => { const reasons = screen.getAllByPlaceholderText("Reason (optional)"); const last = reasons.at(-1); if (last !== undefined) give(last, "Boss arrives early"); }],
    ["a deadline for another phase", "phaseDeadlines", "+ Add deadline", "A phase deadline needs a date and a time before this can be saved.",
      (name) => { const last = [...part(name).querySelectorAll("select")].at(-1); if (last !== undefined) give(last, "final"); }],
    ["a door that locks", "doorSchedule", "+ Add open / lock event", "A door's opening or locking needs a date and a time before this can be saved.",
      (name) => { const last = [...part(name).querySelectorAll("select")].at(-1); if (last !== undefined) give(last, "lock"); }],
  ])("holds Save on %s, and says why beside it and by Save, until it is given", async (_what, name, button, why, touch) => {
    await openSheet();
    add(button);
    touch(name);
    expect(saidOf(lastTime(name))).toBe("Needs a date and a time.");
    expect(lastTime(name).getAttribute("aria-invalid")).toBe("true");
    expect(save()).toHaveProperty("disabled", true);
    expect(within(footer()).getByRole("status").textContent).toBe(why);

    // Closing says the same, and offers no save that could not be made.
    press("Close");
    const question = within(footer()).getByRole("alertdialog");
    expect(question.textContent).toContain(why);
    expect(within(question).queryByRole("button", { name: "Save and close" })).toBeNull();
    fireEvent.click(within(question).getByRole("button", { name: "Keep editing" }));

    give(lastTime(name), "2026-12-12T09:00");
    expect(saidOf(lastTime(name))).toBe("");
    expect(save()).toHaveProperty("disabled", false);
    press("Save");
    await saved();
    expect(JSON.stringify(layout.details())).toContain("2026-12-12T09:00:00.000Z");
  });

  it.each(["phaseDeadlines", "doorSchedule"])("asks for one that was taken out of %s, and keeps what is stored until then", async (name) => {
    await openSheet();
    give(lastTime(name), "");
    expect(lastTime(name).value).toBe("");
    expect(saidOf(lastTime(name))).toBe("Needs a date and a time.");
    expect(save()).toHaveProperty("disabled", true);
    expect(patchMock).not.toHaveBeenCalled();
    give(lastTime(name), "2026-06-15T16:30");
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();
  });

  it.each<[string, string]>([["phaseDeadlines", "+ Add deadline"], ["doorSchedule", "+ Add open / lock event"]])("asks for the rest of one that was only begun in %s", async (name, button) => {
    await openSheet();
    add(button);
    // As a browser has it when the date is typed and the time is not: the value is empty.
    Object.defineProperty(lastTime(name), "validity", { configurable: true, value: { badInput: true } });
    fireEvent.blur(lastTime(name));
    expect(saidOf(lastTime(name))).toBe("Needs a date and a time.");
    expect(save()).toHaveProperty("disabled", true);
  });

  it("lets a year be typed a figure at a time", async () => {
    await openSheet();
    for (const typed of ["0002-06-15T16:30", "0020-06-15T16:30", "0202-06-15T16:30"]) {
      give(lastTime("phaseDeadlines"), typed);
      expect(lastTime("phaseDeadlines").value).toBe(typed);
      expect(save()).toHaveProperty("disabled", true);
    }
    give(lastTime("phaseDeadlines"), "2027-06-15T16:30");
    expect(save()).toHaveProperty("disabled", false);
  });

  it("is said of a team briefing left with only part of a date and time", async () => {
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Clear time" }));
    const field = lastTime("protectedPremises");
    expect(saidOf(field)).toBe("Times here are UK time, by the venue's clock.");
    // As a browser has it when the date is typed and the time is not: the value is empty.
    Object.defineProperty(field, "validity", { configurable: true, value: { badInput: true } });
    fireEvent.blur(field);
    expect(saidOf(field)).toBe("Left out until it has a date and a time.");
    expect(save()).toHaveProperty("disabled", false);
  });
});
