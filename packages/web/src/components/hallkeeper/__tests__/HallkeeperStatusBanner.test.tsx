import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ConfigurationReviewStatus } from "@omnitwin/types";
import { HallkeeperStatusBanner } from "../HallkeeperStatusBanner.js";
import { getAvailableTransitions, getLatestSnapshot, type SnapshotEnvelope } from "../../../api/configuration-reviews.js";

// ---------------------------------------------------------------------------
// The approval time is the venue's (roadmap N4): a sheet approved at noon in
// Glasgow reads 12:00 on any phone, in British 24-hour time. And paper never
// keeps silent: a sheet that carries no approval always has the box (T-1092).
// ---------------------------------------------------------------------------

vi.mock("../../../api/configuration-reviews.js", () => ({
  getAvailableTransitions: vi.fn(),
  getLatestSnapshot: vi.fn(),
}));

const CONFIG = "00000000-0000-4000-8000-000000000001";
const SNAPSHOT: SnapshotEnvelope = {
  id: "00000000-0000-4000-8000-000000000101", configurationId: CONFIG, version: 3, payload: {},
  diagramUrl: null, pdfUrl: null, sourceHash: "a".repeat(64), createdAt: "2026-09-19T10:30:00.000Z", createdBy: null,
  // Saturday 19 September 2026, 12:00 in Glasgow (BST).
  approvedAt: "2026-09-19T11:00:00.000Z", approvedBy: null,
};

const says = (currentStatus: ConfigurationReviewStatus) => ({ currentStatus, availableTransitions: [], internalDemoReviewEligible: false });
const settled = (): Promise<void> => act(async () => { await Promise.resolve(); });

beforeEach(() => { vi.mocked(getLatestSnapshot).mockRejectedValue(new Error("no version")); });
afterEach(cleanup);

describe("HallkeeperStatusBanner", () => {
  it("gives the approval time on the venue's clock, in British 24-hour time", async () => {
    vi.mocked(getAvailableTransitions).mockResolvedValue(says("approved"));
    vi.mocked(getLatestSnapshot).mockResolvedValue(SNAPSHOT);
    render(<HallkeeperStatusBanner configId={CONFIG} approved timeZone="Europe/London" />);
    expect((await screen.findByRole("status")).textContent).toMatch(/Sheet · v3 · approved Sat 19 Sept?, 12:00$/u);
  });

  it("says that approval is not known, on a copy printed before the answer is there and on one that got none", async () => {
    vi.mocked(getAvailableTransitions).mockRejectedValue(new Error("no signal"));
    render(<HallkeeperStatusBanner configId={CONFIG} approved={false} timeZone="Europe/London" />);
    const words = "Approval not knownWhen this was printed, the page could not tell whether the venue had approved or rejected this layout. Ask the duty manager before you prepare the room.";
    expect(screen.getByRole("alert").textContent).toBe(words);
    await settled();
    expect(screen.getByRole("alert").textContent).toBe(words);
  });

  it("says that a layout is rejected, also when no version can be named", async () => {
    vi.mocked(getAvailableTransitions).mockResolvedValue(says("rejected"));
    render(<HallkeeperStatusBanner configId={CONFIG} approved={false} timeZone="Europe/London" />);
    await settled();
    expect(screen.getByRole("alert").textContent).toBe("RejectedThe venue rejected this layout. Do not prepare the room from this sheet.");
  });

  it("never calls the sheet from before an approval the approved one", async () => {
    vi.mocked(getAvailableTransitions).mockResolvedValue(says("approved"));
    vi.mocked(getLatestSnapshot).mockResolvedValue(SNAPSHOT);
    render(<HallkeeperStatusBanner configId={CONFIG} approved={false} timeZone="Europe/London" />);
    await settled();
    const box = screen.getByRole("alert").textContent ?? "";
    expect(box).toContain("Not the approved sheet");
    expect(box).not.toContain("source of truth");
  });

  it("leaves an approved sheet to its own stamp while the answer is missing or older than the approval", async () => {
    vi.mocked(getAvailableTransitions).mockRejectedValue(new Error("no signal"));
    const unread = render(<HallkeeperStatusBanner configId={CONFIG} approved timeZone="Europe/London" />);
    expect(unread.container.innerHTML).toBe("");
    await settled();
    expect(unread.container.innerHTML).toBe("");
    unread.unmount();

    vi.mocked(getAvailableTransitions).mockResolvedValue(says("submitted"));
    const older = render(<HallkeeperStatusBanner configId={CONFIG} approved timeZone="Europe/London" />);
    await settled();
    expect(older.container.innerHTML).toBe("");
  });
});
