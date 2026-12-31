import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupplierPassBoard } from "../../../api/supplier-coordination.js";
import { SupplierPassesSection } from "../SupplierPassesSection.js";
import { stopsBeforeTheEvent } from "../supplier-pass-words.js";
import { EVENT_ID, board, pass } from "./pass-fixtures.js";

// A pass keeps the stop date it was made with. Where the Diary has moved the event past it, the board says so on that
// pass, and the press beside it mends it.

const { mockGetBoard } = vi.hoisted(() => ({ mockGetBoard: vi.fn() }));
vi.mock("../../../api/supplier-coordination.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/supplier-coordination.js")>(),
  getEventSupplierPasses: mockGetBoard,
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-01T10:00:00.000Z"));
  mockGetBoard.mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const STOPS = "2026-09-12T21:00:00.000Z";
const LINK = { tokenPrefix: "abcdefgh", createdAt: "2026-08-20T10:00:00.000Z", expiresAt: STOPS, revokedAt: null, lastViewedAt: null };
const early = pass({ expiresAt: STOPS, link: LINK });
/** The event as the Diary has it now: Saturday 3 October. */
const moved = (overrides: Partial<SupplierPassBoard> = {}): SupplierPassBoard => board({
  eventStartsAt: "2026-10-03T12:00:00.000Z", eventLastMomentAt: "2026-10-03T22:00:00.000Z",
  defaultExpiresAt: "2026-10-10T22:00:00.000Z", latestExpiresAt: "2026-11-02T22:00:00.000Z", passes: [early], ...overrides,
});
const SAID = "This link stops on 12 September, before the event ends on 3 October. Send a fresh pass.";

async function show(data: SupplierPassBoard): Promise<HTMLElement> {
  mockGetBoard.mockResolvedValue(data);
  render(<SupplierPassesSection eventId={EVENT_ID} />);
  return (await screen.findByRole("heading", { name: "Clyde Catering" })).closest("li") ?? document.body;
}

describe("a pass that stops before its event", () => {
  it("says so on the pass, with the press that mends it first beside it, made for the event's new day", async () => {
    const row = await show(moved());
    expect(within(row).getByText(SAID)).toBeTruthy();
    const [mend] = within(row).getAllByRole("button");
    expect(mend?.textContent).toBe("Make a fresh pass");
    expect(row.getAttribute("data-tone")).toBe("attention");
    fireEvent.click(mend ?? row);
    const sheet = await screen.findByRole("dialog", { name: "Fresh pass for Clyde Catering" });
    expect(within(sheet).getByLabelText<HTMLInputElement>("Last day the link opens").value).toBe("2026-10-10");
  });

  it("asks whoever only reads the board to ask the events team", async () => {
    const row = await show(moved({ canIssue: false, issuer: null }));
    expect(within(row).getByText("This link stops on 12 September, before the event ends on 3 October. Ask the events team for a fresh pass.")).toBeTruthy();
  });

  it("says it of a day somebody chose, and by the clock where it is the event's own day", () => {
    const day = (expiresAt: string, last: string) => stopsBeforeTheEvent(pass({ expiresAt }), last, "Europe/London", true);
    expect(day("2026-12-04T23:59:00.000Z", "2026-12-05T23:00:00.000Z")).toBe("This link stops on 4 December, before the event ends on 5 December. Send a fresh pass.");
    expect(day("2026-12-05T18:00:00.000Z", "2026-12-05T23:00:00.000Z")).toBe("This link stops on 5 December at 18:00, before the event ends at 23:00. Send a fresh pass.");
  });

  it("says nothing of a pass that outlives the event, that opens no more, or whose event has no date", () => {
    const last = "2026-10-03T22:00:00.000Z";
    expect(stopsBeforeTheEvent(pass({ expiresAt: last }), last, "Europe/London", true)).toBeNull();
    expect(stopsBeforeTheEvent(pass({ expiresAt: "2026-10-10T22:00:00.000Z" }), last, "Europe/London", true)).toBeNull();
    expect(stopsBeforeTheEvent(pass({ ...early, live: false }), last, "Europe/London", true)).toBeNull();
    expect(stopsBeforeTheEvent(pass({ ...early, live: false, status: "revoked", revokedAt: STOPS }), last, "Europe/London", true)).toBeNull();
    expect(stopsBeforeTheEvent(early, null, "Europe/London", true)).toBeNull();
  });
});
