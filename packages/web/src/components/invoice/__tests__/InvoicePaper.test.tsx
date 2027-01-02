import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { InvoiceFrom } from "@omnitwin/types";
import { CONFERENCE, NOT_REGISTERED, TODAY, WEDDING, came, paperOf } from "../../../test/invoices.js";
import { InvoicePaper } from "../InvoicePaper.js";

// ---------------------------------------------------------------------------
// The paper of an invoice that is not issued: what it says above itself and at
// the head of each printed page, its figures to the penny, and what is not on it.
// ---------------------------------------------------------------------------

afterEach(cleanup);
const show = (of: InvoiceFrom, over: Partial<InvoiceFrom> = {}): string => {
  render(<InvoicePaper worked={paperOf(of, over)} beneath={<p>No bank details here.</p>} />);
  return screen.getByTestId("invoice-paper").textContent ?? "";
};
/** The rows as their cells say them, a figure with its name. */
const rows = (): readonly (readonly string[])[] => within(screen.getByRole("table")).getAllByRole("row").slice(2, -1).map((row) => [...row.children].map((cell) => cell.textContent ?? ""));

describe("the paper of an invoice, worked out", () => {
  it("says that it is not issued above itself and at the head of every printed page, and has no number and no day of issue", () => {
    const said = show(WEDDING);
    expect(said.startsWith("Not issued. Nothing has been sent, and no number is taken.")).toBe(true);
    expect(screen.getByRole("table").querySelector("thead tr")?.textContent).toBe("Not issued");
    expect(said).toContain("It is not an invoice until your accounts give it a number.");
    expect(said).not.toMatch(/Invoice number|Invoice no|Date of invoice|Issued on/iu);
  });

  it("has the deposit to the penny, whom it is from and to, what it is about and where it is paid", () => {
    const said = show(WEDDING);
    expect(rows()).toEqual([["Deposit for: Grand Hall hire; Dinner; Sound engineer · 20%", "Before VAT £2,685.37", "VAT £537.08", "With VAT £3,222.45"]]);
    for (const words of [
      "Riverbank Rooms Ltd", "Company number 01234567 · VAT number GB123456789", "Questions about this invoice: accounts@riverbank.example.test", "To Anna Example and Tom Example",
      "For: Anna and Tom's wedding, 5 June 2027", "Deposit, of £12,889.80 agreed in version 2", "Before VAT £2,685.37 · VAT at 20% £537.08", "To pay £3,222.45, by 3 March 2027",
      "Pay by bank transfer to Riverbank Rooms Ltd · sort code 12-34-56 · account number 12345678",
    ]) expect(said).toContain(words);
    expect(said).not.toContain("earlier payments");
  });

  it("lists the booking on the conference's last one, less the deposit, with a heading over each figure", () => {
    const said = show(CONFERENCE, { part: 2 });
    expect(screen.getAllByRole("columnheader").map((head) => head.textContent)).toEqual(["Not issued", "What it is for", "Qty", "Each, before VAT", "Before VAT", "VAT", "With VAT"]);
    expect(rows()).toEqual([
      ["Meeting room · exempt from VAT", "Quantity 1", "Each, before VAT £450.00", "Before VAT £450.00", "VAT none", "With VAT £450.00"],
      ["Lunch · 20%", "Quantity 40", "Each, before VAT £15.4167", "Before VAT £616.67", "VAT £123.33", "With VAT £740.00"],
      ["Technician · 20%", "Quantity 4", "Each, before VAT £29.1667", "Before VAT £116.67", "VAT £23.33", "With VAT £140.00"],
      ["Less the deposit · 20%", "", "Before VAT −£183.33", "VAT −£36.67", "With VAT −£220.00"],
      ["Less the deposit · exempt from VAT", "", "Before VAT −£112.50", "VAT none", "With VAT −£112.50"],
    ]);
    for (const words of ["At 20%: £550.01 and £109.99 VAT", "Exempt from VAT: £337.50", "The VAT is what is left of the £146.66 agreed for the whole booking.", "To pay £997.50, by 29 April 2027", "It takes the earlier payments as invoiced the way they were agreed."]) {
      expect(said).toContain(words);
    }
  });

  it("keeps the last row with the sums and all that follows them", () => {
    show(CONFERENCE, { part: 2 });
    const last = screen.getByRole("table").querySelector("tbody:last-of-type");
    expect(last?.className).toBe("inv-paper__last");
    expect([...last?.children ?? []].map((row) => row.textContent?.slice(0, 16))).toEqual(["Less the deposit", "At 20%: £550.01 "]);
  });

  it("has no word of VAT at a venue that is not registered", () => {
    for (const part of [1, 2, 3]) {
      expect(show(NOT_REGISTERED, { part })).not.toMatch(/VAT|tax/iu);
      cleanup();
    }
    show(NOT_REGISTERED);
    expect(rows().map((row) => row[1])).toEqual(["Amount £2,685.38"]);
  });

  it("says what came for it, its day of tax and what is left; and no day and no account once nothing is", () => {
    const part = show(WEDDING, { today: "2027-04-20", happened: [came(100_000)] });
    for (const words of ["Comes to £3,222.45", "Received 3 March 2027 by bank transfer: £1,000.00", "Left to pay £2,222.45, by", "account number 12345678", "Tax point"]) expect(part).toContain(words);
    expect(part).not.toContain("To pay £3,222.45");
    cleanup();
    const paid = show(WEDDING, { today: "2027-04-20", happened: [came(322_245)] });
    for (const words of ["Received 3 March 2027 by bank transfer: £3,222.45", "Nothing is left to pay.", "Tax point: 3 March 2027"]) expect(paid).toContain(words);
    expect(paid).not.toMatch(/, by \d|account number|No bank details here/u);
  });

  it("has each payment that came on a line of its own, and what is left after all of them", () => {
    render(<InvoicePaper worked={paperOf(WEDDING, { happened: [came(100_000), came(50_000, "2027-03-02", "in cash")] })} />);
    const text = screen.getByTestId("invoice-paper").textContent ?? "";
    expect(["Received 3 March 2027 by bank transfer: £1,000.00", "Received 2 March 2027 in cash: £500.00", "Left to pay £1,722.45, by 3 March 2027"].filter((words) => !text.includes(words))).toEqual([]);
  });

  it("says that there are no bank details in the place of them, and that a test is no invoice and has none", () => {
    expect(show(WEDDING, { payTo: null })).toContain("No bank details here.");
    cleanup();
    const test = show(WEDDING, { test: true, payTo: null });
    expect(test.startsWith("Test, not an invoice.")).toBe(true);
    expect(screen.getByRole("heading", { level: 5 }).textContent).toBe("Test, not an invoice");
    expect(screen.getByRole("table").querySelector("thead tr")?.textContent).toBe("Test, not an invoice");
    expect(test).not.toMatch(/No bank details here|account number|until your accounts/u);
  });

  it("leaves a row without a name of its own out of nothing: a booking without agreed payments is the whole that was agreed", () => {
    expect(show({ ...WEDDING, accepted: WEDDING.accepted === null ? null : { ...WEDDING.accepted, schedule: undefined } }, { dueOn: TODAY })).toContain("The £12,889.80 agreed in version 2");
  });
});
