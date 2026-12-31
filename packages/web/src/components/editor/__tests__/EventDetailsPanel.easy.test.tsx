import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { emptyAccessibilityRequirements, emptyDietarySummary, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useCockpitStore } from "../../../stores/cockpit-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { INK, SHEET_LOOKS } from "../event-details-look.js";
import { layoutStandIn, type LayoutStandIn } from "../../../test/event-details-layout.js";

// T-1029: fields with no name, a phase that took the keyboard with it, a save
// that a screen reader never heard land, labels at 2.5 to 1, and dietary counts
// that nothing set beside the size of the event.

const { getConfigMock, patchMock, linkedEvent } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn(), linkedEvent: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));
vi.mock("../../../hooks/use-linked-event.js", () => ({ useLinkedEvent: linkedEvent }));

const at = (hour: number): string => `2026-06-15T${String(hour).padStart(2, "0")}:00:00.000Z`;
const HELD: Partial<EventInstructions> = {
  specialInstructions: "Old text",
  dayOfContact: { name: "Sarah Reid", role: "", phone: "", email: "" },
  phaseDeadlines: [{ phase: "furniture", deadline: at(9), reason: "" }, { phase: "dress", deadline: at(12), reason: "" }],
  accessibility: { ...emptyAccessibilityRequirements(), hearingLoopRequired: true },
  dietary: { ...emptyDietarySummary(), vegan: 4, nutFree: 3 },
  doorSchedule: { entries: [{ label: "Front door", events: [{ at: at(8), kind: "open", note: "" }, { at: at(18), kind: "lock", note: "" }] }, { label: "Side door", events: [{ at: at(9), kind: "open", note: "" }] }] },
  protectedPremises: { responsiblePerson: "The Trades House" },
};

let layout: LayoutStandIn;
beforeEach(() => {
  vi.clearAllMocks();
  layout = layoutStandIn(HELD);
  getConfigMock.mockReset().mockImplementation(() => layout.read());
  patchMock.mockReset().mockImplementation((...save: Parameters<LayoutStandIn["lands"]>) => layout.lands(...save));
  linkedEvent.mockReset().mockReturnValue({ status: "none", eventName: null, graph: null, timeZone: null });
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useCockpitStore.setState({ plannedGuestCount: null });
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});
afterEach(() => { cleanup(); useCockpitStore.setState({ plannedGuestCount: null }); });

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const said = (): string => within(footer()).getByRole("status").textContent ?? "";
const save = (): void => { fireEvent.click(within(footer()).getByRole("button", { name: "Save" })); };
const type = (words: string): void => { fireEvent.change(screen.getByRole("textbox", { name: "Special instructions" }), { target: { value: words } }); };

async function openSheet(onAPage = false): Promise<HTMLElement> {
  const sheet = <EventDetailsPanel open onClose={() => undefined} />;
  render(onAPage ? <MemoryRouter>{sheet}</MemoryRouter> : sheet);
  await screen.findByDisplayValue("Old text");
  return screen.getByRole("dialog", { name: "Event details" });
}

describe("the names of the fields", () => {
  it("are there for every field and button, and no two in one section share one", async () => {
    const sheet = await openSheet();
    for (const part of sheet.querySelectorAll<HTMLElement>("[data-part]")) {
      const fields = [...within(part).queryAllByRole("textbox"), ...within(part).queryAllByRole("combobox"), ...within(part).queryAllByRole("spinbutton"),
        ...within(part).queryAllByRole("button"), ...part.querySelectorAll<HTMLElement>('input[type="datetime-local"]')];
      const names = fields.map((one) => one.getAttribute("aria-label") ?? one.closest("label")?.textContent ?? one.textContent ?? "");
      expect(names.filter((name) => name.trim() === ""), part.dataset["part"]).toEqual([]);
      expect(new Set(names).size, `${part.dataset["part"] ?? ""}: ${names.join(" / ")}`).toBe(names.length);
    }
  });

  it("say which deadline, door and time they belong to", async () => {
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "+ Add door" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add open / lock event to Door 3" }));
    for (const name of [
      "Deadline 2, phase", "Deadline 2, date and time", "Deadline 2, reason", "Door 1, label",
      "Door 1, Front door, time 2, open or lock", "Door 1, Front door, time 2, date and time", "Door 1, Front door, time 2, note",
      "Door 2, Side door, time 1, date and time", "Door 3, label", "Door 3, time 1, date and time",
    ]) expect(screen.getByLabelText(name), name).toBeTruthy();
    expect(screen.getByRole("button", { name: "+ Add open / lock event to Door 1, Front door" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Accessibility" })).toBeTruthy();
  });
});

describe("the keyboard in a list", () => {
  it("stays on a deadline's phase while it is changed", async () => {
    await openSheet();
    const phase = screen.getByLabelText<HTMLSelectElement>("Deadline 1, phase");
    phase.focus();
    fireEvent.change(phase, { target: { value: "final" } });
    expect(screen.getByLabelText("Deadline 1, phase")).toBe(phase);
    expect(document.activeElement).toBe(phase);
    expect(phase.value).toBe("final");
  });

  it("finds each row's own fields still its own when the row above it goes", async () => {
    await openSheet();
    const time = screen.getByLabelText("Door 1, Front door, time 2, date and time");
    fireEvent.click(screen.getByRole("button", { name: "Remove Door 1, Front door, time 1" }));
    expect(screen.getByLabelText("Door 1, Front door, time 1, date and time")).toBe(time);
    const second = screen.getByLabelText("Door 2, label");
    fireEvent.click(screen.getByRole("button", { name: "Remove Door 1, Front door" }));
    expect(screen.getByLabelText("Door 1, label")).toBe(second);
  });
});

describe("a finished save", () => {
  it("is announced once, and not again until there is another", async () => {
    await openSheet();
    type("New text");
    expect(said()).toBe("");
    save();
    await waitFor(() => { expect(said()).toBe("Event details saved."); });
    type("New text, and more");
    expect(said()).toBe("");
    type("New text");
    expect(within(footer()).getByText(/^Saved at /u)).toBeTruthy();
    expect(said()).toBe("");
    type("Newer text");
    save();
    await waitFor(() => { expect(said()).toBe("Event details saved."); });
  });

  it("does not call saved what was typed while it was on its way", async () => {
    await openSheet();
    let answer: () => void = () => undefined;
    patchMock.mockImplementationOnce(async (...sent: Parameters<LayoutStandIn["lands"]>) => {
      await new Promise<void>((resolve) => { answer = resolve; });
      return layout.lands(...sent);
    });
    type("New text");
    save();
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    type("New text, and more");
    await act(async () => { answer(); await Promise.resolve(); });
    await waitFor(() => { expect(said()).toBe("Saved. What you have typed since is not saved yet."); });
    expect(within(footer()).getByText("Unsaved changes")).toBeTruthy();
  });

  it("is not announced for one that failed", async () => {
    await openSheet();
    patchMock.mockImplementationOnce(() => Promise.reject(new Error("Not now")));
    type("New text");
    save();
    await within(footer()).findByRole("alert");
    expect(said()).toBe("");
  });
});

describe("the dietary counts beside the guests expected", () => {
  const group = (): string => {
    const counts = screen.getByRole("group", { name: "Dietary counts" });
    return document.getElementById(counts.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
  };
  const event = (guestCount: number): object => ({ status: "loaded", eventName: "Winter dinner", graph: { event: { guestCount } }, timeZone: null });

  it("take the planner's own count first, then the event's", async () => {
    linkedEvent.mockReturnValue(event(120));
    await openSheet(true);
    expect(group()).toBe("The counts add up to 7. 120 guests are expected.");
    act(() => { useCockpitStore.setState({ plannedGuestCount: 80 }); });
    // The sheet is found the moment it is drawn, and it listens for the planner's count from an effect just after: a change in between shows then.
    await waitFor(() => { expect(group()).toBe("The counts add up to 7. 80 guests are expected."); });
    fireEvent.change(screen.getByLabelText("Vegan"), { target: { value: "400" } });
    expect(group()).toBe("The counts add up to 403. 80 guests are expected. Vegan is above the guests expected: check that count, or the guests.");
    // It is said, and holds nothing up.
    expect(within(footer()).getByRole("button", { name: "Save" })).toHaveProperty("disabled", false);
  });

  it.each([
    ["there is no event here to read", { status: "none", graph: null }, ""],
    ["the event has none yet", event(0), " How many guests are expected is not recorded."],
    ["the event is being read", { status: "loading", graph: null }, ""],
    ["the event could not be read", { status: "error", graph: null }, " The event's guest count couldn't be read."],
  ])("make up no number where %s", async (_when, linked, words) => {
    linkedEvent.mockReturnValue(linked);
    await openSheet(true);
    expect(group()).toBe(`The counts add up to 7.${words}`);
  });
});

describe("the words on the sheet", () => {
  // The sheet names what each colour is for, and its look says which it is (event-details-look.ts; both looks: its own test).
  const LOOK = new Map<string, string>(Object.entries(SHEET_LOOKS["over the planner"]));
  const CARD_BG = LOOK.get("--ed-ground") ?? "";
  const luminance = (named: string): number => {
    const colour = LOOK.get(/^var\((--ed-[a-z-]+)\)$/u.exec(named)?.[1] ?? "") ?? named;
    const six = colour.length === 4 ? colour.replace(/[0-9a-f]/gu, "$&$&") : colour;
    if (!/^#[0-9a-f]{6}$/u.test(six)) throw new Error(`no plain colour: ${colour}`);
    const parts = [1, 3, 5].map((from) => Number.parseInt(six.slice(from, from + 2), 16));
    const [red = 0, green = 0, blue = 0] = parts.map((one) => one / 255).map((one) => (one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const ratio = (a: string, b: string): number => {
    const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
  };

  it("stand out from their ground: 4.5 to 1 for every label and hint, 3 to 1 for a field's edge", async () => {
    const sheet = await openSheet();
    const words = [...sheet.querySelectorAll<HTMLElement>(".event-details__label, .event-details__title")];
    expect(words.length).toBeGreaterThan(20);
    for (const one of words) expect(ratio(one.style.color, CARD_BG), one.textContent ?? "").toBeGreaterThanOrEqual(4.5);
    const fields = [...sheet.querySelectorAll<HTMLElement>(".event-details__field")];
    expect(fields.length).toBeGreaterThan(20);
    // This DOM drops a border whose colour is a property's, so the edge that all of them share is measured where it is set.
    for (const one of fields) {
      expect(ratio(INK.fieldEdge, CARD_BG)).toBeGreaterThanOrEqual(3);
      expect(ratio(INK.fieldEdge, one.style.backgroundColor === "" ? one.style.background : one.style.backgroundColor)).toBeGreaterThanOrEqual(3);
    }
    const example = /::placeholder \{ color: (var\(--ed-[a-z-]+\))/u.exec(readFileSync("src/components/editor/EventDetailsPanel.css", "utf8"))?.[1] ?? "#000000";
    expect(ratio(example, "#111111")).toBeGreaterThanOrEqual(4.5);
  });

  it("leaves no field or button to sizes of its own, which touch could not change", async () => {
    const sheet = await openSheet();
    for (const one of sheet.querySelectorAll<HTMLElement>("[data-part] :is(input:not([type=checkbox], [type=radio]), select, textarea, button)")) {
      expect(one.className, one.outerHTML.slice(0, 160)).toMatch(/event-details__(?:field|quiet|remove)/u);
      expect([one.style.fontSize, one.style.padding, one.style.height, one.style.width], one.outerHTML.slice(0, 160)).toEqual(["", "", "", ""]);
    }
  });
});
