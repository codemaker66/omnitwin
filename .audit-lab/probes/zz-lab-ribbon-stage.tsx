// Lab stage, never in the repository: the real When ribbon, in the planner's own box for it (the reference viewer's
// "Booking time" panel, with the planner's style sheets), the API answered in the page. One evening booking in the Grand
// Hall, confirmed, or provisional with ?kind=hold; the event's eight default phases, a guest count, and a price, so the
// foot carries the price as a planner's laptop shows it (?price=none: the venue's sheet has no slot, so the note shows).
// window.ribbonStage.refuseSaves makes the next phase saves refused; priceDelayMs (or ?priceDelay=) holds each price
// that long, and saveDelayMs each phase save, so the work on them can be seen. A move of the booking is stored, and its
// phases move with it, as the API does; a confirmation is stored. Behind the ribbon a stand-in for the room counts the
// presses that reach it (window.ribbonStage.roomPresses), and one planner key, M, counts its runs (plannerKeys).
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import {
  BookingSchema,
  CalendarResponseSchema,
  EventPhaseGraphSchema,
  EventPhaseSchema,
  PriceEstimateResponseSchema,
  type EventPhase,
  type EventPhaseMove,
} from "@omnitwin/types";
import "./global.css";
import "./components/editor/cockpit/PlannerCockpit.css";
import "./components/editor/cockpit/ReferenceViewer.css";
import { WhenRibbon } from "./components/editor/cockpit/WhenRibbon.js";
import { useAuthStore } from "./stores/auth-store.js";
import { registerKeyBindings } from "./lib/planner-keys.js";
import { apiDefaultPhases } from "./components/editor/cockpit/__tests__/event-phase-fixtures.js";

const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
const ASKED = new URLSearchParams(location.search);
let KIND: "hold" | "ink" = ASKED.get("kind") === "hold" ? "hold" : "ink";
const NO_SLOT = ASKED.get("price") === "none";
const START = "2027-03-10T18:30:00.000Z";
const END = "2027-03-10T23:30:00.000Z";
const MADE = "2027-01-01T09:00:00.000Z";

const stage = { refuseSaves: false, saves: 0, priceDelayMs: Number(ASKED.get("priceDelay") ?? "0"), saveDelayMs: 0, bookingMoves: 0, confirmations: 0, roomPresses: 0, plannerKeys: 0 };
// One of the planner's own keys, as the planner binds them: M counts in plannerKeys each time it runs.
registerKeyBindings([{ keys: [{ code: "KeyM" }], run: () => { stage.plannerKeys += 1; } }]);
(window as unknown as { ribbonStage: typeof stage }).ribbonStage = stage;

let phases: EventPhase[] = apiDefaultPhases(EVENT);
let startsAt = START;
let endsAt = END;
let made = 0;

function graph(): unknown {
  return EventPhaseGraphSchema.parse({
    event: {
      id: EVENT, venueId: VENUE, createdBy: null, name: "Chamber dinner", eventType: "dinner", status: "draft",
      startsAt, endsAt, guestCount: 80, clientName: null, notes: null, createdAt: MADE, updatedAt: MADE,
    },
    phases,
    scenarios: [],
    layoutVariants: [],
    configurationLinks: [],
    phaseLayoutSnapshots: [],
  });
}

function calendar(from: string, to: string): unknown {
  return CalendarResponseSchema.parse({
    venueId: VENUE,
    range: { from, to },
    rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries: [{
      entryType: "booking", id: BOOKING, spaceId: ROOM, kind: KIND, status: "active", state: KIND,
      title: "Chamber dinner", eventType: "dinner", startsAt, endsAt, rank: null, jointFlag: false,
      decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: EVENT, seriesId: null,
      eventName: "Chamber dinner", guestCount: 80,
    }],
    conflicts: {
      conflicts: [],
      checks: {
        inkDoubleBook: { status: "checked" },
        holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
      },
    },
    turnaroundRules: [],
  });
}

const NO_PRICE = PriceEstimateResponseSchema.parse({ lineItems: [], subtotal: 0, modifiers: [], total: 0, currency: "GBP" });
const PRICE = PriceEstimateResponseSchema.parse({
  lineItems: [{ ruleName: "Evening hire", description: "Grand Hall, evening", amount: 1250 }],
  subtotal: 1250,
  modifiers: [],
  total: 1250,
  currency: "GBP",
});

function moved(move: EventPhaseMove): EventPhase[] {
  let next = phases.map((phase) => {
    const change = move.changes.find((candidate) => candidate.phaseId === phase.id);
    return change === undefined ? phase : { ...phase, startsAt: change.write.startsAt, durationMinutes: change.write.durationMinutes, spaceId: change.write.spaceId };
  });
  const create = move.create;
  if (create !== undefined) {
    made += 1;
    next = [...next, EventPhaseSchema.parse({
      id: `00000000-0000-4000-8000-${(0x900 + made).toString(16).padStart(12, "0")}`, eventId: EVENT,
      spaceId: create.spaceId ?? null, templateKey: create.templateKey ?? null, name: create.name, sortOrder: next.length,
      startsAt: create.startsAt ?? null, durationMinutes: create.durationMinutes, guestCount: null, opsTasksCount: 0,
      reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Density not checked",
      staffConflictsStatus: "not_checked", staffConflictsLabel: "Staff conflicts not checked", notes: null,
      createdAt: MADE, updatedAt: MADE,
    })];
  }
  return next;
}

function booking(): unknown {
  return BookingSchema.parse({
    id: BOOKING, venueId: VENUE, spaceId: ROOM, eventId: EVENT, kind: KIND, status: "active", state: KIND,
    title: "Chamber dinner", eventType: "dinner", startsAt, endsAt, rank: null, jointFlag: false, decisionAt: null,
    ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null, notes: null, createdBy: null,
    enquiryId: null, createdAt: MADE, updatedAt: MADE,
  });
}

/** The booking moved: its phases go with it, by the same span. */
function moveBookingTo(patch: { readonly startsAt?: string; readonly endsAt?: string }): void {
  const by = patch.startsAt === undefined ? 0 : Date.parse(patch.startsAt) - Date.parse(startsAt);
  startsAt = patch.startsAt ?? startsAt;
  endsAt = patch.endsAt ?? endsAt;
  phases = phases.map((phase) => phase.startsAt === null ? phase : { ...phase, startsAt: new Date(Date.parse(phase.startsAt) + by).toISOString() });
}

const answer = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(href, location.href);
  const method = (init?.method ?? "GET").toUpperCase();
  const path = url.pathname;
  try {
    if (path.endsWith(`/events/${EVENT}/phase-graph`)) return answer(200, { data: graph() });
    if (path.endsWith("/calendar")) return answer(200, { data: calendar(url.searchParams.get("from") ?? START, url.searchParams.get("to") ?? END) });
    if (path.endsWith(`/venues/${VENUE}/pricing/estimate`)) {
      if (stage.priceDelayMs > 0) await new Promise((resolve) => { setTimeout(resolve, stage.priceDelayMs); });
      return answer(200, { data: NO_SLOT ? NO_PRICE : PRICE });
    }
    if (path.endsWith(`/bookings/${BOOKING}/transition`) && method === "POST") {
      stage.confirmations += 1;
      KIND = "ink";
      return answer(200, { data: booking() });
    }
    if (path.endsWith(`/bookings/${BOOKING}`) && method === "PATCH") {
      stage.bookingMoves += 1;
      moveBookingTo(JSON.parse(String(init?.body)) as { readonly startsAt?: string; readonly endsAt?: string });
      return answer(200, { data: booking() });
    }
    if (path.endsWith(`/events/${EVENT}/phase-moves`) && method === "POST") {
      stage.saves += 1;
      if (stage.saveDelayMs > 0) await new Promise((resolve) => { setTimeout(resolve, stage.saveDelayMs); });
      if (stage.refuseSaves) return answer(403, { error: "Insufficient permissions", code: "FORBIDDEN" });
      phases = moved(JSON.parse(String(init?.body)) as EventPhaseMove);
      return answer(200, { data: { phases } });
    }
  } catch (error) {
    const shown = document.getElementById("stage-error");
    if (shown !== null) { shown.hidden = false; shown.textContent = `stage answer failed for ${method} ${path}: ${String(error)}`; }
    return answer(500, { error: "stage", code: "STAGE" });
  }
  if (url.origin === location.origin) return realFetch(input, init);
  return answer(404, { error: "Not on this stage", code: "NOT_FOUND" });
};

// The Diary's live channel never opens here: the ribbon reads on its own.
class QuietSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readyState = 0;
  onopen: unknown = null;
  onmessage: unknown = null;
  onclose: unknown = null;
  onerror: unknown = null;
  send(): void { /* never open */ }
  close(): void { this.readyState = 3; }
  addEventListener(): void { /* never fires */ }
  removeEventListener(): void { /* never fires */ }
}
(window as unknown as { WebSocket: unknown }).WebSocket = QuietSocket;

useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000ff", email: "", role: "staff", platformRole: "none", venueId: VENUE, name: "Office" });

const host = document.getElementById("stage");
if (host !== null) {
  createRoot(host).render(
    createElement(MemoryRouter, { initialEntries: [`/plan?eventId=${EVENT}`] },
      createElement("div", { className: "cockpit-shell reference-viewer" },
        createElement("div", { "data-testid": "stage-room", style: { position: "absolute", inset: 0 }, onPointerDown: () => { stage.roomPresses += 1; } }),
        createElement("details", { className: "reference-when-ribbon", open: true },
          createElement("summary", null, "Booking time"),
          createElement(WhenRibbon)))),
  );
}
