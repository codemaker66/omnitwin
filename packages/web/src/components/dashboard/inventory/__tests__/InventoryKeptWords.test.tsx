import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { InventoryAssessment } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { forgetAllDeskWords, keepWords, recallWords, unsavedWordsNamed } from "../../desk-words.js";
import { InventoryDemand } from "../InventoryDemand.js";
import { inventoryActionKey, writeInventoryAction, type InventoryPendingAction } from "../inventory-action-pending.js";
import { InventoryClockContext } from "../inventory-window.js";
import { keepTyped, typedFor } from "../stock-unsaved.js";
import { demandAssessment, demandIds, demandRelease, demandRemedy, occupiedWindow } from "./inventory-demand-fixtures.js";

// ---------------------------------------------------------------------------
// What a manager types about a stock decision stays theirs until it is on
// record or let go. Stock changes while they write, the connection drops, the
// page is loaded again: the facts are read afresh and the confirmation asked
// afresh, and the words are there.
// ---------------------------------------------------------------------------

const venueId = demandIds.venue;
const actorId = demandIds.actor;
const key = inventoryActionKey(actorId, venueId);
const mocks = vi.hoisted(() => ({ assess: vi.fn(), reserve: vi.fn(), revoke: vi.fn(), prepare: vi.fn(), approve: vi.fn(), remedy: vi.fn(), history: vi.fn() }));
vi.mock("../../../../api/venue-inventory-demand.js", () => ({
  assessVenueInventory: mocks.assess, approveInventoryReservation: mocks.reserve, revokeInventoryReservation: mocks.revoke,
  prepareInventoryRemedy: mocks.prepare, approveInventoryRemedy: mocks.approve, getInventoryRemedy: mocks.remedy, getInventoryReservationHistory: mocks.history,
}));
vi.mock("../../../../stores/auth-store.js", () => ({
  useAuthStore: Object.assign(
    (selector: (state: { user: { id: string } }) => unknown): unknown => selector({ user: { id: demandIds.actor } }),
    { getState: (): { user: { id: string } } => ({ user: { id: demandIds.actor } }) },
  ),
}));

/** The same facts, with this many chairs short, under another digest. */
function short(quantity: number, digest = "a"): InventoryAssessment {
  return { ...demandAssessment, assessmentDigest: digest.repeat(64), items: demandAssessment.items.map((item) => ({ ...item,
    availability: item.availability === null ? null : { ...item.availability, minimumRemainingQuantity: -quantity, maximumShortageQuantity: quantity } })) };
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.assess.mockResolvedValue(demandAssessment);
  mocks.history.mockResolvedValue([]);
  mocks.reserve.mockResolvedValue({ release: demandRelease, assessment: demandAssessment, replayed: false });
  mocks.prepare.mockResolvedValue({ remedy: demandRemedy, replayed: false });
  writeInventoryAction(key, null);
});
afterEach(() => { cleanup(); forgetAllDeskWords(); });

const stale = (): ApiError => new ApiError(409, "Stock or demand changed", "INVENTORY_ASSESSMENT_STALE");
const show = (): ReturnType<typeof render> => render(<InventoryDemand actorId={actorId} venueId={venueId} refreshKey={0} />);
const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };
const type = (label: string, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };
const field = (label: string): string => screen.getByLabelText<HTMLInputElement>(label).value;
const confirmation = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(/recorded times cover equipment setup through return/u);
const REVIEW = "Review reservation · McLaren wedding · Grand Hall";
const REMEDY = "Prepare remedy · Chiavari chair";
const REASON = "Reason for reservation decision";
const KEPT = "Reservation decision · McLaren wedding · Grand Hall";
const WORDS = "The couple moved 20 guests to the evening; agreed with the kitchen.";

/** The fresh assessment a refusal asks for has been read. */
async function assessedAgain(): Promise<void> {
  await waitFor(() => { expect(mocks.assess).toHaveBeenCalledTimes(2); });
  await waitFor(() => { expect(screen.queryByText("Assessing recorded demand and stock…")).toBeNull(); });
}

async function open(name: string): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name }));
}

describe("the reason for a reservation decision", () => {
  it("is still there after a refusal, over the new facts, with the confirmation asked again", async () => {
    mocks.reserve.mockRejectedValueOnce(stale());
    mocks.assess.mockResolvedValueOnce(demandAssessment).mockResolvedValue({ ...demandAssessment, assessmentDigest: "f".repeat(64) });
    show();
    await open(REVIEW);
    type(REASON, WORDS);
    fireEvent.click(confirmation());
    press("Approve reservation");
    const notice = await screen.findByText("Facts changed. Review a fresh assessment before choosing an action. What you typed is kept.");
    await waitFor(() => { expect(document.activeElement).toBe(notice); });

    await assessedAgain();
    press(KEPT);
    expect(field(REASON)).toBe(WORDS);
    expect(confirmation().checked).toBe(false);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Approve reservation" }).disabled).toBe(true);
    fireEvent.click(confirmation());
    press("Approve reservation");
    await screen.findByText("Reservation approved");
    expect(mocks.reserve.mock.calls[1]?.[1]).toMatchObject({ reason: WORDS, expectedAssessmentDigest: "f".repeat(64) });
    expect(unsavedWordsNamed(actorId)).toEqual([]);
    press("Done");
    expect(screen.queryByText("Not recorded yet:")).toBeNull();
  });

  it("stays when the review is closed or the desk is left, and goes only when it is discarded", async () => {
    const shown = show();
    await open(REVIEW);
    type(REASON, WORDS);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("button", { name: KEPT })).toBeTruthy();
    expect(unsavedWordsNamed(actorId)).toEqual(["a reason for a stock decision"]);
    shown.unmount();

    show();
    await open(REVIEW);
    expect(field(REASON)).toBe(WORDS);
    press("Discard reason");
    expect(field(REASON)).toBe("");
    expect(document.activeElement).toBe(screen.getByLabelText(REASON));
    press("Close review");
    expect(screen.queryByText("Not recorded yet:")).toBeNull();
  });

  it("is put back from the action itself when the page was loaded again before the refusal came", async () => {
    writeInventoryAction(key, { kind: "revoke", title: "McLaren wedding · Grand Hall", input: { commandId: demandIds.remedy, eventId: demandIds.event,
      spaceId: demandIds.space, window: demandAssessment.window, expectedSourceDigest: "b".repeat(64), expectedAssessmentDigest: "a".repeat(64), reason: WORDS } });
    mocks.revoke.mockRejectedValue(stale());
    show();
    await open("Check recorded result");
    await screen.findByText(/^Facts changed\./u);
    await assessedAgain();
    press(KEPT);
    expect(field(REASON)).toBe(WORDS);
  });

  it("is not written over by the older one an action still holds", () => {
    const sent: InventoryPendingAction = { kind: "revoke", title: "McLaren wedding · Grand Hall", input: { commandId: demandIds.remedy, eventId: demandIds.event,
      spaceId: demandIds.space, window: demandAssessment.window, expectedSourceDigest: "b".repeat(64), expectedAssessmentDigest: "a".repeat(64), reason: "Moved." } };
    const typed = typedFor(venueId, sent);
    if (typed?.form !== "reservation") throw new Error("fixture");
    keepWords(actorId, "reservation", typed.record, { ...typed.words, reason: WORDS });
    expect(keepTyped(actorId, venueId, sent)).toBe(true);
    expect(recallWords(actorId, "reservation", typed.record)?.reason).toBe(WORDS);
  });

  it("is listed at the venue it was written for, and at no other", async () => {
    const shown = show();
    await open(REVIEW);
    type(REASON, WORDS);
    shown.unmount();
    render(<InventoryDemand actorId={actorId} venueId="00000000-0000-4000-8000-0000000000fe" refreshKey={0} />);
    await screen.findByRole("button", { name: REVIEW });
    expect(screen.queryByText("Not recorded yet:")).toBeNull();
    cleanup();
    show();
    expect(await screen.findByRole("button", { name: KEPT })).toBeTruthy();
  });

  it("is not called lost or listed twice while nobody can tell whether it was recorded, and goes once it was", async () => {
    mocks.reserve.mockRejectedValueOnce(new ApiError(0, "Connection lost", "NETWORK_ERROR"));
    show();
    await open(REVIEW);
    type(REASON, WORDS);
    fireEvent.click(confirmation());
    press("Approve reservation");
    await screen.findByText("Result not confirmed");
    await waitFor(() => { expect(screen.getByRole("button", { name: "Close and check later" }).getAttribute("aria-disabled")).not.toBe("true"); });
    press("Close and check later");
    expect(screen.getByText("An earlier action is not confirmed")).toBeTruthy();
    expect(screen.queryByText("Not recorded yet:")).toBeNull();
    press("Check recorded result");
    await screen.findByText("Reservation approved");
    expect(unsavedWordsNamed(actorId)).toEqual([]);
  });

  it("is forgotten when the decision is recorded after the desk was left", async () => {
    let answer: ((value: unknown) => void) | undefined;
    mocks.reserve.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const shown = show();
    await open(REVIEW);
    type(REASON, WORDS);
    fireEvent.click(confirmation());
    press("Approve reservation");
    shown.unmount();
    answer?.({ release: demandRelease, assessment: demandAssessment, replayed: false });
    await waitFor(() => { expect(unsavedWordsNamed(actorId)).toEqual([]); });
  });

  it("is reached from another period, which is changed to the event's own", async () => {
    // As the stock page draws it: the dates are read on the venue's clock, whatever the device's own.
    render(<InventoryClockContext.Provider value={demandAssessment.timeZone}>
      <InventoryDemand actorId={actorId} venueId={venueId} refreshKey={0} /></InventoryClockContext.Provider>);
    await open(REVIEW);
    type(REASON, WORDS);
    press("Close review");
    mocks.assess.mockResolvedValue({ ...demandAssessment, sources: [] });
    type("From", "2026-09-20T10:00"); type("Until", "2026-09-21T10:00");
    press("Assess demand");
    await screen.findByText("No reservation sources in this period.");
    expect(mocks.assess.mock.calls.at(-1)?.[1]).toEqual({ startsAt: "2026-09-20T09:00:00.000Z", endsAt: "2026-09-21T09:00:00.000Z" });
    mocks.assess.mockResolvedValue({ ...demandAssessment, window: occupiedWindow });
    press(KEPT);
    await screen.findByRole("dialog", { name: "Review reservation" });
    expect(field(REASON)).toBe(WORDS);
    expect(mocks.assess.mock.calls.at(-1)?.[1]).toEqual(occupiedWindow);
    expect(field("From")).toBe("2026-09-06T09:00");
  });

  it("says when the room is no longer among that period's events, and is let go by a press", async () => {
    show();
    await open(REVIEW);
    type(REASON, WORDS);
    press("Close review");
    mocks.assess.mockResolvedValue({ ...demandAssessment, window: occupiedWindow, sources: [] });
    press("Assess demand");
    await screen.findByText("No reservation sources in this period.");
    expect(screen.getByText(`${KEPT}, which is about a room no longer among that period's events.`, { exact: false })).toBeTruthy();
    press(`Let it go: ${KEPT}`);
    expect(screen.queryByText("Not recorded yet:")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Demand & decisions" }));
  });

  it("is shown, though not to be sent, where the reservation can no longer be decided", async () => {
    const shown = show();
    await open(REVIEW);
    type(REASON, WORDS);
    press("Close review");
    shown.unmount();
    mocks.assess.mockResolvedValue({ ...demandAssessment, sources: demandAssessment.sources.map((source) => ({ ...source, state: "incomplete" as const })) });
    show();
    await open(REVIEW);
    expect(screen.queryByLabelText(REASON)).toBeNull();
    expect(screen.getByText(WORDS)).toBeTruthy();
    press("Discard reason");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Not recorded yet:")).toBeNull();
  });
});

describe("an internal request", () => {
  it("offers an inspection, and no hire that would be refused, where nothing is short", async () => {
    show();
    await open(REMEDY);
    expect(field("Request type")).toBe("stock_inspection");
    expect(screen.getByRole<HTMLOptionElement>("option", { name: "Hire request" }).disabled).toBe(true);
    expect(screen.getByText("Nothing is short in this period, so there is nothing to hire. An inspection can be asked for.")).toBeTruthy();
    type("Requested quantity", "6");
    press("Prepare request");
    expect(screen.getByRole("alert").textContent).toBe("Say what the request is for.");
    type("Reason for request", "Six came back damp.");
    press("Prepare request");
    await waitFor(() => { expect(mocks.prepare).toHaveBeenCalledTimes(1); });
    expect(mocks.prepare.mock.calls[0]?.[1]).toMatchObject({ kind: "stock_inspection", quantity: 6, reason: "Six came back damp." });
  });

  it("starts from the shortage where there is one", async () => {
    mocks.assess.mockResolvedValue(short(20));
    show();
    await open(REMEDY);
    expect(field("Request type")).toBe("hire_request");
    expect(field("Requested quantity")).toBe("20");
    expect(screen.getByText("20 short in this period.")).toBeTruthy();
    press("Cancel");
    expect(unsavedWordsNamed(actorId)).toEqual([]);
  });

  it("comes back whole after a refusal, its quantity following the new shortage until it is typed", async () => {
    mocks.assess.mockResolvedValueOnce(short(20)).mockResolvedValue(short(35, "f"));
    mocks.prepare.mockRejectedValueOnce(stale());
    show();
    await open(REMEDY);
    type("Reason for request", WORDS);
    press("Prepare request");
    await screen.findByText(/^Facts changed\..*What you typed is kept\.$/u);
    await assessedAgain();
    press("Hire request · Chiavari chair");
    expect(field("Reason for request")).toBe(WORDS);
    expect(field("Requested quantity")).toBe("35");
    press("Prepare request");
    await screen.findByRole("button", { name: "Approve internal request" });
    expect(mocks.prepare.mock.calls[1]?.[1]).toMatchObject({ quantity: 35, reason: WORDS, expectedAssessmentDigest: "f".repeat(64) });
    expect(unsavedWordsNamed(actorId)).toEqual([]);
  });

  it("begun as a hire is not sent once nothing is short, and is not turned into an inspection unasked", async () => {
    mocks.assess.mockResolvedValueOnce(short(20)).mockResolvedValue(short(0, "f"));
    mocks.prepare.mockRejectedValueOnce(stale());
    show();
    await open(REMEDY);
    type("Reason for request", WORDS);
    press("Prepare request");
    await screen.findByText(/^Facts changed\./u);
    await assessedAgain();
    await open(REMEDY);
    expect(field("Request type")).toBe("hire_request");
    type("Requested quantity", "20");
    press("Prepare request");
    expect(screen.getByRole("alert").textContent).toBe("A hire request needs a shortage in this period, and there is none. Choose Stock inspection, or discard the request.");
    expect(mocks.prepare).toHaveBeenCalledTimes(1);
    type("Request type", "stock_inspection");
    expect(screen.queryByRole("alert")).toBeNull();
    press("Prepare request");
    await waitFor(() => { expect(mocks.prepare).toHaveBeenCalledTimes(2); });
    expect(mocks.prepare.mock.calls[1]?.[1]).toMatchObject({ kind: "stock_inspection", quantity: 20, reason: WORDS });
  });

  it("says for which period it was begun when it is opened over another, and is gone when discarded", async () => {
    show();
    await open(REMEDY);
    type("Requested quantity", "6");
    press("Close review dialog");
    expect(unsavedWordsNamed(actorId)).toEqual(["an internal stock request"]);
    mocks.assess.mockResolvedValue({ ...demandAssessment, window: occupiedWindow });
    press("Assess demand");
    await screen.findByRole("button", { name: REMEDY });
    press("Stock inspection · Chiavari chair");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/^You began this request for another\s+period/u)).toBeTruthy();
    expect(field("Requested quantity")).toBe("6");
    press("Discard request");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Not recorded yet:")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Demand & decisions" }));
  });

  it("made afresh from one whose facts have changed starts with that one's reason", async () => {
    const old = { ...demandRemedy, check: "stale" as const, reason: "Cover the dinner" };
    mocks.assess.mockResolvedValue({ ...short(20), remedies: [old] });
    mocks.remedy.mockResolvedValue(old);
    show();
    await open("Review request · Chiavari chair, internal");
    await open("Prepare fresh request");
    expect(field("Reason for request")).toBe("Cover the dinner");
    expect(field("Requested quantity")).toBe("20");
    press("Cancel");
    expect(screen.queryByText("Not recorded yet:")).toBeNull();
  });

  it("made afresh from another has that one's reason again when it is taken up later, and still follows it", async () => {
    const old = { ...demandRemedy, check: "stale" as const, reason: "Cover the dinner" };
    mocks.assess.mockResolvedValue({ ...short(20), remedies: [old] });
    mocks.remedy.mockResolvedValue(old);
    show();
    await open("Review request · Chiavari chair, internal");
    await open("Prepare fresh request");
    type("Requested quantity", "24");
    press("Close review dialog");
    press("Hire request · Chiavari chair");
    expect(field("Requested quantity")).toBe("24");
    expect(field("Reason for request")).toBe("Cover the dinner");
    // Put back to what it opened with, nothing is left to record.
    type("Requested quantity", "20");
    expect(unsavedWordsNamed(actorId)).toEqual([]);
  });
});
