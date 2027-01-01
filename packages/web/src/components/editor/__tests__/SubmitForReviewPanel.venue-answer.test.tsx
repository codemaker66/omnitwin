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
  getReviewGangways: vi.fn(),
  getLatestSnapshot: vi.fn(),
  submitForReview: vi.fn(),
  withdrawReview: vi.fn(),
}));

vi.mock("../EditorBridge.js", () => ({ flushAutoSave: mocks.flushAutoSave }));
vi.mock("../../../api/configurations.js", () => ({
  getConfig: mocks.getConfig,
  patchConfigMetadata: mocks.patchConfigMetadata,
  updatePublicThumbnail: vi.fn(),
}));
vi.mock("../../../api/configuration-reviews.js", async (importOriginal) => ({
  safeParseSnapshot: (await importOriginal<typeof import("../../../api/configuration-reviews.js")>()).safeParseSnapshot,
  getLatestSnapshot: mocks.getLatestSnapshot,
  getAvailableTransitions: mocks.getAvailableTransitions,
  getReviewHistory: mocks.getReviewHistory,
  submitForReview: mocks.submitForReview,
  withdrawReview: mocks.withdrawReview,
}));
vi.mock("../../../api/review-gangways.js", () => ({ getReviewGangways: mocks.getReviewGangways }));
vi.mock("../../../lib/ortho-capture.js", () => ({ captureOrthographic: vi.fn(), PLAN_THUMBNAIL: { width: 800, height: 533 } }));
vi.mock("../../../observability/failure-reports.js", () => ({ reportFailure: vi.fn() }));

const { useEditorStore } = await import("../../../stores/editor-store.js");
const { useAuthStore } = await import("../../../stores/auth-store.js");
const { useRoomDimensionsStore } = await import("../../../stores/room-dimensions-store.js");
const { ApiError } = await import("../../../api/client.js");
const {
  GANGWAY_RECORD_DELAY_MS, GANGWAY_RECORD_RETRIES, GANGWAY_RECORD_RETRY_MS,
  isGangwayReviewNotSaved, resetGangwayReviewRecordForTesting, scheduleGangwayReviewRecord,
} = await import("../../../lib/gangway-review-record.js");
const { registerEscapeLayer } = await import("../../../lib/planner-keys.js");
const { setLayoutTimelineMutationLock } = await import("../../../lib/layout-timeline-preview-lock.js");
const { LAYOUT_IS_EMPTY, NOT_SAVED_AS_DRAWN, SubmitForReviewPanel, TIMELINE_PREVIEW_REVIEW_MESSAGE } = await import("../SubmitForReviewPanel.js");

/** What the panel has said happened: a line there from the start, empty until then. */
const said = (): string => screen.getByTestId("review-said").textContent ?? "";
/** The keyboard comes to `control` just after the page is drawn, so on a busy machine a look at once can be too early. */
const keyboardOn = async (control: () => HTMLElement): Promise<void> => { await waitFor(() => { expect(document.activeElement).toBe(control()); }); };
/** The aisle check's Try again, once it takes a press: it is drawn a moment before the send that it is for has let go. */
const aisleTryAgain = (): Promise<HTMLElement> => waitFor(() => {
  const button = within(screen.getByTestId("aisle-check-not-saved")).getByRole("button", { name: "Try again" });
  expect([button.getAttribute("aria-disabled"), button.getAttribute("aria-busy")]).toEqual([null, "false"]);
  return button;
});
/** The working words of a busy control, said in a region there from the start. */
const working = (): string => screen.getByTestId("review-working").textContent ?? "";

const MINE = "11111111-1111-4111-8111-111111111111";
const ANOTHER = "22222222-2222-4222-8222-222222222222";
const ROOM = "space-robert-adam";

const SEND_LINE = "This goes to the venue's reviewers by email. You cannot change the layout while they have it, or after they approve it. Until they answer, you can withdraw it.";
const PRACTICE_LINE = "Nobody is emailed: it is kept as a practice review. You cannot change the layout while it waits, or after it is approved. Until it is answered, you can withdraw it.";
const WITHDRAW_LINE = "Takes the layout back from the venue so you can change it. You will need to send it again.";
const AISLE_CHECK_LINE = "The aisle check was not saved. Try again before sending.";
const NOT_SENT_AISLE_CHECK = "The layout has not gone to the venue: its aisle check was not saved. Try again, then send it.";
const NOT_SENT_AISLE_CHECK_SAVED = "The aisle check is saved now, but the layout has not gone to the venue. Send it when you are ready.";
/** The review lock refused the aisle check: the layout is with the venue, or answered by it. */
const LOCKED_NOT_SENT = "This layout has already gone to the venue and is locked, so it was not sent again.";
const LOCKED_NOT_CHECKED = "This layout has already gone to the venue and is locked, so its aisle check cannot be saved.";
const SENT = "Sent to the venue's reviewers. Their answer will show here when the plan is next opened.";
const WITHDRAWN = "Taken back from the venue. You can change the layout now.";
const CHANGES_NEXT = "Make the changes they asked for, then send it again.";
const DECLINED_NEXT = "Change the layout before you send it again.";
const NOTE_NOT_LOADED = "Could not load the venue's answer, so a note from them may be missing.";
const SEND_LINE_NOT_HELD = "This goes to the venue's reviewers by email. Until they answer, you can withdraw it.";
const WITHDRAW_LINE_NOT_HELD = "Takes the layout back from the venue. You will need to send it again.";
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
  mocks.getReviewGangways.mockResolvedValue(null);
  mocks.getLatestSnapshot.mockRejectedValue(new Error("not asked for here"));
  mocks.submitForReview.mockResolvedValue({ reviewStatus: "submitted", notificationPolicy: "team_requested" });
  mocks.withdrawReview.mockResolvedValue("withdrawn");
});

afterEach(() => {
  setLayoutTimelineMutationLock(false);
  vi.useRealTimers();
  cleanup();
  resetGangwayReviewRecordForTesting();
  useEditorStore.getState().reset();
  useAuthStore.setState({ user: null });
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

  it("says beside the answer how the venue left the tight gangways, and asks for them only then", async () => {
    const place = (decision: string): unknown => ({ decision: { decision } });
    mocks.getReviewGangways.mockResolvedValue({ places: [place("approved"), place("denied"), place("approved")] });
    const { unmount } = render(<SubmitForReviewPanel />);
    await summary();
    expect(mocks.getReviewGangways).not.toHaveBeenCalled();
    unmount();
    mocks.getAvailableTransitions.mockResolvedValue(gates("changes_requested", ["submitted", "draft", "withdrawn"]));
    mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, "changes_requested", "See the gangways."));
    render(<SubmitForReviewPanel />);
    await waitFor(() => { expect(screen.getByTestId("venue-answer").textContent).toContain("See the gangways.Tight gangways: 2 accepted, 1 refused."); });
  });

  it("shows the answer without them when they cannot be read", async () => {
    mocks.getReviewGangways.mockRejectedValue(new Error("offline"));
    mocks.getAvailableTransitions.mockResolvedValue(gates("changes_requested", ["submitted", "draft", "withdrawn"]));
    mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, "changes_requested", "See the gangways."));
    render(<SubmitForReviewPanel />);
    await waitFor(() => { expect(mocks.getReviewGangways).toHaveBeenCalledWith(MINE); });
    expect((await screen.findByTestId("venue-answer")).textContent).toBe("The venue asked for changes18 December 2026See the gangways.");
  });

  describe("the plan that was sent, under it", () => {
    const SENT_ID = "33333333-3333-4333-8333-333333333333";
    const place = (n: number, decision: string): unknown => ({
      id: `gangway:zMin:g-${String(n)}+wall:zMin`, widthM: 0.6 + n / 100, guidance: { thresholdM: 1.1, source: "guidance" }, gangway: "the window wall", sides: [],
      location: { kind: "segment", from: { x: 4 * n, z: 0 }, to: { x: 4 * n, z: 0.6 } }, decision: { decision, note: null },
    });
    const left = (...decisions: string[]): unknown => ({ snapshotId: SENT_ID, version: 2, measured: true, mayDecide: false, withVenue: false, places: decisions.map((decision, n) => place(n + 1, decision)) });
    const sent = (id = SENT_ID): unknown => ({
      id, configurationId: MINE, version: 2,
      payload: {
        config: { id: MINE, name: "Winter dinner", guestCount: 120, layoutStyle: "dinner-rounds" },
        venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
        space: { name: "Grand Hall", widthM: 20, lengthM: 10, heightM: 7 }, timing: null, instructions: null, phases: [],
        totals: { entries: [], totalRows: 0, totalItems: 0 }, diagramUrl: null,
        floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 }, { x: 0, z: 10 }], objects: [] },
        webViewUrl: `http://localhost:5173/hallkeeper/${MINE}`, generatedAt: "2026-12-16T09:30:00.000Z", approval: null,
      },
      diagramUrl: null, pdfUrl: null, sourceHash: "a".repeat(64), createdAt: "2026-12-16T09:30:00.000Z", createdBy: null, approvedAt: null, approvedBy: null,
    });
    const answered = (decision: "changes_requested" | "rejected" | "approved", ...decisions: string[]): void => {
      mocks.getAvailableTransitions.mockResolvedValue(gates(decision, ["submitted"]));
      mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, decision, "1b, the window wall (0.62 m): Too tight for the trolley"));
      mocks.getReviewGangways.mockResolvedValue(left(...decisions));
    };

    it.each(["changes_requested", "rejected"] as const)("has the marks that the message names, where the answer is %s", async (decision) => {
      answered(decision, "approved", "denied");
      mocks.getLatestSnapshot.mockResolvedValue(sent());
      render(<SubmitForReviewPanel />);
      const drawn = await screen.findByTestId("sent-plan");
      expect(screen.getByTestId("venue-answer").contains(drawn)).toBe(true);
      expect(mocks.getLatestSnapshot).toHaveBeenCalledExactlyOnceWith(MINE);
      expect([...drawn.querySelectorAll(".rev-plan__plate")].map((one) => [one.textContent, one.getAttribute("data-accepted")])).toEqual([["1a", "true"], ["1b", "false"]]);
      expect(within(drawn).getByRole("img", { name: "Plan of Winter dinner as submitted: 0 pieces in the Grand Hall, with 1 tight gangway marked" })).toBeTruthy();
      // What has been moved in the room since is not on it.
      expect(drawn.querySelector("figcaption")?.textContent).toBe("Version 2, as it was sent. Each mark is a place on a tight gangway.");
    });

    it("is not asked for where the layout was approved, nor where it has no tight gangway", async () => {
      answered("approved", "approved");
      const { unmount } = render(<SubmitForReviewPanel />);
      await screen.findByText("Tight gangways: 1 accepted.");
      unmount();
      answered("changes_requested");
      render(<SubmitForReviewPanel />);
      await screen.findByTestId("venue-answer");
      await waitFor(() => { expect(mocks.getReviewGangways).toHaveBeenCalledTimes(2); });
      expect(mocks.getLatestSnapshot).not.toHaveBeenCalled();
    });

    it("is not drawn when it is another version than the marks are of", async () => {
      answered("changes_requested", "denied");
      mocks.getLatestSnapshot.mockResolvedValue(sent("44444444-4444-4444-8444-444444444444"));
      render(<SubmitForReviewPanel />);
      await screen.findByText("Tight gangways: 1 refused.");
      await waitFor(() => { expect(screen.queryByText("Loading the plan that was sent…")).toBeNull(); });
      expect(screen.queryByTestId("sent-plan")).toBeNull();
    });

    it("says when it cannot be loaded, and loads it on Try again, which keeps the keyboard and then gives it to the plan", async () => {
      answered("changes_requested", "denied");
      mocks.getLatestSnapshot.mockRejectedValueOnce(new Error("offline"));
      render(<SubmitForReviewPanel />);
      await screen.findByText("The plan that was sent could not be loaded.");
      const reading = deferred<unknown>();
      mocks.getLatestSnapshot.mockReturnValueOnce(reading.promise);
      const again = within(screen.getByTestId("venue-answer")).getByRole("button", { name: "Try again" });
      again.focus();
      fireEvent.click(again);
      expect([again.textContent, again.getAttribute("aria-disabled"), document.activeElement === again]).toEqual(["Loading it again…", "true", true]);
      fireEvent.click(again);
      await act(async () => { reading.resolve(sent()); await reading.promise; });
      await waitFor(() => { expect(document.activeElement).toBe(screen.getByTestId("sent-plan")); });
      expect(mocks.getLatestSnapshot).toHaveBeenCalledTimes(2);
    });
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
    expect(failed.querySelector("p")?.textContent).toBe(NOTE_NOT_LOADED);
    // The layout can still be sent meanwhile.
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeTruthy();
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("venue-answer")).querySelector(".submit-review__answer-note")?.textContent).toBe(note);
    expect(screen.queryByTestId("venue-answer-failed")).toBeNull();
  });

  it("keeps the note's Try again, its name and the keyboard while it loads, then puts the keyboard on the summary", async () => {
    const note = "Please keep the fire exit by the stage clear.";
    const late = deferred<ReviewHistoryEntry[]>();
    mocks.getAvailableTransitions.mockResolvedValue(gates("changes_requested", ["submitted"]));
    mocks.getReviewHistory.mockRejectedValueOnce(new Error("Network error")).mockReturnValueOnce(late.promise);
    render(<SubmitForReviewPanel />);
    const failed = await screen.findByTestId("venue-answer-failed");
    const again = within(failed).getByRole("button", { name: "Try again" });
    act(() => { again.focus(); });
    fireEvent.click(again);
    expect([again.hasAttribute("disabled"), again.getAttribute("aria-disabled"), again.getAttribute("aria-busy"), again.textContent])
      .toEqual([false, "true", "true", "Loading it again…"]);
    expect(within(failed).getByRole("button", { name: "Try again" })).toBe(again);
    expect(document.activeElement).toBe(again);
    expect(working()).toBe("Loading it again…");
    await act(async () => { late.resolve(sentBack(MINE, "changes_requested", note)); await late.promise; });
    expect((await screen.findByTestId("venue-answer")).querySelector(".submit-review__answer-note")?.textContent).toBe(note);
    await keyboardOn(() => screen.getByRole("button", { name: "Review saved plan: Changes Requested" }));
  });
});

describe("a status that could not be checked", () => {
  it("keeps the panel, says so, and checks again on Try again, which keeps its name and the keyboard while it works", async () => {
    const second = deferred<ReturnType<typeof gates>>();
    mocks.getAvailableTransitions.mockRejectedValueOnce(new Error("Network error")).mockReturnValueOnce(second.promise);
    render(<SubmitForReviewPanel />);
    const button = await screen.findByRole("button", { name: "Review saved plan: Not known" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const failed = screen.getByTestId("review-check-failed");
    expect(failed.querySelector("p")?.textContent).toBe("Could not check where this layout stands.");
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).toBeNull();
    const again = within(failed).getByRole("button", { name: "Try again" });
    act(() => { again.focus(); });
    fireEvent.click(again);
    // The same button, not switched off: busy, it takes no press, and its working words are said beside it.
    expect(within(failed).getByRole("button", { name: "Try again" })).toBe(again);
    expect([again.hasAttribute("disabled"), again.getAttribute("aria-disabled"), again.getAttribute("aria-busy")]).toEqual([false, "true", "true"]);
    expect(again.textContent).toBe("Checking again…");
    expect(document.activeElement).toBe(again);
    expect(working()).toBe("Checking again…");
    fireEvent.click(again);
    expect(mocks.getAvailableTransitions).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Review saved plan: Not known" }).getAttribute("aria-busy")).toBe("true");
    await act(async () => { second.resolve(gates("draft", ["submitted"])); await second.promise; });
    expect(await screen.findByRole("button", { name: "Review saved plan: Draft" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeTruthy();
    expect(screen.queryByTestId("review-check-failed")).toBeNull();
    // Its notice answered, the keyboard goes to the summary, which names where the layout stands.
    await keyboardOn(() => screen.getByRole("button", { name: "Review saved plan: Draft" }));
    expect(working()).toBe("");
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
    // The venue had answered meanwhile: the route's own refusal of a withdrawal from a state the layout has left.
    await act(async () => { refusal.reject(refused(409, { error: "Cannot withdraw from state 'approved'", code: "INVALID_TRANSITION" })); await refusal.promise.catch(() => undefined); });
    await waitFor(() => { expect(button.getAttribute("aria-expanded")).toBe("true"); });
    expect(screen.getByRole("alert").textContent).toBe("Nothing was taken back this time: this layout's review had already moved on. Check where it stands above.");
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
    // Open, the summary names where the layout stands, not the failure its own line has said; folded, it says it.
    const button = await summary();
    expect(button.getAttribute("aria-label")).toBe("Review saved plan: Draft");
    fireEvent.click(button);
    expect(button.getAttribute("aria-label")).toBe("Review saved plan: Draft, action failed");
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
    // The refusal's notice and its Try again go; the line that says what happened says it, beside Submit.
    expect(screen.queryByTestId("aisle-check-not-saved")).toBeNull();
    expect(said()).toBe(NOT_SENT_AISLE_CHECK_SAVED);
    expect(screen.getByRole("status")).toBe(screen.getByTestId("review-said"));
    // Folded, the summary still says the last press failed: the layout has not gone.
    const button = await summary();
    fireEvent.click(button);
    expect(button.getAttribute("aria-label")).toBe("Review saved plan: Changes Requested, action failed");
    fireEvent.click(button);
    expect(mocks.submitForReview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Submit for Approval" }));
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(screen.queryByTestId("aisle-check-not-saved")).toBeNull();
  });

  it("keeps saying the layout has not gone, with its Try again, when the layout's status cannot be read after the refusal", async () => {
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    // One outage fails the aisle check's read and every read of the status after it.
    mocks.getConfig.mockRejectedValue(new Error("Network error"));
    mocks.getAvailableTransitions.mockRejectedValue(new Error("Network error"));
    mocks.getReviewHistory.mockRejectedValue(new Error("Network error"));
    fireEvent.click(submit);
    await screen.findByTestId("review-check-failed");
    await waitFor(() => { expect(screen.getByRole("button", { name: "Review saved plan: Not known" }).getAttribute("aria-busy")).toBe("false"); });
    // Nothing saved the check: the refusal stands, with its way to try again, and nothing says it is saved.
    const notice = screen.getByTestId("aisle-check-not-saved");
    expect(within(notice).getByRole("alert").textContent).toBe(NOT_SENT_AISLE_CHECK);
    expect(within(notice).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText(NOT_SENT_AISLE_CHECK_SAVED)).toBeNull();
    expect(said()).toBe("");
    expect(isGangwayReviewNotSaved(MINE)).toBe(true);
  });

  it("says the check is saved only once a record of this same layout saves it: another layout's own try changes nothing here", async () => {
    render(<SubmitForReviewPanel />);
    await screen.findByRole("button", { name: "Submit for Approval" });
    mocks.getConfig.mockRejectedValue(new Error("Network error"));
    vi.useFakeTimers();
    // A change on this layout: its record fails, and its own try is owed a while later.
    scheduleGangwayReviewRecord({ flush: () => Promise.resolve(true) });
    await act(async () => { await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS); });
    // The person opens another layout and sends it; its aisle check is refused too.
    open(ANOTHER);
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    fireEvent.click(screen.getByRole("button", { name: "Submit for Approval" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(screen.getByRole("alert").textContent).toBe(NOT_SENT_AISLE_CHECK);
    // The first layout's own try comes due with the other open: it names the first, and changes nothing here.
    await act(async () => { await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS); });
    const notice = screen.getByTestId("aisle-check-not-saved");
    expect(within(notice).getByRole("alert").textContent).toBe(NOT_SENT_AISLE_CHECK);
    expect(said()).toBe("");
    // This layout's own Try again saves its check: now, and only now, it is said to be saved.
    mocks.getConfig.mockResolvedValue({ metadata: null, revision: REVISION });
    fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    vi.useRealTimers();
    expect(screen.queryByTestId("aisle-check-not-saved")).toBeNull();
    expect(said()).toBe(NOT_SENT_AISLE_CHECK_SAVED);
    expect([isGangwayReviewNotSaved(MINE), isGangwayReviewNotSaved(ANOTHER)]).toEqual([true, false]);
  });

  it("keeps its Try again, its name and the keyboard while it works, then puts the keyboard on Submit once the check is saved", async () => {
    mocks.getConfig.mockRejectedValue(new Error("Network error"));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Submit for Approval" }));
    const notice = await screen.findByTestId("aisle-check-not-saved");
    const again = within(notice).getByRole("button", { name: "Try again" });
    const read = deferred<{ readonly metadata: null; readonly revision: number }>();
    mocks.getConfig.mockReturnValueOnce(read.promise);
    act(() => { again.focus(); });
    fireEvent.click(again);
    await waitFor(() => { expect(again.getAttribute("aria-busy")).toBe("true"); });
    expect([again.hasAttribute("disabled"), again.getAttribute("aria-disabled"), again.textContent]).toEqual([false, "true", "Trying again…"]);
    expect(within(notice).getByRole("button", { name: "Try again" })).toBe(again);
    expect(document.activeElement).toBe(again);
    expect(working()).toBe("Trying again…");
    await act(async () => { read.resolve({ metadata: null, revision: REVISION }); await read.promise; });
    await waitFor(() => { expect(screen.queryByTestId("aisle-check-not-saved")).toBeNull(); });
    await keyboardOn(() => screen.getByRole("button", { name: "Submit for Approval" }));
    expect(said()).toBe(NOT_SENT_AISLE_CHECK_SAVED);
  });
});

describe("the aisle check's Try again, pressed twice or left at work", () => {
  /** Opens `configId` and sends it with its aisle check refused, so that the check's Try again is there. */
  async function refusedFor(configId: string): Promise<HTMLElement> {
    open(configId);
    mocks.getConfig.mockRejectedValue(new Error("Network error"));
    fireEvent.click(await screen.findByRole("button", { name: "Submit for Approval" }));
    return aisleTryAgain();
  }

  it("records once for two presses in one turn, the second before the page has drawn the first, and then lets the layout go", async () => {
    render(<SubmitForReviewPanel />);
    const again = await refusedFor(ANOTHER);
    mocks.getConfig.mockResolvedValue({ metadata: null, revision: REVISION });
    const before = mocks.getConfig.mock.calls.length;
    act(() => {
      fireEvent.click(again);
      expect([again.getAttribute("aria-disabled"), again.textContent]).toEqual([null, "Try again"]);
      fireEvent.click(again);
    });
    await waitFor(() => { expect(screen.queryByTestId("aisle-check-not-saved")).toBeNull(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(mocks.getConfig.mock.calls.length - before).toBe(1);
    expect(said()).toBe(NOT_SENT_AISLE_CHECK_SAVED);
    expect(mocks.submitForReview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Submit for Approval" }));
    await waitFor(() => { expect(said()).toBe(SENT); });
    expect(mocks.submitForReview).toHaveBeenCalledTimes(1);
  });

  it("goes on saying it works when a try pressed on the layout before it ends", async () => {
    render(<SubmitForReviewPanel />);
    await refusedFor(ANOTHER);
    const first = await refusedFor(MINE);
    const mine = deferred<{ readonly metadata: null; readonly revision: number }>();
    const another = deferred<{ readonly metadata: null; readonly revision: number }>();
    mocks.getConfig.mockImplementation((configId: string) => (configId === MINE ? mine.promise : another.promise));
    fireEvent.click(first);
    await waitFor(() => { expect(first.getAttribute("aria-busy")).toBe("true"); });
    // The other layout, whose own check is not saved either, is opened and tried again before the first has answered.
    open(ANOTHER);
    const second = await aisleTryAgain();
    fireEvent.click(second);
    await act(async () => { mine.resolve({ metadata: null, revision: REVISION }); await mine.promise; });
    await waitFor(() => { expect(mocks.getConfig).toHaveBeenLastCalledWith(ANOTHER); });
    expect([second.isConnected, second.getAttribute("aria-busy"), working()]).toEqual([true, "true", "Trying again…"]);
    await act(async () => { another.resolve({ metadata: null, revision: REVISION }); await another.promise; });
    await waitFor(() => { expect(screen.queryByTestId("aisle-check-not-saved")).toBeNull(); });
    expect(working()).toBe("");
  });
});

describe("an aisle check the review lock refuses", () => {
  /** The API's own refusal of a write to a layout the venue has, or has answered (require-editable-config in the API). */
  const locked = (status: string): InstanceType<typeof ApiError> => refused(409, {
    error: `Configuration is locked for editing in state '${status}'. Withdraw the submission to edit, or request an admin override.`,
    code: "CONFIG_LOCKED", reviewStatus: status,
  });
  /** A pinch the stored check holds and this floor no longer has, so the check is written again. */
  const OLD_PINCH = {
    id: "gangway:xMin:table-1+wall:xMin", widthM: 0.9, guidance: { thresholdM: 1.1, source: "guidance" }, gangway: "the window wall",
    location: { kind: "segment", from: { x: 0, z: 0 }, to: { x: 1, z: 0 } }, pieceIds: ["table-1"], sides: ["the window wall", "Table 1"], status: "open",
  };
  beforeEach(() => {
    mocks.getConfig.mockResolvedValue({ metadata: { gangwayReview: { items: [OLD_PINCH] } }, revision: REVISION });
  });

  it.each([
    ["submitted", ["withdrawn"], "Awaiting Review"], ["approved", [], "Approved"],
  ] as const)("says a send of a layout already %s was not sent again, and offers no Try again the lock would refuse", async (status, moves, label) => {
    mocks.getAvailableTransitions.mockResolvedValueOnce(gates("draft", ["submitted"]));
    const read = deferred<ReturnType<typeof gates>>();
    mocks.getAvailableTransitions.mockReturnValue(read.promise);
    mocks.patchConfigMetadata.mockRejectedValue(locked(status));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Submit for Approval" }));
    // At once, before the layout has been read again.
    expect((await screen.findByRole("alert")).textContent).toBe(LOCKED_NOT_SENT);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await act(async () => { read.resolve(gates(status, moves)); await read.promise; });
    await screen.findByRole("button", { name: `Review saved plan: ${label}` });
    expect(screen.getByRole("alert").textContent).toBe(LOCKED_NOT_SENT);
    expect(screen.getByTestId("submit-for-review-panel").textContent).not.toMatch(/has not gone to the venue|Try again/u);
    expect(mocks.submitForReview).not.toHaveBeenCalled();
  });

  it("says so on the check's own Try again too, reads where the layout stands, and offers the check again once the layout is taken back", async () => {
    // The check fails for want of a connection; meanwhile the layout is sent from another tab.
    mocks.getConfig.mockRejectedValueOnce(new Error("Network error"));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Submit for Approval" }));
    const again = await aisleTryAgain();
    mocks.patchConfigMetadata.mockRejectedValue(locked("submitted"));
    const read = deferred<ReturnType<typeof gates>>();
    mocks.getAvailableTransitions.mockReturnValueOnce(read.promise);
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    fireEvent.click(again);
    // At once, before the layout has been read again: the lock's words alone, not the refusal they answer beside them.
    await waitFor(() => { expect(screen.getAllByRole("alert").map((line) => line.textContent)).toEqual([LOCKED_NOT_CHECKED]); });
    expect(screen.queryByTestId("aisle-check-not-saved")).toBeNull();
    await act(async () => { read.resolve(gates("submitted", ["withdrawn"])); await read.promise; });
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(screen.getByRole("alert").textContent).toBe(LOCKED_NOT_CHECKED);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    const notice = await screen.findByTestId("aisle-check-not-saved");
    expect(notice.querySelector("p")?.textContent).toBe(AISLE_CHECK_LINE);
    expect(within(notice).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("a reader the review never holds back", () => {
  const reader = (role: string, venueId: string | null, platformRole: "none" | "admin" = "none") =>
    ({ id: "reader-1", name: "Reader", email: "", role, platformRole, venueId });

  it.each([
    ["an administrator of the layout's venue", reader("admin", "venue-a"), SEND_LINE_NOT_HELD],
    ["a platform administrator", reader("planner", null, "admin"), SEND_LINE_NOT_HELD],
    ["an administrator of another venue", reader("admin", "venue-b"), SEND_LINE],
    ["the venue's staff", reader("staff", "venue-a"), SEND_LINE],
  ] as const)("tells %s only what holds for them before Submit", async (_who, user, line) => {
    useAuthStore.setState({ user });
    useEditorStore.setState({ venueId: "venue-a" });
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    expect(document.getElementById(submit.getAttribute("aria-describedby") ?? "")?.textContent).toBe(line);
  });

  it("tells an administrator of the layout's venue what withdrawing does, and not that it lets them change it", async () => {
    useAuthStore.setState({ user: reader("admin", "venue-a") });
    useEditorStore.setState({ venueId: "venue-a" });
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await summary());
    const withdraw = screen.getByRole("button", { name: "Withdraw" });
    expect(document.getElementById(withdraw.getAttribute("aria-describedby") ?? "")?.textContent).toBe(WITHDRAW_LINE_NOT_HELD);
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
    const again = within(failed).getByRole("button", { name: "Try again" });
    // It takes no press, and says so, without being switched off.
    expect([again.hasAttribute("disabled"), again.getAttribute("aria-disabled")]).toEqual([false, "true"]);
    fireEvent.click(again);
    expect(mocks.getReviewHistory).toHaveBeenCalledTimes(1);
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
    expect(working()).toBe("Loading it again…");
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

/** The route's own refusal, as the API client hands it on (configuration-reviews.ts in the API). */
function refused(status: number, body: { readonly error: string; readonly code: string; readonly currentStatus?: string; readonly reviewStatus?: string }): InstanceType<typeof ApiError> {
  return new ApiError(status, body.error, body.code, undefined, body);
}

describe("a send or a withdrawal refused", () => {
  it("reads the layout again, says so in the panel's own words, and leaves the keyboard on the summary once Submit has gone", async () => {
    mocks.getAvailableTransitions.mockResolvedValueOnce(gates("changes_requested", ["submitted"]));
    mocks.getReviewHistory.mockResolvedValue(sentBack(MINE, "changes_requested", "Move the cake table."));
    // Another tab sent it first: this one's send is refused as a move from a state the layout has left.
    mocks.submitForReview.mockRejectedValueOnce(refused(409, { error: "Cannot submit from state 'submitted'", code: "INVALID_TRANSITION", currentStatus: "submitted" }));
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    act(() => { submit.focus(); });
    fireEvent.click(submit);
    // The keyboard comes to the summary, which names where the layout stands; the alert has said the failure, once.
    const button = await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    // Beside "Awaiting Review" and a Withdraw, words that it had not gone would have the person take it back.
    expect(screen.getByRole("alert").textContent).toBe("This layout has already gone to the venue, so it was not sent again. Check where it stands above.");
    expect(screen.getByTestId("submit-for-review-panel").textContent).not.toMatch(/has not gone to the venue/u);
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).toBeNull();
    await keyboardOn(() => button);
    expect(useEditorStore.getState().reviewStatus).toBe("submitted");
    expect(useEditorStore.getState().lockReason).toBe("in-review");
  });

  it("says a send stopped by the API's limit in the panel's own words, never the API's", async () => {
    mocks.submitForReview.mockRejectedValueOnce(refused(429, { error: "Too many requests — please slow down.", code: "RATE_LIMITED" }));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Submit for Approval" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("The layout has not gone to the venue: too many requests reached Venviewer from here in the last minute. Send it again in a minute.");
    expect(screen.getByTestId("submit-for-review-panel").textContent).not.toMatch(/slow down|Too many requests —/u);
  });

  it("never says a layout taken back from another tab has not been taken back", async () => {
    mocks.getAvailableTransitions.mockResolvedValueOnce(gates("submitted", ["withdrawn"]));
    mocks.withdrawReview.mockRejectedValueOnce(refused(409, { error: "Cannot withdraw from state 'withdrawn'", code: "INVALID_TRANSITION", currentStatus: "withdrawn" }));
    mocks.getAvailableTransitions.mockResolvedValue(gates("withdrawn", ["submitted"]));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await summary());
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    await screen.findByRole("button", { name: "Review saved plan: Withdrawn" });
    expect(screen.getByRole("alert").textContent).toBe("Nothing was taken back this time: this layout's review had already moved on. Check where it stands above.");
  });

  it("says a withdrawal whose answer was lost may have gone through, and to look before trying again", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    mocks.withdrawReview.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await summary());
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("No clear answer came back, so the layout may have been taken back from the venue. Check where it stands above before you withdraw it again.");
  });
});

describe("a send stopped for another reason, of a layout that had gone already", () => {
  const ALREADY_GONE = "This layout has already gone to the venue, so it was not sent again. Check where it stands above.";
  const GONE_NOT_SAVED = "This layout has already gone to the venue, so it was not sent again. Your latest changes are not saved.";
  const panel = (): string => screen.getByTestId("submit-for-review-panel").textContent ?? "";
  const aisleCheckFails = (): void => { mocks.getConfig.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR")); };
  const limited = (): void => { mocks.submitForReview.mockRejectedValueOnce(refused(429, { error: "Too many requests — please slow down.", code: "RATE_LIMITED" })); };
  const saveFails = (): void => { useEditorStore.setState({ isDirty: true }); mocks.flushAutoSave.mockResolvedValue(false); };
  /** Draft as the plan opened here. Since then another tab has sent it, and the reading after the stopped send says so. */
  const sentElsewhere = (status: string, moves: readonly string[]): void => {
    mocks.getAvailableTransitions.mockResolvedValueOnce(gates("draft", ["submitted"]));
    mocks.getAvailableTransitions.mockResolvedValue(gates(status, moves));
  };
  const press = async (): Promise<void> => { fireEvent.click(await screen.findByRole("button", { name: "Submit for Approval" })); };

  it.each([
    ["its aisle check could not be saved", "Awaiting Review", aisleCheckFails, "submitted", ["withdrawn"], ALREADY_GONE],
    ["its aisle check could not be saved", "Approved", aisleCheckFails, "approved", [], ALREADY_GONE],
    ["too many requests had been made", "Under Review", limited, "under_review", ["withdrawn"], ALREADY_GONE],
    ["too many requests had been made", "Archived", limited, "archived", [], ALREADY_GONE],
    ["the layout had not saved", "Awaiting Review", saveFails, "submitted", ["withdrawn"], GONE_NOT_SAVED],
  ] as const)("stopped because %s, says it has gone once the layout is read (%s), and offers nothing to press for the send", async (_why, label, stop, status, moves, words) => {
    sentElsewhere(status, moves);
    stop();
    render(<SubmitForReviewPanel />);
    await press();
    const button = await screen.findByRole("button", { name: `Review saved plan: ${label}` });
    expect(screen.getByRole("alert").textContent).toBe(words);
    expect(panel()).not.toMatch(/has not gone to the venue|Send it when you are ready/u);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).toBeNull();
    // The Submit it was pressed on has gone: the keyboard is where the status is named.
    await keyboardOn(() => button);
  });

  it.each([
    ["Withdrawn", "withdrawn"], ["Rejected", "rejected"], ["Changes Requested", "changes_requested"], ["Draft", "draft"],
  ] as const)("goes on saying that it has not gone, and offers the send again, where the layout is read as %s", async (label, status) => {
    sentElsewhere(status, ["submitted"]);
    mocks.getConfig.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    render(<SubmitForReviewPanel />);
    await press();
    await waitFor(() => { expect(mocks.getAvailableTransitions).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(screen.getByRole("button", { name: `Review saved plan: ${label}` }).getAttribute("aria-busy")).toBe("false"); });
    expect(screen.getByRole("alert").textContent).toBe(NOT_SENT_AISLE_CHECK);
    expect(panel()).not.toMatch(/already gone/u);
    expect(within(screen.getByTestId("aisle-check-not-saved")).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeTruthy();
  });

  it("says it at a later reading too, where the first after the stopped send still found it with the person", async () => {
    mocks.getAvailableTransitions.mockResolvedValueOnce(gates("draft", ["submitted"]));
    mocks.getAvailableTransitions.mockResolvedValueOnce(gates("changes_requested", ["submitted"]));
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    limited();
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    mocks.getReviewHistory.mockRejectedValueOnce(new Error("Network error"));
    fireEvent.click(submit);
    const note = await screen.findByTestId("venue-answer-failed");
    expect(screen.getByRole("alert").textContent).toMatch(/^The layout has not gone to the venue: too many requests/u);
    fireEvent.click(within(note).getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(screen.getByRole("alert").textContent).toBe(ALREADY_GONE);
  });

  it("says it too when the layout could not be read at first, and its status comes by Try again", async () => {
    mocks.getAvailableTransitions.mockResolvedValueOnce(gates("draft", ["submitted"]));
    mocks.getAvailableTransitions.mockRejectedValueOnce(new Error("Network error"));
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    aisleCheckFails();
    render(<SubmitForReviewPanel />);
    await press();
    fireEvent.click(within(await screen.findByTestId("review-check-failed")).getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(screen.getByRole("alert").textContent).toBe(ALREADY_GONE);
    expect(panel()).not.toMatch(/has not gone to the venue/u);
  });

  it("says nothing of the send being ready when the aisle check is saved while the layout is being read", async () => {
    mocks.getAvailableTransitions.mockResolvedValueOnce(gates("draft", ["submitted"]));
    const read = deferred<ReturnType<typeof gates>>();
    mocks.getAvailableTransitions.mockReturnValue(read.promise);
    aisleCheckFails();
    render(<SubmitForReviewPanel />);
    await press();
    fireEvent.click(await aisleTryAgain());
    await waitFor(() => { expect(said()).toBe(NOT_SENT_AISLE_CHECK_SAVED); });
    await act(async () => { read.resolve(gates("submitted", ["withdrawn"])); await read.promise; });
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(said()).toBe("");
    expect(screen.getByRole("alert").textContent).toBe(ALREADY_GONE);
  });

  it("still says that no clear answer came back, since this press may be the one that sent it", async () => {
    sentElsewhere("submitted", ["withdrawn"]);
    mocks.submitForReview.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    render(<SubmitForReviewPanel />);
    await press();
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(screen.getByRole("alert").textContent)
      .toBe("No clear answer came back, so the layout may have gone to the venue. Check where it stands above before you send it again.");
  });

  it("never says a send that landed was not sent, when a room timeline preview began while it was on its way", async () => {
    sentElsewhere("submitted", ["withdrawn"]);
    const post = deferred<{ reviewStatus: string; notificationPolicy: string }>();
    mocks.submitForReview.mockReturnValueOnce(post.promise);
    render(<SubmitForReviewPanel />);
    await press();
    await waitFor(() => { expect(mocks.submitForReview).toHaveBeenCalled(); });
    setLayoutTimelineMutationLock(true);
    await act(async () => { post.resolve({ reviewStatus: "submitted", notificationPolicy: "team_requested" }); await post.promise; });
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(screen.getByRole("alert").textContent).toBe(TIMELINE_PREVIEW_REVIEW_MESSAGE);
  });

  it("says nothing of it on the next layout opened, which the venue has", async () => {
    mocks.getAvailableTransitions.mockImplementation((configId: string) => Promise.resolve(configId === MINE ? gates("draft", ["submitted"]) : gates("submitted", ["withdrawn"])));
    limited();
    render(<SubmitForReviewPanel />);
    await press();
    await screen.findByRole("alert");
    open(ANOTHER);
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(panel()).not.toMatch(/already gone/u);
  });

  it("keeps a withdrawal's own words when the reading after it finds the layout still with the venue", async () => {
    // A send is stopped here, the layout taken for gone, and then its Withdraw is refused.
    sentElsewhere("submitted", ["withdrawn"]);
    limited();
    mocks.withdrawReview.mockRejectedValueOnce(refused(429, { error: "Too many requests — please slow down.", code: "RATE_LIMITED" }));
    render(<SubmitForReviewPanel />);
    await press();
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw" }));
    await waitFor(() => { expect(mocks.getAvailableTransitions).toHaveBeenCalledTimes(3); });
    await waitFor(() => { expect(screen.getByRole("button", { name: /^Review saved plan: Awaiting Review/u }).getAttribute("aria-busy")).toBe("false"); });
    expect(screen.getByRole("alert").textContent)
      .toBe("The layout has not been taken back from the venue: too many requests reached Venviewer from here in the last minute. Withdraw it again in a minute.");
  });
});

describe("after a press", () => {
  it("says the layout went to the venue's reviewers, in a line there from the start, and puts the keyboard on the summary", async () => {
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    // There before anything is said, empty, so its words are heard when it fills.
    const line = screen.getByTestId("review-said");
    expect([line.getAttribute("role"), line.textContent]).toEqual(["status", ""]);
    act(() => { submit.focus(); });
    fireEvent.click(submit);
    const button = await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    expect(screen.getByTestId("review-said")).toBe(line);
    expect(said()).toBe(SENT);
    await keyboardOn(() => button);
  });

  it("says the layout was taken back, and puts the keyboard on the summary", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await summary());
    const withdraw = screen.getByRole("button", { name: "Withdraw" });
    act(() => { withdraw.focus(); });
    fireEvent.click(withdraw);
    const button = await screen.findByRole("button", { name: "Review saved plan: Withdrawn" });
    expect(said()).toBe(WITHDRAWN);
    await keyboardOn(() => button);
  });

  it("puts the keyboard on the summary after a send on the next layout opened, as on the first", async () => {
    render(<SubmitForReviewPanel />);
    for (const configId of [MINE, ANOTHER]) {
      if (configId === ANOTHER) open(ANOTHER);
      const submit = await screen.findByRole("button", { name: "Submit for Approval" });
      act(() => { submit.focus(); });
      fireEvent.click(submit);
      const button = await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
      await keyboardOn(() => button);
    }
  });

  it("keeps Submit, its name and the keyboard while the send works, and takes no second press", async () => {
    const post = deferred<{ reviewStatus: string; notificationPolicy: string }>();
    mocks.submitForReview.mockReturnValueOnce(post.promise);
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    expect(working()).toBe("");
    act(() => { submit.focus(); });
    fireEvent.click(submit);
    await waitFor(() => { expect(mocks.submitForReview).toHaveBeenCalledTimes(1); });
    // The same button, said busy and taking no press, never switched off: a switched-off button drops the keyboard.
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBe(submit);
    expect([submit.hasAttribute("disabled"), submit.getAttribute("aria-disabled"), submit.getAttribute("aria-busy")]).toEqual([false, "true", "true"]);
    expect(submit.textContent).toBe("Submitting…");
    expect(document.activeElement).toBe(submit);
    expect(working()).toBe("Submitting…");
    fireEvent.click(submit);
    fireEvent.click(submit);
    // Long enough for a send begun by either to have saved, checked the aisles and gone.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(mocks.submitForReview).toHaveBeenCalledTimes(1);
    await act(async () => { post.resolve({ reviewStatus: "submitted", notificationPolicy: "team_requested" }); await post.promise; });
    await keyboardOn(() => screen.getByRole("button", { name: "Review saved plan: Awaiting Review" }));
    expect([working(), said()]).toEqual(["", SENT]);
  });

  it("sends once for two presses in one turn, the second before the page has drawn the first", async () => {
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    act(() => {
      fireEvent.click(submit);
      // Not drawn yet: the button still looks, and says, as it did before the first press.
      expect([submit.getAttribute("aria-disabled"), submit.textContent]).toEqual([null, "Submit for Approval"]);
      fireEvent.click(submit);
    });
    await screen.findByRole("button", { name: "Review saved plan: Awaiting Review" });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(mocks.submitForReview).toHaveBeenCalledTimes(1);
    expect(said()).toBe(SENT);
  });

  it("withdraws once for two presses in one turn, the second before the page has drawn the first", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    render(<SubmitForReviewPanel />);
    fireEvent.click(await summary());
    const withdraw = screen.getByRole("button", { name: "Withdraw" });
    act(() => {
      fireEvent.click(withdraw);
      expect([withdraw.getAttribute("aria-disabled"), withdraw.textContent]).toEqual([null, "Withdraw"]);
      fireEvent.click(withdraw);
    });
    await screen.findByRole("button", { name: "Review saved plan: Withdrawn" });
    expect(mocks.withdrawReview).toHaveBeenCalledTimes(1);
    expect(said()).toBe(WITHDRAWN);
  });

  it("keeps Withdraw, its name and the keyboard while it works, and takes no second press", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", ["withdrawn"]));
    const answer = deferred<string>();
    mocks.withdrawReview.mockReturnValueOnce(answer.promise);
    render(<SubmitForReviewPanel />);
    fireEvent.click(await summary());
    const withdraw = screen.getByRole("button", { name: "Withdraw" });
    act(() => { withdraw.focus(); });
    fireEvent.click(withdraw);
    expect(screen.getByRole("button", { name: "Withdraw" })).toBe(withdraw);
    expect([withdraw.hasAttribute("disabled"), withdraw.getAttribute("aria-disabled"), withdraw.getAttribute("aria-busy")]).toEqual([false, "true", "true"]);
    expect(document.activeElement).toBe(withdraw);
    expect(working()).toBe("Withdrawing…");
    fireEvent.click(withdraw);
    expect(mocks.withdrawReview).toHaveBeenCalledTimes(1);
    await act(async () => { answer.resolve("withdrawn"); await answer.promise; });
    await keyboardOn(() => screen.getByRole("button", { name: "Review saved plan: Withdrawn" }));
  });

  it("says a send stopped because the layout had not saved as it stands, never that the save failed", async () => {
    // A save still on its way, or refused, when the send gives up waiting for it: it may yet land.
    useEditorStore.setState({ isDirty: true });
    mocks.flushAutoSave.mockResolvedValue(false);
    render(<SubmitForReviewPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Submit for Approval" }));
    expect((await screen.findByRole("alert")).textContent).toBe(NOT_SAVED_AS_DRAWN);
    expect(NOT_SAVED_AS_DRAWN).not.toMatch(/failed/u);
    expect(mocks.submitForReview).not.toHaveBeenCalled();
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
    await waitFor(() => { expect(said()).toBe("The venue already has this layout as it stands, so it was not sent again."); });
    expect((await summary()).getAttribute("aria-label")).toBe("Review saved plan: Draft");
    expect(screen.getByTestId("venue-answer").querySelector(".submit-review__answer-note")?.textContent).toBe(note);
  });

  it("keeps the keyboard on Submit when a send stops and Submit is still offered", async () => {
    mocks.submitForReview.mockRejectedValueOnce(refused(409, { error: "Someone else changed this at the same moment. Please try again.", code: "RETRY" }));
    render(<SubmitForReviewPanel />);
    const submit = await screen.findByRole("button", { name: "Submit for Approval" });
    act(() => { submit.focus(); });
    fireEvent.click(submit);
    expect((await screen.findByRole("alert")).textContent).toBe("The layout has not gone to the venue: another change was being saved at the same moment. Send it again.");
    // The status read again after the refusal: still a draft, so Submit stays, and so does the keyboard.
    await waitFor(() => { expect(mocks.getAvailableTransitions).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(screen.getByRole("button", { name: "Review saved plan: Draft" }).getAttribute("aria-busy")).toBe("false"); });
    expect(document.activeElement).toBe(submit);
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
    // What a person sees, in order: the line that says what happened is there, empty, until something has.
    const order = [...body.children].filter((element) => (element.textContent ?? "") !== "")
      .map((element) => (element.getAttribute("data-testid") ?? element.textContent ?? "").trim());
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
      await keyboardOn(() => button);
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

  it("stays folded when the first piece is put down on a new, empty draft: the person is at work in the room", async () => {
    useEditorStore.setState({ objects: [] });
    render(<SubmitForReviewPanel />);
    await waitFor(() => { expect(mocks.getReviewHistory).toHaveBeenCalled(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    act(() => { useEditorStore.setState({ objects: [chair] }); });
    const button = await summary();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).toBeNull();
    // Opened by the person, the way to send is there.
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeTruthy();
  });

  it("arrives folded on a layout taken back with nothing on the floor and no answer from the venue", async () => {
    useEditorStore.setState({ objects: [] });
    mocks.getAvailableTransitions.mockResolvedValue(gates("withdrawn", ["submitted"]));
    render(<SubmitForReviewPanel />);
    expect((await screen.findByRole("button", { name: "Review saved plan: Withdrawn" })).getAttribute("aria-expanded")).toBe("false");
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
    expect((await screen.findByTestId("venue-answer-failed")).querySelector("p")?.textContent).toBe(NOTE_NOT_LOADED);
  });
});
