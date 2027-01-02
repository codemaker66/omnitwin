import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, SHEET_LINE_REFUSALS, type HallkeeperSheetV2, type SheetLineChange, type SheetLineChanges, type SheetPaperCheckResult } from "@omnitwin/types";
import { HallkeeperPage } from "../pages/HallkeeperPage.js";
import { __resetClockForTests } from "../lib/clock-offset.js";
import { forgetUnsentWords } from "../lib/unsent-words.js";
import { emptyDeviceStores } from "./device-store.js";
import { signIn } from "./floor-people.js";
import { LAYOUT, LECTERN, TABLE } from "./sheet-hall.js";

// ---------------------------------------------------------------------------
// The page of an approved sheet whose lines the venue changes, and the server
// behind it: the requests go through the page's own client to a server kept
// here, which lays its changes over the sheet as the API does (packages/api
// services/change-sheet-line.ts). For the suites of HallkeeperPage.change-line.
// ---------------------------------------------------------------------------

// A finger waits a moment between two presses: the page takes no second tap
// of the same one. Each tap here comes a second after the last, by the page's
// clock, and by then the page has been drawn.
const clock = performance.now.bind(performance);
const [draw, dontDraw] = [window.requestAnimationFrame.bind(window), window.cancelAnimationFrame.bind(window)];
const undrawn = new Map<number, FrameRequestCallback>();
let waited = 0;
function settleTheHand(): void {
  vi.spyOn(performance, "now").mockImplementation(() => clock() + waited);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => {
    const id = draw((at) => { undrawn.delete(id); frame(at); });
    undrawn.set(id, frame);
    return id;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => { undrawn.delete(id); dontDraw(id); });
}
/** A press of a finger that has waited since the last one. */
export function tap(element: Element): void {
  act(() => {
    for (const [id, frame] of [...undrawn]) {
      undrawn.delete(id);
      dontDraw(id);
      frame(performance.now());
    }
  });
  waited += 1_000;
  fireEvent.click(element);
}

export const EVENT = "00000000-0000-4000-8000-0000000000e1";
export const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

export interface Sent { readonly key: string; readonly body: Readonly<Record<string, unknown>> }
type Answer = Response | Promise<Response>;

/** The server: twelve tables with a note and a lectern in version 3, and what was changed on it since. */
export function openHall(first: Partial<SheetLineChanges> = {}) {
  const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  settleTheHand();
  const plan = { [TABLE]: { qty: 12, notes: "Near the stage" }, [LECTERN]: { qty: 1, notes: "" } };
  const hall = {
    version: 3, mayChange: true, made: [] as SheetLineChange[], sent: [] as Sent[], looked: [] as unknown[], reads: 0, ticks: [] as Readonly<Record<string, unknown>>[],
    checked: {} as Record<string, string>, quantities: {} as Record<string, number>, beforeNote: {} as Record<string, string>,
    /** Another answer than the server's own to a press; a rejection is a lost answer. */
    onPress: null as ((sent: Sent, own: () => Response) => Answer) | null,
    onRead: null as (() => Answer | null) | null,
    onTick: null as (() => Answer) | null,
    /** What the public check answers of the sheet as it was served; null while its sheets carry no check. "by its lines": as the API tells it. */
    check: null as SheetPaperCheckResult | "by its lines" | null,
    more: first as Partial<SheetLineChanges> | null,
    /** The lines that the version in force has. */
    lines: [TABLE, LECTERN] as readonly (keyof typeof plan)[],
    /** A colleague's change, on a page of their own. */
    colleague(rowKey: keyof typeof plan, quantity: number, more: Partial<SheetLineChange> = {}): void { add(rowKey, quantity, { by: "Graham", ...more }); },
    refuse: (status: number, code: string, error: string, details?: unknown): Response => json({ error, code, details }, status),
    sheet,
  };
  function now(rowKey: keyof typeof plan) {
    const own = hall.made.filter((change) => change.rowKey === rowKey);
    const noted = own.filter((change) => change.note !== undefined).at(-1);
    return { quantity: own.at(-1)?.nowQuantity ?? plan[rowKey].qty, notes: noted?.note?.now ?? plan[rowKey].notes, last: own.at(-1)?.number ?? 0, noteChanged: noted !== undefined };
  }
  function add(rowKey: keyof typeof plan, quantity: number, more: Partial<SheetLineChange> = {}): void {
    hall.made = [...hall.made, {
      number: hall.made.length + 1, rowKey, name: rowKey === TABLE ? "Round table" : "Lectern", zone: "Centre", wasQuantity: now(rowKey).quantity, nowQuantity: quantity,
      why: null, by: "Elaine", mine: false, at: new Date().toISOString(), ...more,
    }];
  }
  const markOf = (): string => String(hall.made.length).padStart(16, "0");
  function sheet(): HallkeeperSheetV2 {
    const row = (key: keyof typeof plan, name: string) => ({ key, name, category: "table", qty: now(key).quantity, afterDepth: 0, isAccessory: false, notes: now(key).notes });
    return HallkeeperSheetV2Schema.parse({
      config: { id: LAYOUT, name: "First dinner", guestCount: 120, layoutStyle: "dinner-rounds" },
      venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
      space: { name: "Test room", widthM: 21, lengthM: 10.5, heightM: 6 },
      timing: null, instructions: null, diagramUrl: null, floorPlan: null, webViewUrl: `https://example.test/hallkeeper/${LAYOUT}`,
      phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: hall.lines.map((key) => row(key, key === TABLE ? "Round table" : "Lectern")) }] }],
      totals: { entries: [{ name: "Round table", category: "table", qty: 12 }], totalRows: 2, totalItems: 13 },
      generatedAt: new Date().toISOString(), approval: { version: hall.version, approvedAt: ago(600), approverName: "Venue manager" },
      ...(hall.check === null ? {} : { paperCheck: { url: `https://venviewer.test/sheet-check?s=${LAYOUT}&v=3&h=${"a".repeat(16)}&l=${markOf()}`, qr: { size: 21, rows: Array.from({ length: 21 }, () => "0".repeat(21)) } } }),
      ...(hall.more === null ? {} : { lineChanges: {
        version: hall.version, eventId: EVENT, mayChange: hall.mayChange, made: hall.made, otherPlans: [],
        lines: ([TABLE, LECTERN] as const).filter((key) => now(key).last > 0).map((key) => ({ rowKey: key, onPlan: plan[key].qty, noteChanged: now(key).noteChanged, last: now(key).last, ...(now(key).noteChanged ? { approvedNote: plan[key].notes } : {}) })),
        ...hall.more,
      } satisfies SheetLineChanges }),
    });
  }
  function take(sent: Sent): Response {
    const rowKey = sent.body["rowKey"] === LECTERN ? LECTERN : TABLE;
    if (hall.made.some((change) => change.press === sent.key)) return json({ data: { change: 1, sheet: sheet() } });
    const says = now(rowKey);
    if (says.last !== sent.body["read"]) {
      const last = hall.made.find((change) => change.number === says.last);
      return hall.refuse(409, SHEET_LINE_REFUSALS.changedSince, "Changed since.", { quantity: says.quantity, note: says.notes, by: last?.by ?? null, at: last?.at ?? new Date().toISOString(), last: says.last });
    }
    const note = sent.body["note"];
    add(rowKey, Number(sent.body["quantity"]), { mine: true, press: sent.key, ...(typeof note === "string" ? { note: { was: says.notes, now: note } } : {}), why: typeof sent.body["why"] === "string" ? sent.body["why"] : null });
    return json({ data: { change: hall.made.length, sheet: sheet() } }, 201);
  }
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "https://hall.test");
    const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>;
    if (url.pathname.endsWith("/v2")) { hall.reads += 1; return await hall.onRead?.() ?? json({ data: sheet() }); }
    if (url.pathname.endsWith("/public/sheet-check")) {
      if (hall.check !== "by its lines") return json(hall.check);
      return json(url.searchParams.get("l") === markOf() ? { state: "current", version: 3 } : { state: "superseded", currentVersion: 3, lines: "changed" });
    }
    if (url.pathname.endsWith("/line-changes/looked")) { hall.looked.push(body); hall.more = {}; return new Response(null, { status: 204 }); }
    if (url.pathname.endsWith("/line-changes")) {
      const sent: Sent = { key: new Headers(init?.headers).get("idempotency-key") ?? "", body };
      hall.sent.push(sent);
      return hall.onPress === null ? take(sent) : hall.onPress(sent, () => take(sent));
    }
    if (url.pathname.endsWith("/progress")) {
      if (init?.method !== "PATCH") return json({ data: { configId: LAYOUT, eventId: EVENT, linkedEvents: 1, checked: hall.checked, quantities: hall.quantities, beforeNote: hall.beforeNote } });
      hall.ticks.push(body);
      if (hall.onTick !== null) return hall.onTick();
      return json({ data: { configId: LAYOUT, eventId: EVENT, rowKey: body["rowKey"], checked: body["checked"], checkedAt: new Date().toISOString(), quantity: body["quantity"] ?? null } });
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  }));
  return hall;
}

/** Opens the sheet at its address: from its event, or from none. */
export function openSheet(eventId: string | null = EVENT): void {
  render(<MemoryRouter initialEntries={[`/hallkeeper/${LAYOUT}${eventId === null ? "" : `?eventId=${eventId}`}`]}>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
}
export const changeButton = (name = "Round table"): Promise<HTMLElement> => screen.findByRole("button", { name: `Change ${name}, Centre` });
export const field = (): HTMLInputElement => screen.getByRole("textbox", { name: "Round table: how many now?" });
export const row = (): HTMLElement => {
  const line = document.querySelector<HTMLElement>(`[data-row-key="${TABLE}"]`);
  if (line === null) throw new Error("the line is not on the page");
  return line;
};
/** Presses the button of this name, with the hand settled. */
export const press = (name: string): void => { tap(screen.getByRole("button", { name })); };
/** Another part of the list is in view: the line is not. */
export const lookElsewhere = (): void => { fireEvent.change(screen.getByRole("searchbox", { name: "Find a setup item" }), { target: { value: "Lectern" } }); };
/** What the line says of the words that wait for it, as its button says it too. */
export const waits = async (): Promise<string> => document.getElementById((await changeButton()).getAttribute("aria-describedby") ?? "none")?.textContent ?? "";
/** Whether the browser would ask before a reload. */
export const asksBeforeReload = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
export const STILL_HERE = "What you typed is not sent. It is still here when you press Change again.";

/** The line's form open, with this number typed. */
export async function typed(number: string): Promise<void> {
  tap(await changeButton());
  fireEvent.change(field(), { target: { value: number } });
}
export const paper = (): string => document.querySelector(".hk-print-only")?.textContent ?? "";
export const CLOCK = "(?:yesterday )?\\d{2}:\\d{2}";

/** What the open form says of its press. */
export const said = (): string => within(screen.getByRole("form")).getByRole("alert").textContent ?? "";
/** What is read aloud of a line once it was changed. */
export const spoken = (): string => document.querySelector(".hkf-spoken")?.textContent ?? "";
/** What is said in sight of a line whose form is not there to say it. */
export const inSight = (): string | null => document.querySelector(".hkf-line-news[role=alert]")?.textContent ?? null;
/** The mark above the sheet. */
export const mark = (): HTMLElement | null => document.querySelector<HTMLElement>(".hkf-provenance .hk-standing");
/** An answer that never comes. */
export const lost = (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch"));

/** Thirteen was pressed and no answer came, and the sheet could not be read either. `there`: the server has it all the same. */
export async function inDoubt(there: boolean): Promise<ReturnType<typeof openHall>> {
  const hall = openHall();
  openSheet();
  await typed("13");
  hall.onPress = (_sent, own) => { if (there) own(); return lost(); };
  hall.onRead = () => lost();
  press("Change to 13");
  await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
  hall.onPress = null;
  hall.onRead = null;
  return hall;
}

/** After each case: nothing of it is on the page, on the device or in the page's memory. */
export async function clearTheHall(): Promise<void> {
  cleanup();
  forgetUnsentWords();
  signIn(null);
  undrawn.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  __resetClockForTests();
  await emptyDeviceStores();
}
