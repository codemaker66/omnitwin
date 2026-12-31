import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SCOTTISH_GANGWAY_GUIDANCE, type ConfigurationReviewStatus, type DecideGangways, type GangwayPlace, type GangwayPlaceDecision, type GangwaysPlan, type ReviewGangways,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { forgetAllDeskWords } from "../../../components/dashboard/desk-words.js";
import { NOBODY_CAN_TELL, NOT_ON_RECORD } from "../../../components/dashboard/reviews/gangway-press.js";
import { PRESS_SETTLES_MS } from "../../../lib/press-settles.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { HallkeeperGangwaysPage } from "../HallkeeperGangwaysPage.js";
import { NOT_DECIDED_NOW, NOT_HERE_YET, NOT_THEIRS, NO_SUCH_LAYOUT, NO_VERSION } from "../lib/gangways-on-the-floor-words.js";

// ---------------------------------------------------------------------------
// The page on which a hallkeeper decides on a layout's tight gangways. The
// page, its two reads and the presses of the reviews desk are the real ones;
// the server is a stand-in that keeps what it was told, so that a second
// person, a newer version or a line that drops can be played on it.
// ---------------------------------------------------------------------------

const CONFIG_ID = "00000000-0000-4000-8000-000000007001";
const VENUE_ID = "00000000-0000-4000-8000-000000007002";
const SECOND = "00000000-0000-4000-8000-000000007005", THIRD = "00000000-0000-4000-8000-000000007006";
/** 21:10 in Glasgow on Friday 8 January 2027: the office has gone home. */
const NOW = "2027-01-08T21:10:00.000Z";
const NOTE = "The door opens into this chair";

const mocks = vi.hoisted(() => ({ getGangwaysPlan: vi.fn(), getReviewGangways: vi.fn(), decideGangways: vi.fn(), addToast: vi.fn() }));
vi.mock("../../../api/gangways-on-the-floor.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/gangways-on-the-floor.js")>(), getGangwaysPlan: mocks.getGangwaysPlan,
}));
vi.mock("../../../api/review-gangways.js", () => ({ getReviewGangways: mocks.getReviewGangways, decideGangways: mocks.decideGangways }));
vi.mock("../../../components/dashboard/DashboardLayout.js", () => ({
  DashboardLayout: ({ children, mainLabel }: { readonly children: ReactNode; readonly mainLabel: string }) => <main aria-label={mainLabel}>{children}</main>,
}));
vi.mock("../../../stores/toast-store.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../stores/toast-store.js")>();
  const state = { addToast: mocks.addToast };
  return { noticesBelongTo: actual.noticesBelongTo, useToastStore: Object.assign((selector: (from: typeof state) => unknown): unknown => selector(state), { getState: () => state }) };
});

const GRAHAM: AuthUser = { id: "00000000-0000-4000-8000-000000007030", name: "Graham Hall", email: "graham@example.test", role: "hallkeeper", platformRole: "none", venueId: VENUE_ID };

let ids = 0;
function decision(overrides: Partial<GangwayPlaceDecision> = {}): GangwayPlaceDecision {
  ids += 1;
  return {
    id: `00000000-0000-4000-8000-${String(ids).padStart(12, "9")}`, decision: "approved", note: null, by: "Catherine Tait", mine: false, at: "2027-01-08T20:40:00.000Z",
    version: 2, widthM: 0.7, ...overrides,
  };
}
const place = (id: string, gangway: string, widthM: number, x: number, z: number): GangwayPlace => ({
  id, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, gangway, sides: [gangway, "Table 5's chairs"],
  location: { kind: "polygon", points: [{ x, z }, { x: x + 1.8, z }, { x: x + 1.8, z: z + 1.1 }, { x, z: z + 1.1 }] }, decision: null,
});
const WINDOW: readonly GangwayPlace[] = [place("gangway:zMin:g-1+wall:zMin", "the window wall", 0.66, 3, 0), place("gangway:zMin:g-2+wall:zMin", "the window wall", 0.72, 9, 0)];
const DOOR = place("gangway:xMax:g-3+wall:xMax", "the door wall", 0.9, 19, 5);

function piece(tail: string, x: number, z: number, label: string): NonNullable<NonNullable<GangwaysPlan["version"]>["floorPlan"]>["objects"][number] {
  return {
    objectId: `00000000-0000-4000-8000-0000000071${tail}`, assetDefinitionId: "00000000-0000-4000-8000-000000007102", name: "Round table", category: "table",
    x, z, rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8, collisionType: "cylinder", label,
  };
}
const FLOOR_PLAN: NonNullable<GangwaysPlan["version"]>["floorPlan"] = {
  coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 }, { x: 0, z: 10 }],
  objects: [piece("01", 4, 5, "Table 5"), piece("02", 10, 5, "Table 6")],
};

/** The server: what the layout is and how its gangways stand. */
const server: { plan: GangwaysPlan; gangways: ReviewGangways | null } = { plan: {} as GangwaysPlan, gangways: null };
const version = (snapshotId: string, number: number): NonNullable<GangwaysPlan["version"]> => ({ snapshotId, version: number, sentBy: "Fiona Grant", sentAt: "2027-01-08T15:02:00.000Z", floorPlan: FLOOR_PLAN });

function stands(reviewStatus: ConfigurationReviewStatus): void {
  server.plan = { ...server.plan, reviewStatus };
  if (server.gangways !== null) server.gangways = { ...server.gangways, mayDecide: reviewStatus === "submitted" || reviewStatus === "under_review" };
}
/** Somebody decides, as the server records it. */
function decide(about: readonly string[], made: Partial<GangwayPlaceDecision>): void {
  if (server.gangways === null) throw new Error("nothing to decide on");
  server.gangways = { ...server.gangways, places: server.gangways.places.map((one) => (about.includes(one.id) ? { ...one, decision: decision({ widthM: one.widthM, ...made }) } : one)) };
}
const taken = (press: DecideGangways, key: string): ReviewGangways => {
  decide(press.places.map(({ id }) => id), { decision: press.decision, note: press.note ?? null, by: GRAHAM.name, mine: true, at: NOW, press: key });
  if (server.gangways === null) throw new Error("nothing to decide on");
  return server.gangways;
};
const refusal = (status: number, code: string, message = "Refused", body?: unknown): ApiError => new ApiError(status, message, code, undefined, body);

function visit(): void {
  render(
    <MemoryRouter initialEntries={[`/hallkeeper/gangways/${CONFIG_ID}`]}>
      <Routes><Route path="/hallkeeper/gangways/:configId" element={<HallkeeperGangwaysPage />} /></Routes>
    </MemoryRouter>,
  );
}
async function open(): Promise<void> {
  visit();
  await screen.findByRole("button", { name: "Accept it: the window wall" });
}
const page = (): string => document.querySelector(".hk-gangways")?.textContent ?? "";
const button = (name: string | RegExp): HTMLElement => screen.getByRole("button", { name });
const marks = (): readonly (string | null)[] => [...document.querySelectorAll(".rev-plan__plate text")].map((one) => one.textContent);
/** A button that has just come where another was takes no press for half a second. */
const settle = async (): Promise<void> => { await act(async () => { await new Promise((go) => { setTimeout(go, PRESS_SETTLES_MS + 30); }); }); };
async function refuseTheDoor(note = NOTE): Promise<void> {
  fireEvent.click(button("Refuse it: the door wall"));
  fireEvent.change(screen.getByRole("textbox", { name: "Why it is refused" }), { target: { value: note } });
  fireEvent.click(button("Refuse it"));
  await waitFor(() => { expect(screen.queryByRole("textbox")).toBeNull(); });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  server.plan = {
    reviewStatus: "submitted", timeZone: "Europe/London", layoutName: "Dinner, final", roomName: "Grand Hall", version: version(SECOND, 2),
    event: { id: "00000000-0000-4000-8000-0000000070e1", name: "Anderson wedding", startsAt: "2027-01-09T14:00:00.000Z" },
  };
  server.gangways = { snapshotId: SECOND, version: 2, measured: true, mayDecide: true, withVenue: true, places: [...WINDOW, DOOR] };
  mocks.getGangwaysPlan.mockImplementation(() => Promise.resolve(server.plan));
  mocks.getReviewGangways.mockImplementation(() => Promise.resolve(server.gangways));
  mocks.decideGangways.mockImplementation((_id: string, press: DecideGangways, key: string) => Promise.resolve(taken(press, key)));
  useAuthStore.getState().setUser(GRAHAM);
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  act(() => { useAuthStore.getState().logout(); });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("what the page is about", () => {
  it("says whose event it is, its day, its room, the version, and who sent it and when", async () => {
    await open();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Anderson wedding");
    const facts = new Map([...document.querySelectorAll(".hk-gangways__facts > div")].map((fact) => [fact.querySelector("dt")?.textContent, fact.querySelector("dd")?.textContent] as const));
    expect(["Day", "Room", "Layout", "Version"].map((name) => facts.get(name))).toEqual(["Saturday 9 January, from 14:00", "Grand Hall", "Dinner, final", "2"]);
    expect(facts.get("Sent")).toMatch(/15:02.*by Fiona Grant$/u);
    expect(screen.getAllByRole("link", { name: "Back to the Day Board" })[0]?.getAttribute("href")).toBe("/hallkeeper/today");
  });

  it("invents nothing that nobody has recorded", async () => {
    server.plan = { ...server.plan, event: null, roomName: null, version: { ...version(SECOND, 2), sentBy: null, sentAt: null } };
    await open();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Dinner, final");
    expect(page()).toContain("DayNo day recorded");
    expect(page()).toContain("RoomNot recorded");
    expect(page()).toContain("SentNot recorded");
    expect(page()).not.toContain("LayoutDinner");
  });

  it("says the day and the hours by the venue's own clock, and of a name that is withheld that it is not shown", async () => {
    if (server.plan.event === null) throw new Error("no event");
    server.plan = { ...server.plan, timeZone: "Pacific/Auckland", event: { ...server.plan.event, startsAt: "2027-01-09T19:30:00.000Z" }, version: { ...version(SECOND, 2), sentBy: null } };
    await open();
    expect(page()).toContain("DaySunday 10 January, from 08:30");
    expect(page()).toContain("SentSat 9 Jan, 04:02, by somebody whose name is not shown here");
  });

  it("draws the plan with each place by its mark, and the tables by the numbers that they have", async () => {
    await open();
    expect(screen.getByRole("img", { name: "Plan of Dinner, final as submitted: 2 pieces in the Grand Hall, with 2 tight gangways marked" })).toBeTruthy();
    expect(marks()).toEqual(["1a", "1b", "2"]);
    expect(page()).toContain("The plan as it was sent, version 2. Each mark is a place on a tight gangway.");
  });

  it("lists the gangways without marks where the version has no plan that can be drawn", async () => {
    server.plan = { ...server.plan, version: { ...version(SECOND, 2), floorPlan: null } };
    await open();
    expect(screen.queryByRole("img")).toBeNull();
    expect(page()).toContain("This version came without a plan that can be drawn. Its gangways are listed by their names.");
  });

  it("offers nothing else of the review to a hallkeeper, and the review itself to whoever decides on that", async () => {
    await open();
    expect(screen.queryByRole("link", { name: "Open the review" })).toBeNull();
    expect(screen.getAllByRole("button").map((one) => one.textContent).join(" ")).not.toMatch(/approve|send (it )?back|reject/iu);
    cleanup();
    act(() => { useAuthStore.getState().setUser({ ...GRAHAM, role: "staff" }); });
    await open();
    expect(screen.getByRole("link", { name: "Open the review" }).getAttribute("href")).toBe(`/dashboard?view=reviews&review=${CONFIG_ID}`);
  });

  it("tells somebody who has no venue yet so, and asks for nothing", () => {
    act(() => { useAuthStore.getState().setUser({ ...GRAHAM, venueId: null }); });
    visit();
    expect(screen.getByRole("main", { name: "Tight gangways" }).textContent).toContain("there are no gangways to decide");
    expect(mocks.getGangwaysPlan).not.toHaveBeenCalled();
  });
});

describe("deciding", () => {
  it("accepts two at the window wall with one press, refuses the one at the door with a note, and says what the office does then", async () => {
    await open();
    expect(page()).toContain("2 gangways still need a decision.");
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(/^Accepted by you/u);
    expect(page()).toContain("1 gangway still needs a decision.");
    await refuseTheDoor();
    expect(page()).toContain("One is refused. The office sends the layout back with your note.");
    expect(document.querySelector("[data-gangway='xMax'] q")?.textContent).toBe(NOTE);
    expect(mocks.decideGangways.mock.calls.map((call) => { const [id, press] = call as [string, DecideGangways]; return [id, press.decision, press.places.length]; }))
      .toEqual([[CONFIG_ID, "approved", 2], [CONFIG_ID, "denied", 1]]);
    // Said once, whatever is decided.
    expect(page().match(/emails nobody/gu)).toHaveLength(1);
  });

  it("says after the last one that the office can approve the layout, and reads nothing as safe or allowed", async () => {
    await open();
    fireEvent.click(button("Accept it: the window wall"));
    fireEvent.click(button("Accept it: the door wall"));
    await waitFor(() => { expect(page()).toContain("Every gangway is accepted. The office can approve the layout."); });
    expect(marks()).toEqual(["1a", "1b", "2"]);
    expect(document.querySelectorAll(".rev-plan__plate[data-accepted='true']")).toHaveLength(3);
    expect(page()).not.toMatch(/\bsafe\b|allowed|legal|complian|permitted/iu);
    // The desk's own next step is not on this page.
    expect(screen.queryByRole("button", { name: "Back to the next step" })).toBeNull();
  });

  it("says where a note goes before it is written, in the words of this page", async () => {
    await open();
    fireEvent.click(button("Refuse it: the door wall"));
    expect(page()).toContain("It is kept with the layout. The office reads it, and so does the planner once the office sends the layout back.");
    expect(page()).not.toContain("once you ask for changes");
  });

  it("speaks of the notes as they are: several, a change asked for, and a colleague's", async () => {
    await open();
    decide([DOOR.id], { decision: "denied", note: "Too tight" });
    decide(WINDOW.map(({ id }) => id), { decision: "adjustment-requested", note: "Move the end table" });
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(page()).toContain("One is refused. A change is asked for at one. The office sends the layout back with the notes."); });
  });
});

describe("the line drops in the stair", () => {
  it("keeps the press, settles it by reading again once the connection is back, and saves it once", async () => {
    await open();
    // The answer is lost on its way back; the server has it.
    mocks.decideGangways.mockImplementationOnce((_id: string, press: DecideGangways, key: string) => { taken(press, key); return Promise.reject(refusal(0, "NETWORK_ERROR")); });
    mocks.getReviewGangways.mockRejectedValue(refusal(0, "NETWORK_ERROR"));
    mocks.getGangwaysPlan.mockRejectedValue(refusal(0, "NETWORK_ERROR"));
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(NOBODY_CAN_TELL);
    await waitFor(() => { expect(page()).toContain("This page is as it was last read. No answer came. It is read again once the connection is back."); });
    // What was read stays: the plan, its marks, the event.
    expect(marks()).toEqual(["1a", "1b", "2"]);
    mocks.getReviewGangways.mockImplementation(() => Promise.resolve(server.gangways));
    mocks.getGangwaysPlan.mockImplementation(() => Promise.resolve(server.plan));
    act(() => { window.dispatchEvent(new Event("online")); });
    await screen.findByText(/^Accepted by you/u);
    expect(screen.queryByText(NOBODY_CAN_TELL)).toBeNull();
    await waitFor(() => { expect(page()).not.toContain("as it was last read"); });
    expect(mocks.decideGangways).toHaveBeenCalledTimes(1);
  });

  it("says that nothing is saved where the press never arrived, and sends the same press again", async () => {
    await open();
    mocks.decideGangways.mockRejectedValueOnce(refusal(0, "NETWORK_ERROR"));
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(NOT_ON_RECORD);
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(/^Accepted by you/u);
    const keys = mocks.decideGangways.mock.calls.map((call) => (call as [string, DecideGangways, string])[2]);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
  });

  it("says why nothing could be read as it opened, and reads it at a press", async () => {
    mocks.getGangwaysPlan.mockRejectedValue(refusal(0, "NETWORK_ERROR"));
    visit();
    await waitFor(() => { expect(page()).toContain("The layout could not be read. No answer came."); });
    mocks.getGangwaysPlan.mockImplementation(() => Promise.resolve(server.plan));
    fireEvent.click(button("Try again"));
    await screen.findByRole("button", { name: "Accept it: the window wall" });
  });

  it("asks for a new sign-in where that has ended, on what was read and on a press", async () => {
    await open();
    mocks.decideGangways.mockRejectedValue(refusal(401, "UNAUTHORIZED"));
    mocks.getGangwaysPlan.mockRejectedValue(refusal(401, "UNAUTHORIZED"));
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText(/Your sign-in has expired, so nothing was saved/u);
    await waitFor(() => { expect(page()).toContain("This page is as it was last read. Your sign-in has expired. Sign in again in another tab, then press Try again."); });
  });
});

describe("somebody else in the same minute", () => {
  it("shows the office's decision on the same place, and writes over nothing", async () => {
    await open();
    mocks.decideGangways.mockImplementationOnce(() => {
      decide(WINDOW.map(({ id }) => id), { decision: "denied", note: "Too tight for the service" });
      return Promise.reject(new ApiError(409, "Catherine Tait refused it at 21:09, so nothing was saved.", "GANGWAY_DECIDED_SINCE", server.gangways));
    });
    fireEvent.click(button("Accept it: the window wall"));
    await screen.findByText("Catherine Tait refused it at 21:09, so nothing was saved.");
    expect(page()).toContain("Too tight for the service");
  });

  it("says that the office has approved the layout while the page was open, and leads to its setup sheet", async () => {
    await open();
    decide([...WINDOW, DOOR].map(({ id }) => id), {});
    mocks.decideGangways.mockImplementationOnce(() => { stands("approved"); return Promise.reject(refusal(409, "INVALID_TRANSITION", "Moved", { currentStatus: "approved" })); });
    fireEvent.click(button("Accept it: the window wall"));
    await waitFor(() => { expect(page()).toContain(NOT_DECIDED_NOW.approved ?? "?"); });
    expect(screen.getByRole("link", { name: "Open the setup sheet" }).getAttribute("href")).toBe(`/hallkeeper/${CONFIG_ID}`);
    await waitFor(() => { expect(screen.queryByRole("button", { name: /^Accept|^Refuse|^Change it/u })).toBeNull(); });
    expect(mocks.addToast).toHaveBeenCalledExactlyOnceWith(
      "Anderson wedding, the window wall. This layout changed while it was open here, so nothing was saved. It is being read again.", "error", { stay: true, person: GRAHAM.id });
  });

  it("shows the newer version that the planner sent, its plan as well as its gangways", async () => {
    await open();
    server.plan = { ...server.plan, version: version(THIRD, 3) };
    server.gangways = { snapshotId: THIRD, version: 3, measured: true, mayDecide: true, withVenue: true, places: [DOOR] };
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(page()).toContain("Version 3 was sent while you had version 2 open."); });
    await waitFor(() => { expect(page()).toContain("The plan as it was sent, version 3."); });
    expect(marks()).toEqual(["1"]);
  });

  it.each(["the plan", "the gangways"])("draws no mark of one version on the plan of another, and reads the other of the two again: %s first", async (first) => {
    await open();
    const next: ReviewGangways = { snapshotId: THIRD, version: 3, measured: true, mayDecide: true, withVenue: true, places: [DOOR] };
    let late: () => void = () => undefined;
    const slow = first === "the plan" ? mocks.getReviewGangways : mocks.getGangwaysPlan;
    server.plan = { ...server.plan, version: version(THIRD, 3) };
    server.gangways = next;
    slow.mockImplementationOnce(() => new Promise((resolve) => { late = () => { resolve(first === "the plan" ? next : server.plan); }; }));
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(marks()).toEqual([]); });
    act(() => { late(); });
    await waitFor(() => { expect(marks()).toEqual(["1"]); });
  });

  it("lets nobody judge a width beside the plan of another version: a press waits, says why, and keeps the note", async () => {
    await open();
    fireEvent.click(button("Refuse it: the door wall"));
    fireEvent.change(screen.getByRole("textbox", { name: "Why it is refused" }), { target: { value: NOTE } });
    server.plan = { ...server.plan, version: version(THIRD, 3) };
    server.gangways = { snapshotId: THIRD, version: 3, measured: true, mayDecide: true, withVenue: true, places: [...WINDOW, DOOR] };
    mocks.getGangwaysPlan.mockImplementation(() => Promise.reject(refusal(503, "UNAVAILABLE")));
    act(() => { window.dispatchEvent(new Event("online")); });
    const why = "The plan here is version 2, and these are the gangways of version 3. Deciding waits until both are of one version.";
    await waitFor(() => { expect(page()).toContain(why); });
    await settle();
    for (const name of ["Accept it: the window wall", "Refuse it"]) {
      const press = button(name);
      expect([press.getAttribute("aria-disabled"), document.getElementById(press.getAttribute("aria-describedby") ?? "")?.textContent], name).toEqual(["true", why]);
      fireEvent.click(press);
    }
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Why it is refused" }), { key: "Enter", ctrlKey: true });
    expect(mocks.decideGangways).not.toHaveBeenCalled();
    expect(page()).toContain("This page is as it was last read.");
    // The plan has come: what was typed is still there, and goes with one press.
    mocks.getGangwaysPlan.mockImplementation(() => Promise.resolve(server.plan));
    fireEvent.click(button("Try again"));
    await waitFor(() => { expect(page()).toContain("The plan as it was sent, version 3."); });
    expect(page()).not.toContain("Deciding waits");
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Why it is refused" }).value).toBe(NOTE);
    fireEvent.click(button("Refuse it"));
    await waitFor(() => { expect(mocks.decideGangways).toHaveBeenCalledOnce(); });
    expect((mocks.decideGangways.mock.calls[0]?.[1] as DecideGangways).snapshotId).toBe(THIRD);
  });

  it("waits for the plan too where a version has come since and the page has none yet", async () => {
    server.plan = { ...server.plan, version: null };
    const answer = { ...server.plan };
    mocks.getGangwaysPlan.mockImplementation(() => Promise.resolve(answer));
    visit();
    await waitFor(() => { expect(page()).toContain("Deciding waits until the plan of version 2 is here."); });
    fireEvent.click(button("Accept it: the window wall"));
    expect(mocks.decideGangways).not.toHaveBeenCalled();
  });

  it.each(["the plan", "the gangways"])("reads the one that is behind again, without waiting to be asked: %s", async (behind) => {
    await open();
    const old = { plan: server.plan, gangways: server.gangways };
    server.plan = { ...server.plan, version: version(THIRD, 3) };
    server.gangways = { snapshotId: THIRD, version: 3, measured: true, mayDecide: true, withVenue: true, places: [DOOR] };
    // The version came between the two answers: one of them is still of the version before.
    if (behind === "the plan") mocks.getGangwaysPlan.mockImplementationOnce(() => Promise.resolve(old.plan));
    else mocks.getReviewGangways.mockImplementationOnce(() => Promise.resolve(old.gangways));
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(marks()).toEqual(["1"]); });
    expect(page()).toContain("The plan as it was sent, version 3.");
  });

  it("counts places, not gangways, where nobody can decide any more", async () => {
    decide([WINDOW[0]?.id ?? "", DOOR.id], {});
    stands("approved");
    visit();
    await waitFor(() => { expect(page()).toContain("2 places accepted, 1 not decided."); });
    expect(page()).not.toContain("to decide.");
  });

  it("says that the planner took the layout back, and keeps a note that was being written", async () => {
    await open();
    fireEvent.click(button("Refuse it: the door wall"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: NOTE } });
    // A layout that its planner has back is theirs: a hallkeeper is given nothing of it.
    server.plan = { ...server.plan, reviewStatus: "withdrawn", version: null };
    mocks.getReviewGangways.mockImplementation(() => Promise.resolve(null));
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(page()).toContain(NOT_DECIDED_NOW.withdrawn ?? "?"); });
    await waitFor(() => { expect(page()).toContain(`You were writing this, and it was not saved: “${NOTE}”`); });
    expect(screen.queryByRole("img")).toBeNull();
    fireEvent.click(button("Let it go"));
    expect(page()).not.toContain(NOTE);
  });

  it("closes to somebody who has been taken off the team, with the note that was not saved", async () => {
    await open();
    fireEvent.click(button("Refuse it: the door wall"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: NOTE } });
    for (const read of [mocks.decideGangways, mocks.getGangwaysPlan, mocks.getReviewGangways]) read.mockRejectedValue(refusal(403, "FORBIDDEN"));
    fireEvent.click(button("Refuse it"));
    await waitFor(() => { expect(page()).toContain(NOT_THEIRS); });
    expect(page()).toContain(`You were writing this, and it was not saved: “${NOTE}”`);
    expect(page()).not.toContain("Anderson wedding");
    expect(screen.queryByRole("img")).toBeNull();
  });
});

describe("where there is nothing to decide", () => {
  it.each(["changes_requested", "rejected", "draft", "archived", "withdrawn"] as const)("says why: %s", async (status) => {
    server.plan = { ...server.plan, version: null };
    stands(status);
    server.gangways = null;
    visit();
    await waitFor(() => { expect(page()).toContain(NOT_DECIDED_NOW[status] ?? "?"); });
    expect(within(screen.getByRole("region", { name: "Decide on the gangways" })).queryAllByRole("button")).toEqual([]);
  });

  it("says that the server cannot do it yet, and that the office can, and not a blank page", async () => {
    mocks.getGangwaysPlan.mockRejectedValue(refusal(404, "NOT_FOUND", `Route GET /configurations/${CONFIG_ID}/review/gangways/plan not found.`));
    visit();
    await waitFor(() => { expect(page()).toContain(NOT_HERE_YET); });
    expect(mocks.getReviewGangways).not.toHaveBeenCalled();
  });

  it("says that there is no such layout, or no version of it", async () => {
    mocks.getGangwaysPlan.mockRejectedValue(refusal(404, "NOT_FOUND", "Configuration not found"));
    visit();
    await waitFor(() => { expect(page()).toContain(NO_SUCH_LAYOUT); });
    cleanup();
    mocks.getGangwaysPlan.mockImplementation(() => Promise.resolve({ ...server.plan, version: null }));
    mocks.getReviewGangways.mockImplementation(() => Promise.resolve(null));
    visit();
    await waitFor(() => { expect(page()).toContain(NO_VERSION); });
  });
});

describe("a note left half written", () => {
  it("is there when they come back, and a second press on what has just changed is let go", async () => {
    await open();
    fireEvent.click(button("Refuse it: the door wall"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: NOTE } });
    cleanup();
    await open();
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Why it is refused" }).value).toBe(NOTE);
    await settle();
    const save = button("Refuse it");
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => { expect(document.querySelector("[data-gangway='xMax'] q")?.textContent).toBe(NOTE); });
    expect(mocks.decideGangways).toHaveBeenCalledTimes(1);
  });
});
