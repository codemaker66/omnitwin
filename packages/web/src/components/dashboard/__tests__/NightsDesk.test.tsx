import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CloseNight, Night, Nights, ReviewNight } from "@omnitwin/types";
import type { ReactElement } from "react";
import { ApiError } from "../../../api/client.js";
import { nightAccount } from "../../../lib/night-account.js";
import { PRESS_SETTLES_MS } from "../../../pages/hallkeeper/night/use-presses.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { SATURDAY } from "../../../test/night-board.js";
import {
  CHAIR, chair, CLOSE, DOOR, door, FRIDAY, LOOK, OFFICE_VENUE, officeNight, signInOffice, SUNDAY_MORNING, thingOf, WINE, wine,
} from "../../../test/office-night.js";
import { forgetAllDeskWords, unsavedWordsNamed } from "../desk-words.js";
import { summaryOf } from "../nights/nights-format.js";
import { forgetNightsWaiting, useNightsWaiting } from "../nights/nights-waiting.js";
import { NightsDesk } from "../NightsDesk.js";

// ---------------------------------------------------------------------------
// The office's morning, as a person at it sees and presses it. The venue is a
// stand-in that keeps the promises the page counts on: a look names every
// thing as it was read and the look it was made from, or it is refused.
// ---------------------------------------------------------------------------

type Read = (venueId: string, day: string, signal?: AbortSignal) => Promise<Night>;
const api = vi.hoisted(() => ({
  listNights: vi.fn<(venueId: string, before?: string, signal?: AbortSignal) => Promise<Nights>>(),
  getNight: vi.fn<Read>(),
  reviewNight: vi.fn<(venueId: string, day: string, body: ReviewNight, signal?: AbortSignal) => Promise<Night>>(),
  closeNight: vi.fn<(venueId: string, day: string, body: CloseNight, signal?: AbortSignal) => Promise<Night>>(),
}));
vi.mock("../../../api/night-close.js", () => api);
vi.mock("../nights/use-night-venue.js", () => {
  const facts = { timeZone: "Europe/London", dayBoundaryHour: 4, roomNames: new Map<string, string>(), settled: true, boundaryKnown: true };
  return { useNightVenue: () => facts };
});
const screenWidth = vi.hoisted(() => ({ wide: true }));
vi.mock("../../../hooks/use-media-query.js", () => ({ useMediaQuery: () => screenWidth.wide }));

const THURSDAY = "2027-06-03";
const GLASS = "00000000-0000-4000-8000-0000000000f4";
const saturday = (more: Partial<Night> = {}): Night => officeNight(more);
const friday = (more: Partial<Night> = {}): Night => officeNight({
  day: FRIDAY, close: { ...CLOSE, id: "00000000-0000-4000-8000-0000000000d2", closedAt: "2027-06-04T22:58:00.000Z", closedByName: "Jamie Orr" },
  items: [thingOf(GLASS, { kind: "damage", words: "a cracked tumbler", quantity: null })], ...more,
});

let hall: Map<string, Night>;
/** How many nights the venue sends at a time. */
let pageOf = 30;
function put(...nights: readonly Night[]): void {
  for (const night of nights) hall.set(night.day, night);
}
function nightOf(day: string): Night {
  const night = hall.get(day);
  if (night === undefined) throw new Error(`The hall has no night of ${day}.`);
  return night;
}

/** The look as the venue takes it: in full, and from what stands now. */
function look(day: string, body: ReviewNight, byName = "Fiona Shaw"): Night {
  const night = nightOf(day);
  if (night.close === null) throw new ApiError(409, "This night is open again. It can be looked through once it is closed.", "NIGHT_NOT_CLOSED");
  const as = (items: readonly { readonly id: string; readonly revision: number }[]): string => items.map((item) => `${item.id}:${String(item.revision)}`).sort().join();
  if (as(night.items) !== as(body.items) || (night.review?.at ?? null) !== body.was) {
    throw new ApiError(409, "Something on this night has changed since you opened it. Look at it again before you decide.", "NIGHT_CHANGED");
  }
  const next: Night = {
    ...night, standing: "reviewed", review: { at: `2027-06-06T08:${String(20 + body.items.length).padStart(2, "0")}:00.000Z`, byName, note: body.note ?? null, decisionTakenOff: false },
    items: night.items.map((item) => {
      const sent = body.items.find((one) => one.id === item.id);
      return { ...item, decided: true, chargeMinor: sent?.chargeMinor ?? null, chargeNote: sent?.note ?? null };
    }),
  };
  put(next);
  return next;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: SUNDAY_MORNING });
  screenWidth.wide = true;
  hall = new Map();
  pageOf = 30;
  signInOffice();
  useToastStore.setState({ toasts: [] });
  api.listNights.mockImplementation((_venue, before) => {
    const nights = [...hall.values()].filter((night) => before === undefined || night.day < before).sort((a, b) => (a.day < b.day ? 1 : -1)).map(summaryOf);
    return Promise.resolve({ nights: nights.slice(0, pageOf), more: nights.length > pageOf, toLookThrough: [...hall.values()].filter((night) => night.standing === "closed").length });
  });
  api.getNight.mockImplementation((_venue, day) => Promise.resolve(nightOf(day)));
  api.reviewNight.mockImplementation((_venue, day, body) => new Promise((resolve) => { resolve(look(day, body)); }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  forgetAllDeskWords();
  forgetNightsWaiting();
});

const WINE_SAID = "Used: 3 × bottles of house red.";
const CHAIR_SAID = "Damaged: a gilt chair, back leg split.";
const panel = (name = "Saturday 5 June"): HTMLElement => screen.getByRole("region", { name });
/** The night on the panel, once it has been read. */
const open = async (name = "Saturday 5 June"): Promise<HTMLElement> => {
  const night = await screen.findByRole("region", { name });
  await waitFor(() => { expect(night.querySelector(".nights-account")).not.toBeNull(); });
  return night;
};
const thing = (said: string): HTMLElement => screen.getByRole("group", { name: said });
const amount = (said: string): HTMLInputElement => within(thing(said)).getByRole<HTMLInputElement>("textbox", { name: "Charge in pounds" });
const nothing = (said: string): HTMLInputElement => within(thing(said)).getByRole<HTMLInputElement>("checkbox", { name: "Nothing to charge" });
const type = (field: HTMLElement, value: string): void => { fireEvent.change(field, { target: { value } }); };
/** Pressed from the keyboard. */
const press = (button: HTMLElement): void => {
  button.focus();
  fireEvent.click(button);
};
const holdsTheKeyboard = (find: () => HTMLElement): Promise<void> => waitFor(() => { expect(document.activeElement).toBe(find()); });
const theLook = (): HTMLElement => screen.getByRole("button", { name: "Looked through" });
/** Everything is read again, as when the device comes back online. */
const readAgain = async (): Promise<void> => {
  act(() => { window.dispatchEvent(new Event("online")); });
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
};
/** The clock that tells a second tap from a press, in the case's own hands. Resolves what moves it on. */
const handClock = (): ((ms: number) => void) => {
  let now = 1000;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  onTestFinished(() => { clock.mockRestore(); });
  return (ms) => { now += ms; };
};

describe("the office's morning", () => {
  it("has what was noted about the building first, then the nights, and opens on the newest night to look through", async () => {
    put(saturday(), friday(), officeNight({ day: THURSDAY, standing: "reviewed", review: LOOK, items: [door({ id: GLASS, words: "Mended since", decided: true })] }));
    const onNightShown = vi.fn();
    render(<NightsDesk onNightShown={onNightShown} />);
    const night = await open();
    const sheet = screen.getByRole("region", { name: "Nights" });
    expect(within(sheet).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["About the building", "The nights"]);
    expect(await within(sheet).findByRole("button", { name: "The rear door sticks. Saturday 5 June" })).toBeTruthy();
    expect(sheet.textContent).not.toContain("Mended since");
    expect(sheet.textContent).toContain("2 nights are still to look through.");
    expect(within(sheet).getAllByRole("button", { name: /used|damaged|Looked/u }).map((row) => row.getAttribute("aria-label"))).toEqual([
      "Saturday 5 June. Closed at 00:42 by Elaine Kerr. 1 used, 1 damaged, 1 about the building. To look through.",
      "Friday 4 June. Closed at 23:58 by Jamie Orr. 1 damaged. To look through.",
      "Thursday 3 June. Closed at 00:42 on Sun 6 Jun by Elaine Kerr. 1 about the building. Looked through by Fiona Shaw.",
    ]);
    // The desk opened it, not the person: the keyboard and the address stay where they were.
    expect([document.activeElement === document.body, onNightShown.mock.calls]).toEqual([true, []]);
    // The very sentences the floor closed on.
    const said = nightAccount({ night: saturday(), timeZone: "Europe/London" }).map((line) => line.words);
    expect([...night.querySelectorAll(".nights-words")].map((line) => line.textContent)).toEqual(said);
  });

  it("asks what to charge for each thing, says what it does, and names what is not chosen instead of taking it as nothing", async () => {
    put(saturday());
    render(<NightsDesk />);
    await open();
    expect(theLook().getAttribute("aria-describedby")).toBe(screen.getByText("This charges nobody and sends nothing. It is kept here for the invoice.").id);
    expect(screen.queryByRole("group", { name: /The building/u })).toBeNull();
    type(amount(WINE_SAID), "132");
    expect(screen.getByRole("button", { name: "a gilt chair, back leg split" })).toBeTruthy();
    fireEvent.click(theLook());
    expect(api.reviewNight).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(amount(CHAIR_SAID));
    await waitFor(() => { expect(amount(CHAIR_SAID).getAttribute("aria-invalid")).toBe("true"); });
    expect(thing(CHAIR_SAID).textContent).toContain("Write an amount, or tick Nothing to charge.");
    fireEvent.click(nothing(CHAIR_SAID));
    expect(thing(CHAIR_SAID).textContent).not.toContain("Write an amount");
    fireEvent.click(theLook());
    await screen.findByText("Looked through. £132.00 is kept here for the invoice.");
    expect(api.reviewNight.mock.calls.map(([venue, day, body]) => [venue, day, body])).toEqual([[OFFICE_VENUE, SATURDAY, {
      closeId: CLOSE.id, was: null, note: null, items: [
        { id: WINE, revision: 1, chargeMinor: 13_200, note: null }, { id: CHAIR, revision: 1, chargeMinor: null, note: null }, { id: DOOR, revision: 1, chargeMinor: null, note: null },
      ],
    }]]);
  });

  it("refuses 42,50 with a mark beside it, and takes 2,800 as two thousand eight hundred", async () => {
    put(saturday({ items: [wine()] }));
    render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "42,50");
    expect(amount(WINE_SAID).getAttribute("aria-invalid")).toBe("false");
    fireEvent.blur(amount(WINE_SAID));
    const field = amount(WINE_SAID);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent).toContain("A comma is for thousands, as in 2,800.");
    fireEvent.click(theLook());
    expect(api.reviewNight).not.toHaveBeenCalled();
    type(field, "2,800");
    fireEvent.click(theLook());
    await screen.findByText("Looked through. £2,800.00 is kept here for the invoice.");
    expect(api.reviewNight.mock.calls[0]?.[2].items[0]?.chargeMinor).toBe(280_000);
  });

  it("goes from one amount to the next by Enter, and from the last to the press, which it does not make", async () => {
    put(saturday());
    render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "132");
    fireEvent.keyDown(amount(WINE_SAID), { key: "Enter" });
    expect(document.activeElement).toBe(amount(CHAIR_SAID));
    type(amount(CHAIR_SAID), "45");
    fireEvent.keyDown(amount(CHAIR_SAID), { key: "Enter" });
    expect(document.activeElement).toBe(theLook());
    expect(screen.getByText("£177.00 in all.")).toBeTruthy();
    expect(api.reviewNight).not.toHaveBeenCalled();
  });

  it("adds up only what is charged: an amount beside Nothing to charge is none", async () => {
    const GLASS_SAID = "Damaged: a cracked tumbler.";
    put(saturday({ items: [wine(), chair(), thingOf(GLASS, { kind: "damage", words: "a cracked tumbler", quantity: null })] }));
    render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "132");
    type(amount(CHAIR_SAID), "45");
    type(amount(GLASS_SAID), "4.50");
    expect(screen.getByText("£181.50 in all.")).toBeTruthy();
    fireEvent.click(nothing(WINE_SAID));
    expect(screen.getByText("£49.50 in all.")).toBeTruthy();
  });

  it("opens on the newest night that is still to look through, and not on a newer one that has been", async () => {
    put(saturday({ standing: "reviewed", review: LOOK, items: [wine({ decided: true })] }), friday());
    render(<NightsDesk />);
    expect(await open("Friday 4 June")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Saturday 5 June" })).toBeNull();
  });

  it("tells the menu how many nights are still to look through", async () => {
    function InTheMenu(): ReactElement {
      return <output>{String(useNightsWaiting(OFFICE_VENUE, false))}</output>;
    }
    put(saturday({ items: [] }), friday());
    render(<><NightsDesk /><InTheMenu /></>);
    await open();
    const menu = document.querySelector("output");
    expect(menu?.textContent).toBe("2");
    fireEvent.click(theLook());
    await waitFor(() => { expect(menu?.textContent).toBe("1"); });
  });

  it("goes on to the next night to look through, not by the second tap of the same finger, and says when there is none", async () => {
    const pass = handClock();
    put(saturday({ items: [] }), friday());
    render(<NightsDesk />);
    await open();
    const button = theLook();
    fireEvent.click(button);
    fireEvent.click(button);
    const onward = await screen.findByRole("button", { name: "Open Friday 4 June" });
    expect(api.reviewNight).toHaveBeenCalledTimes(1);
    expect(document.activeElement?.textContent).toBe("Looked through. ");
    pass(PRESS_SETTLES_MS - 1);
    fireEvent.click(onward);
    expect(screen.queryByRole("region", { name: "Friday 4 June" })).toBeNull();
    pass(1);
    fireEvent.click(onward);
    const next = await open("Friday 4 June");
    await waitFor(() => { expect(document.activeElement).toBe(within(next).getByRole("heading", { name: "Friday 4 June" })); });
    fireEvent.click(await within(next).findByRole("checkbox", { name: "Nothing to charge" }));
    fireEvent.click(theLook());
    expect(await within(next).findByText("Every night that was closed has been looked through.")).toBeTruthy();
    expect(within(next).getByText("Looked through. There is nothing to charge.")).toBeTruthy();
    // The list stands.
    expect(screen.getByRole("button", { name: /^Friday 4 June\..*Looked through by Fiona Shaw\. Nothing to charge\.$/u })).toBeTruthy();
  });
});

describe("a night that changes while the office reads it", () => {
  it("keeps every amount and note when something new came in, shows what it is, and asks again", async () => {
    put(saturday());
    render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "132");
    fireEvent.click(within(thing(WINE_SAID)).getByRole("button", { name: "Add a note" }));
    const note = within(thing(WINE_SAID)).getByRole("textbox", { name: "Note" });
    expect(document.activeElement).toBe(note);
    type(note, "Sent to the family");
    fireEvent.click(nothing(CHAIR_SAID));
    put(saturday({ items: [...saturday().items, thingOf(GLASS, { kind: "damage", words: "a cracked tumbler", quantity: null })] }));
    fireEvent.click(theLook());
    expect(await screen.findByText(/^Something came in or was changed after this night was read, so nothing was saved\. What you typed is still here\./u)).toBeTruthy();
    const glass = await screen.findByRole("group", { name: "Damaged: a cracked tumbler." });
    expect(glass.closest("li")?.textContent).toContain("New since you opened this night");
    expect([amount(WINE_SAID).value, within(thing(WINE_SAID)).getByRole<HTMLTextAreaElement>("textbox", { name: "Note" }).value, nothing(CHAIR_SAID).checked]).toEqual(["132", "Sent to the family", true]);
    fireEvent.click(screen.getByRole("button", { name: "a cracked tumbler" }));
    expect(document.activeElement).toBe(amount("Damaged: a cracked tumbler."));
    type(amount("Damaged: a cracked tumbler."), "4.50");
    fireEvent.click(theLook());
    expect(await screen.findByText("Looked through. £136.50 is kept here for the invoice.")).toBeTruthy();
  });

  it("stands a colleague's amount beside the person's own, and takes the one they choose", async () => {
    put(saturday({ items: [wine()] }));
    render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "132");
    look(SATURDAY, { closeId: CLOSE.id, was: null, note: null, items: [{ id: WINE, revision: 1, chargeMinor: 9900, note: null }] }, "Morag Bell");
    fireEvent.click(theLook());
    const both = await screen.findByTestId("saved-or-yours");
    expect(both.textContent).toContain("Morag Bell decided on this after you began. Choose which it is to be.");
    expect([...both.querySelectorAll("dd")].map((version) => version.textContent)).toEqual(["£99.00", "£132.00"]);
    fireEvent.click(within(both).getByRole("button", { name: "Keep mine: Charge" }));
    expect(amount(WINE_SAID).value).toBe("132");
    fireEvent.click(screen.getByRole("button", { name: "Save what you changed" }));
    expect(await screen.findByText("Looked through. £132.00 is kept here for the invoice.")).toBeTruthy();
    expect(api.reviewNight.mock.calls[1]?.[2].was).toBe("2027-06-06T08:21:00.000Z");
  });

  it("does not take the keyboard from a field when a colleague's decision comes in on another thing", async () => {
    put(saturday());
    render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "132");
    amount(CHAIR_SAID).focus();
    put(saturday({ review: LOOK, items: [wine({ decided: true, chargeMinor: 9900 }), chair(), door({ decided: true })] }));
    await readAgain();
    expect(await screen.findByTestId("saved-or-yours")).toBeTruthy();
    expect(document.activeElement).toBe(amount(CHAIR_SAID));
    expect(panel().textContent).toContain("A colleague has decided on this while you typed: 3 × bottles of house red.");
  });

  it("asks only about what came in after the look, and lets a decision be changed or kept", async () => {
    put(saturday({ review: LOOK, items: [wine({ decided: true, chargeMinor: 13_200, chargeNote: "Sent" }), chair(), door({ decided: true })] }));
    render(<NightsDesk />);
    const night = await open();
    expect(night.textContent).toContain("To look throughLooked through by Fiona Shaw at 09:12. Something came in or was changed after that.");
    expect(thing(WINE_SAID).textContent).toContain("£132.00Sent");
    expect(within(thing(WINE_SAID)).queryByRole("textbox")).toBeNull();
    fireEvent.click(within(thing(WINE_SAID)).getByRole("button", { name: "Change" }));
    const field = amount(WINE_SAID);
    expect([field.value, document.activeElement === field]).toEqual(["132", true]);
    type(field, "99");
    fireEvent.click(within(thing(WINE_SAID)).getByRole("button", { name: "Keep £132.00" }));
    const change = within(thing(WINE_SAID)).getByRole("button", { name: "Change" });
    expect([thing(WINE_SAID).textContent?.includes("£132.00"), document.activeElement === change]).toEqual([true, true]);
    type(amount(CHAIR_SAID), "45");
    fireEvent.click(theLook());
    expect(await screen.findByText("Looked through. £177.00 is kept here for the invoice.")).toBeTruthy();
    expect(api.reviewNight.mock.calls[0]?.[2]).toMatchObject({ was: LOOK.at, items: [{ chargeMinor: 13_200, note: "Sent" }, { chargeMinor: 4500 }, { chargeMinor: null }] });
  });

  it("stands in the list as it was last read, and has the count read again", async () => {
    put(saturday({ items: [wine()] }), friday());
    render(<NightsDesk />);
    await open();
    const sheet = screen.getByRole("region", { name: "Nights" });
    expect(sheet.textContent).toContain("2 nights are still to look through.");
    look(SATURDAY, { closeId: CLOSE.id, was: null, note: null, items: [{ id: WINE, revision: 1, chargeMinor: 9900, note: null }] }, "Morag Bell");
    vi.setSystemTime(Date.parse("2027-06-06T08:21:00.000Z"));
    // The night comes, and the list does not.
    api.listNights.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await readAgain();
    expect(await within(sheet).findByRole("button", { name: /^Saturday 5 June\..*Looked through by Morag Bell/u })).toBeTruthy();
    await waitFor(() => { expect(sheet.textContent).toContain("1 night is still to look through."); });
  });

  it("asks once more about an amount that was typed for other words", async () => {
    put(saturday({ items: [chair()] }));
    render(<NightsDesk />);
    await open();
    type(amount(CHAIR_SAID), "45");
    put(saturday({ items: [chair({ revision: 2, words: "two gilt chairs" })] }));
    await readAgain();
    const stands = await screen.findByRole("button", { name: "£45.00 still stands" });
    expect(thing("Damaged: two gilt chairs.").closest("li")?.textContent).toContain("Changed since you opened this night");
    fireEvent.click(theLook());
    expect([api.reviewNight.mock.calls.length, document.activeElement === stands]).toEqual([0, true]);
    fireEvent.click(stands);
    expect(document.activeElement).toBe(amount("Damaged: two gilt chairs."));
    fireEvent.click(theLook());
    expect(await screen.findByText("Looked through. £45.00 is kept here for the invoice.")).toBeTruthy();
  });

  it("says what was typed for a thing that has been taken away, until it is let go", async () => {
    put(saturday());
    render(<NightsDesk />);
    await open();
    type(amount(CHAIR_SAID), "45");
    put(saturday({ items: [wine()] }));
    await readAgain();
    await waitFor(() => { expect(panel().textContent).toContain("a gilt chair, back leg split has been taken away from this night. You had typed: £45.00."); });
    fireEvent.click(screen.getByRole("button", { name: "Let it go: a gilt chair, back leg split" }));
    expect(panel().textContent).not.toContain("taken away");
    expect(document.activeElement).toBe(theLook());
  });
});

describe("a press that nobody answers", () => {
  it("says that nobody can tell, reads the night again, and says what it shows", async () => {
    put(saturday({ items: [wine()] }));
    render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "132");
    // It got there, and the answer did not come back.
    api.reviewNight.mockImplementationOnce((_venue, day, body) => { look(day, body); return Promise.reject(new TypeError("Failed to fetch")); });
    fireEvent.click(theLook());
    expect(await screen.findByText("Looked through. £132.00 is kept here for the invoice.")).toBeTruthy();
    expect(api.reviewNight).toHaveBeenCalledTimes(1);
  });

  it("says so where the night does not show it, with everything typed still there", async () => {
    put(saturday({ items: [wine()] }));
    render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "132");
    api.reviewNight.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(theLook());
    expect(await screen.findByText("No answer came, and the night does not show what you chose. It is still here: press again.")).toBeTruthy();
    expect(amount(WINE_SAID).value).toBe("132");
    await waitFor(() => { expect(theLook().getAttribute("aria-disabled")).toBe("false"); });
  });

  it("still says why when the night is opened again", async () => {
    put(saturday({ items: [wine()] }), friday());
    render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "132");
    api.reviewNight.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(theLook());
    const why = "No answer came, and the night does not show what you chose. It is still here: press again.";
    expect(await screen.findByText(why)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Friday 4 June\. Closed/u }));
    await open("Friday 4 June");
    expect(screen.queryByText(why)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Saturday 5 June\. Closed/u }));
    await open();
    expect(screen.getByText(why)).toBeTruthy();
  });

  it("holds the fields while it is on its way", async () => {
    put(saturday({ items: [wine()] }));
    render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "132");
    api.reviewNight.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(theLook());
    expect([amount(WINE_SAID).readOnly, screen.getByRole("button", { name: "Saving…" }).getAttribute("aria-disabled")]).toEqual([true, "true"]);
    fireEvent.click(nothing(WINE_SAID));
    expect(nothing(WINE_SAID).checked).toBe(false);
  });
});

describe("what cannot be read", () => {
  it("says that the nights could not be read and reads them when pressed, and says no number meanwhile", async () => {
    put(saturday());
    api.listNights.mockRejectedValueOnce(new ApiError(401, "Session expired", "UNAUTHORIZED"));
    render(<NightsDesk />);
    expect(await screen.findByText("Your sign-in has run out, so the nights could not be read. Sign in again.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/still to look through|Every night/u);
    press(screen.getByRole("button", { name: "Try again" }));
    expect(await open()).toBeTruthy();
    // The button has gone, and the keyboard is still on the sheet.
    await holdsTheKeyboard(() => screen.getByRole("heading", { level: 1, name: "Nights" }));
  });

  it("reads earlier nights below the list, and goes on from the first of them", async () => {
    pageOf = 1;
    put(saturday(), friday());
    render(<NightsDesk />);
    await open();
    expect(screen.queryByRole("button", { name: /^Friday 4 June/u })).toBeNull();
    // How many wait is the venue's own count, and not the list's.
    expect(screen.getByRole("region", { name: "Nights" }).textContent).toContain("2 nights are still to look through.");
    press(screen.getByRole("button", { name: "Earlier nights" }));
    await holdsTheKeyboard(() => screen.getByRole("button", { name: /^Friday 4 June\. Closed/u }));
    expect(screen.queryByRole("button", { name: "Earlier nights" })).toBeNull();
  });

  it("leaves the keyboard where it was when earlier nights could not be read", async () => {
    pageOf = 1;
    put(saturday(), friday());
    render(<NightsDesk />);
    await open();
    api.listNights.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    press(screen.getByRole("button", { name: "Earlier nights" }));
    expect(await screen.findByText("Earlier nights could not be read. Try again.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Earlier nights" }));
  });

  it("shows what was noted on six nights, and goes on to the notes before those when they are asked for", async () => {
    for (let date = 11; date < 18; date += 1) {
      const day = `2027-05-${String(date)}`;
      put(saturday({ day, items: [door({ words: `Noted on the ${String(date)}th` })] }));
    }
    render(<NightsDesk />);
    const notes = await screen.findByRole("region", { name: "About the building" });
    await within(notes).findByText("Noted on the 12th.");
    expect(within(notes).queryByText("Noted on the 11th.")).toBeNull();
    press(within(notes).getByRole("button", { name: "What was noted on 1 night before these" }));
    await holdsTheKeyboard(() => within(notes).getByRole("button", { name: /^Noted on the 11th\./u }));
  });

  it("keeps the list and the night as they stood, and says from when they are", async () => {
    put(saturday());
    render(<NightsDesk />);
    await open();
    api.listNights.mockRejectedValue(new TypeError("Failed to fetch"));
    api.getNight.mockRejectedValue(new TypeError("Failed to fetch"));
    await readAgain();
    expect(await screen.findByText("The nights could not be read. This is how they stood at 09:20.")).toBeTruthy();
    expect(screen.getByText("This night could not be read again, so this is how it stood at 09:20.")).toBeTruthy();
    expect(amount(WINE_SAID)).toBeTruthy();
  });

  it("offers a night that could not be read once more", async () => {
    put(saturday());
    api.getNight.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<NightsDesk />);
    expect(await screen.findByText("This night could not be read.")).toBeTruthy();
    press(within(panel()).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(amount(WINE_SAID)).toBeTruthy(); });
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Saturday 5 June" }));
  });

  it("says which night's notes could not be read, and goes on to them once they are", async () => {
    put(saturday(), friday({ items: [door({ id: GLASS, words: "A lamp flickers" })] }));
    let answers = false;
    api.getNight.mockImplementation((_venue, day) => (day === FRIDAY && !answers ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(nightOf(day))));
    render(<NightsDesk />);
    await open();
    const notes = screen.getByRole("region", { name: "About the building" });
    expect(await within(notes).findByText("What was noted on Friday 4 June could not be read.")).toBeTruthy();
    answers = true;
    press(within(notes).getByRole("button", { name: "Try again: Friday 4 June" }));
    await holdsTheKeyboard(() => within(notes).getByRole("button", { name: /^A lamp flickers\./u }));
  });

  it("says that an account has no venue, and reads nothing", () => {
    signInOffice({ venueId: null, platformRole: "admin" });
    render(<NightsDesk />);
    expect(screen.getByText("This account is not connected to a venue, so there are no nights to show here.")).toBeTruthy();
    expect(api.listNights).not.toHaveBeenCalled();
  });
});

describe("a night that nobody closed", () => {
  const forgotten = (): Night => saturday({ standing: "open", close: null });

  it("is closed by the office, and then looked through", async () => {
    const pass = handClock();
    put(forgotten());
    api.closeNight.mockImplementation((_venue, day) => {
      put(saturday());
      return Promise.resolve(nightOf(day));
    });
    render(<NightsDesk nightDay={SATURDAY} />);
    const night = await open();
    // The page knows what has reached the venue, and says so beside the press that closes the night in somebody's place.
    await within(night).findByText("No close has reached the venue for this night. It can be looked through once it is closed.");
    const hint = within(night).getByText("A close may still wait on somebody’s phone. It is sent once they open the Day Board there.");
    expect(within(night).getByRole("button", { name: "Close this night" }).getAttribute("aria-describedby")).toBe(hint.id);
    expect(within(night).queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: /^Saturday 5 June\. Not closed\. /u })).toBeTruthy();
    // Nothing waits to be looked through, and nobody is told that it has been.
    expect(screen.getByRole("region", { name: "Nights" }).textContent).toContain("No close has reached the venue yet.");
    fireEvent.click(within(night).getByRole("button", { name: "Close this night" }));
    await waitFor(() => { expect(amount(WINE_SAID)).toBeTruthy(); });
    expect(document.activeElement).toBe(within(night).getByRole("heading", { name: "Saturday 5 June" }));
    expect(api.closeNight.mock.calls[0]?.[2].closedAt).toBe("2027-06-06T08:20:00.000Z");
    type(amount(WINE_SAID), "132");
    fireEvent.click(nothing(CHAIR_SAID));
    // The second tap of the finger that closed it is no look.
    fireEvent.click(theLook());
    expect(api.reviewNight).not.toHaveBeenCalled();
    pass(PRESS_SETTLES_MS);
    fireEvent.click(theLook());
    expect(await within(night).findByText("Looked through. £132.00 is kept here for the invoice.")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Nights" }).textContent).toContain("Every night that was closed has been looked through.");
  });

  it("cannot be closed where it is tonight's, or too long ago", async () => {
    put(saturday({ day: "2027-06-06", standing: "open", close: null }), saturday({ day: "2027-04-10", standing: "open", close: null }));
    render(<NightsDesk nightDay="2027-06-06" />);
    expect(await screen.findByText("Tonight can be looked through once it is closed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close this night" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Saturday 10 April\./u }));
    expect(await screen.findByText("No close has reached the venue for this night, and it is too long ago to close now.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close this night" })).toBeNull();
  });
});

describe("on a phone, and along the address", () => {
  it("shows the list first; a night takes its place, and gives it back with the keyboard on its row", async () => {
    screenWidth.wide = false;
    put(saturday(), friday());
    const onNightShown = vi.fn();
    render(<NightsDesk onNightShown={onNightShown} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Friday 4 June\. Closed/u }));
    const night = await open("Friday 4 June");
    expect(screen.queryByRole("region", { name: "Nights" })).toBeNull();
    expect(document.activeElement).toBe(within(night).getByRole("heading", { name: "Friday 4 June" }));
    fireEvent.click(within(night).getByRole("button", { name: "Back to the nights" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Friday 4 June\. Closed/u }));
    expect(onNightShown.mock.calls).toEqual([[FRIDAY], [null]]);
  });

  it("opens the night that the address names, and does not write the address again", async () => {
    screenWidth.wide = false;
    put(saturday(), friday());
    const onNightShown = vi.fn();
    const { rerender } = render(<NightsDesk nightDay={FRIDAY} onNightShown={onNightShown} />);
    expect(await open("Friday 4 June")).toBeTruthy();
    expect(onNightShown).not.toHaveBeenCalled();
    rerender(<NightsDesk nightDay={SATURDAY} onNightShown={onNightShown} />);
    expect(await open()).toBeTruthy();
    expect(onNightShown).not.toHaveBeenCalled();
  });

  it("does not open a night by itself once the person has closed one", async () => {
    put(saturday(), friday());
    render(<NightsDesk />);
    fireEvent.keyDown(await open(), { key: "Escape" });
    await readAgain();
    expect(screen.queryByRole("region", { name: "Saturday 5 June" })).toBeNull();
    expect(screen.getByRole("heading", { name: "2 nights to look through" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Saturday 5 June\. Closed/u }));
  });

  it("does not open a newer night over the list once the person has put one away", async () => {
    put(friday());
    render(<NightsDesk />);
    await open("Friday 4 June");
    fireEvent.click(screen.getByRole("button", { name: "Put this night away" }));
    put(saturday());
    await readAgain();
    expect(await screen.findByRole("button", { name: /^Saturday 5 June\. Closed/u })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Saturday 5 June" })).toBeNull();
  });

  it("begins afresh for whoever signs in next, and not with the night of the person before", async () => {
    put(saturday(), friday());
    render(<NightsDesk />);
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^Friday 4 June\. Closed/u }));
    await open("Friday 4 June");
    act(() => { signInOffice({ id: "00000000-0000-4000-8000-0000000000e8", name: "Morag Bell" }); });
    expect(await open()).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Friday 4 June" })).toBeNull();
  });

  it("steps through the nights with j and k, and leaves both letters to a field", async () => {
    put(saturday(), friday());
    render(<NightsDesk />);
    const night = await open();
    fireEvent.keyDown(amount(WINE_SAID), { key: "j" });
    expect(screen.queryByRole("region", { name: "Friday 4 June" })).toBeNull();
    fireEvent.keyDown(within(night).getByRole("heading", { name: "Saturday 5 June" }), { key: "j" });
    fireEvent.keyDown(within(await open("Friday 4 June")).getByRole("heading", { name: "Friday 4 June" }), { key: "k" });
    expect(await open()).toBeTruthy();
  });

  it("puts a large photograph away by Escape, and leaves the night open", async () => {
    put(saturday({ items: [chair({ photos: [{ id: GLASS, readUrl: "https://pictures.example.test/chair" }] })] }));
    render(<NightsDesk />);
    await open();
    const small = screen.getByRole("button", { name: "Open photograph, large" });
    small.focus();
    fireEvent.click(small);
    fireEvent.keyDown(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }), { key: "Escape" });
    expect([screen.queryByRole("dialog"), document.activeElement === small, panel().isConnected]).toEqual([null, true, true]);
  });

  it("puts it away by an Escape pressed before the keyboard has come to it, and still leaves the night open", async () => {
    put(saturday({ items: [chair({ photos: [{ id: GLASS, readUrl: "https://pictures.example.test/chair" }] })] }));
    render(<NightsDesk />);
    await open();
    const small = screen.getByRole("button", { name: "Open photograph, large" });
    small.focus();
    fireEvent.click(small);
    expect([screen.getByRole("dialog").isConnected, document.activeElement === small]).toEqual([true, true]);
    fireEvent.keyDown(small, { key: "Escape" });
    expect([screen.queryByRole("dialog"), document.activeElement === small, panel().isConnected]).toEqual([null, true, true]);
    // With nothing large over it, Escape is the desk's again.
    fireEvent.keyDown(small, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Saturday 5 June" })).toBeNull();
  });
});

describe("work left half way", () => {
  it("is kept when the page is left, named on the sheet and at Sign Out, and there again when the night is opened", async () => {
    put(saturday(), friday());
    const first = render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "132");
    first.unmount();
    expect(unsavedWordsNamed("00000000-0000-4000-8000-0000000000e7")).toEqual(["what to charge for a night"]);
    render(<NightsDesk nightDay={FRIDAY} />);
    await open("Friday 4 June");
    expect(await screen.findByRole("button", { name: /^Saturday 5 June\..* Typed and not saved\.$/u })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Saturday 5 June" }));
    await waitFor(() => { expect(amount(WINE_SAID).value).toBe("132"); });
  });

  it("lets go of what was typed when a colleague's look came to the same", async () => {
    put(saturday({ items: [wine()] }));
    render(<NightsDesk />);
    await open();
    type(amount(WINE_SAID), "132");
    look(SATURDAY, { closeId: CLOSE.id, was: null, note: null, items: [{ id: WINE, revision: 1, chargeMinor: 13_200, note: null }] }, "Morag Bell");
    await readAgain();
    await waitFor(() => { expect(panel().textContent).toContain("Looked through by Morag Bell"); });
    await waitFor(() => { expect(unsavedWordsNamed("00000000-0000-4000-8000-0000000000e7")).toEqual([]); });
    expect(thing(WINE_SAID).textContent).toContain("£132.00");
  });
});
