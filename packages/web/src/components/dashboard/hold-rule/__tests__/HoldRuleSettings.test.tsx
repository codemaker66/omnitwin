import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOLD_RULE_CHANGED, type HoldRule, type HoldRuleStanding } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { HoldRuleSettings } from "../HoldRuleSettings.js";

// ---------------------------------------------------------------------------
// The venue's rule for a new hold, in Venue settings (T-NNN): no number of ours
// stands in it, what a hold placed today would say is read before it is saved,
// every mistake is said where it was made, and a colleague's newer rule is
// never written over unseen.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({ mocks: { get: vi.fn(), save: vi.fn() } }));
vi.mock("../../../../api/hold-rule.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/hold-rule.js")>(),
  getHoldRule: mocks.get,
  saveHoldRule: mocks.save,
}));

const VENUE = "00000000-0000-4000-8000-000000000100";
const RULE: HoldRule = { decideDays: 14, decideTime: "12:00", nextStep: "Ring to ask how they are getting on", nextStepDaysBefore: 2, fridayBefore: true };
const NONE: HoldRuleStanding = { rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" };
const standing = (rule: HoldRule | null, revision: number, changedBy = "Moira Brown"): HoldRuleStanding =>
  ({ rule, revision, changedBy, changedAt: "2026-12-12T09:30:00.000Z", timeZone: "Europe/London" });

const button = (name: string): HTMLElement => screen.getByRole("button", { name });
const box = (name: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(name);
const DAYS = "Days the client has to decide";
const TIME = "Time of day it ends";
const STEP = "What is done next";
const BEFORE = "Days before the decision that it is due";
const FRIDAY = "Move a date on a Saturday or a Sunday to the Friday before";
const type = (name: string, value: string): void => { fireEvent.change(box(name), { target: { value } }); };
function fillIn(): void {
  type(DAYS, "14");
  type(TIME, "12:00");
  type(STEP, "Ring to ask how they are getting on");
  type(BEFORE, "2");
  fireEvent.click(box(FRIDAY));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T10:00:00.000Z") });
  mocks.get.mockResolvedValue(NONE);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe("HoldRuleSettings", () => {
  it("holds nothing of ours for a venue that has set nothing, and says what a hold placed today would get before it is saved", async () => {
    mocks.save.mockResolvedValue(standing(RULE, 1));
    render(<HoldRuleSettings venueId={VENUE} canSet />);
    expect(await screen.findByText("No rule is set. Whoever places a hold fills in its decision date and next action.")).toBeDefined();
    fireEvent.click(button("Set a rule"));
    for (const name of [DAYS, TIME, STEP, BEFORE]) {
      expect([name, box(name).value, box(name).placeholder]).toEqual([name, "", ""]);
      // The example stands beside the field, and is read out with it.
      expect(document.getElementById(box(name).getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/^For example: /u);
    }
    expect(box(FRIDAY).checked).toBe(false);
    expect(document.activeElement).toBe(box(DAYS));

    fillIn();
    expect(screen.getByText("A hold placed today: decide by Friday 15 January, 12:00. Next: Ring to ask how they are getting on, by Wednesday 13 January.")).toBeDefined();
    type(DAYS, "7");
    expect(screen.getByText(/^A hold placed today: decide by Friday 8 January, 12:00\. .+ by Wednesday 6 January\.$/u)).toBeDefined();
    type(DAYS, "14");
    expect(mocks.save).not.toHaveBeenCalled();

    fireEvent.click(button("Save the rule"));
    expect(mocks.save).toHaveBeenCalledWith(VENUE, { rule: RULE, seen: 0 });
    expect(await screen.findByText(/^A client has 14 days to decide, until 12:00 on the last\./u)).toBeDefined();
    expect(screen.getByText("Set by Moira Brown, 12 Dec 2026")).toBeDefined();
    expect(document.activeElement).toBe(button("Change the rule"));
  });

  it("sends nothing with a mistake in it, says each one at its field, and goes to the first", async () => {
    render(<HoldRuleSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: "Set a rule" }));
    fillIn();
    type(STEP, " ");
    type(BEFORE, "14");
    // Nothing is called wrong while it is being typed.
    expect(box(BEFORE).getAttribute("aria-invalid")).toBe("false");
    fireEvent.click(button("Save the rule"));
    expect(mocks.save).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box(STEP));
    const readOut = (name: string): string => (box(name).getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");
    expect(readOut(STEP)).toMatch(/ Write what is done next\.$/u);
    expect(readOut(BEFORE)).toMatch(/ The next step comes after the day the hold is placed, so write fewer than 14 days\.$/u);
    expect([DAYS, TIME, STEP, BEFORE].map((name) => box(name).getAttribute("aria-invalid"))).toEqual(["false", "false", "true", "true"]);

    type(STEP, "Ring them");
    type(BEFORE, "2");
    expect(screen.queryByText("Write what is done next.")).toBeNull();
    mocks.save.mockResolvedValue(standing({ ...RULE, nextStep: "Ring them" }, 1));
    fireEvent.click(button("Save the rule"));
    await waitFor(() => { expect(mocks.save).toHaveBeenCalledWith(VENUE, { rule: { ...RULE, nextStep: "Ring them" }, seen: 0 }); });
  });

  it("shows a colleague's newer rule, keeps what was typed, and saves it over that one only when asked again", async () => {
    const theirs = standing({ ...RULE, decideDays: 21 }, 2, "Ross Grant");
    mocks.save.mockRejectedValueOnce(new ApiError(409, "The rule has changed", HOLD_RULE_CHANGED, theirs)).mockResolvedValueOnce(standing(RULE, 3));
    render(<HoldRuleSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: "Set a rule" }));
    fillIn();
    fireEvent.click(button("Save the rule"));
    expect((await screen.findByRole("status")).textContent).toMatch(/^Somebody changed the rule since you opened it\./u);
    expect(screen.getByText(/^A client has 21 days to decide/u)).toBeDefined();
    expect(screen.getByText("Set by Ross Grant, 12 Dec 2026")).toBeDefined();
    expect(box(DAYS).value).toBe("14");
    fireEvent.click(button("Save the rule"));
    expect(mocks.save).toHaveBeenLastCalledWith(VENUE, { rule: RULE, seen: 2 });
    await waitFor(() => { expect(screen.queryByLabelText(DAYS)).toBeNull(); });
  });

  it("reads the rule again when no answer comes, and says only what that shows", async () => {
    mocks.save.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<HoldRuleSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: "Set a rule" }));
    fillIn();
    mocks.get.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(button("Save the rule"));
    expect((await screen.findByRole("status")).textContent).toMatch(/^Nobody can tell yet whether that was saved/u);
    fireEvent.click(button("Save the rule"));
    await waitFor(() => { expect(screen.getByRole("status").textContent).toMatch(/^That was not saved, and the rule is as it was\./u); });
    expect(box(STEP).value).toBe("Ring to ask how they are getting on");
    // It had been saved after all.
    mocks.get.mockResolvedValueOnce(standing(RULE, 1));
    fireEvent.click(button("Save the rule"));
    expect(await screen.findByRole("button", { name: "Change the rule" })).toBeDefined();
  });

  it("is turned off with a press of its own, after saying what that does", async () => {
    mocks.get.mockResolvedValue(standing(RULE, 3));
    mocks.save.mockResolvedValue(standing(null, 4));
    render(<HoldRuleSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn the rule off" }));
    const panel = screen.getByRole("group", { name: "Turn the rule off?" });
    expect(panel.textContent).toContain("From now on, whoever places a hold fills in its decision date and next action. Holds already placed keep what they say.");
    fireEvent.click(within(panel).getByRole("button", { name: "Turn the rule off" }));
    expect(mocks.save).toHaveBeenCalledWith(VENUE, { rule: null, seen: 3 });
    expect(await screen.findByText("Turned off by Moira Brown, 12 Dec 2026")).toBeDefined();
  });

  it("shows the rule, and nothing to press, to somebody who does not set it", async () => {
    mocks.get.mockResolvedValue(standing(RULE, 1));
    render(<HoldRuleSettings venueId={VENUE} canSet={false} />);
    expect(await screen.findByText("The venue’s administrators and managers set this rule.")).toBeDefined();
    expect(screen.getByText(/^A client has 14 days to decide/u)).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is brought into view for whoever followed the Diary's link to it, once it is there", async () => {
    const seen = vi.fn();
    vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) => { draw(0); return 1; });
    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    Element.prototype.scrollIntoView = function scrolled(this: Element) { seen(this.id); };
    window.history.replaceState(null, "", "/dashboard?view=settings#holds");
    let answer: (value: HoldRuleStanding) => void = () => undefined;
    mocks.get.mockReturnValueOnce(new Promise<HoldRuleStanding>((resolve) => { answer = resolve; }));
    render(<HoldRuleSettings venueId={VENUE} canSet />);
    expect(seen).not.toHaveBeenCalled();
    await act(async () => { answer(NONE); await Promise.resolve(); });
    expect(seen.mock.calls).toEqual([["holds"]]);
    vi.unstubAllGlobals();
  });
});
