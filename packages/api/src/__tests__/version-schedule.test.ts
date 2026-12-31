import { describe, expect, it } from "vitest";
import { quoteMoney, type Schedule } from "@omnitwin/types";
import { paymentCases } from "@omnitwin/types/schedule-cases";
import { heldSchedule } from "../services/version-schedule.js";

// ---------------------------------------------------------------------------
// The payments that a save stores, worked out from the quote as it is stored
// and held against what the page sent. The made-up versions are those that the
// page is asked for too (web, payments-draft.test.ts).
// ---------------------------------------------------------------------------

describe("the payments a save stores", () => {
  it("are what the page showed in a thousand made-up versions, with VAT in their prices or on top", () => {
    for (const { basis, lines, eventDay, today, totalMinor, parts } of paymentCases(1_000)) {
      const money = quoteMoney(basis, lines.map(({ quantity, unitAmountMinor, treatment }) => ({ lineTotalMinor: quantity * unitAmountMinor, treatment })), today);
      expect(money.totalMinor).toBe(totalMinor);
      expect(heldSchedule({ parts: [...parts] }, money.totalMinor, eventDay, today)).toEqual({ is: "whole", schedule: { parts } });
    }
  });

  it("are not stored for a quote a penny more, nor for an event a day later", () => {
    let days = 0;
    for (const { eventDay, today, totalMinor, parts } of paymentCases(200)) {
      const sent: Schedule = { parts: [...parts] };
      expect(heldSchedule(sent, totalMinor + 1, eventDay, today)).toMatchObject({ is: "refused", status: 409, body: { code: "SCHEDULE_CHANGED" } });
      if (eventDay === null || !parts.some(({ due }) => due.on === "before_event" || due.on === "after_event")) continue;
      days += 1;
      expect(heldSchedule(sent, totalMinor, null, today)).toEqual({ is: "another day" });
    }
    expect(days).toBeGreaterThan(50);
  });
});
