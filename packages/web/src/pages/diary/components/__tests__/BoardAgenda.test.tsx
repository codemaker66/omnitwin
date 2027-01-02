import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { CalendarBookingEntry, CalendarEntry, CalendarPhaseEntry } from "@omnitwin/types";
import { BoardAgenda } from "../BoardAgenda.js";
import { boardRange, dayColumns } from "../../lib/board-time.js";
import { describedBy, namesMissingTheirWords } from "../../../../test/control-names.js";
import { BOARD_COPY } from "../../board-copy.js";

// ---------------------------------------------------------------------------
// The week on a phone (roadmap N3): day by day, each day's bookings in time
// order across the rooms.
// ---------------------------------------------------------------------------

const HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const rooms = [
  { id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
  { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
];
// The week of Monday 14 September 2026; now is Wednesday 16th, 09:00 BST.
const range = boardRange(Date.parse("2026-09-16T12:00:00.000Z"), "week");
const NOW = Date.parse("2026-09-16T08:00:00.000Z");

function booking(id: string, overrides: Partial<CalendarBookingEntry> & Pick<CalendarBookingEntry, "startsAt" | "endsAt">): CalendarBookingEntry {
  return {
    entryType: "booking", id, spaceId: HALL, kind: "ink", status: "active", state: "ink", title: id, eventType: null,
    rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
    eventId: null, seriesId: null, ...overrides,
  };
}

const DINNER = booking("Hammermen dinner", { startsAt: "2026-09-17T17:00:00.000Z", endsAt: "2026-09-17T22:00:00.000Z" });
const CEILIDH = booking("Robertson ceilidh", {
  spaceId: SALOON, kind: "hold", state: "hold", rank: 2, startsAt: "2026-09-17T16:00:00.000Z", endsAt: "2026-09-17T21:00:00.000Z",
});
const OVERNIGHT = booking("late-reception", { title: "Late reception", startsAt: "2026-09-18T21:00:00.000Z", endsAt: "2026-09-19T01:00:00.000Z" });
const SET_UP: CalendarPhaseEntry = {
  entryType: "phase", id: "set-up", spaceId: HALL, eventId: "00000000-0000-4000-8000-0000000000e1", eventName: "Hammermen dinner",
  name: "Set-up", startsAt: "2026-09-17T13:00:00.000Z", endsAt: "2026-09-17T16:00:00.000Z", sortOrder: 0,
};

afterEach(cleanup);

function renderAgenda(entries: readonly CalendarEntry[], extra: Partial<Parameters<typeof BoardAgenda>[0]> = {}): {
  onOpenBooking: ReturnType<typeof vi.fn>; onOpenDay: ReturnType<typeof vi.fn>;
} {
  const onOpenBooking = vi.fn();
  const onOpenDay = vi.fn();
  render(<BoardAgenda rooms={rooms} entries={entries} range={range} nowMs={NOW} conflictSeverity={new Map()}
    onOpenBooking={onOpenBooking} onOpenDay={onOpenDay} {...extra} />);
  return { onOpenBooking, onOpenDay };
}

/** Each day as read: its name, then each row's lines. */
function days(): { readonly day: string; readonly rows: string[][] }[] {
  return Array.from(document.querySelectorAll(".diary-agenda-day")).map((day) => ({
    day: day.querySelector(".diary-agenda-dayname > span")?.textContent ?? "",
    rows: Array.from(day.querySelectorAll(".diary-agenda-booking, .diary-agenda-phase, .diary-agenda-free")).map((row) =>
      row.classList.contains("diary-agenda-free") ? [row.textContent ?? ""] : Array.from(row.children).map((line) => line.textContent ?? "")),
  }));
}

describe("BoardAgenda", () => {
  it("reads the week day by day, each day's bookings in time order across the rooms", () => {
    renderAgenda([DINNER, CEILIDH, SET_UP]);
    const week = days();
    expect(week.map((day) => day.day)).toEqual(dayColumns(range).map((day) => day.label));
    expect(week[3]).toEqual({ day: dayColumns(range)[3]?.label, rows: [
      ["14:00–17:00", "Set-up", "Grand Hall · Occupancy footprint · Hammermen dinner"],
      ["17:00–22:00", "Robertson ceilidh", "Saloon · Provisional · 2nd option"],
      ["18:00–23:00", "Hammermen dinner", "Grand Hall · Confirmed"],
    ] });
    expect(week[0]?.rows).toEqual([["Nothing booked."]]);
    // Today is marked where it falls.
    expect(document.querySelector(".diary-agenda-day.is-today .diary-agenda-dayname small")?.textContent).toBe("Today");
  });

  it("says a viewing as a viewing, edged in its own colour, with no option (migration 0100)", () => {
    const viewing = booking("Fraser show-round", {
      spaceId: SALOON, kind: "viewing", state: "viewing", startsAt: "2026-09-17T10:00:00.000Z", endsAt: "2026-09-17T11:00:00.000Z",
    });
    renderAgenda([viewing]);
    expect(days()[3]?.rows).toEqual([["11:00–12:00", "Fraser show-round", "Saloon · Viewing"]]);
    const row = document.getElementById(`diary-block-${viewing.id}`);
    expect(row?.classList.contains("is-viewing")).toBe(true);
    // Named by what the row shows, in its order; the day follows as its description.
    expect(screen.getByRole("button", { name: "Fraser show-round Saloon · Viewing" })).toBe(row);
    expect(describedBy(row)).toBe(`11:00–12:00, ${dayColumns(range)[3]?.label ?? ""}`);
  });

  it("says nothing of empty days while the week is on its way", () => {
    renderAgenda([], { pending: true });
    expect(screen.queryByText("Nothing booked.")).toBeNull();
    expect(days()).toHaveLength(7);
  });

  it("shows a booking past midnight on both days, with one focus anchor", () => {
    renderAgenda([OVERNIGHT]);
    const rows = document.querySelectorAll("[data-booking-id='late-reception']");
    expect(rows).toHaveLength(2);
    expect(document.querySelectorAll("#diary-block-late-reception")).toHaveLength(1);
    expect(rows[1]?.textContent).toContain("continues from the day before");
  });

  it("opens a booking, a day, and a new booking on a day", () => {
    const onCreateOnDay = vi.fn();
    const { onOpenBooking, onOpenDay } = renderAgenda([DINNER], { onCreateOnDay });
    fireEvent.click(screen.getByRole("button", { name: "Hammermen dinner Grand Hall · Confirmed", description: `18:00–23:00, ${dayColumns(range)[3]?.label ?? ""}` }));
    expect(onOpenBooking).toHaveBeenCalledWith(DINNER);
    const thursday = dayColumns(range)[3];
    fireEvent.click(screen.getByRole("button", { name: thursday?.label ?? "", description: "Open in Day view" }));
    expect(onOpenDay).toHaveBeenCalledWith(thursday?.startMs);
    fireEvent.click(screen.getByRole("button", { name: `Add a booking on ${thursday?.label ?? ""}` }));
    expect(onCreateOnDay).toHaveBeenCalledWith(HALL, thursday?.startMs);
  });

  it("names a live hold's option in copper, and its decision once a week or less remains", () => {
    renderAgenda([DINNER, { ...CEILIDH, decisionAt: "2026-09-17T11:00:00.000Z" }]);
    const ceilidh = screen.getByRole("button", { name: "Robertson ceilidh Saloon · Provisional · 2nd option Decides tomorrow" });
    expect(ceilidh.querySelector(".diary-option")?.textContent).toBe("2nd option");
    expect(ceilidh.querySelector(".diary-agenda-age")?.textContent).toBe("Decides tomorrow");
    const dinner = screen.getByRole("button", { name: "Hammermen dinner Grand Hall · Confirmed" });
    expect(dinner.querySelector(".diary-option, .diary-agenda-age")).toBeNull();
  });

  it("says in words that a hold can be confirmed by the venue's rule (T-1116)", () => {
    renderAgenda([DINNER, CEILIDH], { readyIds: new Set([CEILIDH.id, DINNER.id]) });
    expect(screen.getByRole("button", { name: /^Robertson ceilidh — .*, Ready to confirm$/u }).textContent).toContain("Ready to confirm");
    expect(screen.getByRole("button", { name: /^Hammermen dinner — Confirmed/u }).textContent).not.toContain("Ready to confirm");
  });

  it("offers no Add to a role that cannot write", () => {
    renderAgenda([DINNER]);
    expect(screen.queryByRole("button", { name: /^Add a booking on/u })).toBeNull();
  });
});

describe("BoardAgenda names each control by the words it shows", () => {
  it("calls each day and each booking by what it shows, in its order", () => {
    renderAgenda([DINNER, { ...CEILIDH, decisionAt: "2026-09-17T11:00:00.000Z" }, OVERNIGHT], { onCreateOnDay: vi.fn() });
    expect(namesMissingTheirWords(screen.getByRole("region", { name: BOARD_COPY.agenda.label }))).toEqual([]);
  });
});

describe("BoardAgenda's days", () => {
  // The Diary's title is the page's first-level heading; each day comes next,
  // a second-level heading, with no level skipped.
  it("heads each day at the second level", () => {
    renderAgenda([DINNER]);
    const days = screen.getAllByRole("heading", { level: 2 });
    expect(days).toHaveLength(7);
    expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(0);
  });
});
