import { describe, expect, it } from "vitest";
import { defaultInventoryWindow, inventoryClockTime, inventoryInstantsAt, inventoryTime, inventoryWindowInput, localInventoryInstant } from "../inventory-window.js";

describe("inventory assessment window", () => {
  it("distinguishes exact occupied instants during the repeated DST hour", () => {
    const first = inventoryTime("2026-10-25T00:30:00.000Z", "Europe/London");
    const second = inventoryTime("2026-10-25T01:30:00.000Z", "Europe/London");
    expect(first).not.toBe(second);
    expect(first).toContain("GMT+1");
    expect(second).toContain("GMT");
  });
  it("defaults to a future hour and a seven-day window", () => {
    const now = new Date("2026-09-05T10:24:32.000Z");
    const result = inventoryWindowInput(defaultInventoryWindow(now));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(Date.parse(result.data.startsAt)).toBeGreaterThan(now.getTime());
    expect(Date.parse(result.data.endsAt) - Date.parse(result.data.startsAt)).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it.each([
    ["the first of the two", "2027-10-31T00:20:00.000Z", "2027-10-31T01:00:00.000Z"],
    ["the last of summer time", "2027-10-31T00:45:00.000Z", "2027-10-31T01:00:00.000Z"],
    ["the second of the two", "2027-10-31T01:20:00.000Z", "2027-10-31T02:00:00.000Z"],
  ])("opens on the next hour, not an earlier one of the same name, in %s", (_hour, now, startsAt) => {
    expect(inventoryWindowInput(defaultInventoryWindow(new Date(now)))).toMatchObject({ success: true, data: { startsAt } });
  });

  it("keeps the exact instants of an earlier window", () => {
    const at = new Date("2026-10-25T01:30:00.000Z");
    const result = inventoryWindowInput({ startsAt: localInventoryInstant(at), endsAt: localInventoryInstant(new Date(at.getTime() + 3_600_000)) });
    expect(result).toEqual({ success: true, data: { startsAt: "2026-10-25T01:30:00.000Z", endsAt: "2026-10-25T02:30:00.000Z" } });
  });

  it("finds one instant for a time on the venue's clock, two when it happens twice and none when it is skipped", () => {
    expect(inventoryInstantsAt("2027-01-10T09:00", "Europe/London")).toEqual(["2027-01-10T09:00:00.000Z"]);
    expect(inventoryInstantsAt("2027-07-10T00:15", "Europe/London")).toEqual(["2027-07-09T23:15:00.000Z"]);
    expect(inventoryInstantsAt("2026-10-25T01:30", "Europe/London")).toEqual(["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"]);
    expect(inventoryInstantsAt("2026-10-25T02:00", "Europe/London")).toEqual(["2026-10-25T02:00:00.000Z"]);
    expect(inventoryInstantsAt("2027-03-28T01:30", "Europe/London")).toEqual([]);
    expect(inventoryInstantsAt("2026-11-01T01:30", "America/New_York")).toEqual(["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"]);
    expect(inventoryClockTime("2026-10-25T00:00:00.000Z", "Europe/Paris")).toBe("2026-10-25T02:00");
  });

  it.each(["0001-01-01T00:00", "0202-10-24T01:30", "9999-12-31T23:59"])("reads a year that is still being typed, or mistyped, without failing: %s", (clockTime) => {
    const [found] = inventoryInstantsAt(clockTime, "Europe/London");
    expect(inventoryClockTime(found ?? "", "Europe/London")).toBe(clockTime);
  });

  it.each(["", "2026-02-30T10:00", "2026-09-05", "not a date"])("rejects an incomplete or impossible start %s", (startsAt) => {
    expect(inventoryInstantsAt(startsAt, "Europe/London")).toEqual([]);
    expect(inventoryWindowInput({ startsAt, endsAt: "2026-10-01T12:00:00.000Z" }).success).toBe(false);
  });

  it("rejects an end before the start", () => {
    expect(inventoryWindowInput({ startsAt: "2026-09-06T12:00:00.000Z", endsAt: "2026-09-06T11:00:00.000Z" }).success).toBe(false);
  });
  it("rejects an assessment longer than 31 days", () => {
    expect(inventoryWindowInput({ startsAt: "2026-09-06T12:00:00.000Z", endsAt: "2026-11-06T12:00:00.000Z" }))
      .toMatchObject({ success: false, message: "Choose a window of at most 31 days." });
  });
});
