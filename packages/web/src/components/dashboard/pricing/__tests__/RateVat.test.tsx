import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { VAT_TREATMENTS } from "@omnitwin/types";
import type { PriceListRates, PricingRule } from "../../../../api/pricing.js";
import type { DeskRule, PricingDesk as Desk } from "../../../../api/pricing-desk.js";
import { ApiError } from "../../../../api/client.js";
import { noticesBelongTo } from "../../../../stores/toast-store.js";
import { LANDED_SINCE, MAY_STILL_STAND } from "../../billing-details/billing-details-form.js";
import { forgetAllDeskWords, unsavedWordsNamed } from "../../desk-words.js";
import type { PriceListEvent } from "../../proposals/price-list-format.js";
import { PriceList } from "../../proposals/PriceList.js";
import { PricingDesk } from "../PricingDesk.js";

// ---------------------------------------------------------------------------
// The VAT of a rate on the Pricing desk (T-NNN): asked only where the venue is
// registered, said once for the list and in a row only where a rate stands
// otherwise, and held like every other field against a colleague's change and
// an answer that never came. And as the composer's price list says it.
// ---------------------------------------------------------------------------

const VENUE = "v1";
const HALL = "aaaaaaaa-0000-4000-8000-000000000001";
const EVENING = "bbbbbbbb-0000-4000-8000-000000000001";
const MORNING = "bbbbbbbb-0000-4000-8000-000000000002";
const INCLUDED = { basis: "included", usualTreatment: "standard" } as const;
const ADDED = { basis: "added", usualTreatment: "standard" } as const;
const KEPT = "New quotes take this VAT with the price. Quotes already saved do not change.";
const ADDED_TO_QUOTE = "Any VAT is added to the quote.";

const mocks = vi.hoisted(() => ({ getPricingDesk: vi.fn(), createPricingRule: vi.fn(), updatePricingRule: vi.fn() }));
/** Whoever is signed in. */
const signedIn = vi.hoisted(() => ({ id: "u1" }));

vi.mock("../../../../api/pricing-desk.js", () => ({
  getPricingDesk: mocks.getPricingDesk, getPricingAdvice: () => new Promise(() => undefined), dismissPricingAdvice: vi.fn(), restorePricingAdvice: vi.fn(),
}));
vi.mock("../../../../api/pricing.js", async (importOriginal) => ({
  rateChangedSinceSeen: (await importOriginal<typeof import("../../../../api/pricing.js")>()).rateChangedSinceSeen,
  createPricingRule: mocks.createPricingRule, updatePricingRule: mocks.updatePricingRule, deletePricingRule: vi.fn(), restorePricingRule: vi.fn(),
}));
vi.mock("../../../../api/competitor-watch.js", () => ({ getCompetitorWatch: () => new Promise(() => undefined), competitorChangedSinceSeen: vi.fn() }));
vi.mock("../../../../stores/auth-store.js", () => {
  const user = { id: "u1", role: "manager", platformRole: "none", venueId: "v1", email: "m@example.test", name: "Callum Reid" };
  const now = (): { user: typeof user } => ({ user: { ...user, id: signedIn.id } });
  return { useAuthStore: Object.assign((selector: (state: { user: typeof user }) => unknown): unknown => selector(now()), { getState: now }) };
});

function rule(overrides: Partial<DeskRule> = {}): DeskRule {
  return {
    id: EVENING, venueId: VENUE, spaceId: HALL, name: "Evening hire", type: "flat_rate", amount: "2800.00", currency: "GBP",
    minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null,
    appliesFrom: "19:00:00", appliesUntil: "00:30:00", isActive: true, validFrom: null, validTo: null, vatTreatment: null,
    createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-10-17T13:32:00.000Z", deletedAt: null, history: [], ...overrides,
  };
}
const morning = rule({ id: MORNING, name: "Morning hire", amount: "900.00", appliesFrom: "08:00:00", appliesUntil: "12:00:00", vatTreatment: "exempt" });
const desk = (vat: Desk["vat"], rules: readonly DeskRule[] = [rule(), morning], over: Partial<Desk> = {}): Desk => ({
  venue: { id: VENUE, name: "Trades Hall", timezone: "Europe/London" }, rooms: [{ id: HALL, name: "Grand Hall" }],
  rules: [...rules], retired: [], setters: ["Callum Reid"], canSetPrices: true, ...(vat === undefined ? {} : { vat }), ...over,
});

beforeEach(() => {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
  noticesBelongTo("u1");
  signedIn.id = "u1";
  mocks.getPricingDesk.mockResolvedValue(desk(INCLUDED));
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  noticesBelongTo(null);
  vi.restoreAllMocks();
  for (const mock of Object.values(mocks)) mock.mockReset();
});

const row = (name: string): HTMLElement => screen.getByRole("button", { name: new RegExp(`^${name}, £`, "u") });
const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };
const type = (label: string, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };
const vatField = (): HTMLSelectElement | null => screen.queryByLabelText<HTMLSelectElement>("VAT");
const chosen = (): string | undefined => vatField()?.selectedOptions[0]?.textContent ?? undefined;
const headLine = (): string | null => screen.queryByTestId("pricing-vat")?.textContent ?? null;
const lookAgain = async (): Promise<void> => { await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await Promise.resolve(); }); };
const noAnswer = (): ApiError => new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");

async function openDesk(): Promise<void> {
  render(<MemoryRouter><PricingDesk /></MemoryRouter>);
  await screen.findByTestId("pricing-summary");
}
async function change(name = "Evening hire"): Promise<HTMLElement> {
  fireEvent.click(row(name));
  fireEvent.click(await screen.findByRole("button", { name: "Change this rate" }));
  return screen.findByRole("form", { name });
}

/** The composer's price list, open; `whole` as the quote's tick stands, null where it has none. */
function openList(rules: PriceListRates, event: Partial<PriceListEvent> = {}, whole: boolean | null = null): ReturnType<typeof vi.fn> {
  const onAdd = vi.fn(() => 1);
  render(<PriceList list={{ read: { status: "ready", venueId: VENUE, rules }, load: () => undefined }} event={{ spaceId: null, eventDate: "2027-06-05", guestCount: 120, ...event }}
    whole={whole} rooms={[]} disabled={false} onAdd={onAdd} />);
  fireEvent.click(screen.getByTestId("price-list-toggle"));
  return onAdd;
}

describe("the price list, by how the venue stands with VAT", () => {
  it.each([["included", INCLUDED, "Prices include VAT, 20% unless a price says otherwise."], ["before VAT", ADDED, "Prices are before VAT, 20% unless a price says otherwise."]] as const)(
    "says once how prices stand, here %s, with the way to where that is set, and in a row only what is otherwise", async (_how, vat, words) => {
      mocks.getPricingDesk.mockResolvedValue(desk(vat, [rule(), morning, rule({ id: "bbbbbbbb-0000-4000-8000-000000000003", name: "Named hire", vatTreatment: "standard" })]));
      await openDesk();
      expect(headLine()).toBe(`${words} Change this in Venue settings`);
      expect(screen.getByRole("link", { name: "Change this in Venue settings" }).getAttribute("href")).toBe("/dashboard?view=settings");
      expect(row("Morning hire").textContent).toContain("Grand Hall · Every date · Exempt from VAT");
      expect(row("Morning hire").getAttribute("aria-label")).toContain("Every date, Exempt from VAT.");
      for (const usual of ["Evening hire", "Named hire"]) expect([usual, /VAT/u.test(row(usual).outerHTML)]).toEqual([usual, false]);
    });

  it("tells whoever cannot set prices the same, without a way they cannot go", async () => {
    mocks.getPricingDesk.mockResolvedValue(desk(ADDED, undefined, { canSetPrices: false }));
    await openDesk();
    expect(headLine()).toBe("Prices are before VAT, 20% unless a price says otherwise.");
    // And what a quote makes of that, as Venue settings says it.
    expect(screen.getByText(ADDED_TO_QUOTE)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(row("Morning hire").textContent).toContain("Exempt from VAT");
  });

  it.each([
    ["included", "zero", "at 0% VAT", "20% VAT, included"], ["included", "exempt", "exempt from VAT", "20% VAT, included"], ["included", "outside", "outside VAT", "20% VAT, included"],
    ["added", "zero", "at 0% VAT", "20% VAT, not in this price"], ["added", "exempt", "exempt from VAT", "20% VAT, not in this price"], ["added", "outside", "outside VAT", "20% VAT, not in this price"],
  ] as const)("tells a seller that the usual price has no VAT in it, and of one that has whether it is in the figure: prices %s, the usual %s", async (basis, usualTreatment, usual, mark) => {
    const rules = [rule(), { ...morning, vatTreatment: "standard" as const }];
    mocks.getPricingDesk.mockResolvedValue(desk({ basis, usualTreatment }, rules, { canSetPrices: false }));
    await openDesk();
    expect(headLine()).toBe(`Prices are ${usual} unless one says otherwise.`);
    expect(screen.queryByText(ADDED_TO_QUOTE)).toBeNull();
    expect(row("Evening hire").textContent).not.toContain("VAT");
    expect(row("Morning hire").textContent).toContain(`Every date · ${mark}`);
    expect(row("Morning hire").getAttribute("aria-label")).toContain(`Every date, ${mark}.`);
    cleanup();
    // The same words under the choice in the rate's form, for whoever sets it.
    mocks.getPricingDesk.mockResolvedValue(desk({ basis, usualTreatment }, rules));
    await openDesk();
    await change();
    const hint = (): string | null => document.getElementById(vatField()?.getAttribute("aria-describedby") ?? "")?.textContent ?? null;
    expect(hint()).toBe("Follows the venue's usual VAT, also when that changes.");
    type("VAT", "standard");
    expect(hint()).toBe(`${mark}. Kept with this rate, also when the venue's usual VAT changes.`);
    cleanup();
    // And beside the price in the composer's list.
    openList(Object.assign([rule({ spaceId: null }), { ...morning, spaceId: null, otherVat: "standard" as const }], { vat: { basis, usualTreatment } }), {});
    expect(screen.getByTestId(`price-${MORNING}`).textContent).toBe(`Morning hire£900${mark}`);
    expect(screen.getByTestId(`price-${EVENING}`).textContent).toBe("Evening hire£2,800");
  });

  it("says under it for which occasions everything is at one rate, to a seller too, and again before a rate is given another VAT", async () => {
    const whole = "For weddings and dinners everything is at 20% VAT.";
    const vat = { ...INCLUDED, wholeBookingOccasions: ["wedding", "dinner"] };
    mocks.getPricingDesk.mockResolvedValue(desk(vat, undefined, { canSetPrices: false }));
    await openDesk();
    expect(screen.getByTestId("pricing-vat").nextElementSibling?.textContent).toBe(whole);
    cleanup();
    mocks.getPricingDesk.mockResolvedValue(desk(vat));
    await openDesk();
    await change();
    type("Price, £", "2950");
    expect(within(screen.getByRole("form")).queryByText(whole)).toBeNull();
    type("VAT", "exempt");
    expect(within(screen.getByRole("form")).getByText(whole)).toBeTruthy();
    // The venue takes its occasions back meanwhile.
    mocks.getPricingDesk.mockResolvedValue(desk({ ...INCLUDED, wholeBookingOccasions: [] }));
    await lookAgain();
    await waitFor(() => { expect(screen.queryByText(whole)).toBeNull(); });
  });

  it.each([["has not said", null], ["is not registered", { basis: "not_registered" }], ["is told of by an older server", undefined]] as const)(
    "has no word and no field of it where the venue %s, and a save leaves what is stored", async (_how, vat) => {
      const older = vat === undefined;
      const { vatTreatment: _none, ...evening } = rule();
      mocks.getPricingDesk.mockResolvedValue(desk(vat, [older ? evening : rule({ vatTreatment: "exempt" })]));
      mocks.updatePricingRule.mockResolvedValue(rule({ amount: "2900.00", vatTreatment: "exempt" }));
      await openDesk();
      expect(document.body.textContent).not.toMatch(/VAT/u);
      await change();
      expect(vatField()).toBeNull();
      type("Price, £", "2900");
      expect(document.body.textContent).not.toMatch(/VAT/u);
      press("Save change");
      await waitFor(() => { expect(mocks.updatePricingRule.mock.calls).toEqual([[VENUE, EVENING, { amount: 2900, seen: { type: "flat_rate", amount: 2800 } }]]); });
      press("Add a rate");
      await screen.findByRole("form", { name: "Add a rate" });
      expect(vatField()).toBeNull();
    });
});

describe("the VAT of a rate in its form", () => {
  it("starts as usual, offers the five by name, and says which of the two it is", async () => {
    await openDesk();
    await change();
    expect(chosen()).toBe("As usual (20%)");
    expect([...(vatField()?.options ?? [])].map(({ textContent }) => textContent)).toEqual(["As usual (20%)", "20%", "5%", "0%", "Exempt", "Outside VAT"]);
    expect([...(vatField()?.options ?? [])].map(({ value }) => value)).toEqual(["", ...VAT_TREATMENTS]);
    const hint = (): string | null => document.getElementById(vatField()?.getAttribute("aria-describedby") ?? "")?.textContent ?? null;
    expect(hint()).toBe("Follows the venue's usual VAT, also when that changes.");
    type("VAT", "standard");
    expect(hint()).toBe("Kept with this rate, also when the venue's usual VAT changes.");
  });

  it("is said before the press and sent alone, with what was seen of it, and then stands on the list and in the rate", async () => {
    mocks.updatePricingRule.mockResolvedValue(rule({ vatTreatment: "exempt" }));
    await openDesk();
    await change();
    type("VAT", "exempt");
    expect(screen.getByText("VAT: as usual (20%) becomes Exempt.")).toBeTruthy();
    expect(screen.getByText(KEPT)).toBeTruthy();
    mocks.getPricingDesk.mockResolvedValue(desk(INCLUDED, [rule({ vatTreatment: "exempt" }), morning]));
    press("Save change");
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(mocks.updatePricingRule.mock.calls).toEqual([[VENUE, EVENING, { vatTreatment: "exempt", seen: { vatTreatment: null } }]]);
    expect(row("Evening hire").textContent).toContain("Exempt from VAT");
    const panel = within(await screen.findByRole("complementary", { name: "Rate: Evening hire" }));
    expect(panel.getByText("Exempt from VAT. Kept with this rate, also when the venue's usual VAT changes.")).toBeTruthy();
  });

  it("says before the press which dated rates keep theirs", async () => {
    const dated = rule({ id: "bbbbbbbb-0000-4000-8000-000000000003", name: "Evening hire, 12 June", amount: "3150.00", validFrom: "2126-06-12", validTo: "2126-06-12" });
    mocks.getPricingDesk.mockResolvedValue(desk(INCLUDED, [rule(), dated]));
    await openDesk();
    await change();
    const words = "“Evening hire, 12 June” (20% VAT) takes the place of this rate on its own dates, and stays as it is.";
    type("Price, £", "2950");
    expect(screen.queryByText(words)).toBeNull();
    type("VAT", "exempt");
    expect(within(screen.getByRole("form")).getByText(words)).toBeTruthy();
  });

  it("goes back to the usual, which writes that it has none of its own", async () => {
    mocks.updatePricingRule.mockResolvedValue({ ...morning, vatTreatment: null });
    await openDesk();
    await change("Morning hire");
    expect(chosen()).toBe("Exempt");
    type("VAT", "");
    press("Save change");
    await waitFor(() => { expect(mocks.updatePricingRule.mock.calls).toEqual([[VENUE, MORNING, { vatTreatment: null, seen: { vatTreatment: "exempt" } }]]); });
  });

  it("goes with a new rate, as usual unless it is chosen", async () => {
    mocks.createPricingRule.mockImplementation((_venue: string, body: { readonly name: string }) => Promise.resolve(rule({ id: `new-${body.name}`, ...body, amount: "10.00" } as Partial<DeskRule>)));
    await openDesk();
    for (const [name, vat] of [["Tea", ""], ["Book fair", "zero"]] as const) {
      fireEvent.click(screen.getAllByRole("button", { name: "Add a rate" })[0] as HTMLElement);
      await screen.findByRole("form", { name: "Add a rate" });
      type("Name, as the price list shows it", name);
      type("Price, £", "10");
      type("VAT", vat);
      expect([name, screen.queryByText(KEPT) !== null]).toEqual([name, vat !== ""]);
      press("Save rate");
      expect(await screen.findByText(`Saved “${name}”.`)).toBeTruthy();
    }
    expect(mocks.createPricingRule.mock.calls.map(([, sent]) => (sent as { readonly vatTreatment: unknown }).vatTreatment)).toEqual([null, "zero"]);
  });

  it("is said not to be saved where the rate was kept without it, and only there", async () => {
    const without = "The VAT you chose was not saved with it.";
    await openDesk();
    await change();
    type("VAT", "exempt");
    type("Price, £", "2950");
    mocks.updatePricingRule.mockResolvedValueOnce(rule({ amount: "2950.00", vatTreatment: undefined }));
    press("Save change");
    expect((await screen.findByText(without)).closest("[role=status]")?.textContent).toBe(`Saved “Evening hire”.${without}Done`);
    await change();
    type("Price, £", "3000");
    mocks.updatePricingRule.mockResolvedValueOnce(rule({ amount: "3000.00", vatTreatment: "zero" }));
    press("Save change");
    await waitFor(() => { expect(screen.queryByText(without)).toBeNull(); });
    expect(screen.getByText("Saved “Evening hire”.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Add a rate" })[0] as HTMLElement);
    await screen.findByRole("form", { name: "Add a rate" });
    type("Name, as the price list shows it", "Book fair");
    type("Price, £", "10");
    type("VAT", "exempt");
    mocks.createPricingRule.mockResolvedValueOnce(rule({ id: "book-fair", name: "Book fair", vatTreatment: null }));
    press("Save rate");
    expect(await screen.findByText(without)).toBeTruthy();
  });

  it("follows the venue's usual when a colleague changes that while the form is open, and keeps what was typed", async () => {
    await openDesk();
    await change();
    type("Price, £", "2950");
    mocks.getPricingDesk.mockResolvedValue(desk({ basis: "added", usualTreatment: "reduced" }));
    await lookAgain();
    await waitFor(() => { expect(chosen()).toBe("As usual (5%)"); });
    expect(headLine()).toContain("Prices are before VAT, 5% unless a price says otherwise.");
    expect(screen.getByLabelText<HTMLInputElement>("Price, £").value).toBe("2950");
    // The connection back is another moment to look.
    mocks.getPricingDesk.mockResolvedValue(desk({ basis: "not_registered" }));
    await act(async () => { window.dispatchEvent(new Event("online")); await Promise.resolve(); });
    await waitFor(() => { expect(vatField()).toBeNull(); });
    expect(screen.getByLabelText<HTMLInputElement>("Price, £").value).toBe("2950");
    // With no form open the list is not read again for a look at it.
    const reads = mocks.getPricingDesk.mock.calls.length;
    press("Discard changes");
    await lookAgain();
    expect(mocks.getPricingDesk).toHaveBeenCalledTimes(reads);
  });

  it("stands beside a colleague's when both have changed it, and is saved over it only at a second press", async () => {
    await openDesk();
    await change();
    type("VAT", "exempt");
    const theirs = rule({ vatTreatment: "zero", updatedAt: new Date(Date.now() - 60_000).toISOString() });
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(409, "This rate was changed elsewhere.", "PRICING_RULE_CHANGED_SINCE_SEEN", { fields: ["vatTreatment"], rule: theirs }));
    mocks.getPricingDesk.mockResolvedValue(desk(INCLUDED, [theirs, morning]));
    press("Save change");
    expect((await screen.findByRole("alert")).textContent).toMatch(/so nothing was saved\. The saved version is shown beside yours\.$/u);
    const beside = screen.getByText("Saved elsewhere: 0%");
    expect(vatField()?.getAttribute("aria-describedby")?.split(" ")).toContain(beside.id);
    expect(chosen()).toBe("Exempt");
    expect(screen.getByText("VAT: 0% becomes Exempt.")).toBeTruthy();
    mocks.updatePricingRule.mockResolvedValue(rule({ vatTreatment: "exempt" }));
    press("Save change");
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(mocks.updatePricingRule.mock.calls.at(-1)).toEqual([VENUE, EVENING, { vatTreatment: "exempt", seen: { vatTreatment: "zero" } }]);
  });
});

describe("a change whose answer never came, once the list has been read again", () => {
  const NOT_THERE = "No answer came to that save, and the price list, read again just now, does not have it. What you typed is still here: save again.";
  /** The change sent and lost, with the list still on its way. */
  async function lose(vat = "exempt"): Promise<(list: Desk | Error) => Promise<void>> {
    await openDesk();
    await change();
    type("VAT", vat);
    mocks.updatePricingRule.mockRejectedValueOnce(noAnswer());
    let settle: (list: Desk | Error) => void = () => undefined;
    mocks.getPricingDesk.mockReturnValueOnce(new Promise((resolve, reject) => { settle = (list) => { if (list instanceof Error) reject(list); else resolve(list); }; }));
    press("Save change");
    expect((await screen.findByRole("alert")).textContent).toMatch(/^No answer came, so nobody can tell yet whether this was saved\./u);
    return async (list) => { await act(async () => { settle(list); await Promise.resolve(); }); };
  }
  const stored = (vatTreatment: PricingRule["vatTreatment"]): Desk => desk(INCLUDED, [rule({ vatTreatment }), morning]);

  it("is said to be saved where the list has it", async () => {
    const read = await lose();
    await read(stored("exempt"));
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("form")).toBeNull();
    expect(row("Evening hire").textContent).toContain("Exempt from VAT");
  });

  it("is said not to be there where the list does not have it, with the words kept for another press", async () => {
    const read = await lose();
    await read(stored(null));
    await waitFor(() => { expect(screen.getByRole("alert").textContent).toBe(NOT_THERE); });
    expect(chosen()).toBe("Exempt");
    // It is said of that press alone: the next one starts afresh.
    mocks.updatePricingRule.mockResolvedValue(rule({ vatTreatment: "exempt" }));
    mocks.getPricingDesk.mockResolvedValue(stored("exempt"));
    press("Save change");
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(screen.queryByText(NOT_THERE)).toBeNull();
  });

  it.each([["there", "exempt"], ["not there", null]] as const)("is settled the same where the answer came and was cut short: %s", async (_, vat) => {
    await openDesk();
    await change();
    type("VAT", "exempt");
    mocks.updatePricingRule.mockRejectedValueOnce(new Error("No clear answer came back. It may or may not have gone through."));
    mocks.getPricingDesk.mockResolvedValue(stored(vat));
    press("Save change");
    if (vat === null) await waitFor(() => { expect(screen.getByRole("alert").textContent).toBe(NOT_THERE); });
    else expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
  });

  it("keeps what was typed since the press, over the rate as it was saved", async () => {
    const read = await lose();
    type("Price, £", "2950");
    await read(stored("exempt"));
    // "Saved" is not said over a price that is not.
    await waitFor(() => { expect(screen.getByRole("alert").textContent).toBe(LANDED_SINCE); });
    expect(screen.queryByText(/^Saved/u)).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Price, £").value).toBe("2950");
    expect(screen.queryByText(/^VAT: /u)).toBeNull();
  });

  it("stays unknown while the list cannot be read, and is settled by the next reading that comes", async () => {
    const read = await lose();
    await read(noAnswer());
    expect(screen.getByRole("alert").textContent).toMatch(/^No answer came, so nobody can tell yet/u);
    mocks.getPricingDesk.mockResolvedValue(stored("exempt"));
    await lookAgain();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is asked after by nobody once its words were let go, unless it was saved after all", async () => {
    const letGo = async (then: Desk): Promise<void> => {
      const read = await lose();
      press("Discard changes");
      await read(then);
      await waitFor(() => { expect(screen.queryByText("Reading the price list again…")).toBeNull(); });
    };
    await letGo(stored(null));
    expect(screen.queryByText(/does not have it/u)).toBeNull();
    expect(screen.getByText(`“Evening hire”: ${MAY_STILL_STAND}`)).toBeTruthy();
    cleanup();
    forgetAllDeskWords();
    await letGo(stored("exempt"));
    expect(screen.getByText("Saved “Evening hire”.")).toBeTruthy();
  });

  /** The next reading of the list, which comes when it is told to. */
  function hold(): (list: Desk) => Promise<void> {
    let settle: (list: Desk) => void = () => undefined;
    mocks.getPricingDesk.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    return async (list) => { await act(async () => { settle(list); await Promise.resolve(); }); };
  }

  it("is not forgotten for another rate saved before the list has come", async () => {
    await lose();
    fireEvent.click(row("Morning hire"));
    fireEvent.click(await screen.findByRole("button", { name: "Change this rate" }));
    type("Price, £", "950");
    mocks.updatePricingRule.mockResolvedValueOnce({ ...morning, amount: "950.00" });
    const read = hold();
    press("Save change");
    expect(await screen.findByText("Saved “Morning hire”.")).toBeTruthy();
    await read(desk(INCLUDED, [rule(), { ...morning, amount: "950.00" }]));
    expect(await screen.findByText(`“Evening hire”: ${NOT_THERE}`)).toBeTruthy();
    // And its words wait where the desk lists what is not saved.
    expect(screen.getByText("Not saved yet:")).toBeTruthy();
  });

  it.each([
    { ends: "both are there", now: ["exempt", "zero"], says: "Saved “Evening hire”. Saved “Morning hire”." },
    { ends: "neither is", now: [null, "exempt"], says: `“Evening hire”: ${NOT_THERE} “Morning hire”: ${NOT_THERE}` },
    { ends: "the first is not", now: [null, "zero"], says: `“Evening hire”: ${NOT_THERE} Saved “Morning hire”.` },
  ] as const)("is said of each of two, one after the other on a slow line, when $ends", async ({ now, says }) => {
    await lose();
    fireEvent.click(row("Morning hire"));
    fireEvent.click(await screen.findByRole("button", { name: "Change this rate" }));
    type("VAT", "zero");
    mocks.updatePricingRule.mockRejectedValueOnce(noAnswer());
    const read = hold();
    press("Save change");
    expect((await screen.findByRole("alert")).textContent).toMatch(/^No answer came, so nobody can tell yet/u);
    press("Close");
    await read(desk(INCLUDED, [rule({ vatTreatment: now[0] }), { ...morning, vatTreatment: now[1] }]));
    expect(await screen.findByText(says)).toBeTruthy();
  });

  it("leaves the word to the next press, where the same rate is being saved again as the list comes", async () => {
    const read = await lose();
    type("VAT", "zero");
    let answer: (saved: PricingRule) => void = () => undefined;
    mocks.updatePricingRule.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    mocks.getPricingDesk.mockResolvedValue(stored("zero"));
    press("Save change");
    await read(stored(null));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
    await act(async () => { answer(rule({ vatTreatment: "zero" })); await Promise.resolve(); });
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
  });

  it("is not settled by a list that was asked for before it", async () => {
    await openDesk();
    await change();
    type("VAT", "exempt");
    const before = hold();
    await lookAgain();
    const after = hold();
    mocks.updatePricingRule.mockRejectedValueOnce(noAnswer());
    press("Save change");
    expect((await screen.findByRole("alert")).textContent).toMatch(/^No answer came, so nobody can tell yet/u);
    await before(stored(null));
    expect(screen.getByRole("alert").textContent).toMatch(/^No answer came, so nobody can tell yet/u);
    await after(stored("exempt"));
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
  });

  it("goes by name to somebody who has opened another rate since", async () => {
    const read = await lose();
    fireEvent.click(row("Morning hire"));
    await read(stored(null));
    expect(await screen.findByText(`“Evening hire”: ${NOT_THERE}`)).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Rate: Morning hire" })).toBeTruthy();
    // It lands after all.
    mocks.getPricingDesk.mockResolvedValue(stored("exempt"));
    await lookAgain();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(screen.queryByText(/does not have it/u)).toBeNull();
    expect(screen.getByRole("complementary", { name: "Rate: Morning hire" })).toBeTruthy();
  });

  /** The price sent and lost, with the list read once without it. */
  async function missing(): Promise<void> {
    const read = await lose();
    await read(stored(null));
    await waitFor(() => { expect(screen.getByRole("alert").textContent).toBe(NOT_THERE); });
  }

  it("is said to be saved by a later list that has it, and the word that it is not there goes", async () => {
    await missing();
    await lookAgain();
    expect(screen.getByRole("alert").textContent).toBe(NOT_THERE);
    mocks.getPricingDesk.mockResolvedValue(stored("exempt"));
    await lookAgain();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect([screen.queryByRole("alert"), screen.queryByRole("form")]).toEqual([null, null]);
    expect(unsavedWordsNamed("u1")).toEqual([]);
    // Settled, the list is not read again for a look at it.
    const reads = mocks.getPricingDesk.mock.calls.length;
    await lookAgain();
    expect(mocks.getPricingDesk).toHaveBeenCalledTimes(reads);
  });

  it("can still come to be once its words were let go, and that is said, and then what became of it", async () => {
    await missing();
    press("Discard changes");
    const open = `“Evening hire”: ${MAY_STILL_STAND}`;
    expect(screen.getByText(open)).toBeTruthy();
    await lookAgain();
    expect(screen.getByText(open)).toBeTruthy();
    mocks.getPricingDesk.mockResolvedValue(stored("exempt"));
    await lookAgain();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(screen.queryByText(open)).toBeNull();
  });

  it("is waited for no longer once a colleague's change stands in its way", async () => {
    await missing();
    mocks.getPricingDesk.mockResolvedValue(stored("zero"));
    await lookAgain();
    await waitFor(() => { expect(row("Evening hire").textContent).toContain("0% VAT"); });
    press("Discard changes");
    expect(screen.queryByText(new RegExp(MAY_STILL_STAND, "u"))).toBeNull();
    const reads = mocks.getPricingDesk.mock.calls.length;
    await lookAgain();
    expect(mocks.getPricingDesk).toHaveBeenCalledTimes(reads);
  });

  it("has no words to speak of once they are typed back, only that it can still come to be", async () => {
    await missing();
    type("VAT", "");
    expect(screen.getByRole("alert").textContent).toBe(MAY_STILL_STAND);
    type("VAT", "exempt");
    expect(screen.getByRole("alert").textContent).toBe(NOT_THERE);
  });

  it("is still known after another press that was refused, whose own word stays until then", async () => {
    await missing();
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    press("Save change");
    await waitFor(() => { expect(screen.getByRole("alert").textContent).toMatch(/sign in again/u); });
    await lookAgain();
    expect(screen.getByRole("alert").textContent).toMatch(/sign in again/u);
    mocks.getPricingDesk.mockResolvedValue(stored("exempt"));
    await lookAgain();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is still known when it was let go and something else of the rate was saved since", async () => {
    await missing();
    press("Discard changes");
    await change();
    type("Price, £", "2950");
    mocks.updatePricingRule.mockResolvedValueOnce(rule({ amount: "2950.00" }));
    mocks.getPricingDesk.mockResolvedValue(desk(INCLUDED, [rule({ amount: "2950.00" }), morning]));
    press("Save change");
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    press("Done");
    mocks.getPricingDesk.mockResolvedValue(desk(INCLUDED, [rule({ amount: "2950.00", vatTreatment: "exempt" }), morning]));
    await lookAgain();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(row("Evening hire").textContent).toContain("Exempt from VAT");
  });

  describe("with another price typed over it", () => {
    const at = (amount: string): Desk => desk(INCLUDED, [rule({ amount }), morning]);
    async function typedOver(): Promise<(list: Desk) => Promise<void>> {
      await openDesk();
      await change();
      type("Price, £", "2950");
      mocks.updatePricingRule.mockRejectedValueOnce(noAnswer());
      const read = hold();
      press("Save change");
      await screen.findByRole("alert");
      type("Price, £", "3000");
      return read;
    }
    const beside = (): string | null | undefined => document.getElementById(screen.getByLabelText("Price, £").getAttribute("aria-describedby") ?? "")?.textContent;

    it("is the person's own, there as in the form, and a colleague's later price is the colleague's", async () => {
      const read = await typedOver();
      await read(at("2950.00"));
      await waitFor(() => { expect(screen.getByRole("alert").textContent).toBe(LANDED_SINCE); });
      expect(beside()).toBe("Your £2,950 was saved.");
      expect(screen.queryByText(/^Saved/u)).toBeNull();
      mocks.getPricingDesk.mockResolvedValue(at("3100.00"));
      await lookAgain();
      await waitFor(() => { expect(beside()).toBe("Saved elsewhere: £3,100"); });
      expect(screen.getByRole("alert").textContent).toBe(LANDED_SINCE);
      // The colleague puts back what was there first, and what was typed is let go. It was saved once: nothing is left to wait for.
      mocks.getPricingDesk.mockResolvedValue(at("2800.00"));
      await lookAgain();
      await waitFor(() => { expect(row("Evening hire").textContent).toContain("£2,800"); });
      press("Discard changes");
      expect(screen.queryByText(/No answer came/u)).toBeNull();
    });

    it("is the person's own where the second press was refused, and what was said of that stays", async () => {
      const read = await typedOver();
      await read(at("2800.00"));
      mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
      press("Save change");
      await waitFor(() => { expect(screen.getByRole("alert").textContent).toMatch(/sign in again/u); });
      mocks.getPricingDesk.mockResolvedValue(at("2950.00"));
      await lookAgain();
      await waitFor(() => { expect(beside()).toBe("Your £2,950 was saved."); });
      expect(screen.getByRole("alert").textContent).toMatch(/sign in again/u);
    });

    it("is the person's own too where the second press was lost as well and only the first is there", async () => {
      await typedOver();
      mocks.updatePricingRule.mockRejectedValueOnce(noAnswer());
      const read = hold();
      press("Save change");
      await screen.findByRole("alert");
      await read(at("2950.00"));
      await waitFor(() => { expect(screen.getByRole("alert").textContent).toBe(NOT_THERE); });
      expect(beside()).toBe("Your £2,950 was saved.");
    });
  });

  describe("and the person had gone to another desk", () => {
    it("is settled as they come back: there, it is not listed as unsaved", async () => {
      await lose();
      cleanup();
      mocks.getPricingDesk.mockResolvedValue(stored("exempt"));
      await openDesk();
      expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
      expect(screen.queryByText("Not saved yet:")).toBeNull();
      expect(unsavedWordsNamed("u1")).toEqual([]);
    });

    it("is settled as they come back: not there, that is said by name, and later that it is after all", async () => {
      await lose();
      cleanup();
      mocks.getPricingDesk.mockResolvedValue(stored(null));
      await openDesk();
      expect(await screen.findByText(`“Evening hire”: ${NOT_THERE}`)).toBeTruthy();
      expect(screen.getByText("Not saved yet:")).toBeTruthy();
      mocks.getPricingDesk.mockResolvedValue(stored("exempt"));
      await lookAgain();
      expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
      expect(screen.queryByText("Not saved yet:")).toBeNull();
    });

    it("is settled on the desk they have come back to, where it ended without an answer only then", async () => {
      await openDesk();
      await change();
      type("VAT", "exempt");
      let fail: (error: unknown) => void = () => undefined;
      mocks.updatePricingRule.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
      press("Save change");
      cleanup();
      mocks.getPricingDesk.mockResolvedValue(stored("exempt"));
      await openDesk();
      await act(async () => { fail(noAnswer()); await Promise.resolve(); });
      expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
      expect(screen.queryByText("Not saved yet:")).toBeNull();
    });

    it("is nothing to another person who signs in on the same page, and still the first one's when they are back", async () => {
      const shown = render(<MemoryRouter><PricingDesk /></MemoryRouter>);
      await screen.findByTestId("pricing-summary");
      await change();
      type("VAT", "exempt");
      mocks.updatePricingRule.mockRejectedValueOnce(noAnswer());
      mocks.getPricingDesk.mockResolvedValue(stored(null));
      press("Save change");
      await waitFor(() => { expect(screen.getByRole("alert").textContent).toBe(NOT_THERE); });
      mocks.getPricingDesk.mockResolvedValue(stored("exempt"));
      signedIn.id = "u2";
      shown.rerender(<MemoryRouter><PricingDesk /></MemoryRouter>);
      await waitFor(() => { expect(row("Evening hire").textContent).toContain("Exempt from VAT"); });
      for (const words of [/No answer came/u, /^Saved/u, /Not saved yet/u]) expect(screen.queryByText(words)).toBeNull();
      expect(screen.queryByRole("form")).toBeNull();
      signedIn.id = "u1";
      shown.rerender(<MemoryRouter><PricingDesk /></MemoryRouter>);
      expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    });
  });
});

describe("the composer's price list", () => {
  it("says beside a price that its VAT is not the usual, and adds its line without another word of it", () => {
    const onAdd = openList([rule({ spaceId: null }), { ...morning, spaceId: null, otherVat: "exempt" }]);
    expect(screen.getByTestId(`price-${EVENING}`).textContent).toBe("Evening hire£2,800");
    expect(screen.getByTestId(`price-${MORNING}`).textContent).toBe("Morning hire£900Exempt from VAT");
    fireEvent.click(screen.getByTestId(`price-${MORNING}`));
    expect(onAdd.mock.calls.map(([offer]: readonly unknown[]) => (offer as { readonly line: unknown }).line)).toEqual([expect.objectContaining({ description: "Morning hire", quantity: "1", pounds: "900" })]);
    expect(screen.getByTestId("price-list-said").textContent).not.toMatch(/VAT/u);
    expect(screen.getByTestId("price-list").textContent?.match(/VAT/gu)).toHaveLength(1);
  });

  const PRICES = [rule({ spaceId: null }), { ...morning, spaceId: null, otherVat: "exempt" as const }];
  const withVat = (wholeBookingOccasions?: string[], basis: "included" | "added" = "included"): PriceListRates =>
    Object.assign([...PRICES], { vat: { ...INCLUDED, basis, ...(wholeBookingOccasions === undefined ? {} : { wholeBookingOccasions }) } });

  it("says once, for an event of an occasion with everything at one rate, what that is, and nothing beside a price", () => {
    const said: readonly (readonly [string, string])[] = [
      ["wedding", "For a wedding everything is at 20% VAT."], ["Drinks reception", "For a drinks reception everything is at 20% VAT."],
    ];
    for (const [occasion, words] of said) {
      openList(withVat(["wedding", "reception"]), { occasion });
      expect(screen.getByText(words)).toBeTruthy();
      // The usual, and that a price can say otherwise, are not so for this event.
      expect(screen.getByText("Prices include VAT.")).toBeTruthy();
      expect(screen.getByTestId("price-list").textContent).not.toContain("otherwise");
      expect(screen.getByTestId(`price-${MORNING}`).textContent).toBe("Morning hire£900");
      cleanup();
    }
  });

  it("says of prices before VAT what a quote makes of them, for an event with everything at one rate too", () => {
    for (const [occasion, first] of [["dinner", "Prices are before VAT, 20% unless a price says otherwise."], ["wedding", "Prices are before VAT."]] as const) {
      openList(withVat(["wedding"], "added"), { occasion });
      expect(screen.getByText(first)).toBeTruthy();
      expect(screen.getByText(ADDED_TO_QUOTE)).toBeTruthy();
      cleanup();
    }
    openList(withVat(["wedding"]), { occasion: "dinner" });
    expect(screen.queryByText(ADDED_TO_QUOTE)).toBeNull();
  });

  it("goes by the quote's tick, set or cleared by hand, before what the venue has for the occasion", () => {
    const usual = "Prices include VAT, 20% unless a price says otherwise.";
    for (const [occasion, whole, says, beside] of [
      ["dinner", true, ["Prices include VAT.", "Everything on this quote is at 20% VAT."], ""], ["dinner", false, [usual], "Exempt from VAT"],
      ["wedding", true, ["Prices include VAT.", "For a wedding everything is at 20% VAT."], ""], ["wedding", false, [usual], "Exempt from VAT"],
    ] as const) {
      openList(withVat(["wedding"]), { occasion }, whole);
      const words = [...screen.getByTestId("price-list").querySelectorAll("p")].map(({ textContent }) => textContent ?? "").filter((text) => /VAT/u.test(text));
      expect([occasion, whole, words]).toEqual([occasion, whole, says]);
      expect(screen.getByTestId(`price-${MORNING}`).textContent).toBe(`Morning hire£900${beside}`);
      cleanup();
    }
  });

  it.each([
    ["the venue has not named it", ["wedding"], "dinner"], ["nobody has said it", ["wedding"], null], ["it is in the booker's own words", ["wedding"], "Two weddings"],
    ["the venue took it off its list", [], "wedding"], ["an API from before does not say it", undefined, "wedding"],
  ])("says it of no other occasion, and each price its own: %s", (_why, occasions, occasion) => {
    openList(withVat(occasions), { occasion });
    expect(screen.getByTestId("price-list").textContent).not.toContain("everything");
    expect(screen.getByText("Prices include VAT, 20% unless a price says otherwise.")).toBeTruthy();
    expect(screen.getByTestId(`price-${MORNING}`).textContent).toBe("Morning hire£900Exempt from VAT");
  });
});
