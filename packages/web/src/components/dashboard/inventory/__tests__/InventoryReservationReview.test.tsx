import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { InventoryAssessment, InventoryReservationRelease, InventoryReservationSource } from "@omnitwin/types";
import { forgetAllDeskWords, keepWords, recallWords } from "../../desk-words.js";
import { InventoryReservationReview } from "../InventoryReservationReview.js";
import type { InventoryPendingAction } from "../inventory-action-pending.js";
import { reservationRecord } from "../stock-unsaved.js";
import { demandAssessment, demandIds, demandRelease, observationWindow, occupiedWindow } from "./inventory-demand-fixtures.js";

// ---------------------------------------------------------------------------
// The server records no decision from a period that starts before now, or
// before the stock records for it begin. The review offers a decision only
// where one can be recorded, and says why where none can: nobody writes a
// reason that is certain to be refused.
// ---------------------------------------------------------------------------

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

const REASON = "Reason for reservation decision";
const WORDS = "The couple moved the dinner to the Saloon.";
const UNDECIDED = "This reservation cannot be decided as the records stand. The reason you typed is kept:";
const PAST = "This period starts in the past, or before the stock records for it begin, so no reservation can be approved or revoked from it. "
  + "Any decision already made is in the history below.";
const LATER = " To revoke this reservation, assess a period that starts after now and overlaps its approved times.";
const FOOTPRINT = /^This allocation extends into unsupported stock history\./u;

/** The assessment was made at 10:00 UTC on Saturday 5 September 2026: this period began that morning. */
const PAST_PERIOD: Partial<InventoryAssessment> = { coverage: "historical_unsupported",
  window: { startsAt: "2026-09-05T06:00:00.000Z", endsAt: "2026-09-06T20:00:00.000Z" } };

function recordedSource(): InventoryReservationSource {
  const [source] = demandAssessment.sources;
  if (source === undefined) throw new Error("fixture");
  return source;
}

/** The impact as the server answers it for a window that began before now. */
function unsupportedImpact(): InventoryReservationSource["proposalImpact"] {
  return recordedSource().proposalImpact.map((item) => ({ ...item, availability: null, unavailableReason: "historical_unsupported" as const }));
}

function approved(window = occupiedWindow): Partial<InventoryReservationSource> {
  const approvedRelease: InventoryReservationRelease = { ...demandRelease, occupiedWindow: window };
  return { state: "approved", occupiedWindow: window, approvedRelease, latestReleaseId: approvedRelease.id, releaseRevision: 1 };
}

function show(source: Partial<InventoryReservationSource>, assessment: Partial<InventoryAssessment> = {}): {
  readonly onAction: ReturnType<typeof vi.fn<(action: InventoryPendingAction) => void>>; readonly onClose: ReturnType<typeof vi.fn<() => void>>;
} {
  const reviewed = { ...recordedSource(), ...source };
  const onAction = vi.fn<(action: InventoryPendingAction) => void>();
  const onClose = vi.fn<() => void>();
  render(<InventoryReservationReview source={reviewed} assessment={{ ...demandAssessment, ...assessment, sources: [reviewed] }}
    actorId={demandIds.actor} busy={false} onAction={onAction} onClose={onClose} />);
  return { onAction, onClose };
}

const button = (name: string): HTMLButtonElement | null => screen.queryByRole<HTMLButtonElement>("button", { name });
const notices = (): (string | null)[] => [...document.querySelectorAll("p.inventory-notice")].map((notice) => notice.textContent);

function fold(summary: string): HTMLDetailsElement {
  const details = screen.getByText(summary).closest("details");
  if (details === null) throw new Error(`No fold for ${summary}`);
  return details;
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.history.mockResolvedValue([demandRelease]);
  // The device's clock is years ahead: what has begun or ended is told by when
  // the server made the assessment, never by the device.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2031-01-01T12:00:00.000Z");
});
afterEach(() => { cleanup(); forgetAllDeskWords(); vi.useRealTimers(); });

describe("a reservation reviewed from a period that began in the past", () => {
  it("offers no decision from a period that began in the past, and says why", async () => {
    const { onAction, onClose } = show({ ...approved(), proposalImpact: unsupportedImpact() }, PAST_PERIOD);
    expect(screen.queryByLabelText(REASON)).toBeNull();
    expect(button("Revoke reservation")).toBeNull();
    expect(button("Approve reservation")).toBeNull();
    // One reason, in the place of the narrower one about the allocation.
    expect(notices()).toEqual([`${PAST}${LATER}`]);

    const receipt = fold("Currently approved allocation");
    fireEvent.click(screen.getByText("Currently approved allocation"));
    expect(receipt.open).toBe(true);
    expect(within(receipt).getByText("Reviewed room setup")).toBeTruthy();
    const history = fold("Reservation decision history");
    fireEvent.click(screen.getByText("Reservation decision history"));
    expect(history.open).toBe(true);
    expect(await within(history).findByText("Reviewed room setup")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Close review" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("keeps the reason typed before, and lets it go", () => {
    const { venue: venueId, event: eventId, space: spaceId, actor } = demandIds;
    const record = reservationRecord(venueId, eventId, spaceId);
    keepWords(actor, "reservation", record, { venueId, eventId, spaceId, name: "McLaren wedding · Grand Hall", window: occupiedWindow, reason: WORDS });
    const { onClose } = show(approved(), PAST_PERIOD);
    expect(screen.queryByLabelText(REASON)).toBeNull();
    expect(screen.getByText(UNDECIDED)).toBeTruthy();
    expect(screen.getByText(WORDS)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Discard reason" }));
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(screen.queryByText(UNDECIDED)).toBeNull();
    expect(button("Discard reason")).toBeNull();
    expect(recallWords(actor, "reservation", record)).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  for (const { when, endsAt, said } of [
    { when: "end after the assessment was made", endsAt: "2026-09-05T10:00:00.001Z", said: `${PAST}${LATER}` },
    { when: "ended as it was made", endsAt: "2026-09-05T10:00:00.000Z", said: PAST },
    { when: "ended before it was made", endsAt: "2026-09-05T09:59:00.000Z", said: PAST },
  ]) {
    it(`says how to revoke only while the approved times have not ended: they ${when}`, () => {
      show(approved({ startsAt: "2026-09-04T08:00:00.000Z", endsAt }), PAST_PERIOD);
      expect(notices()).toEqual([said]);
    });
  }

  // The layout changed after the approval, so the times proposed now are not the times approved.
  const moved = (approvedEnd: string, proposedEnd: string): Partial<InventoryReservationSource> => ({
    ...approved({ startsAt: "2026-09-04T08:00:00.000Z", endsAt: approvedEnd }), state: "stale",
    occupiedWindow: { startsAt: "2026-09-04T08:00:00.000Z", endsAt: proposedEnd },
  });
  it("goes by the approved times, not by the ones proposed since", () => {
    show(moved("2026-09-05T09:00:00.000Z", "2026-09-06T22:00:00.000Z"), PAST_PERIOD);
    expect(notices()).toEqual([PAST]);
    cleanup();
    show(moved("2026-09-06T22:00:00.000Z", "2026-09-05T09:00:00.000Z"), PAST_PERIOD);
    expect(notices()).toEqual([`${PAST}${LATER}`]);
  });

  it("says nothing of revoking where nothing is approved", () => {
    show({}, PAST_PERIOD);
    expect(notices()).toEqual([PAST]);
    expect(screen.queryByLabelText(REASON)).toBeNull();
    expect(button("Approve reservation")).toBeNull();
  });
});

describe("a reservation reviewed from a period still to come", () => {
  it("revokes a running reservation from a period that starts later", () => {
    const running = { startsAt: "2026-09-05T08:00:00.000Z", endsAt: "2026-09-06T22:00:00.000Z" };
    const { onAction } = show({ ...approved(running), proposalImpact: unsupportedImpact() }, { coverage: "partial" });
    // Its own times began before now, so it cannot be approved again; that is all that is said.
    expect(notices()).toEqual([expect.stringMatching(FOOTPRINT)]);
    expect(button("Approve reservation")).toBeNull();
    expect(button("Revoke reservation")?.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(REASON), { target: { value: `  ${WORDS} ` } });
    fireEvent.click(screen.getByRole("button", { name: "Revoke reservation" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0]?.[0]).toEqual({ kind: "revoke", title: "McLaren wedding · Grand Hall", input: {
      commandId: expect.any(String) as string, eventId: demandIds.event, spaceId: demandIds.space, window: observationWindow,
      expectedSourceDigest: "b".repeat(64), expectedAssessmentDigest: "a".repeat(64), reason: WORDS } });
  });

  it("revokes an approval that the layout has since outgrown", () => {
    const { onAction } = show({ ...approved(), state: "stale" });
    fireEvent.change(screen.getByLabelText(REASON), { target: { value: WORDS } });
    fireEvent.click(screen.getByRole("button", { name: "Revoke reservation" }));
    expect(onAction.mock.calls[0]?.[0]).toMatchObject({ kind: "revoke", input: { reason: WORDS } });
  });

  /** An allocation none of whose items has stock on record: no item says that its window began in the past. */
  const unrecorded = (startsAt: string): Partial<InventoryReservationSource> => ({ occupiedWindow: { ...occupiedWindow, startsAt },
    proposalImpact: recordedSource().proposalImpact.map((item) => ({ ...item, stockRevision: null, availability: null, unavailableReason: "stock_unrecorded" as const })) });

  it("does not offer approval for an allocation that has already begun, though its stock was never recorded", () => {
    show(unrecorded("2026-09-05T08:00:00.000Z"));
    expect(button("Approve reservation")).toBeNull();
    expect(screen.queryByLabelText(REASON)).toBeNull();
    expect(screen.queryByLabelText(/recorded times cover equipment setup through return/u)).toBeNull();
    expect(notices()).toEqual([expect.stringMatching(FOOTPRINT)]);
  });

  it("still offers approval for such an allocation while it has not begun", () => {
    const { onAction } = show(unrecorded("2026-09-05T10:00:01.000Z"));
    expect(notices()).toEqual([]);
    fireEvent.change(screen.getByLabelText(REASON), { target: { value: WORDS } });
    fireEvent.click(screen.getByLabelText(/recorded times cover equipment setup through return/u));
    fireEvent.click(screen.getByRole("button", { name: "Approve reservation" }));
    expect(onAction.mock.calls[0]?.[0]).toMatchObject({ kind: "reserve", input: { occupiedWindowConfirmed: true, reason: WORDS } });
  });
});
