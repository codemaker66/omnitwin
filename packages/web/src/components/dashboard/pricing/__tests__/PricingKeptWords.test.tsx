import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PricingAdvice } from "@omnitwin/types";
import type { DeskRule, PricingDesk as Desk } from "../../../../api/pricing-desk.js";
import { ApiError } from "../../../../api/client.js";
import { noticesBelongTo, useToastStore } from "../../../../stores/toast-store.js";
import { forgetAllDeskWords, unsavedWordsNamed } from "../../desk-words.js";
import { PricingDesk } from "../PricingDesk.js";
import { ART_CLUB, capture, competitor, watch } from "./competitor-watch-fixtures.js";

// ---------------------------------------------------------------------------
// What is typed on the Pricing desk stays the person's until it is saved or
// let go: an unfinished rate, a venue being added or changed, a figure half
// recorded. Another row opened beside the form, a trip to another desk, a
// colleague's change and an answer that never comes each leave it whole, and
// the desk says what is waiting.
// ---------------------------------------------------------------------------

const VENUE = "v1";
const HALL = "aaaaaaaa-0000-4000-8000-000000000001";
const EVENING = "bbbbbbbb-0000-4000-8000-000000000001";
const MORNING = "bbbbbbbb-0000-4000-8000-000000000002";

const mocks = vi.hoisted(() => ({
  getPricingDesk: vi.fn(), getPricingAdvice: vi.fn(),
  createPricingRule: vi.fn(), updatePricingRule: vi.fn(), deletePricingRule: vi.fn(),
  getCompetitorWatch: vi.fn(), addCompetitor: vi.fn(), changeCompetitor: vi.fn(), recordCapture: vi.fn(), uploadFile: vi.fn(),
}));

vi.mock("../../../../api/pricing-desk.js", () => ({
  getPricingDesk: mocks.getPricingDesk, getPricingAdvice: mocks.getPricingAdvice, dismissPricingAdvice: vi.fn(), restorePricingAdvice: vi.fn(),
}));
vi.mock("../../../../api/pricing.js", async (importOriginal) => ({
  // How a refusal for a colleague's change is read is the module's own.
  rateChangedSinceSeen: (await importOriginal<typeof import("../../../../api/pricing.js")>()).rateChangedSinceSeen,
  createPricingRule: mocks.createPricingRule, updatePricingRule: mocks.updatePricingRule, deletePricingRule: mocks.deletePricingRule, restorePricingRule: vi.fn(),
}));
vi.mock("../../../../api/competitor-watch.js", async (importOriginal) => ({
  competitorChangedSinceSeen: (await importOriginal<typeof import("../../../../api/competitor-watch.js")>()).competitorChangedSinceSeen,
  getCompetitorWatch: mocks.getCompetitorWatch, addCompetitor: mocks.addCompetitor, changeCompetitorAsSeen: mocks.changeCompetitor,
  recordCapture: mocks.recordCapture, getEvidenceLinks: () => Promise.resolve(new Map()),
}));
vi.mock("../../../../api/uploads.js", () => ({ uploadFile: mocks.uploadFile }));

const authState = vi.hoisted(() => ({
  user: { id: "u1", role: "manager", platformRole: "none" as const, venueId: "v1" as string | null, email: "m@example.test", name: "Callum Reid" },
}));
vi.mock("../../../../stores/auth-store.js", () => ({
  useAuthStore: Object.assign(
    (selector: (state: { user: typeof authState.user | null }) => unknown): unknown => selector({ user: authState.user }),
    { getState: (): { user: typeof authState.user | null } => ({ user: authState.user }) },
  ),
}));

function rule(overrides: Partial<DeskRule> = {}): DeskRule {
  return {
    id: EVENING, venueId: VENUE, spaceId: HALL, name: "Evening hire", type: "flat_rate", amount: "2800.00", currency: "GBP",
    minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null,
    appliesFrom: "19:00:00", appliesUntil: "00:30:00", isActive: true, validFrom: null, validTo: null,
    createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-10-17T13:32:00.000Z", deletedAt: null, history: [], ...overrides,
  };
}
/** The evening's rate as £45 a head, for at least 50 guests. */
const BY_THE_HEAD = { type: "per_head", amount: "45.00", minGuests: 50 } as const;
const morning = rule({ id: MORNING, name: "Morning hire", amount: "900.00", appliesFrom: "08:00:00", appliesUntil: "12:00:00" });

function desk(overrides: Partial<Desk> = {}): Desk {
  return {
    venue: { id: VENUE, name: "Trades Hall", timezone: "Europe/London" }, rooms: [{ id: HALL, name: "Grand Hall" }],
    rules: [rule(), morning], retired: [], setters: ["Callum Reid"], canSetPrices: true, ...overrides,
  };
}
const noAdvice: PricingAdvice = {
  computedAt: "2026-10-17T12:00:00.000Z", timezone: "Europe/London", from: "2026-10-18", through: "2028-04-17", recordsBegin: null,
  basis: { bookings: 0, enquiries: 0, acceptedQuoteLines: 0 }, conversion: null, checked: 0, rateHolds: 0, tooLittleHistory: 0, dismissed: 0, total: 0, items: [],
};
const ART = competitor({
  id: ART_CLUB, name: "Glasgow Art Club", tier: "secondary", website: "https://www.glasgowartclub.co.uk", pricePageUrl: null, reason: "A small rival.",
});

beforeEach(() => {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
  noticesBelongTo("u1");
  mocks.getPricingDesk.mockResolvedValue(desk());
  mocks.getPricingAdvice.mockResolvedValue(noAdvice);
  mocks.getCompetitorWatch.mockResolvedValue(watch({ competitors: [competitor({ captures: [capture()] }), ART] }));
});

afterEach(() => {
  cleanup();
  authState.user.venueId = VENUE;
  forgetAllDeskWords();
  noticesBelongTo(null);
  vi.restoreAllMocks();
  for (const mock of Object.values(mocks)) mock.mockReset();
});

const noAnswer = (): ApiError => new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const press = (name: string | RegExp): void => { fireEvent.click(screen.getByRole("button", { name })); };
/** On the sheet; the overview beside it, at rest, offers the same. */
const add = (what: "Add a rate" | "Add a venue"): void => { fireEvent.click(screen.getAllByRole("button", { name: what })[0] as HTMLElement); };
const type = (label: string, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };
const field = (label: string): string => screen.getByLabelText<HTMLInputElement>(label).value;
const charge = (way: DeskRule["type"]): void => { fireEvent.change(screen.getByLabelText("Charged"), { target: { value: way } }); };
const row = (name: string): RegExp => new RegExp(`^${name}, £`, "u");

async function openDesk(): Promise<ReturnType<typeof render>> {
  const shown = render(<PricingDesk />);
  await screen.findByRole("button", { name: row("Evening hire") });
  return shown;
}
async function change(name: string): Promise<void> {
  press(row(name));
  fireEvent.click(await screen.findByRole("button", { name: "Change this rate" }));
  await screen.findByRole("form", { name });
}
function later<Answer>(): { readonly answer: Promise<Answer>; readonly come: (value: Answer) => Promise<void>; readonly fail: (error: Error) => Promise<void> } {
  let resolve: (value: Answer) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const answer = new Promise<Answer>((yes, no) => { resolve = yes; reject = no; });
  return {
    answer,
    come: async (value) => { await act(async () => { resolve(value); await Promise.resolve(); }); },
    fail: async (error) => { await act(async () => { reject(error); await Promise.resolve(); }); },
  };
}

describe("a rate not saved yet", () => {
  it("stays whole when another rate is opened, is listed on the sheet, and comes back with every field", async () => {
    await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    type("Name, as the price list shows it", "Evening hire, with stewards");
    press(row("Morning hire"));
    expect(screen.getByRole("complementary", { name: "Rate: Morning hire" })).toBeTruthy();
    expect(screen.getByText("Not saved yet:")).toBeTruthy();
    expect(unsavedWordsNamed("u1")).toEqual(["a rate on the price list"]);

    press("Evening hire");
    expect(field("Price, £")).toBe("2950");
    expect(field("Name, as the price list shows it")).toBe("Evening hire, with stewards");
    // The form that is open is not listed as waiting somewhere else.
    expect(screen.queryByText("Not saved yet:")).toBeNull();
    expect(mocks.updatePricingRule).not.toHaveBeenCalled();
  });

  it("is there again after a trip to another desk, a new one too, and goes only when it is let go", async () => {
    const shown = await openDesk();
    add("Add a rate");
    type("Name, as the price list shows it", "Sunday lunch");
    type("Price, £", "1200");
    shown.unmount();

    await openDesk();
    press("A new rate, Sunday lunch");
    expect(field("Price, £")).toBe("1200");
    press("Discard changes");
    expect(screen.queryByText("Not saved yet:")).toBeNull();
    add("Add a rate");
    expect(field("Price, £")).toBe("");
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("is opened again by Add a rate, never lost to a blank form over it", async () => {
    await openDesk();
    add("Add a rate");
    type("Price, £", "1200");
    fireEvent.keyDown(screen.getByLabelText("Price, £"), { key: "Escape" });
    expect(screen.queryByRole("form")).toBeNull();
    add("Add a rate");
    expect(field("Price, £")).toBe("1200");
  });

  it("stays for the room it was begun for when another room has come first on the list since", async () => {
    const shown = await openDesk();
    add("Add a rate");
    type("Price, £", "1200");
    shown.unmount();
    mocks.getPricingDesk.mockResolvedValue(desk({ rooms: [{ id: "aaaaaaaa-0000-4000-8000-000000000002", name: "Craftsmen's Room" }, { id: HALL, name: "Grand Hall" }] }));
    await openDesk();
    add("Add a rate");
    expect(field("Price, £")).toBe("1200");
    expect(field("Room")).toBe(HALL);
  });

  it("is listed at the venue it was written for, and at no other", async () => {
    const shown = await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    shown.unmount();
    authState.user.venueId = "v2";
    const other = await openDesk();
    expect(screen.queryByText("Not saved yet:")).toBeNull();
    other.unmount();
    authState.user.venueId = VENUE;
    await openDesk();
    expect(screen.getByText("Not saved yet:")).toBeTruthy();
  });

  it("shows a colleague's price beside the one typed, takes the rest of theirs, and sends only what was typed", async () => {
    const shown = await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    shown.unmount();
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule({ amount: "2875.00", appliesUntil: "01:00:00" }), morning] }));
    mocks.updatePricingRule.mockResolvedValue(rule({ amount: "2950.00", appliesUntil: "01:00:00" }));

    await openDesk();
    press("Evening hire");
    expect(field("Price, £")).toBe("2950");
    const hint = screen.getByText("Saved elsewhere: £2,875");
    expect(screen.getByLabelText("Price, £").getAttribute("aria-describedby")).toContain(hint.id);
    expect(field("Until")).toBe("01:00");
    expect(screen.getByText("£2,875 becomes £2,950.")).toBeTruthy();
    press("Save change");
    await waitFor(() => { expect(mocks.updatePricingRule).toHaveBeenCalledWith(VENUE, EVENING, { amount: 2950, seen: { type: "flat_rate", amount: 2875 } }); });
  });

  /** The list as it is read next: a colleague has made the rate one by guest numbers. */
  async function openDeskWithBands(): Promise<void> {
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule({ type: "tiered", amount: "500.00", tiers: [{ upTo: 50, amount: 500 }, { upTo: 100, amount: 800 }] }), morning] }));
    render(<PricingDesk />);
    await screen.findByRole("button", { name: /^Evening hire, Tiered by guest numbers/u });
    press("Evening hire");
  }

  it("leaves out a price typed before the rate went by guest numbers, and keeps the name", async () => {
    const shown = await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    type("Name, as the price list shows it", "Evening hire, with stewards");
    shown.unmount();

    await openDeskWithBands();
    expect(screen.queryByDisplayValue("2950")).toBeNull();
    expect(document.body.textContent).not.toMatch(/2,?950/u);
    expect(screen.getByText(/^This rate charges by its guest bands\. Up to 50 guests: £500; up to 100 guests: £800\./u)).toBeTruthy();
    expect(field("Name, as the price list shows it")).toBe("Evening hire, with stewards");
    mocks.updatePricingRule.mockResolvedValue(rule({ type: "tiered", name: "Evening hire, with stewards" }));
    press("Save change");
    await waitFor(() => { expect(mocks.updatePricingRule).toHaveBeenCalledTimes(1); });
    expect(mocks.updatePricingRule.mock.calls).toEqual([[VENUE, EVENING, { name: "Evening hire, with stewards", seen: { name: "Evening hire" } }]]);
  });

  it("leaves out a way of charging, and its minimum, chosen before the rate went by guest numbers", async () => {
    const shown = await openDesk();
    await change("Evening hire");
    fireEvent.change(screen.getByLabelText("Charged"), { target: { value: "per_head" } });
    type("Price a head, £", "45");
    type("At least, guests", "20");
    shown.unmount();

    await openDeskWithBands();
    const charged = screen.getByLabelText<HTMLSelectElement>("Charged");
    expect(charged.selectedOptions[0]?.textContent).toBe("Tiered by guest numbers");
    expect(charged.disabled).toBe(true);
    expect(screen.queryByDisplayValue("45")).toBeNull();
    expect(screen.queryByText(/^Saved elsewhere/u)).toBeNull();
    expect(screen.getByText("Nothing has changed yet.")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save change" }).disabled).toBe(true);
  });

  it("leaves out a suggested price when the list, read again behind the form, has the rate by guest numbers", async () => {
    mocks.getPricingAdvice.mockResolvedValue({ ...noAdvice, total: 1, items: [{
      key: `${EVENING}:2027-06-12:raise`, kind: "raise", ruleId: EVENING, ruleName: "Evening hire", spaceId: HALL, roomName: "Grand Hall",
      date: "2027-06-12", dayPart: "Evening, 19:00–00:30", per: "booking", currency: "GBP", currentMinor: 280_000,
      lowMinor: 300_000, highMinor: 335_000, suggestedMinor: 315_000,
      reasons: [{ text: "A 2nd option is pencilled: two parties want this date.", direction: "up", records: 2 }],
      records: 10, leadDays: 238, accept: "edit",
    }] } satisfies PricingAdvice);
    const save = later<DeskRule>();
    mocks.updatePricingRule.mockReturnValue(save.answer);
    await openDesk();
    await change("Morning hire");
    type("Price, £", "950");
    press("Save change");
    // Its answer comes once the suggestion for the other rate is open, and has the list read again.
    fireEvent.click(screen.getByRole("button", { name: "Suggestions, 1" }));
    press(/^Sat 12 Jun 2027, Evening hire/u);
    fireEvent.click(await screen.findByRole("button", { name: "Use £3,150…" }));
    await screen.findByRole("form", { name: "Evening hire" });
    expect(field("Price, £")).toBe("3150");
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule({ type: "tiered", amount: "500.00", tiers: [{ upTo: 50, amount: 500 }, { upTo: 100, amount: 800 }] }), morning] }));
    await save.come({ ...morning, amount: "950.00" });

    expect(await screen.findByText(/^This rate charges by its guest bands\./u)).toBeTruthy();
    expect(screen.queryByDisplayValue("3150")).toBeNull();
    expect(screen.getByText("Nothing has changed yet.")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save change" }).disabled).toBe(true);
  });

  it("never reads a least number of guests as one of hours, and has it again when the rate is charged by the head again", async () => {
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule(BY_THE_HEAD), morning] }));
    await openDesk();
    await change("Evening hire");
    expect(field("At least, guests")).toBe("50");
    type("At least, guests", "80");
    charge("per_hour");
    expect(field("At least, hours")).toBe("");
    // The very number of guests the rate asks for can be typed as one of hours.
    type("At least, hours", "50");
    expect(field("At least, hours")).toBe("50");
    charge("per_head");
    expect(field("At least, guests")).toBe("80");
    mocks.updatePricingRule.mockResolvedValue(rule({ ...BY_THE_HEAD, minGuests: 80 }));
    press("Save change");
    await waitFor(() => { expect(mocks.updatePricingRule).toHaveBeenCalledTimes(1); });
    expect(mocks.updatePricingRule.mock.calls).toEqual([
      [VENUE, EVENING, { minHours: null, minGuests: 80, seen: { type: "per_head", minHours: null, minGuests: 50 } }],
    ]);
  });

  describe("over a rate that a colleague has charged another way before the desk was opened again", () => {
    /** The desk left with the words in the form, and opened again on the rate as it is by then. */
    async function backTo(shown: ReturnType<typeof render>, now: Partial<DeskRule>): Promise<void> {
      shown.unmount();
      mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule(now), morning] }));
      await openDesk();
      press("Evening hire");
      await screen.findByRole("form", { name: "Evening hire" });
    }

    it("says that a least number typed is left out, with the number, and saves the rest", async () => {
      mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule(BY_THE_HEAD), morning] }));
      const shown = await openDesk();
      await change("Evening hire");
      type("At least, guests", "80");
      type("Name, as the price list shows it", "Evening hire, with stewards");
      await backTo(shown, { amount: "2950.00" });

      const line = screen.getByText("It now has no least number of guests, so yours, 80, is left out.");
      expect(screen.getByLabelText("Charged").getAttribute("aria-describedby")).toContain(line.id);
      expect(screen.queryByLabelText(/^At least/u)).toBeNull();
      mocks.updatePricingRule.mockResolvedValue(rule({ amount: "2950.00", name: "Evening hire, with stewards" }));
      press("Save change");
      await waitFor(() => { expect(mocks.updatePricingRule).toHaveBeenCalledTimes(1); });
      expect(mocks.updatePricingRule.mock.calls).toEqual([[VENUE, EVENING, { name: "Evening hire, with stewards", seen: { name: "Evening hire" } }]]);
    });

    it("says how a price typed for the booking would now be read", async () => {
      const shown = await openDesk();
      await change("Evening hire");
      type("Price, £", "2950");
      expect(screen.queryByText(/^It is now charged/u)).toBeNull();
      await backTo(shown, BY_THE_HEAD);

      expect(field("Price a head, £")).toBe("2950");
      expect(screen.getByText("It is now charged by the head: look again at what you typed before you save it.")).toBeTruthy();
    });

    it("says nothing of it where the way of charging was the person's own choice", async () => {
      mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule(BY_THE_HEAD), morning] }));
      const shown = await openDesk();
      await change("Evening hire");
      type("At least, guests", "80");
      charge("flat_rate");
      type("Price, £", "2950");
      expect(screen.queryByText(/is left out|^It is now charged/u)).toBeNull();
      expect(screen.getByText("It no longer asks for at least 50 guests.")).toBeTruthy();
      // The least number the save takes off is the one that stands, also when it was raised meanwhile.
      await backTo(shown, { ...BY_THE_HEAD, minGuests: 100 });
      expect(screen.queryByText(/is left out|^It is now charged/u)).toBeNull();
      expect(screen.getByText("It no longer asks for at least 100 guests.")).toBeTruthy();
    });
  });

  it("never takes a date only begun for every date when the form is opened again", async () => {
    await openDesk();
    add("Add a rate");
    type("Name, as the price list shows it", "Gala");
    type("Price, £", "5000");
    const first = screen.getByLabelText<HTMLInputElement>("First date");
    Object.defineProperty(first, "validity", { configurable: true, value: { badInput: true } });
    fireEvent.blur(first);
    expect(screen.getByText("Finish the date, or clear it.")).toBeTruthy();
    press(row("Morning hire"));
    press("A new rate, Gala");
    expect(screen.getByText("Finish the date, or clear it.")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save rate" }).disabled).toBe(true);
    fireEvent.blur(screen.getByLabelText("First date"));
    expect(screen.queryByText("Finish the date, or clear it.")).toBeNull();
  });

  it("says that the rate has been retired meanwhile, and lets the words go by a press", async () => {
    const shown = await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    shown.unmount();
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [morning], retired: [rule({ deletedAt: "2026-10-18T09:00:00.000Z" })] }));
    render(<PricingDesk />);
    expect(await screen.findByText(/^Evening hire, which has been retired\./u)).toBeTruthy();
    press("Let it go: Evening hire");
    expect(screen.queryByText("Not saved yet:")).toBeNull();
  });
});

describe("a rate being saved", () => {
  it("opens with its heading in focus at once, before the list has been read again", async () => {
    await openDesk();
    const again = later<Desk>();
    mocks.getPricingDesk.mockReturnValue(again.answer);
    mocks.createPricingRule.mockResolvedValue(rule({ id: "new-rate", name: "Sunday lunch", amount: "1200.00" }));
    add("Add a rate");
    type("Name, as the price list shows it", "Sunday lunch");
    type("Price, £", "1200");
    press("Save rate");
    const panel = await screen.findByRole("complementary", { name: "Rate: Sunday lunch" });
    await waitFor(() => { expect(document.activeElement).toBe(within(panel).getByRole("heading", { name: "Sunday lunch" })); });
    expect(screen.getByText("Saved “Sunday lunch”.")).toBeTruthy();
    expect(screen.queryByText("Not saved yet:")).toBeNull();
    // Once as the desk opened, and once for this save.
    expect(mocks.getPricingDesk).toHaveBeenCalledTimes(2);
    await again.come(desk({ rules: [rule(), morning, rule({ id: "new-rate", name: "Sunday lunch", amount: "1200.00" })] }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Sunday lunch" }));
  });

  it("leaves the rate opened meanwhile where it is, and says that the other was saved", async () => {
    await openDesk();
    const save = later<DeskRule>();
    mocks.updatePricingRule.mockReturnValue(save.answer);
    await change("Evening hire");
    type("Price, £", "2950");
    press("Save change");
    press(row("Morning hire"));
    await save.come(rule({ amount: "2950.00" }));
    expect(screen.getByText("Saved “Evening hire”.")).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Rate: Morning hire" })).toBeTruthy();
    expect(screen.queryByText("Not saved yet:")).toBeNull();
  });

  it("is not shown as saving in the form of another rate, which waits for it", async () => {
    await openDesk();
    mocks.updatePricingRule.mockReturnValue(later<DeskRule>().answer);
    await change("Evening hire");
    type("Price, £", "2950");
    press("Save change");
    await change("Morning hire");
    type("Price, £", "950");
    const form = screen.getByRole("form", { name: "Morning hire" });
    expect(within(form).queryByText("Saving…")).toBeNull();
    expect(within(form).getByRole<HTMLButtonElement>("button", { name: "Save change" }).disabled).toBe(true);
    fireEvent.submit(form);
    expect(mocks.updatePricingRule).toHaveBeenCalledTimes(1);
  });

  it("is not listed as not saved, nor sent a second time, on the desk come back to before its answer", async () => {
    const shown = await openDesk();
    const save = later<DeskRule>();
    mocks.createPricingRule.mockReturnValue(save.answer);
    add("Add a rate");
    type("Name, as the price list shows it", "Sunday lunch");
    type("Price, £", "1200");
    press("Save rate");
    shown.unmount();

    await openDesk();
    expect(screen.queryByText("Not saved yet:")).toBeNull();
    // Still the person's words, if they leave the page before the answer.
    expect(unsavedWordsNamed("u1")).toEqual(["a rate on the price list"]);
    add("Add a rate");
    expect(field("Price, £")).toBe("1200");
    expect(screen.getByLabelText<HTMLInputElement>("Price, £").disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Saving…" }).disabled).toBe(true);
    // A date field left as the form closes for the save changes nothing of that.
    fireEvent.blur(screen.getByLabelText("First date"));
    fireEvent.submit(screen.getByRole("form", { name: "Add a rate" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Saving…" }).disabled).toBe(true);
    expect(mocks.createPricingRule).toHaveBeenCalledTimes(1);

    await save.fail(new ApiError(403, "Ask a manager to make this change.", "FORBIDDEN"));
    expect(field("Price, £")).toBe("1200");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save rate" }).disabled).toBe(false);
    mocks.createPricingRule.mockResolvedValue(rule({ id: "new-rate", name: "Sunday lunch", amount: "1200.00" }));
    press("Save rate");
    expect(await screen.findByText("Saved “Sunday lunch”.")).toBeTruthy();
    expect(mocks.createPricingRule).toHaveBeenCalledTimes(2);
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("is not sent a second time either when a suggestion is being saved just as it stands", async () => {
    mocks.getPricingAdvice.mockResolvedValue({ ...noAdvice, total: 1, items: [{
      key: `${EVENING}:2027-06-12:raise`, kind: "raise", ruleId: EVENING, ruleName: "Evening hire", spaceId: HALL, roomName: "Grand Hall",
      date: "2027-06-12", dayPart: "Evening, 19:00–00:30", per: "booking", currency: "GBP", currentMinor: 280_000,
      lowMinor: 300_000, highMinor: 335_000, suggestedMinor: 315_000,
      reasons: [{ text: "A 2nd option is pencilled: two parties want this date.", direction: "up", records: 2 }],
      records: 10, leadDays: 238, accept: "add_dated",
    }] } satisfies PricingAdvice);
    const openSuggestion = async (): Promise<ReturnType<typeof render>> => {
      const shown = await openDesk();
      fireEvent.click(await screen.findByRole("button", { name: "Suggestions, 1" }));
      press(/^Sat 12 Jun 2027, Evening hire/u);
      fireEvent.click(await screen.findByRole("button", { name: /Add a rate for this date/u }));
      await screen.findByRole("form", { name: "Add a rate" });
      return shown;
    };
    const save = later<DeskRule>();
    mocks.createPricingRule.mockReturnValue(save.answer);
    const shown = await openSuggestion();
    press("Save rate");
    shown.unmount();
    await openSuggestion();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Saving…" }).disabled).toBe(true);
    await save.fail(new ApiError(403, "Ask a manager to make this change.", "FORBIDDEN"));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save rate" }).disabled).toBe(false);
    expect(field("Price, £")).toBe("3150");
    expect(mocks.createPricingRule).toHaveBeenCalledTimes(1);
  });

  it("is not sent, by Enter either, once the rate has been retired", async () => {
    await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    mocks.updatePricingRule.mockRejectedValue(noAnswer());
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [morning], retired: [rule({ deletedAt: "2026-10-18T09:00:00.000Z" })] }));
    press("Save change");
    expect(await screen.findByText(/^This rate has been retired since you opened it\./u)).toBeTruthy();
    fireEvent.submit(screen.getByRole("form", { name: "Evening hire" }));
    expect(mocks.updatePricingRule).toHaveBeenCalledTimes(1);
    expect(field("Price, £")).toBe("2950");
  });

  it("says by name what was not saved once the person has moved on, and keeps what they typed", async () => {
    await openDesk();
    const save = later<DeskRule>();
    mocks.updatePricingRule.mockReturnValue(save.answer);
    await change("Evening hire");
    type("Price, £", "2950");
    press("Save change");
    press(row("Morning hire"));
    await save.fail(new ApiError(403, "Ask a manager to make this change.", "FORBIDDEN"));
    expect(screen.getByText("“Evening hire”: Ask a manager to make this change. What you typed is kept on the Pricing desk.")).toBeTruthy();
    // Nothing was changed, so nothing is read again: a desk is not told of its own save, as it is of one that another sent.
    expect(mocks.getPricingDesk).toHaveBeenCalledTimes(1);
    expect(within(screen.getByRole("complementary", { name: "Rate: Morning hire" })).queryByRole("alert")).toBeNull();
    press("Evening hire");
    expect(field("Price, £")).toBe("2950");
  });

  it("says so in a notice that stays when the person has left the desk", async () => {
    const shown = await openDesk();
    const save = later<DeskRule>();
    mocks.updatePricingRule.mockReturnValue(save.answer);
    await change("Evening hire");
    type("Price, £", "2950");
    press("Save change");
    shown.unmount();
    await save.fail(noAnswer());
    const [notice] = useToastStore.getState().toasts;
    expect(notice).toMatchObject({ type: "error", stays: true, person: "u1" });
    expect(notice?.message).toMatch(/^“Evening hire”: No answer came, so nobody can tell yet whether this was saved\..*What you typed is kept on the Pricing desk\.$/u);
    expect(unsavedWordsNamed("u1")).toEqual(["a rate on the price list"]);
  });

  it("says that nobody can tell when no answer came, and reads the list again", async () => {
    mocks.createPricingRule.mockRejectedValue(noAnswer());
    await openDesk();
    add("Add a rate");
    type("Name, as the price list shows it", "Sunday lunch");
    type("Price, £", "1200");
    press("Save rate");
    expect((await screen.findByRole("alert")).textContent).toBe("No answer came, so nobody can tell yet whether this was saved. The price list is being read again: look there before you save it again.");
    expect(field("Price, £")).toBe("1200");
    await waitFor(() => { expect(mocks.getPricingDesk).toHaveBeenCalledTimes(2); });
  });
});

describe("a rate a colleague has changed since the list was read", () => {
  const REFUSED = "This rate was changed elsewhere after it was opened here, so nothing was saved.";
  /** The refusal, with the rate as the colleague left it. The list reads the same from then on. */
  function changedMeanwhile(fields: readonly string[], now: Partial<DeskRule>): void {
    const theirs = rule({ updatedAt: new Date(Date.now() - 60_000).toISOString(), ...now });
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(409, REFUSED, "PRICING_RULE_CHANGED_SINCE_SEEN", { fields, rule: theirs }));
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [theirs, morning] }));
  }
  const saveChange = async (): Promise<void> => { fireEvent.click(await screen.findByRole("button", { name: "Save change" })); };
  const said = async (): Promise<string> => (await screen.findByRole("alert")).textContent ?? "";
  const START = "^This rate was changed elsewhere (at|on) [^,]+(, [^,]+)?, so nothing was saved\\. ";

  it("is not written over: the saved price stands beside the one typed, and a second press saves over what has now been seen", async () => {
    await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    changedMeanwhile(["amount"], { amount: "2875.00" });
    await saveChange();
    expect(await said()).toMatch(new RegExp(`${START}The saved version is shown beside yours\\.$`, "u"));
    expect(field("Price, £")).toBe("2950");
    expect(screen.getByText("Saved elsewhere: £2,875")).toBeTruthy();
    expect(screen.getByText("£2,875 becomes £2,950.")).toBeTruthy();

    mocks.updatePricingRule.mockResolvedValue(rule({ amount: "2950.00" }));
    await saveChange();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(mocks.updatePricingRule.mock.calls).toEqual([
      [VENUE, EVENING, { amount: 2950, seen: { type: "flat_rate", amount: 2800 } }],
      [VENUE, EVENING, { amount: 2950, seen: { type: "flat_rate", amount: 2875 } }],
    ]);
  });

  it("says nothing of a version beside, to somebody who has left the desk", async () => {
    const shown = await openDesk();
    const save = later<DeskRule>();
    mocks.updatePricingRule.mockReturnValueOnce(save.answer);
    await change("Evening hire");
    type("Price, £", "2950");
    await saveChange();
    shown.unmount();
    await save.fail(new ApiError(409, REFUSED, "PRICING_RULE_CHANGED_SINCE_SEEN",
      { fields: ["amount"], rule: rule({ amount: "2875.00", updatedAt: new Date(Date.now() - 60_000).toISOString() }) }));
    expect(useToastStore.getState().toasts.at(-1)?.message).toMatch(/^“Evening hire”: This rate was changed elsewhere [^,]+(, [^,]+)?, so nothing was saved\. What you typed is kept on the Pricing desk\.$/u);
  });

  it("told as a notice, the sentence of a rest beside goes too", async () => {
    const { withoutBesideWords } = await import("../../changed-elsewhere.js");
    expect(withoutBesideWords("This rate was changed elsewhere, so nothing was saved. It is now called “Dinners”. The saved version of the rest is shown beside yours."))
      .toBe("This rate was changed elsewhere, so nothing was saved. It is now called “Dinners”.");
  });

  it("once a save has gone through, an earlier lost one no longer stands for a colleague's price", async () => {
    await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    mocks.updatePricingRule.mockRejectedValueOnce(noAnswer());
    await saveChange();
    await said();
    type("Price, £", "2975");
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule({ amount: "2975.00" }), morning] }));
    mocks.updatePricingRule.mockResolvedValueOnce(rule({ amount: "2975.00" }));
    await saveChange();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Change this rate" }));
    await screen.findByRole("form", { name: "Evening hire" });
    type("Price, £", "3000");
    changedMeanwhile(["amount"], { amount: "2950.00" });
    mocks.updatePricingRule.mockResolvedValue(rule({ amount: "3000.00" }));
    await saveChange();
    await waitFor(() => { expect(screen.getByRole("alert").textContent).toMatch(new RegExp(START, "u")); });
    expect(mocks.updatePricingRule).toHaveBeenCalledTimes(3);
  });

  it("of two lost ones, the first is known as this person's own as well", async () => {
    await openDesk();
    await change("Evening hire");
    for (const price of ["2950", "2960"]) {
      type("Price, £", price);
      mocks.updatePricingRule.mockRejectedValueOnce(noAnswer());
      await saveChange();
      expect(await said()).toMatch(/^No answer came/u);
      await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save change" }).disabled).toBe(false); });
    }
    type("Price, £", "2975");
    changedMeanwhile(["amount"], { amount: "2950.00" });
    mocks.updatePricingRule.mockResolvedValue(rule({ amount: "2975.00" }));
    await saveChange();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(mocks.updatePricingRule).toHaveBeenCalledTimes(4);
  });

  it("the second go still says which suggestion it follows", async () => {
    const key = `${EVENING}:2027-06-12:raise`;
    mocks.getPricingAdvice.mockResolvedValue({ ...noAdvice, total: 1, items: [{
      key, kind: "raise", ruleId: EVENING, ruleName: "Evening hire", spaceId: HALL, roomName: "Grand Hall",
      date: "2027-06-12", dayPart: "Evening, 19:00–00:30", per: "booking", currency: "GBP", currentMinor: 280_000,
      lowMinor: 300_000, highMinor: 335_000, suggestedMinor: 315_000,
      reasons: [{ text: "A 2nd option is pencilled: two parties want this date.", direction: "up", records: 2 }],
      records: 10, leadDays: 238, accept: "edit",
    }] } satisfies PricingAdvice);
    await openDesk();
    fireEvent.click(await screen.findByRole("button", { name: "Suggestions, 1" }));
    press(/^Sat 12 Jun 2027, Evening hire/u);
    fireEvent.click(await screen.findByRole("button", { name: /^Use £/u }));
    await screen.findByRole("form", { name: "Evening hire" });
    mocks.updatePricingRule.mockRejectedValueOnce(noAnswer());
    await saveChange();
    await said();
    type("Price, £", "3200");
    changedMeanwhile(["amount"], { amount: "3150.00" });
    mocks.updatePricingRule.mockResolvedValue(rule({ amount: "3200.00" }));
    await saveChange();
    await waitFor(() => { expect(mocks.updatePricingRule).toHaveBeenCalledTimes(3); });
    expect(mocks.updatePricingRule.mock.calls.map((call) => (call[2] as { readonly adviceKey?: string }).adviceKey)).toEqual([key, key, key]);
  });

  it("is not blamed on a colleague when it is this person's own save, whose answer was lost", async () => {
    await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    mocks.updatePricingRule.mockRejectedValueOnce(noAnswer());
    await saveChange();
    expect(await said()).toMatch(/^No answer came, so nobody can tell yet whether this was saved\./u);
    // It had been stored. A better price, pressed before the list has come back:
    type("Price, £", "2975");
    changedMeanwhile(["amount"], { amount: "2950.00" });
    mocks.updatePricingRule.mockResolvedValue(rule({ amount: "2975.00" }));
    await saveChange();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    expect(mocks.updatePricingRule.mock.calls.map((call) => call[2] as unknown)).toEqual([
      { amount: 2950, seen: { type: "flat_rate", amount: 2800 } },
      { amount: 2975, seen: { type: "flat_rate", amount: 2800 } },
      { amount: 2975, seen: { type: "flat_rate", amount: 2950 } },
    ]);
  });

  it.each([
    { theirs: "another price", fields: ["amount"], now: { amount: "2875.00" } },
    { theirs: "a name beside this person's own price", fields: ["name", "amount"], now: { name: "Evening hire, dinners", amount: "2950.00" } },
  ])("still is a colleague's when the answer was lost and what stands there now is $theirs", async ({ fields, now }) => {
    await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    mocks.updatePricingRule.mockRejectedValueOnce(noAnswer());
    await saveChange();
    await said();
    type("Name, as the price list shows it", "Evening");
    type("Price, £", "2975");
    changedMeanwhile(fields, now);
    await saveChange();
    await waitFor(() => { expect(screen.getByRole("alert").textContent).toMatch(new RegExp(START, "u")); });
    expect(field("Price, £")).toBe("2975");
    expect(mocks.updatePricingRule).toHaveBeenCalledTimes(2);
  });

  it("says how it is now charged, since nothing in the form marks what only the colleague changed", async () => {
    await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    changedMeanwhile(["type"], { type: "per_hour" });
    await saveChange();
    expect(await said()).toMatch(new RegExp(`${START}It is now charged by the hour: look again at what you typed before you save it\\.$`, "u"));
    // Said once, by the refusal; the form says it for itself only where nothing was refused.
    expect(screen.queryByText(/^It is now charged/u)).toBeNull();
    expect(field("Price an hour, £")).toBe("2950");
    expect(unsavedWordsNamed("u1")).toEqual(["a rate on the price list"]);
  });

  it("never says a least number that the way it is now charged does not ask for", async () => {
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule(BY_THE_HEAD), morning] }));
    await openDesk();
    await change("Evening hire");
    charge("per_hour");
    type("Price an hour, £", "250");
    // Still on record from when it was charged by the head, and asked of nobody.
    changedMeanwhile(["type", "amount", "minGuests"], { minGuests: 100 });
    await saveChange();
    expect(await said()).toMatch(new RegExp(`${START}The saved version is shown beside yours\\.$`, "u"));
    expect(screen.getByText("Saved elsewhere: for the booking")).toBeTruthy();
  });

  it("says both when the way of charging and the price are a colleague's", async () => {
    await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    changedMeanwhile(["type", "amount"], { type: "per_head", amount: "45.00" });
    await saveChange();
    expect(await said()).toMatch(/It is now charged by the head: look again at what you typed before you save it\. The saved version of the rest is shown beside yours\.$/u);
    expect(screen.getByText("Saved elsewhere: £45")).toBeTruthy();
  });

  it("promises no price beside the one typed when the rate now goes by guest numbers", async () => {
    await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    changedMeanwhile(["type", "amount"], { type: "tiered", amount: "500.00", tiers: [{ upTo: 50, amount: 500 }, { upTo: 100, amount: 800 }] });
    await saveChange();
    expect(await said()).toMatch(new RegExp(`${START}It now goes by guest numbers, so no price can be set for it here\\.$`, "u"));
    expect(screen.queryByDisplayValue("2950")).toBeNull();
  });

  it("promises nothing beside a way of charging and a price typed for a rate that now goes by guest numbers", async () => {
    await openDesk();
    await change("Evening hire");
    charge("per_hour");
    type("Price an hour, £", "250");
    changedMeanwhile(["type", "amount"], { type: "tiered", amount: "500.00", tiers: [{ upTo: 50, amount: 500 }, { upTo: 100, amount: 800 }] });
    await saveChange();
    expect(await said()).toMatch(new RegExp(`${START}It now goes by guest numbers, so no price can be set for it here\\.$`, "u"));
    expect(screen.queryByText(/^Saved elsewhere/u)).toBeNull();
  });

  it("names the last date that stands in the way of the first one typed", async () => {
    await openDesk();
    await change("Evening hire");
    type("First date", "2027-06-01");
    changedMeanwhile(["validTo"], { validTo: "2027-05-31" });
    await saveChange();
    expect(await said()).toMatch(new RegExp(`${START}Its last date is now 31 May 2027\\.$`, "u"));
    expect(field("First date")).toBe("2027-06-01");
    expect(field("Last date")).toBe("2027-05-31");
  });

  it("names a least number of guests that a colleague raised while the rate was being made one for the booking", async () => {
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule(BY_THE_HEAD), morning] }));
    await openDesk();
    await change("Evening hire");
    charge("flat_rate");
    type("Price, £", "2950");
    changedMeanwhile(["minGuests"], { ...BY_THE_HEAD, minGuests: 100 });
    await saveChange();
    // Nothing is promised beside: the form has no least number for a price for the booking.
    expect(await said()).toMatch(new RegExp(`${START}It now asks for at least 100 guests\\.$`, "u"));
    expect(screen.queryByText(/^Saved elsewhere/u)).toBeNull();

    mocks.updatePricingRule.mockResolvedValue(rule({ amount: "2950.00" }));
    await saveChange();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    const sent = { type: "flat_rate", amount: 2950, minHours: null, minGuests: null };
    expect(mocks.updatePricingRule.mock.calls).toEqual([
      [VENUE, EVENING, { ...sent, seen: { type: "per_head", amount: 45, minHours: null, minGuests: 50 } }],
      [VENUE, EVENING, { ...sent, seen: { type: "per_head", amount: 45, minHours: null, minGuests: 100 } }],
    ]);
  });

  it("says that a least number of guests typed is left out once the rate is charged for the booking, and never calls it saved", async () => {
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule(BY_THE_HEAD), morning] }));
    await openDesk();
    await change("Evening hire");
    type("At least, guests", "80");
    changedMeanwhile(["type", "minGuests"], { type: "flat_rate", amount: "2950.00" });
    await saveChange();
    expect(await said()).toMatch(new RegExp(`${START}It is now charged for the booking: look again at what you typed before you save it\\. It now has no least number of guests, so yours, 80, is left out\\.$`, "u"));
    expect(field("Price, £")).toBe("2950");
    expect(screen.queryByLabelText(/^At least/u)).toBeNull();
    expect(screen.getByText("Nothing has changed yet.")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save change" }).disabled).toBe(true);
    fireEvent.submit(screen.getByRole("form", { name: "Evening hire" }));
    expect(mocks.updatePricingRule).toHaveBeenCalledTimes(1);
  });

  it("shows a colleague's least number of hours, never the guests typed as if they were hours", async () => {
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule(BY_THE_HEAD), morning] }));
    await openDesk();
    await change("Evening hire");
    type("At least, guests", "80");
    changedMeanwhile(["type", "minHours", "minGuests"], { type: "per_hour", amount: "250.00", minHours: 4 });
    await saveChange();
    expect(await said()).toMatch(/look again at what you typed before you save it\. It now asks for at least 4 hours\. It now has no least number of guests, so yours, 80, is left out\.$/u);
    expect(field("At least, hours")).toBe("4");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save change" }).disabled).toBe(true);
  });

  it("never takes a colleague's least number of guests for one of hours", async () => {
    await openDesk();
    await change("Evening hire");
    charge("per_hour");
    type("Price an hour, £", "250");
    changedMeanwhile(["type", "amount", "minGuests"], { ...BY_THE_HEAD, minGuests: 100 });
    await saveChange();
    expect(await said()).toMatch(new RegExp(`${START}It now asks for at least 100 guests\\. The saved version of the rest is shown beside yours\\.$`, "u"));
    expect(screen.getByText("Saved elsewhere: by the head")).toBeTruthy();
    expect(screen.getByText("Saved elsewhere: £45")).toBeTruthy();
    expect(field("At least, hours")).toBe("");

    mocks.updatePricingRule.mockResolvedValue(rule({ type: "per_hour", amount: "250.00" }));
    await saveChange();
    expect(await screen.findByText("Saved “Evening hire”.")).toBeTruthy();
    const sent = { type: "per_hour", amount: 250, minHours: null, minGuests: null };
    expect(mocks.updatePricingRule.mock.calls).toEqual([
      [VENUE, EVENING, { ...sent, seen: { type: "flat_rate", amount: 2800, minHours: null, minGuests: null } }],
      [VENUE, EVENING, { ...sent, seen: { type: "per_head", amount: 45, minHours: null, minGuests: 100 } }],
    ]);
  });

  it("shows a least number that both have changed beside the one typed, with what it counts", async () => {
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule(BY_THE_HEAD), morning] }));
    await openDesk();
    await change("Evening hire");
    type("At least, guests", "80");
    changedMeanwhile(["minGuests"], { ...BY_THE_HEAD, minGuests: 100 });
    await saveChange();
    expect(await said()).toMatch(new RegExp(`${START}The saved version is shown beside yours\\.$`, "u"));
    expect(field("At least, guests")).toBe("80");
    const saved = screen.getByText("Saved elsewhere: 100 guests");
    expect(screen.getByLabelText("At least, guests").getAttribute("aria-describedby")).toContain(saved.id);
  });

  it("shows what is saved beside the price again when a colleague puts back the one that was there first", async () => {
    await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    changedMeanwhile(["amount"], { amount: "2875.00" });
    await saveChange();
    expect(await screen.findByText("Saved elsewhere: £2,875")).toBeTruthy();
    changedMeanwhile(["amount"], { amount: "2800.00" });
    await saveChange();
    expect(await screen.findByText("Saved elsewhere: £2,800")).toBeTruthy();
    expect(await said()).toMatch(new RegExp(`${START}The saved version is shown beside yours\\.$`, "u"));
    expect(field("Price, £")).toBe("2950");
  });

  it("is said by name once the person has moved on, and what they typed is kept", async () => {
    await openDesk();
    const save = later<DeskRule>();
    await change("Evening hire");
    type("Price, £", "2950");
    mocks.updatePricingRule.mockReturnValueOnce(save.answer);
    press("Save change");
    press(row("Morning hire"));
    // The list is still being read again when the person comes back: the refusal itself said how the rate stands.
    mocks.getPricingDesk.mockReturnValue(later<Desk>().answer);
    await save.fail(new ApiError(409, REFUSED, "PRICING_RULE_CHANGED_SINCE_SEEN", { fields: ["amount"], rule: rule({ amount: "2875.00" }) }));
    expect(screen.getByText(/^“Evening hire”: This rate was changed elsewhere .* What you typed is kept on the Pricing desk\.$/u)).toBeTruthy();
    press("Evening hire");
    expect(field("Price, £")).toBe("2950");
    expect(screen.getByText("Saved elsewhere: £2,875")).toBeTruthy();
  });

  it("is read again when the refusal does not say how it stands, or the rate has gone from the list", async () => {
    await openDesk();
    await change("Evening hire");
    type("Price, £", "2950");
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(409, REFUSED, "PRICING_RULE_CHANGED_SINCE_SEEN"));
    await saveChange();
    expect(await said()).toBe(REFUSED);
    await waitFor(() => { expect(mocks.getPricingDesk).toHaveBeenCalledTimes(2); });

    const GONE = "This rate is no longer on the price list, so nothing was saved.";
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(404, GONE, "NOT_FOUND"));
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [morning], retired: [rule({ deletedAt: "2026-10-18T09:00:00.000Z" })] }));
    await saveChange();
    expect(await screen.findByText(/^This rate has been retired since you opened it\./u)).toBeTruthy();
    expect(mocks.getPricingDesk).toHaveBeenCalledTimes(3);
    expect(field("Price, £")).toBe("2950");
  });
});

const notices = (): readonly unknown[] => useToastStore.getState().toasts.map(({ message, type: kind, stays }) => ({ message, kind, stays: stays === true }));

describe("a rate whose desk was left before its answer, and come back to", () => {
  const sunday = rule({ id: "new-rate", name: "Sunday lunch", amount: "1200.00" });

  /** Sends a new rate, leaves the desk, and comes back while it is on its way. */
  async function sendAndComeBack(): Promise<ReturnType<typeof later<DeskRule>>> {
    const sent = later<DeskRule>();
    mocks.createPricingRule.mockReturnValueOnce(sent.answer);
    const left = await openDesk();
    add("Add a rate");
    type("Name, as the price list shows it", "Sunday lunch");
    type("Price, £", "1200");
    press("Save rate");
    left.unmount();
    await openDesk();
    return sent;
  }

  it("is opened and on the list at once when it was saved, with no blank form left to add it again", async () => {
    const sent = await sendAndComeBack();
    add("Add a rate");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Saving…" }).disabled).toBe(true);
    const reads = mocks.getPricingDesk.mock.calls.length;
    const again = later<Desk>();
    mocks.getPricingDesk.mockReturnValue(again.answer);
    await sent.come(sunday);
    expect(notices()).toEqual([{ message: "Saved “Sunday lunch”.", kind: "success", stays: false }]);
    expect(await screen.findByRole("complementary", { name: "Rate: Sunday lunch" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save rate" })).toBeNull();
    expect(screen.getByRole("button", { name: row("Sunday lunch") })).toBeTruthy();
    expect(mocks.getPricingDesk).toHaveBeenCalledTimes(reads + 1);
    await again.come(desk({ rules: [rule(), morning, sunday] }));
    expect(screen.getByRole("button", { name: row("Sunday lunch") })).toBeTruthy();
    expect(mocks.getPricingDesk).toHaveBeenCalledTimes(reads + 1);
    expect(mocks.createPricingRule).toHaveBeenCalledTimes(1);
  });

  it("is on the list the person is sent to look at when the answer was lost", async () => {
    const sent = await sendAndComeBack();
    add("Add a rate");
    const reads = mocks.getPricingDesk.mock.calls.length;
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule(), morning, sunday] }));
    await sent.fail(noAnswer());
    expect(notices()).toEqual([{ kind: "error", stays: true, message: "“Sunday lunch”: No answer came, so nobody can tell yet whether this was saved. The price list is being read again: look there before you save it again. What you typed is kept on the Pricing desk." }]);
    expect(await screen.findByRole("button", { name: row("Sunday lunch") })).toBeTruthy();
    expect(mocks.getPricingDesk).toHaveBeenCalledTimes(reads + 1);
    expect(field("Price, £")).toBe("1200");
  });

  it("does not move the person from the rate they have opened since", async () => {
    const sent = await sendAndComeBack();
    press(row("Morning hire"));
    mocks.getPricingDesk.mockResolvedValue(desk({ rules: [rule(), morning, sunday] }));
    await sent.come(sunday);
    expect(await screen.findByRole("button", { name: row("Sunday lunch") })).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Rate: Morning hire" })).toBeTruthy();
  });
});

describe("the competitor watch's words", () => {
  async function openWatch(): Promise<ReturnType<typeof render>> {
    const shown = render(<PricingDesk />);
    fireEvent.click(await screen.findByRole("button", { name: "Competitors, 2" }));
    await screen.findByRole("button", { name: /^Glasgow Art Club\./u });
    return shown;
  }
  const WHY = "Why it is in the set";

  it("keep a change to one venue while another is looked at, with a colleague's change beside it later", async () => {
    const shown = await openWatch();
    press(/^Glasgow Art Club\./u);
    press("Change");
    type(WHY, "Dinners of 60, in the gallery.");
    press(/^voco Grand Central\./u);
    expect(unsavedWordsNamed("u1")).toEqual(["a venue in the competitor set"]);
    press("Glasgow Art Club");
    expect(field(WHY)).toBe("Dinners of 60, in the gallery.");

    shown.unmount();
    const theirs = { ...ART, reason: "Takes our smaller weddings.", website: "https://glasgowartclub.example.test" };
    mocks.getCompetitorWatch.mockResolvedValue(watch({ competitors: [competitor(), theirs] }));
    mocks.changeCompetitor.mockResolvedValue({ checkReset: false, watch: watch({ competitors: [competitor(), theirs] }) });
    await openWatch();
    press("Glasgow Art Club");
    expect(field("Their website")).toBe("https://glasgowartclub.example.test");
    expect(screen.getByTestId("competitor-reason-elsewhere").textContent).toBe("Saved elsewhere: Takes our smaller weddings.");
    press("Save the change");
    await waitFor(() => {
      expect(mocks.changeCompetitor).toHaveBeenCalledWith(VENUE, ART_CLUB, { reason: "Dinners of 60, in the gallery.", seen: { reason: "Takes our smaller weddings." } });
    });
    expect(await screen.findByText("Saved Glasgow Art Club.")).toBeTruthy();
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("keep a venue begun, and say when the one being changed has left the set", async () => {
    const shown = await openWatch();
    add("Add a venue");
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "The Corinthian" } });
    press(/^Glasgow Art Club\./u);
    press("Change");
    type(WHY, "Dinners of 60.");
    press(/^voco Grand Central\./u);
    expect(screen.getByRole("button", { name: "A venue to add, The Corinthian" })).toBeTruthy();
    shown.unmount();

    mocks.getCompetitorWatch.mockResolvedValue(watch({ competitors: [competitor()] }));
    render(<PricingDesk />);
    expect(await screen.findByText(/^Glasgow Art Club, which is no longer in the set\./u)).toBeTruthy();
    press("A venue to add, The Corinthian");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("The Corinthian");
  });

  it("keep a figure half recorded with its screenshot, and store both when it is saved", async () => {
    const shot = new File(["png"], "art-club.png", { type: "image/png" });
    mocks.uploadFile.mockResolvedValue({ fileId: "file-1" });
    mocks.recordCapture.mockResolvedValue({ id: "c1", watch: watch({ competitors: [competitor(), ART] }) });
    await openWatch();
    press(/^Glasgow Art Club\./u);
    press("Record a figure");
    type("The page's address", "https://www.glasgowartclub.co.uk/hire");
    type("Package, as they name it", "Dinner in the gallery");
    type("Price, £", "75");
    fireEvent.change(screen.getByLabelText("A screenshot or the brochure (optional)"), { target: { files: [shot] } });
    press(/^voco Grand Central\./u);

    press("Dinner in the gallery at Glasgow Art Club");
    expect(field("Price, £")).toBe("75");
    expect(screen.getByText("art-club.png")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("The page gives no year"));
    fireEvent.click(screen.getByLabelText("Plus VAT"));
    press("Save the figure");
    await waitFor(() => { expect(mocks.recordCapture).toHaveBeenCalledTimes(1); });
    expect(mocks.uploadFile.mock.calls[0]?.[0]).toBe(shot);
    expect(mocks.recordCapture.mock.calls[0]?.[2]).toMatchObject({ amountMinor: 7_500, evidenceFileId: "file-1" });
    expect(await screen.findByText("Recorded Dinner in the gallery for Glasgow Art Club.")).toBeTruthy();
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("are not listed or sent a second time while they are being saved, on the desk come back to, and are there again when that fails", async () => {
    const refused = new ApiError(403, "Ask a manager to make this change.", "FORBIDDEN");
    const comeBack = async (shown: ReturnType<typeof render>): Promise<ReturnType<typeof render>> => {
      shown.unmount();
      const back = await openWatch();
      expect(screen.queryByText("Not saved yet:")).toBeNull();
      return back;
    };
    const saving = (): boolean => screen.getByRole<HTMLButtonElement>("button", { name: "Saving…" }).disabled;

    const adding = later<unknown>();
    mocks.addCompetitor.mockReturnValue(adding.answer);
    let shown = await openWatch();
    add("Add a venue");
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "The Corinthian" } });
    type(WHY, "Weddings of 150, in the same streets.");
    press("Add to the set");
    shown = await comeBack(shown);
    add("Add a venue");
    expect(saving()).toBe(true);
    await adding.fail(refused);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add to the set" }).disabled).toBe(false);
    press("Discard changes");

    const changing = later<unknown>();
    mocks.changeCompetitor.mockReturnValue(changing.answer);
    press(/^Glasgow Art Club\./u);
    press("Change");
    type(WHY, "Dinners of 60, in the gallery.");
    press("Save the change");
    shown = await comeBack(shown);
    press(/^Glasgow Art Club\./u);
    press("Change");
    expect(saving()).toBe(true);
    await changing.fail(refused);
    expect(field(WHY)).toBe("Dinners of 60, in the gallery.");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save the change" }).disabled).toBe(false);
    press("Discard changes");

    const recording = later<unknown>();
    mocks.recordCapture.mockReturnValue(recording.answer);
    press(/^Glasgow Art Club\./u);
    press("Record a figure");
    type("The page's address", "https://www.glasgowartclub.co.uk/hire");
    type("Package, as they name it", "Dinner in the gallery");
    type("Price, £", "75");
    fireEvent.click(screen.getByLabelText("The page gives no year"));
    fireEvent.click(screen.getByLabelText("Plus VAT"));
    press("Save the figure");
    await waitFor(() => { expect(mocks.recordCapture).toHaveBeenCalledTimes(1); });
    await comeBack(shown);
    press(/^Glasgow Art Club\./u);
    press("Record a figure");
    expect(saving()).toBe(true);
    await recording.fail(refused);
    expect(field("Price, £")).toBe("75");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save the figure" }).disabled).toBe(false);
    expect([mocks.addCompetitor, mocks.changeCompetitor, mocks.recordCapture].map((sent) => sent.mock.calls.length)).toEqual([1, 1, 1]);
  });

  const CORINTHIAN = competitor({ id: "aaaaaaaa-1111-4111-8111-000000000003", name: "The Corinthian", tier: "secondary", reason: "Weddings of 150." });
  const dinners = { ...ART, reason: "Dinners of 60, in the gallery." };
  const gallery = { ...ART, captures: [capture({ id: "bbbbbbbb-2222-4222-8222-000000000002", competitorId: ART_CLUB, packageName: "Dinner in the gallery", amountMinor: 7_500 })] };
  const steps = [
    {
      form: "a venue added", sent: mocks.addCompetitor, about: "The Corinthian",
      open: () => { add("Add a venue"); },
      fill: () => { fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "The Corinthian" } }); type(WHY, "Weddings of 150."); },
      save: "Add to the set", set: [competitor(), ART, CORINTHIAN], answer: { id: CORINTHIAN.id }, said: "Added The Corinthian to the set.", opens: "Competitor: The Corinthian",
      shows: () => screen.findByRole("button", { name: /^The Corinthian\./u }),
    },
    {
      form: "a venue changed", sent: mocks.changeCompetitor, about: "Glasgow Art Club",
      open: () => { press(/^Glasgow Art Club\./u); press("Change"); },
      fill: () => { type(WHY, "Dinners of 60, in the gallery."); },
      save: "Save the change", set: [competitor(), dinners], answer: { checkReset: false }, said: "Saved Glasgow Art Club.", opens: "Competitor: Glasgow Art Club",
      shows: null,
    },
    {
      form: "a figure recorded", sent: mocks.recordCapture, about: "Dinner in the gallery at Glasgow Art Club",
      open: () => { press(/^Glasgow Art Club\./u); press("Record a figure"); },
      fill: () => {
        type("The page's address", "https://www.glasgowartclub.co.uk/hire");
        type("Package, as they name it", "Dinner in the gallery");
        type("Price, £", "75");
        fireEvent.click(screen.getByLabelText("The page gives no year"));
        fireEvent.click(screen.getByLabelText("Plus VAT"));
      },
      save: "Save the figure", set: [competitor(), gallery], answer: { id: "c1" }, said: "Recorded Dinner in the gallery for Glasgow Art Club.", opens: "Competitor: Glasgow Art Club",
      shows: null,
    },
  ] as const;

  /** Sends one of the three, leaves the desk, comes back and opens the same form while it is on its way. */
  async function sendAndComeBack(step: (typeof steps)[number]): Promise<ReturnType<typeof later<unknown>>> {
    const sent = later<unknown>();
    step.sent.mockReturnValueOnce(sent.answer);
    const left = await openWatch();
    step.open();
    step.fill();
    press(step.save);
    await waitFor(() => { expect(step.sent).toHaveBeenCalledTimes(1); });
    left.unmount();
    await openWatch();
    step.open();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Saving…" }).disabled).toBe(true);
    return sent;
  }

  it.each(steps)("show the set as it now stands once $form is saved on the desk come back to, and leave no form open to send it again", async (step) => {
    const sent = await sendAndComeBack(step);
    const reads = mocks.getCompetitorWatch.mock.calls.length;
    mocks.getCompetitorWatch.mockResolvedValue(watch({ competitors: [...step.set] }));
    await sent.come({ ...step.answer, watch: watch({ competitors: [...step.set] }) });
    expect(notices()).toEqual([{ message: step.said, kind: "success", stays: false }]);
    expect(await screen.findByRole("complementary", { name: step.opens })).toBeTruthy();
    expect(screen.queryByRole("button", { name: step.save })).toBeNull();
    expect(mocks.getCompetitorWatch).toHaveBeenCalledTimes(reads + 1);
    expect(step.sent).toHaveBeenCalledTimes(1);
  });

  it.each(steps)("have the set read again, on the desk come back to, when no answer came to $form", async (step) => {
    const sent = await sendAndComeBack(step);
    const reads = mocks.getCompetitorWatch.mock.calls.length;
    mocks.getCompetitorWatch.mockResolvedValue(watch({ competitors: [...step.set] }));
    await sent.fail(noAnswer());
    expect(notices()).toEqual([{ kind: "error", stays: true,
      message: `${step.about}: No answer came, so nobody can tell yet whether this was saved. The competitor set is being read again: look there before you save it again. What you typed is kept on the Pricing desk.` }]);
    await waitFor(() => { expect(mocks.getCompetitorWatch).toHaveBeenCalledTimes(reads + 1); });
    if (step.shows !== null) expect(await step.shows()).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: step.save }).disabled).toBe(false);
  });

  it("let a figure go by the press that says so", async () => {
    await openWatch();
    press(/^Glasgow Art Club\./u);
    press("Record a figure");
    type("Package, as they name it", "Dinner in the gallery");
    press("Discard this figure");
    expect(unsavedWordsNamed("u1")).toEqual([]);
    expect(screen.queryByText("Not saved yet:")).toBeNull();
    press("Record a figure");
    expect(field("Package, as they name it")).toBe("");
  });

  it("take a kept screenshot out by a press, and put the keyboard on the way to choose another", async () => {
    await openWatch();
    press(/^Glasgow Art Club\./u);
    press("Record a figure");
    fireEvent.change(screen.getByLabelText("A screenshot or the brochure (optional)"), { target: { files: [new File(["png"], "wrong.png", { type: "image/png" })] } });
    press(/^voco Grand Central\./u);
    press("A figure for Glasgow Art Club");
    press("Take out wrong.png");
    expect(screen.queryByText("wrong.png")).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("A screenshot or the brochure (optional)"));
  });
});
