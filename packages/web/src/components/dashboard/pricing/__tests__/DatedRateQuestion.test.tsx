import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PricingAdvice, PricingAdviceItem, RateReplaces } from "@omnitwin/types";
import type { DeskRule, PricingDesk as Desk } from "../../../../api/pricing-desk.js";
import { ApiError } from "../../../../api/client.js";
import { forgetAllDeskWords } from "../../desk-words.js";
import { PricingDesk } from "../PricingDesk.js";
import { RATE_CHANGES } from "./rate-changes.js";

// ---------------------------------------------------------------------------
// "Which charge does it take the place of?", asked on the Pricing desk of a
// rate for particular dates: answered by nobody but the person, from the list's own line, over a colleague's change and
// an answer that never came, and not at all beside a server from before.
// ---------------------------------------------------------------------------

const VENUE = "v1";
const HALL = "aaaaaaaa-0000-4000-8000-000000000001";
const SALOON = "aaaaaaaa-0000-4000-8000-000000000002";
const HIRE = "bbbbbbbb-0000-4000-8000-000000000001";
const CLEANING = "bbbbbbbb-0000-4000-8000-000000000002";
const HOGMANAY = "bbbbbbbb-0000-4000-8000-000000000003";
const QUESTION = "Which charge does it take the place of?";
const NEEDED = "Say which charge it takes the place of.";

const mocks = vi.hoisted(() => ({
  getPricingDesk: vi.fn(), getPricingAdvice: vi.fn(), createPricingRule: vi.fn(), updatePricingRule: vi.fn(), deletePricingRule: vi.fn(),
}));
vi.mock("../../../../api/pricing-desk.js", () => ({
  getPricingDesk: mocks.getPricingDesk, getPricingAdvice: mocks.getPricingAdvice, dismissPricingAdvice: vi.fn(), restorePricingAdvice: vi.fn(),
}));
vi.mock("../../../../api/pricing.js", async (importOriginal) => ({
  rateChangedSinceSeen: (await importOriginal<typeof import("../../../../api/pricing.js")>()).rateChangedSinceSeen,
  createPricingRule: mocks.createPricingRule, updatePricingRule: mocks.updatePricingRule, deletePricingRule: mocks.deletePricingRule, restorePricingRule: vi.fn(),
}));
vi.mock("../../../../api/competitor-watch.js", () => ({
  getCompetitorWatch: () => Promise.resolve({ today: "2027-03-01", timezone: "Europe/London", limit: 12, suggestedSetOffered: false, competitors: [] }),
  getMarketContext: () => Promise.resolve({ year: 2027, today: "2027-03-01", lines: [], more: 0, checkDue: 0 }),
}));
const authState = vi.hoisted(() => ({
  user: { id: "u1", role: "manager", platformRole: "none" as const, venueId: "v1" as string | null, email: "m@example.test", name: "Morag Baird" },
}));
vi.mock("../../../../stores/auth-store.js", () => ({
  useAuthStore: Object.assign(
    (selector: (state: { user: typeof authState.user | null }) => unknown): unknown => selector({ user: authState.user }),
    { getState: (): { user: typeof authState.user | null } => ({ user: authState.user }) },
  ),
}));

function rule(overrides: Partial<DeskRule> = {}): DeskRule {
  return {
    id: HIRE, venueId: VENUE, spaceId: HALL, name: "Evening hire", type: "flat_rate", amount: "2400.00", currency: "GBP",
    minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, appliesFrom: "19:00:00", appliesUntil: "00:30:00",
    isActive: true, validFrom: null, validTo: null, replaces: null,
    createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-10-17T13:32:00.000Z", deletedAt: null, history: [], ...overrides,
  };
}
const forIt = (ruleId: string): RateReplaces => ({ kind: "rate", ruleId });
const hire = rule();
const cleaning = rule({ id: CLEANING, name: "Evening cleaning", amount: "300.00" });
const hogmanay = (overrides: Partial<DeskRule> = {}): DeskRule =>
  rule({ id: HOGMANAY, name: "Evening hire, Hogmanay", amount: "4000.00", validFrom: "2027-12-31", validTo: "2027-12-31", createdAt: "2026-02-10T10:00:00.000Z", ...overrides });

function listIs(rules: readonly DeskRule[], overrides: Partial<Desk> = {}): void {
  mocks.getPricingDesk.mockResolvedValue({
    venue: { id: VENUE, name: "The Merchant House", timezone: "Europe/London" },
    rooms: [{ id: HALL, name: "Grand Hall" }, { id: SALOON, name: "Saloon" }],
    rules: [...rules], retired: [], setters: ["Morag Baird"], canSetPrices: true, ...overrides,
  } satisfies Desk);
}
function adviceIs(items: readonly PricingAdviceItem[]): void {
  mocks.getPricingAdvice.mockResolvedValue({
    computedAt: "2027-03-01T12:00:00.000Z", timezone: "Europe/London", from: "2027-03-02", through: "2028-08-31", recordsBegin: null,
    basis: { bookings: 0, enquiries: 0, acceptedQuoteLines: 0 }, conversion: null, checked: 0, rateHolds: 0, tooLittleHistory: 0, dismissed: 0,
    total: items.length, items: [...items],
  } satisfies PricingAdvice);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-01T12:00:00Z") });
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
  listIs([hire, cleaning]);
  adviceIs([]);
  mocks.createPricingRule.mockImplementation((_venue: string, body: { name: string }) => Promise.resolve(hogmanay({ name: body.name })));
  mocks.updatePricingRule.mockResolvedValue(hogmanay());
  mocks.deletePricingRule.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const mock of Object.values(mocks)) mock.mockReset();
});

const type = (label: string, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };
const question = (): HTMLElement => screen.getByRole("radiogroup", { name: QUESTION });
const choices = (): readonly string[] => within(question()).getAllByRole("radio").map((radio) => radio.closest("label")?.textContent ?? "");
const chosen = (): string | null => within(question()).queryByRole("radio", { checked: true })?.closest("label")?.textContent ?? null;
const choose = (label: string): void => { fireEvent.click(within(question()).getByRole("radio", { name: label })); };
const save = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("button", { name: /^Sav/u });
/** Every line above Save, said as it comes to somebody who cannot see it. */
const before = (): readonly string[] => {
  const heard = screen.queryByText("When you save")?.closest("[aria-live='polite']");
  return [...heard?.querySelectorAll(".enq-confirm__consequence") ?? []].map((line) => line.textContent ?? "");
};
/** What a screen reader is told of a control beside its name. */
const described = (element: HTMLElement): string => (element.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");

async function openDesk(): Promise<void> {
  render(<PricingDesk />);
  await screen.findByRole("heading", { name: /^Grand Hall/u });
}
/** Hogmanay as Morag puts it on the list, all but the question. */
async function addHogmanay(): Promise<void> {
  await openDesk();
  fireEvent.click(screen.getAllByRole("button", { name: "Add a rate" })[0] as HTMLElement);
  await screen.findByRole("form", { name: "Add a rate" });
  type("Name, as the price list shows it", "Evening hire, Hogmanay");
  type("Price, £", "4000");
  type("From", "19:00");
  type("Until", "00:30");
  expect(screen.queryByRole("radiogroup")).toBeNull();
  type("First date", "2027-12-31");
  type("Last date", "2027-12-31");
}
async function changeHogmanay(): Promise<void> {
  await openDesk();
  fireEvent.click(screen.getByRole("button", { name: /^Evening hire, Hogmanay, £/u }));
  fireEvent.click(await screen.findByRole("button", { name: "Change this rate" }));
  await screen.findByRole("form", { name: "Evening hire, Hogmanay" });
}
const sentNew = (): unknown => mocks.createPricingRule.mock.calls[0]?.[1];
const sentChanges = (): readonly unknown[] => mocks.updatePricingRule.mock.calls.map((call) => call[2] as unknown);

describe("a new rate for particular dates", () => {
  it("is asked of also where only one charge could be meant, and nothing is chosen for the person", async () => {
    listIs([cleaning]);
    await addHogmanay();
    expect(choices()).toEqual(["Evening cleaning, £300", "None: it is added on these dates"]);
    expect(chosen()).toBeNull();
    expect(described(question())).toBe(NEEDED);
    expect(save().disabled).toBe(true);
    choose("None: it is added on these dates");
    fireEvent.click(save());
    await waitFor(() => { expect(sentNew()).toMatchObject({ name: "Evening hire, Hogmanay", amount: 4000, replaces: { kind: "none" } }); });
  });

  it("cannot be saved while it could be for several, and says why, until somebody chooses", async () => {
    await addHogmanay();
    expect(choices()).toEqual(["Evening hire, £2,400", "Evening cleaning, £300", "None: it is added on these dates"]);
    expect(chosen()).toBeNull();
    expect(save().disabled).toBe(true);
    // Said at the foot, and by the question itself to somebody who cannot see it.
    expect(screen.getByText(NEEDED)).toBeTruthy();
    expect(question().getAttribute("aria-required")).toBe("true");
    expect(question().getAttribute("aria-invalid")).toBe("true");
    expect(described(question())).toBe(`${NEEDED} Any other charge stays on the quote, on its own line.`);
    expect(screen.getAllByRole("status").some((status) => status.textContent === `${QUESTION} Choose one before you save.`)).toBe(true);
    // Nothing is claimed of what it will replace, and Enter sends nothing.
    expect(screen.queryByText(/ it takes the place of “/u)).toBeNull();
    fireEvent.submit(screen.getByRole("form", { name: "Add a rate" }));
    expect(mocks.createPricingRule).not.toHaveBeenCalled();

    choose("Evening hire, £2,400");
    expect(chosen()).toBe("Evening hire, £2,400");
    expect(question().getAttribute("aria-invalid")).toBe("false");
    expect(screen.queryByText(NEEDED)).toBeNull();
    expect(screen.getByText("On Fri 31 Dec 2027 it takes the place of “Evening hire” (£2,400).")).toBeTruthy();
    expect(screen.getByText("“Evening cleaning” (£300) is charged as well.")).toBeTruthy();
    fireEvent.click(save());
    await waitFor(() => { expect(sentNew()).toMatchObject({ replaces: forIt(HIRE) }); });
    expect(mocks.createPricingRule).toHaveBeenCalledTimes(1);
  });

  it("can take no charge's place, and is added", async () => {
    await addHogmanay();
    choose("None: it is added on these dates");
    expect(screen.getByText("It takes no charge's place: it is added on its dates.")).toBeTruthy();
    expect(screen.getByText("“Evening hire” (£2,400) and “Evening cleaning” (£300) are charged as well.")).toBeTruthy();
    fireEvent.click(save());
    await waitFor(() => { expect(sentNew()).toMatchObject({ replaces: { kind: "none" } }); });
  });

  it("is not asked where there is nothing to take the place of, and says nothing of it when it is saved", async () => {
    await addHogmanay();
    choose("Evening cleaning, £300");
    type("Last date", "2028-01-01");
    expect(chosen()).toBe("Evening cleaning, £300");
    // For every date there is no question, and what was chosen is not sent.
    type("First date", "");
    type("Last date", "");
    expect(screen.queryByRole("radiogroup")).toBeNull();
    fireEvent.click(save());
    await waitFor(() => { expect(mocks.createPricingRule).toHaveBeenCalledTimes(1); });
    expect(sentNew()).not.toHaveProperty("replaces");
  });

  it("takes a choice back when the room is changed so that it no longer fits, says why, and chooses no other", async () => {
    const saloon = rule({ id: "bbbbbbbb-0000-4000-8000-000000000004", name: "Saloon hire", spaceId: SALOON, amount: "900.00" });
    listIs([hire, cleaning, saloon]);
    await addHogmanay();
    choose("Evening hire, £2,400");
    fireEvent.change(screen.getByLabelText("Room"), { target: { value: SALOON } });
    expect(choices()).toEqual(["Saloon hire, £900", "None: it is added on these dates"]);
    expect(chosen()).toBeNull();
    const why = "“Evening hire” is for another room, so it is no longer chosen.";
    expect(described(question())).toContain(why);
    expect(screen.getAllByRole("status").some((status) => status.textContent === `${QUESTION} ${why} Choose one before you save.`)).toBe(true);
    expect(save().disabled).toBe(true);
    choose("Saloon hire, £900");
    fireEvent.click(save());
    await waitFor(() => { expect(sentNew()).toMatchObject({ spaceId: SALOON, replaces: forIt(saloon.id) }); });
  });

  it("is asked nothing beside a server from before, which is sent nothing of it", async () => {
    const { replaces: _hire, ...oldHire } = hire;
    const { replaces: _cleaning, ...oldCleaning } = cleaning;
    listIs([oldHire, oldCleaning]);
    await addHogmanay();
    expect(screen.queryByRole("radiogroup")).toBeNull();
    // What that server does charge is still what is said.
    expect(screen.getByText("On Fri 31 Dec 2027 it takes the place of “Evening hire” (£2,400) and “Evening cleaning” (£300).")).toBeTruthy();
    fireEvent.click(save());
    await waitFor(() => { expect(mocks.createPricingRule).toHaveBeenCalledTimes(1); });
    expect(sentNew()).not.toHaveProperty("replaces");
  });

  it("made from a suggestion is for the rate the suggestion is about", async () => {
    adviceIs([{
      key: `${HIRE}:2027-06-12:raise`, kind: "raise", ruleId: HIRE, ruleName: "Evening hire", spaceId: HALL, roomName: "Grand Hall",
      date: "2027-06-12", dayPart: "Evening, 19:00–00:30", per: "booking", currency: "GBP", currentMinor: 240_000,
      lowMinor: 260_000, highMinor: 280_000, suggestedMinor: 270_000, reasons: [], records: 10, leadDays: 103, accept: "add_dated",
    }]);
    await openDesk();
    fireEvent.click(await screen.findByRole("button", { name: "Suggestions, 1" }));
    fireEvent.click(screen.getByRole("button", { name: /^Sat 12 Jun 2027, Evening hire/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Add a rate for this date at £2,700…" }));
    await screen.findByRole("form", { name: "Add a rate" });
    expect(chosen()).toBe("Evening hire, £2,400");
    expect(await screen.findByText("“Evening cleaning” (£300) is charged as well.")).toBeTruthy();
    fireEvent.click(save());
    await waitFor(() => { expect(sentNew()).toMatchObject({ amount: 2700, replaces: forIt(HIRE), adviceKey: `${HIRE}:2027-06-12:raise` }); });
  });
});

describe("a rate already on the list", () => {
  const ASKS = "It takes the place of 2 charges: Evening hire (£2,400) and Evening cleaning (£300). Say which one it is for.";

  it("that nobody has said of is asked about in the list, and its press opens the rate at that question", async () => {
    listIs([hire, cleaning, hogmanay()]);
    await openDesk();
    expect(screen.getAllByText(/Say which one it is for/u).map((line) => line.textContent)).toEqual([ASKS]);
    fireEvent.click(screen.getByRole("button", { name: "Say which charge, for Evening hire, Hogmanay" }));
    await screen.findByRole("form", { name: "Evening hire, Hogmanay" });
    expect(document.activeElement).toBe(within(question()).getAllByRole("radio")[0]);
    expect(save().disabled).toBe(true);
    listIs([hire, cleaning, hogmanay({ replaces: forIt(HIRE) })]);
    mocks.updatePricingRule.mockResolvedValue(hogmanay({ replaces: forIt(HIRE) }));
    choose("Evening hire, £2,400");
    fireEvent.click(save());
    // Quiet once it is said, and the rate's own panel has it.
    expect(await screen.findByText("It takes the place of “Evening hire” on its dates. “Evening cleaning” (£300) is charged as well.")).toBeTruthy();
    expect(screen.queryByText(ASKS)).toBeNull();
    expect(sentChanges()).toEqual([{ replaces: forIt(HIRE), seen: expect.objectContaining({ replaces: null }) as unknown }]);
  });

  it("is asked about nowhere for somebody who cannot set prices, nor beside a server from before", async () => {
    listIs([hire, cleaning, hogmanay()], { canSetPrices: false });
    await openDesk();
    expect(screen.queryByText(ASKS)).toBeNull();
    cleanup();
    listIs([hire, cleaning, hogmanay()].map(({ replaces: _said, ...old }) => old));
    await openDesk();
    expect(screen.queryByText(ASKS)).toBeNull();
  });

  it("whose charge has gone is asked about again, with the keyboard at the choice", async () => {
    listIs([cleaning, hogmanay({ replaces: forIt(HIRE) })], { retired: [{ ...hire, deletedAt: "2027-02-01T10:00:00.000Z" }] });
    await openDesk();
    expect(screen.getByText("The charge it was made for is no longer on the list on these dates. Say which one it is for now.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Say which charge, for Evening hire, Hogmanay" }));
    await screen.findByRole("form", { name: "Evening hire, Hogmanay" });
    expect(described(question())).toContain("The charge it was for is no longer on the list.");
    expect(chosen()).toBeNull();
    choose("None: it is added on these dates");
    fireEvent.click(save());
    await waitFor(() => { expect(sentChanges()).toEqual([{ replaces: { kind: "none" }, seen: expect.objectContaining({ replaces: forIt(HIRE) }) as unknown }]); });
  });

  it("of which nobody has said is asked about when something else of it is changed", async () => {
    listIs([hire, hogmanay()]);
    await changeHogmanay();
    type("Price, £", "4100");
    expect(chosen()).toBeNull();
    expect(save().disabled).toBe(true);
    choose("Evening hire, £2,400");
    fireEvent.click(save());
    await waitFor(() => { expect(sentChanges()).toEqual([expect.objectContaining({ amount: 4100, replaces: forIt(HIRE) }) as unknown]); });
  });

  it("keeps what it says when something else is changed, and sends nothing of it", async () => {
    listIs([hire, cleaning, hogmanay({ replaces: forIt(HIRE) })]);
    await changeHogmanay();
    expect(chosen()).toBe("Evening hire, £2,400");
    type("Price, £", "4100");
    fireEvent.click(save());
    await waitFor(() => { expect(mocks.updatePricingRule).toHaveBeenCalledTimes(1); });
    expect(sentChanges()[0]).not.toHaveProperty("replaces");
  });

  it("made one for every date is for no charge any more", async () => {
    listIs([hire, cleaning, hogmanay({ replaces: forIt(HIRE) })]);
    await changeHogmanay();
    type("First date", "");
    type("Last date", "");
    expect(screen.queryByRole("radiogroup")).toBeNull();
    fireEvent.click(save());
    await waitFor(() => { expect(sentChanges()).toEqual([expect.objectContaining({ validFrom: null, validTo: null, replaces: null }) as unknown]); });
  });

  it("can be paused before anybody has said", async () => {
    listIs([hire, cleaning, hogmanay()]);
    await changeHogmanay();
    fireEvent.click(screen.getByRole("checkbox", { name: "Offer this rate in quotes and estimates" }));
    expect(chosen()).toBeNull();
    fireEvent.click(save());
    await waitFor(() => { expect(sentChanges()).toEqual([{ isActive: false, seen: { isActive: true } }]); });
  });

  it("is named before the charge it was made for is retired", async () => {
    listIs([hire, cleaning, hogmanay({ replaces: forIt(HIRE) })]);
    await openDesk();
    fireEvent.click(screen.getByRole("button", { name: /^Evening hire, £2,400/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Retire…" }));
    expect(screen.getByText(/ “Evening hire, Hogmanay” was made for it: the list will ask which charge that one is for now\. Until somebody says, it keeps “Evening cleaning” \(£300\) off its dates\.$/u)).toBeTruthy();
  });
});

describe("a charge put on the list after a rate for fewer dates was told what it is for", () => {
  const SAID = "“Evening hire, Hogmanay” (£4,000, 31 Dec 2027 only) is charged as well as this rate: it takes the place of “Evening cleaning”, not of this one.";
  const NEXT = "If it should take the place of this rate, open it and say so.";

  it("says before it is saved that both are charged, and says it again on both rates", async () => {
    const told = hogmanay({ replaces: forIt(CLEANING) });
    listIs([cleaning, told]);
    await openDesk();
    fireEvent.click(screen.getAllByRole("button", { name: "Add a rate" })[0] as HTMLElement);
    await screen.findByRole("form", { name: "Add a rate" });
    type("Name, as the price list shows it", "Evening hire");
    type("Price, £", "2400");
    type("From", "19:00");
    type("Until", "00:30");
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getByText(SAID)).toBeTruthy();
    expect(screen.getByText(NEXT)).toBeTruthy();
    // Read out as it came, and not a second time with Save.
    expect(before()).toEqual(expect.arrayContaining([SAID, NEXT]));
    expect(described(save())).toBe("");
    listIs([hire, cleaning, told]);
    mocks.createPricingRule.mockResolvedValue(hire);
    fireEvent.click(save());
    expect(await screen.findByText(`${SAID} ${NEXT}`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Evening hire, Hogmanay, £/u }));
    expect(await screen.findByText("It takes the place of “Evening cleaning” on its dates. “Evening hire” (£2,400) is charged as well.")).toBeTruthy();
  });

  it("says of a charge typed after the year's hire that it is left off on those dates, before it is saved, on its panel and in the list", async () => {
    const year = hogmanay({ name: "Evening hire 2027", amount: "2400.00", validFrom: "2027-01-01", validTo: "2027-12-31" });
    const TAKEN = "“Evening hire 2027” (£2,400, 1 Jan 2027 to 31 Dec 2027) takes the place of this rate on its dates: nobody has said which charge it is for.";
    const OPEN = "If this rate should be charged then too, open that one and say which charge it is for.";
    listIs([year]);
    await openDesk();
    fireEvent.click(screen.getAllByRole("button", { name: "Add a rate" })[0] as HTMLElement);
    await screen.findByRole("form", { name: "Add a rate" });
    type("Name, as the price list shows it", "Evening cleaning");
    type("Price, £", "300");
    type("From", "19:00");
    type("Until", "00:30");
    expect(before()).toEqual(expect.arrayContaining([TAKEN, OPEN]));
    const added = { ...cleaning, createdAt: "2027-03-01T12:00:00.000Z" };
    listIs([year, added]);
    mocks.createPricingRule.mockResolvedValue(added);
    fireEvent.click(save());
    expect(await screen.findByText(`${TAKEN} ${OPEN}`)).toBeTruthy();
    expect(screen.getByText("It takes the place of Evening cleaning (£300), a charge added after it. Say which one it is for.")).toBeTruthy();
  });

  it("sends nobody to change a rate who does not set prices", async () => {
    listIs([hogmanay({ replaces: { kind: "none" } }), hire], { canSetPrices: false });
    await openDesk();
    fireEvent.click(screen.getByRole("button", { name: /^Evening hire, £2,400/u }));
    expect(await screen.findByText("“Evening hire, Hogmanay” (£4,000, 31 Dec 2027 only) is charged as well as this rate: it takes no charge's place.")).toBeTruthy();
    expect(screen.queryByText(/open it and say so/u)).toBeNull();
  });

  it("says before a charge is moved to another room that the rate made for it will miss it", async () => {
    listIs([hire, cleaning, hogmanay({ replaces: forIt(HIRE) })]);
    await openDesk();
    fireEvent.click(screen.getByRole("button", { name: /^Evening hire, £2,400/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Change this rate" }));
    await screen.findByRole("form", { name: "Evening hire" });
    fireEvent.change(screen.getByRole("combobox", { name: /^Room/u }), { target: { value: SALOON } });
    expect(before()).toContain("“Evening hire, Hogmanay” was made for this rate and will not find it on its dates: the list will ask which charge it is for. Until somebody says, it keeps “Evening cleaning” (£300) off its dates.");
  });

  it("says it of one that comes back from Retired, before it is offered again", async () => {
    listIs([{ ...hire, isActive: false }, cleaning, hogmanay({ replaces: { kind: "none" } })]);
    await openDesk();
    fireEvent.click(screen.getByRole("button", { name: /^Not in use/u }));
    fireEvent.click(await screen.findByRole("button", { name: /^Evening hire, £2,400/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Change this rate" }));
    await screen.findByRole("form", { name: "Evening hire" });
    // Lines that a form opens with come a moment after it.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 200); }); });
    expect(screen.queryByText(/ is charged as well as this rate/u)).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Offer this rate in quotes and estimates" }));
    expect(screen.getByText("“Evening hire, Hogmanay” (£4,000, 31 Dec 2027 only) is charged as well as this rate: it takes no charge's place.")).toBeTruthy();
  });
});

describe("what is said of the venue's other rates before a change is saved", () => {
  // The same table is held against the form under Admin (AdminPanel.test.tsx).
  it.each(RATE_CHANGES)("$change", async ({ rates, of, typed, lines }) => {
    listIs(rates);
    await openDesk();
    if (of === null) fireEvent.click(screen.getAllByRole("button", { name: "Add a rate" })[0] as HTMLElement);
    else {
      if (!of.isActive) fireEvent.click(screen.getByRole("button", { name: /^Not in use/u }));
      fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${of.name}, £`, "u") }));
      fireEvent.click(await screen.findByRole("button", { name: "Change this rate" }));
    }
    await screen.findByRole("form", { name: of?.name ?? "Add a rate" });
    if (typed.price !== undefined) type("Price, £", typed.price);
    if (typed.name !== undefined) type("Name, as the price list shows it", typed.name);
    if (typed.room !== undefined) type("Room", typed.room);
    if (typed.charged !== undefined) type("Charged", typed.charged);
    if (typed.from !== undefined) type("From", typed.from);
    if (typed.until !== undefined) type("Until", typed.until);
    const [itself, ...ofTheOthers] = before();
    expect(itself).toMatch(/^(?:Quotes made from now|It stays on the list but is not offered)/u);
    expect(ofTheOthers).toEqual(lines);
    expect(described(save())).toBe("");
  });

  it("is heard of a form that opens with it, too", async () => {
    adviceIs([{
      key: `${HIRE}:2027-06-12:raise`, kind: "raise", ruleId: HIRE, ruleName: "Evening hire", spaceId: HALL, roomName: "Grand Hall",
      date: "2027-06-12", dayPart: "Evening, 19:00–00:30", per: "booking", currency: "GBP", currentMinor: 240_000,
      lowMinor: 260_000, highMinor: 280_000, suggestedMinor: 270_000, reasons: [], records: 10, leadDays: 103, accept: "add_dated",
    }]);
    await openDesk();
    fireEvent.click(await screen.findByRole("button", { name: "Suggestions, 1" }));
    fireEvent.click(screen.getByRole("button", { name: /^Sat 12 Jun 2027, Evening hire/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Add a rate for this date at £2,700…" }));
    const form = await screen.findByRole("form", { name: "Add a rate" });
    // What is there from the first is read out by nothing: the lines come into their place after it.
    const place = [...form.querySelectorAll("[aria-live='polite']")].find((region) => region.textContent === "");
    expect(place).toBeTruthy();
    await waitFor(() => { expect(before()).toContain("“Evening cleaning” (£300) is charged as well."); });
    expect(place?.textContent).toContain("When you save");
  });

  it("promises that any other charge stays only where it does", async () => {
    const STAYS = "Any other charge stays on the quote, on its own line.";
    const year = (id: string, name: string): DeskRule => rule({ id, name, validFrom: "2027-01-01", validTo: "2027-12-31", createdAt: "2026-01-20T10:00:00.000Z" });
    listIs([hire, year("bbbbbbbb-0000-4000-8000-000000000006", "Evening hire 2027"), year("bbbbbbbb-0000-4000-8000-000000000007", "Evening cleaning 2027")]);
    await addHogmanay();
    expect(choices()).toHaveLength(3);
    expect(screen.queryByText(STAYS)).toBeNull();
    fireEvent.click(within(question()).getAllByRole("radio")[0] as HTMLElement);
    expect(screen.queryByText(STAYS)).toBeNull();
    expect(before()).toContain("“Evening hire 2027” keeps “Evening hire” (£2,400) off these dates, and this rate with it.");
    cleanup();
    forgetAllDeskWords();
    listIs([hire, cleaning]);
    await addHogmanay();
    expect(screen.getByText(STAYS)).toBeTruthy();
  });

  it("asks in the list of the rate that stands in the way of what was said of another", async () => {
    const year = rule({ id: "bbbbbbbb-0000-4000-8000-000000000006", name: "Evening hire 2027", validFrom: "2027-01-01", validTo: "2027-12-31", createdAt: "2026-01-20T10:00:00.000Z" });
    listIs([cleaning, year, hogmanay({ replaces: forIt(year.id) })]);
    await openDesk();
    expect(screen.getByText("Nobody has said which charge it is for, so “Evening cleaning” (£300) is off on the dates of “Evening hire, Hogmanay” too. Say which one it is for.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Evening hire, Hogmanay, £/u }));
    expect(await screen.findByText("It takes the place of “Evening hire 2027” on its dates. “Evening hire 2027” keeps “Evening cleaning” (£300) off these dates, and this rate with it. Say in “Evening hire 2027” which charge it is for.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Say which charge, for Evening hire 2027" }));
    await screen.findByRole("form", { name: "Evening hire 2027" });
    expect(choices()).toEqual(["Evening cleaning, £300", "None: it is added on these dates"]);
  });

  it("sends nobody in a circle whose account is of no venue", async () => {
    authState.user = { ...authState.user, venueId: null };
    try {
      render(<PricingDesk />);
      const words = (await screen.findByText(/^Prices are kept for each venue/u)).textContent ?? "";
      expect(words).toContain("A Venviewer administrator can change a price from Admin. Only the venue's own people can say which charge a rate for particular dates is for.");
      expect(words).not.toContain("any venue's prices from Admin");
    } finally {
      authState.user = { ...authState.user, venueId: VENUE };
    }
  });
});

describe("two at once, and answers that do not come", () => {
  it("says that the charge has been retired meanwhile, reads the list again, and has the choice made anew", async () => {
    await addHogmanay();
    choose("Evening hire, £2,400");
    mocks.createPricingRule.mockRejectedValueOnce(new ApiError(409, "“Evening hire” has been retired, so this rate cannot take its place. Nothing was saved.", "RATE_CANNOT_REPLACE"));
    listIs([cleaning, rule({ id: "bbbbbbbb-0000-4000-8000-000000000005", name: "Evening hire, new price", amount: "2600.00" })]);
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toBe("“Evening hire” has been retired, so this rate cannot take its place. Nothing was saved.");
    await waitFor(() => { expect(choices()).toEqual(["Evening cleaning, £300", "Evening hire, new price, £2,600", "None: it is added on these dates"]); });
    expect(chosen()).toBeNull();
    expect(described(question())).toContain("The charge it was for is no longer on the list.");
    // What was typed is all there.
    expect(screen.getByLabelText<HTMLInputElement>("Price, £").value).toBe("4000");
    choose("Evening hire, new price, £2,600");
    fireEvent.click(save());
    await waitFor(() => { expect(mocks.createPricingRule).toHaveBeenCalledTimes(2); });
    expect(mocks.createPricingRule.mock.calls[1]?.[1]).toMatchObject({ replaces: forIt("bbbbbbbb-0000-4000-8000-000000000005") });
  });

  /** The refusal, with the rate as a colleague left it; the list reads the same from then on. */
  function saidMeanwhile(fields: readonly string[], now: Partial<DeskRule>): void {
    const theirs = hogmanay({ updatedAt: "2027-03-01T11:59:00.000Z", ...now });
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(409, "Changed since.", "PRICING_RULE_CHANGED_SINCE_SEEN", { fields, rule: theirs }));
    listIs([hire, cleaning, theirs]);
  }

  it("shows what a colleague has said of it beside this person's own choice", async () => {
    listIs([hire, cleaning, hogmanay()]);
    await changeHogmanay();
    choose("Evening hire, £2,400");
    saidMeanwhile(["replaces"], { replaces: forIt(CLEANING) });
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toMatch(/so nothing was saved\. The saved version is shown beside yours\.$/u);
    expect(chosen()).toBe("Evening hire, £2,400");
    expect(described(question())).toContain("Saved elsewhere: Evening cleaning");
    fireEvent.click(save());
    await waitFor(() => { expect(mocks.updatePricingRule).toHaveBeenCalledTimes(2); });
    expect(sentChanges()[1]).toMatchObject({ replaces: forIt(HIRE), seen: { replaces: forIt(CLEANING) } });
  });

  it("claims no choice of this person's where the answer went with the dates", async () => {
    listIs([hire, cleaning, hogmanay({ replaces: forIt(HIRE) })]);
    await changeHogmanay();
    type("First date", "");
    type("Last date", "");
    saidMeanwhile(["replaces"], { replaces: { kind: "none" } });
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toMatch(/so nothing was saved\. It now takes no charge's place\.$/u);
    expect(screen.queryByText(/^Saved elsewhere/u)).toBeNull();
  });

  it("knows its own earlier press again, whose answer was lost", async () => {
    listIs([hire, cleaning, hogmanay()]);
    await changeHogmanay();
    choose("Evening hire, £2,400");
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toMatch(/^No answer came, so nobody can tell yet whether this was saved\./u);
    // It had been stored; the list has not come back yet when a price goes with it.
    type("Price, £", "4100");
    saidMeanwhile(["replaces"], { replaces: forIt(HIRE) });
    mocks.updatePricingRule.mockResolvedValue(hogmanay({ amount: "4100.00", replaces: forIt(HIRE) }));
    fireEvent.click(save());
    expect(await screen.findByText("Saved “Evening hire, Hogmanay”.")).toBeTruthy();
    expect(mocks.updatePricingRule).toHaveBeenCalledTimes(3);
  });

  it("is sent once, however often it is pressed", async () => {
    await addHogmanay();
    choose("Evening hire, £2,400");
    let answer: (value: DeskRule) => void = () => undefined;
    mocks.createPricingRule.mockReturnValue(new Promise<DeskRule>((resolve) => { answer = resolve; }));
    fireEvent.click(save());
    fireEvent.click(save());
    fireEvent.submit(screen.getByRole("form", { name: "Add a rate" }));
    expect(within(question()).getAllByRole<HTMLInputElement>("radio").every((radio) => radio.disabled)).toBe(true);
    await act(async () => { answer(hogmanay({ replaces: forIt(HIRE) })); await Promise.resolve(); });
    expect(mocks.createPricingRule).toHaveBeenCalledTimes(1);
  });
});
