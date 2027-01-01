import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BILLING_DETAILS_CHANGED, type VenueBillingDetails, type VenueVat } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { forgetAllDeskWords, forgetDeskWords, recallWords, unsavedWordsNamed } from "../../desk-words.js";
import { BillingDetailsSettings } from "../BillingDetailsSettings.js";
import { MAY_STILL_STAND } from "../billing-details-form.js";

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock("../../../../api/billing-details.js", async (importOriginal) => ({
  // What a refusal carries is read by the page's own reader.
  billingDetailsFromRefusal: (await importOriginal<typeof import("../../../../api/billing-details.js")>()).billingDetailsFromRefusal,
  getBillingDetails: api.get, saveBillingDetails: api.save,
}));

// ---------------------------------------------------------------------------
// Who the venue is on paper and its VAT, in Venue settings (T-1162): read first
// and opened by a press; what a save does is said before it; what was typed is
// kept whatever becomes of the save; and the keyboard is never left nowhere.
// The words themselves are held in billing-details-form.test.ts.
// ---------------------------------------------------------------------------

const VENUE = "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f";
const CATHERINE: AuthUser = { id: "u1", email: "catherine@example.test", role: "manager", platformRole: "none", venueId: VENUE, name: "Catherine Tait" };
const INCLUDED: VenueVat = { basis: "included", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: ["wedding"] };
const NONE: VenueBillingDetails = { legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 0, updatedAt: null, updatedBy: null };
const kept = (over: Partial<VenueBillingDetails> = {}): VenueBillingDetails => ({
  legalName: "Example Rooms Ltd", billingAddress: "1 Example Street\nGlasgow", companyNumber: "SC123456", billContact: "bills@venue.example",
  vat: INCLUDED, revision: 1, updatedAt: "2026-10-27T14:05:00.000Z", updatedBy: "Catherine Tait", ...over,
});
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const refusal = (now: VenueBillingDetails): ApiError => new ApiError(409, "Changed", BILLING_DETAILS_CHANGED, now);

const box = (name: string): HTMLInputElement => screen.getByRole<HTMLInputElement>("textbox", { name });
const type = (name: string, value: string): void => { fireEvent.change(box(name), { target: { value } }); };
const pick = (name: string): void => { fireEvent.click(screen.getByRole("radio", { name })); };
const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };
const save = (): HTMLElement => screen.getByTestId("billing-details-save");
const does = (): string => screen.getByTestId("billing-details-does").textContent ?? "";
const notices = (): readonly string[] => useToastStore.getState().toasts.map((toast) => toast.message);
const show = async (canEdit = true) => {
  const shown = render(<BillingDetailsSettings venueId={VENUE} canEdit={canEdit} />);
  // What was read is drawn a moment before the page listens for changes, and a press in between is answered later.
  await act(async () => { await Promise.resolve(); });
  await waitFor(() => { expect(screen.queryByText(/Reading the venue/u)).toBeNull(); });
  return shown;
};
/** The form open over these details. */
const open = async (details = kept()) => {
  api.get.mockResolvedValueOnce(details);
  const shown = await show();
  press(details.revision === 0 ? "Write down the billing details" : "Change the billing details");
  return shown;
};

beforeEach(() => {
  api.get.mockReset();
  api.save.mockReset();
  useAuthStore.getState().setUser(CATHERINE);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  forgetAllDeskWords();
  useToastStore.setState({ toasts: [] });
  useAuthStore.getState().setUser(null);
});

describe("the venue's billing details, read", () => {
  it("are said in full to whoever writes quotes, with who sets them and nothing to press", async () => {
    api.get.mockResolvedValue(kept({ companyNumber: null }));
    await show(false);
    const facts = [...screen.getByTestId("billing-details-standing").querySelectorAll("dl > div")].map((one) => [one.querySelector("dt")?.textContent, one.querySelector("dd")?.textContent]);
    expect(facts).toEqual([
      ["Name on invoices", "Example Rooms Ltd"], ["Address on invoices", "1 Example Street\nGlasgow"], ["Company number", "Not recorded"], ["Contact for questions about a bill", "bills@venue.example"],
      ["Registered for VAT", "Yes"], ["VAT number", "GB123456789"], ["Prices on the list and in quotes", "Include VAT. £16.67 of £100.00 is VAT."], ["Usual VAT", "20%"], ["Everything at 20% for", "Wedding"],
    ]);
    expect(screen.getByText("Last saved by Catherine Tait, Tue 27 Oct, 14:05.")).toBeTruthy();
    expect(screen.getByText("The venue's administrators and managers set these details.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(recallWords("u1", "onPaper", VENUE)).toBeNull();
  });

  it.each([["who writes quotes and cannot open the form", false], ["who may change them", true]])("say what prices before VAT mean for a quote to whoever reads them: %s", async (_who, canEdit) => {
    api.get.mockResolvedValue(kept({ vat: { ...INCLUDED, basis: "added" } }));
    await show(canEdit);
    const row = [...screen.getByTestId("billing-details-standing").querySelectorAll("dl > div")].find((one) => one.querySelector("dt")?.textContent === "Prices on the list and in quotes");
    expect([row?.querySelector("dd")?.firstChild?.textContent, row?.querySelector("dd > p")?.textContent]).toEqual([
      "Are before VAT. £100.00 is £120.00 with VAT.", "Venviewer adds no VAT to a quote yet: a client pays the figures written on it. Write the figure that the client is to pay."]);
    expect(screen.getByTestId("billing-details-settings").textContent).not.toContain("for the client");
  });

  it("say that there are none, and that they could not be read, and are read again by a press", async () => {
    // An API older than this page has no such address; any other failure is only that.
    api.get.mockRejectedValueOnce(new ApiError(404, "", "NOT_FOUND"));
    await show();
    expect(screen.getByRole("alert").textContent).toBe("The venue’s billing details could not be read. Venviewer is being updated and cannot do this just yet. Try again in a few minutes.");
    api.get.mockRejectedValueOnce(LOST);
    press("Try again");
    expect((await screen.findByRole("alert")).textContent).toBe("The venue’s billing details could not be read.");
    api.get.mockResolvedValueOnce(NONE);
    press("Try again");
    expect(document.activeElement?.textContent).toBe("Billing details and VAT");
    expect(await screen.findByText("The venue has not kept any billing details here yet.")).toBeTruthy();
    expect(screen.queryByText("Not recorded")).toBeNull();
    expect(screen.getByRole("button", { name: "Write down the billing details" })).toBeTruthy();
  });
});

describe("the venue's billing details, written down", () => {
  it("are kept once, whole, by one press, and then read", async () => {
    await open(NONE);
    expect(document.activeElement).toBe(box("Name on invoices"));
    expect(save().getAttribute("aria-disabled")).toBe("true");
    type("Name on invoices", "Example Rooms Ltd");
    type("Address on invoices", "1 Example Street\r\n\r\nGlasgow");
    type("Company number", "SC123456");
    type("Contact for questions about a bill", "bills@venue.example");
    expect(does()).toContain("No price changes");
    pick("Yes");
    type("VAT number", "gb 123 456 789");
    pick("Include VAT");
    pick("20%");
    fireEvent.click(screen.getByRole("checkbox", { name: "Wedding" }));
    expect(does()).toContain("The figures on your price list stay as they are: £16.67 of £100.00 on it is VAT.");
    api.save.mockResolvedValue(kept());
    fireEvent.click(save());
    fireEvent.click(save());
    await waitFor(() => { expect(screen.getByRole("button", { name: "Change the billing details" })).toBe(document.activeElement); });
    const { revision: _revision, updatedAt: _at, updatedBy: _by, ...values } = kept();
    expect(api.save).toHaveBeenCalledExactlyOnceWith(VENUE, { ...values, revision: 0 });
    expect(screen.getByText("Last saved by Catherine Tait, Tue 27 Oct, 14:05.")).toBeTruthy();
    expect(notices()).toEqual(["The billing details are saved"]);
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("ask each question by its name, with none answered for the venue", async () => {
    await open(NONE);
    const registered = screen.getByRole("group", { name: "Is the venue registered for VAT?" });
    expect(within(registered).getAllByRole<HTMLInputElement>("radio").map((one) => one.checked)).toEqual([false, false, true]);
    // A venue that waits for its number has not said that it is not registered.
    expect([...registered.querySelectorAll("label")].map((one) => one.textContent)).toEqual(["Yes", "No",
      "Not answered yetNothing is kept about VAT until somebody answers. Choose this too while the venue waits for its number."]);
    pick("Yes");
    for (const [question, answers] of [["The prices on your price list and in your quotes", 2], ["Usual VAT", 5]] as const) {
      const choices = within(screen.getByRole("group", { name: question })).getAllByRole<HTMLInputElement>("radio");
      expect([question, choices.length, choices.some((one) => one.checked)]).toEqual([question, answers, false]);
    }
    const occasions = within(screen.getByRole("group", { name: "Everything at 20% for" })).getAllByRole<HTMLInputElement>("checkbox");
    expect([occasions.length, occasions.some((one) => one.checked)]).toEqual([9, false]);
  });

  it("say each mistake at its field and take the keyboard to the first, again at the next press", async () => {
    await open(NONE);
    pick("Yes");
    fireEvent.click(save());
    expect(api.save).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box("VAT number"));
    expect(box("VAT number").getAttribute("aria-invalid")).toBe("true");
    const described = (element: Element | null): string => (element?.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(described(box("VAT number"))).toContain("A VAT number is GB and nine digits, like GB123456789.");
    type("VAT number", "GB123456789");
    expect(box("VAT number").getAttribute("aria-invalid")).toBe("false");
    fireEvent.click(save());
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Include VAT" }));
    expect(described(document.activeElement)).toContain("Choose how your prices are written.");
    pick("Include VAT");
    fireEvent.click(save());
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "20%" }));
    expect(described(document.activeElement)).toContain("Choose the usual VAT.");
  });

  it("say what the press that turns the prices means above it, and by its name", async () => {
    await open();
    pick("Are before VAT");
    expect(does()).toContain("£100.00 on it is £120.00 with VAT.");
    expect([...screen.getByTestId("billing-details-does").querySelectorAll("b")].map((sum) => sum.textContent)).toEqual(["£100.00", "£120.00"]);
    expect(save().textContent).toBe("Save, with prices before VAT");
    expect(document.getElementById(save().getAttribute("aria-describedby") ?? "")).toBe(screen.getByTestId("billing-details-does"));
  });

  it("say it aloud once the typing has paused, and not before", async () => {
    await open();
    vi.useFakeTimers();
    pick("Are before VAT");
    const aloud = (): string => document.querySelector(".billing-details [aria-live]")?.textContent ?? "";
    act(() => { vi.advanceTimersByTime(900); });
    expect(aloud()).toBe("");
    act(() => { vi.advanceTimersByTime(200); });
    expect(aloud()).toContain("£100.00 on it is £120.00 with VAT");
  });
});

describe("words typed and not saved", () => {
  it("stay when Escape closes the form, are named at Sign Out, and are let go by Cancel", async () => {
    const shown = await open();
    type("Name on invoices", "My Example Ltd");
    fireEvent.keyDown(box("Name on invoices"), { key: "Escape" });
    expect(screen.getByText("Your changes are still here, not saved yet.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Go on with the changes" }));
    expect(screen.getByTestId("billing-details-standing").textContent).toContain("Example Rooms Ltd");
    expect(unsavedWordsNamed("u1")).toEqual(["the venue's billing details"]);
    // Gone to another desk and back.
    shown.unmount();
    api.get.mockResolvedValueOnce(kept());
    await show();
    press("Go on with the changes");
    expect(box("Name on invoices").value).toBe("My Example Ltd");
    press("Cancel");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change the billing details" }));
    expect(unsavedWordsNamed("u1")).toEqual([]);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("meet a colleague's change when the page is opened again, and nothing is saved until the person has chosen", async () => {
    const shown = await open();
    type("Name on invoices", "My Example Ltd");
    shown.unmount();
    api.get.mockResolvedValueOnce(kept({ legalName: "Their Example Ltd", revision: 2, updatedBy: "Ada Fraser" }));
    await show();
    const question = screen.getByTestId("saved-or-yours");
    expect(question.textContent).toContain("Their Example Ltd");
    expect(question.textContent).toContain("My Example Ltd");
    fireEvent.click(save());
    expect(api.save).not.toHaveBeenCalled();
    press("Keep mine: Name on invoices");
    expect(document.activeElement).toBe(save());
    api.save.mockResolvedValue(kept({ legalName: "My Example Ltd", revision: 3 }));
    fireEvent.click(save());
    await waitFor(() => { expect(api.save.mock.calls[0]?.[1]).toMatchObject({ legalName: "My Example Ltd", revision: 2 }); });
  });
});

describe("a save that does not go through", () => {
  const press1 = async (error: unknown): Promise<void> => {
    await open();
    type("Name on invoices", "My Example Ltd");
    api.save.mockRejectedValueOnce(error);
    fireEvent.click(save());
  };

  it("shows a colleague's newer answers beside the person's own, and takes theirs when told to", async () => {
    await press1(refusal(kept({ legalName: "Their Example Ltd", revision: 2, updatedBy: "Ada Fraser" })));
    const question = await screen.findByTestId("saved-or-yours");
    expect(document.activeElement).toBe(question);
    press("Use what is saved: Name on invoices");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change the billing details" }));
    expect(screen.getByText("Last saved by Ada Fraser, Tue 27 Oct, 14:05.")).toBeTruthy();
    expect(notices()).toEqual([]);
  });

  it.each([
    ["the sign-in has expired", new ApiError(401, "", "UNAUTHORIZED"), "Sign in again in another tab"],
    ["the right was taken away", new ApiError(403, "", "FORBIDDEN"), "administrators and managers set these details"],
    ["too much was asked", new ApiError(429, "", "RATE_LIMITED"), "Wait a minute"],
    ["the API is older than the page", new ApiError(404, "", "NOT_FOUND"), "Try again in a few minutes"],
  ])("says so where the press was, with the words kept: %s", async (_what, error, words) => {
    await press1(error);
    expect((await screen.findByRole("alert")).textContent).toContain(words);
    expect(box("Name on invoices").value).toBe("My Example Ltd");
    expect(save().getAttribute("aria-disabled")).toBe("false");
    type("Name on invoices", "My Example Limited");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is looked for when no answer came, and called saved when it is there", async () => {
    api.get.mockResolvedValue(kept({ legalName: "My Example Ltd", revision: 2 }));
    await press1(LOST);
    await waitFor(() => { expect(notices()).toEqual(["The billing details are saved"]); });
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("is said not to be there when it is not, and to be known to nobody when that cannot be read", async () => {
    api.get.mockResolvedValueOnce(kept());
    await press1(LOST);
    api.get.mockReset();
    expect(await screen.findByRole("alert")).toBeTruthy();
    api.get.mockRejectedValueOnce(LOST);
    api.save.mockRejectedValueOnce(LOST);
    fireEvent.click(save());
    await waitFor(() => { expect(screen.getByRole("alert").textContent).toContain("nobody can tell whether it was saved"); });
    // Let go after that, the page reads before it shows what stands.
    api.get.mockResolvedValueOnce(kept({ legalName: "My Example Ltd", revision: 2 }));
    press("Cancel");
    await waitFor(() => { expect(screen.getByTestId("billing-details-standing").textContent).toContain("My Example Ltd"); });
    expect(screen.queryByText(MAY_STILL_STAND)).toBeNull();
  });

  it("is said to be on its way still where it was let go, until something newer is read", async () => {
    api.get.mockResolvedValue(kept());
    await press1(LOST);
    expect((await screen.findByRole("alert")).textContent).toContain("do not have it");
    press("Cancel");
    expect(await screen.findByText("No answer came to your last save. Should it still go through, it will stand here.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    // Nothing waits for it: the next save goes, and with its answer the line has gone.
    press("Change the billing details");
    type("Name on invoices", "My Third Example Ltd");
    api.save.mockResolvedValueOnce(kept({ legalName: "My Third Example Ltd", revision: 2 }));
    fireEvent.click(save());
    await waitFor(() => { expect(screen.getByTestId("billing-details-standing").textContent).toContain("My Third Example Ltd"); });
    expect(screen.queryByText(MAY_STILL_STAND)).toBeNull();
  });

  it("leaves no such line where every save had its answer", async () => {
    await press1(new ApiError(429, "", "RATE_LIMITED"));
    await screen.findByRole("alert");
    press("Cancel");
    expect(screen.queryByText(MAY_STILL_STAND)).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("is told in a notice that stays when the person has gone to another desk", async () => {
    const shown = await open();
    type("Name on invoices", "My Example Ltd");
    let refuse: (error: unknown) => void = () => undefined;
    api.save.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    fireEvent.click(save());
    expect(save().textContent).toBe("Saving the billing details…");
    expect(box("Name on invoices").closest("fieldset")?.disabled).toBe(true);
    shown.unmount();
    await act(async () => { refuse(new ApiError(429, "", "RATE_LIMITED")); await Promise.resolve(); });
    expect(notices()).toEqual([expect.stringContaining("The venue's billing details: Too much was asked")]);
    expect(recallWords("u1", "onPaper", VENUE)).toMatchObject({ sending: false, typed: { legalName: "My Example Ltd" } });
  });

  it("changes nothing that was begun afresh after Sign Out while it was on its way", async () => {
    await open();
    type("Name on invoices", "My Example Ltd");
    let answer: (details: VenueBillingDetails) => void = () => undefined;
    api.save.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    fireEvent.click(save());
    act(() => { forgetDeskWords("u1"); });
    press("Change the billing details");
    type("Name on invoices", "Begun Afresh Ltd");
    await act(async () => { answer(kept({ legalName: "My Example Ltd", revision: 2 })); await Promise.resolve(); });
    expect(box("Name on invoices").value).toBe("Begun Afresh Ltd");
  });
});
