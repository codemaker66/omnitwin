import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { InventoryWindowForm } from "../InventoryWindowForm.js";
import { InventoryClockContext, type InventoryWindowDraft } from "../inventory-window.js";

afterEach(cleanup);

function form(initial: InventoryWindowDraft, timeZone: string | null = "Europe/London"): { readonly onAssess: ReturnType<typeof vi.fn>; readonly onChange: ReturnType<typeof vi.fn> } {
  const onAssess = vi.fn(); const onChange = vi.fn();
  render(<InventoryClockContext.Provider value={timeZone}><InventoryWindowForm initial={initial}
    onAssess={onAssess} onChange={onChange} disabled={false} busy={false} /></InventoryClockContext.Provider>);
  return { onAssess, onChange };
}
function type(label: string, value: string): void { fireEvent.change(screen.getByLabelText(label), { target: { value } }); }
function assess(): void { fireEvent.click(screen.getByRole("button", { name: "Assess demand" })); }

const SEPTEMBER: InventoryWindowDraft = { startsAt: "2026-09-06T11:00:00.000Z", endsAt: "2026-09-06T12:00:00.000Z" };

describe("InventoryWindowForm", () => {
  it("requires a valid window before requesting an assessment", () => {
    const { onAssess } = form({ startsAt: SEPTEMBER.endsAt, endsAt: SEPTEMBER.startsAt });
    assess();
    expect(onAssess).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("end must be after");
  });

  it("invalidates prior choices on edits and sends exact instants after review", () => {
    const { onAssess, onChange } = form(SEPTEMBER);
    type("Until", "2026-09-06T14:00");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onAssess).not.toHaveBeenCalled();
    assess();
    expect(onAssess).toHaveBeenCalledWith({ startsAt: "2026-09-06T11:00:00.000Z", endsAt: "2026-09-06T13:00:00.000Z" });
  });

  it.each(["Europe/London", "America/New_York", "Asia/Tokyo"])("reads and shows the clock of a venue in %s, whatever the device's own", (timeZone) => {
    const { onAssess } = form(SEPTEMBER, timeZone);
    type("From", "2027-01-10T09:00"); type("Until", "2027-01-10T10:00");
    expect(screen.getByLabelText<HTMLInputElement>("From").value).toBe("2027-01-10T09:00");
    expect(screen.getByText(`The venue's own time: ${timeZone}.`)).toBeTruthy();
    assess();
    const from = { "Europe/London": "2027-01-10T09:00:00.000Z", "America/New_York": "2027-01-10T14:00:00.000Z", "Asia/Tokyo": "2027-01-10T00:00:00.000Z" }[timeZone];
    expect(onAssess.mock.calls[0]?.[0]).toMatchObject({ startsAt: from });
  });

  it("asks which one, in the hour that happens twice, and sends the one chosen", () => {
    const { onAssess } = form(SEPTEMBER);
    type("From", "2026-10-25T01:30"); type("Until", "2026-10-25T04:00");
    const which = screen.getByLabelText<HTMLSelectElement>("Which 01:30, as the clocks go back");
    // Winter's offset is written "GMT" by some engines and "GMT+0" by others.
    expect(Array.from(which.options).map((option) => (option.textContent ?? "").replace(/GMT\+0$/u, "GMT"))).toEqual([
      "The first: 25 Oct 2026, 01:30 GMT+1", "The second: 25 Oct 2026, 01:30 GMT"]);
    assess();
    fireEvent.change(which, { target: { value: which.options[1]?.value } });
    expect(screen.getByLabelText<HTMLInputElement>("From").value).toBe("2026-10-25T01:30");
    assess();
    // Changing the minutes stays in the hour that was chosen.
    type("From", "2026-10-25T01:45");
    assess();
    expect(onAssess.mock.calls.map(([window]) => (window as InventoryWindowDraft).startsAt)).toEqual([
      "2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z", "2026-10-25T01:45:00.000Z"]);
  });

  it("keeps what is typed while the year is still being written", () => {
    const { onAssess } = form(SEPTEMBER);
    // A date field reports 0002, then 0020 and 0202, on the way to 2026.
    for (const year of ["0002", "0020", "0202", "2026"]) {
      type("From", `${year}-10-24T01:30`);
      expect(screen.getByLabelText<HTMLInputElement>("From").value).toBe(`${year}-10-24T01:30`);
    }
    type("Until", "2026-10-24T04:00");
    assess();
    expect(onAssess).toHaveBeenCalledWith({ startsAt: "2026-10-24T00:30:00.000Z", endsAt: "2026-10-24T03:00:00.000Z" });
  });

  it("never blames the clocks for a year that is wrong", () => {
    const { onAssess } = form(SEPTEMBER);
    type("From", "0202-10-24T01:30");
    assess();
    expect(screen.getByRole("alert").textContent).toBe("Choose a window of at most 31 days.");
    cleanup();
    // Chrome's date field takes a fifth digit; this environment's drops it, so the text is given.
    const long = form({ ...SEPTEMBER, startsAt: "12026-10-24T01:30" });
    assess();
    expect(screen.getByRole("alert").textContent).toBe("Enter valid start and end dates and times.");
    expect([...onAssess.mock.calls, ...long.onAssess.mock.calls]).toEqual([]);
  });

  it("says why a time the clocks skip cannot be used", () => {
    const { onAssess } = form(SEPTEMBER);
    type("From", "2027-03-28T01:30"); type("Until", "2027-03-28T04:00");
    assess();
    expect(onAssess).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("There is no 01:30 at the venue that night: the clocks go forward. Choose another time.");
  });

  it("does not take a time on the device's clock while the venue's is not known", () => {
    const { onAssess } = form(SEPTEMBER, null);
    expect(screen.getByLabelText("From").hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/once the venue's own time has been read/u)).toBeTruthy();
    assess();
    expect(onAssess).toHaveBeenCalledWith(SEPTEMBER);
  });
});
