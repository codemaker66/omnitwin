import { afterEach, describe, expect, it, vi } from "vitest";
import { VENUE_ACCESS_ENQUIRY_TYPE } from "@omnitwin/types";
import type { Enquiry } from "../../../../api/enquiries.js";
import { readOpenEnquiries, TRAY_ENQUIRY_LIMIT } from "../open-enquiries.js";

// ---------------------------------------------------------------------------
// The tray's list of enquiries a date can be held for. Requests that ask for
// no room share the server's list: fifty-one of them in front used to leave
// the tray saying there were no open enquiries.
// ---------------------------------------------------------------------------

const { listEnquiries } = vi.hoisted(() => ({ listEnquiries: vi.fn() }));
vi.mock("../../../../api/enquiries.js", () => ({ listEnquiries }));
afterEach(() => { vi.resetAllMocks(); });

const PAGE = TRAY_ENQUIRY_LIMIT + 1;
const signal = new AbortController().signal;

function enquiry(id: string, overrides: Partial<Enquiry> = {}): Enquiry {
  return { id, name: `Guest ${id}`, state: "submitted", eventType: "wedding", ...overrides } as Enquiry;
}
const many = (count: number, name: string, overrides: Partial<Enquiry> = {}): readonly Enquiry[] =>
  Array.from({ length: count }, (_, n) => enquiry(`${name}-${String(n)}`, overrides));
/** A server that keeps this list and pages it as asked. */
function serve(list: readonly Enquiry[]): void {
  listEnquiries.mockImplementation(({ limit, offset = 0 }: { limit: number; offset?: number }) => Promise.resolve(list.slice(offset, offset + limit)));
}

describe("readOpenEnquiries", () => {
  it("asks once for a venue whose open enquiries fit on one page", async () => {
    serve(many(3, "guest"));
    await expect(readOpenEnquiries("venue-a", signal)).resolves.toMatchObject({ more: false, rows: [{ id: "guest-0" }, { id: "guest-1" }, { id: "guest-2" }] });
    expect(listEnquiries).toHaveBeenCalledTimes(1);
    expect(listEnquiries).toHaveBeenCalledWith({ states: ["submitted", "under_review"], order: "created_desc", venueId: "venue-a", limit: PAGE }, signal);
  });

  it("reads on past requests that ask for no room, however many stand in front", async () => {
    serve([...many(PAGE * 2, "access", { eventType: VENUE_ACCESS_ENQUIRY_TYPE }), enquiry("wedding")]);
    const { rows, more } = await readOpenEnquiries("venue-a", signal);
    expect(rows.map((row) => row.id)).toEqual(["wedding"]);
    expect(more).toBe(false);
    expect(listEnquiries.mock.calls.map(([query]) => (query as { offset?: number }).offset)).toEqual([undefined, PAGE, PAGE * 2]);
  });

  it("says there are more than it lists, and lists no more than its limit", async () => {
    serve(many(TRAY_ENQUIRY_LIMIT + 1, "guest"));
    const { rows, more } = await readOpenEnquiries("venue-a", signal);
    expect(rows).toHaveLength(TRAY_ENQUIRY_LIMIT);
    expect(more).toBe(true);
    serve(many(TRAY_ENQUIRY_LIMIT, "guest"));
    await expect(readOpenEnquiries("venue-a", signal)).resolves.toMatchObject({ more: false });
  });

  it("lists an enquiry once when a new one came in between two pages", async () => {
    const list = [...many(PAGE - 1, "access", { eventType: VENUE_ACCESS_ENQUIRY_TYPE }), enquiry("last-of-the-first"), enquiry("next")];
    listEnquiries.mockResolvedValueOnce(list.slice(0, PAGE)).mockResolvedValueOnce(list.slice(PAGE - 1));
    const { rows } = await readOpenEnquiries("venue-a", signal);
    expect(rows.map((row) => row.id)).toEqual(["last-of-the-first", "next"]);
  });

  it("ends when a server that knows no offset sends the same page again", async () => {
    listEnquiries.mockResolvedValue(many(PAGE, "access", { eventType: VENUE_ACCESS_ENQUIRY_TYPE }));
    await expect(readOpenEnquiries("venue-a", signal)).resolves.toEqual({ rows: [], more: false });
    expect(listEnquiries).toHaveBeenCalledTimes(2);
  });

  it("fails as a whole when a later page fails: a part of the list is never shown as all of it", async () => {
    listEnquiries.mockResolvedValueOnce(many(PAGE, "access", { eventType: VENUE_ACCESS_ENQUIRY_TYPE })).mockRejectedValueOnce(new Error("Offline"));
    await expect(readOpenEnquiries("venue-a", signal)).rejects.toThrow("Offline");
  });
});
