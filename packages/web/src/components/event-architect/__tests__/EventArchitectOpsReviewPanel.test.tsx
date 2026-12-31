import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  EVENT_ARCHITECT_OPS_EVIDENCE_KINDS,
  EVENT_ARCHITECT_OPS_REVIEW_SCHEMA_VERSION,
  type EventArchitectOpsReviewArtifact,
  type EventArchitectOpsReviewGate,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { readByTheClockOf } from "../../../lib/venue-zone.js";
import { EventArchitectOpsReviewPanel } from "../EventArchitectOpsReviewPanel.js";

const { getReview, createReview } = vi.hoisted(() => ({ getReview: vi.fn(), createReview: vi.fn() }));
vi.mock("../../../api/event-architect.js", () => ({ getEventArchitectOpsReview: getReview, createEventArchitectOpsReview: createReview }));

const NOW = new Date("2026-12-22T10:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const DIGEST = "a".repeat(64);
const CANDIDATE = {
  candidateId: "11111111-1111-4111-8111-111111111111", snapshotDigest: DIGEST,
  validation: { proofDigest: DIGEST }, guestFlowEvidence: { artifactHash: DIGEST },
};
const id = (last: string): string => `11111111-1111-4111-8111-1111111111${last}`;

function gate(status: EventArchitectOpsReviewGate["status"], validUntil: Date): EventArchitectOpsReviewGate {
  const seen = new Date(NOW.getTime() - HOUR).toISOString();
  const artifact: EventArchitectOpsReviewArtifact = {
    schemaVersion: EVENT_ARCHITECT_OPS_REVIEW_SCHEMA_VERSION, artifactId: id("12"), artifactDigest: DIGEST,
    candidateId: CANDIDATE.candidateId, runId: id("13"), venueId: id("14"), configurationId: id("15"),
    decision: status === "rejected" ? "rejected" : "approved", reviewerUserId: id("16"), reviewerAuthority: "venue_manager",
    requestDigest: DIGEST, snapshotDigest: DIGEST, proofDigest: DIGEST, guestFlowArtifactHash: DIGEST,
    witnesses: EVENT_ARCHITECT_OPS_EVIDENCE_KINDS.map((kind) => ({ kind, sourceLabel: "Survey", sourceReference: "Sheet 4", contentDigest: DIGEST, observedAt: seen })),
    note: "Measured and walked.", reviewedAt: seen, validUntil: validUntil.toISOString(),
  };
  return {
    candidateId: CANDIDATE.candidateId, status, blockingForOpsCompilation: status !== "approved",
    requiredData: ["surveyed_door_positions", "reviewed_route_model", "venue_operations_signoff"],
    activeArtifact: status === "approved" ? artifact : null, history: [artifact],
  };
}

async function open(): Promise<void> {
  render(<EventArchitectOpsReviewPanel candidate={CANDIDATE} requestDigest={DIGEST} canReview />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}

function fillReview(): void {
  for (const field of screen.getAllByLabelText("Source label")) fireEvent.change(field, { target: { value: "Survey of 2 December" } });
  for (const field of screen.getAllByLabelText("Source reference")) fireEvent.change(field, { target: { value: "Survey folder, sheet 4" } });
  for (const field of screen.getAllByLabelText("SHA-256 content digest")) fireEvent.change(field, { target: { value: DIGEST } });
  fireEvent.change(screen.getByLabelText("Review note"), { target: { value: "Doors measured and the route walked." } });
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  getReview.mockReset();
  createReview.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the operations sign-off on a screen left open", () => {
  it("stops calling an approval current at the moment it runs out, and asks the server again", async () => {
    getReview.mockResolvedValue(gate("approved", new Date(NOW.getTime() + 60_000)));
    await open();
    expect(screen.getByText("Current approval recorded")).toBeTruthy();
    expect(screen.getByText("Ops evidence gate resolved")).toBeTruthy();
    // The server's answer is slow this time: the screen does not wait for it.
    getReview.mockReturnValue(new Promise(() => undefined));
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(screen.queryByText("Current approval recorded")).toBeNull();
    expect(screen.getByText("Latest review has expired")).toBeTruthy();
    expect(screen.getByText("Ops compilation remains blocked")).toBeTruthy();
    expect(getReview).toHaveBeenCalledTimes(2);
  });

  it("holds an approval that lasts longer than a timer can be set for", async () => {
    getReview.mockResolvedValue(gate("approved", new Date(NOW.getTime() + 80 * 24 * HOUR)));
    await open();
    await act(async () => { await vi.advanceTimersByTimeAsync(26 * 24 * HOUR); });
    expect(screen.getByText("Current approval recorded")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(55 * 24 * HOUR); });
    expect(screen.getByText("Latest review has expired")).toBeTruthy();
  });

  it("reads the gate again when the person comes back to the page, and keeps what they are writing", async () => {
    getReview.mockResolvedValue(gate("approved", new Date(NOW.getTime() + 24 * HOUR)));
    await open();
    fireEvent.change(screen.getByLabelText("Review note"), { target: { value: "Half a note" } });
    getReview.mockResolvedValue(gate("rejected", new Date(NOW.getTime() + 24 * HOUR)));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("Latest review rejected Ops admission")).toBeTruthy();
    expect(screen.getByLabelText("Review note")).toHaveProperty("value", "Half a note");
  });

  it("does not put a first read that comes late over a review recorded meanwhile", async () => {
    let first: (read: EventArchitectOpsReviewGate) => void = () => undefined;
    getReview.mockReturnValueOnce(new Promise((resolve) => { first = resolve; }));
    createReview.mockResolvedValue(gate("approved", new Date(NOW.getTime() + 24 * HOUR)));
    await open();
    fillReview();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("Current approval recorded")).toBeTruthy();
    await act(async () => { first(gate("open", NOW)); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("Current approval recorded")).toBeTruthy();
  });

  it("keeps what it last read when reading again fails", async () => {
    getReview.mockResolvedValue(gate("approved", new Date(NOW.getTime() + 24 * HOUR)));
    await open();
    getReview.mockRejectedValue(new Error("offline"));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("Current approval recorded")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("a sign-off the server does not take", () => {
  it("says a date out of range is the reason, takes the person to it, and keeps the form", async () => {
    getReview.mockResolvedValue(gate("open", NOW));
    createReview.mockRejectedValue(new ApiError(400, "Ops review validity must be between one hour and 90 days", "INVALID_REVIEW_VALIDITY"));
    await open();
    fillReview();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent).toContain("Valid until must be between one hour and 90 days from now. Nothing was recorded.");
    expect(document.activeElement).toBe(screen.getByLabelText("Valid until"));
    expect(screen.getByLabelText("Review note")).toHaveProperty("value", "Doors measured and the route walked.");
  });

  it("names the evidence whose date is in the future, when that is the reason", async () => {
    getReview.mockResolvedValue(gate("open", NOW));
    createReview.mockRejectedValue(new ApiError(400, "Ops review validity must be between one hour and 90 days", "INVALID_REVIEW_VALIDITY"));
    await open();
    fillReview();
    const seen = screen.getAllByLabelText<HTMLInputElement>("Observed at")[1];
    if (seen === undefined) throw new Error("no second date");
    fireEvent.change(seen, { target: { value: seen.value } });
    // The computer's clock is put back after the date was typed.
    vi.setSystemTime(new Date(NOW.getTime() - 2 * HOUR));
    const form = seen.closest("form");
    if (form === null) throw new Error("no form");
    await act(async () => { fireEvent.submit(form); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent).toContain("Surveyed door positions: Observed at cannot be later than now. Nothing was recorded.");
    expect(document.activeElement).toBe(screen.getAllByLabelText("Observed at")[0]);
  });

  it("gives the server's own reason for any other refusal", async () => {
    getReview.mockResolvedValue(gate("open", NOW));
    createReview.mockRejectedValue(new ApiError(409, "Select this candidate before recording its Ops review", "CANDIDATE_NOT_SELECTED"));
    await open();
    fillReview();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent).toContain("Select this candidate before recording its Ops review. Nothing was recorded.");
  });

  it("offers only the dates the server takes", async () => {
    getReview.mockResolvedValue(gate("open", NOW));
    await open();
    const until = screen.getByLabelText<HTMLInputElement>("Valid until");
    expect(Date.parse(until.min) - NOW.getTime()).toBeGreaterThanOrEqual(HOUR);
    expect(Date.parse(until.max) - NOW.getTime()).toBeLessThanOrEqual(90 * 24 * HOUR);
    for (const seen of screen.getAllByLabelText<HTMLInputElement>("Observed at")) expect(Date.parse(seen.max)).toBeLessThanOrEqual(NOW.getTime());
  });
});

describe("the hours of the operations sign-off, by the venue's clock wherever its reviewer sits", () => {
  afterEach(() => { readByTheClockOf(null); });

  it.each([
    // Glasgow is six hours ahead of Chicago's winter, whatever clock this device keeps.
    { zone: "Europe/London", until: "2026-12-29T17:00:00.000Z", seen: "2026-12-10T17:00:00.000Z", begins: "2026-12-29T10:00" },
    { zone: "America/Chicago", until: "2026-12-29T23:00:00.000Z", seen: "2026-12-10T23:00:00.000Z", begins: "2026-12-29T04:00" },
  ])("records five o'clock as five in $zone, and shows what is on record the same way", async ({ zone, until, seen, begins }) => {
    readByTheClockOf(zone);
    getReview.mockResolvedValue(gate("open", new Date(until)));
    createReview.mockResolvedValue(gate("approved", new Date(until)));
    await open();
    expect(screen.getByLabelText<HTMLInputElement>("Valid until").value).toBe(begins);
    expect(screen.getByText("Every time here is by the venue\u2019s clock.")).toBeTruthy();
    expect(screen.getByText("29/12/2026, 17:00:00")).toBeTruthy();
    fillReview();
    fireEvent.change(screen.getByLabelText("Valid until"), { target: { value: "2026-12-29T17:00" } });
    for (const field of screen.getAllByLabelText("Observed at")) fireEvent.change(field, { target: { value: "2026-12-10T17:00" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await vi.advanceTimersByTimeAsync(0); });
    const sent = createReview.mock.calls[0]?.[1] as { readonly validUntil: string; readonly witnesses: readonly { readonly observedAt: string }[] };
    expect(sent.validUntil).toBe(until);
    expect(sent.witnesses.map((witness) => witness.observedAt)).toEqual([seen, seen, seen]);
  });

  it("sends nothing for an hour that the clocks skip, names the field and takes the keyboard to it", async () => {
    vi.setSystemTime(new Date("2027-03-27T10:00:00.000Z"));
    getReview.mockResolvedValue(gate("open", NOW));
    await open();
    fillReview();
    fireEvent.change(screen.getByLabelText("Valid until"), { target: { value: "2027-03-28T01:30" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent).toContain("Valid until: the clocks go forward that night and skip this time. Choose an earlier or a later one. Nothing was recorded.");
    expect(document.activeElement).toBe(screen.getByLabelText("Valid until"));
    expect(createReview).not.toHaveBeenCalled();
  });

  it("says that a date is not finished, and not that the clocks skip it", async () => {
    getReview.mockResolvedValue(gate("open", NOW));
    await open();
    fillReview();
    const [seen] = screen.getAllByLabelText("Observed at");
    if (seen === undefined) throw new Error("No evidence has a time");
    fireEvent.change(seen, { target: { value: "0026-12-10T17:00" } });
    await act(async () => { fireEvent.submit(seen.closest("form") as HTMLFormElement); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent).toContain("Surveyed door positions: Observed at: write the date in full, with all four figures of the year. Nothing was recorded.");
    expect(document.activeElement).toBe(seen);
    expect(createReview).not.toHaveBeenCalled();
  });

  it.each([
    { pass: "first", now: "2026-10-25T00:40:00.000Z" },
    { pass: "second", now: "2026-10-25T01:40:00.000Z" },
  ])("sends the moment the draft was made at, in the $pass pass of the hour that comes twice", async ({ now }) => {
    vi.setSystemTime(new Date(now));
    getReview.mockResolvedValue(gate("open", NOW));
    createReview.mockResolvedValue(gate("approved", new Date(NOW.getTime() + HOUR)));
    await open();
    fillReview();
    expect(screen.getAllByLabelText<HTMLInputElement>("Observed at").map((field) => field.value)).toEqual(Array.from({ length: 3 }, () => "2026-10-25T01:40"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await vi.advanceTimersByTimeAsync(0); });
    const sent = createReview.mock.calls[0]?.[1] as { readonly validUntil: string; readonly witnesses: readonly { readonly observedAt: string }[] };
    expect(sent.witnesses.map((witness) => witness.observedAt)).toEqual([now, now, now]);
    // A week on, at the same time by the clock on the wall.
    expect(sent.validUntil).toBe(now === "2026-10-25T00:40:00.000Z" ? "2026-11-01T00:40:00.000Z" : "2026-11-01T01:40:00.000Z");
  });

  it.each([
    { pass: "first", made: "2026-10-18T00:40:00.000Z", end: "2026-10-25T00:40:00.000Z" },
    { pass: "second", made: "2026-10-18T01:40:00.000Z", end: "2026-10-25T01:40:00.000Z" },
  ])("sends the end that the draft offered, where that falls in the $pass pass of the hour that comes twice", async ({ made, end }) => {
    vi.setSystemTime(new Date(made));
    getReview.mockResolvedValue(gate("open", NOW));
    createReview.mockResolvedValue(gate("approved", new Date(NOW.getTime() + HOUR)));
    await open();
    fillReview();
    expect(screen.getByLabelText<HTMLInputElement>("Valid until").value).toBe("2026-10-25T01:40");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await vi.advanceTimersByTimeAsync(0); });
    // The words alone could be either pass; the draft was made for a week to the minute.
    expect((createReview.mock.calls[0]?.[1] as { readonly validUntil: string }).validUntil).toBe(end);
  });
});
