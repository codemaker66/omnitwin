import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { GANGWAY_REFUSALS, SCOTTISH_GANGWAY_GUIDANCE, type DecideGangways, type GangwayPlace, type GangwayPlaceDecision, type ReviewGangways } from "@omnitwin/types";
import type { PendingReviewEntry, SnapshotEnvelope } from "../../../api/configuration-reviews.js";
import { ApiError } from "../../../api/client.js";
import { PRESS_SETTLES_MS } from "../../../lib/press-settles.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { forgetAllDeskWords, unsavedWordsNamed } from "../desk-words.js";
import { ReviewsView } from "../ReviewsView.js";
import { FIRST_IN_DOUBT, MOVED_ON, NOBODY_CAN_TELL, NOT_ON_RECORD, UNTOLD } from "../reviews/gangway-press.js";

// ---------------------------------------------------------------------------
// The tight gangways of a layout under review: marked on the plan, listed one
// way along a wall at a time, decided by a named person, and a layout that is
// not approved while one of them waits. The desk is the real one; the API's
// answers are stand-ins.
// ---------------------------------------------------------------------------

const CONFIG_ID = "00000000-0000-4000-8000-000000007001";
const OTHER_ID = "00000000-0000-4000-8000-000000007099";
const VENUE_ID = "00000000-0000-4000-8000-000000007002";
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000007005";
const NEWER_SNAPSHOT_ID = "00000000-0000-4000-8000-000000007006";
const NAME = "Winter dinner";
/** 11:00 in Glasgow on Friday 19 June 2026. */
const NOW = "2026-06-19T10:00:00.000Z";
const NOTE = "Move the end table a chair's width off the wall";

const mocks = vi.hoisted(() => ({
  approveLayout: vi.fn(),
  getAvailableTransitions: vi.fn(),
  getLatestSnapshot: vi.fn(),
  getReviewHistory: vi.fn(),
  listPendingReviews: vi.fn(),
  requestChanges: vi.fn(),
  getReviewGangways: vi.fn(),
  decideGangways: vi.fn(),
  addToast: vi.fn(),
}));

vi.mock("../../../api/configuration-reviews.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/configuration-reviews.js")>(),
  approveLayout: mocks.approveLayout,
  getAvailableTransitions: mocks.getAvailableTransitions,
  getLatestSnapshot: mocks.getLatestSnapshot,
  getReviewHistory: mocks.getReviewHistory,
  listPendingReviews: mocks.listPendingReviews,
  requestChanges: mocks.requestChanges,
}));
vi.mock("../../../api/review-gangways.js", () => ({ getReviewGangways: mocks.getReviewGangways, decideGangways: mocks.decideGangways }));
vi.mock("../../../hooks/use-review-viewers.js", () => ({ useReviewViewers: () => ({ viewers: [], loading: false }) }));
vi.mock("../../../stores/toast-store.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../stores/toast-store.js")>();
  const state = { addToast: mocks.addToast };
  const useToastStore = Object.assign((selector: (from: typeof state) => unknown): unknown => selector(state), { getState: () => state });
  return { noticesBelongTo: actual.noticesBelongTo, useToastStore };
});

const REVIEWER = { id: "00000000-0000-4000-8000-000000007030", name: "Catherine Tait", email: "", role: "staff", platformRole: "none" as const, venueId: VENUE_ID };

function review(overrides: Partial<PendingReviewEntry> = {}): PendingReviewEntry {
  return {
    id: CONFIG_ID, name: NAME, venueId: VENUE_ID, spaceId: "00000000-0000-4000-8000-000000007003", userId: null, reviewStatus: "under_review",
    submittedAt: "2026-06-19T07:00:00.000Z", updatedAt: "2026-06-19T07:00:00.000Z", guestCount: 120, spaceName: "Grand Hall", plannerName: "Fiona Grant",
    eventStartsAt: "2026-10-03T17:00:00.000Z", stageSince: "2026-06-19T07:00:00.000Z", stageByName: null, ...overrides,
  };
}

function snapshot(overrides: Partial<SnapshotEnvelope> = {}): SnapshotEnvelope {
  return {
    id: SNAPSHOT_ID, configurationId: CONFIG_ID, version: 2,
    payload: {
      config: { id: CONFIG_ID, name: NAME, guestCount: 120, layoutStyle: "dinner-rounds" },
      venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
      space: { name: "Grand Hall", widthM: 20, lengthM: 10, heightM: 7 },
      timing: null, instructions: null, phases: [],
      totals: { entries: [{ name: "Round table", category: "table", qty: 12 }], totalRows: 1, totalItems: 12 },
      diagramUrl: null,
      floorPlan: {
        coordinateSpace: "real_m_v1",
        outline: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 }, { x: 0, z: 10 }],
        objects: [{
          objectId: "00000000-0000-4000-8000-000000007101", assetDefinitionId: "00000000-0000-4000-8000-000000007102",
          name: "Round table", category: "table", x: 4, z: 4, rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8, collisionType: "cylinder",
        }],
      },
      webViewUrl: `http://localhost:5173/hallkeeper/${CONFIG_ID}`, generatedAt: "2026-06-19T07:00:00.000Z", approval: null,
    },
    diagramUrl: null, pdfUrl: null, sourceHash: "a".repeat(64), createdAt: "2026-06-19T07:00:00.000Z", createdBy: null, approvedAt: null, approvedBy: null, ...overrides,
  };
}

let ids = 0;
const uuid = (): string => `00000000-0000-4000-8000-${String(++ids).padStart(12, "9")}`;

function decision(overrides: Partial<GangwayPlaceDecision> = {}): GangwayPlaceDecision {
  return { id: uuid(), decision: "approved", note: null, by: "Graham Hall", mine: false, at: "2026-06-19T09:40:00.000Z", version: 2, widthM: 0.7, ...overrides };
}

const place = (id: string, gangway: string, widthM: number, x: number, z: number, made: GangwayPlaceDecision | null = null): GangwayPlace => ({
  id, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, gangway, sides: [gangway, "Table 4's chairs"],
  location: { kind: "polygon", points: [{ x, z }, { x: x + 1.8, z }, { x: x + 1.8, z: z + 1.1 }, { x, z: z + 1.1 }] }, decision: made,
});
const window1 = (made: GangwayPlaceDecision | null = null): GangwayPlace => place("gangway:zMin:g-1+wall:zMin", "the window wall", 0.66, 3, 0, made);
const window2 = (made: GangwayPlaceDecision | null = null): GangwayPlace => place("gangway:zMin:g-2+wall:zMin", "the window wall", 0.72, 9, 0, made);
const door1 = (made: GangwayPlaceDecision | null = null): GangwayPlace => place("gangway:xMax:g-3+wall:xMax", "the door wall", 0.9, 19, 5, made);

function gangways(places: readonly GangwayPlace[], overrides: Partial<ReviewGangways> = {}): ReviewGangways {
  return { snapshotId: SNAPSHOT_ID, version: 2, measured: true, mayDecide: true, withVenue: false, places: [...places], ...overrides };
}

/** What the server makes of a press: the reader's own decision on each of its places. */
function after(before: ReviewGangways, press: DecideGangways, key: string): ReviewGangways {
  return {
    ...before,
    places: before.places.map((one) => (press.places.some(({ id }) => id === one.id)
      ? { ...one, decision: decision({ decision: press.decision, note: press.note ?? null, by: "Catherine Tait", mine: true, at: NOW, widthM: one.widthM, press: key }) }
      : one)),
  };
}

const refusal = (status: number, code: string, message = "Refused", details?: unknown): ApiError => new ApiError(status, message, code, details);

async function open(places: ReviewGangways | null, name = NAME): Promise<void> {
  mocks.getReviewGangways.mockResolvedValue(places);
  render(<ReviewsView />);
  const row = await waitFor(() => {
    const found = [...document.querySelectorAll<HTMLButtonElement>("button[data-review-id]")].find((one) => one.getAttribute("aria-label")?.startsWith(`${name},`) === true);
    if (found === undefined) throw new Error("not listed yet");
    return found;
  });
  fireEvent.click(row);
  await screen.findByRole("heading", { level: 2, name });
}
const section = (): HTMLElement => screen.getByRole("region", { name: "Tight gangways" });
const line = (key: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(`[data-gangway="${key}"]`);
  if (found === null) throw new Error(`No line for ${key}`);
  return found;
};
const button = (name: string | RegExp): HTMLElement => within(section()).getByRole("button", { name });
/** A button that has just come where another was takes no press for half a second. */
const settle = async (): Promise<void> => { await act(async () => { await new Promise((go) => { setTimeout(go, PRESS_SETTLES_MS + 30); }); }); };
const listed = async (): Promise<void> => { await within(await screen.findByRole("region", { name: "Tight gangways" })).findByRole("button", { name: /Accept it: the window wall/u }); };
const lastPress = (): { readonly press: DecideGangways; readonly key: string } => {
  const call = mocks.decideGangways.mock.calls.at(-1) as [string, DecideGangways, string] | undefined;
  if (call === undefined) throw new Error("nothing was pressed");
  return { press: call[1], key: call[2] };
};
const writeNote = (words: string): void => { fireEvent.change(within(section()).getByRole("textbox"), { target: { value: words } }); };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.listPendingReviews.mockResolvedValue([review()]);
  mocks.getReviewHistory.mockResolvedValue([]);
  mocks.getAvailableTransitions.mockResolvedValue({ currentStatus: "under_review", availableTransitions: ["approved", "rejected", "changes_requested", "withdrawn"], internalDemoReviewEligible: false });
  mocks.getLatestSnapshot.mockResolvedValue(snapshot());
  mocks.decideGangways.mockImplementation(async (_id: string, press: DecideGangways, key: string) => after(await (mocks.getReviewGangways() as Promise<ReviewGangways>), press, key));
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)", media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined,
    addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
  }));
  useAuthStore.getState().setUser(REVIEWER);
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  act(() => { useAuthStore.getState().logout(); });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the tight gangways of the layout under review", () => {
  it("lists them a wall at a time with what was measured, numbered as on the plan", async () => {
    await open(gangways([window1(), window2(), door1()]));
    await listed();
    expect(section().textContent).toContain("2 gangways still need a decision.");
    expect(line("zMin").textContent).toContain("The window wall2 places under 1.1 m, the narrowest 0.66 m");
    expect(line("xMax").textContent).toContain("The door wall1 place under 1.1 m: 0.90 m, between the door wall and Table 4's chairs");
    expect(section().textContent).toContain(`Under the 1.1 m of the guidance: ${SCOTTISH_GANGWAY_GUIDANCE.source}.`);
    const plan = screen.getByRole("img", { name: /with 2 tight gangways marked$/u });
    expect([...plan.querySelectorAll(".rev-plan__gangway text")].map((one) => one.textContent)).toEqual(["1a", "1b", "2"]);
    expect(plan.querySelectorAll(".rev-plan__gangway polygon")).toHaveLength(3);
  });

  it("never says that a width is safe, allowed or legal", async () => {
    await open(gangways([window1(decision()), door1()]));
    await screen.findByText(/Accepted by Graham Hall/u);
    expect(section().textContent).not.toMatch(/safe(?!ty guidance)|allowed|legal|complian|permitted/iu);
  });

  it("accepts a whole wall in one press, naming each place and what the page showed on it", async () => {
    await open(gangways([window1(), window2(), door1()]));
    await listed();
    fireEvent.click(button("Accept it: the window wall"));
    await within(line("zMin")).findByText("Accepted by you, 11:00.");
    const { press, key } = lastPress();
    expect(press).toEqual({ snapshotId: SNAPSHOT_ID, decision: "approved", places: [{ id: window1().id, seen: null }, { id: window2().id, seen: null }] });
    expect(key).toMatch(/^[0-9a-f-]{36}$/u);
    expect(section().textContent).toContain("1 gangway still needs a decision.");
    expect(within(section()).getByRole("status").textContent).toBe("Accepted: the window wall. 1 gangway still needs a decision.");
    expect(document.querySelector('.rev-plan__gangway[data-accepted="true"] text')?.textContent).toBe("1a");
  });

  it("keeps the keyboard on the wall that was decided, whose buttons have gone", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    button("Accept it: the window wall").focus();
    fireEvent.click(button("Accept it: the window wall"));
    await waitFor(() => { expect(document.activeElement).toBe(line("zMin")); });
  });

  it("leaves the keyboard where the person has gone meanwhile", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    fireEvent.click(button("Accept it: the window wall"));
    const elsewhere = screen.getByRole("button", { name: "Withdraw…" });
    elsewhere.focus();
    await within(line("zMin")).findByText("Accepted by you, 11:00.");
    expect(document.activeElement).toBe(elsewhere);
  });

  it("refuses with a note alone, and shows the note once it is saved", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    fireEvent.click(button("Refuse it: the window wall"));
    expect(mocks.decideGangways).not.toHaveBeenCalled();
    await waitFor(() => { expect(document.activeElement).toBe(within(section()).getByRole("textbox", { name: "Why it is refused" })); });
    expect(button("Refuse it").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button("Refuse it"));
    writeNote("   ");
    fireEvent.click(button("Refuse it"));
    expect(mocks.decideGangways).not.toHaveBeenCalled();
    writeNote(`  ${NOTE} `);
    fireEvent.click(button("Refuse it"));
    await within(line("zMin")).findByText("Refused by you, 11:00.");
    expect(lastPress().press).toMatchObject({ decision: "denied", note: NOTE });
    expect(line("zMin").querySelector("q")?.textContent).toBe(NOTE);
    expect(section().textContent).toContain("1 gangway still needs a decision. Refused: the window wall.");
    expect(unsavedWordsNamed(REVIEWER.id)).toEqual([]);
  });

  it("opens a wall to its places, and decides one apart from the rest", async () => {
    await open(gangways([window1(), window2()]));
    await listed();
    expect(document.querySelector(`[data-gangway="${window1().id}"]`)).toBeNull();
    fireEvent.click(button("Show the 2 places"));
    // Each line has the mark that its place has on the plan: tables without a number are all called the same.
    expect(line(window1().id).textContent).toMatch(/^1a0\.66 m, between/u);
    expect(line(window2().id).textContent).toMatch(/^1b0\.72 m, between/u);
    fireEvent.click(button("Accept it: 1a, 0.66 m on the window wall"));
    await within(line(window1().id)).findByText("Accepted by you, 11:00.");
    expect([...document.querySelectorAll('.rev-plan__gangway[data-accepted="true"] text')].map((one) => one.textContent)).toEqual(["1a"]);
    expect(lastPress().press.places).toEqual([{ id: window1().id, seen: null }]);
    expect(line("zMin").textContent).toContain("1 accepted, 1 to decide");
    await settle();
    // A press on the wall is about the others now: the answer that is there is not written over.
    expect(button("Accept the other one: the window wall").textContent).toBe("Accept the other one");
    fireEvent.click(button("Accept the other one: the window wall"));
    await waitFor(() => { expect(lastPress().press.places).toEqual([{ id: window2().id, seen: null }]); });
  });

  it("changes a decision with a press of its own, over the one that the page showed", async () => {
    const stood = decision();
    await open(gangways([window1(stood)]));
    await screen.findByText("Accepted by Graham Hall, 10:40.");
    expect(within(section()).queryByRole("button", { name: /^Accept it/u })).toBeNull();
    fireEvent.click(button("Change it: the window wall"));
    await settle();
    fireEvent.click(button("Ask for a change: the window wall"));
    writeNote(NOTE);
    fireEvent.click(button("Ask for this change"));
    await screen.findByText("Change asked for by you, 11:00.");
    expect(lastPress().press).toEqual({ snapshotId: SNAPSHOT_ID, decision: "adjustment-requested", note: NOTE, places: [{ id: window1().id, seen: stood.id }] });
  });

  it("says that a decision is from the version before, with the width it had there", async () => {
    await open(gangways([window1(decision({ version: 1, widthM: 0.68 }))]));
    await screen.findByText("Accepted by Graham Hall, 10:40. Decided on version 1, where it was 0.68 m.");
  });

  it("takes no second tap of the same finger on what has just come under it", async () => {
    await open(gangways([window1(decision())]));
    await screen.findByText(/Accepted by Graham Hall/u);
    fireEvent.click(button("Change it: the window wall"));
    fireEvent.click(button("Accept it: the window wall"));
    expect(mocks.decideGangways).not.toHaveBeenCalled();
    await settle();
    fireEvent.click(button("Accept it: the window wall"));
    await waitFor(() => { expect(mocks.decideGangways).toHaveBeenCalledTimes(1); });
  });

  it("sends one press at a time", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    mocks.decideGangways.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(button("Accept it: the window wall"));
    await within(line("zMin")).findByText("Accepting…");
    fireEvent.click(button("Accept it: the door wall"));
    fireEvent.click(within(line("zMin")).getByRole("button", { name: "Accepting…" }));
    expect(mocks.decideGangways).toHaveBeenCalledTimes(1);
  });
});

describe("a layout that is not to be decided on", () => {
  it("says what was decided, and offers no press, while the layout is not being looked at by this reader", async () => {
    await open(gangways([window1(decision()), door1()], { mayDecide: false }));
    await screen.findByText(/Accepted by Graham Hall/u);
    expect(section().textContent).toContain("1 accepted, 1 to decide.");
    expect(within(section()).queryAllByRole("button")).toEqual([]);
  });

  it("says when nobody measured, and when there is no tight one, and holds nothing up", async () => {
    await open(gangways([], { measured: false }));
    await screen.findByText("The gangways of this layout were not measured.");
    fireEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    await screen.findByRole("button", { name: /^Approve/u });
    cleanup();
    await open(gangways([]));
    await screen.findByText("No gangway under 1.1 m.");
  });

  it("shows nothing where the API has none to give", async () => {
    await open(null);
    await waitFor(() => { expect(screen.queryByText("Reading the gangways…")).toBeNull(); });
    expect(screen.queryByRole("region", { name: "Tight gangways" })).toBeNull();
  });

  it("says that they could not be read, and reads them again", async () => {
    mocks.getReviewGangways.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ReviewsView />);
    fireEvent.click(await waitFor(() => { const row = document.querySelector<HTMLElement>("button[data-review-id]"); if (row === null) throw new Error("not yet"); return row; }));
    await screen.findByText("The tight gangways could not be read.");
    mocks.getReviewGangways.mockResolvedValue(gangways([window1()]));
    fireEvent.click(button("Try again"));
    await listed();
  });
});

describe("the approval waits for them", () => {
  const approve = (): HTMLElement => screen.getByRole("button", { name: "Approve…" });
  const hint = (): string => document.querySelector(".rev-next .enq-next__hint")?.textContent ?? "";

  it("says what it waits for, and takes the keyboard to the first one", async () => {
    await open(gangways([window1(decision()), door1()]));
    await screen.findByText(/Accepted by Graham Hall/u);
    await waitFor(() => { expect(approve()).toHaveProperty("disabled", false); });
    expect(hint()).toBe("It can be approved once every tight gangway is accepted. 1 gangway still needs a decision.");
    fireEvent.click(approve());
    expect(document.activeElement).toBe(line("xMax"));
    expect(mocks.approveLayout).not.toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: /approve/iu })).toBeNull();
  });

  it("is offered as before once every one is accepted, with a way back to it", async () => {
    await open(gangways([window1()]));
    await listed();
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText("Every one is accepted.");
    fireEvent.click(button("Back to the next step"));
    expect(document.activeElement).toBe(approve());
    fireEvent.click(approve());
    await waitFor(() => { expect(document.querySelector(".enq-confirm__question")).not.toBeNull(); });
  });

  it("writes the notes of what was refused into the message that asks for changes", async () => {
    await open(gangways([window1(decision({ decision: "denied", note: NOTE })), door1(decision({ note: "Fine with the trolley out" }))]));
    await screen.findByText(/Refused by Graham Hall/u);
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox")).value).toBe(`The window wall (0.66 m): ${NOTE}`);
  });

  it("shows the gangway that the server would not approve over, and never says that saving failed", async () => {
    await open(gangways([window1(decision()), door1(decision())]));
    await screen.findByText("Every one is accepted.");
    fireEvent.click(approve());
    const refusedSince = gangways([window1(decision()), door1(decision({ decision: "denied", note: NOTE, by: "Morag Kerr" }))]);
    const says = "This layout was not approved. Refused: the door wall.";
    mocks.approveLayout.mockRejectedValue(refusal(409, GANGWAY_REFUSALS.undecided, says, refusedSince));
    fireEvent.click(await waitFor(() => { const go = document.querySelector<HTMLButtonElement>(".rev-next .enq-confirm .enq-cta"); if (go === null) throw new Error("not asked yet"); return go; }));
    await screen.findByText(/Refused by Morag Kerr/u);
    await waitFor(() => { expect(document.activeElement).toBe(line("xMax")); });
    expect(document.body.textContent).toContain(says);
    expect(document.body.textContent).not.toContain("Approval did not save");
    expect(document.querySelector(".rev-next .enq-confirm")).toBeNull();
  });

  it("holds an approval that is being confirmed when a colleague refuses one meanwhile", async () => {
    await open(gangways([window1(decision())]));
    await screen.findByText("Every one is accepted.");
    fireEvent.click(approve());
    mocks.getReviewGangways.mockResolvedValue(gangways([window1(decision({ decision: "denied", note: NOTE }))]));
    act(() => { window.dispatchEvent(new Event("online")); });
    await screen.findByText("It cannot be approved yet. Refused: the window wall.");
    fireEvent.click(document.querySelector<HTMLButtonElement>(".rev-next .enq-confirm .enq-cta") ?? approve());
    expect(mocks.approveLayout).not.toHaveBeenCalled();
  });
});

describe("a press whose answer never comes", () => {
  const lost = new TypeError("Failed to fetch");

  it("is said as saved when the gangways have it", async () => {
    await open(gangways([window1()]));
    await listed();
    mocks.decideGangways.mockImplementation((_id: string, press: DecideGangways, key: string) => {
      mocks.getReviewGangways.mockResolvedValue(after(gangways([window1()]), press, key));
      return Promise.reject(lost);
    });
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText("Accepted by you, 11:00.");
    expect(within(section()).getByRole("status").textContent).toBe("Accepted: the window wall. Every tight gangway is accepted.");
    expect(within(section()).queryByText(NOT_ON_RECORD)).toBeNull();
  });

  it("is said as not saved when they have not, and goes again under the same key", async () => {
    await open(gangways([window1()]));
    await listed();
    mocks.decideGangways.mockRejectedValueOnce(lost);
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(NOT_ON_RECORD);
    const first = lastPress();
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText("Accepted by you, 11:00.");
    expect(lastPress()).toEqual(first);
    expect(within(section()).queryByText(NOT_ON_RECORD)).toBeNull();
  });

  it("has another key when it says something else", async () => {
    await open(gangways([window1()]));
    await listed();
    mocks.decideGangways.mockRejectedValueOnce(lost);
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(NOT_ON_RECORD);
    const { key } = lastPress();
    fireEvent.click(button("Refuse it: the window wall"));
    writeNote(NOTE);
    fireEvent.click(button("Refuse it"));
    await screen.findByText("Refused by you, 11:00.");
    expect(lastPress().key).not.toBe(key);
  });

  it("cannot be told when somebody decided it again since", async () => {
    await open(gangways([window1()]));
    await listed();
    mocks.decideGangways.mockImplementation(() => {
      mocks.getReviewGangways.mockResolvedValue(gangways([window1(decision({ decision: "denied", note: NOTE }))]));
      return Promise.reject(lost);
    });
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(UNTOLD);
    expect(line("zMin").textContent).toContain("Refused by Graham Hall");
  });

  it("is in doubt while nothing can be read, and settled by the next reading", async () => {
    await open(gangways([window1()]));
    await listed();
    mocks.decideGangways.mockRejectedValue(lost);
    mocks.getReviewGangways.mockRejectedValue(lost);
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(NOBODY_CAN_TELL);
    const { press, key } = lastPress();
    mocks.getReviewGangways.mockResolvedValue(after(gangways([window1()]), press, key));
    act(() => { window.dispatchEvent(new Event("online")); });
    await screen.findByText("Accepted by you, 11:00.");
    expect(within(section()).queryByText(NOBODY_CAN_TELL)).toBeNull();
  });

  it("stays in doubt when the same press again is turned away before it is looked at", async () => {
    await open(gangways([window1()]));
    await listed();
    mocks.decideGangways.mockRejectedValueOnce(lost);
    mocks.getReviewGangways.mockRejectedValue(lost);
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(NOBODY_CAN_TELL);
    const first = lastPress();
    mocks.decideGangways.mockRejectedValueOnce(refusal(401, "UNAUTHORIZED"));
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(new RegExp(`${FIRST_IN_DOUBT}$`, "u"));
    expect(lastPress()).toEqual(first);
  });

  it("is told to the person who has opened another review since", async () => {
    mocks.listPendingReviews.mockResolvedValue([review(), review({ id: OTHER_ID, name: "Autumn lunch" })]);
    await open(gangways([window1()]));
    await listed();
    let fail: (error: Error) => void = () => undefined;
    mocks.decideGangways.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    fireEvent.click(button("Accept it: the window wall"));
    fireEvent.click(document.querySelector<HTMLElement>(`button[data-review-id="${OTHER_ID}"]`) ?? section());
    await screen.findByRole("heading", { level: 2, name: "Autumn lunch" });
    fail(refusal(429, "RATE_LIMITED"));
    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith(`${NAME}, the window wall. Too much was asked of Venviewer in a short time, so nothing was saved. Wait a minute, then press again.`, "error", { stay: true, person: REVIEWER.id });
    });
  });
});

describe("a press that is refused", () => {
  it("shows what a colleague decided meanwhile, and keeps the note", async () => {
    await open(gangways([window1()]));
    await listed();
    const now = gangways([window1(decision({ by: "Morag Kerr" }))]);
    const says = "Morag Kerr decided on the window wall after this page was read. Look again, then decide.";
    mocks.decideGangways.mockRejectedValue(refusal(409, GANGWAY_REFUSALS.decidedSince, says, now));
    fireEvent.click(button("Refuse it: the window wall"));
    writeNote(NOTE);
    fireEvent.click(button("Refuse it"));
    await screen.findByText(says);
    expect(line("zMin").textContent).toContain("Accepted by Morag Kerr");
    expect((within(section()).getByRole<HTMLTextAreaElement>("textbox")).value).toBe(NOTE);
  });

  it("keeps the note when the sign-in has expired, and says that nothing was saved", async () => {
    await open(gangways([window1()]));
    await listed();
    mocks.decideGangways.mockRejectedValue(refusal(401, "UNAUTHORIZED"));
    fireEvent.click(button("Ask for a change: the window wall"));
    writeNote(NOTE);
    fireEvent.click(button("Ask for this change"));
    await screen.findByText("Your sign-in has expired, so nothing was saved. Sign in again in another tab, then press again.");
    expect((within(section()).getByRole<HTMLTextAreaElement>("textbox")).value).toBe(NOTE);
    expect(unsavedWordsNamed(REVIEWER.id)).toEqual(["a note on a tight gangway"]);
  });

  it("reads the layout again when it was sent again meanwhile", async () => {
    await open(gangways([window1()]));
    await listed();
    mocks.decideGangways.mockRejectedValue(refusal(409, "SNAPSHOT_CONFLICT"));
    const newer = gangways([door1()], { snapshotId: NEWER_SNAPSHOT_ID, version: 3 });
    fireEvent.click(button("Accept it: the window wall"));
    mocks.getReviewGangways.mockResolvedValue(newer);
    mocks.getLatestSnapshot.mockResolvedValue(snapshot({ id: NEWER_SNAPSHOT_ID, version: 3 }));
    await within(section()).findByRole("button", { name: "Accept it: the door wall" });
    await screen.findByText(/^Version 3/u);
    expect(MOVED_ON).toContain("nothing was saved");
  });
});

describe("a note that is being written", () => {
  it("is there again when the review is opened again, and Escape never takes it away", async () => {
    mocks.listPendingReviews.mockResolvedValue([review(), review({ id: OTHER_ID, name: "Autumn lunch" })]);
    await open(gangways([window1()]));
    await listed();
    fireEvent.click(button("Refuse it: the window wall"));
    writeNote(NOTE);
    fireEvent.keyDown(within(section()).getByRole("textbox"), { key: "Escape" });
    expect((within(section()).getByRole<HTMLTextAreaElement>("textbox")).value).toBe(NOTE);
    fireEvent.click(document.querySelector<HTMLElement>(`button[data-review-id="${OTHER_ID}"]`) ?? section());
    await screen.findByRole("heading", { level: 2, name: "Autumn lunch" });
    await listed();
    fireEvent.click(document.querySelector<HTMLElement>(`button[data-review-id="${CONFIG_ID}"]`) ?? section());
    await screen.findByRole("heading", { level: 2, name: NAME });
    expect((await within(await screen.findByRole("region", { name: "Tight gangways" })).findByRole<HTMLTextAreaElement>("textbox")).value).toBe(NOTE);
  });

  it("is closed by Escape while it is empty, without closing the review", async () => {
    await open(gangways([window1()]));
    await listed();
    fireEvent.click(button("Refuse it: the window wall"));
    fireEvent.keyDown(within(section()).getByRole("textbox"), { key: "Escape" });
    expect(within(section()).queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(line("zMin"));
    screen.getByRole("heading", { level: 2, name: NAME });
  });

  it("is saved with Ctrl and Enter", async () => {
    await open(gangways([window1()]));
    await listed();
    fireEvent.click(button("Refuse it: the window wall"));
    writeNote(NOTE);
    fireEvent.keyDown(within(section()).getByRole("textbox"), { key: "Enter", ctrlKey: true });
    await screen.findByText("Refused by you, 11:00.");
  });

  it("is said, never lost without a word, when its gangway is not tight in the version sent since", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    fireEvent.click(button("Refuse it: the window wall"));
    writeNote(NOTE);
    mocks.getReviewGangways.mockResolvedValue(gangways([door1()]));
    act(() => { window.dispatchEvent(new Event("online")); });
    await screen.findByText(`You were writing this on a gangway that is no longer tight in this version, and it was not saved: “${NOTE}”`);
    fireEvent.click(button("Let it go"));
    expect(screen.queryByText(/You were writing this/u)).toBeNull();
    expect(unsavedWordsNamed(REVIEWER.id)).toEqual([]);
  });
});
