import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewHistoryEntry } from "../../../api/configuration-reviews.js";
import type { EditorObject } from "../../../stores/editor-store.js";

// ---------------------------------------------------------------------------
// What the venue said about a plan, and what the person knows before they act.
// The panel, the editor store and the aisle check's record are real; the API's
// answers are stand-ins. A client never saw why a layout came back: the venue's
// answer and its note are read with the status as the plan opens. The panel
// says who is emailed and what is held before Submit, and what Withdraw does;
// a status that cannot be read, or an aisle check that did not save, is said
// with a way to try again, never hidden.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  flushAutoSave: vi.fn<() => Promise<boolean>>(),
  getConfig: vi.fn(),
  patchConfigMetadata: vi.fn(),
  getAvailableTransitions: vi.fn(),
  getReviewHistory: vi.fn(),
  submitForReview: vi.fn(),
  withdrawReview: vi.fn(),
}));

vi.mock("../EditorBridge.js", () => ({ flushAutoSave: mocks.flushAutoSave }));
vi.mock("../../../api/configurations.js", () => ({
  getConfig: mocks.getConfig,
  patchConfigMetadata: mocks.patchConfigMetadata,
  updatePublicThumbnail: vi.fn(),
}));
vi.mock("../../../api/configuration-reviews.js", () => ({
  getAvailableTransitions: mocks.getAvailableTransitions,
  getReviewHistory: mocks.getReviewHistory,
  submitForReview: mocks.submitForReview,
  withdrawReview: mocks.withdrawReview,
}));
vi.mock("../../../lib/ortho-capture.js", () => ({ captureOrthographic: vi.fn(), PLAN_THUMBNAIL: { width: 800, height: 533 } }));
vi.mock("../../../observability/failure-reports.js", () => ({ reportFailure: vi.fn() }));

const { useEditorStore } = await import("../../../stores/editor-store.js");
const { useRoomDimensionsStore } = await import("../../../stores/room-dimensions-store.js");
const {
  GANGWAY_RECORD_DELAY_MS, GANGWAY_RECORD_RETRIES, GANGWAY_RECORD_RETRY_MS,
  recordGangwayReview, resetGangwayReviewRecordForTesting, scheduleGangwayReviewRecord,
} = await import("../../../lib/gangway-review-record.js");
const { registerEscapeLayer } = await import("../../../lib/planner-keys.js");
const { LAYOUT_IS_EMPTY, SubmitForReviewPanel } = await import("../SubmitForReviewPanel.js");

const MINE = "11111111-1111-4111-8111-111111111111";
const ANOTHER = "22222222-2222-4222-8222-222222222222";
const ROOM = "space-robert-adam";

const SEND_LINE = "This goes to the venue's reviewers by email. You cannot change the layout while they have it, or after they approve it. Until they answer, you can withdraw it.";
const PRACTICE_LINE = "Nobody is emailed: it is kept as a practice review. You cannot change the layout while it waits, or after it is approved. Until it is answered, you can withdraw it.";
const WITHDRAW_LINE = "Takes the layout back from the venue so you can change it. You will need to send it again.";
const AISLE_CHECK_LINE = "The aisle check was not saved. Try again before sending.";
const NOT_SENT_AISLE_CHECK = "The layout has not gone to the venue: its aisle check was not saved. Try again, then send it.";
const NOT_SENT_AISLE_CHECK_SAVED = "The aisle check is saved now, but the layout has not gone to the venue. Send it when you are ready.";
const SENT = "Sent to the venue's reviewers. Their answer will show here.";
const WITHDRAWN = "Taken back from the venue. You can change the layout now.";
const CHANGES_NEXT = "Make the changes they asked for, then send it again.";
const DECLINED_NEXT = "Change the layout before you send it again.";
/** The revision of the layout's pieces, as the tab and the server hold it. */
const REVISION = 3;

const chair: EditorObject = {
  id: "object-1", assetDefinitionId: "asset-chair",
  positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0,
  clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null, notes: "",
};

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason: Error) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

let entries = 0;
/** One line of a plan's review history, as the route returns it (oldest first). */
function moved(configurationId: string, fromStatus: ReviewHistoryEntry["fromStatus"], toStatus: ReviewHistoryEntry["toStatus"], createdAt: string, note: string | null = null): ReviewHistoryEntry {
  entries += 1;
  return {
    id: `00000000-0000-4000-8000-${String(entries).padStart(12, "0")}`,
    configurationId, fromStatus, toStatus, changedByName: "Catherine Tait", note, createdAt,
  };
}

/** Sent, read, and sent back with a note: what a client opens after the venue has answered. */
function sentBack(configurationId: string, decision: "changes_requested" | "rejected" | "approved", note: string | null): ReviewHistoryEntry[] {
  return [
    moved(configurationId, "draft", "submitted", "2026-12-16T09:30:00.000Z"),
    moved(configurationId, "submitted", "under_review", "2026-12-17T10:00:00.000Z"),
    moved(configurationId, "under_review", decision, "2026-12-18T12:15:00.000Z", note),
  ];
}

function gates(currentStatus: string, availableTransitions: readonly string[], internalDemoReviewEligible = false) {
  return { currentStatus, availableTransitions, internalDemoReviewEligible };
}

function open(configId: string): void {
  act(() => {
    useEditorStore.getState().reset();
    useEditorStore.setState({ configId, objects: [chair], isPublicPreview: false, spaceId: ROOM, configRevision: REVISION });
  });
}

const summary = (): Promise<HTMLElement> => screen.findByRole("button", { name: /^Review saved plan:/u });

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  resetGangwayReviewRecordForTesting();
  useEditorStore.getState().reset();
  useEditorStore.setState({ configId: MINE, objects: [chair], isPublicPreview: false, spaceId: ROOM, configRevision: REVISION });
  // The layout's own room has been read, so its aisle check can be worked out and saved.
  useRoomDimensionsStore.getState().setRoomId(ROOM);
  mocks.flushAutoSave.mockResolvedValue(true);
  mocks.getConfig.mockResolvedValue({ metadata: null, revision: REVISION });
  mocks.patchConfigMetadata.mockResolvedValue({ id: MINE });
  mocks.getAvailableTransitions.mockResolvedValue(gates("draft", ["submitted"]));
  mocks.getReviewHistory.mockResolvedValue([]);
  mocks.submitForReview.mockResolvedValue({ reviewStatus: "submitted", notificationPolicy: "team_requested" });
  mocks.withdrawReview.mockResolvedValue("withdrawn");
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  resetGangwayReviewRecordForTesting();
  useEditorStore.getState().reset();
});

describe("the venue's answer, read as the plan opens", () => {
  it("shows that the venue asked for changes, its note as written and its date, and opens to it", async () => {
    const note = "Please move the top table back from the fire exit.\nThe band needs 4 m by 3 m by the north wall.";
    mocks.getAvailableTransitions.mockResolvedValue(gates("changes_requested", ["submitted", "draft", "withdrawn"]));
    mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, "changes_requested", note));
    render(<SubmitForReviewPanel />);
    expect((await summary()).getAttribute("aria-expanded")).toBe("true");
    const answer = await screen.findByTestId("venue-answer");
    expect(answer.querySelector(".submit-review__answer-title")?.textContent).toBe("The venue asked for changes");
    expect(within(answer).getByText("18 December 2026").getAttribute("dateTime")).toBe("2026-12-18T12:15:00.000Z");
    // Nothing of it is cut, masked or joined up.
    expect(answer.querySelector(".submit-review__answer-note")?.textContent).toBe(note);
    expect(mocks.getReviewHistory).toHaveBeenCalledWith(MINE);
    // And the way to send the changed layout follows it.
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeTruthy();
  });

  it.each([
    ["approved", "The venue approved this layout", "Approved. The bar opens at 18:30."],
    ["rejected", "The venue declined this layout", "We cannot seat 260 in this room. Please call us about the Grand Hall."],
  ] as const)("shows a layout %s with the venue's words, and opens to the note", async (decision, title, note) => {
    mocks.getAvailableTransitions.mockResolvedValue(gates(decision, decision === "rejected" ? ["submitted", "draft"] : []));
    mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, decision, note));
    render(<SubmitForReviewPanel />);
    expect((await summary()).getAttribute("aria-expanded")).toBe("true");
    const answer = await screen.findByTestId("venue-answer");
    expect(answer.querySelector(".submit-review__answer-title")?.textContent).toBe(title);
    expect(answer.querySelector(".submit-review__answer-note")?.textContent).toBe(note);
  });

  it("gives an approval with no note its date, and stays folded: there is nothing to read or do", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("approved", []));
    mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, "approved", null));
    render(<SubmitForReviewPanel />);
    const button = await summary();
    expect(button.getAttribute("aria-label")).toBe("Review saved plan: Approved");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    const answer = screen.getByTestId("venue-answer");
    expect(answer.textContent).toBe("The venue approved this layout18 December 2026");
  });

  it("keeps the venue's ask after the layout is withdrawn, and drops it once the layout is sent again", async () => {
    const note = "Two more highchairs at table 4, please.";
    mocks.getAvailableTransitions.mockResolvedValue(gates("withdrawn", ["submitted"]));
    mocks.getReviewHistory.mockResolvedValue([
      ...sentBack(MINE, "changes_requested", note),
      moved(MINE, "changes_requested", "withdrawn", "2026-12-19T08:00:00.000Z"),
    ]);
    render(<SubmitForReviewPanel />);
    expect((await screen.findByTestId("venue-answer")).querySelector(".submit-review__answer-note")?.textContent).toBe(note);
    fireEvent.click(screen.getByRole("button", { name: "Submit for Approval" }));
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(screen.queryByTestId("venue-answer")).toBeNull();
  });

  it("shows no answer for a layout sent again after it, whose answer is still to come", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    mocks.getReviewHistory.mockResolvedValue([
      ...sentBack(MINE, "changes_requested", "Move the cake table."),
      moved(MINE, "changes_requested", "submitted", "2026-12-19T08:00:00.000Z"),
    ]);
    render(<SubmitForReviewPanel />);
    fireEvent.click(await summary());
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeTruthy();
    expect(screen.queryByTestId("venue-answer")).toBeNull();
  });

  it("shows each plan its own note only, however late the one before answers", async () => {
    const mineLate = deferred<ReviewHistoryEntry[]>();
    mocks.getAvailableTransitions.mockResolvedValue(gates("changes_requested", ["submitted"]));
    mocks.getReviewHistory.mockImplementation((configId: string) => (configId === MINE
      ? mineLate.promise
      : Promise.resolve(sentBack(ANOTHER, "changes_requested", "Note for the other plan: keep the dance floor clear."))));
    render(<SubmitForReviewPanel />);
    open(ANOTHER);
    const answer = await screen.findByTestId("venue-answer");
    expect(answer.querySelector(".submit-review__answer-note")?.textContent).toBe("Note for the other plan: keep the dance floor clear.");
    await act(async () => {
      mineLate.resolve(sentBack(MINE, "changes_requested", "Note for the first plan: move the bar."));
      await mineLate.promise;
    });
    expect(screen.queryByText(/Note for the first plan/u)).toBeNull();
    expect(screen.getByTestId("venue-answer").querySelector(".submit-review__answer-note")?.textContent)
      .toBe("Note for the other plan: keep the dance floor clear.");
    expect(mocks.getReviewHistory.mock.calls).toEqual([[MINE], [ANOTHER]]);
  });

  it("says when the venue's note could not be loaded, and loads it on Try again", async () => {
    const note = "Please keep the fire exit by the stage clear.";
    mocks.getAvailableTransitions.mockResolvedValue(gates("changes_requested", ["submitted"]));
    mocks.getReviewHistory.mockRejectedValueOnce(new Error("Network error")).mockResolvedValue(sentBack(MINE, "changes_requested", note));
    render(<SubmitForReviewPanel />);
    const failed = await screen.findByTestId("venue-answer-failed");
    expect((await summary()).getAttribute("aria-expanded")).toBe("true");
    expect(failed.querySelector("p")?.textContent).toBe("Could not load the venue's note.");
    // The layout can still be sent meanwhile.
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeTruthy();
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("venue-answer")).querySelector(".submit-review__answer-note")?.textContent).toBe(note);
    expect(screen.queryByTestId("venue-answer-failed")).toBeNull();
  });
});

describe("a status that could not be checked", () => {
  it("keeps the panel, says so, and checks again on Try again", async () => {
    const second = deferred<ReturnType<typeof gates>>();
    mocks.getAvailableTransitions.mockRejectedValueOnce(new Error("Network error")).mockReturnValueOnce(second.promise);
    render(<SubmitForReviewPanel />);
    const button = await screen.findByRole("button", { name: "Review saved plan: Not known" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const failed = screen.getByTestId("review-check-failed");
    expect(failed.querySelector("p")?.textContent).toBe("Could not check where this layout stands.");
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).toBeNull();
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("status").textContent).toContain("Checking again…");
    expect(screen.getByRole("button", { name: "Review saved plan: Not known" }).getAttribute("aria-busy")).toBe("true");
    await act(async () => { second.resolve(gates("draft", ["submitted"])); await second.promise; });
    expect(await screen.findByRole("button", { name: "Review saved plan: Draft" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeTruthy();
    expect(screen.queryByTestId("review-check-failed")).toBeNull();
  });
});

describe("what the person knows before they press", () => {
  it("arrives open on a draft its reader can send, and says who is emailed and what is held before Submit", async () => {
    render(<SubmitForReviewPanel />);
    expect((await summary()).getAttribute("aria-expanded")).toBe("true");
    const submit = screen.getByRole("button", { name: "Submit for Approval" });
    expect(screen.getByText(SEND_LINE)).toBeTruthy();
    expect(document.getElementById(submit.getAttribute("aria-describedby") ?? "")?.textContent).toBe(SEND_LINE);
  });

  it("says nobody is emailed when a practice review is chosen", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("draft", ["submitted"], true));
    render(<SubmitForReviewPanel />);
    const choice = await screen.findByRole("checkbox", { name: /^Email the venue's reviewers/u });
    expect(screen.getByText(SEND_LINE)).toBeTruthy();
    fireEvent.click(choice);
    expect(screen.getByText(PRACTICE_LINE)).toBeTruthy();
    expect(screen.queryByText(SEND_LINE)).toBeNull();
  });

  it("says beside Withdraw what withdrawing does", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await summary());
    const withdraw = screen.getByRole("button", { name: "Withdraw" });
    expect(screen.getByText(WITHDRAW_LINE)).toBeTruthy();
    expect(document.getElementById(withdraw.getAttribute("aria-describedby") ?? "")?.textContent).toBe(WITHDRAW_LINE);
    expect(withdraw.getAttribute("title")).toBeNull();
  });

  it("speaks of an aisle check and a practice review, never of a gangway review or rehearsal plans", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("draft", ["submitted"], true));
    mocks.getConfig.mockRejectedValue(new Error("Network error"));
    render(<SubmitForReviewPanel />);
    const panel = await screen.findByTestId("submit-for-review-panel");
    await screen.findByRole("checkbox", { name: /^Email the venue's reviewers/u });
    expect(screen.getByText("Untick to send it for a practice review that emails nobody. Offered only on plans named DEMO ONLY.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Submit for Approval" }));
    await screen.findByText(NOT_SENT_AISLE_CHECK);
    expect(panel.textContent).not.toMatch(/gangway|rehearsal|notify team|retry before/iu);
  });

  it("offers no Submit to a reader the API does not let send the layout", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("draft", []));
    render(<SubmitForReviewPanel />);
    const button = await screen.findByRole("button", { name: "Review saved plan: Draft" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).toBeNull();
    expect(screen.queryByText(SEND_LINE)).toBeNull();
  });

  it("offers no Withdraw to a reader the API does not let withdraw it", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", []));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" }));
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
    expect(screen.queryByText(WITHDRAW_LINE)).toBeNull();
  });

  it("opens to a failure, so it is never said only to a screen reader", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    const refusal = deferred<string>();
    mocks.withdrawReview.mockReturnValueOnce(refusal.promise);
    render(<SubmitForReviewPanel />);
    const button = await summary();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { refusal.reject(new Error("The venue has started reviewing this layout.")); await refusal.promise.catch(() => undefined); });
    await waitFor(() => { expect(button.getAttribute("aria-expanded")).toBe("true"); });
    expect(screen.getByRole("alert").textContent).toBe("The venue has started reviewing this layout.");
  });
});

describe("an aisle check that did not save", () => {
  it("says nothing while its own tries are to come, then says it where the layout is sent from, and saves it on Try again", async () => {
    render(<SubmitForReviewPanel />);
    const button = await summary();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    // A record a moment after the pinches changed, refused, and refused again each time it tries by itself.
    mocks.getConfig.mockRejectedValue(new Error("Network error"));
    vi.useFakeTimers();
    scheduleGangwayReviewRecord({ flush: () => Promise.resolve(true) });
    await act(async () => { await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS + GANGWAY_RECORD_RETRY_MS * (GANGWAY_RECORD_RETRIES - 1)); });
    // A blip its own tries may mend does not throw the panel open over the room mid-edit.
    expect(mocks.getConfig).toHaveBeenCalledTimes(GANGWAY_RECORD_RETRIES);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("aisle-check-not-saved")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS); });
    vi.useRealTimers();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const notice = screen.getByTestId("aisle-check-not-saved");
    expect(notice.querySelector("p")?.textContent).toBe(AISLE_CHECK_LINE);
    mocks.getConfig.mockResolvedValue({ metadata: null, revision: REVISION });
    fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(screen.queryByTestId("aisle-check-not-saved")).toBeNull(); });
  });

  it("stops a send and says so aloud once, with its Try again, not again in the error box", async () => {
    mocks.getConfig.mockRejectedValue(new Error("Network error"));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Submit for Approval" }));
    const alert = await screen.findByRole("alert");
    const notice = screen.getByTestId("aisle-check-not-saved");
    expect(notice.contains(alert)).toBe(true);
    expect(alert.textContent).toBe(NOT_SENT_AISLE_CHECK);
    expect(within(notice).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByText(AISLE_CHECK_LINE)).toBeNull();
    expect((await summary()).getAttribute("aria-label")).toBe("Review saved plan: Draft, action failed");
    expect(mocks.submitForReview).not.toHaveBeenCalled();
  });

  it("goes on saying the layout has not gone once its own try saves the aisle check, until the next press", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("changes_requested", ["submitted"]));
    mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, "changes_requested", "Move the cake table."));
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    // A record a moment after a change fails; its own try is owed ten seconds later.
    mocks.getConfig.mockRejectedValue(new Error("Network error"));
    vi.useFakeTimers();
    scheduleGangwayReviewRecord({ flush: () => Promise.resolve(true) });
    await act(async () => { await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS); });
    expect(mocks.getConfig).toHaveBeenCalledTimes(1);
    // Meanwhile the person sends: the send's own record fails too, and the send is refused.
    fireEvent.click(submit);
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(screen.getByRole("alert").textContent).toBe(NOT_SENT_AISLE_CHECK);
    // Then the try by itself saves the check, with no press.
    mocks.getConfig.mockResolvedValue({ metadata: null, revision: REVISION });
    await act(async () => { await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS); });
    vi.useRealTimers();
    expect(mocks.getConfig).toHaveBeenCalledTimes(3);
    const notice = screen.getByTestId("aisle-check-not-saved");
    expect(within(notice).getByRole("status").textContent).toBe(NOT_SENT_AISLE_CHECK_SAVED);
    expect(within(notice).queryByRole("button", { name: "Try again" })).toBeNull();
    expect((await summary()).getAttribute("aria-label")).toBe("Review saved plan: Changes Requested, action failed");
    expect(mocks.submitForReview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Submit for Approval" }));
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(screen.queryByTestId("aisle-check-not-saved")).toBeNull();
  });
});

describe("a reading begun before a send", () => {
  it("offers no Try again on the venue's note while a send is on its way", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("changes_requested", ["submitted"]));
    mocks.getReviewHistory.mockRejectedValueOnce(new Error("Network error"));
    const post = deferred<{ reviewStatus: string; notificationPolicy: string }>();
    mocks.submitForReview.mockReturnValueOnce(post.promise);
    render(<SubmitForReviewPanel />);
    const failed = await screen.findByTestId("venue-answer-failed");
    fireEvent.click(screen.getByRole("button", { name: "Submit for Approval" }));
    await waitFor(() => { expect(mocks.submitForReview).toHaveBeenCalled(); });
    expect(within(failed).getByRole("button", { name: "Try again" }).hasAttribute("disabled")).toBe(true);
    await act(async () => { post.resolve({ reviewStatus: "submitted", notificationPolicy: "team_requested" }); await post.promise; });
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
  });

  it("is set aside when a send lands before it: the layout stays with the venue, and the editor stays held", async () => {
    // As the plan opens: the venue declined it, and its note did not load.
    mocks.getAvailableTransitions.mockResolvedValue(gates("rejected", ["submitted"]));
    mocks.getReviewHistory.mockRejectedValueOnce(new Error("Network error"));
    render(<SubmitForReviewPanel />);
    const failed = await screen.findByTestId("venue-answer-failed");
    // Try again: the status answers at once, the note is slow.
    const lateHistory = deferred<ReviewHistoryEntry[]>();
    mocks.getReviewHistory.mockReturnValueOnce(lateHistory.promise);
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("status").textContent).toContain("Loading it again…");
    // Meanwhile the person sends the layout, and it lands.
    fireEvent.click(screen.getByRole("button", { name: "Submit for Approval" }));
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    // The reading the send set aside no longer marks the panel busy, however long it takes.
    expect((await summary()).getAttribute("aria-busy")).toBe("false");
    // Then the reading made before the send answers, with the status as it was then.
    await act(async () => { lateHistory.resolve(sentBack(MINE, "rejected", "We cannot seat 260 here.")); await lateHistory.promise; });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    expect((await summary()).getAttribute("aria-label")).toBe("Review saved plan: Awaiting Review");
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).toBeNull();
    expect(screen.queryByTestId("venue-answer")).toBeNull();
    expect(screen.queryByText("Loading it again…")).toBeNull();
    expect(useEditorStore.getState().reviewStatus).toBe("submitted");
    expect(useEditorStore.getState().lockReason).toBe("in-review");
  });
});

describe("a send or a withdrawal refused", () => {
  it("reads the layout again: one sent from elsewhere meanwhile is shown as sent, and held", async () => {
    mocks.getAvailableTransitions.mockResolvedValueOnce(gates("changes_requested", ["submitted"]));
    mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, "changes_requested", "Move the cake table."));
    // Another tab sent it first: this one's send is refused as a move from a state the layout has left.
    mocks.submitForReview.mockRejectedValueOnce(new Error("This layout cannot be submitted from its current status."));
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Submit for Approval" }));
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review, action failed" });
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).toBeNull();
    expect(useEditorStore.getState().reviewStatus).toBe("submitted");
    expect(useEditorStore.getState().lockReason).toBe("in-review");
  });
});

describe("after a press", () => {
  it("says the layout went to the venue's reviewers, and puts the keyboard on the summary", async () => {
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    act(() => { submit.focus(); });
    fireEvent.click(submit);
    const button = await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(screen.getByRole("status").textContent).toBe(SENT);
    expect(document.activeElement).toBe(button);
  });

  it("says the layout was taken back, and puts the keyboard on the summary", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await summary());
    const withdraw = screen.getByRole("button", { name: "Withdraw" });
    act(() => { withdraw.focus(); });
    fireEvent.click(withdraw);
    const button = await screen.findByRole("button", { name: "Review saved plan: Withdrawn" });
    expect(screen.getByRole("status").textContent).toBe(WITHDRAWN);
    expect(document.activeElement).toBe(button);
  });

  it("says nothing went, and keeps the venue's ask, when the venue already has the draft as it stands", async () => {
    // Sent back, then made a draft again: the venue's ask still stands on it.
    const note = "Is the top table where you want it?";
    mocks.getReviewHistory.mockResolvedValue([
      ...sentBack(MINE, "changes_requested", note),
      moved(MINE, "changes_requested", "draft", "2026-12-19T08:00:00.000Z"),
    ]);
    // The API's answer for a draft identical to the version it last sent: still a draft, nobody told.
    mocks.submitForReview.mockResolvedValueOnce({ reviewStatus: "draft", notificationPolicy: "not_sent_no_change" });
    render(<SubmitForReviewPanel />);
    expect((await screen.findByTestId("venue-answer")).querySelector(".submit-review__answer-note")?.textContent).toBe(note);
    fireEvent.click(screen.getByRole("button", { name: "Submit for Approval" }));
    expect((await screen.findByRole("status")).textContent).toBe("The venue already has this layout as it stands, so it was not sent again.");
    expect((await summary()).getAttribute("aria-label")).toBe("Review saved plan: Draft");
    expect(screen.getByTestId("venue-answer").querySelector(".submit-review__answer-note")?.textContent).toBe(note);
  });

  it("puts the keyboard back on Submit when a send stops", async () => {
    mocks.submitForReview.mockRejectedValueOnce(new Error("Another submission is in progress for this configuration. Please refresh and try again."));
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    act(() => { submit.focus(); });
    fireEvent.click(submit);
    await screen.findByRole("alert");
    await waitFor(() => { expect(document.activeElement).toBe(submit); });
  });
});

describe("what comes next, where the venue asked for something", () => {
  it.each([
    ["changes_requested", CHANGES_NEXT],
    ["rejected", DECLINED_NEXT],
  ] as const)("says what to do before sending a layout answered %s again, between the note and the send line", async (decision, next) => {
    mocks.getAvailableTransitions.mockResolvedValue(gates(decision, ["submitted"]));
    mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, decision, "Move the top table."));
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    const body = submit.parentElement;
    if (body === null) throw new Error("no panel body");
    const order = [...body.children].map((element) => (element.getAttribute("data-testid") ?? element.textContent ?? "").trim());
    expect(order.slice(order.indexOf("venue-answer"))).toEqual(["venue-answer", next, SEND_LINE, "submit-for-review-button"]);
  });

  it("says nothing more on a draft", async () => {
    render(<SubmitForReviewPanel />);
    await screen.findByRole("button", { name: "Submit for Approval" });
    expect(document.querySelector(".submit-review__next")).toBeNull();
  });

  it("says nothing more where the venue approved", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("approved", []));
    mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, "approved", "Approved. The bar opens at 18:30."));
    render(<SubmitForReviewPanel />);
    await screen.findByTestId("venue-answer");
    expect(document.querySelector(".submit-review__next")).toBeNull();
  });
});

describe("Escape and a panel that opened by itself", () => {
  it("leaves it open and steps back from the selection first, until the person opens or enters it", async () => {
    const deselect = vi.fn();
    const stop = registerEscapeLayer({ kind: "selection", isOpen: () => true, escape: deselect });
    try {
      render(<SubmitForReviewPanel />);
      const button = await summary();
      expect(button.getAttribute("aria-expanded")).toBe("true");
      fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
      expect(deselect).toHaveBeenCalledTimes(1);
      expect(button.getAttribute("aria-expanded")).toBe("true");
      // Entered by the person, it is theirs to fold with Escape.
      act(() => { screen.getByRole("button", { name: "Submit for Approval" }).focus(); });
      fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(deselect).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(button);
    } finally {
      stop();
    }
  });
});

describe("a floor with nothing on it", () => {
  it("shows no panel on a new, empty draft", async () => {
    useEditorStore.setState({ objects: [] });
    render(<SubmitForReviewPanel />);
    await waitFor(() => { expect(mocks.getReviewHistory).toHaveBeenCalled(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    expect(screen.queryByTestId("submit-for-review-panel")).toBeNull();
  });

  it("keeps the panel and its Withdraw on a layout the venue holds, whatever the floor holds", async () => {
    useEditorStore.setState({ objects: [] });
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await summary());
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeTruthy();
  });

  it("keeps the venue's note, and offers no Submit, when the floor is cleared to start again", async () => {
    useEditorStore.setState({ objects: [] });
    mocks.getAvailableTransitions.mockResolvedValue(gates("changes_requested", ["submitted"]));
    mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, "changes_requested", "Start again with long tables."));
    render(<SubmitForReviewPanel />);
    expect((await screen.findByTestId("venue-answer")).textContent).toContain("Start again with long tables.");
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).toBeNull();
  });

  it("stops a send whose floor is cleared on the way, says so, and keeps the panel to say it", async () => {
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    let first = true;
    mocks.getConfig.mockImplementation(() => {
      // The last piece is taken off while the aisle check is saved.
      if (first) { first = false; useEditorStore.setState({ objects: [] }); }
      return Promise.resolve({ metadata: null, revision: REVISION });
    });
    fireEvent.click(submit);
    expect((await screen.findByRole("alert")).textContent).toBe(LAYOUT_IS_EMPTY);
    expect(screen.getByTestId("submit-for-review-panel")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).toBeNull();
    expect(mocks.submitForReview).not.toHaveBeenCalled();
    // Furnished again, the floor is no longer empty, and the way to send is back.
    act(() => { useEditorStore.setState({ objects: [chair] }); });
    expect(await screen.findByRole("button", { name: "Submit for Approval" })).toBeTruthy();
    expect(screen.queryByText(LAYOUT_IS_EMPTY)).toBeNull();
  });

  it.each([
    ["a draft", "draft", [] as ReviewHistoryEntry[]],
    ["a layout sent back", "changes_requested", sentBack(MINE, "changes_requested", "Start again with long tables.")],
  ] as const)("keeps saying the aisle check was not saved on %s whose floor was cleared while it was refused", async (_which, status, history) => {
    mocks.getAvailableTransitions.mockResolvedValue(gates(status, ["submitted"]));
    mocks.getReviewHistory.mockResolvedValue(history);
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    mocks.getConfig.mockImplementation(() => {
      // The last piece is taken off while the aisle check is read, and the read fails.
      useEditorStore.setState({ objects: [] });
      return Promise.reject(new Error("Network error"));
    });
    fireEvent.click(submit);
    expect((await screen.findByRole("alert")).textContent).toBe(NOT_SENT_AISLE_CHECK);
    expect(screen.queryByText(NOT_SENT_AISLE_CHECK_SAVED)).toBeNull();
    expect(mocks.submitForReview).not.toHaveBeenCalled();
  });
});

describe("a Try again on one layout", () => {
  it("is not taken for one on the next layout opened", async () => {
    mocks.getAvailableTransitions.mockRejectedValueOnce(new Error("Network error"));
    render(<SubmitForReviewPanel />);
    const failed = await screen.findByTestId("review-check-failed");
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: "Review saved plan: Draft" });
    open(ANOTHER);
    await screen.findByRole("button", { name: "Review saved plan: Draft" });
    open(MINE);
    // Opened again, the first layout arrives as any plan does: open, its reader able to send it.
    expect((await screen.findByRole("button", { name: "Review saved plan: Draft" })).getAttribute("aria-expanded")).toBe("true");
  });

  it("is not taken for one when the same layout is closed and opened again", async () => {
    mocks.getAvailableTransitions.mockRejectedValueOnce(new Error("Network error"));
    render(<SubmitForReviewPanel />);
    const failed = await screen.findByTestId("review-check-failed");
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: "Review saved plan: Draft" });
    act(() => { useEditorStore.setState({ configId: null }); });
    open(MINE);
    expect((await screen.findByRole("button", { name: "Review saved plan: Draft" })).getAttribute("aria-expanded")).toBe("true");
  });
});

describe("a layout withdrawn after the venue's answer", () => {
  it("says when the venue's note could not be loaded", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("withdrawn", ["submitted"]));
    mocks.getReviewHistory.mockRejectedValueOnce(new Error("Network error"));
    render(<SubmitForReviewPanel />);
    expect((await screen.findByTestId("venue-answer-failed")).querySelector("p")?.textContent).toBe("Could not load the venue's note.");
  });
});
