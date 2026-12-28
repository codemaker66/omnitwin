import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { VAT_TREATMENTS } from "@omnitwin/types";
import type { PricingRule } from "../../../../api/pricing.js";
import type { DeskRule, PricingDesk as Desk } from "../../../../api/pricing-desk.js";
import { ApiError } from "../../../../api/client.js";
import { noticesBelongTo } from "../../../../stores/toast-store.js";
import { forgetAllDeskWords } from "../../desk-words.js";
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
const KEPT = "This is kept with the price. Quotes do not show VAT yet.";

const mocks = vi.hoisted(() => ({ getPricingDesk: vi.fn(), createPricingRule: vi.fn(), updatePricingRule: vi.fn() }));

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
  return { useAuthStore: Object.assign((selector: (state: { user: typeof user }) => unknown): unknown => selector({ user }), { getState: () => ({ user }) }) };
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

describe("the price list, by how the venue stands with VAT", () => {
  it.each([["included", INCLUDED, "Prices include VAT."], ["before VAT", ADDED, "Prices are before VAT."]] as const)(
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
    expect(headLine()).toBe("Prices are before VAT.");
    expect(screen.queryByRole("link")).toBeNull();
    expect(row("Morning hire").textContent).toContain("Exempt from VAT");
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

  it("follows the venue's usual when a colleague changes that while the form is open, and keeps what was typed", async () => {
    await openDesk();
    await change();
    type("Price, £", "2950");
    mocks.getPricingDesk.mockResolvedValue(desk({ basis: "added", usualTreatment: "reduced" }));
    await lookAgain();
    await waitFor(() => { expect(chosen()).toBe("As usual (5%)"); });
    expect(headLine()).toContain("Prices are before VAT.");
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

  it("keeps what was typed since the press, over the rate as it was saved", async () => {
    const read = await lose();
    type("Price, £", "2950");
    await read(stored("exempt"));
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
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
    expect(screen.queryByText(/No answer came/u)).toBeNull();
    cleanup();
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
  });
});

describe("the composer's price list", () => {
  function open(rules: readonly PricingRule[]): ReturnType<typeof vi.fn> {
    const onAdd = vi.fn(() => 1);
    render(<PriceList list={{ read: { status: "ready", venueId: VENUE, rules }, load: () => undefined }} event={{ spaceId: null, eventDate: "2027-06-05", guestCount: 120 }}
      rooms={[]} disabled={false} onAdd={onAdd} />);
    fireEvent.click(screen.getByTestId("price-list-toggle"));
    return onAdd;
  }

  it("says beside a price that its VAT is not the usual, and adds a line that says nothing of it", () => {
    const onAdd = open([rule({ spaceId: null }), { ...morning, spaceId: null, otherVat: "exempt" }]);
    expect(screen.getByTestId(`price-${EVENING}`).textContent).toBe("Evening hire£2,800");
    expect(screen.getByTestId(`price-${MORNING}`).textContent).toBe("Morning hire£900Exempt from VAT");
    fireEvent.click(screen.getByTestId(`price-${MORNING}`));
    expect(onAdd.mock.calls.map(([offer]: readonly unknown[]) => (offer as { readonly line: unknown }).line)).toEqual([expect.objectContaining({ description: "Morning hire", quantity: "1", pounds: "900" })]);
    expect(screen.getByTestId("price-list-said").textContent).not.toMatch(/VAT/u);
    expect(screen.getByTestId("price-list").textContent?.match(/VAT/gu)).toHaveLength(1);
  });
});
