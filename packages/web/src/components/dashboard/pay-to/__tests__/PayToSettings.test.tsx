import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Link, MemoryRouter } from "react-router-dom";
import { PAY_TO_CHANGED, type ClientPayTo, type EarlierPayTo, type VenuePayTo } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { IN_SIGHT_EVERY_MS, NOBODY_THERE_MS, READ_AGAIN_LIMIT_MS } from "../../../../hooks/use-read-on-return.js";
import { PRESS_SETTLES_MS } from "../../../../lib/press-settles.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { MAY_STILL_STAND } from "../../billing-details/billing-details-form.js";
import { forgetAllDeskWords, recallWords, unsavedWordsNamed } from "../../desk-words.js";
import { PayToSettings } from "../PayToSettings.js";
import { CHANGED_SINCE_BEGUN, FOLLOWED_NOT_READ, FOLLOWED_THE_SAME, NOT_KNOWN, NOT_THERE, NUMBERS_NOT_FILLED_IN, NUMBERS_NOT_KEPT, WENT_THROUGH, WENT_THROUGH_TYPED_ON } from "../pay-to-form.js";

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), earlier: vi.fn(), billing: vi.fn() }));
vi.mock("../../../../api/pay-to.js", async (importOriginal) => ({
  // What a refusal carries is read by the page's own reader.
  payToFromRefusal: (await importOriginal<typeof import("../../../../api/pay-to.js")>()).payToFromRefusal,
  getPayTo: api.get, savePayTo: api.save, getEarlierPayTo: api.earlier,
}));
vi.mock("../../../../api/billing-details.js", () => ({ getBillingDetails: api.billing }));

// ---------------------------------------------------------------------------
// Where the venue's clients pay, in Venue settings (T-NNN): nothing is saved
// before the question with the whole of it was answered, and never by a second
// tap; the page says of a save only what it knows; and the two numbers as typed
// are nowhere but in the form.
// ---------------------------------------------------------------------------

const VENUE = "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f";
const ADA: AuthUser = { id: "u1", email: "ada@example.test", role: "admin", platformRole: "none", venueId: VENUE, name: "Ada Fraser" };
const RIVERBANK: ClientPayTo = { accountName: "Riverbank Rooms Ltd", sortCode: "123456", accountNumber: "12345678" };
const OTHER: ClientPayTo = { accountName: "Riverbank Events Ltd", sortCode: "654321", accountNumber: "87654321" };
const NOTHING: VenuePayTo = { payTo: null, revision: 0, updatedAt: null, updatedBy: null, testVenue: false };
const stands = (payTo: ClientPayTo | null = RIVERBANK, revision = 1, updatedBy = "Ada Fraser"): VenuePayTo => ({ payTo, revision, updatedAt: "2026-10-27T14:05:00.000Z", updatedBy, testVenue: false });
/** What somebody else has done meanwhile is there to be read. */
const THEIRS = stands(OTHER, 2, "Moira Bell");
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const WHOLE = "12-34-56, 12345678, Riverbank Rooms Ltd";

/** By how much the clock has run on since the case began. */
let later = 0;
const settles = (): void => { later += PRESS_SETTLES_MS; };
const field = (name: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(name);
const type = (name: string, value: string): void => { fireEvent.change(field(name), { target: { value } }); };
const button = (name: string): HTMLElement => screen.getByRole("button", { name });
const press = (name: string): void => { fireEvent.click(button(name)); };
/** What is seen: the digits as they are spoken are beside them, for who hears the page. */
const seen = (place: HTMLElement): string => {
  const copy = place.cloneNode(true) as HTMLElement;
  for (const spoken of copy.querySelectorAll(".vv-sr-only")) spoken.remove();
  return copy.textContent ?? "";
};
const question = (): string => seen(screen.getByTestId("pay-to-question"));
const standing = (): string => seen(screen.getByTestId("pay-to-standing"));
const alerts = (): readonly (string | null)[] => screen.queryAllByRole("alert").map((one) => one.textContent);
/** What is told under an open form or question. */
const since = (): string => screen.getByTestId("pay-to-since").textContent ?? "";
const notices = (): readonly string[] => useToastStore.getState().toasts.map((toast) => toast.message);
const rested = (): Promise<void> => act(() => new Promise<void>((done) => { setTimeout(done, 0); }));
const show = async (canEdit = true) => {
  const shown = render(<MemoryRouter><Link to="/dashboard?view=settings#bank-transfers">The notice of a change</Link><PayToSettings venueId={VENUE} canEdit={canEdit} /></MemoryRouter>);
  // That it reads is not said at once, so that this alone would not tell a page that has read from one that has yet to.
  await rested();
  await waitFor(() => { expect(screen.queryByText("Reading the bank details…")).toBeNull(); });
  return shown;
};
const comesBack = async (): Promise<void> => { act(() => { document.dispatchEvent(new Event("visibilitychange")); }); await rested(); };
const followsTheNotice = async (): Promise<void> => { fireEvent.click(screen.getByRole("link", { name: "The notice of a change" })); await rested(); };
/** A reading that has no answer before the case gives it one. */
const waiting = (): { readonly answer: (now: VenuePayTo) => Promise<void>; readonly fail: () => Promise<void> } => {
  let [answer, fail]: [(now: VenuePayTo) => void, (error: unknown) => void] = [() => undefined, () => undefined];
  api.get.mockReturnValueOnce(new Promise<VenuePayTo>((resolve, reject) => { [answer, fail] = [resolve, reject]; }));
  return {
    answer: (now) => act(async () => { answer(now); await Promise.resolve(); }),
    fail: () => act(async () => { fail(LOST); await Promise.resolve(); }),
  };
};
const open = async (now: VenuePayTo = stands()) => {
  api.get.mockResolvedValueOnce(now);
  const shown = await show();
  press(now.payTo === null ? "Give the bank details" : "Change the bank details");
  return shown;
};
const typeAll = (payTo: { readonly accountName: string; readonly sortCode: string; readonly accountNumber: string }): void => {
  type("Name on the account", payTo.accountName);
  type("Sort code", payTo.sortCode);
  type("Account number", payTo.accountNumber);
};
/** The save pressed, and the question answered with yes once it has been looked at. */
const saveIt = (): void => {
  press("Save the bank details");
  settles();
  press("Yes, use this account");
};

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  api.billing.mockResolvedValue({ legalName: null });
  useAuthStore.getState().setUser(ADA);
  later = 0;
  const clock = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => clock() + later);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  forgetAllDeskWords();
  useToastStore.setState({ toasts: [] });
  useAuthStore.getState().setUser(null);
});

describe("where the venue's clients pay, read", () => {
  it("is said to whoever writes its quotes, with who can change it and nothing to press", async () => {
    api.get.mockResolvedValue(stands());
    await show(false);
    expect(standing()).toBe("Clients read this now:Name on the accountRiverbank Rooms LtdSort code12-34-56Account number12345678Last saved by Ada Fraser, Tue 27 Oct, 14:05.");
    expect(screen.getByText("Only the venue’s administrators can change these.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/verified|checked|secure/iu)).toBeNull();
  });

  it("is heard digit by digit, in groups", async () => {
    api.get.mockResolvedValue(stands());
    await show();
    const [code, number] = screen.getByTestId("pay-to-standing").querySelectorAll(".account-digits");
    expect([code, number].map((one) => one?.querySelector(".vv-sr-only")?.textContent)).toEqual(["1 2, 3 4, 5 6", "1 2 3 4, 5 6 7 8"]);
    expect([code, number].map((one) => one?.querySelector("[aria-hidden]")?.textContent)).toEqual(["12-34-56", "12345678"]);
  });

  it("says that none are given, that they were taken away, and that a test venue's clients are shown none", async () => {
    api.get.mockResolvedValueOnce(NOTHING);
    await show();
    expect(standing()).toBe("No bank details are given yet, so clients read none.");
    expect(screen.queryByRole("button", { name: "Take them away" })).toBeNull();
    cleanup();
    api.get.mockResolvedValueOnce(stands(null, 2));
    await show();
    expect(standing()).toBe("The bank details were taken away. Clients read none now.Last saved by Ada Fraser, Tue 27 Oct, 14:05.");
    cleanup();
    api.get.mockResolvedValueOnce({ ...stands(), testVenue: true });
    await show();
    expect(standing()).toContain("On record:");
    expect(standing()).not.toContain("Clients read this now");
    expect(standing()).toContain("This is a test venue and takes no money, so its clients are not shown these.");
  });

  it("is not there at all while the API is older, and is read again by a press where it could not be read", async () => {
    api.get.mockRejectedValueOnce(new ApiError(404, "", "NOT_FOUND"));
    await show();
    expect(screen.queryByTestId("pay-to-settings")).toBeNull();
    cleanup();
    api.get.mockRejectedValueOnce(LOST).mockResolvedValueOnce(stands());
    await show();
    expect(alerts()).toEqual(["The bank details could not be read."]);
    press("Try again");
    expect(document.activeElement?.textContent).toBe("Bank transfers");
    await waitFor(() => { expect(standing()).toContain("12-34-56"); });
  });
});

describe("where the venue's clients pay, on a page that stays open", () => {
  it.each([["somebody who can change them", true], ["somebody who only reads them", false]])("is read again for %s, as they come back to it and as they follow the notice of a change", async (_who, canEdit) => {
    api.get.mockResolvedValue(stands());
    await show(canEdit);
    api.get.mockResolvedValue(THEIRS);
    await followsTheNotice();
    expect(standing()).toContain("87654321");
    api.get.mockResolvedValue(stands(null, 3));
    await comesBack();
    expect(standing()).toContain("Clients read none now.");
    api.get.mockResolvedValue(stands(OTHER, 4));
    await comesBack();
    // Never what was read before as if it stood now.
    api.get.mockRejectedValue(LOST);
    await comesBack();
    expect(alerts()).toEqual(["The bank details could not be read again just now."]);
    expect(standing()).toMatch(/^When last read:.*87654321/u);
    api.get.mockResolvedValue(stands(null, 5));
    press("Try again");
    expect(document.activeElement?.textContent).toBe("Bank transfers");
    await waitFor(() => { expect(standing()).toContain("Clients read none now."); });
    expect(alerts()).toEqual([]);
    api.get.mockRejectedValue(LOST);
    await comesBack();
    expect(standing()).toMatch(/^When last read:The bank details were taken away\.Last saved/u);
  });

  it("is not said to be what clients read while it is being read again, nor once nobody can tell", async () => {
    api.get.mockResolvedValueOnce(stands());
    await show();
    const reading = waiting();
    await comesBack();
    expect(standing()).toMatch(/^Reading the bank details again…/u);
    expect(standing()).not.toContain("Clients read this now");
    await reading.answer(stands());
    expect(standing()).toMatch(/^Clients read this now:/u);
  });

  it("is read again by itself where a reading has had no answer for long, and takes one that comes after all", async () => {
    api.get.mockResolvedValueOnce(stands());
    await show();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const late = waiting();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await act(() => vi.advanceTimersByTimeAsync(READ_AGAIN_LIMIT_MS));
    expect(alerts()).toEqual(["The bank details could not be read again just now."]);
    await late.answer(THEIRS);
    expect([alerts(), standing().startsWith("Clients read this now:"), standing().includes("87654321")]).toEqual([[], true, true]);
  });

  it("is read again by itself for as long as it is in sight, and says nothing of that but what has changed", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"], now: new Date("2026-10-28T09:00:00.000Z") });
    const passes = (ms: number): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(ms));
    api.get.mockResolvedValue(stands());
    render(<MemoryRouter><PayToSettings venueId={VENUE} canEdit /></MemoryRouter>);
    await passes(0);
    expect(api.get).toHaveBeenCalledTimes(1);
    const byItself = waiting();
    await passes(IN_SIGHT_EVERY_MS);
    expect([api.get.mock.calls.length, standing().startsWith("Clients read this now:")]).toEqual([2, true]);
    await byItself.answer(THEIRS);
    expect(standing()).toMatch(/^Clients read this now:.*87654321.*Last saved by Moira Bell/u);
    // Once it cannot be read it is not said to be so any more, and is again as soon as it can.
    api.get.mockRejectedValueOnce(LOST);
    await passes(IN_SIGHT_EVERY_MS);
    expect([alerts(), standing().startsWith("When last read:")]).toEqual([["The bank details could not be read again just now."], true]);
    api.get.mockResolvedValue(THEIRS);
    await passes(IN_SIGHT_EVERY_MS);
    expect([alerts(), standing().startsWith("Clients read this now:")]).toEqual([[], true]);
    // Out of sight it waits for somebody to come back.
    const asked = api.get.mock.calls.length;
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await passes(10 * IN_SIGHT_EVERY_MS);
    expect(api.get.mock.calls.length).toBe(asked);
  });

  it.each([["who may change it", true], ["who may only read it", false]])("is not read for a page that nobody is at, says when it was read, and is read at the first sign of somebody %s", async (_who, canEdit) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"], now: new Date("2026-10-28T09:00:00.000Z") });
    const passes = (ms: number): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(ms));
    api.get.mockResolvedValue(stands());
    render(<MemoryRouter><PayToSettings venueId={VENUE} canEdit={canEdit} /></MemoryRouter>);
    await passes(0);
    await passes(NOBODY_THERE_MS - 1000);
    expect(standing().startsWith("Clients read this now:")).toBe(true);
    // A key pressed anywhere on the page is somebody.
    fireEvent.keyDown(document.body, { key: "Tab" });
    await passes(NOBODY_THERE_MS - IN_SIGHT_EVERY_MS);
    const asked = api.get.mock.calls.length;
    expect(standing().startsWith("Clients read this now:")).toBe(true);
    // Over a night it is read once, as the day turns, and that too stands for nobody.
    await passes(24 * 60 * 60_000);
    await passes(IN_SIGHT_EVERY_MS);
    expect(api.get.mock.calls.length).toBeLessThanOrEqual(asked + 2);
    // It could be read, and was not: nothing went wrong.
    expect([alerts(), standing().startsWith("When last read:"), screen.queryByRole("button", { name: "Try again" })]).toEqual([[], true, null]);
    const left = api.get.mock.calls.length;
    api.get.mockResolvedValue(THEIRS);
    fireEvent.pointerMove(document.body);
    fireEvent.pointerMove(document.body);
    await passes(0);
    expect([api.get.mock.calls.length, standing().startsWith("Clients read this now:"), standing().includes("87654321")]).toEqual([left + 1, true, true]);
  });

  it("asks for nothing by itself while somebody waits for a reading, or for the answer to a save", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await open();
    const reading = waiting();
    await followsTheNotice();
    const asked = api.get.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(IN_SIGHT_EVERY_MS));
    expect(api.get.mock.calls.length).toBe(asked);
    await reading.answer(stands());
    typeAll(OTHER);
    let saved: (now: VenuePayTo) => void = () => undefined;
    api.save.mockReturnValueOnce(new Promise<VenuePayTo>((resolve) => { saved = resolve; }));
    saveIt();
    await act(() => vi.advanceTimersByTimeAsync(IN_SIGHT_EVERY_MS));
    await comesBack();
    expect(api.get.mock.calls.length).toBe(asked);
    api.get.mockResolvedValue(stands(OTHER, 2));
    await act(async () => { saved(stands(OTHER, 2)); await Promise.resolve(); });
    // The reading that was left out comes then.
    await waitFor(() => { expect(api.get.mock.calls.length).toBe(asked + 1); });
    await waitFor(() => { expect(standing()).toMatch(/^Clients read this now:.*87654321/u); });
  });

  it("is not said to stand now while a save is on its way, for nothing is read meanwhile", async () => {
    await open();
    typeAll({ ...RIVERBANK, accountNumber: "11223344" });
    const reading = waiting();
    await followsTheNotice();
    let saved: (now: VenuePayTo) => void = () => undefined;
    api.save.mockReturnValueOnce(new Promise<VenuePayTo>((resolve) => { saved = resolve; }));
    press("Save the bank details");
    settles();
    press("Yes, use this account");
    expect(question()).toContain("When last read it was 12-34-56, 12345678");
    // One that was under way as the yes was pressed comes with a colleague's.
    await reading.answer(THEIRS);
    expect(question()).toContain("What stood before is 12-34-56, 12345678");
    await act(async () => { saved(stands({ ...RIVERBANK, accountNumber: "11223344" }, 3)); await Promise.resolve(); });
    await waitFor(() => { expect(standing()).toContain("11223344"); });
  });

  it("takes a save of one's own that a reading meets before its answer for nobody else's change", async () => {
    await open();
    typeAll(OTHER);
    const reading = waiting();
    await followsTheNotice();
    let saved: (now: VenuePayTo) => void = () => undefined;
    api.save.mockReturnValueOnce(new Promise<VenuePayTo>((resolve) => { saved = resolve; }));
    saveIt();
    await reading.answer(stands(OTHER, 2));
    expect(since()).not.toContain("after you began");
    await act(async () => { saved(stands(OTHER, 2)); await Promise.resolve(); });
    await waitFor(() => { expect(standing()).toContain("87654321"); });
    expect(notices()).toEqual(["The bank details are saved"]);
  });

  it("leaves what somebody is typing as they come back, and an older reading takes nothing back that was saved since", async () => {
    await open();
    type("Account number", "87654321");
    const read = api.get.mock.calls.length;
    api.get.mockResolvedValueOnce(THEIRS);
    await comesBack();
    expect([api.get.mock.calls.length, field("Account number").value]).toEqual([read + 1, "87654321"]);
    expect(since()).toContain("The bank details were changed by Moira Bell");
    // Read just now, it is not read again as the form is closed.
    press("Cancel");
    await rested();
    expect([api.get.mock.calls.length, standing().includes("65-43-21")]).toEqual([read + 1, true]);
    api.get.mockResolvedValueOnce(stands());
    await comesBack();
    const before = waiting();
    await comesBack();
    press("Change the bank details");
    typeAll(OTHER);
    api.save.mockResolvedValue(stands(OTHER, 2));
    saveIt();
    await waitFor(() => { expect(standing()).toContain("87654321"); });
    await before.answer(stands());
    expect(standing()).toContain("87654321");
  });

  it("is read again as somebody leaves the question that was open over it", async () => {
    api.get.mockResolvedValue(stands());
    await show();
    press("Take them away");
    expect(question()).toContain("That account stands there now.");
    settles();
    api.get.mockRejectedValueOnce(LOST);
    await comesBack();
    expect(question()).toContain("That account stood there when last read.");
    // The line may have moved the buttons: the tap that was on its way to one of them is no press on the other.
    press("Yes, take them away");
    expect(api.save).not.toHaveBeenCalled();
    settles();
    api.get.mockResolvedValue(THEIRS);
    await comesBack();
    expect(screen.getByTestId("pay-to-question")).toBeTruthy();
    expect(since()).toContain("The bank details were changed by Moira Bell");
    expect(question()).toContain("That account stood there before.");
    settles();
    press("Leave them as they are");
    expect(standing()).toContain("87654321");
  });

  it("is read again as a form is closed that was open for more than a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-28T10:00:00.000Z") });
    await open();
    vi.setSystemTime(new Date("2026-10-28T10:01:00.000Z"));
    press("Cancel");
    expect(api.get).toHaveBeenCalledTimes(1);
    press("Change the bank details");
    vi.setSystemTime(new Date("2026-10-28T10:01:01.000Z"));
    api.get.mockResolvedValueOnce(THEIRS);
    press("Cancel");
    await waitFor(() => { expect(standing()).toContain("87654321"); });
  });

  it("keeps what is typed while a reading that began before it fails", async () => {
    api.get.mockResolvedValueOnce(stands());
    await show();
    const reading = waiting();
    await comesBack();
    press("Change the bank details");
    type("Account number", "87654321");
    await reading.fail();
    expect(field("Account number").value).toBe("87654321");
  });
});

describe("what somebody is changing while a colleague changes it too", () => {
  it("stays as it was typed when the form is closed over it; what stands now is shown, and that it was changed since is said once", async () => {
    await open();
    type("Account number", "11223344");
    fireEvent.keyDown(field("Account number"), { key: "Escape" });
    expect(screen.getByText("Your changes are still here, not saved yet.")).toBeTruthy();
    api.get.mockResolvedValue(THEIRS);
    await comesBack();
    expect(standing()).toMatch(/^Clients read this now:.*87654321/u);
    expect(screen.getAllByText(CHANGED_SINCE_BEGUN)).toHaveLength(1);
    expect(screen.queryByText("Your changes are still here, not saved yet.")).toBeNull();
    press("Go on with the changes");
    expect(field("Account number").value).toBe("11223344");
    expect(since()).toContain("The bank details were changed by Moira Bell");
  });

  it("is saved over what it was begun from and nothing newer, so that the colleague's account is chosen or not, never written over", async () => {
    await open();
    typeAll({ ...RIVERBANK, accountNumber: "11223344" });
    fireEvent.keyDown(field("Account number"), { key: "Escape" });
    api.get.mockResolvedValue(THEIRS);
    await comesBack();
    press("Go on with the changes");
    api.save.mockRejectedValueOnce(new ApiError(409, "Changed", PAY_TO_CHANGED, THEIRS));
    press("Save the bank details");
    expect(question()).toContain("What stands now is 65-43-21, 87654321, Riverbank Events Ltd.");
    settles();
    press("Yes, use this account");
    const both = await screen.findByTestId("saved-or-yours");
    expect(api.save).toHaveBeenCalledExactlyOnceWith(VENUE, { ...RIVERBANK, accountNumber: "11223344", revision: 1 });
    expect([...both.querySelectorAll("dd")].map(seen)).toEqual(["65-43-21, 87654321, Riverbank Events Ltd", "12-34-56, 11223344, Riverbank Rooms Ltd"]);
  });

  it("is nobody's change any more once the colleague has saved the same", async () => {
    await open();
    typeAll(OTHER);
    fireEvent.keyDown(field("Account number"), { key: "Escape" });
    api.get.mockResolvedValue(THEIRS);
    await comesBack();
    expect([button("Change the bank details").tagName, unsavedWordsNamed("u1")]).toEqual(["BUTTON", []]);
  });

  const TOLD = /^The bank details were changed by Moira Bell .*, after you began\. Nothing is saved over them before you have chosen\.$/u;
  it("has nothing changed in the form for whoever follows the notice there, and is told under it", async () => {
    await open();
    type("Account number", "11223344");
    const reading = waiting();
    await followsTheNotice();
    expect(since()).toBe("Reading the bank details again…");
    await reading.answer(THEIRS);
    expect(field("Account number").value).toBe("11223344");
    expect(since()).toMatch(TOLD);
  });

  it("is asked about over what stood before once another has come, and never as if that stood now", async () => {
    await open();
    type("Account number", "11223344");
    press("Save the bank details");
    const [over, same] = [(): string => seen(screen.getByTestId("pay-to-over")), " 12-34-56, 12345678, Riverbank Rooms Ltd. Only the account number is different."];
    expect(over()).toBe(`What stands now is${same}`);
    const reading = waiting();
    await followsTheNotice();
    expect([over(), since()]).toEqual([`When last read it was${same}`, "Reading the bank details again…"]);
    await reading.answer(THEIRS);
    expect(over()).toBe(`What stood before is${same}`);
    expect(since()).toMatch(TOLD);
  });

  it("is asked about over a reading that is made as the question opens, where the last one is old or failed", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-28T10:00:00.000Z") });
    await open();
    type("Account number", "11223344");
    const over = (): string => seen(screen.getByTestId("pay-to-over"));
    api.get.mockRejectedValueOnce(LOST);
    await comesBack();
    const again = waiting();
    press("Save the bank details");
    expect(over()).toContain("When last read it was 12-34-56");
    await again.fail();
    expect(over()).toContain("When last read it was 12-34-56");
    settles();
    press("Go on with the changes");
    const second = waiting();
    press("Save the bank details");
    await second.answer(stands());
    expect(over()).toContain("What stands now is 12-34-56");
    settles();
    // Read just now: the next question asks for nothing. More than a minute on it does.
    const asked = api.get.mock.calls.length;
    press("Go on with the changes");
    press("Save the bank details");
    expect(api.get.mock.calls.length).toBe(asked);
    press("Go on with the changes");
    vi.setSystemTime(new Date("2026-10-28T10:01:01.000Z"));
    api.get.mockResolvedValueOnce(THEIRS);
    press("Save the bank details");
    await rested();
    expect([api.get.mock.calls.length, over().startsWith("What stood before is 12-34-56")]).toEqual([asked + 1, true]);
    expect(since()).toMatch(TOLD);
  });

  it("is read again by when the last reading was asked for, not by when its answer came", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-28T10:00:00.000Z") });
    await open();
    type("Account number", "11223344");
    const slow = waiting();
    await comesBack();
    vi.setSystemTime(new Date("2026-10-28T10:00:14.000Z"));
    await slow.answer(stands());
    const asked = api.get.mock.calls.length;
    vi.setSystemTime(new Date("2026-10-28T10:01:01.000Z"));
    api.get.mockResolvedValueOnce(stands());
    press("Save the bank details");
    await rested();
    expect(api.get.mock.calls.length).toBe(asked + 1);
  });

  it("is told that nothing has changed, or that nobody can tell, where the notice is followed to it", async () => {
    await open();
    expect(since()).toBe("");
    api.get.mockResolvedValueOnce(stands());
    await followsTheNotice();
    expect(since()).toBe(FOLLOWED_THE_SAME);
    api.get.mockRejectedValueOnce(LOST);
    await followsTheNotice();
    expect(since()).toBe(FOLLOWED_NOT_READ);
    // Only the last one that was followed says what came of it.
    const [first, second] = [waiting(), waiting()];
    await followsTheNotice();
    await followsTheNotice();
    await first.answer(stands());
    expect(since()).toBe("Reading the bank details again…");
    await second.answer(THEIRS);
    expect(since()).toContain("changed by Moira Bell");
  });

  it("is told of a change that was still being read as the form was opened", async () => {
    api.get.mockResolvedValueOnce(stands());
    await show();
    const reading = waiting();
    await comesBack();
    press("Change the bank details");
    type("Account number", "11223344");
    await reading.answer(THEIRS);
    expect([since().includes("changed by Moira Bell"), field("Sort code").value, field("Account number").value]).toEqual([true, "12-34-56", "11223344"]);
  });

  it.each([
    ["two numbers", OTHER, NUMBERS_NOT_KEPT],
    ["only a name", { ...RIVERBANK, accountName: "Riverbank Events Ltd" }, NUMBERS_NOT_FILLED_IN],
  ])("has no number of the colleague's beside a name typed for others: %s typed, the page left, the account changed meanwhile", async (_what, typed, words) => {
    const shown = await open();
    typeAll({ ...typed, sortCode: typed.sortCode === RIVERBANK.sortCode ? "12-34-56" : typed.sortCode });
    shown.unmount();
    api.get.mockResolvedValue(stands({ accountName: "Riverbank Weddings Ltd", sortCode: "112233", accountNumber: "11223344" }, 2, "Moira Bell"));
    await show();
    expect([field("Name on the account").value, field("Sort code").value, field("Account number").value]).toEqual(["Riverbank Events Ltd", "", ""]);
    expect([screen.getByText(words).textContent, since().includes("changed by Moira Bell")]).toEqual([words, true]);
    // What is typed anew is still over the ones that it was begun from: the choice comes.
    typeAll(OTHER);
    api.save.mockReturnValueOnce(new Promise(() => undefined));
    saveIt();
    expect(api.save).toHaveBeenCalledExactlyOnceWith(VENUE, { ...OTHER, revision: 1 });
  });
});

describe("where the venue's clients pay, set", () => {
  it("is asked about whole, sort code first, takes no second tap for a yes, and is then what clients read", async () => {
    await open(NOTHING);
    expect(document.activeElement).toBe(field("Name on the account"));
    typeAll({ accountName: " Riverbank Rooms Ltd ", sortCode: "12 34 56", accountNumber: "1234 5678" });
    press("Save the bank details");
    // Each sentence stands on a line of its own.
    expect([...screen.getByTestId("pay-to-question").querySelectorAll("p")].map(seen)).toEqual([
      `Clients will be told to pay into ${WHOLE} from now on.`, "No bank details stand now.", "Your clients are not written to about it: a client sees it on their page.",
      "The venue’s administrators and managers are told of the change, here and by email.", "Nothing here can tell whose account it is. Compare it with a bank statement."]);
    expect(document.activeElement).toBe(screen.getByTestId("pay-to-question"));
    press("Yes, use this account");
    later += PRESS_SETTLES_MS - 100;
    expect(api.save).not.toHaveBeenCalled();
    later += 100;
    api.save.mockResolvedValue(stands());
    press("Yes, use this account");
    press("Saving the bank details…");
    await waitFor(() => { expect(document.activeElement).toBe(button("Change the bank details")); });
    expect(api.save).toHaveBeenCalledExactlyOnceWith(VENUE, { ...RIVERBANK, revision: 0 });
    expect(standing()).toContain("Clients read this now:Name on the accountRiverbank Rooms LtdSort code12-34-56Account number12345678");
    expect(notices()).toEqual(["The bank details are saved"]);
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("starts from the name on the venue's bills, which is nobody's typing and on record nowhere here", async () => {
    api.billing.mockResolvedValue({ legalName: "Riverbank Rooms Ltd" });
    await open(NOTHING);
    await waitFor(() => { expect(field("Name on the account").value).toBe("Riverbank Rooms Ltd"); });
    expect(unsavedWordsNamed("u1")).toEqual([]);
    fireEvent.keyDown(field("Sort code"), { key: "Escape" });
    expect(standing()).toBe("No bank details are given yet, so clients read none.");
    expect(document.activeElement).toBe(button("Give the bank details"));
  });

  it("says at each field what is wrong with it, fills nothing up, and sends nothing", async () => {
    await open(NOTHING);
    press("Save the bank details");
    expect(document.activeElement).toBe(field("Name on the account"));
    typeAll({ accountName: "Riverbank Rooms Ltd", sortCode: "12345", accountNumber: "1234567" });
    const told = (name: string): string => (field(name).getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect([told("Name on the account"), told("Sort code"), told("Account number")]).toEqual([
      "As the bank has it.", "A sort code is six digits, like 12-34-56.", "An account number is eight digits. Put a nought in front of seven."]);
    // Said once: the hint stands there again when the field is right.
    expect([screen.queryByText("Six digits."), screen.queryByText("Eight digits. Put a nought in front of seven.")]).toEqual([null, null]);
    type("Sort code", "123456");
    expect(told("Sort code")).toBe("Six digits.");
    type("Sort code", "12345");
    expect(["Name on the account", "Sort code", "Account number"].map((name) => field(name).getAttribute("aria-invalid"))).toEqual(["false", "true", "true"]);
    press("Save the bank details");
    expect(document.activeElement).toBe(field("Sort code"));
    expect(field("Account number").value).toBe("1234567");
    expect(screen.queryByTestId("pay-to-question")).toBeNull();
    expect(api.save).not.toHaveBeenCalled();
  });

  it("asks for the numbers with the digits' keyboard, and has the browser remember none of it", async () => {
    await open(NOTHING);
    expect(["Name on the account", "Sort code", "Account number"].map((name) => [field(name).getAttribute("inputmode"), field(name).autocomplete, field(name).name])).toEqual([[null, "off", ""], ["numeric", "off", ""], ["numeric", "off", ""]]);
  });

  it("has nothing to save where nothing was changed, and goes back from the question to the button", async () => {
    await open();
    expect(field("Sort code").value).toBe("12-34-56");
    expect(button("Save the bank details").getAttribute("aria-disabled")).toBe("true");
    press("Save the bank details");
    expect(screen.queryByTestId("pay-to-question")).toBeNull();
    type("Account number", "87654321");
    press("Save the bank details");
    press("Go on with the changes");
    expect(document.activeElement).toBe(button("Save the bank details"));
    expect(field("Account number").value).toBe("87654321");
    press("Save the bank details");
    fireEvent.keyDown(screen.getByTestId("pay-to-question"), { key: "Escape" });
    expect(document.activeElement).toBe(button("Save the bank details"));
    press("Cancel");
    expect([standing().includes("12345678"), unsavedWordsNamed("u1")]).toEqual([true, []]);
  });

  it("is asked about beside the account that stands now, with what is different in words", async () => {
    await open();
    type("Account number", "87654321");
    press("Save the bank details");
    expect(question()).toContain("Clients will be told to pay into 12-34-56, 87654321, Riverbank Rooms Ltd from now on.");
    expect(seen(screen.getByTestId("pay-to-over"))).toBe(`What stands now is ${WHOLE}. Only the account number is different.`);
    const group = screen.getByTestId("pay-to-question");
    const heard = ["aria-labelledby", "aria-describedby"].map((by) => document.getElementById(group.getAttribute(by) ?? "")?.textContent ?? "");
    expect([heard[0]?.includes("from now on."), heard[1]?.includes("Only the account number is different.")]).toEqual([true, true]);
  });

  it("can be taken away, which is asked about too", async () => {
    api.get.mockResolvedValueOnce(stands());
    await show();
    press("Take them away");
    expect(question()).toContain(`Clients will not be told to pay into ${WHOLE} any more. They will read no bank details.`);
    expect(question()).toContain("The venue’s administrators and managers are told of the change, here and by email.");
    expect(question()).not.toContain("Compare it with a bank statement.");
    press("Yes, take them away");
    expect(api.save).not.toHaveBeenCalled();
    press("Leave them as they are");
    expect(document.activeElement).toBe(button("Take them away"));
    press("Take them away");
    settles();
    api.save.mockResolvedValue(stands(null, 2));
    press("Yes, take them away");
    await waitFor(() => { expect(standing()).toContain("The bank details were taken away. Clients read none now."); });
    expect(api.save).toHaveBeenCalledExactlyOnceWith(VENUE, { accountName: null, sortCode: null, accountNumber: null, revision: 1 });
    expect(notices()).toEqual(["The bank details are taken away"]);
  });

  it("is said of what was last read, and of nothing that stands now, while the answer to a save is awaited", async () => {
    await open();
    type("Account number", "87654321");
    press("Save the bank details");
    const over = (): string => seen(screen.getByTestId("pay-to-over"));
    expect(over().startsWith("What stands now is")).toBe(true);
    let refuse: (error: unknown) => void = () => undefined;
    api.save.mockReturnValueOnce(new Promise((_answered, refused) => { refuse = refused; }));
    settles();
    press("Yes, use this account");
    expect(button("Saving the bank details…")).toBeTruthy();
    expect(over().startsWith("When last read it was 12-34-56")).toBe(true);
    // No answer came: the page looks for the change, and does not find it.
    api.get.mockResolvedValueOnce(stands());
    await act(async () => { refuse(LOST); await Promise.resolve(); });
    await waitFor(() => { expect(alerts()).toEqual([NOT_THERE]); });
  });

  it("never says at a test venue that clients are told", async () => {
    await open({ ...NOTHING, testVenue: true });
    typeAll(RIVERBANK);
    press("Save the bank details");
    expect(question()).toContain(`${WHOLE} will be on record here from now on.`);
    expect(question()).toContain("This is a test venue and takes no money, so its clients are not shown these.");
    expect(question()).toContain("The venue’s administrators and managers are told of the change.");
    expect(question()).not.toMatch(/Clients will be told|by email|written to/u);
    cleanup();
    forgetAllDeskWords();
    api.get.mockResolvedValueOnce({ ...stands(), testVenue: true });
    await show();
    press("Take them away");
    expect(question()).toContain(`${WHOLE} will not be on record here from now on.`);
    expect(question()).not.toMatch(/Clients will|by email/u);
  });

  it("says where a change was made whom the email about it did not reach, and to nobody else", async () => {
    await open(NOTHING);
    typeAll(RIVERBANK);
    api.save.mockResolvedValue({ ...stands(), emails: { notSent: ["Moira Bell"], going: [], unknown: [] } });
    saveIt();
    await waitFor(() => { expect(standing()).toContain("The email about this change did not go to Moira Bell. Tell them yourself."); });
    expect([notices(), standing().includes("Clients read this now:")]).toEqual([["The bank details are saved"], true]);
    api.get.mockResolvedValue({ ...stands(), emails: { notSent: [], going: [], unknown: [] } });
    await comesBack();
    expect(standing()).not.toContain("The email");
  });
});

describe("what was typed and not saved", () => {
  it("is in the form alone: of the numbers only that they were typed is kept when the page is left, and that is said", async () => {
    const shown = await open();
    expect(screen.getByText("If you leave this page before you save, the two numbers you typed are not kept.")).toBeTruthy();
    typeAll({ ...OTHER, sortCode: "65-43-21" });
    fireEvent.keyDown(field("Sort code"), { key: "Escape" });
    expect(screen.getByText("Your changes are still here, not saved yet.")).toBeTruthy();
    expect(standing()).toContain("12-34-56");
    press("Go on with the changes");
    expect(field("Sort code").value).toBe("65-43-21");
    expect(recallWords("u1", "payTo", VENUE)).toEqual({ accountName: "Riverbank Events Ltd", numbers: true, begun: 1, sending: false });
    expect(unsavedWordsNamed("u1")).toEqual(["the venue's bank details"]);
    shown.unmount();
    api.get.mockResolvedValueOnce(stands());
    await show();
    expect(screen.getByText(NUMBERS_NOT_KEPT)).toBeTruthy();
    expect([field("Name on the account").value, field("Sort code").value, field("Account number").value]).toEqual(["Riverbank Events Ltd", "", ""]);
    expect(since()).toBe("");
  });

  it("is one account or the other, whole, where a colleague saved another meanwhile, and one's own is asked about again", async () => {
    await open();
    typeAll(OTHER);
    const theirs: ClientPayTo = { accountName: "Riverbank Weddings Ltd", sortCode: "112233", accountNumber: "11223344" };
    api.save.mockRejectedValueOnce(new ApiError(409, "Changed", PAY_TO_CHANGED, stands(theirs, 2, "Moira Bell")));
    saveIt();
    const both = await screen.findByTestId("saved-or-yours");
    expect(document.activeElement).toBe(both);
    expect(both.textContent).toContain("so yours are not saved. Choose which are to stand.");
    expect([...both.querySelectorAll("dd")].map(seen)).toEqual(["11-22-33, 11223344, Riverbank Weddings Ltd", "65-43-21, 87654321, Riverbank Events Ltd"]);
    press("Keep mine: Bank details");
    expect(question()).toContain("65-43-21, 87654321, Riverbank Events Ltd");
    settles();
    api.save.mockResolvedValue(stands(OTHER, 3));
    press("Yes, use this account");
    await waitFor(() => { expect(standing()).toContain("65-43-21"); });
    expect(api.save.mock.calls[1]?.[1]).toEqual({ ...OTHER, revision: 2 });
  });

  it("is asked about over what is read then, where somebody has thought about the two for more than a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-28T10:00:00.000Z") });
    await open();
    typeAll(OTHER);
    const theirs: ClientPayTo = { accountName: "Riverbank Weddings Ltd", sortCode: "112233", accountNumber: "11223344" };
    api.save.mockRejectedValueOnce(new ApiError(409, "Changed", PAY_TO_CHANGED, stands(theirs, 2, "Moira Bell")));
    saveIt();
    await screen.findByTestId("saved-or-yours");
    vi.setSystemTime(new Date("2026-10-28T10:01:01.000Z"));
    api.get.mockResolvedValueOnce(stands(RIVERBANK, 3, "Ross Grant"));
    press("Keep mine: Bank details");
    await rested();
    expect(seen(screen.getByTestId("pay-to-over"))).toContain("What stood before is 11-22-33, 11223344, Riverbank Weddings Ltd");
    expect(since()).toContain("Ross Grant");
  });

  it("gives way to the colleague's when that is chosen", async () => {
    await open();
    typeAll(OTHER);
    api.save.mockRejectedValueOnce(new ApiError(409, "Changed", PAY_TO_CHANGED, stands(null, 2, "Moira Bell")));
    saveIt();
    await screen.findByTestId("saved-or-yours");
    press("Use what is saved: Bank details");
    expect(standing()).toBe("The bank details were taken away. Clients read none now.Last saved by Moira Bell, Tue 27 Oct, 14:05.");
    expect([document.activeElement, unsavedWordsNamed("u1")]).toEqual([button("Give the bank details"), []]);
  });
});

describe("a save that does not go through", () => {
  it.each([
    ["the sign-in has expired", new ApiError(401, "", "UNAUTHORIZED"), "Sign in again in another tab"],
    ["the right was taken away", new ApiError(403, "", "FORBIDDEN"), "Only the venue's administrators can change these, so nothing was changed."],
    ["too much was asked", new ApiError(429, "", "RATE_LIMITED"), "Wait a minute"],
    ["it could not be taken", new ApiError(400, "", "VALIDATION_ERROR"), "could not take these bank details"],
  ])("says so in the form, with what was typed: %s", async (_what, error, words) => {
    await open();
    typeAll(OTHER);
    api.save.mockRejectedValueOnce(error);
    saveIt();
    expect((await screen.findByRole("alert")).textContent).toContain(words);
    expect(field("Account number").value).toBe("87654321");
    expect(document.activeElement).toBe(button("Save the bank details"));
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("says of a refused taking away nothing of anything typed", async () => {
    api.get.mockResolvedValueOnce(stands());
    await show();
    press("Take them away");
    settles();
    api.save.mockRejectedValueOnce(new ApiError(429, "", "RATE_LIMITED"));
    press("Yes, take them away");
    await waitFor(() => { expect(alerts()).toEqual(["Too much was asked of Venviewer in a short time, so this save did not go through. Wait a minute, then save again."]); });
    expect(document.activeElement).toBe(button("Take them away"));
  });

  it("is looked for when no answer came, and called saved when it is there", async () => {
    await open();
    typeAll(OTHER);
    api.save.mockRejectedValueOnce(LOST);
    api.get.mockResolvedValueOnce(stands(OTHER, 2));
    saveIt();
    await waitFor(() => { expect(notices()).toEqual(["The bank details are saved"]); });
    expect(standing()).toContain("65-43-21");
  });

  it("is said to have changed nothing where it is not on record, and can be sent again as it was", async () => {
    await open();
    typeAll(OTHER);
    api.save.mockRejectedValueOnce(LOST).mockRejectedValueOnce(new ApiError(429, "", "RATE_LIMITED")).mockResolvedValueOnce(stands(OTHER, 2));
    api.get.mockResolvedValueOnce(stands());
    saveIt();
    await waitFor(() => { expect(alerts()).toEqual([NOT_THERE]); });
    expect(button("Look again")).toBeTruthy();
    // An answer that settles it: there is nothing to look for.
    saveIt();
    await waitFor(() => { expect(alerts()[0]).toContain("Wait a minute"); });
    expect(screen.queryByRole("button", { name: "Look again" })).toBeNull();
    saveIt();
    await waitFor(() => { expect(standing()).toContain("65-43-21"); });
    expect(api.save.mock.calls.map(([, sent]): unknown => sent)).toEqual([OTHER, OTHER, OTHER].map((one) => ({ ...one, revision: 1 })));
  });

  it("is known to nobody where that cannot be read either, until it is looked for again", async () => {
    await open();
    typeAll(OTHER);
    api.save.mockRejectedValueOnce(LOST);
    api.get.mockRejectedValueOnce(LOST);
    saveIt();
    await waitFor(() => { expect(alerts()).toEqual([NOT_KNOWN]); });
    expect(NOT_KNOWN).toContain("Look here again before you tell a client.");
    press("Cancel");
    expect(alerts()).toEqual([MAY_STILL_STAND]);
    // Nobody can say that clients read these now.
    expect(standing()).toMatch(/^When last read:.*12345678/u);
    api.get.mockRejectedValueOnce(LOST);
    press("Look again");
    await waitFor(() => { expect(alerts()).toEqual([NOT_KNOWN]); });
    api.get.mockResolvedValueOnce(stands());
    press("Look again");
    await waitFor(() => { expect(alerts()).toEqual([MAY_STILL_STAND]); });
    expect(standing()).toMatch(/^When last read:/u);
    api.get.mockResolvedValueOnce(stands(OTHER, 2));
    press("Look again");
    await waitFor(() => { expect(standing()).toContain("65-43-21"); });
    expect([alerts(), api.save.mock.calls.length]).toEqual([[], 1]);
  });

  it("is found by the page itself as somebody comes back to it, and then nothing is said of it any more", async () => {
    await open();
    typeAll(OTHER);
    api.save.mockRejectedValueOnce(LOST);
    api.get.mockRejectedValueOnce(LOST);
    saveIt();
    await waitFor(() => { expect(alerts()).toEqual([NOT_KNOWN]); });
    fireEvent.keyDown(field("Account number"), { key: "Escape" });
    expect(alerts()).toEqual([NOT_KNOWN]);
    api.get.mockResolvedValue(stands(OTHER, 2));
    await comesBack();
    expect([alerts(), standing().startsWith("Clients read this now:"), unsavedWordsNamed("u1")]).toEqual([[], true, []]);
    expect(screen.queryByText(CHANGED_SINCE_BEGUN)).toBeNull();
  });

  it.each([["nobody could tell", LOST, NOT_KNOWN], ["it was not there yet", null, NOT_THERE]])("is found by the page itself under the open form where %s, and is nobody else's change", async (_what, looked, told) => {
    await open();
    typeAll(OTHER);
    api.save.mockRejectedValueOnce(LOST);
    if (looked === null) api.get.mockResolvedValueOnce(stands());
    else api.get.mockRejectedValueOnce(looked);
    saveIt();
    await waitFor(() => { expect(alerts()).toEqual([told]); });
    api.get.mockResolvedValue(stands(OTHER, 2));
    await comesBack();
    expect([alerts(), screen.getByText(WENT_THROUGH).getAttribute("role"), since()]).toEqual([[], "status", ""]);
    // The form is still under the hands, with nothing left to save in it.
    expect([field("Account number").value, button("Save the bank details").getAttribute("aria-disabled"), unsavedWordsNamed("u1")]).toEqual(["87654321", "true", []]);
    type("Account number", "11223344");
    api.save.mockResolvedValueOnce(stands({ ...OTHER, accountNumber: "11223344" }, 3));
    saveIt();
    await waitFor(() => { expect(standing()).toContain("11223344"); });
    expect(api.save.mock.calls[1]?.[1]).toEqual({ ...OTHER, accountNumber: "11223344", revision: 2 });
  });

  it("is found so too under what was typed on since, which is still there and not saved", async () => {
    await open();
    typeAll(OTHER);
    api.save.mockRejectedValueOnce(LOST);
    api.get.mockRejectedValueOnce(LOST);
    saveIt();
    await waitFor(() => { expect(alerts()).toEqual([NOT_KNOWN]); });
    type("Account number", "11223344");
    api.get.mockResolvedValue(stands(OTHER, 2));
    await comesBack();
    expect([screen.getByText(WENT_THROUGH_TYPED_ON).getAttribute("role"), field("Account number").value, since()]).toEqual(["status", "11223344", ""]);
  });

  it("is over once a colleague's change stands in its place, which is told under the form", async () => {
    await open();
    typeAll(OTHER);
    api.save.mockRejectedValueOnce(LOST);
    api.get.mockRejectedValueOnce(LOST);
    saveIt();
    await waitFor(() => { expect(alerts()).toEqual([NOT_KNOWN]); });
    api.get.mockResolvedValue(stands({ ...RIVERBANK, accountNumber: "11223344" }, 2, "Moira Bell"));
    await comesBack();
    expect([alerts(), since().includes("changed by Moira Bell")]).toEqual([[], true]);
  });

  it("is told apart from a colleague's change that is found in its place", async () => {
    await open();
    typeAll(OTHER);
    api.save.mockRejectedValueOnce(LOST);
    api.get.mockResolvedValueOnce(stands(null, 2, "Moira Bell"));
    saveIt();
    const both = await screen.findByTestId("saved-or-yours");
    expect(both.textContent).toContain("Nobody can tell whether yours stood in between.");
    expect(within(both).getByText("No bank details")).toBeTruthy();
  });

  it("is told in a notice that stays, without a number, when the person has gone to another page", async () => {
    const shown = await open();
    typeAll(OTHER);
    let refuse: (error: unknown) => void = () => undefined;
    api.save.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    saveIt();
    shown.unmount();
    // Come back to while it is on its way: what stands is not read before it has ended.
    render(<MemoryRouter><PayToSettings venueId={VENUE} canEdit /></MemoryRouter>);
    expect(screen.getByText("Saving the bank details…")).toBeTruthy();
    expect(api.get).toHaveBeenCalledTimes(1);
    api.get.mockResolvedValueOnce(stands());
    await act(async () => { refuse(new ApiError(429, "", "RATE_LIMITED")); await Promise.resolve(); });
    expect(notices()).toEqual(["The venue's bank details: Too much was asked of Venviewer in a short time, so this save did not go through. Wait a minute, then save again. The two numbers you typed were not kept."]);
    expect(await screen.findByText(NUMBERS_NOT_KEPT)).toBeTruthy();
    expect(field("Name on the account").value).toBe("Riverbank Events Ltd");
  });
});

describe("the bank details that stood before", () => {
  const EARLIER: EarlierPayTo = { more: false, earlier: [
    { revision: 2, payTo: null, from: "2026-11-02T09:00:00.000Z", until: "2026-12-01T10:30:00.000Z", changedBy: "Moira Bell" },
    { revision: 1, payTo: RIVERBANK, from: "2025-10-27T14:05:00.000Z", until: "2026-11-02T09:00:00.000Z", changedBy: "Ada Fraser" },
  ] };
  const list = (): readonly string[] => [...screen.getByTestId("earlier-pay-to").querySelectorAll("li")].map(seen);

  it("are read as an administrator opens the list, and say from when to when, and who set them", async () => {
    api.get.mockResolvedValue(stands(OTHER, 3));
    api.earlier.mockResolvedValue(EARLIER);
    await show();
    const opens = button("Earlier bank details");
    expect([opens.getAttribute("aria-expanded"), api.earlier.mock.calls.length, screen.getByTestId("earlier-pay-to").textContent]).toEqual(["false", 0, ""]);
    fireEvent.click(opens);
    expect(screen.getByText("Reading the earlier bank details…")).toBeTruthy();
    await waitFor(() => { expect(list()).toEqual([
      "No bank detailsFrom Mon 2 Nov 2026, 09:00 until Tue 1 Dec 2026, 10:30. Taken away by Moira Bell.",
      `${WHOLE}From Mon 27 Oct 2025, 14:05 until Mon 2 Nov 2026, 09:00. Saved by Ada Fraser.`,
    ]); });
    expect([api.earlier.mock.calls, screen.queryByText(/Older ones/u)]).toEqual([[[VENUE]], null]);
    // Closed, none of it is left in the page.
    fireEvent.click(opens);
    expect([opens.getAttribute("aria-expanded"), screen.getByTestId("earlier-pay-to").textContent]).toEqual(["false", ""]);
  });

  it("have one more in them once the ones that stand are changed, and say where there are older ones", async () => {
    api.get.mockResolvedValue(stands(null, 2));
    api.earlier.mockResolvedValue({ ...EARLIER, earlier: EARLIER.earlier.slice(1) });
    await show();
    press("Earlier bank details");
    await waitFor(() => { expect(list()).toHaveLength(1); });
    api.get.mockResolvedValue(stands(OTHER, 3));
    api.earlier.mockResolvedValue({ ...EARLIER, more: true });
    await comesBack();
    await waitFor(() => { expect(list()).toHaveLength(2); });
    expect(screen.getByText("Older ones are on record too, and not shown here.")).toBeTruthy();
  });

  it("say that they could not be read, and are read again by a press", async () => {
    api.get.mockResolvedValue(stands(OTHER, 3));
    api.earlier.mockRejectedValueOnce(LOST).mockResolvedValueOnce(EARLIER);
    await show();
    press("Earlier bank details");
    await waitFor(() => { expect(alerts()).toEqual(["The earlier bank details could not be read."]); });
    press("Try again");
    expect(document.activeElement).toBe(button("Earlier bank details"));
    await waitFor(() => { expect(list()).toHaveLength(2); });
    expect(alerts()).toEqual([]);
  });

  it.each([["a colleague who cannot change them", false, stands(OTHER, 3)], ["anybody while the first ones stand", true, stands()]])("are not offered to %s", async (_who, canEdit, now) => {
    api.get.mockResolvedValue(now);
    await show(canEdit);
    expect([screen.queryByRole("button", { name: "Earlier bank details" }), api.earlier.mock.calls.length]).toEqual([null, 0]);
  });
});
