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
const { recordGangwayReview, resetGangwayReviewRecordForTesting } = await import("../../../lib/gangway-review-record.js");
const { SubmitForReviewPanel } = await import("../SubmitForReviewPanel.js");

const MINE = "11111111-1111-4111-8111-111111111111";
const ANOTHER = "22222222-2222-4222-8222-222222222222";
const ROOM = "space-robert-adam";

const SEND_LINE = "This goes to the venue's reviewers by email. You cannot change the layout until they answer, unless you withdraw it.";
const PRACTICE_LINE = "Nobody is emailed: it is kept as a practice review. You cannot change the layout until it is answered, unless you withdraw it.";
const WITHDRAW_LINE = "Takes the layout back from the venue so you can change it. You will need to send it again.";
const AISLE_CHECK_LINE = "Saving the aisle check failed. Try again before sending.";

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
    useEditorStore.setState({ configId, objects: [chair], isPublicPreview: false, spaceId: ROOM });
  });
}

const summary = (): Promise<HTMLElement> => screen.findByRole("button", { name: /^Review saved plan:/u });

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  resetGangwayReviewRecordForTesting();
  useEditorStore.getState().reset();
  useEditorStore.setState({ configId: MINE, objects: [chair], isPublicPreview: false, spaceId: ROOM });
  // The layout's own room has been read, so its aisle check can be worked out and saved.
  useRoomDimensionsStore.getState().setRoomId(ROOM);
  mocks.flushAutoSave.mockResolvedValue(true);
  mocks.getConfig.mockResolvedValue({ metadata: null });
  mocks.patchConfigMetadata.mockResolvedValue({ id: MINE });
  mocks.getAvailableTransitions.mockResolvedValue(gates("draft", ["submitted"]));
  mocks.getReviewHistory.mockResolvedValue([]);
  mocks.submitForReview.mockResolvedValue({ reviewStatus: "submitted", notificationPolicy: "team_requested" });
  mocks.withdrawReview.mockResolvedValue("withdrawn");
});

afterEach(() => {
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
    const button = await screen.findByRole("button", { name: "Review saved plan: Not checked" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const failed = screen.getByTestId("review-check-failed");
    expect(failed.querySelector("p")?.textContent).toBe("Could not check where this layout stands.");
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).toBeNull();
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("status").textContent).toContain("Checking again…");
    expect(screen.getByRole("button", { name: "Review saved plan: Not checked" }).getAttribute("aria-busy")).toBe("true");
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
    await screen.findByText(AISLE_CHECK_LINE);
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
  it("is said where the layout is sent from, opening the panel, and saved on Try again", async () => {
    render(<SubmitForReviewPanel />);
    const button = await summary();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    // A record a moment after the pinches changed, refused.
    mocks.getConfig.mockRejectedValueOnce(new Error("Network error"));
    await act(async () => { await recordGangwayReview().catch(() => undefined); });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const notice = screen.getByTestId("aisle-check-not-saved");
    expect(notice.querySelector("p")?.textContent).toBe(AISLE_CHECK_LINE);
    fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(screen.queryByTestId("aisle-check-not-saved")).toBeNull(); });
    expect(mocks.getConfig).toHaveBeenCalledTimes(2);
  });

  it("stops a send and says so once, with its Try again, not again as an error", async () => {
    mocks.getConfig.mockRejectedValue(new Error("Network error"));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Submit for Approval" }));
    const notice = await screen.findByTestId("aisle-check-not-saved");
    expect(within(notice).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getAllByText(AISLE_CHECK_LINE)).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.submitForReview).not.toHaveBeenCalled();
  });
});
