import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../api/client.js";
import { OutOfDateProposals } from "../OutOfDateProposals.js";

// ---------------------------------------------------------------------------
// The proposals of an enquiry whose client has a version for a day the hall is
// not held for any more, in its panel (T-948).
// ---------------------------------------------------------------------------

const { readMock } = vi.hoisted(() => ({ readMock: vi.fn() }));
vi.mock("../../../../api/enquiries.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/enquiries.js")>(), getEnquiryOutOfDate: readMock,
}));

const ENQUIRY = "00000000-0000-4000-8000-0000000000e1";
const marked = (id: string, title: string) => ({
  id, title, outOfDate: { madeFor: "2027-03-13", heldOn: [{ from: "2027-03-12", to: "2027-03-12" }], bookingId: null, takesFrom: null, readsIt: false },
});
const show = () => render(<MemoryRouter><OutOfDateProposals enquiryId={ENQUIRY} /></MemoryRouter>);

beforeEach(() => { readMock.mockReset(); });
afterEach(cleanup);

describe("the proposals of an enquiry that are out of date", () => {
  it("are each named with their mark and the way to them", async () => {
    readMock.mockResolvedValue([marked("p1", "A spring wedding"), marked("p2", "The day after")]);
    show();
    const section = within(await screen.findByTestId("enquiry-out-of-date"));
    expect(section.getByRole("heading").textContent).toBe("Their proposals");
    expect(section.getAllByTestId("out-of-date-mark").map((mark) => mark.textContent))
      .toEqual(Array(2).fill("Out of date: made for Saturday 13 March, the hall is held for Friday 12 March."));
    expect(section.getAllByRole("link").map((link) => [link.textContent?.trim(), link.getAttribute("href")])).toEqual([
      ["Open “A spring wedding”", "/dashboard?view=proposals&proposal=p1"], ["Open “The day after”", "/dashboard?view=proposals&proposal=p2"],
    ]);
    expect(readMock).toHaveBeenCalledExactlyOnceWith(ENQUIRY, expect.any(AbortSignal));
  });

  it.each([["there are none", () => Promise.resolve([])], ["the API is from before the mark", () => Promise.reject(new ApiError(404, "Route not found", "NOT_FOUND"))]])(
    "are not spoken of where %s", async (_what, answer) => {
      readMock.mockImplementation(answer);
      show();
      await waitFor(() => { expect(readMock).toHaveBeenCalled(); });
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      expect(screen.queryByTestId("enquiry-out-of-date")).toBeNull();
    });

  it("are said to be unread when they could not be read, and are read again when asked", async () => {
    readMock.mockRejectedValueOnce(new ApiError(500, "No", "INTERNAL")).mockResolvedValue([marked("p1", "A spring wedding")]);
    show();
    expect(await screen.findByText("Whether a proposal of theirs is out of date could not be read.")).toBeTruthy();
    const again = screen.getByRole("button", { name: "Read their proposals again" });
    again.focus();
    fireEvent.click(again);
    expect(await screen.findByRole("link", { name: /A spring wedding/u })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Their proposal" })); });
  });
});
