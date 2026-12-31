import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { GANGWAY_REFUSALS, SCOTTISH_GANGWAY_GUIDANCE, type DecideGangways, type GangwayPlace, type GangwayPlaceDecision, type ReviewGangways } from "@omnitwin/types";
import type { PendingReviewEntry, SnapshotEnvelope } from "../../../api/configuration-reviews.js";
import { ApiError } from "../../../api/client.js";
import { PRESS_SETTLES_MS } from "../../../lib/press-settles.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { forgetAllDeskWords, unsavedWordsNamed } from "../desk-words.js";
import { useSignOutWords } from "../proposals/sign-out-words.js";
import { ReviewsView } from "../ReviewsView.js";
import { FIRST_IN_DOUBT, NOBODY_CAN_TELL, NOT_ON_RECORD, UNTOLD, arrivedAfterAll } from "../reviews/gangway-press.js";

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
/** Said of a press on a layout that was sent again meanwhile, while its review is open. */
const MOVED_ON = "This layout changed while it was open here, so nothing was saved. It is being read again: look it over before you decide.";

const mocks = vi.hoisted(() => ({
  approveLayout: vi.fn(),
  getAvailableTransitions: vi.fn(),
  getLatestSnapshot: vi.fn(),
  getReviewHistory: vi.fn(),
  listPendingReviews: vi.fn(),
  rejectLayout: vi.fn(),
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
  rejectLayout: mocks.rejectLayout,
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

const refusal = (status: number, code: string, message = "Refused", details?: unknown, body?: unknown): ApiError => new ApiError(status, message, code, details, body);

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

  it("names the places that a press is about, on each button, in the form that it opens and in what is heard after it", async () => {
    const window3 = place("gangway:zMin:g-9+wall:zMin", "the window wall", 0.8, 12, 0, decision({ decision: "denied", note: "Too tight" }));
    await open(gangways([window1(), window2(), window3, door1()]));
    await within(await screen.findByRole("region", { name: "Tight gangways" })).findByText("Accept the other 2");
    for (const name of ["Accept the other 2", "Ask for a change to the other 2", "Refuse the other 2"]) {
      expect(button(`${name}: the window wall`).textContent).toMatch(new RegExp(`^${name}…?$`, "u"));
    }
    fireEvent.click(button("Refuse the other 2: the window wall"));
    within(section()).getByRole("group", { name: "Refuse the other 2: the window wall" });
    fireEvent.click(button("Cancel"));
    await settle();
    fireEvent.click(button("Accept the other 2: the window wall"));
    const heard = (): string | null => within(section()).getByRole("status").textContent;
    await waitFor(() => { expect(heard()).toBe("Accepted: 2 places at the window wall. 1 there is still refused. 1 gangway still needs a decision."); });
    // One place by itself is named as its line is, and how the rest of its wall stands is said with it.
    await settle();
    fireEvent.click(button("Change it: 1a, 0.66 m on the window wall"));
    await settle();
    fireEvent.click(within(line(window1().id)).getByRole("button", { name: /^Refuse it/u }));
    writeNote(NOTE);
    fireEvent.click(within(line(window1().id)).getByRole("button", { name: "Refuse it" }));
    await waitFor(() => { expect(heard()).toMatch(/^Refused: 1a, 0\.66 m on the window wall\./u); });
  });

  it("says aloud which other wall holds the approval up by the number that it has on the plan", async () => {
    // In the smaller rooms every wall is "the wall".
    const [narrow, other, third] = [window1(), door1(decision({ decision: "denied", note: "Too tight" })), place("gangway:xMin:g-5+wall:xMin", "", 1, 0, 5, decision())].map((one) => ({ ...one, gangway: "the wall" }));
    if (narrow === undefined || other === undefined || third === undefined) throw new Error("no walls");
    await open(gangways([narrow, other, third]));
    fireEvent.click(await screen.findByRole("button", { name: "Accept it: the wall (1)" }));
    await waitFor(() => { expect(within(section()).getByRole("status").textContent).toBe("Accepted: the wall (1). Refused: the wall (2)."); });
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

  it("sends a second press on the same places no second time, also from a place of that wall", async () => {
    await open(gangways([window1(), window2()]));
    await listed();
    fireEvent.click(button("Show the 2 places"));
    let through = (): void => undefined;
    mocks.decideGangways.mockImplementation(async (_id: string, press: DecideGangways, key: string) => {
      await new Promise<void>((go) => { through = go; });
      return after(gangways([window1(), window2()]), press, key);
    });
    const wall = button("Accept it: the window wall");
    act(() => { wall.click(); wall.click(); });
    await within(line("zMin")).findByText("Accepting…");
    fireEvent.click(within(line("zMin")).getByRole("button", { name: "Accepting…" }));
    const place = button("Accept it: 1a, 0.66 m on the window wall");
    expect(place.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(place);
    expect(mocks.decideGangways).toHaveBeenCalledTimes(1);
    // Left on its way, it would have the browser ask before any later page is closed.
    act(() => { through(); });
    await within(line("zMin")).findAllByText("Accepted by you, 11:00.");
    // Nor did the second press wait behind the first.
    await waitFor(() => { expect(within(section()).queryAllByRole("button", { name: /…$/u, busy: true })).toEqual([]); });
    expect(mocks.decideGangways).toHaveBeenCalledTimes(1);
  });
});

describe("wall after wall on a slow line", () => {
  /** Each press answered by hand, in the order they were sent. */
  const answers: (() => void)[] = [];
  const slowly = (): void => {
    answers.length = 0;
    let now: ReviewGangways | null = null;
    mocks.decideGangways.mockImplementation(async (_id: string, press: DecideGangways, key: string) => {
      now ??= await (mocks.getReviewGangways() as Promise<ReviewGangways>);
      await new Promise<void>((go) => { answers.push(go); });
      now = after(now, press, key);
      return now;
    });
  };
  const answer = async (): Promise<void> => {
    await waitFor(() => { expect(answers.length).toBeGreaterThan(0); });
    await act(async () => { answers.shift()?.(); await Promise.resolve(); });
  };
  const pressed = (): readonly string[] => mocks.decideGangways.mock.calls.map((call) => (call as [string, DecideGangways, string])[1].places.map(({ id }) => id).join(" "));

  it("writes every wall that was pressed, one after another, and shows each as on its way", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    slowly();
    const both = [button("Accept it: the window wall"), button("Accept it: the door wall")];
    act(() => { for (const one of both) one.click(); });
    expect(pressed()).toEqual([window1().id]);
    expect(within(line("zMin")).getByRole("button", { name: "Accepting…" })).toBeTruthy();
    expect(within(line("xMax")).getByRole("button", { name: "Accepting…" })).toBeTruthy();
    // The one that waits has the keyboard, and keeps it when the first is through.
    both[1]?.focus();
    await answer();
    await within(line("zMin")).findByText("Accepted by you, 11:00.");
    await waitFor(() => { expect(pressed()).toEqual([window1().id, door1().id]); });
    expect(document.activeElement).toBe(both[1]);
    await answer();
    await within(line("xMax")).findByText("Accepted by you, 11:00.");
    expect(section().textContent).toContain("Every one is accepted.");
    await waitFor(() => { expect(document.activeElement).toBe(line("xMax")); });
  });

  it("goes on with the next when one is turned away, and says so beside that one", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    mocks.decideGangways.mockRejectedValueOnce(refusal(429, "RATE_LIMITED"));
    const both = [button("Accept it: the window wall"), button("Accept it: the door wall")];
    act(() => { for (const one of both) one.click(); });
    await within(line("xMax")).findByText("Accepted by you, 11:00.");
    expect(within(line("zMin")).getByRole("alert").textContent).toContain("so nothing was saved. Wait a minute");
  });

  it("sends none that waits on a version since replaced, and names each of them", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    mocks.decideGangways.mockRejectedValueOnce(refusal(409, "SNAPSHOT_CONFLICT"));
    const both = [button("Accept it: the window wall"), button("Accept it: the door wall")];
    act(() => { for (const one of both) one.click(); });
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledExactlyOnceWith(`${NAME}, the window wall, the door wall. ${MOVED_ON}`, "error", { stay: true, person: REVIEWER.id }); });
    await within(line("xMax")).findByRole("button", { name: "Accept it: the door wall" });
    expect(mocks.decideGangways).toHaveBeenCalledTimes(1);
  });

  const SAID = "This layout changed while it was open here, so nothing was saved.";
  it.each<[what: string, failure: () => ApiError, open: string, closed: string]>([
    ["sent again", () => refusal(409, "SNAPSHOT_CONFLICT", "Refused", undefined, { currentStatus: "under_review" }), MOVED_ON, `${SAID} Look it over before you decide.`],
    ["answered by a colleague", () => refusal(409, "INVALID_TRANSITION", "Refused", undefined, { currentStatus: "changes_requested" }), `${SAID} It is being read again.`, SAID],
    ["sent again and answered since", () => refusal(409, "SNAPSHOT_CONFLICT", "Refused", undefined, { currentStatus: "rejected" }), `${SAID} It is being read again.`, SAID],
    ["taken away", () => refusal(404, "NOT_FOUND"), `${SAID} It is being read again.`, SAID],
  ])("says of a layout that was %s that it is read again only while its review is open, and to look it over only where there is something to decide", async (_what, failure, whileOpen, closed) => {
    mocks.listPendingReviews.mockResolvedValue([review(), review({ id: OTHER_ID, name: "Autumn lunch" })]);
    const said = (): unknown => (mocks.addToast.mock.calls.at(-1) as [string] | undefined)?.[0];
    await open(gangways([window1(), door1()]));
    await listed();
    mocks.decideGangways.mockRejectedValueOnce(failure());
    fireEvent.click(button("Accept it: the window wall"));
    await waitFor(() => { expect(said()).toBe(`${NAME}, the window wall. ${whileOpen}`); });
    await settle();
    let refuse = (): void => undefined;
    mocks.decideGangways.mockImplementationOnce(() => new Promise((_go, fail) => { refuse = () => { fail(failure()); }; }));
    fireEvent.click(await screen.findByRole("button", { name: "Accept it: the door wall" }));
    fireEvent.click(document.querySelector<HTMLElement>(`button[data-review-id="${OTHER_ID}"]`) ?? section());
    await screen.findByRole("heading", { level: 2, name: "Autumn lunch" });
    act(() => { refuse(); });
    await waitFor(() => { expect(said()).toBe(`${NAME}, the door wall. ${closed}`); });
  });

  it("asks before the page is closed over a press that is not through, and not afterwards", async () => {
    const closing = (): boolean => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    await open(gangways([window1(), door1()]));
    await listed();
    expect(closing()).toBe(false);
    slowly();
    fireEvent.click(button("Accept it: the window wall"));
    expect(closing()).toBe(true);
    await answer();
    await within(line("zMin")).findByText("Accepted by you, 11:00.");
    await waitFor(() => { expect(closing()).toBe(false); });
  });

  it("takes no other press on a wall whose first is on its way: it opens no note to be lost", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    slowly();
    fireEvent.click(button("Accept it: the window wall"));
    for (const name of [/^Refuse it: the window wall/u, /^Ask for a change: the window wall/u]) {
      expect(button(name).getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(button(name));
    }
    expect(within(section()).queryByRole("textbox")).toBeNull();
    await answer();
    await within(line("zMin")).findByText("Accepted by you, 11:00.");
    expect(within(section()).queryByRole("textbox")).toBeNull();
  });

  it("sends the layout back neither for a change nor for good while a refusal is on its way: the message would lack it", async () => {
    await open(gangways([window1(), door1(decision({ decision: "denied", note: "Too tight" }))]));
    await listed();
    fireEvent.click(button("Refuse it: the window wall"));
    writeNote(NOTE);
    slowly();
    await settle();
    fireEvent.click(button("Refuse it"));
    const hint = document.querySelector(".rev-next .enq-next__hint");
    for (const name of ["Ask for changes…", "Reject…"]) {
      const back = screen.getByRole("button", { name });
      expect(back.getAttribute("aria-disabled")).toBe("true");
      expect(document.getElementById(back.getAttribute("aria-describedby") ?? "")).toBe(hint);
      expect(hint?.textContent).toContain("A decision on a gangway is still being saved.");
      fireEvent.click(back);
      expect(document.querySelector(".rev-next .enq-confirm")).toBeNull();
    }
    await answer();
    await within(line("zMin")).findByText("Refused by you, 11:00.");
    const back = screen.getByRole("button", { name: "Ask for changes…" });
    expect(back.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(back);
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox")).value).toContain(NOTE);
  });

  it("brings a decision that is made while the message is open into it, as long as nobody has changed a word of it", async () => {
    mocks.requestChanges.mockResolvedValue({ created: true });
    await open(gangways([window1(decision({ decision: "denied", note: "Too tight" })), door1()]));
    await screen.findByText(/Refused by Graham Hall/u);
    fireEvent.click(screen.getByRole("button", { name: "Ask for changes…" }));
    const form = await waitFor(() => { const found = document.querySelector<HTMLElement>(".rev-next .enq-confirm"); if (found === null) throw new Error("not asked yet"); return found; });
    const message = within(form).getByRole<HTMLTextAreaElement>("textbox"), send = (): HTMLElement => form.querySelector<HTMLElement>(".enq-cta") ?? form;
    slowly();
    fireEvent.click(button(/^Refuse it: the door wall/u));
    fireEvent.change(within(line("xMax")).getByRole("textbox"), { target: { value: NOTE } });
    await settle();
    fireEvent.click(within(line("xMax")).getByRole("button", { name: "Refuse it" }));
    const next = document.querySelector(".rev-next");
    expect(next?.textContent).toContain("A decision on a gangway is still being saved.");
    fireEvent.click(send());
    expect(mocks.requestChanges).not.toHaveBeenCalled();
    await answer();
    await waitFor(() => { expect(message.value).toBe(`1, between the window wall and Table 4's chairs (0.66 m): Too tight\n2, between the door wall and Table 4's chairs (0.90 m): ${NOTE}`); });
    expect(next?.textContent).not.toContain("still being saved");
    fireEvent.click(send());
    await waitFor(() => { expect(mocks.requestChanges.mock.calls[0]).toContain(message.value); });
  });

  it("changes nothing in a message that somebody is writing: it says what was decided since, and adds it by a press", async () => {
    await open(gangways([window1(decision({ decision: "denied", note: "Too tight" })), door1()]));
    await screen.findByText(/Refused by Graham Hall/u);
    fireEvent.click(screen.getByRole("button", { name: "Ask for changes…" }));
    const message = await screen.findByRole<HTMLTextAreaElement>("textbox"), mine = `${message.value}\nCall me about it.`;
    fireEvent.change(message, { target: { value: mine } });
    mocks.getReviewGangways.mockResolvedValue(gangways([window1(decision({ decision: "denied", note: "Too tight" })), door1(decision({ decision: "denied", note: NOTE }))]));
    act(() => { window.dispatchEvent(new Event("online")); });
    await screen.findByText("Decided since you began this message, and not in it: 2, between the door wall and Table 4's chairs.");
    expect(message.value).toBe(mine);
    fireEvent.click(screen.getByRole("button", { name: "Add to the message" }));
    expect(message.value).toBe(`${mine}\n2, between the door wall and Table 4's chairs (0.90 m): ${NOTE}`);
    expect(document.activeElement).toBe(message);
    expect(screen.queryByText(/Decided since you began/u)).toBeNull();
  });

  describe("a message that somebody has changed", () => {
    const REFUSED = "1, between the window wall and Table 4's chairs (0.66 m): Too tight", ASKED = `2, between the door wall and Table 4's chairs (0.90 m): ${NOTE}`;
    const GONE = "This is in the message and no longer stands", BY_HAND = `${GONE}, in words that you have changed`;
    /** The message, begun with one gangway refused and one to be changed. */
    async function begun(): Promise<HTMLTextAreaElement> {
      await open(gangways([window1(decision({ decision: "denied", note: "Too tight" })), door1(decision({ decision: "adjustment-requested", note: NOTE }))]));
      await screen.findByText(/Refused by Graham Hall/u);
      fireEvent.click(screen.getByRole("button", { name: "Ask for changes…" }));
      const message = await screen.findByRole<HTMLTextAreaElement>("textbox");
      expect(message.value).toBe(`${REFUSED}\n${ASKED}`);
      return message;
    }
    const write = (message: HTMLTextAreaElement, words: string): void => { fireEvent.change(message, { target: { value: words } }); };
    /** The gangways are read again, and stand like this now. */
    const readNow = async (places: readonly GangwayPlace[], says: RegExp): Promise<void> => {
      mocks.getReviewGangways.mockResolvedValue(gangways(places));
      act(() => { window.dispatchEvent(new Event("online")); });
      await within(section()).findByText(says);
    };
    const form = (): string => document.querySelector(".rev-next .enq-confirm")?.textContent ?? "";

    it("says which line of it no longer stands, and takes that line out by a press where it is still as we wrote it", async () => {
      const message = await begun();
      write(message, `Hello Fiona,\n${REFUSED}\n${ASKED}\nCall me about it.`);
      expect(form()).not.toContain(GONE);
      await readNow([window1(decision({ by: "Morag Kerr" })), door1(decision({ decision: "adjustment-requested", note: NOTE }))], /Accepted by Morag Kerr/u);
      expect(form()).toContain(`${GONE}: “${REFUSED}”.`);
      expect(form()).not.toContain("Decided since");
      expect(message.value).toContain(REFUSED);
      fireEvent.click(screen.getByRole("button", { name: "Take it out" }));
      expect(message.value).toBe(`Hello Fiona,\n${ASKED}\nCall me about it.`);
      expect(document.activeElement).toBe(message);
      expect(form()).not.toContain(GONE);
    });

    it("says both of a place that was decided anew in other words: which line no longer stands, and what is not in it", async () => {
      const message = await begun(), mine = `${REFUSED}\n${ASKED}\nCall me about it.`;
      write(message, mine);
      await readNow([window1(decision({ decision: "denied", note: "The trolleys pass here" })), door1(decision({ decision: "adjustment-requested", note: NOTE }))], /The trolleys pass here/u);
      expect(form()).toContain(`${GONE}: “${REFUSED}”.`);
      expect(form()).toContain("Decided since you began this message, and not in it: 1, between the window wall and Table 4's chairs.");
      // Added first, the line that no longer stands is still named, and still goes by a press.
      const anew = REFUSED.replace("Too tight", "The trolleys pass here");
      fireEvent.click(screen.getByRole("button", { name: "Add to the message" }));
      expect(message.value).toBe(`${mine}\n${anew}`);
      expect(form()).toContain(`${GONE}: “${REFUSED}”.`);
      fireEvent.click(screen.getByRole("button", { name: "Take it out" }));
      expect(message.value).toBe(`${ASKED}\nCall me about it.\n${anew}`);
      expect(form()).not.toContain(GONE);
    });

    it("names such a line without a press where its words have been changed: those are the person's own", async () => {
      const message = await begun(), mine = `${REFUSED}, sorry\n${ASKED}`;
      write(message, mine);
      await readNow([window1(decision({ by: "Morag Kerr" })), door1(decision({ decision: "adjustment-requested", note: NOTE }))], /Accepted by Morag Kerr/u);
      expect(form()).toContain(`${BY_HAND}: 1, between the window wall and Table 4's chairs.`);
      expect(screen.queryByRole("button", { name: /^Take/u })).toBeNull();
      expect(message.value).toBe(mine);
      // Taken out by hand, it is not in the message any more.
      write(message, ASKED);
      expect(form()).not.toContain(GONE);
    });

    it("takes several out in one press, and is ours again once nothing of the person's is left in it", async () => {
      const message = await begun();
      write(message, `${REFUSED}\n${ASKED}\nx`);
      await readNow([window1(decision({ by: "Morag Kerr" })), door1(decision({ by: "Ross Bain" }))], /Accepted by Ross Bain/u);
      expect(form()).toContain(`${GONE}: “${REFUSED}”; “${ASKED}”.`);
      fireEvent.click(screen.getByRole("button", { name: "Take them out" }));
      expect(message.value).toBe("x");
      write(message, "");
      await readNow([window1(decision({ decision: "denied", note: "The trolleys pass here" })), door1(decision({ by: "Ross Bain" }))], /The trolleys pass here/u);
      expect(message.value).toBe(REFUSED.replace("Too tight", "The trolleys pass here"));
    });

    it("never says so of a line that stands and has found no room", async () => {
      const long = (n: number): string => `${String(n)} ${"x".repeat(496)}.`;
      const walls = (first: string | null): GangwayPlace[] => ["the window wall", "the door wall", "the fireplace wall", "the entrance wall"].map((wall, index) =>
        place(`gangway:w${String(index)}:g-${String(index)}+wall:w${String(index)}`, wall, 0.7 + index / 100, 3 * index, 0, index === 0 && first === null ? null : decision({ decision: "denied", note: index === 0 ? first : long(index) })));
      await open(gangways(walls(null)));
      await waitFor(() => { expect(screen.getAllByText(/Refused by Graham Hall/u)).toHaveLength(3); });
      fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
      const message = await screen.findByRole<HTMLTextAreaElement>("textbox");
      for (const n of [1, 2, 3]) expect(message.value).toContain(long(n));
      write(message, `${message.value}\nx`);
      // Its narrowest gangway is refused too now: with that first, the last one would have no room.
      await readNow(walls(long(0)), /^0 x/u);
      expect(form()).toContain("1 note does not fit in this message");
      expect(form()).not.toContain(GONE);
    });
  });

  it("is known to a review that is opened again: the approval still waits, and the answer is shown in it", async () => {
    mocks.listPendingReviews.mockResolvedValue([review(), review({ id: OTHER_ID, name: "Autumn lunch" })]);
    await open(gangways([window1(decision({ by: "Catherine Tait", mine: true }))]));
    await screen.findByText(/Accepted by you/u);
    fireEvent.click(button("Change it: the window wall"));
    await settle();
    fireEvent.click(button("Refuse it: the window wall"));
    writeNote(NOTE);
    slowly();
    await settle();
    fireEvent.click(button("Refuse it"));
    fireEvent.click(document.querySelector<HTMLElement>(`button[data-review-id="${OTHER_ID}"]`) ?? section());
    await screen.findByRole("heading", { level: 2, name: "Autumn lunch" });
    fireEvent.click(document.querySelector<HTMLElement>(`button[data-review-id="${CONFIG_ID}"]`) ?? section());
    await screen.findByRole("heading", { level: 2, name: NAME });
    await screen.findByText(/Accepted by you/u);
    const approve = screen.getByRole("button", { name: "Approve…" });
    expect(document.getElementById(approve.getAttribute("aria-describedby") ?? "")?.textContent).toContain("A decision on a gangway is still being saved.");
    fireEvent.click(approve);
    expect(document.querySelector(".rev-next .enq-confirm")).toBeNull();
    expect(mocks.approveLayout).not.toHaveBeenCalled();
    await answer();
    await within(line("zMin")).findByText("Refused by you, 11:00.");
    // The answer went to the page: no notice is needed, and the note that was sent is no unsaved word.
    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(within(section()).queryByRole("textbox")).toBeNull();
    expect(unsavedWordsNamed(REVIEWER.id)).toEqual([]);
  });

  it("sends none that waits once its person is not signed in any more, whoever is", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    slowly();
    const both = [button("Accept it: the window wall"), button("Accept it: the door wall")];
    act(() => { for (const one of both) one.click(); });
    cleanup();
    act(() => { useAuthStore.getState().logout(); });
    act(() => { useAuthStore.getState().setUser({ ...REVIEWER, id: "00000000-0000-4000-8000-000000007031", name: "Graham Hall" }); });
    await answer();
    await settle();
    expect(pressed()).toEqual([window1().id]);
  });

  it("lets go of what waits as its person signs out, and sends none of it when they are back before the answer", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    slowly();
    const both = [button("Accept it: the window wall"), button("Accept it: the door wall")];
    act(() => { for (const one of both) one.click(); });
    cleanup();
    const asksBeforeClosing = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(asksBeforeClosing()).toBe(true);
    act(() => { useAuthStore.getState().logout(); });
    // The next person on this computer is not asked about a colleague's press.
    expect(asksBeforeClosing()).toBe(false);
    act(() => { useAuthStore.getState().setUser(REVIEWER); });
    await answer();
    await settle();
    expect(pressed()).toEqual([window1().id]);
  });

  it("stands still while nobody is confirmed to be signed in, and goes on with what waits once its person is", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    slowly();
    const both = [button("Accept it: the window wall"), button("Accept it: the door wall")];
    act(() => { for (const one of both) one.click(); });
    cleanup();
    // The check of the sign-in failed: it is not said to have ended.
    act(() => { useAuthStore.getState().failAccessCheck("No answer", false); });
    await answer();
    await settle();
    expect(pressed()).toEqual([window1().id]);
    act(() => { useAuthStore.getState().setUser(REVIEWER); });
    await waitFor(() => { expect(pressed()).toEqual([window1().id, door1().id]); });
    await answer();
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("is named at Sign Out, which lets go of what has not been sent yet", async () => {
    const signOut = vi.fn();
    function SignOut(): ReactElement {
      const { askFirst, question } = useSignOutWords(REVIEWER.id, () => undefined);
      return <><button type="button" onClick={() => { askFirst(signOut); }}>Sign Out</button>{question}</>;
    }
    await open(gangways([window1(), door1()]));
    await listed();
    render(<SignOut />);
    slowly();
    const [first, second, out] = [button("Accept it: the window wall"), button("Accept it: the door wall"), screen.getByRole("button", { name: "Sign Out" })];
    act(() => { first.click(); });
    fireEvent.click(out);
    await screen.findByText("Still on its way: a decision on a tight gangway. If you sign out now, what has not been sent yet is not saved.");
    fireEvent.click(screen.getByRole("button", { name: "Stay signed in" }));
    act(() => { second.click(); });
    fireEvent.click(out);
    await screen.findByText("Still on its way: 2 decisions on tight gangways. If you sign out now, what has not been sent yet is not saved.");
    expect(signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sign out now" }));
    expect(signOut).toHaveBeenCalledOnce();
    await answer();
    await settle();
    expect(pressed()).toEqual([window1().id]);
  });

  it("is not approved while a decision is still on its way, though every gangway stands accepted", async () => {
    await open(gangways([window1(decision())]));
    await screen.findByText(/Accepted by Graham Hall/u);
    fireEvent.click(button("Change it: the window wall"));
    await settle();
    fireEvent.click(button("Refuse it: the window wall"));
    writeNote(NOTE);
    slowly();
    fireEvent.click(button("Refuse it"));
    const approve = screen.getByRole("button", { name: "Approve…" });
    expect(document.getElementById(approve.getAttribute("aria-describedby") ?? "")?.textContent).toContain("A decision on a gangway is still being saved.");
    expect(approve.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(approve);
    expect(screen.queryByRole("group", { name: /^Approve/u })).toBeNull();
    expect(screen.getByRole("button", { name: "Approve…" })).toBe(approve);
    await answer();
    await within(line("zMin")).findByText("Refused by you, 11:00.");
  });
});

describe("another version that comes while one is open", () => {
  it("is said, seen and heard, and a press that was on its way to the old one is not one on the new", async () => {
    await open(gangways([window1()]));
    await listed();
    expect(section().textContent).not.toContain("was sent while");
    const narrower = { ...window1(), widthM: 0.5 };
    mocks.getReviewGangways.mockResolvedValue(gangways([narrower], { snapshotId: NEWER_SNAPSHOT_ID, version: 3 }));
    mocks.getLatestSnapshot.mockResolvedValue(snapshot({ id: NEWER_SNAPSHOT_ID, version: 3 }));
    // Whoever looks at the page again after half a minute has it read again.
    vi.setSystemTime("2026-06-19T10:01:00.000Z");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    const words = "Version 3 was sent while you had version 2 open. These are the gangways of version 3.";
    await waitFor(() => { expect(section().querySelector(".rev-gangways__since")?.textContent).toBe(words); });
    expect(within(section()).getByRole("status").textContent).toBe(words);
    fireEvent.click(button("Accept it: the window wall"));
    expect(mocks.decideGangways).not.toHaveBeenCalled();
    await settle();
    fireEvent.click(button("Accept it: the window wall"));
    await waitFor(() => { expect(lastPress().press.snapshotId).toBe(NEWER_SNAPSHOT_ID); });
  });
});

describe("a layout that is not to be decided on", () => {
  it("says what was decided, and offers no press, while the layout is not being looked at by this reader", async () => {
    await open(gangways([window1(decision()), door1()], { mayDecide: false }));
    await screen.findByText(/Accepted by Graham Hall/u);
    expect(section().textContent).toContain("1 place accepted, 1 not decided.");
    expect(within(section()).queryAllByRole("button")).toEqual([]);
  });

  it("says when no measurement came, and when there is no tight one, and holds nothing up", async () => {
    await open(gangways([], { measured: false }));
    await screen.findByText("No measurement of its gangways came with this layout.");
    fireEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    await screen.findByRole("button", { name: /^Approve/u });
    cleanup();
    await open(gangways([]));
    await screen.findByText("No gangway under 1.1 m.");
  });

  it("names the version before it that had tight places, how many and what was decided, and holds nothing up", async () => {
    await open(gangways([], { version: 3, measured: false, earlier: { version: 2, places: [window1(decision({ decision: "denied", note: NOTE })), door1(decision())] } }));
    await screen.findByText("No measurement of its gangways came with this layout.");
    expect(section().textContent).toContain("Version 2 had 2 places under 1.1 m (the narrowest 0.66 m): 1 accepted, 1 refused.");
    // Nothing there is to be decided or marked: those places are of another version.
    expect(within(section()).queryAllByRole("button")).toEqual([]);
    expect(document.querySelectorAll(".rev-plan__gangway")).toHaveLength(0);
    const approve = await screen.findByRole("button", { name: "Approve…" });
    expect(approve.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(approve);
    await waitFor(() => { expect(document.querySelector(".rev-next .enq-confirm")).not.toBeNull(); });
    cleanup();
    await open(gangways([], { version: 3, measured: false }));
    await screen.findByText("No measurement of its gangways came with this layout.");
    expect(section().textContent).not.toContain("Version");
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
    // Read out with the button, for whoever comes to it without seeing the line under it.
    expect(document.getElementById(approve().getAttribute("aria-describedby") ?? "")?.textContent).toBe(hint());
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
    // The planner has a plan with the same marks, and may read the message where there is none: the line says which table too.
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox")).value).toBe(`1, between the window wall and Table 4's chairs (0.66 m): ${NOTE}`);
  });

  it("writes them into the message that rejects the layout too, and sends what stands in it", async () => {
    mocks.rejectLayout.mockResolvedValue({ created: true });
    await open(gangways([window1(decision({ decision: "denied", note: NOTE }))]));
    await screen.findByText(/Refused by Graham Hall/u);
    fireEvent.click(await screen.findByRole("button", { name: "Reject…" }));
    const message = await screen.findByRole<HTMLTextAreaElement>("textbox");
    const begins = `1, between the window wall and Table 4's chairs (0.66 m): ${NOTE}`;
    expect(message.value).toBe(begins);
    fireEvent.change(message, { target: { value: `${begins}\nNot this layout, sorry.` } });
    fireEvent.click(document.querySelector<HTMLButtonElement>(".rev-next .enq-confirm .enq-cta") ?? message);
    await waitFor(() => { expect(mocks.rejectLayout).toHaveBeenCalledTimes(1); });
    expect(mocks.rejectLayout.mock.calls[0]).toContain(`${begins}\nNot this layout, sorry.`);
  });

  it("holds whole notes alone, and says which found no room in it", async () => {
    const long = (n: number): string => `${String(n)} ${"x".repeat(496)}.`;
    const walls = ["the window wall", "the door wall", "the fireplace wall", "the entrance wall", "the middle gangway"];
    await open(gangways(walls.map((wall, index) => place(`gangway:w${String(index)}:g-${String(index)}+wall:w${String(index)}`, wall, 0.7, 3 * index, 0, decision({ decision: "denied", note: long(index) })))));
    await waitFor(() => { expect(screen.getAllByText(/Refused by Graham Hall/u)).toHaveLength(5); });
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    const { value } = await screen.findByRole<HTMLTextAreaElement>("textbox");
    expect(value.length).toBeLessThanOrEqual(2000);
    const inIt = walls.filter((_, index) => value.includes(long(index)));
    expect(inIt).toHaveLength(3);
    expect(value.split("\n")).toHaveLength(3);
    const form = document.querySelector(".rev-next .enq-confirm");
    expect(form?.textContent).toContain("2 notes do not fit in this message and are left out: ");
    for (const wall of walls.filter((one) => !inIt.includes(one))) expect(form?.textContent).toContain(`between ${wall} and Table 4's chairs`);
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

  it("is said as saved once it comes on record after all, and the note goes with it", async () => {
    await open(gangways([window1()]));
    await listed();
    mocks.decideGangways.mockRejectedValueOnce(lost);
    fireEvent.click(button("Refuse it: the window wall"));
    writeNote(NOTE);
    fireEvent.click(button("Refuse it"));
    await screen.findByText(NOT_ON_RECORD);
    const { press, key } = lastPress();
    mocks.getReviewGangways.mockResolvedValue(after(gangways([window1()]), press, key));
    act(() => { window.dispatchEvent(new Event("online")); });
    await screen.findByText("Refused by you, 11:00.");
    expect(within(section()).queryByText(NOT_ON_RECORD)).toBeNull();
    expect(within(section()).queryByRole("textbox")).toBeNull();
    expect(unsavedWordsNamed(REVIEWER.id)).toEqual([]);
  });

  it("leaves what is being written for another decision alone when it comes on record after all, and says that this is not saved", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    mocks.decideGangways.mockRejectedValueOnce(lost);
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(NOT_ON_RECORD);
    const { press, key } = lastPress();
    await settle();
    fireEvent.click(button("Refuse it: the window wall"));
    // Nothing is written yet: the form is open all the same.
    const arrives = after(gangways([window1(), door1()]), press, key);
    mocks.getReviewGangways.mockResolvedValue(arrives);
    act(() => { window.dispatchEvent(new Event("online")); });
    const says = "Your earlier “Accept it” has arrived after all and is saved. What you are writing here is not saved yet.";
    await screen.findByText(says);
    expect(arrivedAfterAll("approved")).toBe(says);
    const note = within(section()).getByRole<HTMLTextAreaElement>("textbox", { name: "Why it is refused" });
    expect(within(section()).queryByText(NOT_ON_RECORD)).toBeNull();
    writeNote(NOTE);
    act(() => { window.dispatchEvent(new Event("online")); });
    await settle();
    expect(note.isConnected).toBe(true);
    expect(note.value).toBe(NOTE);
    expect(unsavedWordsNamed(REVIEWER.id)).toHaveLength(1);
    // It goes as a press of its own, over the one that has arrived.
    fireEvent.click(button("Refuse it"));
    await screen.findByText("Refused by you, 11:00.");
    expect(lastPress().press).toMatchObject({ decision: "denied", note: NOTE, places: [{ id: window1().id, seen: arrives.places[0]?.decision?.id }] });
    expect(lastPress().key).not.toBe(key);
    expect(within(section()).queryByText(says)).toBeNull();
  });

  it("leaves what is being written on one place of its wall alone too", async () => {
    await open(gangways([window1(), window2()]));
    await listed();
    mocks.decideGangways.mockRejectedValueOnce(lost);
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(NOT_ON_RECORD);
    const { press, key } = lastPress();
    await settle();
    fireEvent.click(button("Show the 2 places"));
    fireEvent.click(button("Refuse it: 1b, 0.72 m on the window wall"));
    writeNote(NOTE);
    mocks.getReviewGangways.mockResolvedValue(after(gangways([window1(), window2()]), press, key));
    act(() => { window.dispatchEvent(new Event("online")); });
    await within(line(window2().id)).findByText(arrivedAfterAll("approved"));
    expect(within(line(window2().id)).getByRole<HTMLTextAreaElement>("textbox").value).toBe(NOTE);
    expect(unsavedWordsNamed(REVIEWER.id)).toHaveLength(1);
    // Nothing is written for the wall itself, so its own line says what it always says.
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
    expect(within(section()).getByRole("status").textContent).toBe("Accepted: the window wall. Every tight gangway is accepted.");
  });

  describe("beside the message that sends the layout back", () => {
    const form = (): string => document.querySelector(".rev-next .enq-confirm")?.textContent ?? "";
    const middle = (made: GangwayPlaceDecision | null = null): readonly GangwayPlace[] => [
      { ...place("gangway:spine:a+b", "the middle", 0.6, 8, 5), sides: ["the round's chairs", "the round's chairs"] }, { ...place("gangway:spine:c+d", "the middle", 0.62, 12, 5, made), sides: ["the round's chairs", "the round's chairs"] },
    ];
    /** The second place of the middle is refused, and no answer comes. */
    async function refusedInTheMiddle(): Promise<void> {
      fireEvent.click(await screen.findByRole("button", { name: /^Refuse it: 1b/u }));
      writeNote(NOTE);
      await settle();
      fireEvent.click(button("Refuse it"));
    }

    it.each(["Ask for changes…", "Reject…"])("is named with its mark where nobody can tell, and holds nothing back: %s", async (back) => {
      mocks.requestChanges.mockResolvedValue({ created: true });
      mocks.rejectLayout.mockResolvedValue({ created: true });
      await open(gangways([...middle(), door1(decision({ decision: "denied", note: "Too tight" }))]));
      fireEvent.click(await screen.findByRole("button", { name: "Show the 2 places" }));
      mocks.decideGangways.mockRejectedValue(lost);
      mocks.getReviewGangways.mockRejectedValue(lost);
      await refusedInTheMiddle();
      await screen.findByText(NOBODY_CAN_TELL);
      fireEvent.click(screen.getByRole("button", { name: back }));
      const words = "Nobody can tell yet whether this was saved: 1b, the middle. It is not in this message.";
      await screen.findByText(words);
      const message = within(document.querySelector<HTMLElement>(".rev-next .enq-confirm") ?? section()).getByRole<HTMLTextAreaElement>("textbox");
      expect(message.value).toBe("2, between the door wall and Table 4's chairs (0.90 m): Too tight");
      // Heard with the message, by whoever does not see what stands under it.
      expect((message.getAttribute("aria-describedby") ?? "").split(" ").map((one) => document.getElementById(one)?.textContent)).toContain(words);
      // The person may have read enough: it is sent all the same.
      const send = document.querySelector<HTMLButtonElement>(".rev-next .enq-confirm .enq-cta");
      expect(send?.disabled).toBe(false);
      if (send !== null) fireEvent.click(send);
      await waitFor(() => { expect(mocks.requestChanges.mock.calls.length + mocks.rejectLayout.mock.calls.length).toBe(1); });
    });

    it("goes once a reading has it, and the message has the note then", async () => {
      await open(gangways(middle()));
      fireEvent.click(await screen.findByRole("button", { name: "Show the 2 places" }));
      mocks.decideGangways.mockRejectedValue(lost);
      mocks.getReviewGangways.mockRejectedValue(lost);
      await refusedInTheMiddle();
      await screen.findByText(NOBODY_CAN_TELL);
      fireEvent.click(screen.getByRole("button", { name: "Ask for changes…" }));
      await waitFor(() => { expect(form()).toContain("Nobody can tell yet"); });
      const { press, key } = lastPress();
      mocks.getReviewGangways.mockResolvedValue(after(gangways(middle()), press, key));
      act(() => { window.dispatchEvent(new Event("online")); });
      await waitFor(() => { expect(form()).not.toContain("Nobody can tell yet"); });
      expect(within(document.querySelector<HTMLElement>(".rev-next .enq-confirm") ?? section()).getByRole<HTMLTextAreaElement>("textbox").value).toBe(`1b, the middle (0.62 m): ${NOTE}`);
    });

    it("is said as the gangway says it where a reading has shown that nothing is saved so far, and what the message still has of it", async () => {
      await open(gangways(middle(decision({ decision: "denied", note: "Too tight" }))));
      fireEvent.click(await screen.findByRole("button", { name: /^Change it: 1b/u }));
      await settle();
      mocks.decideGangways.mockRejectedValue(lost);
      await refusedInTheMiddle();
      await screen.findByText(NOT_ON_RECORD);
      fireEvent.click(screen.getByRole("button", { name: "Ask for changes…" }));
      await waitFor(() => { expect(form()).toContain("Not saved so far: 1b, the middle. It is not in this message, which has what stood there before."); });
      expect(form()).not.toContain("Nobody can tell yet");
    });

    it("is said nowhere where nothing is in doubt, nor in the confirmation of an approval", async () => {
      await open(gangways([window1(decision({ decision: "denied", note: "Too tight" }))]));
      await screen.findByText(/Refused by Graham Hall/u);
      fireEvent.click(screen.getByRole("button", { name: "Ask for changes…" }));
      await screen.findByRole("textbox");
      expect(form()).not.toMatch(/Nobody can tell|Not saved so far/u);
    });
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

describe("an answer to a press", () => {
  const SAYS = "Morag Kerr decided on the door wall after this page was read. Look again, then decide.";
  /** What has been brought into sight since it was last asked, in words. */
  const broughtIntoSight = (): (() => readonly string[]) => {
    const seen: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function shown(this: Element) { seen.push(this.textContent ?? ""); });
    return () => seen.splice(0);
  };
  /** Another reading, with one more decision of a colleague's above. */
  const readAgain = async (by: string): Promise<void> => {
    const many = [window1(decision({ by })), window2(), door1()];
    mocks.getReviewGangways.mockResolvedValue(gangways(many));
    act(() => { window.dispatchEvent(new Event("online")); });
    await within(line("zMin")).findByText(new RegExp(`Accepted by ${by}`, "u"));
  };

  it("is in sight, a refusal and a decision, and stays there while other lines grow above it, until somebody has the page", async () => {
    const sight = broughtIntoSight();
    await open(gangways([window1(), window2(), door1()]));
    await listed();
    expect(sight()).toEqual([]);
    mocks.decideGangways.mockRejectedValueOnce(refusal(409, GANGWAY_REFUSALS.decidedSince, SAYS, gangways([window1(), window2(), door1()])));
    fireEvent.click(button("Accept it: the door wall"));
    await screen.findByText(SAYS);
    expect(sight().at(-1)).toBe(SAYS);
    await readAgain("Morag Kerr");
    expect(sight().at(-1)).toBe(SAYS);
    fireEvent.wheel(section());
    await readAgain("Ross Bain");
    expect(sight()).toEqual([]);
    await settle();
    fireEvent.click(button("Accept it: the door wall"));
    await screen.findByText(/^Accepted: the door wall/u);
    expect(sight().at(-1)).toMatch(/^Accepted by you/u);
  });

  it("is read on the wall when the place that was decided last is put away with the others, and the keyboard is there", async () => {
    const sight = broughtIntoSight();
    await open(gangways([window1(decision({ by: "Catherine Tait", mine: true, at: NOW })), window2()]));
    const last = await screen.findByRole("button", { name: /^Accept it: 1b/u });
    last.focus();
    fireEvent.click(last);
    await within(line("zMin")).findByText("Accepted by you, 11:00.");
    expect(document.querySelector(`[data-gangway="${window2().id}"]`)).toBeNull();
    expect(sight()).toEqual(["Accepted by you, 11:00."]);
    expect(document.activeElement).toBe(line("zMin"));
  });

  it("is held for the wall that was pressed last alone, and its button keeps the room for what it says meanwhile", async () => {
    await open(gangways([window1(), door1()]));
    await listed();
    expect(button("Accept it: the window wall").querySelector("[data-otherwise]")?.getAttribute("data-otherwise")).toBe("Accepting…");
    const answers: (() => void)[] = [];
    mocks.decideGangways.mockImplementation(async (_id: string, press: DecideGangways, key: string) => {
      await new Promise<void>((go) => { answers.push(go); });
      return after(gangways(answers.length > 1 ? [window1(decision({ by: "Catherine Tait", mine: true, at: NOW })), door1()] : [window1(), door1()]), press, key);
    });
    fireEvent.click(button("Accept it: the window wall"));
    expect(within(line("zMin")).getByRole("button", { name: "Accepting…" }).querySelector("[data-otherwise]")?.getAttribute("data-otherwise")).toBe("Accept it");
    fireEvent.pointerDown(button("Accept it: the door wall"));
    fireEvent.click(button("Accept it: the door wall"));
    const sight = broughtIntoSight();
    act(() => { answers[0]?.(); });
    await within(line("zMin")).findByText("Accepted by you, 11:00.");
    expect(sight()).toEqual([]);
    await waitFor(() => { expect(answers).toHaveLength(2); });
    act(() => { answers[1]?.(); });
    await within(line("xMax")).findByText("Accepted by you, 11:00.");
    expect(sight().at(-1)).toBe("Accepted by you, 11:00.");
  });

  it("moves nobody who has gone on to write at another gangway before it came", async () => {
    let answers = (): void => undefined;
    await open(gangways([window1(), door1()]));
    await listed();
    mocks.decideGangways.mockImplementationOnce(() => new Promise((_go, fail) => { answers = () => { fail(refusal(409, GANGWAY_REFUSALS.decidedSince, SAYS, gangways([window1(), door1()]))); }; }));
    fireEvent.click(button("Accept it: the door wall"));
    fireEvent.click(button("Refuse it: the window wall"));
    const sight = broughtIntoSight();
    fireEvent.keyDown(within(section()).getByRole("textbox"), { key: "T" });
    writeNote("T");
    act(() => { answers(); });
    await screen.findByText(SAYS);
    expect(sight()).toEqual([]);
  });
});

describe("an answer in the timeline that a later send has followed", () => {
  const VERSION_1 = "Its marks are those of version 1.", BEFORE = "Its marks are those of the version sent before.";
  const MARKED = "Nearly there.\n1b, the middle (0.62 m): Bring it in a chair\n2, between the door wall and Table 4's chairs (0.90 m): Too tight";
  type Move = [toStatus: string, note: string | null, version?: number | null];
  /** The moves of a review, a minute apart. */
  const moves = (...all: Move[]): unknown[] => all.map(([toStatus, note, version], index) => ({
    id: uuid(), configurationId: CONFIG_ID, fromStatus: index === 0 ? "draft" : all[index - 1]?.[0], toStatus, changedByName: "Catherine Tait", note,
    createdAt: `2026-06-19T08:${String(10 + index)}:00.000Z`, ...(version === undefined ? {} : { version }),
  }));
  const timeline = async (...all: Move[]): Promise<readonly string[]> => {
    mocks.getReviewHistory.mockResolvedValue(moves(...all));
    await open(gangways([window1()]));
    return waitFor(() => {
      const found = [...document.querySelectorAll(".enq-timeline li")];
      expect(found).toHaveLength(all.length);
      return found.map((one) => one.textContent ?? "");
    });
  };

  it("says of itself which version its marks are of, and the newest one, whose plan is on the page, does not", async () => {
    const said = await timeline(["submitted", null, 1], ["under_review", null, 1], ["changes_requested", MARKED, 1], ["submitted", null, 2], ["under_review", null, 2], ["rejected", MARKED, 2]);
    expect(said[2]).toContain(VERSION_1);
    expect(said.filter((one) => one.includes("Its marks are"))).toHaveLength(1);
  });

  it.each([["an API that does not tell", undefined], ["a version that is no longer kept", null]] as const)("says that they are of the version sent before, with %s", async (_what, version) => {
    const said = await timeline(["submitted", null, version], ["changes_requested", MARKED, version], ["submitted", null, version]);
    expect(said[1]).toContain(BEFORE);
  });

  it("keeps each line of the message a line, there and wherever a desk shows its timeline", async () => {
    const said = await timeline(["submitted", null, 1], ["changes_requested", MARKED, 1]);
    expect(document.querySelector(".enq-timeline q")?.textContent).toBe(MARKED);
    expect(said[1]).not.toContain("Its marks are");
    // Nothing is laid out here, so this holds the rule itself.
    const css = readFileSync(resolve("src/components/dashboard/enquiries/EnquiriesDesk.css"), "utf8").replaceAll(/\/\*[\s\S]*?\*\//gu, "");
    expect(css.split("\n.enq-timeline q {")[1]?.split("}")[0] ?? "").toMatch(/\bwhite-space: pre-line;/u);
  });

  it("says nothing of an answer without a mark of ours, of the planner's own words, or of a sentence that only looks like one", async () => {
    const said = await timeline(["submitted", MARKED, 1], ["changes_requested", "2 chairs away from the wall, please.", 1], ["submitted", null, 2], ["approved", "Call me about 1b, please", 2], ["withdrawn", null, 2], ["submitted", null, 3]);
    expect(said.join(" ")).not.toContain("Its marks are");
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

  const SAYS = "Morag Kerr decided on the window wall after this page read it. Nothing was saved now. Read it, then decide.";
  /** Morag Kerr has accepted the one place and asked for a change to the other, so that nobody's decision is waited for. */
  const apart = (): ReviewGangways => gangways([
    window1(decision({ by: "Morag Kerr" })), window2(decision({ by: "Morag Kerr", decision: "adjustment-requested", note: "Bring it in" })), door1(),
  ]);
  const online = (): void => { act(() => { window.dispatchEvent(new Event("online")); }); };
  const refuseWall = async (): Promise<void> => {
    fireEvent.click(button("Refuse it: the window wall"));
    writeNote(NOTE);
    await settle();
  };

  it("stays with its note and its message when a colleague decided the places apart, and goes again on them as they stand", async () => {
    await open(gangways([window1(), window2(), door1()]));
    await listed();
    await refuseWall();
    mocks.decideGangways.mockRejectedValueOnce(refusal(409, GANGWAY_REFUSALS.decidedSince, SAYS, apart()));
    fireEvent.click(button("Refuse it"));
    await within(line("zMin")).findByText("1 accepted, 1 to be changed");
    // Decided once more by the next reading: nobody else's decision takes away what this person was told and wrote.
    const again = apart();
    mocks.getReviewGangways.mockResolvedValue(again);
    online();
    await waitFor(() => { expect(mocks.getReviewGangways).toHaveBeenCalledTimes(2); });
    await settle();
    expect(within(line("zMin")).getByText(SAYS)).toBeTruthy();
    expect((within(line("zMin")).getByRole<HTMLTextAreaElement>("textbox")).value).toBe(NOTE);
    fireEvent.click(button("Refuse it"));
    await waitFor(() => { expect(within(section()).queryByText(SAYS)).toBeNull(); });
    expect(lastPress().press).toEqual({
      snapshotId: SNAPSHOT_ID, decision: "denied", note: NOTE,
      places: again.places.slice(0, 2).map(({ id, decision: stands }) => ({ id, seen: stands?.id ?? null })),
    });
    await within(line("zMin")).findByText("Refused by you, 11:00.");
    expect(unsavedWordsNamed(REVIEWER.id)).toEqual([]);
  });

  it("can be let go in so many words, and then the wall reads as it stands", async () => {
    await open(gangways([window1(), window2(), door1()]));
    await listed();
    await refuseWall();
    mocks.decideGangways.mockRejectedValueOnce(refusal(409, GANGWAY_REFUSALS.decidedSince, SAYS, apart()));
    fireEvent.click(button("Refuse it"));
    await within(line("zMin")).findByText(SAYS);
    fireEvent.click(within(line("zMin")).getByRole("button", { name: "Let the note go" }));
    expect(within(section()).queryByText(SAYS)).toBeNull();
    expect(within(section()).queryByRole("textbox")).toBeNull();
    expect(within(section()).queryByRole("button", { name: /: the window wall$/u })).toBeNull();
    expect(unsavedWordsNamed(REVIEWER.id)).toEqual([]);
  });

  it("is said until it is read, also where there was no note", async () => {
    await open(gangways([window1(), window2(), door1()]));
    await listed();
    mocks.decideGangways.mockRejectedValueOnce(refusal(409, GANGWAY_REFUSALS.decidedSince, SAYS, apart()));
    fireEvent.click(button("Accept it: the window wall"));
    await within(line("zMin")).findByText(SAYS);
    expect(button("Accept it: the window wall")).toBeTruthy();
    fireEvent.click(button("Keep them as they are: the window wall"));
    expect(within(section()).getByText(SAYS)).toBeTruthy();
    await settle();
    fireEvent.click(button("Keep them as they are: the window wall"));
    expect(within(section()).queryByText(SAYS)).toBeNull();
    expect(within(section()).queryByRole("button", { name: "Accept it: the window wall" })).toBeNull();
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
    const asked = mocks.getAvailableTransitions.mock.calls.length;
    fireEvent.click(button("Accept it: the window wall"));
    mocks.getReviewGangways.mockResolvedValue(newer);
    mocks.getLatestSnapshot.mockResolvedValue(snapshot({ id: NEWER_SNAPSHOT_ID, version: 3 }));
    await within(section()).findByRole("button", { name: "Accept it: the door wall" });
    await waitFor(() => { expect(document.querySelector(".rev-plan__version")?.textContent).toMatch(/^Version 3/u); });
    // What may be done with the review is asked again too, and what became of the press is said where the new list does not take it away.
    expect(mocks.getAvailableTransitions.mock.calls.length).toBeGreaterThan(asked);
    expect(mocks.addToast).toHaveBeenCalledExactlyOnceWith(`${NAME}, the window wall. ${MOVED_ON}`, "error", { stay: true, person: REVIEWER.id });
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

  it("stays when a press on another wall brings a colleague's decisions on each place of this one", async () => {
    await open(gangways([window1(), window2(), door1()]));
    await listed();
    fireEvent.click(button("Refuse it: the window wall"));
    writeNote(NOTE);
    mocks.getReviewGangways.mockResolvedValue(gangways([window1(decision()), window2(decision({ decision: "denied", note: "Too tight" })), door1()]));
    fireEvent.click(button("Accept it: the door wall"));
    await within(line("zMin")).findByText("1 accepted, 1 refused");
    expect((within(line("zMin")).getByRole<HTMLTextAreaElement>("textbox")).value).toBe(NOTE);
    expect(within(line("zMin")).getByRole("button", { name: "Let the note go" })).toBeTruthy();
  });

  it("stays on its place when the places of the wall come to stand alike and their list would close", async () => {
    const accepted = window1(decision());
    await open(gangways([accepted, window2()]));
    await within(await screen.findByRole("region", { name: "Tight gangways" })).findByRole("button", { name: /^Refuse it: 1b/u });
    fireEvent.click(button(/^Refuse it: 1b/u));
    // Opened and still empty, it stays as a written one does.
    mocks.getReviewGangways.mockResolvedValue(gangways([accepted, window2(accepted.decision)]));
    act(() => { window.dispatchEvent(new Event("online")); });
    await within(line("zMin")).findAllByText("Accepted by Graham Hall, 10:40.");
    const field = within(line(window2().id)).getByRole("textbox");
    fireEvent.change(field, { target: { value: NOTE } });
    expect(field.isConnected).toBe(true);
    fireEvent.click(within(line(window2().id)).getByRole("button", { name: "Cancel" }));
    expect(document.querySelector(`[data-gangway="${window2().id}"]`)).toBeNull();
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
    await screen.findByText(`You were writing this on a place that is not in this version's list, and it was not saved: “${NOTE}”`);
    fireEvent.click(button("Let it go"));
    expect(screen.queryByText(/You were writing this/u)).toBeNull();
    expect(unsavedWordsNamed(REVIEWER.id)).toEqual([]);
  });
});
