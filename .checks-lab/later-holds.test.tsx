import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EventInstructionsSchema, emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ApiError } from "../../../api/client.js";
import { instructionsChangedBody, mergeInstructions, settledInstructions } from "../../../../../api/src/lib/event-instructions-merge.js";

// Checks lab, measuring only. Cases that hold on the change as it stands, each guarding one decision that the
// change's own cases may not: a copy of the sheet with that decision undone should fail here.

const { getConfigMock, patchMock } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));

interface Collision { readonly at: string; readonly stored?: unknown }
interface Options { readonly instructionsBase: EventInstructions; readonly instructionsToReplace?: readonly Collision[] }
type Patch = (id: string, body: { readonly instructions: EventInstructions }, signal: AbortSignal | undefined, options: Options) => Promise<object>;

let stored: EventInstructions = emptyEventInstructions();
const json = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const layout = (): object => ({ id: "cfg-evt", venueId: "venue-1", userId: null, metadata: { instructions: json(stored) } });
function write(body: { readonly instructions: EventInstructions }, options: Options): object {
  const base = EventInstructionsSchema.parse(json(options.instructionsBase));
  const mine = EventInstructionsSchema.parse(json(body.instructions));
  const merge = mergeInstructions(base, mine, settledInstructions(json(stored)), json(options.instructionsToReplace ?? []));
  if (merge.kind === "conflict") {
    const refusal = json(instructionsChangedBody(merge));
    throw new ApiError(409, refusal.error, refusal.code, refusal.details, refusal);
  }
  stored = EventInstructionsSchema.parse(json(merge.instructions));
  return layout();
}
const server: Patch = async (_id, body, _signal, options) => { await Promise.resolve(); return write(body, options); };
const storedButLost: Patch = async (id, body, signal, options) => { await server(id, body, signal, options); throw new ApiError(0, "Network error: check your connection", "NETWORK_ERROR"); };

beforeEach(() => {
  vi.clearAllMocks();
  stored = { ...emptyEventInstructions(), specialInstructions: "Old text", accessNotes: "Old access", dietary: { ...emptyDietarySummary(), otherAllergies: "Old note" } };
  getConfigMock.mockReset().mockImplementation(() => Promise.resolve(layout()));
  patchMock.mockReset().mockImplementation(server);
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(() => { cleanup(); });

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const press = (name: string): void => { fireEvent.click(within(footer()).getByRole("button", { name })); };
const type = (field: HTMLElement, words: string): void => { fireEvent.change(field, { target: { value: words } }); };
const special = (): HTMLElement => screen.getByPlaceholderText(/^e\.g\. Fire exits/u);
const access = (): HTMLElement => screen.getByPlaceholderText(/^Service entrance/u);
const note = (): HTMLElement => screen.getByLabelText("Other allergies / notes");
const notice = (): HTMLElement | null => within(footer()).queryByRole("group", { name: /^These details changed/u });

describe("decisions the change makes, held (T-935)", () => {
  it("H1: a click beside the sheet leaves it open after a save with no answer whose words were then put back", async () => {
    const onClose = vi.fn();
    render(<EventDetailsPanel open onClose={onClose} />);
    await screen.findByDisplayValue("Old text");
    patchMock.mockImplementationOnce(storedButLost);
    type(special(), "Mine");
    press("Save");
    await within(footer()).findByRole("alert");
    type(special(), "Old text");
    fireEvent.click(screen.getByRole("dialog", { name: "Event details" }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("H2: using what is saved for one field, after putting another collided field back, leaves the colleague's words in that other field when the rest is saved", async () => {
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue("Old text");
    type(special(), "Mine");
    type(access(), "My access");
    type(note(), "My note");
    stored = { ...stored, specialInstructions: "Theirs", accessNotes: "Their access" };
    press("Save");
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    // The access note is put back as it opened: theirs stands there, and the notice has only Special instructions.
    type(access(), "Old access");
    press("Use what is saved");
    expect(special()).toHaveProperty("value", "Theirs");
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(stored.accessNotes).toBe("Their access");
    expect(stored.specialInstructions).toBe("Theirs");
    expect(stored.dietary?.otherAllergies).toBe("My note");
  });
});
