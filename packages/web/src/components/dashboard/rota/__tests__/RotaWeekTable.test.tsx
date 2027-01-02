import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaffUnavailabilitySchema, type RotaShift, type StaffUnavailability } from "@omnitwin/types";
import { RotaDayList, RotaWeekTable } from "../RotaWeekTable.js";
import { JAMIE, MORAG, UNFILLED_BAR, rotaWeek, shift } from "./rota-fixtures.js";
import { nameOf } from "../../../../test/control-names.js";

afterEach(() => { cleanup(); });

// Sunday 4 October 22:00 to Monday 5 October 02:00, on the week that starts that Monday.
const SUNDAY_NIGHT = shift({
  id: "00000000-0000-4000-8000-0000000000c1", staffMemberId: MORAG, role: "bar", status: "published", breakMinutes: 0,
  startsAt: "2026-10-04T21:00:00.000Z", endsAt: "2026-10-05T01:00:00.000Z", publishedAt: "2026-10-01T09:00:00.000Z",
});
const TO_MIDNIGHT = shift({
  id: "00000000-0000-4000-8000-0000000000c2", staffMemberId: MORAG, role: "bar", status: "published", breakMinutes: 0,
  startsAt: "2026-10-06T17:00:00.000Z", endsAt: "2026-10-06T23:00:00.000Z", publishedAt: "2026-10-01T09:00:00.000Z",
});

function absence(id: string, startsAt: string, endsAt: string): StaffUnavailability {
  return StaffUnavailabilitySchema.parse({ id, staffMemberId: JAMIE, startsAt, endsAt, reason: "unavailable", note: null });
}

function table(week: Parameters<typeof rotaWeek>[0], onOpenShift: ((shift: RotaShift) => void) | null = null): HTMLElement {
  render(<RotaWeekTable week={rotaWeek(week)} functions={null} today="2026-10-05" selectedShiftId={null}
    onOpenShift={onOpenShift} onAdd={null} onOpenPerson={null} />);
  return screen.getByRole("table");
}

function cellOf(person: string, weekday: string): HTMLElement {
  const column = screen.getAllByRole("columnheader").findIndex((header) => header.getAttribute("aria-label")?.startsWith(weekday) === true);
  const cell = within(screen.getByText(person).closest("tr") ?? document.body).getAllByRole("cell")[column];
  if (cell === undefined) throw new Error(`no ${weekday} cell for ${person}`);
  return cell;
}

describe("a shift that runs past midnight", () => {
  it("opens from the day it ends too, and says when it ends and where it began", () => {
    const open = vi.fn();
    table({ shifts: [SUNDAY_NIGHT] }, open);
    const chip = within(cellOf("Morag Sinclair", "Monday")).getByRole("button");
    expect(chip.textContent).toBe("Until 02:00Bar · Grand Hall · from Sun");
    expect(chip.getAttribute("aria-label")).toMatch(/^Until 02:00 on Monday 5 October: Morag Sinclair, Sunday 4 October, 22:00 to 02:00 the next day/u);
    fireEvent.click(chip);
    expect(open.mock.calls[0]?.[0]).toMatchObject({ id: SUNDAY_NIGHT.id });
  });

  it("is on the list of both its days on a phone, and counted once in the week", () => {
    const list = (day: string): void => {
      cleanup();
      render(<RotaDayList week={rotaWeek({ shifts: [SUNDAY_NIGHT, UNFILLED_BAR] })} functions={null} today="2026-10-05" selectedShiftId={null}
        onOpenShift={vi.fn()} onAdd={null} onOpenPerson={null} day={day} onDayChange={vi.fn()} />);
    };
    list("2026-10-05");
    expect(screen.getByRole("button", { name: /^Until 02:00 on Monday 5 October/u })).toBeTruthy();
    expect(screen.getAllByRole("tab").map((tab) => nameOf(tab, "tab").split(", ")[1])).toEqual([
      "1 shift", "0 shifts", "0 shifts", "0 shifts", "0 shifts", "1 shift", "0 shifts"]);
    list("2026-10-10");
    expect(screen.getByRole("button", { name: /^Unfilled, Saturday 10 October/u })).toBeTruthy();
    list("2026-10-11");
    expect(screen.getByRole("button", { name: /^Until 00:30 on Sunday 11 October/u })).toBeTruthy();
  });

  it("stays off the next day when it ends at midnight", () => {
    table({ shifts: [TO_MIDNIGHT] }, vi.fn());
    expect(within(cellOf("Morag Sinclair", "Tuesday")).getByRole("button").textContent).toContain("18:00–00:00");
    expect(within(cellOf("Morag Sinclair", "Wednesday")).queryByRole("button")).toBeNull();
  });

  it("gives each week only the hours worked in it", () => {
    table({ shifts: [SUNDAY_NIGHT] });
    expect(screen.getByText("2 h this week")).toBeTruthy();
  });
});

describe("a day with two absences", () => {
  it("shows both, and one that ends at midnight only on its own day", () => {
    table({
      shifts: [],
      unavailability: [
        absence("00000000-0000-4000-8000-0000000000d1", "2026-10-07T08:00:00.000Z", "2026-10-07T10:00:00.000Z"),
        absence("00000000-0000-4000-8000-0000000000d2", "2026-10-07T13:00:00.000Z", "2026-10-07T15:00:00.000Z"),
        absence("00000000-0000-4000-8000-0000000000d3", "2026-10-08T17:00:00.000Z", "2026-10-08T23:00:00.000Z"),
      ],
    });
    expect(cellOf("Jamie Kerr", "Wednesday").textContent).toBe("Unavailable 09:00–11:00Unavailable 14:00–16:00");
    expect(cellOf("Jamie Kerr", "Thursday").textContent).toBe("Unavailable from 18:00");
    expect(cellOf("Jamie Kerr", "Friday").textContent).toBe("");
  });
});
