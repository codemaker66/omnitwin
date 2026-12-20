import { appendFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  DIETARY_MEMORY_CONSENT,
  EventInstructionsSchema,
  emptyDietarySummary,
  emptyEventInstructions,
  type EventInstructions,
} from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ApiError } from "../../../api/client.js";
import { instructionsChangedBody, mergeInstructions, settledInstructions } from "../../../../../api/src/lib/event-instructions-merge.js";

// Checks lab, measuring only: the Event details sheet against a stand-in for the
// API that merges with the API's own module, through JSON, as the route does.
// Each case states what a person needs to be true; one that fails shows where
// it is not. What was seen is written beside the results.

const OUT = process.env["LAB_OUT"] ?? process.env["PROBE_OUT"] ?? "";
function saw(label: string, value: unknown): void {
  const line = `${label} ${JSON.stringify(value)}`;
  if (OUT !== "") appendFileSync(`${OUT}/probe-web-observed.txt`, `${line}\n`, "utf8");
}

const { getConfigMock, patchMock, listMock, rememberMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn(),
  listMock: vi.fn(),
  rememberMock: vi.fn(),
}));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));
vi.mock("../../../api/dietary-memory.js", () => ({
  listRememberedDietaryNotes: listMock,
  rememberDietaryNote: rememberMock,
  removeRememberedDietaryNote: vi.fn(() => Promise.resolve()),
}));

const CLIENT: AuthUser = { id: "client-1", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "Morag" };

/** The layout as stored, its saves as they were sent, and what stands in the way of the next one. */
let stored: EventInstructions | null = null;
let owner: string | null = null;
let sent: { base: EventInstructions; mine: EventInstructions; answer: string }[] = [];
let nextFailure: Error | null = null;
let hold: Promise<void> | null = null;

const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value)) as unknown;

interface Options { instructionsBase: EventInstructions; instructionsToReplace?: { at: string; stored?: unknown }[] }

/** The route's own steps for one save of instructions, on the layout held here. */
function write(body: { instructions: EventInstructions }, options: Options): object {
  const base = EventInstructionsSchema.parse(json(options.instructionsBase));
  const mine = EventInstructionsSchema.parse(json(body.instructions));
  const merge = mergeInstructions(base, mine, settledInstructions(stored === null ? undefined : json(stored)), json(options.instructionsToReplace ?? []) as { at: string; stored?: unknown }[]);
  sent.push({ base, mine, answer: merge.kind });
  if (merge.kind === "conflict") {
    const refusal = json(instructionsChangedBody(merge)) as { error: string; code: string; details: unknown };
    throw new ApiError(409, refusal.error, refusal.code, refusal.details, refusal);
  }
  stored = EventInstructionsSchema.parse(json(merge.instructions));
  return { id: "cfg-evt", metadata: { instructions: json(stored) } };
}

async function patch(_id: string, body: { instructions: EventInstructions }, _signal: AbortSignal | undefined, options: Options): Promise<object> {
  if (nextFailure !== null) {
    const failure = nextFailure;
    nextFailure = null;
    throw failure;
  }
  if (hold !== null) await hold;
  return write(body, options);
}

beforeEach(() => {
  vi.clearAllMocks();
  stored = null;
  owner = null;
  sent = [];
  nextFailure = null;
  hold = null;
  patchMock.mockReset().mockImplementation(patch);
  getConfigMock.mockReset().mockImplementation(() => Promise.resolve({
    id: "cfg-evt", venueId: "venue-1", userId: owner, metadata: stored === null ? null : json({ instructions: stored }),
  }));
  listMock.mockReset().mockResolvedValue([]);
  rememberMock.mockReset();
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
});

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const press = (name: string): void => { fireEvent.click(within(footer()).getByRole("button", { name })); };
const alerts = (): (string | null)[] => within(footer()).queryAllByRole("alert").map((alert) => alert.textContent);
const notice = async (): Promise<HTMLElement> => {
  await within(footer()).findByRole("button", { name: "Save mine instead" });
  return within(footer()).getByRole("alert");
};
const settled = async (): Promise<void> => {
  await waitFor(() => { expect(within(footer()).queryAllByRole("button", { name: "Saving…" })).toEqual([]); });
};

const EMPTY = emptyEventInstructions();
const NOTED: EventInstructions = { ...EMPTY, specialInstructions: "Old text" };

async function open(onClose: () => void = () => undefined): Promise<HTMLElement> {
  render(<EventDetailsPanel open onClose={onClose} />);
  const boxes = await screen.findAllByRole("textbox");
  const special = boxes[0];
  if (special === undefined) throw new Error("the sheet shows no fields");
  return special;
}

const access = (): HTMLElement => screen.getByPlaceholderText(/^Service entrance/u);
const refusal = (): string => within(footer()).queryByRole("button", { name: "Save mine instead" })?.closest("[role=alert]")?.textContent ?? "";
/** The next save is held until `land` is called. */
function holding(): () => Promise<void> {
  let land: () => void = () => undefined;
  hold = new Promise((resolve) => { land = resolve; });
  return async () => { hold = null; await act(async () => { land(); await Promise.resolve(); }); };
}
/** The next save is written and its answer never comes. */
function answerLost(): void {
  patchMock.mockImplementationOnce((_id: string, body: { instructions: EventInstructions }, _signal: AbortSignal, options: Options) => {
    write(body, options);
    return new Promise<object>(() => undefined);
  });
}

describe("closing while 'Save mine instead' is on its way", () => {
  async function collided(onClose: () => void): Promise<HTMLElement> {
    stored = { ...NOTED };
    const special = await open(onClose);
    stored = { ...NOTED, specialInstructions: "Their text", accessNotes: "Their access note" };
    fireEvent.change(special, { target: { value: "My text" } });
    press("Save");
    await notice();
    return special;
  }

  it("a. closes once it has landed, a colleague's other change included", async () => {
    const onClose = vi.fn();
    await collided(onClose);
    const land = holding();
    press("Save mine instead");
    press("Close");
    expect(onClose).not.toHaveBeenCalled();
    await land();
    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
    expect(stored).toMatchObject({ specialInstructions: "My text", accessNotes: "Their access note" });
  });

  it("b. stays open with the choice when it collides again", async () => {
    const onClose = vi.fn();
    await collided(onClose);
    const land = holding();
    press("Save mine instead");
    press("Close");
    stored = { ...NOTED, specialInstructions: "Their second text" };
    await land();
    await settled();
    await notice();
    expect(onClose).not.toHaveBeenCalled();
    expect(within(footer()).queryByRole("alertdialog")).toBeNull();
    expect(within(footer()).getByRole("button", { name: "Close" }).getAttribute("aria-disabled")).not.toBe("true");
    expect(stored.specialInstructions).toBe("Their second text");
  });

  it("c. stays open, saying why, when it fails", async () => {
    const onClose = vi.fn();
    await collided(onClose);
    let fail: () => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((_resolve, reject) => { fail = () => { reject(new ApiError(500, "TEST ONLY failure", "INTERNAL")); }; }));
    press("Save mine instead");
    press("Close");
    await act(async () => { fail(); await Promise.resolve(); });
    await settled();
    expect(onClose).not.toHaveBeenCalled();
    expect(alerts().join(" ")).toContain("TEST ONLY failure");
    await notice();
  });

  it("d. typed on meanwhile, it keeps the typing and asks nothing it should not", async () => {
    const onClose = vi.fn();
    const special = await collided(onClose);
    const land = holding();
    press("Save mine instead");
    fireEvent.change(special, { target: { value: "My text, and more" } });
    await land();
    await settled();
    expect(special).toHaveProperty("value", "My text, and more");
    expect(refusal()).toBe("");
    press("Save");
    await settled();
    await within(footer()).findByText(/^Saved at /u);
    expect(stored).toMatchObject({ specialInstructions: "My text, and more", accessNotes: "Their access note" });
  });
});

describe("a save whose answer never came", () => {
  it("e. 'Save mine instead' written but not answered: pressed again it settles", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stored = { ...NOTED };
    const special = await open();
    stored = { ...NOTED, specialInstructions: "Their text" };
    fireEvent.change(special, { target: { value: "My text" } });
    press("Save");
    await notice();
    answerLost();
    press("Save mine instead");
    await act(async () => { await vi.advanceTimersByTimeAsync(15_500); });
    saw("[e] after no answer", alerts());
    press("Save mine instead");
    await within(footer()).findByText(/^Saved at /u);
    expect(stored.specialInstructions).toBe("My text");
    expect(alerts()).toEqual([]);
  });

  it("f. words of one's own taken back after a save that was written but never answered do not stay on the layout unseen", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stored = { ...NOTED };
    const onClose = vi.fn();
    const special = await open(onClose);
    fireEvent.change(special, { target: { value: "Wrong words" } });
    answerLost();
    press("Save");
    await act(async () => { await vi.advanceTimersByTimeAsync(15_500); });
    // The person is told it may not be saved, takes the words back, adds something else and saves.
    fireEvent.change(special, { target: { value: "Old text" } });
    fireEvent.change(access(), { target: { value: "South door" } });
    press("Save");
    await settled();
    const shown = (special as HTMLTextAreaElement).value;
    saw("[f] stored, shown, alerts, footer", { stored: stored.specialInstructions, shown, alerts: alerts(), footer: footer().textContent });
    expect(stored.specialInstructions === "Old text" || shown === stored.specialInstructions).toBe(true);
  });

  it("g. the same, with 'Save and close'", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stored = { ...NOTED };
    const onClose = vi.fn();
    const special = await open(onClose);
    fireEvent.change(special, { target: { value: "Wrong words" } });
    answerLost();
    press("Save");
    await act(async () => { await vi.advanceTimersByTimeAsync(15_500); });
    fireEvent.change(special, { target: { value: "Old text" } });
    fireEvent.change(access(), { target: { value: "South door" } });
    press("Close");
    press("Save and close");
    await waitFor(() => { expect(sent).toHaveLength(2); });
    await settled();
    saw("[g] stored, closed", { stored: stored.specialInstructions, closed: onClose.mock.calls.length });
    expect(stored.specialInstructions === "Old text" || onClose.mock.calls.length === 0).toBe(true);
  });
});

describe("lists and whole blocks", () => {
  const DOOR = { label: "Side door", events: [{ at: "2026-06-15T17:00:00.000Z", kind: "open" as const, note: "" }] };

  it("h. a door added on two sheets: Save drops neither, and says where", async () => {
    stored = { ...EMPTY };
    await open();
    stored = { ...EMPTY, doorSchedule: { entries: [DOOR] } };
    fireEvent.click(screen.getByRole("button", { name: /Add door schedule/u }));
    fireEvent.click(screen.getByRole("button", { name: /Add (a )?door$/u }));
    press("Save");
    saw("[h] notice", (await notice()).textContent);
    expect(stored.doorSchedule?.entries).toEqual([DOOR]);
    expect(refusal()).toContain("Door schedule");
    press("Save mine instead");
    await within(footer()).findByText(/^Saved at /u);
    saw("[h] doors after 'Save mine instead'", stored.doorSchedule?.entries.map(({ label }) => label));
  });

  it("i. the contact's name corrected on one sheet and the phone on another: nothing is saved before the person is told", async () => {
    stored = { ...EMPTY, dayOfContact: { name: "Sara Reid", role: "", phone: "+44 7700 900000", email: "" } };
    await open();
    stored = { ...EMPTY, dayOfContact: { name: "Sara Reid", role: "", phone: "+44 7700 900111", email: "" } };
    fireEvent.change(screen.getByLabelText(/^Name/u), { target: { value: "Sarah Reid" } });
    press("Save");
    saw("[i] notice", (await notice()).textContent);
    expect(stored.dayOfContact?.phone).toBe("+44 7700 900111");
    press("Save mine instead");
    await within(footer()).findByText(/^Saved at /u);
    saw("[i] contact after 'Save mine instead'", stored.dayOfContact);
  });

  it("j. a dietary block taken off one sheet while another adds an allergy note to it is told, not dropped", async () => {
    stored = { ...EMPTY, dietary: { ...emptyDietarySummary(), vegan: 2 } };
    await open();
    stored = { ...EMPTY, dietary: { ...emptyDietarySummary(), vegan: 2, otherAllergies: "One guest: peanuts." } };
    const remove = screen.getAllByRole("button").filter((button) => /dietary/iu.test(button.textContent ?? "") && /remove|clear/iu.test(button.textContent ?? ""));
    saw("[j] buttons", screen.getAllByRole("button").map((button) => button.textContent));
    const only = remove[0] ?? screen.getAllByRole("button", { name: /^Remove/u })[0];
    if (only === undefined) throw new Error("no way to take the block off");
    fireEvent.click(only);
    press("Save");
    await notice();
    expect(refusal()).toContain("Dietary");
    expect(stored.dietary?.otherAllergies).toBe("One guest: peanuts.");
  });
});

describe("the remembered allergy note", () => {
  const remembered = { id: "r1", venueId: "venue-1", venueName: "Test venue", otherAllergies: "Two guests: sesame.", consentWording: "TEST ONLY", consentedAt: "2026-10-01T10:00:00.000Z", updatedAt: "2026-10-01T10:00:00.000Z", sourceLayout: { id: "other", name: "Last event" } };
  async function prefilled(): Promise<void> {
    owner = CLIENT.id;
    useAuthStore.getState().setUser(CLIENT);
    listMock.mockResolvedValue([remembered]);
    rememberMock.mockResolvedValue({ ...remembered, sourceLayout: { id: "cfg-evt", name: "This event" } });
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue("Two guests: sesame.");
    stored = { ...EMPTY, dietary: { ...emptyDietarySummary(), otherAllergies: "One guest: peanuts." } };
  }

  it("k. nothing is remembered by a save that collided; once the client's own note is saved over it, that note is", async () => {
    await prefilled();
    press("Save");
    await notice();
    expect(rememberMock).not.toHaveBeenCalled();
    press("Save mine instead");
    await settled();
    expect(stored?.dietary?.otherAllergies).toBe("Two guests: sesame.");
    expect(rememberMock).toHaveBeenCalledTimes(1);
    expect(alerts()).toEqual([]);
  });

  it("l. discarded and reloaded, the sheet shows the staff's note, offers nothing to save, and remembers nothing", async () => {
    await prefilled();
    press("Save");
    await notice();
    press("Discard mine and reload");
    await screen.findByDisplayValue("One guest: peanuts.");
    await within(footer()).findByText("No unsaved changes");
    expect(within(footer()).queryByRole("alert")).toBeNull();
    expect(rememberMock).not.toHaveBeenCalled();
    expect(stored?.dietary?.otherAllergies).toBe("One guest: peanuts.");
  });
});

describe("what the sheet holds after a save is what it compares with", () => {
  it("m. spaces the API trims (a door's label) and an opened but empty readiness block leave nothing unsaved", async () => {
    stored = { ...EMPTY, doorSchedule: { entries: [{ label: "Side door", events: [] }] } };
    await open();
    fireEvent.change(screen.getByDisplayValue("Side door"), { target: { value: "Side door " } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add Martyn's Law readiness" }));
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(within(footer()).queryByText("Unsaved changes")).toBeNull();
    fireEvent.change(access(), { target: { value: "South door" } });
    press("Save");
    await settled();
    expect(sent.map((one) => one.answer)).toEqual(["merged", "merged"]);
    expect(stored).toMatchObject({ accessNotes: "South door", doorSchedule: { entries: [{ label: "Side door", events: [] }] } });
  });

  it("n. typing undone after a save landed: the footer does not call saved a sheet that shows an older note than the layout's", async () => {
    stored = { ...NOTED, dietary: { ...emptyDietarySummary(), otherAllergies: "One guest: shellfish." } };
    const special = await open();
    stored = { ...stored, dietary: { ...emptyDietarySummary(), otherAllergies: "Two guests: sesame, severe." } };
    const land = holding();
    fireEvent.change(special, { target: { value: "My text" } });
    press("Save");
    fireEvent.change(special, { target: { value: "My text, m" } });
    await land();
    await settled();
    fireEvent.change(special, { target: { value: "My text" } });
    const shown = screen.queryByDisplayValue("Two guests: sesame, severe.") !== null;
    saw("[n] footer, and whether the newer note is shown", { footer: footer().textContent, shown });
    expect(shown || !/Saved at/u.test(footer().textContent ?? "")).toBe(true);
  });
});
