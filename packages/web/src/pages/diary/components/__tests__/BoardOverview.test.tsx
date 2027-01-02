import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { CalendarBookingEntry, CalendarEntry, ConflictSeverity } from "@omnitwin/types";
import { BoardOverview } from "../BoardOverview.js";
import { boardRange, dayColumns } from "../../lib/board-time.js";
import { bookingStateLabel, bookingTimeLabel, entriesForDay } from "../../lib/board-overview.js";
import { describedBy, nameOf, namesMissingTheirWords } from "../../../../test/control-names.js";

const entry: CalendarBookingEntry = {
  entryType: "booking", id: "short-booking", spaceId: "room", kind: "ink", status: "active", state: "ink",
  title: "Arrival and audiovisual accessibility briefing", startsAt: "2026-09-07T08:00:00Z", endsAt: "2026-09-07T08:15:00Z",
  rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
  eventId: null, eventType: "meeting", seriesId: null, guestCount: 0,
};
const range = boardRange(Date.parse("2026-09-07T12:00Z"), "week");
const rooms = [{ id: "room", name: "Unmapped room", slug: "unmapped-room", sortOrder: 0 }];
afterEach(cleanup);

describe("BoardOverview", () => {
  it("retains a complete accessible short-booking title and exact times, with genuine mouse and keyboard opening", () => {
    const onOpenBooking = vi.fn();
    render(<BoardOverview rooms={rooms} entries={[entry]} range={range} nowMs={range.fromMs}
      conflictSeverity={new Map()} onOpenBooking={onOpenBooking} onOpenDay={vi.fn()} />);
    // Named by what the card shows, in its order; where and for whom follow as its description.
    const card = screen.getByRole("button", { name: "Arrival and audiovisual accessibility briefing 09:00–09:15 Confirmed" });
    expect(screen.getByText(entry.title)).toBeDefined();
    expect(screen.getByText("09:00–09:15")).toBeDefined();
    expect(`${nameOf(card)} ${describedBy(card)}`).not.toContain("guests");
    expect(card.getAttribute("title")).toContain(entry.title);
    fireEvent.click(card); fireEvent.keyDown(card, { key: "Enter" }); fireEvent.keyDown(card, { key: " " });
    expect(onOpenBooking.mock.calls).toEqual([[entry], [entry], [entry]]);
    expect(card.getAttribute("style")).toBeNull();
    expect(document.querySelector("[data-diary-lane]")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
  });
  it("pictures a room and gives its reception figure at Trades Hall only: another venue's Grand Hall has neither", () => {
    const hall = [{ id: "room", name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }];
    const board = (venueSlug: string | undefined): void => {
      render(<BoardOverview venueSlug={venueSlug} rooms={hall} entries={[]} range={range} nowMs={range.fromMs}
        conflictSeverity={new Map()} onOpenBooking={vi.fn()} onOpenDay={vi.fn()} />);
    };
    board("trades-hall-glasgow");
    expect(document.querySelector("img")?.getAttribute("src")).toBe("/images/venue/ladder/grand-hall-room-480.webp");
    expect(screen.getByText("250 reception")).toBeDefined();
    for (const elsewhere of ["merchants-house", undefined]) {
      cleanup();
      board(elsewhere);
      expect(screen.getByRole("heading", { name: "Grand Hall" })).toBeDefined();
      expect(document.querySelector("img")).toBeNull();
      expect(screen.queryByText(/reception/u)).toBeNull();
    }
  });
  it("leaves a guest count nobody has stated off the card, and says a stated one", () => {
    // An event holds 0 until someone gives a count: 0 is not a count of guests.
    const unstated = { ...entry, id: "unstated", clientName: "Fiona MacLeod", guestCount: 0 };
    const stated = { ...entry, id: "stated", clientName: "Fiona MacLeod", guestCount: 120, startsAt: "2026-09-08T08:00:00Z", endsAt: "2026-09-08T08:15:00Z" };
    render(<BoardOverview rooms={rooms} entries={[unstated, stated]} range={range} nowMs={range.fromMs}
      conflictSeverity={new Map()} onOpenBooking={vi.fn()} onOpenDay={vi.fn()} />);
    const card = (id: string): Element | null => document.querySelector(`[data-booking-id='${id}']`);
    const dot = " · ";
    expect(card("unstated")?.getAttribute("title")).toBe([entry.title, "09:00–09:15", "Confirmed", "Fiona MacLeod"].join(dot));
    expect(describedBy(card("unstated"))).toBe("Fiona MacLeod");
    expect(card("stated")?.getAttribute("title")).toBe([entry.title, "09:00–09:15", "Confirmed", "Fiona MacLeod", "120 guests"].join(dot));
    expect(describedBy(card("stated"))).toBe("Fiona MacLeod, 120 guests");
  });

  it("says a viewing as a viewing on its own quiet card, with no option or decision (migration 0100)", () => {
    const viewing = { ...entry, id: "show", kind: "viewing" as const, state: "viewing" as const, title: "Fraser show-round",
      eventType: null, decisionAt: "2026-09-08T11:00:00Z", startsAt: "2026-09-08T10:00:00Z", endsAt: "2026-09-08T11:00:00Z" };
    render(<BoardOverview rooms={rooms} entries={[viewing]} range={range} nowMs={Date.parse("2026-09-07T08:00:00Z")}
      conflictSeverity={new Map([["show", "warning"]])} onOpenBooking={vi.fn()} onOpenDay={vi.fn()} />);
    const card = document.querySelector("[data-booking-id='show']");
    expect(card?.classList.contains("is-viewing")).toBe(true);
    expect(card?.querySelector(".diary-overview-status")?.textContent).toBe("Viewing");
    expect(card?.querySelector(".diary-option")).toBeNull();
    expect(card?.querySelector(".diary-overview-age")).toBeNull();
    // A viewing's warning (a confirmed booking in the room then) is a review, never a block.
    expect(card?.querySelector(".diary-overview-warning")?.textContent).toBe("Review");
  });
  it("keeps overnight cards individually addressable, with one stable focus anchor", () => {
    const overnight = { ...entry, startsAt: "2026-09-07T22:00Z", endsAt: "2026-09-09T02:00Z" };
    render(<BoardOverview rooms={rooms} entries={[overnight]} range={range} nowMs={range.fromMs}
      conflictSeverity={new Map([[entry.id, "warning"]])} onOpenBooking={vi.fn()} onOpenDay={vi.fn()} />);
    const cards = document.querySelectorAll("[data-booking-id='short-booking']");
    expect(cards).toHaveLength(3);
    expect(new Set(Array.from(cards, (card) => card.id)).size).toBe(3);
    expect(document.querySelectorAll("#diary-block-short-booking")).toHaveLength(1);
    expect(screen.getAllByText("Continues")).toHaveLength(2);
    expect(screen.getAllByText("Review")).toHaveLength(3);
  });
  it("names a live hold's option in copper, and its decision once a week or less remains", () => {
    // Monday 7 September 2026, 09:00 BST.
    const nowMs = Date.parse("2026-09-07T08:00:00Z");
    const hold = { ...entry, kind: "hold" as const, state: "hold" as const, eventType: "wedding" };
    const entries: readonly CalendarEntry[] = [
      entry,
      { ...hold, id: "wedding", title: "MacLeod wedding", rank: 1, decisionAt: "2026-09-09T11:00:00Z", startsAt: "2026-09-12T12:00:00Z", endsAt: "2026-09-12T21:30:00Z" },
      { ...hold, id: "ceilidh", title: "Robertson ceilidh", rank: 2, decisionAt: "2026-10-01T11:00:00Z", startsAt: "2026-09-11T16:00:00Z", endsAt: "2026-09-11T21:00:00Z" },
      { ...hold, id: "released", title: "Released lunch", status: "released", state: "released", rank: 1, decisionAt: "2026-09-09T11:00:00Z",
        startsAt: "2026-09-10T11:00:00Z", endsAt: "2026-09-10T13:00:00Z" },
    ];
    render(<BoardOverview rooms={rooms} entries={entries} range={range} nowMs={nowMs}
      conflictSeverity={new Map()} onOpenBooking={vi.fn()} onOpenDay={vi.fn()} />);
    const card = (id: string): Element | null => document.querySelector(`[data-booking-id='${id}']`);
    expect(card("wedding")?.querySelector(".diary-overview-status")?.textContent).toBe("Provisional · 1st option");
    expect(card("wedding")?.querySelector(".diary-option")?.textContent).toBe("1st option");
    expect(card("wedding")?.querySelector(".diary-overview-age")?.textContent).toBe("Decides in 2 days");
    expect(nameOf(card("wedding") as HTMLElement)).toMatch(/Decides in 2 days$/u);
    // Further off than a week, the option alone.
    expect(card("ceilidh")?.querySelector(".diary-option")?.textContent).toBe("2nd option");
    expect(card("ceilidh")?.querySelector(".diary-overview-age")).toBeNull();
    // A confirmed booking and a released hold carry neither.
    for (const id of ["short-booking", "released"]) {
      expect(card(id)?.querySelector(".diary-option, .diary-overview-age")).toBeNull();
    }
    expect(card("released")?.querySelector(".diary-overview-status")?.textContent).toBe("Released");
  });

  it("is one Tab stop, today's heading until a place is landed on, and the place after", () => {
    // Wednesday 9 September 2026, 11:00 BST.
    const nowMs = Date.parse("2026-09-09T10:00:00Z");
    const view = render(<BoardOverview rooms={rooms} entries={[entry]} range={range} nowMs={nowMs}
      conflictSeverity={new Map()} onOpenBooking={vi.fn()} onOpenDay={vi.fn()} onCreateOnDay={vi.fn()} />);
    const stops = (): Element[] => Array.from(document.querySelectorAll("[tabindex='0']"));
    const said = (stop: Element): string => `${nameOf(stop as HTMLElement)}: ${describedBy(stop)}`;
    expect(stops().map(said)).toEqual([expect.stringMatching(/^Wed,? 9 Sept?\s*Today: Open in Day view$/u)]);
    // The summaries region is no second stop: its places are reachable.
    expect(screen.getByRole("region", { name: "Room and day booking summaries" }).hasAttribute("tabindex")).toBe(false);
    const card = screen.getByRole("button", { name: /^Arrival and audiovisual accessibility briefing\s/u });
    act(() => { card.focus(); });
    expect(stops()).toEqual([card]);
    // A booking the board no longer shows gives the stop back to today's heading.
    view.rerender(<BoardOverview rooms={rooms} entries={[]} range={range} nowMs={nowMs}
      conflictSeverity={new Map()} onOpenBooking={vi.fn()} onOpenDay={vi.fn()} onCreateOnDay={vi.fn()} />);
    expect(stops().map(said)).toEqual([expect.stringMatching(/^Wed,? 9 Sept?\s*Today: Open in Day view$/u)]);
  });

  it("moves across the days, down a square's stack and across rooms, and to a row's ends", () => {
    const other = { id: "other-room", name: "Second room", slug: "second-room", sortOrder: 1 };
    const booked = (id: string, spaceId: string, startsAt: string, endsAt: string): CalendarBookingEntry =>
      ({ ...entry, id, title: id, spaceId, startsAt, endsAt });
    render(<BoardOverview rooms={[...rooms, other]} range={range} nowMs={range.fromMs} conflictSeverity={new Map()}
      onOpenBooking={vi.fn()} onOpenDay={vi.fn()} onCreateOnDay={vi.fn()} entries={[
        booked("breakfast", "room", "2026-09-07T07:00:00Z", "2026-09-07T09:00:00Z"),
        booked("lunch", "room", "2026-09-07T11:00:00Z", "2026-09-07T13:00:00Z"),
        booked("ceilidh", other.id, "2026-09-08T18:00:00Z", "2026-09-08T22:00:00Z"),
      ]} />);
    const press = (key: string, ctrlKey = false): string | null => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key, ctrlKey });
      const focused = document.activeElement;
      return focused instanceof HTMLElement ? nameOf(focused) : null;
    };
    act(() => { screen.getByRole("button", { name: /^Mon/u }).focus(); });
    expect(press("ArrowDown")).toMatch(/^breakfast\s/u);
    expect(press("ArrowDown")).toMatch(/^lunch\s/u);
    expect(press("ArrowDown")).toMatch(/^New booking — Unmapped room, Mon/u);
    expect(press("ArrowDown")).toMatch(/^New booking — Second room, Mon/u);
    expect(press("ArrowRight")).toMatch(/^ceilidh\s/u);
    expect(press("ArrowUp")).toMatch(/^New booking — Unmapped room, Tue/u);
    expect(press("End")).toMatch(/^New booking — Unmapped room, Sun/u);
    expect(press("Home")).toMatch(/^breakfast\s/u);
    expect(press("End", true)).toMatch(/^New booking — Second room, Sun/u);
    expect(press("Home", true)).toMatch(/^Mon/u);
    // At an edge a key goes nowhere, and the arrows are the grid's own.
    expect(press("ArrowLeft")).toMatch(/^Mon/u);
    expect(fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowUp" })).toBe(false);
    expect(Array.from(document.querySelectorAll("[tabindex='0']"))).toEqual([document.activeElement]);
  });

  it("opens a venue-local day using the actual day boundary", () => {
    const onOpenDay = vi.fn();
    render(<BoardOverview rooms={rooms} entries={[entry]} range={range} nowMs={range.fromMs}
      conflictSeverity={new Map()} onOpenBooking={vi.fn()} onOpenDay={onOpenDay} />);
    fireEvent.click(screen.getByRole("button", { name: /^Mon /u }));
    expect(onOpenDay).toHaveBeenCalledWith(dayColumns(range)[0]?.startMs);
  });

  it("does no work for a parent render with unchanged props, and redraws for new entries", () => {
    // Every booking card reads its conflict severity while rendering.
    class CountingSeverity extends Map<string, ConflictSeverity> {
      reads = 0;
      override get(key: string): ConflictSeverity | undefined {
        this.reads += 1;
        return super.get(key);
      }
    }
    const conflictSeverity = new CountingSeverity();
    const props = { rooms, entries: [entry], range, nowMs: range.fromMs, conflictSeverity, onOpenBooking: vi.fn(), onOpenDay: vi.fn() };
    const view = render(<BoardOverview {...props} />);
    expect(conflictSeverity.reads).toBe(1);
    view.rerender(<BoardOverview {...props} />);
    expect(conflictSeverity.reads).toBe(1);
    view.rerender(<BoardOverview {...props} entries={[{ ...entry, title: "Moved briefing" }]} />);
    expect(conflictSeverity.reads).toBe(2);
    expect(screen.getByRole("button", { name: /^Moved briefing\s*09:00–09:15\s*Confirmed/u })).toBeDefined();
  });

  it("lays out every room × day cell exactly as the per-cell computation, with its labels", () => {
    const other = { id: "other-room", name: "Second room", slug: "second-room", sortOrder: 1 };
    const entries: readonly CalendarEntry[] = [
      { ...entry, id: "overnight", startsAt: "2026-09-07T22:45:00Z", endsAt: "2026-09-08T01:00:00Z", clientName: "Fiona MacLeod" },
      { ...entry, id: "B-tie", spaceId: other.id, kind: "hold", state: "hold", rank: 2, startsAt: "2026-09-09T16:00:00Z", endsAt: "2026-09-09T18:00:00Z" },
      { ...entry, id: "a-tie", spaceId: other.id, kind: "prospect", state: "prospect", startsAt: "2026-09-09T16:00:00Z", endsAt: "2026-09-12T10:00:00Z" },
      { ...entry, id: "released", status: "released", state: "released", kind: "hold", startsAt: "2026-09-10T10:00:00Z", endsAt: "2026-09-10T12:00:00Z" },
      { entryType: "phase", id: "phase", spaceId: other.id, eventId: "event", eventName: "Setup-only event", name: "Setup",
        startsAt: "2026-09-09T15:00:00Z", endsAt: "2026-09-09T15:30:00Z", sortOrder: 0 },
      entry,
    ];
    const allRooms = [...rooms, other];
    render(<BoardOverview rooms={allRooms} entries={entries} range={range} nowMs={range.fromMs}
      conflictSeverity={new Map()} onOpenBooking={vi.fn()} onOpenDay={vi.fn()} />);
    const days = dayColumns(range);
    for (const room of allRooms) {
      const cells = document.querySelectorAll(`[data-diary-room="${room.id}"] .diary-overview-cell`);
      expect(cells).toHaveLength(days.length);
      days.forEach((day, column) => {
        const expected = entriesForDay(entries, room.id, day);
        const cell = cells[column];
        expect(Array.from(cell?.children ?? [], (card) => card.getAttribute("data-booking-id") ?? `phase:${card.querySelector("strong")?.textContent ?? ""}`))
          .toEqual(expected.map((item) => (item.entryType === "booking" ? item.id : `phase:${item.name}`)));
        for (const item of expected) {
          if (item.entryType !== "booking") continue;
          const card = cell?.querySelector(`[data-booking-id="${item.id}"]`);
          expect(card?.querySelector("time")?.textContent).toBe(bookingTimeLabel(item));
          // Named by the booking, its time and state; its square, a group, is
          // named for the room and the day, which the booking does not repeat.
          const named = nameOf(card as HTMLElement);
          expect(named.startsWith(item.title)).toBe(true);
          expect(named).toContain(bookingTimeLabel(item));
          expect(named).toContain(bookingStateLabel(item));
          expect(cell?.getAttribute("aria-label")).toBe(`${room.name}, ${day.label}`);
          expect(describedBy(card)).not.toContain(room.name);
        }
      });
    }
    // One stable focus anchor per booking, on its first visible day.
    expect(document.querySelector("#diary-block-a-tie")?.closest(".diary-overview-cell")).toBe(
      document.querySelectorAll(`[data-diary-room="other-room"] .diary-overview-cell`)[2],
    );
    expect(document.querySelectorAll("[data-booking-id='a-tie']")).toHaveLength(4);
  });
});

describe("BoardOverview names each control by the words it shows", () => {
  it("calls each day and each booking by what it shows, in its order, with today and a conflict on the face", () => {
    const hold = { ...entry, id: "wedding", kind: "hold" as const, state: "hold" as const, rank: 1, title: "MacLeod wedding",
      decisionAt: "2026-09-11T11:00:00Z", startsAt: "2026-09-10T11:00:00Z", endsAt: "2026-09-10T15:00:00Z" };
    render(<BoardOverview rooms={rooms} entries={[entry, hold]} range={range} nowMs={Date.parse("2026-09-09T10:00:00Z")}
      conflictSeverity={new Map<string, ConflictSeverity>([["wedding", "blocking"]])} onOpenBooking={vi.fn()} onOpenDay={vi.fn()} onCreateOnDay={vi.fn()} />);
    expect(namesMissingTheirWords(screen.getByRole("region", { name: "Room and day booking summaries" }))).toEqual([]);
  });
});

describe("BoardOverview's room-and-day squares", () => {
  // Each square is a group named for its room and day; a plain block may not
  // carry a name, so a screen reader was given none.
  it("is a group named for its room and day", () => {
    render(<BoardOverview rooms={rooms} entries={[entry]} range={range} nowMs={range.fromMs}
      conflictSeverity={new Map()} onOpenBooking={vi.fn()} onOpenDay={vi.fn()} />);
    const monday = dayColumns(range)[0]?.label ?? "";
    expect(screen.getByRole("group", { name: `Unmapped room, ${monday}` }).classList.contains("diary-overview-cell")).toBe(true);
    for (const cell of document.querySelectorAll(".diary-overview-cell")) expect(cell.getAttribute("role")).toBe("group");
  });
});
