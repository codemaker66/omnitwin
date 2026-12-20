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
  await within(footer()).findByRole("button", { name: "Replace with mine" });
  return within(footer()).getByRole("group", { name: /^These details changed/u });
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

// Random walks on the real sheet with the API's own merge. The oracle knows the fields, what the sheet has shown in
// each, and what its notice said; it knows nothing of how the merge or the sheet decide.
type Field = "special" | "access" | "note";
const FIELDS: readonly Field[] = ["special", "access", "note"];
const TITLE: Record<Field, string> = { special: "Special instructions", access: "Access & load-in notes", note: "Dietary" };
const read = (i: EventInstructions): Record<Field, string> => ({ special: i.specialInstructions, access: i.accessNotes, note: i.dietary?.otherAllergies ?? "" });
function put(i: EventInstructions, field: Field, value: string): EventInstructions {
  if (field === "special") return { ...i, specialInstructions: value };
  if (field === "access") return { ...i, accessNotes: value };
  return { ...i, dietary: { ...(i.dietary ?? emptyDietarySummary()), otherAllergies: value } };
}
const ORDER: readonly Field[] = ["special", "access", "note"];
/** The three text areas of the sheet, in the order it shows them; none while it loads. */
function areas(): Partial<Record<Field, HTMLTextAreaElement>> {
  const all = Array.from(document.querySelectorAll("textarea"));
  const out: Partial<Record<Field, HTMLTextAreaElement>> = {};
  for (const area of all) {
    const placeholder = area.getAttribute("placeholder") ?? "";
    if (placeholder.startsWith("Service entrance")) out.access = area;
    else if (placeholder.startsWith("One guest: shellfish")) out.note = area;
    else out.special ??= area;
  }
  return out;
}

describe("random walks", () => {
  it("never replaces a colleague's words that this person neither saw nor was told of, and always settles", async () => {
    const violations: Record<string, unknown[]> = {};
    const count: Record<string, number> = {};
    const bump = (what: string): void => { count[what] = (count[what] ?? 0) + 1; };
    const walks = 240;
    for (let walk = 0; walk < walks; walk += 1) {
      let seed = 7919 * (walk + 1);
      const rnd = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
      let n = 0;
      const trail: string[] = [];
      const seen: Record<Field, Set<string>> = { special: new Set(), access: new Set(), note: new Set() };
      const bad = (what: string, more: unknown): void => { bump(`VIOLATION ${what}`); (violations[what] ??= []).length < 3 && violations[what]?.push({ walk, more, trail: trail.slice(-12) }); };
      stored = { ...EMPTY, specialInstructions: "O-special", accessNotes: "O-access", dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "O-note" } };
      sent = [];
      let wantsClosed = false;
      let told = "", pressedOver = false, overtake: (() => void) | null = null, loseAnswer = false, fail = false;
      patchMock.mockReset().mockImplementation(async (_id: string, body: { instructions: EventInstructions }, _signal: AbortSignal | undefined, options: Options): Promise<object> => {
        await Promise.resolve();
        overtake?.(); overtake = null;
        if (fail) { fail = false; throw new ApiError(0, "TEST ONLY failure", "NETWORK_ERROR"); }
        const before = read(stored as EventInstructions);
        const mine = read(body.instructions), base = read(options.instructionsBase);
        const answer = write(body, options);
        const after = read(stored as EventInstructions);
        // This person's own words that the save did not carry are gone, or were replaced by a colleague's since.
        for (const field of FIELDS) if (/^P/u.test(after[field]) && after[field] !== mine[field]) bad("words this person had taken back out stay on the layout", { field, mine: mine[field], base: base[field], after: after[field] });
        for (const field of FIELDS) {
          if (mine[field] !== base[field] && after[field] !== mine[field]) bad("this person's own change dropped by a save that went through", { field, base: base[field], mine: mine[field], after: after[field] });
          if (before[field].startsWith("C") && after[field] !== before[field] && !seen[field].has(before[field]) && !(pressedOver && told.includes(TITLE[field]))) bad("a colleague's words replaced unseen and untold", { field, theirs: before[field], after: after[field], base: base[field], told, pressedOver });
          if (before[field].startsWith("C") && after[field] !== before[field]) bump("a colleague's words replaced knowingly");
        }
        bump(pressedOver ? "landed over a collision" : "landed");
        if (loseAnswer) { loseAnswer = false; bump("answer lost"); throw new ApiError(0, "TEST ONLY lost answer", "NETWORK_ERROR"); }
        return answer;
      });
      const look = (): void => {
        const now = areas();
        for (const field of FIELDS) { const value = now[field]?.value; if (value !== undefined) seen[field].add(value); }
        const notice = within(footer()).queryByRole("group", { name: /^These details changed/u })?.textContent ?? null;
        if (notice !== null) told = notice;
        // "Saved at" beside words older than the layout's, with nobody having written since, is counted.
        const says = footer().textContent ?? "";
        if (/Saved at/u.test(says) && stored !== null) { const held = read(stored); if (ORDER.some((field) => now[field] !== undefined && now[field]?.value !== held[field])) bump("'Saved at' beside words that are not the layout's"); }
      };
      let opens = 0, opening = true;
      getConfigMock.mockReset().mockImplementation(() => {
        opens += 1;
        if (!opening && rnd() < 0.1) { bump("the layout could not be read again"); return Promise.reject(new ApiError(0, "TEST ONLY failed read", "NETWORK_ERROR")); }
        if (!opening) bump("read again after an unanswered save");
        return Promise.resolve({ id: "cfg-evt", venueId: "venue-1", userId: owner, metadata: stored === null ? null : json({ instructions: stored }) });
      });
      const colleague = (): void => { const field = pick(FIELDS); stored = put(stored as EventInstructions, field, `C${String((n += 1))}`); trail.push(`colleague ${field}=C${String(n)}`); };
      const onClose = (): void => { wantsClosed = true; };
      const sheet = render(<EventDetailsPanel open onClose={onClose} />);
      const ready = async (): Promise<void> => { await waitFor(() => { expect(areas().access).toBeDefined(); }); opening = false; await settled(); look(); };
      await ready();
      const typeIn = (): void => {
        const field = pick(FIELDS), area = areas()[field];
        if (area === undefined) return;
        const back = rnd() < 0.3;
        const value = back ? pick([...seen[field]]) : `P${String((n += 1))}`;
        trail.push(`${back ? "put back" : "type"} ${field}=${value}`);
        fireEvent.change(area, { target: { value } });
      };
      const pressIf = (name: string): boolean => {
        look();
        const button = within(footer()).queryByRole("button", { name });
        if (button === null || button.hasAttribute("disabled")) return false;
        pressedOver = name === "Replace with mine";
        trail.push(`press ${name}`);
        fireEvent.click(button);
        return true;
      };
      for (let step = 0; step < 16; step += 1) {
        const what = rnd();
        if (what < 0.3) typeIn();
        else if (what < 0.48) colleague();
        else if (what < 0.94) {
          const how = rnd();
          if (how < 0.12) { fail = true; trail.push("(the next save fails)"); } else if (how < 0.24) { loseAnswer = true; trail.push("(the next answer is lost)"); } else if (how < 0.42) overtake = colleague;
          const which = rnd();
          if (which < 0.15 && within(footer()).queryByRole("button", { name: "Use what is saved" }) !== null) {
            const shown = areas();
            const before = Object.fromEntries(FIELDS.map((field) => [field, shown[field]?.value]));
            pressIf("Use what is saved");
            const after = areas();
            for (const field of FIELDS) { const value = after[field]?.value; if (value !== undefined) seen[field].add(value); }
            for (const field of FIELDS) if (after[field]?.value !== before[field] && !told.includes(TITLE[field])) bad("using what is saved changed a field the notice did not name", { field, before: before[field], after: after[field]?.value });
            bump("used what is saved");
          } else if (which > 0.85) {
            const shown = areas();
            const meant = Object.fromEntries(FIELDS.map((field) => [field, shown[field]?.value ?? ""])) as Record<Field, string>;
            wantsClosed = false;
            pressIf("Close");
            if (pressIf("Save and close")) bump("pressed save and close");
            await settled();
            if (within(footer()).queryByRole("alertdialog") === null && !wantsClosed) look();
            if (wantsClosed) {
              bump("closed");
              const held = read(stored as EventInstructions);
              for (const field of FIELDS) if (/^P/u.test(held[field]) && held[field] !== meant[field]) bad("closed with words this person had taken back out still on the layout", { field, meant: meant[field], held: held[field] });
              for (const field of FIELDS) if (/^P/u.test(meant[field]) && held[field] !== meant[field] && !held[field].startsWith("C")) bad("closed as saved with typing that is not on the layout", { field, meant: meant[field], held: held[field] });
              sheet.rerender(<EventDetailsPanel open={false} onClose={onClose} />); opening = true;
              sheet.rerender(<EventDetailsPanel open onClose={onClose} />);
              told = "";
              await ready();
            } else pressIf("Keep editing");
          }
          const pressed = (rnd() < 0.6 && pressIf("Replace with mine")) || pressIf("Save");
          if (pressed && rnd() < 0.25) { typeIn(); trail.push("(typed while it was on its way)"); }
          await settled();
          fail = false; loseAnswer = false; overtake = null;
        } else {
          trail.push("closed and opened again");
          sheet.rerender(<EventDetailsPanel open={false} onClose={onClose} />); opening = true;
          sheet.rerender(<EventDetailsPanel open onClose={onClose} />);
          told = "";
          await ready();
        }
        look();
      }
      // Nobody writes any more: a Save, and at most two presses over a collision, settle the sheet.
      for (let press = 0; press < 8 && within(footer()).queryByText("Unsaved changes") !== null; press += 1) {
        if (!pressIf("Replace with mine")) pressIf("Save");
        await settled();
        look();
      }
      const now = areas(), held = read(stored as EventInstructions);
      expect(opens).toBeGreaterThan(0);
      for (const field of FIELDS) if (/^P/u.test(held[field]) && now[field]?.value !== held[field]) bad("ended with words this person had taken back out on the layout", { field, shown: now[field]?.value, held: held[field] });
      if (within(footer()).queryByText("Unsaved changes") !== null) bad("never settles", { footer: footer().textContent });
      else if (/Saved at/u.test(footer().textContent ?? "") && FIELDS.some((field) => now[field]?.value !== held[field])) bump("ended on 'Saved at' beside words that are not the layout's");
      cleanup();
    }
    saw("[walks]", { walks, count });
    for (const [what, list] of Object.entries(violations)) saw(`[walks] ${what}`, list);
    expect(violations).toEqual({});
  }, 900_000);
});
