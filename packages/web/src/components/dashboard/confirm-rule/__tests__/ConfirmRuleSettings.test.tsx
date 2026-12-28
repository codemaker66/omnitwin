import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIRM_RULE_CHANGED, type ConfirmRule, type ConfirmRuleStanding } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { ConfirmRuleSettings } from "../ConfirmRuleSettings.js";

// ---------------------------------------------------------------------------
// The venue's rule for confirming a booking, in Venue settings (T-1116): what it
// will do is read before it is saved, turning it off is a press of its own, a
// colleague's newer rule is never written over unseen, and nothing is claimed
// of a save whose answer never came.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({ mocks: { get: vi.fn(), save: vi.fn() } }));
vi.mock("../../../../api/confirm-rule.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/confirm-rule.js")>(),
  getConfirmRule: mocks.get,
  saveConfirmRule: mocks.save,
}));

const VENUE = "00000000-0000-4000-8000-000000000100";
const ACCEPTED_AND_PAID: ConfirmRule = { needsAccepted: true, needsSigned: false, needsDeposit: true, allowsException: false };
const NONE: ConfirmRuleStanding = { rule: null, revision: 0, changedBy: null, changedAt: null };
const standing = (rule: ConfirmRule | null, revision: number, changedBy = "Moira Brown"): ConfirmRuleStanding =>
  ({ rule, revision, changedBy, changedAt: "2026-12-12T09:30:00.000Z" });

const button = (name: string): HTMLElement => screen.getByRole("button", { name });
const choice = (name: string): HTMLInputElement => screen.getByRole<HTMLInputElement>("checkbox", { name });
const ACCEPTED = "The client has accepted the proposal";
const SIGNED = "The client has signed the agreement";
const DEPOSIT = "The deposit is received, by card or written down";
const EXCEPTION = "A booking may still be confirmed, for a written reason";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(NONE);
});
afterEach(() => { cleanup(); });

describe("ConfirmRuleSettings", () => {
  it("chooses nothing for a venue that has set nothing, and says what a choice will do before it is saved", async () => {
    mocks.save.mockResolvedValue(standing(ACCEPTED_AND_PAID, 1));
    render(<ConfirmRuleSettings venueId={VENUE} canSet />);
    expect(await screen.findByText("No rule is set. A booking can be confirmed whatever is on record for it.")).toBeDefined();
    fireEvent.click(button("Set a rule: Confirming a booking"));
    for (const name of [ACCEPTED, SIGNED, DEPOSIT, EXCEPTION]) expect(choice(name).checked).toBe(false);
    expect(document.activeElement).toBe(choice(ACCEPTED));
    expect(screen.getByText("Choose at least one thing the rule asks for.")).toBeDefined();
    expect(button("Save the rule: Confirming a booking")).toHaveProperty("disabled", true);

    fireEvent.click(choice(ACCEPTED));
    fireEvent.click(choice(DEPOSIT));
    expect(screen.getByText("From now on, a booking can be confirmed once its proposal is accepted and its deposit is received; nobody can confirm one without that.")).toBeDefined();
    fireEvent.click(choice(EXCEPTION));
    expect(screen.getByText(/has to write down why, and the reason is kept\.$/u)).toBeDefined();
    fireEvent.click(choice(EXCEPTION));
    expect(mocks.save).not.toHaveBeenCalled();

    fireEvent.click(button("Save the rule: Confirming a booking"));
    expect(mocks.save).toHaveBeenCalledWith(VENUE, { rule: ACCEPTED_AND_PAID, seen: 0 });
    expect(await screen.findByText("A booking can be confirmed once its proposal is accepted and its deposit is received. None can be confirmed without that.")).toBeDefined();
    expect(screen.getByText("Set by Moira Brown, 12 Dec 2026")).toBeDefined();
    expect(document.activeElement).toBe(button("Change the rule: Confirming a booking"));
  });

  it("turns it off with a press of its own, after saying what that does", async () => {
    mocks.get.mockResolvedValue(standing(ACCEPTED_AND_PAID, 3));
    mocks.save.mockResolvedValue(standing(null, 4));
    render(<ConfirmRuleSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn the rule off: Confirming a booking" }));
    const panel = screen.getByRole("group", { name: "Turn the rule off?" });
    expect(panel.textContent).toContain("From now on, a booking can be confirmed whatever is on record for it, and none is called ready.");
    fireEvent.click(within(panel).getByRole("button", { name: "Keep the rule" }));
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(button("Turn the rule off: Confirming a booking"));
    fireEvent.click(within(screen.getByRole("group", { name: "Turn the rule off?" })).getByRole("button", { name: "Turn the rule off: Confirming a booking" }));
    expect(mocks.save).toHaveBeenCalledWith(VENUE, { rule: null, seen: 3 });
    expect(await screen.findByText("Turned off by Moira Brown, 12 Dec 2026")).toBeDefined();
  });

  it("shows a colleague's newer rule, keeps the choice, and saves it over that one only when asked again", async () => {
    const theirs = standing({ ...ACCEPTED_AND_PAID, needsSigned: true }, 2, "Ross Grant");
    mocks.save.mockRejectedValueOnce(new ApiError(409, "The rule has changed", CONFIRM_RULE_CHANGED, theirs)).mockResolvedValueOnce(standing(ACCEPTED_AND_PAID, 3));
    render(<ConfirmRuleSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: "Set a rule: Confirming a booking" }));
    fireEvent.click(choice(ACCEPTED));
    fireEvent.click(choice(DEPOSIT));
    fireEvent.click(button("Save the rule: Confirming a booking"));
    expect((await screen.findByRole("status")).textContent).toMatch(/^Somebody changed the rule since you opened it\./u);
    expect(screen.getByText("Set by Ross Grant, 12 Dec 2026")).toBeDefined();
    expect([choice(ACCEPTED).checked, choice(SIGNED).checked, choice(DEPOSIT).checked]).toEqual([true, false, true]);
    fireEvent.click(button("Save the rule: Confirming a booking"));
    expect(mocks.save).toHaveBeenLastCalledWith(VENUE, { rule: ACCEPTED_AND_PAID, seen: 2 });
    await waitFor(() => { expect(screen.queryByRole("checkbox")).toBeNull(); });
  });

  it("reads the rule again when no answer comes, and says only what that shows", async () => {
    mocks.save.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ConfirmRuleSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: "Set a rule: Confirming a booking" }));
    fireEvent.click(choice(ACCEPTED));
    fireEvent.click(choice(DEPOSIT));

    mocks.get.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(button("Save the rule: Confirming a booking"));
    expect((await screen.findByRole("status")).textContent).toMatch(/^Nobody can tell yet whether that was saved/u);

    fireEvent.click(button("Save the rule: Confirming a booking"));
    await waitFor(() => { expect(screen.getByRole("status").textContent).toMatch(/^That was not saved, and the rule is as it was\./u); });

    // It had been saved after all.
    mocks.get.mockResolvedValueOnce(standing(ACCEPTED_AND_PAID, 1));
    fireEvent.click(button("Save the rule: Confirming a booking"));
    expect(await screen.findByRole("button", { name: "Change the rule: Confirming a booking" })).toBeDefined();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says who sets the rule to somebody who does not, and to one refused", async () => {
    mocks.get.mockResolvedValue(standing(ACCEPTED_AND_PAID, 1));
    const { unmount } = render(<ConfirmRuleSettings venueId={VENUE} canSet={false} />);
    expect(await screen.findByText("The venue’s administrators and managers set this rule.")).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    mocks.save.mockRejectedValue(new ApiError(403, "Forbidden", "FORBIDDEN"));
    render(<ConfirmRuleSettings venueId={VENUE} canSet />);
    fireEvent.click(await screen.findByRole("button", { name: "Change the rule: Confirming a booking" }));
    fireEvent.click(button("Save the rule: Confirming a booking"));
    expect((await screen.findByRole("status")).textContent).toBe("The venue’s administrators and managers set this rule. Nothing has changed.");
  });

  it("says that the rule could not be loaded, and never shows one venue's under another's name", async () => {
    mocks.get.mockRejectedValueOnce(new ApiError(500, "no", "INTERNAL"));
    const { rerender } = render(<ConfirmRuleSettings venueId={VENUE} canSet />);
    expect((await screen.findByRole("alert")).textContent).toBe("The rule could not be loaded.");
    mocks.get.mockResolvedValueOnce(standing(ACCEPTED_AND_PAID, 1));
    fireEvent.click(button("Try again"));
    await screen.findByText("Set by Moira Brown, 12 Dec 2026");
    let answer: (value: ConfirmRuleStanding) => void = () => undefined;
    mocks.get.mockReturnValueOnce(new Promise<ConfirmRuleStanding>((resolve) => { answer = resolve; }));
    rerender(<ConfirmRuleSettings venueId="00000000-0000-4000-8000-000000000200" canSet />);
    expect(screen.queryByTestId("confirm-rule-standing")).toBeNull();
    await act(async () => { answer(NONE); await Promise.resolve(); });
    expect(screen.getByTestId("confirm-rule-standing").textContent).toBe("No rule is set. A booking can be confirmed whatever is on record for it.");
  });
});
