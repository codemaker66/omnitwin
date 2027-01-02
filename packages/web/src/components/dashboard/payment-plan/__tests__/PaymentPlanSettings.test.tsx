import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PAYMENT_PLAN_CHANGED, type PlanPart, type VenuePaymentPlan } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { MAY_STILL_STAND } from "../../billing-details/billing-details-form.js";
import { forgetAllDeskWords, forgetDeskWords, recallWords, unsavedWordsNamed } from "../../desk-words.js";
import { PaymentPlanSettings } from "../PaymentPlanSettings.js";

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock("../../../../api/payment-plan.js", async (importOriginal) => ({
  // What a refusal carries is read by the page's own reader.
  planFromRefusal: (await importOriginal<typeof import("../../../../api/payment-plan.js")>()).planFromRefusal,
  getPaymentPlan: api.get, savePaymentPlan: api.save,
}));

// ---------------------------------------------------------------------------
// When the venue's clients usually pay, in Venue settings (T-NNN): read first
// and opened by a press; what was typed is kept whatever becomes of the save;
// and the keyboard is never left nowhere. What a read makes of what was typed
// is held in payment-plan-form.test.ts.
// ---------------------------------------------------------------------------

const VENUE = "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f";
const CATHERINE: AuthUser = { id: "u1", email: "catherine@example.test", role: "manager", platformRole: "none", venueId: VENUE, name: "Catherine Tait" };
const rest: PlanPart = { share: { of: "rest" }, due: { on: "before_event", days: 14 } };
const deposit = (basisPoints: number): PlanPart => ({ share: { of: "percent", basisPoints }, due: { on: "acceptance" } });
const USUAL: PlanPart[] = [deposit(2_500), { share: { of: "percent", basisPoints: 5_000 }, due: { on: "before_event", days: 60 } }, rest];
const HALF: PlanPart[] = [deposit(5_000), rest];
const NOTHING: VenuePaymentPlan = { parts: null, revision: 0, updatedAt: null, updatedBy: null };
const plan = (parts: PlanPart[] | null = USUAL, revision = 1, updatedBy = "Catherine Tait"): VenuePaymentPlan => ({ parts, revision, updatedAt: "2026-10-27T14:05:00.000Z", updatedBy });
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");

const at = (id: string): HTMLInputElement => screen.getByTestId<HTMLInputElement>(id);
const type = (id: string, value: string): void => { fireEvent.change(at(id), { target: { value } }); };
/** With the keyboard, whose key ends the wait after the rows have moved. */
const pressed = (button: HTMLElement): void => { fireEvent.keyDown(button, { key: "Enter" }); fireEvent.click(button); };
const press = (name: string): void => { pressed(screen.getByRole("button", { name })); };
const save = (): void => { pressed(at("payment-plan-save")); };
const rows = (): readonly (string | null)[] => screen.getAllByRole("listitem").map((one) => one.getAttribute("aria-label"));
const standing = (): string => screen.getByTestId("payment-plan-standing").textContent ?? "";
const alerts = (): readonly (string | null)[] => screen.queryAllByRole("alert").map((one) => one.textContent);
const notices = (): readonly string[] => useToastStore.getState().toasts.map((toast) => toast.message);
const show = async (canEdit = true) => {
  const shown = render(<PaymentPlanSettings venueId={VENUE} canEdit={canEdit} />);
  await waitFor(() => { expect(screen.queryByText("Reading the usual payments…")).toBeNull(); });
  return shown;
};
const open = async (now = plan()) => {
  api.get.mockResolvedValueOnce(now);
  const shown = await show();
  press(now.parts === null ? "Set the usual payments" : "Change the usual payments");
  return shown;
};
/** Half on acceptance in place of the usual three, and Save. */
const saveHalf = (): void => {
  press("Remove second payment");
  type("pays-0-figure", "50");
  save();
};

beforeEach(() => {
  api.get.mockReset();
  api.save.mockReset();
  useAuthStore.getState().setUser(CATHERINE);
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  useToastStore.setState({ toasts: [] });
  useAuthStore.getState().setUser(null);
});

describe("when the venue's clients usually pay, read", () => {
  it("is said in words to whoever writes quotes, with who sets it and nothing to press", async () => {
    api.get.mockResolvedValue(plan());
    await show(false);
    expect(screen.getAllByRole("listitem").map((one) => one.textContent)).toEqual([
      "Deposit: 25%, on acceptance", "Second payment: 50%, 60 days before the event", "Balance: the rest, 14 days before the event"]);
    expect(standing()).toContain("For a quote of £1,000.00: £250.00, £500.00 and £250.00.");
    expect(standing()).toContain("Last saved by Catherine Tait, Tue 27 Oct, 14:05.");
    expect(screen.getByText("The venue’s administrators and managers set these.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(recallWords("u1", "plan", VENUE)).toBeNull();
  });

  it("says that nothing is set, that it was set to none, and that it could not be read, which a press asks again", async () => {
    api.get.mockRejectedValueOnce(new ApiError(404, "", "NOT_FOUND"));
    await show();
    expect(alerts()).toEqual(["The usual payments could not be read. Venviewer is being updated and cannot do this just yet. Try again in a few minutes."]);
    api.get.mockRejectedValueOnce(LOST);
    press("Try again");
    await waitFor(() => { expect(alerts()).toEqual(["The usual payments could not be read."]); });
    api.get.mockResolvedValueOnce(NOTHING);
    press("Try again");
    expect(document.activeElement?.textContent).toBe("When clients pay");
    await waitFor(() => { expect(standing()).toBe("Nothing is set. A first version starts without payments."); });
    cleanup();
    forgetAllDeskWords();
    api.get.mockResolvedValueOnce(plan(null));
    await show();
    expect(standing()).toBe("A first version starts without payments.Last saved by Catherine Tait, Tue 27 Oct, 14:05.");
  });
});

describe("when the venue's clients usually pay, set", () => {
  it("is kept once, whole, by one press, and then read", async () => {
    await open(NOTHING);
    expect(document.activeElement).toBe(at("pays-0-figure"));
    type("pays-0-figure", "25");
    press("Add a payment");
    type("pays-1-figure", "50");
    type("pays-1-days", "60");
    type("pays-2-days", "14");
    expect(screen.getByTestId("payment-plan-example").textContent).toBe("For a quote of £1,000.00: £250.00, £500.00 and £250.00.");
    // A date is one booking's own.
    expect([...at("pays-1-when").querySelectorAll("option")].map((one) => one.value)).toEqual(["before", "day", "after"]);
    api.save.mockResolvedValue(plan());
    save();
    save();
    await waitFor(() => { expect(screen.getByRole("button", { name: "Change the usual payments" })).toBe(document.activeElement); });
    expect(api.save).toHaveBeenCalledExactlyOnceWith(VENUE, { parts: USUAL, revision: 0 });
    expect(notices()).toEqual(["The usual payments are saved"]);
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("asks for each thing that is missing under its row, and says what cannot be, before anything is sent", async () => {
    await open(NOTHING);
    fireEvent.blur(at("pays-0-figure"));
    expect(alerts()).toEqual([]);
    save();
    expect(alerts()).toEqual(["Give a percentage or an amount.", "Give the number of days."]);
    expect(document.activeElement).toBe(at("pays-0-figure"));
    type("pays-0-figure", "50");
    press("Add a payment");
    type("pays-1-figure", "50");
    type("pays-1-days", "60");
    type("pays-2-days", "14");
    save();
    expect(alerts()).toEqual(["These payments already come to 100%, so nothing is left for the last one."]);
    expect(document.activeElement).toBe(at("pays-1-figure"));
    expect(api.save).not.toHaveBeenCalled();
  });

  it.each([
    ["0%", "percent", "0", "This payment comes to nothing."],
    ["£0", "amount", "0", "This payment comes to nothing."],
    ["£2,000,000", "amount", "2000000", "The most that can be entered is £1,000,000."],
  ])("says at the figure what no payment can be, and sends nothing: %s", async (_what, unit, figure, words) => {
    await open(NOTHING);
    type("pays-0-unit", unit);
    type("pays-0-figure", figure);
    type("pays-1-days", "14");
    save();
    expect(api.save).not.toHaveBeenCalled();
    expect(alerts()).toEqual([words]);
    expect(document.activeElement).toBe(at("pays-0-figure"));
    expect(screen.getByTestId("payment-plan-example").textContent).toBe("");
  });

  it("can be set to none, and back, with the keyboard on what comes next", async () => {
    await open();
    press("Start without payments");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Set the usual payments" }));
    press("Set the usual payments");
    expect(rows()).toEqual(["Deposit", "Balance"]);
    expect(document.activeElement).toBe(at("pays-0-figure"));
    press("Start without payments");
    api.save.mockResolvedValue(plan(null, 2));
    save();
    await waitFor(() => { expect(standing()).toContain("A first version starts without payments."); });
    expect(api.save).toHaveBeenCalledExactlyOnceWith(VENUE, { parts: null, revision: 1 });
  });

  it("sends nothing where nothing was changed", async () => {
    await open();
    expect(at("payment-plan-save").getAttribute("aria-disabled")).toBe("true");
    save();
    expect(api.save).not.toHaveBeenCalled();
  });

  it("does not take the second tap of a finger for a press on what has just come under it", async () => {
    api.get.mockResolvedValueOnce(plan());
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Change the usual payments" }));
    fireEvent.click(screen.getByRole("button", { name: "Start without payments" }));
    expect(rows()).toHaveLength(3);
    press("Cancel");
    fireEvent.click(screen.getByRole("button", { name: "Change the usual payments" }));
    expect(screen.queryByTestId("payment-plan-save")).toBeNull();
  });
});

describe("what was typed and not saved", () => {
  it("stays when Escape closes the form, is named at Sign Out, and is let go by Cancel", async () => {
    const shown = await open();
    type("pays-0-figure", "30");
    fireEvent.keyDown(at("pays-0-figure"), { key: "Escape" });
    expect(screen.getByText("Your changes are still here, not saved yet.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Go on with the changes" }));
    expect(unsavedWordsNamed("u1")).toEqual(["the venue's usual payments"]);
    shown.unmount();
    api.get.mockResolvedValueOnce(plan());
    await show();
    press("Go on with the changes");
    expect(at("pays-0-figure").value).toBe("30");
    press("Cancel");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change the usual payments" }));
    expect([unsavedWordsNamed("u1"), standing().includes("25%")]).toEqual([[], true]);
  });

  it("is one of two whole lists where a colleague saved another meanwhile, and nothing goes until one is chosen", async () => {
    await open();
    api.save.mockRejectedValueOnce(new ApiError(409, "Changed", PAYMENT_PLAN_CHANGED, plan(null, 2, "Ada Fraser")));
    saveHalf();
    const question = await screen.findByTestId("saved-or-yours");
    expect(document.activeElement).toBe(question);
    expect(question.textContent).toContain("so yours are not saved. Choose which are to stand.");
    expect([...question.querySelectorAll("dd")].map((one) => one.textContent)).toEqual([
      "A first version starts without payments.", "Deposit: 50%, on acceptance\nBalance: the rest, 14 days before the event"]);
    save();
    expect(api.save).toHaveBeenCalledTimes(1);
    press("Keep mine: When clients pay");
    expect(document.activeElement).toBe(at("payment-plan-save"));
    api.save.mockResolvedValue(plan(HALF, 3));
    save();
    await waitFor(() => { expect(api.save.mock.calls[1]?.[1]).toEqual({ parts: HALF, revision: 2 }); });
  });

  it("gives way to the colleague's when that is chosen", async () => {
    await open();
    api.save.mockRejectedValueOnce(new ApiError(409, "Changed", PAYMENT_PLAN_CHANGED, plan(null, 2, "Ada Fraser")));
    saveHalf();
    await screen.findByTestId("saved-or-yours");
    press("Use what is saved: When clients pay");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Set the usual payments" }));
    expect(standing()).toContain("Last saved by Ada Fraser");
  });
});

describe("none, said at a venue where nothing is set", () => {
  const NONE_TWICE = { parts: null, revision: 0 };
  const sayNone = async (): Promise<void> => {
    await open(NOTHING);
    press("Start without payments");
    save();
  };

  it("is one of two answers where a colleague saved payments meanwhile", async () => {
    api.save.mockRejectedValueOnce(new ApiError(409, "Changed", PAYMENT_PLAN_CHANGED, plan(HALF, 1, "Ada Fraser")));
    await sayNone();
    const question = await screen.findByTestId("saved-or-yours");
    expect(question.textContent).toContain("so yours are not saved. Choose which are to stand.");
    expect([...question.querySelectorAll("dd")].map((one) => one.textContent)).toEqual([
      "Deposit: 50%, on acceptance\nBalance: the rest, 14 days before the event", "A first version starts without payments."]);
    press("Keep mine: When clients pay");
    api.save.mockResolvedValue(plan(null, 2));
    save();
    await waitFor(() => { expect(notices()).toEqual(["The usual payments are saved"]); });
    expect(api.save.mock.calls.map(([, sent]): unknown => sent)).toEqual([NONE_TWICE, { parts: null, revision: 1 }]);
  });

  it("is said not to be there when no answer came and it is not, and stays to be sent again", async () => {
    api.save.mockRejectedValueOnce(LOST);
    api.get.mockResolvedValueOnce(NOTHING);
    await sayNone();
    await waitFor(() => { expect(alerts()).toEqual([expect.stringContaining("do not have it")]); });
    // Closed and opened again, it is still what was said, and not two empty rows.
    fireEvent.keyDown(at("payment-plan-save"), { key: "Escape" });
    expect(screen.getByText("Your changes are still here, not saved yet.")).toBeTruthy();
    expect(unsavedWordsNamed("u1")).toEqual(["the venue's usual payments"]);
    press("Go on with the changes");
    expect(screen.queryAllByRole("listitem")).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Set the usual payments" }));
    api.save.mockResolvedValue(plan(null, 1));
    save();
    await waitFor(() => { expect(notices()).toEqual(["The usual payments are saved"]); });
    expect(api.save.mock.calls.map(([, sent]): unknown => sent)).toEqual([NONE_TWICE, NONE_TWICE]);
  });

  it("is not taken for the colleague's payments that stand there when no answer came", async () => {
    api.save.mockRejectedValueOnce(LOST);
    await open(NOTHING);
    press("Start without payments");
    api.get.mockResolvedValueOnce(plan(HALF, 1, "Ada Fraser"));
    save();
    const question = await screen.findByTestId("saved-or-yours");
    expect(question.textContent).toContain("Nobody can tell whether yours stood in between. Choose which are to stand.");
    expect(question.querySelectorAll("dd")[1]?.textContent).toBe("A first version starts without payments.");
  });
});

describe("a save that does not go through", () => {
  it.each([
    ["the sign-in has expired", new ApiError(401, "", "UNAUTHORIZED"), "Sign in again in another tab"],
    ["the right was taken away", new ApiError(403, "", "FORBIDDEN"), "administrators and managers set these payments"],
    ["too much was asked", new ApiError(429, "", "RATE_LIMITED"), "Wait a minute"],
    ["the API is older than the page", new ApiError(404, "", "NOT_FOUND"), "Try again in a few minutes"],
    ["it could not be taken", new ApiError(400, "", "VALIDATION_ERROR"), "could not take these payments"],
  ])("says so where the press was, with the rows kept: %s", async (_what, error, words) => {
    await open();
    api.save.mockRejectedValueOnce(error);
    saveHalf();
    expect((await screen.findByRole("alert")).textContent).toContain(words);
    expect(at("pays-0-figure").value).toBe("50");
    type("pays-0-figure", "51");
    expect(alerts()).toEqual([]);
  });

  it("is looked for when no answer came, and called saved when it is there", async () => {
    await open();
    api.get.mockResolvedValue(plan(HALF, 2));
    api.save.mockRejectedValueOnce(LOST);
    saveHalf();
    await waitFor(() => { expect(notices()).toEqual(["The usual payments are saved"]); });
    expect(standing()).toContain("Deposit: 50%");
  });

  it("is said not to be there when it is not, to be known to nobody when that cannot be read, and may still stand once let go", async () => {
    await open();
    api.get.mockResolvedValueOnce(plan());
    api.save.mockRejectedValueOnce(LOST);
    saveHalf();
    expect((await screen.findByRole("alert")).textContent).toContain("do not have it");
    api.get.mockRejectedValueOnce(LOST);
    api.save.mockRejectedValueOnce(LOST);
    save();
    await waitFor(() => { expect(alerts()[0]).toContain("nobody can tell whether it was saved"); });
    api.get.mockResolvedValueOnce(plan());
    press("Cancel");
    expect(await screen.findByText(MAY_STILL_STAND)).toBeTruthy();
    expect(standing()).toContain("Deposit: 25%");
  });

  it("is told in a notice that stays when the person has gone to another desk", async () => {
    const shown = await open();
    let refuse: (error: unknown) => void = () => undefined;
    api.save.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    saveHalf();
    expect(at("payment-plan-save").textContent).toBe("Saving the usual payments…");
    expect([at("pays-0-figure").disabled, at("pays-add").disabled]).toEqual([true, true]);
    shown.unmount();
    await act(async () => { refuse(new ApiError(429, "", "RATE_LIMITED")); await Promise.resolve(); });
    expect(notices()).toEqual([expect.stringContaining("The usual payments: Too much was asked")]);
    expect(recallWords("u1", "plan", VENUE)).toMatchObject({ sending: false, open: true });
  });

  it("changes nothing that was begun afresh after Sign Out while it was on its way", async () => {
    await open();
    let answer: (now: VenuePaymentPlan) => void = () => undefined;
    api.save.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    saveHalf();
    act(() => { forgetDeskWords("u1"); });
    press("Change the usual payments");
    type("pays-0-figure", "40");
    await act(async () => { answer(plan(HALF, 2)); await Promise.resolve(); });
    expect(at("pays-0-figure").value).toBe("40");
  });
});
