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

/** The route's own steps for one save of instructions, on the layout held here. */
function write(body: { instructions: EventInstructions }, options: { instructionsBase: EventInstructions }): object {
  const base = EventInstructionsSchema.parse(json(options.instructionsBase));
  const mine = EventInstructionsSchema.parse(json(body.instructions));
  const merge = mergeInstructions(base, mine, settledInstructions(stored === null ? undefined : json(stored)));
  sent.push({ base, mine, answer: merge.kind });
  if (merge.kind === "conflict") {
    const refusal = json(instructionsChangedBody(merge)) as { error: string; code: string; details: unknown };
    throw new ApiError(409, refusal.error, refusal.code, refusal.details, refusal);
  }
  stored = EventInstructionsSchema.parse(json(merge.instructions));
  return { id: "cfg-evt", metadata: { instructions: json(stored) } };
}

async function patch(_id: string, body: { instructions: EventInstructions }, _signal: AbortSignal | undefined, options: { instructionsBase: EventInstructions }): Promise<object> {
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
    press("Save mine instead");
    await settled();
    saw("[H1] stored after 'Save mine instead' with nothing of one's own left", stored.specialInstructions);
    expect(stored.specialInstructions).toBe("Their text");
  });
});
