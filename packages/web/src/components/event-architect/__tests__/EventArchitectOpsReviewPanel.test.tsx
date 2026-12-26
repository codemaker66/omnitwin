import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  CreateEventArchitectOpsReviewInputSchema,
  EVENT_ARCHITECT_OPS_EVIDENCE_KINDS,
  EVENT_ARCHITECT_OPS_REVIEW_SCHEMA_VERSION,
  type CreateEventArchitectOpsReviewInput,
  type EventArchitectOpsReviewArtifact,
  type EventArchitectOpsReviewGate,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { EventArchitectOpsReviewPanel } from "../EventArchitectOpsReviewPanel.js";

const { getReview, createReview, getVenue } = vi.hoisted(() => ({ getReview: vi.fn(), createReview: vi.fn(), getVenue: vi.fn() }));
vi.mock("../../../api/event-architect.js", () => ({ getEventArchitectOpsReview: getReview, createEventArchitectOpsReview: createReview }));
vi.mock("../../../api/spaces.js", () => ({ getVenue }));

const NOW = new Date("2026-12-22T10:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const DIGEST = "a".repeat(64);
const CANDIDATE = {
  candidateId: "11111111-1111-4111-8111-111111111111", snapshotDigest: DIGEST,
  validation: { proofDigest: DIGEST }, guestFlowEvidence: { artifactHash: DIGEST },
};
const id = (last: string): string => `11111111-1111-4111-8111-1111111111${last}`;

function gate(
  status: EventArchitectOpsReviewGate["status"], validUntil: Date, reviewedAt = new Date(NOW.getTime() - HOUR),
): EventArchitectOpsReviewGate {
  const seen = reviewedAt.toISOString();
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

async function open(canReview = true): Promise<void> {
  render(<EventArchitectOpsReviewPanel candidate={CANDIDATE} venueId={id("14")} requestDigest={DIGEST} canReview={canReview} />);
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
  getVenue.mockReset().mockResolvedValue({ timezone: "Europe/London" });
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

  const OBSERVED_LATER = "Observed at of the reviewed route model is later than now. Check that time and this device's clock";

  it("names the evidence whose date is in the future, when that is the reason", async () => {
    getReview.mockResolvedValue(gate("open", NOW));
    createReview.mockRejectedValue(new ApiError(400, OBSERVED_LATER, "EVIDENCE_OBSERVED_LATER", { kind: "reviewed_route_model" }));
    await open();
    fillReview();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent?.trim())
      .toBe("Reviewed route model: Observed at is later than now. Check that time and this device's clock. Nothing was recorded.");
    expect(document.activeElement).toBe(screen.getAllByLabelText("Observed at")[1]);
  });

  it("believes the server about which date it was", async () => {
    getReview.mockResolvedValue(gate("open", NOW));
    createReview.mockRejectedValue(new ApiError(400, "Ops review validity must be between one hour and 90 days", "INVALID_REVIEW_VALIDITY"));
    await open();
    fillReview();
    // The computer's clock is two hours slow by now: to it, all the evidence is dated later than now.
    vi.setSystemTime(new Date(NOW.getTime() - 2 * HOUR));
    const form = screen.getByLabelText("Valid until").closest("form");
    if (form === null) throw new Error("no form");
    await act(async () => { fireEvent.submit(form); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent?.trim()).toBe("Valid until must be between one hour and 90 days from now. Nothing was recorded.");
    expect(document.activeElement).toBe(screen.getByLabelText("Valid until"));
  });

  it.each([
    ["names evidence this page does not know", { kind: "fire_plan" }],
    ["names none", undefined],
    ["says something else altogether", "reviewed_route_model"],
  ])("gives the server's own sentence, and leaves the focus, when a refusal for late evidence %s", async (_how, details) => {
    getReview.mockResolvedValue(gate("open", NOW));
    createReview.mockRejectedValue(new ApiError(400, OBSERVED_LATER, "EVIDENCE_OBSERVED_LATER", details));
    await open();
    fillReview();
    screen.getByLabelText("Review note").focus();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent?.trim()).toBe(`${OBSERVED_LATER}. Nothing was recorded.`);
    expect(document.activeElement).toBe(screen.getByLabelText("Review note"));
  });

  it("gives the server's own reason for any other refusal", async () => {
    getReview.mockResolvedValue(gate("open", NOW));
    createReview.mockRejectedValue(new ApiError(409, "Select this candidate before recording its Ops review", "CANDIDATE_NOT_SELECTED"));
    await open();
    fillReview();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent).toContain("Select this candidate before recording its Ops review. Nothing was recorded.");
  });

  it("does not take another refusal for one of late evidence, whatever its details hold", async () => {
    getReview.mockResolvedValue(gate("open", NOW));
    createReview.mockRejectedValue(new ApiError(400, "The review could not be read", "VALIDATION_ERROR", { kind: "reviewed_route_model" }));
    await open();
    fillReview();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent?.trim()).toBe("The review could not be read. Nothing was recorded.");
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

describe("the sign-off's times, by the venue's clock", () => {
  const JUNE = new Date("2026-06-10T10:00:00.000Z");
  const THE_LINE = "Times here are UK time, by the venue's clock.";

  const until = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>("Valid until");
  function observed(index: number): HTMLInputElement {
    const field = screen.getAllByLabelText<HTMLInputElement>("Observed at")[index];
    if (field === undefined) throw new Error(`no date ${String(index)}`);
    return field;
  }
  const type = (field: HTMLInputElement, value: string): void => { fireEvent.change(field, { target: { value } }); };
  const pressRecord = (): Promise<void> => act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Record review" }));
    await vi.advanceTimersByTimeAsync(0);
  });
  async function sent(): Promise<CreateEventArchitectOpsReviewInput> {
    await pressRecord();
    expect(createReview).toHaveBeenCalledTimes(1);
    return CreateEventArchitectOpsReviewInputSchema.parse(createReview.mock.calls[0]?.[1]);
  }

  beforeEach(() => {
    vi.setSystemTime(JUNE);
    getReview.mockResolvedValue(gate("open", JUNE));
    createReview.mockResolvedValue(gate("approved", new Date("2026-06-12T16:00:00.000Z"), JUNE));
  });

  it("records the times of the venue's clock", async () => {
    await open();
    fillReview();
    type(until(), "2026-06-12T17:00");
    type(observed(1), "2026-06-10T10:30");
    const review = await sent();
    expect(review.validUntil).toBe("2026-06-12T16:00:00.000Z");
    expect(review.witnesses.map(({ observedAt }) => observedAt))
      .toEqual(["2026-06-10T10:00:00.000Z", "2026-06-10T09:30:00.000Z", "2026-06-10T10:00:00.000Z"]);
  });

  it.each(["2026-06-10T10:00:00.000Z", "2026-06-10T10:00:42.500Z"])(
    "starts with now and with a week from now on the venue's clock, and sends that moment: opened at %s",
    async (openedAt) => {
      vi.setSystemTime(new Date(openedAt));
      await open();
      expect(until().value).toBe("2026-06-17T11:00");
      expect([0, 1, 2].map((index) => observed(index).value)).toEqual(Array.from({ length: 3 }, () => "2026-06-10T11:00"));
      // An hour and five minutes from now, five minutes less than 90 days, and now.
      expect(until().min).toBe("2026-06-10T12:05");
      expect(until().max).toBe("2026-09-08T10:55");
      expect([0, 1, 2].map((index) => observed(index).max)).toEqual(Array.from({ length: 3 }, () => "2026-06-10T11:00"));
      // Writing the rest takes a while: the dates stay the moment the panel was opened.
      await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
      fillReview();
      const review = await sent();
      expect(review.validUntil).toBe("2026-06-17T10:00:00.000Z");
      expect(review.witnesses.map(({ observedAt }) => observedAt)).toEqual(Array.from({ length: 3 }, () => "2026-06-10T10:00:00.000Z"));
    },
  );

  it("moves a date nobody typed when the venue's zone arrives, and leaves a typed one", async () => {
    let arrive: (venue: { readonly timezone: string }) => void = () => undefined;
    getVenue.mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
    await open();
    fillReview();
    expect(observed(0).value).toBe("2026-06-10T11:00");
    type(observed(1), "2026-06-09T09:15");
    await act(async () => { arrive({ timezone: "America/New_York" }); await vi.advanceTimersByTimeAsync(0); });
    expect(getVenue).toHaveBeenCalledWith(id("14"));
    expect(until().value).toBe("2026-06-17T06:00");
    expect(until().min).toBe("2026-06-10T07:05");
    expect(observed(0).value).toBe("2026-06-10T06:00");
    expect(observed(1).value).toBe("2026-06-09T09:15");
    const review = await sent();
    expect(review.validUntil).toBe("2026-06-17T10:00:00.000Z");
    expect(review.witnesses.map(({ observedAt }) => observedAt))
      .toEqual(["2026-06-10T10:00:00.000Z", "2026-06-09T13:15:00.000Z", "2026-06-10T10:00:00.000Z"]);
  });

  it("on the night the clocks go back, sends the moment it was opened, and takes what was seen for the hour that is past", async () => {
    // 01:50, for the first time that night: at the venue it is 01:30 again in forty minutes.
    vi.setSystemTime(new Date("2026-10-25T00:50:00.000Z"));
    await open();
    fillReview();
    expect(observed(0).value).toBe("2026-10-25T01:50");
    type(observed(1), "2026-10-25T01:30");
    type(observed(2), "2026-10-24T18:00");
    const review = await sent();
    expect(review.witnesses.map(({ observedAt }) => observedAt))
      .toEqual(["2026-10-25T00:50:00.000Z", "2026-10-25T00:30:00.000Z", "2026-10-24T17:00:00.000Z"]);
  });

  it("does not move a date in the future to the past, except in that hour", async () => {
    await open();
    fillReview();
    type(observed(1), "2026-06-10T11:30");
    const form = observed(1).closest("form");
    if (form === null) throw new Error("no form");
    // A browser stops it at the field, as a rule; then the server says which date it was.
    await act(async () => { fireEvent.submit(form); await vi.advanceTimersByTimeAsync(0); });
    const review = CreateEventArchitectOpsReviewInputSchema.parse(createReview.mock.calls[0]?.[1]);
    expect(review.witnesses[1]?.observedAt).toBe("2026-06-10T10:30:00.000Z");
  });

  const SKIPPED = "the clocks go forward at the venue that night and skip this time. Choose an earlier or a later one. Nothing was recorded.";
  it.each([
    { field: "Valid until", now: "2027-03-20T10:00:00.000Z", find: until, said: `Valid until: ${SKIPPED}` },
    { field: "an Observed at", now: "2027-03-29T10:00:00.000Z", find: () => observed(0), said: `Surveyed door positions, Observed at: ${SKIPPED}` },
  ])("does not record a time the clocks skip, and says so at the field: $field", async ({ now, find, said }) => {
    vi.setSystemTime(new Date(now));
    await open();
    fillReview();
    type(find(), "2027-03-28T01:30");
    await pressRecord();
    expect(screen.getByRole("alert").textContent?.trim()).toBe(said);
    expect(document.activeElement).toBe(find());
    expect(createReview).not.toHaveBeenCalled();
    // The hour after it is a time again, and is recorded as it was typed.
    type(find(), "2027-03-28T02:30");
    const review = await sent();
    expect([review.validUntil, ...review.witnesses.map(({ observedAt }) => observedAt)]).toContain("2027-03-28T01:30:00.000Z");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    { field: "Valid until", find: until, said: "Valid until is not a date and a time. Nothing was recorded." },
    { field: "an Observed at", find: () => observed(2), said: "Venue operations sign-off, Observed at is not a date and a time. Nothing was recorded." },
  ])("says so when a value is no date and time at all: $field", async ({ find, said }) => {
    await open();
    fillReview();
    type(find(), "");
    const form = find().closest("form");
    if (form === null) throw new Error("no form");
    // A browser stops an empty date before this, as a rule.
    await act(async () => { fireEvent.submit(form); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("alert").textContent?.trim()).toBe(said);
    expect(document.activeElement).toBe(find());
    expect(createReview).not.toHaveBeenCalled();
  });

  it.each([true, false])("shows the latest review by the venue's clock, and names it on a computer that keeps another: may record %s", async (canReview) => {
    getReview.mockResolvedValue(gate("approved", new Date("2026-06-12T16:00:00.000Z"), new Date("2026-06-10T08:05:00.000Z")));
    await open(canReview);
    expect(screen.getByText("Reviewed").nextElementSibling?.textContent).toBe("10 Jun 2026, 09:05");
    expect(screen.getByText("Valid until", { selector: "dt" }).nextElementSibling?.textContent).toBe("12 Jun 2026, 17:00");
    expect(screen.getByText(THE_LINE)).toBeTruthy();
    expect(screen.queryByLabelText("Decision") !== null).toBe(canReview);
  });

  it("does not name the clock on a computer that keeps the venue's own", async () => {
    getVenue.mockResolvedValue({ timezone: "UTC" });
    getReview.mockResolvedValue(gate("approved", new Date("2026-06-12T16:00:00.000Z"), new Date("2026-06-10T08:05:00.000Z")));
    await open();
    expect(screen.getByText("Reviewed").nextElementSibling?.textContent).toBe("10 Jun 2026, 08:05");
    expect(until().value).toBe("2026-06-17T10:00");
    expect(screen.queryByText(/by the venue's clock/u)).toBeNull();
  });
});
