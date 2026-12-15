import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  PROCEDURE_NOTE_MAX,
  PROTECTED_PREMISES_NOTES_MAX,
  emptyAccessibilityRequirements,
  emptyDietarySummary,
  emptyEventInstructions,
  type EventInstructions,
} from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";

// Every text field of the event details sheet that is cut to a length must cut
// on a whole character. A limit counts UTF-16 units and an emoji takes two, so
// text typed with an emoji straddling the limit must lose the whole emoji, not
// keep half of it (a lone half cannot be stored). Each row seeds one field
// with its own value, types limit - 1 plain characters followed by an emoji
// and a tail, saves, and expects exactly limit - 1 plain characters to have
// been sent to the server and, where the log carries the field, to the log.

const { getConfigMock, patchMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn(() => Promise.resolve({})),
}));

vi.mock("../../../api/configurations.js", () => ({
  getConfig: getConfigMock,
  patchConfigMetadata: patchMock,
}));

/** The contact field's own value: an address, as the field takes one. */
const SEED_CONTACT = ["seed-contact", "example.com"].join("@");

/** Every field starts filled with a value of its own, so a row finds its input by that value. */
function seededInstructions(): EventInstructions {
  return {
    ...emptyEventInstructions(),
    specialInstructions: "seed-special-instructions",
    dayOfContact: {
      name: "seed-contact-name",
      role: "seed-contact-role",
      phone: "seed-contact-phone",
      email: SEED_CONTACT,
    },
    accessNotes: "seed-access-notes",
    phaseDeadlines: [
      { phase: "furniture", deadline: "2026-06-15T18:00:00.000Z", reason: "seed-deadline-reason" },
    ],
    accessibility: { ...emptyAccessibilityRequirements(), notes: "seed-accessibility-notes" },
    dietary: { ...emptyDietarySummary(), otherAllergies: "seed-other-allergies" },
    doorSchedule: {
      entries: [
        {
          label: "seed-door-label",
          events: [{ at: "2026-06-15T18:00:00.000Z", kind: "open", note: "seed-door-event-note" }],
        },
      ],
    },
    protectedPremises: {
      responsiblePerson: "seed-responsible-person",
      dutyLead: { name: "seed-duty-lead-name", role: "seed-duty-lead-role" },
      procedures: { evacuation: { note: "seed-evacuation-note" } },
      doorSupervision: { note: "seed-door-supervision-note" },
      notes: "seed-premises-notes",
    },
  };
}

interface FieldRow {
  readonly field: string;
  /** The field's limit in UTF-16 units. */
  readonly limit: number;
  /** The value the field starts with; the row finds its input by it. */
  readonly seed: string;
  /** Where the field sits in the saved (and logged) instructions. */
  readonly read: (instructions: EventInstructions) => string | undefined;
  /** False when the action log deliberately does not carry the field's text. */
  readonly logged: boolean;
}

const FIELDS: readonly FieldRow[] = [
  { field: "door label", limit: 100, seed: "seed-door-label", read: (i) => i.doorSchedule?.entries[0]?.label, logged: true },
  { field: "special instructions", limit: 4000, seed: "seed-special-instructions", read: (i) => i.specialInstructions, logged: true },
  { field: "day-of contact name", limit: 120, seed: "seed-contact-name", read: (i) => i.dayOfContact?.name, logged: true },
  { field: "day-of contact role", limit: 120, seed: "seed-contact-role", read: (i) => i.dayOfContact?.role, logged: true },
  { field: "day-of contact phone", limit: 40, seed: "seed-contact-phone", read: (i) => i.dayOfContact?.phone, logged: true },
  { field: "day-of contact email", limit: 255, seed: SEED_CONTACT, read: (i) => i.dayOfContact?.email, logged: true },
  { field: "access notes", limit: 1500, seed: "seed-access-notes", read: (i) => i.accessNotes, logged: true },
  { field: "phase deadline reason", limit: 200, seed: "seed-deadline-reason", read: (i) => i.phaseDeadlines[0]?.reason, logged: true },
  { field: "accessibility notes", limit: 1000, seed: "seed-accessibility-notes", read: (i) => i.accessibility?.notes, logged: true },
  // The guests' allergy note is blanked in the action log on purpose, so this
  // row is checked on the saved value only.
  { field: "other allergies", limit: 1000, seed: "seed-other-allergies", read: (i) => i.dietary?.otherAllergies, logged: false },
  { field: "door event note", limit: 200, seed: "seed-door-event-note", read: (i) => i.doorSchedule?.entries[0]?.events[0]?.note, logged: true },
  { field: "responsible person", limit: 200, seed: "seed-responsible-person", read: (i) => i.protectedPremises?.responsiblePerson, logged: true },
  { field: "duty lead name", limit: 120, seed: "seed-duty-lead-name", read: (i) => i.protectedPremises?.dutyLead?.name, logged: true },
  { field: "duty lead role", limit: 120, seed: "seed-duty-lead-role", read: (i) => i.protectedPremises?.dutyLead?.role, logged: true },
  { field: "procedure note", limit: PROCEDURE_NOTE_MAX, seed: "seed-evacuation-note", read: (i) => i.protectedPremises?.procedures?.evacuation?.note, logged: true },
  { field: "door supervision note", limit: PROCEDURE_NOTE_MAX, seed: "seed-door-supervision-note", read: (i) => i.protectedPremises?.doorSupervision?.note, logged: true },
  { field: "protected premises notes", limit: PROTECTED_PREMISES_NOTES_MAX, seed: "seed-premises-notes", read: (i) => i.protectedPremises?.notes, logged: true },
];

beforeEach(() => {
  vi.clearAllMocks();
  getConfigMock.mockResolvedValue({ metadata: { instructions: seededInstructions() } });
  useAuthStore.getState().setUser(null);
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(cleanup);

describe("event details cut typed text on a whole character", () => {
  it("covers every length-limited field once", () => {
    expect(new Set(FIELDS.map((row) => row.seed)).size).toBe(FIELDS.length);
    expect(FIELDS).toHaveLength(17);
  });

  it.each(FIELDS)("$field: cut at $limit units, the emoji across the limit is dropped whole", async (row) => {
    render(<EventDetailsPanel open onClose={() => undefined} />);
    const input = await screen.findByDisplayValue(row.seed);

    const kept = "x".repeat(row.limit - 1);
    const typed = `${kept}\u{1F95C} tail`;
    // The first half of the emoji sits on the last unit the limit allows.
    expect(typed.length).toBeGreaterThan(row.limit);
    expect(typed.charCodeAt(row.limit - 1)).toBeGreaterThanOrEqual(0xd800);
    expect(typed.charCodeAt(row.limit - 1)).toBeLessThanOrEqual(0xdbff);

    fireEvent.change(input, { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });

    const patched = (patchMock.mock.calls[0] as unknown[] | undefined)?.[1] as { instructions: EventInstructions } | undefined;
    if (patched === undefined) throw new Error("expected a saved change");
    expect(row.read(patched.instructions)).toBe(kept);

    if (!row.logged) return;
    await waitFor(() => { expect(useActionLogStore.getState().entries.map((entry) => entry.intent)).toEqual(["event.details.update"]); });
    const payload = useActionLogStore.getState().entries[0]?.payload as { instructions: EventInstructions } | undefined;
    if (payload === undefined) throw new Error("expected a logged payload");
    expect(row.read(payload.instructions)).toBe(kept);
  });
});
