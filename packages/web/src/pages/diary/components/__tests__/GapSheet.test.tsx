import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnaroundRuleSetting, TurnaroundRulesResponse } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import type { LaneGap } from "../../lib/board-layout.js";
import { GapSheet, type GapStanding } from "../GapSheet.js";

// ---------------------------------------------------------------------------
// The changeover sheet (T-637): a gap says how long the room has and what the
// room needs, in Venue settings' words; the venue's administrators keep,
// change or give the room its own time in place; a colleague's newer change
// is shown rather than overwritten; other roles read without changing.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: { list: vi.fn(), create: vi.fn(), update: vi.fn() },
}));

vi.mock("../../../../api/turnaround-rules.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/turnaround-rules.js")>(),
  listTurnaroundRules: mocks.list,
  createTurnaroundRule: mocks.create,
  updateTurnaroundRule: mocks.update,
}));

const VENUE = "00000000-0000-4000-8000-000000000100";
const HALL = "00000000-0000-4000-8000-000000000001";
const SALOON = "00000000-0000-4000-8000-000000000002";

function rule(id: string, spaceId: string | null, eventType: string | null, minutes: number,
  confirmed: Partial<Pick<TurnaroundRuleSetting, "confirmedAt" | "updatedByName">> = {}): TurnaroundRuleSetting {
  return {
    id, venueId: VENUE, spaceId, eventType, name: id, minutes, isActive: true,
    confirmedAt: confirmed.confirmedAt ?? null, updatedByName: confirmed.updatedByName ?? null,
    createdAt: "2026-09-20T09:00:00.000Z", updatedAt: "2026-09-20T09:00:00.000Z",
  };
}

function response(rules: TurnaroundRuleSetting[]): TurnaroundRulesResponse {
  return { rules, rooms: [{ id: HALL, name: "Grand Hall" }, { id: SALOON, name: "Saloon" }], eventTypes: ["wedding"] };
}

const ALL = rule("00000000-0000-4000-8000-00000000a001", null, null, 90);
const WEDDING = rule("00000000-0000-4000-8000-00000000a003", HALL, "wedding", 180,
  { confirmedAt: "2026-09-21T10:00:00.000Z", updatedByName: "Morag Sinclair" });

/** 17:00 to 19:30 in Glasgow on Saturday 19 September: two and a half hours. */
function gap(overrides: Partial<LaneGap> = {}): LaneGap {
  return {
    id: "b1:b2",
    startMs: Date.parse("2026-09-19T16:00:00Z"),
    endMs: Date.parse("2026-09-19T18:30:00Z"),
    minutes: 150,
    drawnFromMs: Date.parse("2026-09-19T16:00:00Z"),
    drawnToMs: Date.parse("2026-09-19T18:30:00Z"),
    guidelineMinutes: null,
    guidelineName: null,
    tight: false,
    unchecked: null,
    before: { id: "b1", title: "Chamber lunch", eventType: "lunch" },
    after: { id: "b2", title: "MacLeod wedding", eventType: "wedding" },
    ...overrides,
  };
}

interface Rendered {
  readonly onClose: ReturnType<typeof vi.fn>;
  readonly onChanged: ReturnType<typeof vi.fn>;
}

function renderSheet(options: {
  readonly gap?: LaneGap; readonly opened?: LaneGap; readonly standing?: GapStanding; readonly canEdit?: boolean;
} = {}): Rendered {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  render(
    <MemoryRouter>
      <GapSheet venueId={VENUE} room={{ id: HALL, name: "Grand Hall" }} gap={options.gap ?? gap()} standing={options.standing ?? "shown"} opened={options.opened ?? options.gap ?? gap()}
        canEdit={options.canEdit ?? true} onClose={onClose} onChanged={onChanged} />
    </MemoryRouter>,
  );
  return { onClose, onChanged };
}

async function ruleCard(): Promise<HTMLElement> {
  return screen.findByRole("region", { name: "The time this room needs" });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue(response([ALL, WEDDING]));
});

afterEach(() => { cleanup(); });

describe("GapSheet", () => {
  it("says how long the room has, between which functions, and the time the room needs and who set it", async () => {
    renderSheet();
    const sheet = screen.getByRole("dialog", { name: "Changeover" });
    expect(within(sheet).getByText("2 h 30")).toBeDefined();
    expect(within(sheet).getByText("2 hours 30 minutes")).toBeDefined();
    expect(within(sheet).getByText("Chamber lunch ends at 17:00. MacLeod wedding starts at 19:30.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Close" })).toBe(document.activeElement);

    const card = await ruleCard();
    expect(mocks.list).toHaveBeenCalledWith(VENUE, expect.any(AbortSignal));
    // The most specific time wins: the Grand Hall's for weddings.
    expect(within(card).getByText("3 h")).toBeDefined();
    expect(within(card).getByText("Grand Hall, wedding")).toBeDefined();
    expect(within(card).getByText("Set by Morag Sinclair, 21 Sep 2026")).toBeDefined();
    expect(within(card).getByText("30 min short")).toBeDefined();
    expect(card.getAttribute("data-fit")).toBe("short");
  });

  it("says there is enough time when the gap covers the room's", async () => {
    renderSheet({ gap: gap({ minutes: 240, endMs: Date.parse("2026-09-19T20:00:00Z") }) });
    const card = await ruleCard();
    expect(within(card).getByText("Enough time")).toBeDefined();
    expect(card.getAttribute("data-fit")).toBe("enough");
  });

  it("checks only a gap between two confirmed functions, as the lane does", async () => {
    renderSheet({ gap: gap({ unchecked: "provisional" }) });
    const card = await ruleCard();
    expect(within(card).getByText("Checked once both functions are confirmed")).toBeDefined();
    expect(within(card).queryByText("30 min short")).toBeNull();
  });

  it.each([
    ["closure", "Not checked beside a closure of the room"],
    ["same_event", "Not checked between two days of one event"],
  ] as const)("says why a gap is not checked: %s", async (because, words) => {
    renderSheet({ gap: gap({ unchecked: because }) });
    const card = await ruleCard();
    expect(within(card).getByText(words)).toBeDefined();
    expect(within(card).queryByText(/once both functions are confirmed/u)).toBeNull();
  });

  it("says what the gap was when the board moved on under it, and nothing while it has not", () => {
    renderSheet({ gap: gap({ minutes: 60, startMs: Date.parse("2026-09-19T17:30:00Z") }), opened: gap() });
    expect(screen.getByText("1 h")).toBeDefined();
    // The hours and the minutes stay on one line, however narrow the sheet.
    expect(screen.getByText("Changed while this was open. It was 2 h 30.").textContent)
      .toBe("Changed while this was open. It was 2\u00a0h\u00a030.");
    cleanup();
    renderSheet();
    expect(screen.queryByText(/while this was open/u)).toBeNull();
  });

  it("shows no time and no verdict for two functions that no longer follow one another", async () => {
    renderSheet({ standing: "gone" });
    expect(screen.getByText("Chamber lunch and MacLeod wedding no longer follow one another in this room.")).toBeDefined();
    expect(screen.queryByText("2 h 30")).toBeNull();
    const card = await ruleCard();
    // What the room needs still stands, and can still be changed; no verdict.
    expect(within(card).getByText("3 h")).toBeDefined();
    expect(within(card).queryByText("30 min short")).toBeNull();
    expect(card.getAttribute("data-fit")).toBe("none");
  });

  it("says that the gap is the one last read while the Diary shows other dates", () => {
    renderSheet({ standing: "elsewhere" });
    expect(screen.getByText("2 h 30")).toBeDefined();
    expect(screen.getByText("The Diary is showing other dates now. This is the gap as it was last read.")).toBeDefined();
  });

  it("keeps a demo time with one press, and the board re-reads its gaps", async () => {
    mocks.list.mockResolvedValue(response([ALL]));
    const kept = { ...ALL, confirmedAt: "2026-09-26T21:00:00.000Z", updatedByName: "Elaine Gray", updatedAt: "2026-09-26T21:00:00.000Z" };
    mocks.update.mockResolvedValue(kept);
    const { onChanged } = renderSheet();
    const card = await ruleCard();
    expect(within(card).getByText("Not confirmed")).toBeDefined();
    expect(within(card).getByText("This time is for every room without its own.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Keep 1 h 30" }));
    await waitFor(() => { expect(within(card).getByText("Set by Elaine Gray, 26 Sep 2026")).toBeDefined(); });
    expect(mocks.update).toHaveBeenCalledWith(VENUE, ALL, 90);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Keep 1 h 30" })).toBeNull();
    expect(screen.getByText("All rooms, any event now needs 1 h 30.")).toBeDefined();
  });

  it("changes the time that applies in place, and gives focus back to Change", async () => {
    mocks.update.mockResolvedValue({ ...WEDDING, minutes: 150, updatedAt: "2026-09-26T21:00:00.000Z" });
    const { onChanged } = renderSheet();
    await ruleCard();
    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    const minutes = screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, wedding" });
    expect(minutes).toBe(document.activeElement);
    fireEvent.change(minutes, { target: { value: "150" } });
    expect(screen.getByText("2 h 30", { selector: ".diary-changeover-preview" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" })).toBe(document.activeElement); });
    expect(mocks.update).toHaveBeenCalledWith(VENUE, WEDDING, 150);
    expect(within(await ruleCard()).getByText("Enough time")).toBeDefined();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("refuses to save what is not a time", async () => {
    renderSheet();
    await ruleCard();
    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, wedding" }), { target: { value: "2000" } });
    expect(screen.getByText("Enter 0 to 1,440 minutes")).toBeDefined();
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  });

  it("shows a colleague's newer change rather than overwriting it", async () => {
    const current = { ...WEDDING, minutes: 200, updatedAt: "2026-09-26T20:59:00.000Z" };
    mocks.update.mockRejectedValue(new ApiError(409, "Someone changed this", "RULE_CHANGED", current));
    const { onChanged } = renderSheet();
    await ruleCard();
    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, wedding" }), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByText("Someone changed this a moment ago. It now says 3 h 20.")).textContent).toContain("3\u00a0h\u00a020.");
    expect(within(await ruleCard()).getByText("3 h 20")).toBeDefined();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  // The first save landed and its answer was lost. Saved again, the Diary
  // refuses it over that same time, which was put down to someone else.
  it("says a time saved again is what stands, when the first save had landed unheard", async () => {
    const stands = { ...WEDDING, minutes: 150, updatedAt: "2026-09-26T10:00:00.000Z" };
    mocks.update.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockRejectedValueOnce(new ApiError(409, "Someone changed this", "RULE_CHANGED", stands));
    const { onChanged } = renderSheet();
    await ruleCard();
    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, wedding" }), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/^The Diary did not say whether that time was saved\./u)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Grand Hall, wedding now needs 2 h 30.")).toBeDefined();
    expect(within(await ruleCard()).getByText("2 h 30")).toBeDefined();
    expect(screen.queryByText(/Someone changed this/u)).toBeNull();
    expect(screen.queryByText(/did not say/u)).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("still cannot say when the time saved again is answered before it was looked at", async () => {
    mocks.update.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    renderSheet();
    await ruleCard();
    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, wedding" }), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/^The Diary did not say whether that time was saved\./u);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => { expect(mocks.update).toHaveBeenCalledTimes(2); });
    expect(await screen.findByText("The Diary did not say whether that time was saved. Press the same button again to find out.")).toBeDefined();
    expect(screen.queryByText("The time could not be saved. Try again.")).toBeNull();
  });

  it("says a time answered that way the first time was not saved", async () => {
    mocks.update.mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    renderSheet();
    await ruleCard();
    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The time could not be saved. Try again.")).toBeDefined();
  });

  it("calls the person's own earlier time theirs, when another is saved after its answer was lost", async () => {
    const stands = { ...WEDDING, minutes: 150, updatedAt: "2026-09-26T10:00:00.000Z" };
    mocks.update.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockRejectedValueOnce(new ApiError(409, "Someone changed this", "RULE_CHANGED", stands));
    renderSheet();
    await ruleCard();
    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    const minutes = screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, wedding" });
    fireEvent.change(minutes, { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/^The Diary did not say whether that time was saved\./u);
    fireEvent.change(minutes, { target: { value: "180" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect((await screen.findByText(/^The time you saved before was stored/u)).textContent)
      .toBe("The time you saved before was stored: 2\u00a0h\u00a030. This one was not. Change it again if you need to.");
    expect(within(await ruleCard()).getByText("2 h 30")).toBeDefined();
    expect(screen.queryByText(/Someone changed this/u)).toBeNull();
  });

  const lost = (): ApiError => new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
  const save = (minutes: string): void => {
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, wedding" }), { target: { value: minutes } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  };

  it("still knows the time whose answer was lost when the next one was turned away unread", async () => {
    const stands = { ...WEDDING, minutes: 150, updatedAt: "2026-09-26T10:00:00.000Z" };
    mocks.update.mockRejectedValueOnce(lost())
      .mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"))
      .mockRejectedValueOnce(new ApiError(409, "Someone changed this", "RULE_CHANGED", stands));
    renderSheet();
    await ruleCard();
    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    for (const [minutes, sent] of [["150", 1], ["180", 2]] as const) {
      save(minutes);
      await waitFor(() => { expect(mocks.update).toHaveBeenCalledTimes(sent); });
      await waitFor(() => { expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false); });
      expect(screen.getByText(/^The Diary did not say whether that time was saved\./u)).toBeDefined();
    }
    save("200");
    expect((await screen.findByText(/^The time you saved before was stored/u)).textContent)
      .toBe("The time you saved before was stored: 2\u00a0h\u00a030. This one was not. Change it again if you need to.");
  });

  it("calls a colleague's time theirs once the person's own has been saved, though it equals one whose answer was lost", async () => {
    const own = { ...WEDDING, minutes: 180, updatedAt: "2026-09-26T10:00:00.000Z" };
    mocks.update.mockRejectedValueOnce(lost()).mockResolvedValueOnce(own)
      .mockRejectedValueOnce(new ApiError(409, "Someone changed this", "RULE_CHANGED", { ...own, minutes: 150, updatedAt: "2026-09-26T10:05:00.000Z" }));
    renderSheet();
    await ruleCard();
    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    save("150");
    await screen.findByText(/^The Diary did not say whether that time was saved\./u);
    save("180");
    fireEvent.click(await screen.findByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    save("200");
    expect((await screen.findByText(/^Someone changed this/u)).textContent)
      .toBe("Someone changed this a moment ago. It now says 2\u00a0h\u00a030.");
  });

  it("says the same of the room's own time, set again after its first answer was lost", async () => {
    mocks.list.mockResolvedValue(response([ALL]));
    const stands = rule("00000000-0000-4000-8000-00000000a009", HALL, null, 60);
    mocks.create.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockRejectedValueOnce(new ApiError(409, "Already set", "RULE_EXISTS", stands));
    renderSheet();
    fireEvent.click(await screen.findByRole("button", { name: "Set a time for Grand Hall" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" }), { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/^The Diary did not say whether that time was saved\./u);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Grand Hall, any event now needs 1 h.")).toBeDefined();
    expect(screen.queryByText(/already has its own time/u)).toBeNull();
  });

  it("gives the room its own time where only the every-room time applies", async () => {
    mocks.list.mockResolvedValue(response([ALL]));
    const own = rule("00000000-0000-4000-8000-00000000a004", HALL, null, 120, { confirmedAt: "2026-09-26T21:00:00.000Z", updatedByName: "Elaine Gray" });
    mocks.create.mockResolvedValue(own);
    renderSheet();
    await ruleCard();
    fireEvent.click(screen.getByRole("button", { name: "Set a time for Grand Hall" }));
    const minutes = screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" });
    expect((minutes as HTMLInputElement).value).toBe("90");
    fireEvent.change(minutes, { target: { value: "120" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const card = await ruleCard();
    await waitFor(() => { expect(within(card).getByText("Grand Hall, any event")).toBeDefined(); });
    expect(mocks.create).toHaveBeenCalledWith(VENUE, { spaceId: HALL, eventType: null, minutes: 120 });
    expect(within(card).getByText("2 h")).toBeDefined();
    expect(within(card).queryByText("This time is for every room without its own.")).toBeNull();
  });

  it("says a gap in a room with no time is not checked, and offers the room one", async () => {
    mocks.list.mockResolvedValue(response([]));
    renderSheet();
    const card = await ruleCard();
    expect(within(card).getByText("Grand Hall has no changeover time yet, so the Diary does not check this gap.")).toBeDefined();
    expect(card.getAttribute("data-fit")).toBe("none");
    fireEvent.click(screen.getByRole("button", { name: "Set a time for Grand Hall" }));
    const minutes = screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" });
    expect((minutes as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  });

  it("reads without changing for a role that does not set changeover times", async () => {
    renderSheet({ canEdit: false });
    await ruleCard();
    expect(screen.getByText("The venue's administrators set changeover times.")).toBeDefined();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Close"]);
    expect(screen.queryByRole("link", { name: "All changeover times" })).toBeNull();
  });

  it("links an administrator to every changeover time in Venue settings", async () => {
    renderSheet();
    await ruleCard();
    expect(screen.getByRole("link", { name: "All changeover times" }).getAttribute("href")).toBe("/dashboard?view=settings");
  });

  it("steps back one level with Escape: out of an edit, then the sheet", async () => {
    const { onClose } = renderSheet();
    await ruleCard();
    fireEvent.click(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" }));
    const minutes = screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, wedding" });
    fireEvent.keyDown(minutes, { key: "Escape" });
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => { expect(screen.getByRole("button", { name: "Change the time for Grand Hall, wedding" })).toBe(document.activeElement); });
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Changeover" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says when the times could not be read, and tries again", async () => {
    mocks.list.mockRejectedValueOnce(new Error("offline"));
    renderSheet();
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The changeover times could not be read.");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); await Promise.resolve(); });
    expect(within(await ruleCard()).getByText("3 h")).toBeDefined();
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });
});
