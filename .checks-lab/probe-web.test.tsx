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

describe("a block both people add while the sheet is open", () => {
  it("A1. 'Save mine instead', pressed by someone who typed only a count, keeps the allergy note a colleague added", async () => {
    stored = { ...NOTED };
    await open();
    // A colleague adds the dietary block with an allergy note and saves.
    stored = { ...NOTED, dietary: { ...emptyDietarySummary(), otherAllergies: "One guest: peanuts, carries adrenaline." } };
    // This person adds the same block and types one count. They never touch the allergy note.
    fireEvent.click(screen.getByRole("button", { name: "+ Add dietary counts" }));
    fireEvent.change(screen.getByLabelText("Vegan"), { target: { value: "3" } });
    press("Save");
    await settled();
    if (within(footer()).queryByRole("button", { name: "Save mine instead" }) !== null) press("Save mine instead");
    await within(footer()).findByText(/^Saved at /u);
    saw("[A1] stored dietary block after 'Save mine instead'", stored.dietary);
    expect(stored.dietary?.vegan).toBe(3);
    expect(stored.dietary?.otherAllergies).toBe("One guest: peanuts, carries adrenaline.");
  });

  it("A2. a client whose sheet only filled in their remembered note does not clear the counts and the note staff added", async () => {
    owner = CLIENT.id;
    useAuthStore.getState().setUser(CLIENT);
    const remembered = { id: "r1", venueId: "venue-1", venueName: "Test venue", otherAllergies: "Two guests: sesame.", consentWording: "TEST ONLY", consentedAt: "2026-10-01T10:00:00.000Z", updatedAt: "2026-10-01T10:00:00.000Z", sourceLayout: { id: "other", name: "Last event" } };
    listMock.mockResolvedValue([remembered]);
    rememberMock.mockResolvedValue({ ...remembered, sourceLayout: { id: "cfg-evt", name: "This event" } });
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue("Two guests: sesame.");
    stored = { ...EMPTY, dietary: { ...emptyDietarySummary(), vegetarian: 12, otherAllergies: "One guest: peanuts, carries adrenaline." } };
    press("Save");
    await notice();
    press("Save mine instead");
    await settled();
    saw("[A2] stored dietary block after 'Save mine instead' on a sheet the client typed nothing in", stored.dietary);
    expect(stored.dietary?.vegetarian).toBe(12);
  });
});

describe("'Save mine instead' that does not go through", () => {
  it("B1. after it fails, undoing one's own change and saving something else leaves the colleague's text alone", async () => {
    stored = { ...NOTED };
    const special = await open();
    stored = { ...NOTED, specialInstructions: "Their text" };
    fireEvent.change(special, { target: { value: "My text" } });
    press("Save");
    await notice();
    nextFailure = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
    press("Save mine instead");
    await within(footer()).findByText(/Network error/u);
    saw("[B1] what the footer says after the failed press", { alerts: alerts(), choiceStillThere: within(footer()).queryByRole("button", { name: "Save mine instead" }) !== null });
    // The person gives up their change (back to what the sheet opened with) and adds an access note instead.
    fireEvent.change(special, { target: { value: "Old text" } });
    fireEvent.change(screen.getByPlaceholderText(/^Service entrance/u), { target: { value: "South door" } });
    press("Save");
    await settled();
    saw("[B1] the last save", sent.at(-1) === undefined ? null : { base: sent.at(-1)?.base.specialInstructions, mine: sent.at(-1)?.mine.specialInstructions, answer: sent.at(-1)?.answer });
    saw("[B1] stored after it", { specialInstructions: stored.specialInstructions, accessNotes: stored.accessNotes, alerts: alerts() });
    // Told, or kept: one of the two.
    expect(stored.specialInstructions === "Their text" || alerts().length > 0).toBe(true);
  });

  it("B2. when it collides again, the notice says something has changed since", async () => {
    stored = { ...NOTED };
    const special = await open();
    stored = { ...NOTED, specialInstructions: "Their text" };
    fireEvent.change(special, { target: { value: "My text" } });
    press("Save");
    const first = (await notice()).textContent;
    stored = { ...NOTED, specialInstructions: "Their second text" };
    press("Save mine instead");
    await waitFor(() => { expect(sent).toHaveLength(2); });
    await settled();
    const second = (await notice()).textContent;
    saw("[B2] first and second notice", { first, second, same: first === second });
    // A third press goes through, from the copy of the second refusal.
    press("Save mine instead");
    await within(footer()).findByText(/^Saved at /u);
    saw("[B2] stored after the next press", stored.specialInstructions);
    expect(stored.specialInstructions).toBe("My text");
    expect(second).not.toBe(first);
  });

  it("B3. an ordinary Save pressed while the notice stands still does not overwrite", async () => {
    stored = { ...NOTED };
    const special = await open();
    stored = { ...NOTED, specialInstructions: "Their text" };
    fireEvent.change(special, { target: { value: "My text" } });
    press("Save");
    await notice();
    press("Save");
    await waitFor(() => { expect(sent).toHaveLength(2); });
    await settled();
    expect(sent.map((save) => save.answer)).toEqual(["conflict", "conflict"]);
    expect(stored.specialInstructions).toBe("Their text");
  });

  it("B4. it is held by the rule that a day-of contact needs a name, as Save is", async () => {
    stored = { ...NOTED, dayOfContact: { name: "Sarah", role: "Planner", phone: "+44 7700 900000", email: "" } };
    const special = await open();
    stored = { ...stored, specialInstructions: "Their text", accessNotes: "Their access note" };
    fireEvent.change(special, { target: { value: "My text" } });
    press("Save");
    await notice();
    // Replacing the contact: the name is blank for the moment, the new number is typed.
    fireEvent.change(screen.getByLabelText(/^Name/u), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+44 7700 900999" } });
    const save = within(footer()).getByRole("button", { name: "Save" });
    const mine = within(footer()).getByRole("button", { name: "Save mine instead" });
    saw("[B4] with the contact's name blank", { saveDisabled: save.hasAttribute("disabled"), saveMineInsteadDisabled: mine.hasAttribute("disabled") });
    fireEvent.click(mine);
    await settled();
    saw("[B4] after it", { storedContact: stored.dayOfContact, typedNumberStillShown: screen.queryByDisplayValue("+44 7700 900999") !== null, footer: footer().textContent });
    expect(stored.dayOfContact).not.toBeNull();
  });
});

describe("the close question beside the notice", () => {
  it("C1. does not go on saying there are unsaved changes once 'Save mine instead' has saved them", async () => {
    stored = { ...NOTED };
    const onClose = vi.fn();
    const special = await open(onClose);
    stored = { ...NOTED, specialInstructions: "Their text" };
    fireEvent.change(special, { target: { value: "My text" } });
    press("Save");
    await notice();
    press("Close");
    saw("[C1] footer with the notice and the question together", footer().textContent);
    press("Save mine instead");
    await waitFor(() => { expect(stored?.specialInstructions).toBe("My text"); });
    await settled();
    const question = within(footer()).queryByRole("alertdialog")?.textContent ?? null;
    saw("[C1] the question after the save has landed", { question, closed: onClose.mock.calls.length });
    expect(question === null || onClose.mock.calls.length > 0).toBe(true);
  });

  it("C2. 'Save and close' over a standing notice does not close over a refused save, and does not overwrite", async () => {
    stored = { ...NOTED };
    const onClose = vi.fn();
    const special = await open(onClose);
    stored = { ...NOTED, specialInstructions: "Their text" };
    fireEvent.change(special, { target: { value: "My text" } });
    press("Save");
    await notice();
    press("Close");
    press("Save and close");
    await waitFor(() => { expect(sent).toHaveLength(2); });
    await settled();
    expect(onClose).not.toHaveBeenCalled();
    expect(stored.specialInstructions).toBe("Their text");
    await notice();
  });
});

describe("a save whose answer never came", () => {
  it("D1. typing on in the same field and saving again is not called a change made elsewhere", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stored = { ...NOTED };
    const special = await open();
    fireEvent.change(special, { target: { value: "Board arrives 18:30" } });
    // The API writes it; its answer is lost.
    patchMock.mockImplementationOnce((_id: string, body: { instructions: EventInstructions }, _signal: AbortSignal, options: Options) => {
      write(body, options);
      return new Promise<object>(() => undefined);
    });
    press("Save");
    await act(async () => { await vi.advanceTimersByTimeAsync(15_500); });
    const timedOut = alerts();
    fireEvent.change(special, { target: { value: "Board arrives 18:30, side door" } });
    press("Save");
    await waitFor(() => { expect(sent).toHaveLength(2); });
    await settled();
    saw("[D1] one person alone on the layout", { timedOut, answers: sent.map((save) => save.answer), alerts: alerts() });
    expect(alerts().join(" ")).not.toContain("changed elsewhere");
  });

  it("D2. saving the same words again after a lost answer goes through", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stored = { ...NOTED };
    const special = await open();
    fireEvent.change(special, { target: { value: "Board arrives 18:30" } });
    patchMock.mockImplementationOnce((_id: string, body: { instructions: EventInstructions }, _signal: AbortSignal, options: Options) => {
      write(body, options);
      return new Promise<object>(() => undefined);
    });
    press("Save");
    await act(async () => { await vi.advanceTimersByTimeAsync(15_500); });
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(sent.map((save) => save.answer)).toEqual(["merged", "merged"]);
  });
});

describe("what a later save is merged from", () => {
  it("E1. typing during a save, then saving again, keeps a colleague's note the sheet never showed", async () => {
    stored = { ...NOTED };
    const special = await open();
    stored = { ...NOTED, accessNotes: "Their access note" };
    let land: () => void = () => undefined;
    hold = new Promise((resolve) => { land = resolve; });
    fireEvent.change(special, { target: { value: "First" } });
    press("Save");
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    fireEvent.change(special, { target: { value: "First, then more" } });
    await act(async () => { land(); await Promise.resolve(); });
    hold = null;
    await settled();
    expect(screen.queryByDisplayValue("Their access note")).toBeNull();
    press("Save");
    await waitFor(() => { expect(sent).toHaveLength(2); });
    await settled();
    saw("[E1] stored", { specialInstructions: stored.specialInstructions, accessNotes: stored.accessNotes });
    expect(stored).toMatchObject({ specialInstructions: "First, then more", accessNotes: "Their access note" });
  });

  it("E2. two different changes to one contact do not make a contact neither person wrote", async () => {
    stored = { ...NOTED, dayOfContact: { name: "Sarah Reid", role: "Bride", phone: "+44 7700 900000", email: "" } };
    await open();
    // A colleague adds Sarah's address. This person hands the day to somebody else.
    stored = { ...stored, dayOfContact: { name: "Sarah Reid", role: "Bride", phone: "+44 7700 900000", email: "sarah@example.test" } };
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Tom Baird" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Best man" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+44 7700 900222" } });
    press("Save");
    await settled();
    saw("[E2] stored contact, and what the sheet said", { contact: stored.dayOfContact, alerts: alerts(), footer: footer().textContent });
    const mixed = stored.dayOfContact?.name === "Tom Baird" && stored.dayOfContact.email === "sarah@example.test";
    expect(mixed && alerts().length === 0).toBe(false);
  });
});

describe("the words after a save", () => {
  it("F1. does not tell a client to reopen the sheet to see a note the sheet is already showing", async () => {
    owner = CLIENT.id;
    useAuthStore.getState().setUser(CLIENT);
    stored = { ...NOTED, dietary: { ...emptyDietarySummary(), otherAllergies: "One guest: shellfish." } };
    render(<EventDetailsPanel open onClose={() => undefined} />);
    const special = await screen.findByDisplayValue("Old text");
    stored = { ...stored, dietary: { ...emptyDietarySummary(), otherAllergies: "Two guests: sesame, severe." } };
    fireEvent.change(special, { target: { value: "My text" } });
    fireEvent.click(await screen.findByRole("checkbox", { name: DIETARY_MEMORY_CONSENT.question }));
    press("Save");
    await within(footer()).findByRole("alert");
    const shown = screen.queryByDisplayValue("Two guests: sesame, severe.") !== null;
    saw("[F1] told, and already showing it", { alerts: alerts(), shown });
    expect(rememberMock).not.toHaveBeenCalled();
    expect(shown && alerts().join(" ").includes("Reopen the details to see it.")).toBe(false);
  });
});

describe("Martyn's Law readiness", () => {
  it("G1. one press of 'Save mine instead' settles it, and a colleague's entry this person never touched stays", async () => {
    stored = { ...EMPTY, protectedPremises: { notes: "Plan v2" } };
    await open();
    // A colleague clears the note and names the responsible person.
    stored = { ...EMPTY, protectedPremises: { responsiblePerson: "The venue" } };
    fireEvent.change(screen.getByDisplayValue("Plan v2"), { target: { value: "Plan v3" } });
    press("Save");
    await notice();
    press("Save mine instead");
    await waitFor(() => { expect(sent).toHaveLength(2); });
    await settled();
    const again = within(footer()).queryByRole("button", { name: "Save mine instead" }) !== null;
    if (again) {
      press("Save mine instead");
      await waitFor(() => { expect(sent).toHaveLength(3); });
      await settled();
    }
    saw("[G1] a second notice with nobody having changed anything since, and what is stored after the second press", { again, stored: stored.protectedPremises });
    expect(again).toBe(false);
    expect(stored.protectedPremises).toEqual({ responsiblePerson: "The venue", notes: "Plan v3" });
  });
});
describe("the notice once a person has undone their own change", () => {
  it("H1. does not say there are changes here that are not saved", async () => {
    stored = { ...NOTED };
    const special = await open();
    stored = { ...NOTED, specialInstructions: "Their text" };
    fireEvent.change(special, { target: { value: "My text" } });
    press("Save");
    await notice();
    fireEvent.change(special, { target: { value: "Old text" } });
    saw("[H1] footer after undoing", footer().textContent);
    const choice = within(footer()).queryByRole("button", { name: "Save mine instead" });
    if (choice !== null) fireEvent.click(choice);
    await settled();
    saw("[H1] stored after 'Save mine instead' with nothing of one's own left", stored.specialInstructions);
    expect(stored.specialInstructions).toBe("Their text");
  });
});
