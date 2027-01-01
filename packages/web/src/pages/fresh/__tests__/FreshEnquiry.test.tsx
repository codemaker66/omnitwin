import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GUEST_ENQUIRY_LATEST_EVENT_DATE, GUEST_ENQUIRY_LIMITS, TRADES_HALL_ENQUIRY_VENUE_SLUG } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { pressEnterIn } from "../../../test/implicit-submit.js";
import { expectOutOfReach, hiddenTrapIn } from "../../../test/enquiry-trap.js";
import type * as Configurations from "../../../api/configurations.js";

const mocks = vi.hoisted(() => ({
  submitGuestEnquiry: vi.fn<(input: unknown) => Promise<unknown>>(),
}));
vi.mock("../../../api/configurations.js", () => ({ submitGuestEnquiry: mocks.submitGuestEnquiry }));

const { FreshEnquiry, eventDateRefusal, guestCountFrom } = await import("../FreshEnquiry.js");
const {
  FRESH_ENQUIRY_CRAFT_PREFIX,
  FRESH_ENQUIRY_DATE_AFTER_LAST,
  FRESH_ENQUIRY_DATE_BEFORE_TODAY,
  FRESH_ENQUIRY_DATE_LABEL,
  FRESH_ENQUIRY_DATE_NOT_A_DATE,
  FRESH_ENQUIRY_EMAIL_INVALID,
  FRESH_ENQUIRY_EMAIL_REQUIRED,
  FRESH_ENQUIRY_SENDING,
  FRESH_ENQUIRY_SENT_LINE,
  FRESH_ENQUIRY_SENT_TITLE,
  FRESH_ENQUIRY_UNANSWERED,
} = await import("../fresh-copy.js");

// ---------------------------------------------------------------------------
// The composer's POST — what reaches the events team from the front door and
// /fresh. The page draws the message before it is sent; this pins that what
// is posted is that same message, addressed the way the API resolves it.
// ---------------------------------------------------------------------------

afterEach(() => {
  cleanup();
  mocks.submitGuestEnquiry.mockReset();
  window.history.replaceState({}, "", "/");
});

/** The form as somebody finds it on that day. */
function onTheDay(year: number, month: number, day: number): void {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(year, month - 1, day, 12) });
  onTestFinished(() => { vi.useRealTimers(); });
}

/** Press an occasion's pill. */
function choose(occasion: string): void {
  fireEvent.click(screen.getByRole("button", { name: occasion }));
}

function guestsField(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>("spinbutton", { name: /^Guests \(optional\)/u });
}

function giveGuests(typed: string): void {
  fireEvent.change(guestsField(), { target: { value: typed } });
}

/** The subject, the letter and the answer's lines, as the visitor reads them. */
function subject(): string {
  return document.querySelector(".fr-enq-subject")?.textContent ?? "no subject";
}
function letter(): string {
  return document.querySelector(".fr-enq-body")?.textContent ?? "no letter";
}
function answer(): readonly (string | null)[] {
  return [...document.querySelectorAll(".fr-enq-answer p")].map((line) => line.textContent);
}

/** A date or number control as a browser leaves it when it holds something it
 *  cannot read (`unreadable`): an empty value, and its validity's badInput. */
function controlHolds(field: HTMLInputElement, unreadable: boolean): void {
  Object.defineProperty(field, "validity", { configurable: true, get: () => ({ badInput: unreadable, valid: !unreadable }) });
}

/** What the page posted, once it has posted exactly once. */
async function posted(): Promise<Record<string, unknown>> {
  await waitFor(() => { expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1); });
  return mocks.submitGuestEnquiry.mock.calls[0]?.[0] as Record<string, unknown>;
}

function send(email = "couple@example.test"): void {
  const field = screen.getByLabelText("Your email");
  fireEvent.change(field, { target: { value: email } });
  fireEvent.click(screen.getByRole("button", { name: "Send enquiry" }));
}

describe("FreshEnquiry — the enquiry it posts", () => {
  it("posts the drafted enquiry on the venue path as a website enquiry, then confirms it", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-1" });
    render(<FreshEnquiry />);
    choose("Wedding");
    giveGuests("100");
    const draft = document.querySelector(".fr-enq-body")?.textContent ?? "";
    send();
    expect(await screen.findByText("Enquiry sent")).toBeTruthy();
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1);
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledWith({
      venueSlug: TRADES_HALL_ENQUIRY_VENUE_SLUG,
      source: "website",
      email: "couple@example.test",
      name: undefined,
      phone: undefined,
      eventDate: undefined,
      eventType: "wedding",
      guestCount: 100,
      message: draft,
      // The hidden trap's two readings: its field, empty, and how long the form was open.
      trap: "",
      openMs: expect.any(Number) as number,
    }, { stopAfterMs: 35_000 });
  });

  it("carries the quiz's Craft in the message it posts, exactly as the visitor read it", async () => {
    window.history.replaceState({}, "", "/?craft=THE%20MALTMEN#enquire");
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-2" });
    render(<FreshEnquiry />);
    const draft = document.querySelector(".fr-enq-body")?.textContent ?? "";
    expect(draft.endsWith(`${FRESH_ENQUIRY_CRAFT_PREFIX} The Maltmen.`)).toBe(true);
    send();
    expect(await screen.findByText("Enquiry sent")).toBeTruthy();
    expect(mocks.submitGuestEnquiry.mock.calls[0]?.[0]).toMatchObject({ message: draft });
  });

  it("asks for the introduction, and names no event, when somebody comes from the quiz and gives only an email", async () => {
    window.history.replaceState({}, "", "/?craft=THE%20MALTMEN#enquire");
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-craft" });
    render(<FreshEnquiry />);
    expect(subject()).toBe("Enquiry — an introduction");
    expect(letter()).toBe("Hello,\n\nCould you introduce me to the Maltmen?\n\nThank you,\n\nFrom the Discover Your Craft quiz, my Craft was The Maltmen.");
    const read = letter();
    send();
    const sent = await posted();
    expect(sent.message).toBe(read);
    expect([sent.eventType, sent.guestCount]).toEqual([undefined, undefined]);
  });

  it("asks for the introduction first and for the event after it when both are wanted, and for the introduction alone again when the event is taken back", () => {
    window.history.replaceState({}, "", "/?craft=THE%20MALTMEN&room=saloon#enquire");
    render(<FreshEnquiry />);
    choose("Dinner");
    giveGuests("40");
    expect(subject()).toBe("Enquiry — Dinner for 40");
    expect(letter()).toBe([
      "Hello,", "",
      "Could you introduce me to the Maltmen?", "",
      "We're also considering Trades Hall for a dinner — 40 guests, date still open.",
      "We've been looking at a plan of the Saloon.", "",
      "Could you tell us about availability and next steps?", "",
      "Thank you,", "",
      "From the Discover Your Craft quiz, my Craft was The Maltmen.",
    ].join("\n"));
    choose("Dinner");
    giveGuests("");
    choose("The Saloon");
    expect(subject()).toBe("Enquiry — an introduction");
    expect(letter()).not.toMatch(/considering|availability|Saloon/u);
  });

  it("answers for the room of the plan they were sent, on screen and in the letter, and files the enquiry under it", async () => {
    window.history.replaceState({}, "", "/?room=robert-adam-room#enquire");
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-room" });
    render(<FreshEnquiry />);
    choose("Wedding");
    fireEvent.change(screen.getByRole("spinbutton", { name: "Guests (optional)" }), { target: { value: "90" } });
    // For 90 at a wedding the plan's room is too small: said above the letter
    // and in it, and no other room is called theirs.
    const answer = document.querySelector(".fr-enq-answer");
    expect(answer?.querySelector(".fr-enq-fit")?.textContent).toBe("For 90 seated for the wedding breakfast, the Robert Adam Room is published for 60, fewer than your number.");
    expect(answer?.textContent).toContain("The Grand Hall (180) would hold you.");
    expect(answer?.textContent).not.toMatch(/right scale|would also hold you/u);
    const draft = document.querySelector(".fr-enq-body")?.textContent ?? "";
    expect(draft).toContain("We've been looking at a plan of the Robert Adam Room. We know we're beyond its published capacity and would value your advice.");
    expect(draft).not.toMatch(/Grand Hall|looks the right scale for our numbers/u);
    send();
    expect(await screen.findByText("Enquiry sent")).toBeTruthy();
    expect(mocks.submitGuestEnquiry.mock.calls[0]?.[0]).toMatchObject({ roomSlug: "robert-adam-room", message: draft });
  });

  it("holds no number against the plan's room, on screen or in the letter, before they have given one", () => {
    window.history.replaceState({}, "", "/?room=robert-adam-room#enquire");
    render(<FreshEnquiry />);
    const fit = (): string | null | undefined => document.querySelector(".fr-enq-answer .fr-enq-fit")?.textContent;
    const draft = (): string => document.querySelector(".fr-enq-body")?.textContent ?? "";
    choose("Wedding");
    expect(fit()).toBe("The Robert Adam Room is published for 60 seated for the wedding breakfast.");
    expect(document.querySelector(".fr-enq-answer")?.textContent).not.toMatch(/your number|hold you/u);
    expect(draft()).toContain("We've been looking at a plan of the Robert Adam Room.\n");
    expect(draft()).not.toContain("beyond");
    // Another kind of event is no number either.
    fireEvent.click(screen.getByRole("button", { name: "Drinks reception" }));
    expect(fit()).toBe("The Robert Adam Room is published for 150 standing with drinks.");
    // A number, once they type one, is theirs.
    const guests = screen.getByRole("spinbutton", { name: "Guests (optional)" });
    fireEvent.click(screen.getByRole("button", { name: "Wedding" }));
    fireEvent.change(guests, { target: { value: "10" } });
    fireEvent.change(guests, { target: { value: "100" } });
    expect(fit()).toBe("For 100 seated for the wedding breakfast, the Robert Adam Room is published for 60, fewer than your number.");
    expect(draft()).toContain("We know we're beyond its published capacity and would value your advice.");
  });

  it("says the plan's room holds them when it does, and the others that would as well", () => {
    window.history.replaceState({}, "", "/?room=robert-adam-room#enquire");
    render(<FreshEnquiry />);
    choose("Wedding");
    fireEvent.change(screen.getByRole("spinbutton", { name: "Guests (optional)" }), { target: { value: "40" } });
    const answer = document.querySelector(".fr-enq-answer");
    expect(answer?.querySelector(".fr-enq-fit")?.textContent).toBe("For 40 seated for the wedding breakfast, the Robert Adam Room holds your number — published capacity 60.");
    expect(answer?.textContent).toContain("The North Gallery (40), The South Gallery (40), The Saloon (60), The Reception Room (60) and The Grand Hall (180) would also hold you.");
    const draft = document.querySelector(".fr-enq-body")?.textContent ?? "";
    expect(draft).toContain("We've been looking at a plan of the Robert Adam Room.\n");
    expect(draft).not.toContain("beyond its published capacity");
  });

  it.each([
    "/?room=Grand%20Hall%20(our%20own%20words)#enquire",
    "/?room=11111111-2222-4333-8444-555555555555#enquire",
    "/?room=grand-hall%0ADear%20team#enquire",
  ])("takes no room, and writes none, from an address that names none the venue publishes (%s)", async (address) => {
    window.history.replaceState({}, "", address);
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-no-room" });
    render(<FreshEnquiry />);
    const draft = document.querySelector(".fr-enq-body")?.textContent ?? "";
    expect(draft).not.toContain("a plan of");
    expect(draft).not.toMatch(/our own words|11111111|Dear team/u);
    send();
    expect(await screen.findByText("Enquiry sent")).toBeTruthy();
    const posted = mocks.submitGuestEnquiry.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(posted.roomSlug).toBeUndefined();
    expect(posted.message).toBe(draft);
  });

  it("asks for an email before posting anything", () => {
    render(<FreshEnquiry />);
    fireEvent.click(screen.getByRole("button", { name: "Send enquiry" }));
    expect(mocks.submitGuestEnquiry).not.toHaveBeenCalled();
    expect(screen.getByText("Enter your email address.")).toBeTruthy();
  });

  // enquiries-crm-2: the API refuses a name over its limit or a telephone over
  // 30 characters as "Validation failed", and this page then says only "Try
  // again", which can never work. The fields take no more than it accepts.
  it("takes no more name or telephone than the API accepts", () => {
    render(<FreshEnquiry />);
    const name = screen.getByRole<HTMLInputElement>("textbox", { name: /^Your name/u });
    const phone = screen.getByRole<HTMLInputElement>("textbox", { name: /^Phone/u });
    expect(name.maxLength, "Your name").toBe(GUEST_ENQUIRY_LIMITS.nameLength);
    expect(phone.maxLength, "Phone").toBe(GUEST_ENQUIRY_LIMITS.phoneLength);
  });

  // Review of #405, F2: a date field with no max takes a year of five digits
  // (a doubled key), which the API refuses, and the page can only say "Try
  // again". The form sets noValidate, so this max bounds the year a browser
  // lets the guest type rather than refusing a Send.
  it("takes no year in the date field that the API refuses", () => {
    render(<FreshEnquiry />);
    const date = screen.getByLabelText<HTMLInputElement>(FRESH_ENQUIRY_DATE_LABEL);
    expect(date.type).toBe("date");
    expect(date.max).toBe(GUEST_ENQUIRY_LATEST_EVENT_DATE);
  });

  // public-claims-6: the API checks an email with zod's rule, which wants a
  // top-level domain of two letters or more and fewer symbols before the @.
  // The composer took these, the API refused them, and the page could only
  // say "Try again", which fails the same way every time.
  it.each(["jane@gmail.c", "o!brien@example.com"])("asks again for an email the API would refuse: %s", (address) => {
    mocks.submitGuestEnquiry.mockResolvedValue({ enquiryId: "enq-never" });
    render(<FreshEnquiry />);
    send(address);
    expect(mocks.submitGuestEnquiry).not.toHaveBeenCalled();
    const field = screen.getByRole("textbox", { name: /^Your email/u, description: "Enter a valid email address." });
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });

  it("says which limit was met and when the visitor can send again, in its own words, when the route refuses for its limits, and keeps what they typed (T-963)", async () => {
    const words = "This enquiry was not sent. Many enquiries have been sent from this network in the last hour. You can send it again in 40 minutes.";
    // The route's refusal: its details name the limit and the wait; its message is never shown.
    mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED",
      { limit: "network", max: 60, retryAfterSeconds: 40 * 60 }));
    render(<FreshEnquiry />);
    send("couple@example.test");
    expect((await screen.findByRole("alert")).textContent).toBe(words);
    expect(screen.getByLabelText<HTMLInputElement>("Your email").value).toBe("couple@example.test");
    expect(screen.getByRole("button", { name: "Send enquiry" })).toBeTruthy();
    expect(document.querySelector('a[href^="tel:"]')).toBeTruthy();
  });

  it("says beside a refusal that the send before it, which had no answer, may have arrived (T-963)", async () => {
    mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED",
      { limit: "network", max: 60, retryAfterSeconds: 40 * 60 }));
    render(<FreshEnquiry />);
    send("couple@example.test");
    await screen.findByText(/^No answer came back/u);
    fireEvent.click(screen.getByRole("button", { name: "Send enquiry" }));
    await screen.findByText(/^This enquiry was not sent\./u);
    expect(screen.getByRole("alert").textContent).toBe("This enquiry was not sent. Many enquiries have been sent from this network in the last hour. "
      + "You can send it again in 40 minutes. An earlier one you sent may have arrived.");
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the API refused it", new ApiError(400, "Validation failed", "VALIDATION_ERROR", []), "Enquiry not sent. Please call the hall."],
    ["a limit's refusal does not say which it was", new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED"),
      "Enquiry not sent. Please call the hall."],
    // It may have been stored before the answer was lost: never "not sent" (T-963).
    ["no answer came", new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"),
      "No answer came back to say whether this enquiry reached the hall. Send it again: unchanged, it goes once."],
    ["the server failed", new ApiError(500, "Failed to create enquiry", "INTERNAL_ERROR"),
      "No answer came back to say whether this enquiry reached the hall. Send it again: unchanged, it goes once."],
    ["the answer could not be read", new SyntaxError("Unexpected end of JSON input"),
      "No answer came back to say whether this enquiry reached the hall. Send it again: unchanged, it goes once."],
  ])("keeps the draft and the telephone when %s, and says no more than it knows", async (_case, failure, words) => {
    mocks.submitGuestEnquiry.mockRejectedValueOnce(failure);
    render(<FreshEnquiry />);
    send("couple@example.test");
    expect((await screen.findByRole("alert")).textContent).toBe(words);
    expect(screen.getByLabelText<HTMLInputElement>("Your email").value).toBe("couple@example.test");
    expect(screen.getByRole("button", { name: "Send enquiry" })).toBeTruthy();
    expect(document.querySelector('a[href^="tel:"]')).toBeTruthy();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  });
});

// The form opened on "Wedding" and 100 guests, so somebody who typed only an
// email address asked the hall for a wedding for 100. Nothing is chosen for
// the visitor now: what they did not give is not sent, and not shown as given.
describe("FreshEnquiry — nothing is chosen for the visitor", () => {
  const OCCASIONS = ["Wedding", "Dinner", "Conference", "Drinks reception"] as const;
  const pressed = (): readonly (string | null)[] =>
    OCCASIONS.map((name) => screen.getByRole("button", { name }).getAttribute("aria-pressed"));

  /** What stands under the fields from the start, whatever they hold. */
  function expectTheLetterAndItsButtons(): void {
    expect(letter()).toMatch(/^Hello,\n\nWe're considering Trades Hall for /u);
    expect(screen.getByRole("button", { name: "Send enquiry" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy the enquiry" })).toBeTruthy();
    expect(document.querySelector('.fr-enq-compose a[href^="tel:"]')).toBeTruthy();
    expect(document.querySelector('.fr-enq-privacy a[href="/privacy"]')).toBeTruthy();
  }

  it("opens with no occasion pressed and no number, and says in the letter that both are open", () => {
    render(<FreshEnquiry />);
    expect(pressed()).toEqual(["false", "false", "false", "false"]);
    expect(guestsField().value).toBe("");
    expect(screen.getByRole("group", { name: "The occasion (optional)" })).toBeTruthy();
    expect(subject()).toBe("Enquiry");
    expect(letter()).toBe("Hello,\n\nWe're considering Trades Hall for an event — guest numbers and date still open.\n\nCould you tell us about availability and next steps?\n\nThank you,");
    expect(answer()).toEqual(["Enter a guest count to see suitable rooms."]);
    expectTheLetterAndItsButtons();
  });

  it("sends an email address alone as an email address alone: no occasion, no number, no date and no room, in the fields or in the letter", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-email" });
    render(<FreshEnquiry />);
    const read = letter();
    send();
    const sent = await posted();
    expect([sent.eventType, sent.guestCount, sent.eventDate, sent.roomSlug]).toEqual([undefined, undefined, undefined, undefined]);
    expect(sent.message).toBe(read);
    expect(sent.message).not.toMatch(/wedding|\d/iu);
    expect(await screen.findByText("Enquiry sent")).toBeTruthy();
  });

  it("takes an occasion off again when it is pressed a second time, and does not send it", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-off" });
    render(<FreshEnquiry />);
    choose("Conference");
    expect(pressed()).toEqual(["false", "false", "true", "false"]);
    expect(subject()).toBe("Enquiry — Conference");
    choose("Conference");
    expect(pressed()).toEqual(["false", "false", "false", "false"]);
    expect(subject()).toBe("Enquiry");
    send();
    const sent = await posted();
    expect(sent.eventType).toBeUndefined();
    expect(sent.message).not.toMatch(/conference/iu);
  });

  it("sends an occasion without a number, and a number without an occasion, each as the only thing given", async () => {
    mocks.submitGuestEnquiry.mockResolvedValue({ enquiryId: "enq-one" });
    render(<FreshEnquiry />);
    choose("Dinner");
    send();
    expect(await posted()).toMatchObject({ eventType: "dinner", message: letter() });
    expect((await posted()).guestCount).toBeUndefined();
    cleanup();
    mocks.submitGuestEnquiry.mockClear();
    render(<FreshEnquiry />);
    giveGuests("120");
    expect(subject()).toBe("Enquiry — 120 guests");
    send();
    expect(await posted()).toMatchObject({ guestCount: 120, message: letter() });
    expect((await posted()).eventType).toBeUndefined();
  });

  it("keeps the letter, Send, Copy, the telephone and the privacy line when the guest field is emptied, or holds no count", () => {
    render(<FreshEnquiry />);
    choose("Wedding");
    giveGuests("80");
    expect(subject()).toBe("Enquiry — Wedding for 80");
    for (const typed of ["", "1", "5000"]) {
      giveGuests(typed);
      expectTheLetterAndItsButtons();
      expect(subject(), `with "${typed}" in the guest field`).toBe("Enquiry — Wedding");
    }
  });

  it("answers for what was given, and asks for the one thing that is missing", () => {
    onTheDay(2027, 1, 1);
    render(<FreshEnquiry />);
    giveGuests("60");
    expect(answer(), "a number and no occasion").toEqual(["Choose an occasion to see suitable rooms."]);
    choose("Dinner");
    expect(answer(), "both").toEqual([
      "For 60 seated for dinner, The Saloon holds exactly your number — published capacity 60.",
      "The Robert Adam Room (60), The Reception Room (60) and The Grand Hall (180) would also hold you.",
    ]);
    giveGuests("");
    expect(answer(), "an occasion and no number").toEqual(["Enter a guest count to see suitable rooms."]);
    // The rates and their scope are said of a wedding, and only of one.
    choose("Wedding");
    giveGuests("200");
    fireEvent.change(screen.getByLabelText(FRESH_ENQUIRY_DATE_LABEL), { target: { value: "2028-03-14" } });
    expect(answer().slice(-2)).toEqual([
      "Published 2027/28 wedding room hire runs £650–£2,900 by package.",
      "Published wedding packages cover up to 180 guests — beyond that, talk to the team.",
    ]);
    choose("Drinks reception");
    expect(answer()).not.toEqual([]);
    expect(answer().join(" "), "200 at a reception on the same day").not.toMatch(/wedding/iu);
  });

  // In January some still type last year, and were told last year's rates.
  it("says no rates of a day that has passed", () => {
    onTheDay(2027, 1, 1);
    render(<FreshEnquiry />);
    choose("Wedding");
    giveGuests("120");
    const date = screen.getByLabelText(FRESH_ENQUIRY_DATE_LABEL);
    fireEvent.change(date, { target: { value: "2026-12-31" } });
    expect(answer()).not.toEqual([]);
    expect(answer().join(" "), "the day before").not.toMatch(/room hire/u);
    fireEvent.change(date, { target: { value: "2027-01-01" } });
    expect(answer(), "the day itself").toContain("Published 2027/28 wedding room hire runs £650–£2,900 by package.");
  });
});

// The room somebody came from stands in the form, as the occasion does: they
// see that it is part of the enquiry, and can take it off and put it back.
describe("FreshEnquiry — the room they came from", () => {
  it("draws no room where none is known", () => {
    render(<FreshEnquiry />);
    expect(screen.queryByRole("group", { name: "The room" })).toBeNull();
    expect(screen.queryByRole("button", { name: "The Saloon" })).toBeNull();
  });

  it("draws the room of the plan they were sent first in the form, pressed, by its published name", () => {
    onTheDay(2027, 1, 1);
    window.history.replaceState({}, "", "/?room=saloon#enquire");
    render(<FreshEnquiry />);
    const room = screen.getByRole("group", { name: "The room" });
    expect(document.querySelector(".fr-enq-controls")?.firstElementChild).toBe(room);
    expect(room.className).toBe("fr-enq-types");
    expect([...room.querySelectorAll(".fr-enq-pills button")].map((pill) => [pill.textContent, pill.getAttribute("aria-pressed")]))
      .toEqual([["The Saloon", "true"]]);
    choose("Dinner");
    expect(answer()).toEqual(["The Saloon is published for 60 seated for dinner."]);
    expect(letter()).toContain("We've been looking at a plan of the Saloon.\n");
    // A wedding's rates are said once there is a day, before there is a number.
    choose("Wedding");
    fireEvent.change(screen.getByLabelText(FRESH_ENQUIRY_DATE_LABEL), { target: { value: "2028-03-14" } });
    expect(answer()).toEqual([
      "The Saloon is published for 60 seated for the wedding breakfast.",
      "Published 2027/28 wedding room hire runs £650–£2,900 by package.",
    ]);
  });

  it("names the room nowhere while it is taken off, and names it again when it is put back", () => {
    window.history.replaceState({}, "", "/?room=saloon#enquire");
    render(<FreshEnquiry />);
    choose("Wedding");
    giveGuests("40");
    const pill = screen.getByRole("button", { name: "The Saloon" });
    const [withRoom, answerWithRoom] = [letter(), answer()];
    fireEvent.click(pill);
    expect(pill.getAttribute("aria-pressed")).toBe("false");
    expect(letter()).not.toContain("Saloon");
    expect(letter()).toContain("The North Gallery looks the right scale for our numbers.");
    expect(answer()[0]).toBe("For 40 seated for the wedding breakfast, The North Gallery holds exactly your number — published capacity 40.");
    fireEvent.click(pill);
    expect(pill.getAttribute("aria-pressed")).toBe("true");
    expect([letter(), answer()]).toEqual([withRoom, answerWithRoom]);
  });

  it.each([
    ["taken off", 1, undefined],
    ["taken off and put back", 2, "saloon"],
  ] as const)("posts the room only while it is kept: %s", async (_case, presses, roomSlug) => {
    window.history.replaceState({}, "", "/?room=saloon#enquire");
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-pill" });
    render(<FreshEnquiry />);
    for (let press = 0; press < presses; press += 1) fireEvent.click(screen.getByRole("button", { name: "The Saloon" }));
    send();
    const sent = await posted();
    expect(sent.roomSlug).toBe(roomSlug);
    expect(String(sent.message).includes("Saloon")).toBe(roomSlug !== undefined);
  });
});

// "2e2" used to be read as 2 and sent as 2. A count is a whole number from 2
// to 999, as the field's own limits say, or it is no count: it is never turned
// into another number, and Send says so beside the field, as it does of a date.
describe("FreshEnquiry — a guest count is a whole number from 2 to 999", () => {
  const REFUSED = "Enter a whole number from 2 to 999, or leave it empty.";

  /** Send held on the guest field: nothing posted, focus in the field, which
   *  is marked invalid with the reason beside it, said once as Send finds it. */
  function expectHeldOnTheGuests(): void {
    const field = guestsField();
    expect(mocks.submitGuestEnquiry).not.toHaveBeenCalled();
    expect(document.activeElement, "focus after Send").toBe(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent).toBe(REFUSED);
    expect(screen.getByRole("alert").textContent, "the reason said once, at Send").toBe(REFUSED);
  }
  function expectNothingSaid(): void {
    expect(guestsField().getAttribute("aria-invalid")).not.toBe("true");
    expect(guestsField().hasAttribute("aria-describedby")).toBe(false);
    expect(screen.queryByText(REFUSED)).toBeNull();
  }

  it.each([
    ["2", 2], ["61", 61], ["999", 999], [" 61 ", 61],
    ["", null], ["2e2", null], ["60.9", null], ["-5", null], ["+5", null], ["1", null], ["0", null], ["1000", null], ["12e", null],
  ] as const)("reads %j as %s", (typed, count) => {
    expect(guestCountFrom(typed)).toBe(count);
  });

  it.each(["2e2", "60.9", "-5", "1", "0", "1000"])("holds Send for %s, which is no count, says why beside the field, and then sends the 61 that takes its place", async (typed) => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-61" });
    render(<FreshEnquiry />);
    choose("Wedding");
    giveGuests(typed);
    expect(guestsField().value).toBe(typed);
    // Not said while they type; until it is a count it is not given.
    expectNothingSaid();
    expect(subject()).toBe("Enquiry — Wedding");
    expect(letter()).toContain("guest numbers and date still open.");
    expect(answer()).toEqual(["Enter a guest count to see suitable rooms."]);
    send();
    expectHeldOnTheGuests();
    giveGuests("61");
    expectNothingSaid();
    send();
    expect(await posted()).toMatchObject({ guestCount: 61, message: letter() });
    expect(letter()).toContain("61 guests, date still open.");
  });

  it("holds Send for a field the browser cannot read (12e), until it holds a count", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-unreadable" });
    render(<FreshEnquiry />);
    controlHolds(guestsField(), true);
    expect(guestsField().value, "the control gives the page no value for it").toBe("");
    send();
    expectHeldOnTheGuests();
    // The release of the Enter that sent the form quietens nothing.
    fireEvent.keyUp(guestsField(), { key: "Enter", code: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe(REFUSED);
    controlHolds(guestsField(), false);
    giveGuests("61");
    expectNothingSaid();
    send();
    expect((await posted()).guestCount).toBe(61);
  });

  it.each([
    ["with the keyboard", (field: HTMLInputElement): void => { fireEvent.keyUp(field, { key: "Backspace", code: "Backspace" }); }],
    ["and leaves the field", (field: HTMLInputElement): void => { fireEvent.blur(field); }],
  ] as const)("takes an emptied field as no number given (%s): the reason goes, and the enquiry is sent without one", async (_how, emptied) => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-emptied" });
    render(<FreshEnquiry />);
    controlHolds(guestsField(), true);
    send();
    expectHeldOnTheGuests();
    // Emptied, the control reports no change: its value was empty before.
    controlHolds(guestsField(), false);
    emptied(guestsField());
    expectNothingSaid();
    send();
    expect((await posted()).guestCount).toBeUndefined();
  });

  it("says it anew at each Send, and quietly once the visitor changes the field", () => {
    render(<FreshEnquiry />);
    giveGuests("1");
    send();
    const first = screen.getByRole("alert");
    send();
    expectHeldOnTheGuests();
    expect(screen.getByRole("alert"), "a new alert, so a screen reader hears it again").not.toBe(first);
    giveGuests("1000");
    expect(screen.queryByRole("alert"), "no alert while they type").toBeNull();
    expect(screen.getByText(REFUSED)).toBeTruthy();
    expect(guestsField().getAttribute("aria-invalid")).toBe("true");
    giveGuests("100");
    expectNothingSaid();
  });

  it("names every field that is wrong at once, and speaks of the first in the order they stand in: the guests, the date, the email", () => {
    render(<FreshEnquiry />);
    const date = screen.getByLabelText<HTMLInputElement>(FRESH_ENQUIRY_DATE_LABEL);
    giveGuests("1");
    fireEvent.change(date, { target: { value: "2020-01-01" } });
    send("not an address");
    expectHeldOnTheGuests();
    for (const words of [FRESH_ENQUIRY_DATE_BEFORE_TODAY, FRESH_ENQUIRY_EMAIL_INVALID]) {
      expect(screen.getByText(words).getAttribute("role"), "seen, and not spoken over the first").toBeNull();
    }
    giveGuests("61");
    fireEvent.click(screen.getByRole("button", { name: "Send enquiry" }));
    expect(document.activeElement).toBe(date);
    expect(screen.getByRole("alert").textContent).toBe(FRESH_ENQUIRY_DATE_BEFORE_TODAY);
    fireEvent.change(date, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Send enquiry" }));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: /^Your email/u }));
    expect(screen.getByRole("alert").textContent).toBe(FRESH_ENQUIRY_EMAIL_INVALID);
    expect(mocks.submitGuestEnquiry).not.toHaveBeenCalled();
  });
});

// A number changed after Send used to stand above "Enquiry sent", though the
// hall never received it. From the press of Send the page shows what it sent;
// the fields stay open, and what is changed in them later is said not to be.
describe("FreshEnquiry — after Send the page shows what was sent", () => {
  const CHANGED = "Your later changes were not sent.";

  /** An answer the test holds back, and gives when it is ready. */
  function heldAnswer(): { readonly arrive: () => void; readonly fail: (error: Error) => void } {
    let arrive: (answer: unknown) => void = () => undefined;
    let fail: (error: Error) => void = () => undefined;
    mocks.submitGuestEnquiry.mockImplementationOnce(() => new Promise((resolve, reject) => { arrive = resolve; fail = reject; }));
    return { arrive: () => { arrive({ enquiryId: "enq-held" }); }, fail: (error) => { fail(error); } };
  }
  const confirmation = (): HTMLElement => screen.getByRole("status", { name: FRESH_ENQUIRY_SENT_TITLE });

  it("goes on showing the 80 that was sent while the field is changed and emptied, before the answer and after it", async () => {
    const held = heldAnswer();
    render(<FreshEnquiry />);
    choose("Wedding");
    giveGuests("80");
    const asSent = [subject(), letter(), ...answer()];
    expect(asSent[1]).toContain("80 guests, date still open.");
    send();
    expect(await posted()).toMatchObject({ guestCount: 80, message: asSent[1] });
    for (const later of ["120", ""]) {
      giveGuests(later);
      expect([subject(), letter(), ...answer()], `"${later}" typed while it is on its way`).toEqual(asSent);
      expect(screen.queryByText(CHANGED), "nobody knows yet whether it was sent").toBeNull();
    }
    giveGuests("120");
    // Pressed again on its way, with the new number in the field: nothing more is sent.
    fireEvent.click(screen.getByRole("button", { name: FRESH_ENQUIRY_SENDING }));
    held.arrive();
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(CHANGED)).toBeTruthy();
    for (const later of ["", "120", "1"]) {
      giveGuests(later);
      expect([subject(), letter(), ...answer()], `"${later}" typed after it was sent`).toEqual(asSent);
      expect(confirmation().textContent).toContain(FRESH_ENQUIRY_SENT_LINE);
      expect(screen.getByText(CHANGED)).toBeTruthy();
    }
    giveGuests("80");
    expect(screen.queryByText(CHANGED), "the fields are as they were sent").toBeNull();
    expect(confirmation()).toBeTruthy();
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1);
  });

  it("says that a later change to any of the questions was not sent, until it is as it was", async () => {
    window.history.replaceState({}, "", "/?room=saloon#enquire");
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-fields" });
    render(<FreshEnquiry />);
    choose("Dinner");
    giveGuests("40");
    const text = (name: RegExp, value: string) => (): void => { fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } }); };
    const date = (value: string) => (): void => { fireEvent.change(screen.getByLabelText(FRESH_ENQUIRY_DATE_LABEL), { target: { value } }); };
    text(/^Your name/u, "Ailsa")();
    text(/^Phone/u, "0141 000 0000")();
    date("2099-03-14")();
    send();
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    expect(screen.queryByText(CHANGED)).toBeNull();
    const asSent = [subject(), letter()];
    const changes: readonly (readonly [string, () => void, () => void])[] = [
      ["the room", () => { choose("The Saloon"); }, () => { choose("The Saloon"); }],
      ["the occasion", () => { choose("Wedding"); }, () => { choose("Dinner"); }],
      ["the occasion, taken off", () => { choose("Dinner"); }, () => { choose("Dinner"); }],
      ["the guests", () => { giveGuests("41"); }, () => { giveGuests("40"); }],
      ["the date", date(""), date("2099-03-14")],
    ];
    for (const [field, change, putBack] of changes) {
      change();
      await waitFor(() => { expect(screen.queryByText(CHANGED), `after a change to ${field}`).not.toBeNull(); });
      expect([subject(), letter()], field).toEqual(asSent);
      putBack();
      expect(screen.queryByText(CHANGED), `with ${field} as it was`).toBeNull();
    }
  });

  // Once it is sent the sheet is the visitor's copy: it is signed with what the
  // hall was given, and has no field that looks as if it could still be changed.
  it.each([
    ["the name", /^Your name/u, "Morag"],
    ["the email", /^Your email/u, "other@example.test"],
    ["the telephone", /^Phone/u, "0141 000 0001"],
  ])("keeps the signature that was sent when %s is changed while it is on its way, and says the change was not", async (_field, name, later) => {
    const held = heldAnswer();
    render(<FreshEnquiry />);
    fireEvent.change(screen.getByRole("textbox", { name: /^Your name/u }), { target: { value: "Ailsa" } });
    fireEvent.change(screen.getByRole("textbox", { name: /^Phone/u }), { target: { value: "0141 000 0000" } });
    send();
    await posted();
    fireEvent.change(screen.getByRole("textbox", { name }), { target: { value: later } });
    held.arrive();
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    expect([...document.querySelectorAll(".fr-enq-signed p")].map((line) => line.textContent))
      .toEqual(["Ailsa", "couple@example.test", "0141 000 0000"]);
    expect(await screen.findByText(CHANGED)).toBeTruthy();
    expect(document.querySelectorAll(".fr-enq-compose input")).toHaveLength(0);
  });

  it("signs the copy with the email alone when no more was given", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-email" });
    render(<FreshEnquiry />);
    send();
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    expect([...document.querySelectorAll(".fr-enq-signed p")].map((line) => line.textContent)).toEqual(["couple@example.test"]);
  });

  it("says so in a status of its own, there and empty from the moment the confirmation is, under its line and above the telephone", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-status" });
    render(<FreshEnquiry />);
    send();
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    const box = document.querySelector(".fr-enq-sent");
    const statuses = [...(box?.querySelectorAll<HTMLElement>("[role='status']") ?? [])];
    expect(statuses).toHaveLength(2);
    const [said, later] = statuses;
    if (said === undefined || later === undefined) throw new Error("The confirmation and the later changes are two statuses");
    expect(said).toBe(confirmation());
    expect(later.textContent).toBe("");
    // Outside the confirmation, so that its words do not have it read again.
    expect(said.contains(later)).toBe(false);
    giveGuests("120");
    await waitFor(() => { expect(later.textContent, "the same element, now with the words").toBe(CHANGED); });
    expect(later.querySelector(".fr-enq-sent-line")).not.toBeNull();
    const telephone = box?.querySelector('a[href^="tel:"]') ?? null;
    if (telephone === null) throw new Error("No telephone beside the confirmation");
    expect(said.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(later.compareDocumentPosition(telephone) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("brings that status empty also when the change was made on the way, and says the words a moment later", async () => {
    const held = heldAnswer();
    render(<FreshEnquiry />);
    giveGuests("80");
    send();
    giveGuests("120");
    // What the status holds each time the page changes, from its first drawing on.
    const held120: string[] = [];
    const watch = new MutationObserver(() => {
      const status = document.querySelectorAll<HTMLElement>(".fr-enq-sent [role='status']")[1];
      if (status !== undefined) held120.push(status.textContent ?? "");
    });
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    try {
      held.arrive();
      await screen.findByText(CHANGED);
    } finally {
      watch.disconnect();
    }
    expect(held120[0], "as the confirmation comes").toBe("");
    expect(document.activeElement).toBe(confirmation());
  });

  it("follows the fields again when a Send fails, and the next Send posts them as they are then", async () => {
    const held = heldAnswer();
    render(<FreshEnquiry />);
    choose("Wedding");
    giveGuests("80");
    send();
    giveGuests("120");
    expect(letter()).toContain("80 guests");
    held.fail(new ApiError(500, "Internal server error.", "INTERNAL_ERROR"));
    expect((await screen.findByRole("alert")).textContent).toBe(FRESH_ENQUIRY_UNANSWERED);
    expect(subject()).toBe("Enquiry — Wedding for 120");
    expect(letter()).toContain("120 guests");
    expect(answer()[0]).toMatch(/^For 120 /u);
    expect(screen.queryByText(CHANGED)).toBeNull();
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-second" });
    fireEvent.click(screen.getByRole("button", { name: "Send enquiry" }));
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(2);
    expect(mocks.submitGuestEnquiry.mock.calls[1]?.[0]).toMatchObject({ guestCount: 120, message: letter() });
    expect(screen.queryByText(CHANGED)).toBeNull();
  });
});

// A browser may have no clipboard (an address without https) or may refuse it,
// and Copy then did nothing and said nothing.
describe("FreshEnquiry — Copy says when it was refused", () => {
  const REFUSED = "The browser did not allow copying. Select the message above to copy it.";
  afterEach(() => { Reflect.deleteProperty(navigator, "clipboard"); });

  /** The browser's clipboard as this visitor has it: none, or one that takes or refuses the words. */
  function clipboard(writeText: ((words: string) => Promise<void>) | null): void {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: writeText === null ? undefined : { writeText } });
  }
  const refuses = (): Promise<void> => Promise.reject(new DOMException("Write permission denied.", "NotAllowedError"));
  const copy = (): void => { fireEvent.click(screen.getByRole("button", { name: /^(?:Copy the enquiry|Copied)$/u })); };
  /** The words' own place, under the buttons. */
  const place = (): HTMLElement => {
    const element = document.querySelector<HTMLElement>(".fr-enq-actions + [role='status']");
    if (element === null) throw new Error("No status under the buttons");
    return element;
  };

  it.each([
    ["there is no clipboard", null],
    ["the clipboard refuses", refuses],
  ] as const)("says so, and what to do, under the buttons when %s", async (_case, writeText) => {
    clipboard(writeText);
    render(<FreshEnquiry />);
    const status = place();
    expect(status.textContent, "there from the start, and empty").toBe("");
    copy();
    await waitFor(() => { expect(status.textContent).toBe(REFUSED); });
    expect(place()).toBe(status);
    expect(screen.getByRole("button", { name: "Copy the enquiry" }), "it does not say Copied").toBeTruthy();
    // Pressed again and refused again: new words in the same place, so that they are heard again.
    const first = screen.getByText(REFUSED);
    copy();
    await waitFor(() => { expect(screen.getByText(REFUSED)).not.toBe(first); });
  });

  it("drops it at the next press of Copy, once the browser allows it", async () => {
    clipboard(refuses);
    render(<FreshEnquiry />);
    copy();
    await screen.findByText(REFUSED);
    let allow: () => void = () => undefined;
    clipboard(() => new Promise((resolve) => { allow = resolve; }));
    copy();
    expect(place().textContent, "at the press, before the browser has answered").toBe("");
    allow();
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(place().textContent).toBe("");
  });

  it("does not go on saying Copied beside a refusal that follows it at once", async () => {
    clipboard(() => Promise.resolve());
    render(<FreshEnquiry />);
    copy();
    await screen.findByRole("button", { name: "Copied" });
    clipboard(refuses);
    copy();
    await screen.findByText(REFUSED);
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
  });

  it("drops it when any of the fields changes", async () => {
    window.history.replaceState({}, "", "/?room=saloon#enquire");
    clipboard(refuses);
    render(<FreshEnquiry />);
    const changes: readonly (() => void)[] = [
      () => { choose("The Saloon"); },
      () => { choose("Dinner"); },
      () => { giveGuests("40"); },
      () => { fireEvent.change(screen.getByLabelText(FRESH_ENQUIRY_DATE_LABEL), { target: { value: "2099-03-14" } }); },
      ...[/^Your name/u, /^Your email/u, /^Phone/u].map((name) => (): void => {
        fireEvent.change(screen.getByRole("textbox", { name }), { target: { value: "changed" } });
      }),
    ];
    for (const change of changes) {
      copy();
      await screen.findByText(REFUSED);
      change();
      expect(place().textContent).toBe("");
    }
  });

  it("copies exactly the subject, the letter and the Craft's note, as they are shown", async () => {
    window.history.replaceState({}, "", "/?craft=THE%20MALTMEN#enquire");
    const copied = vi.fn<(words: string) => Promise<void>>().mockResolvedValue(undefined);
    clipboard(copied);
    render(<FreshEnquiry />);
    choose("Dinner");
    copy();
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(copied.mock.calls).toEqual([[[
      "Enquiry — Dinner", "",
      "Hello,", "",
      "Could you introduce me to the Maltmen?", "",
      "We're also considering Trades Hall for a dinner — guest numbers and date still open.", "",
      "Could you tell us about availability and next steps?", "",
      "Thank you,", "",
      "From the Discover Your Craft quiz, my Craft was The Maltmen.",
    ].join("\n")]]);
    expect(copied.mock.calls[0]?.[0]).toBe(`${subject()}\n\n${letter()}`);
    expect(place().textContent).toBe("");
  });

  it("copies the letter signed as the page shows it, with whichever of the three was given", async () => {
    const copied = vi.fn<(words: string) => Promise<void>>().mockResolvedValue(undefined);
    clipboard(copied);
    render(<FreshEnquiry />);
    fireEvent.change(screen.getByRole("textbox", { name: /^Your name/u }), { target: { value: " Ailsa " } });
    fireEvent.change(screen.getByRole("textbox", { name: /^Phone/u }), { target: { value: "0141 000 0000" } });
    copy();
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(copied.mock.calls[0]?.[0]).toBe(`${subject()}\n\n${letter()}\nAilsa\n0141 000 0000`);
  });

  it("copies what was sent, not what was changed since, while the enquiry is on its way", () => {
    const copied = vi.fn<(words: string) => Promise<void>>().mockResolvedValue(undefined);
    clipboard(copied);
    mocks.submitGuestEnquiry.mockImplementationOnce(() => new Promise(() => undefined));
    render(<FreshEnquiry />);
    giveGuests("80");
    send();
    giveGuests("120");
    copy();
    expect(copied.mock.calls[0]?.[0]).toMatch(/^Enquiry — 80 guests\n\nHello,/u);
  });
});

// The privacy page opened in the form's own tab, in place of the form. What is
// typed is kept nowhere, so the way back could come to an empty form.
describe("FreshEnquiry — reading how the data is handled keeps the form", () => {
  it("opens the privacy page in a new tab, and says so to a screen reader", () => {
    render(<FreshEnquiry />);
    const link = screen.getByRole("link", { name: "How we handle your data (opens in a new tab)" });
    expect(["href", "target", "rel"].map((name) => link.getAttribute(name))).toEqual(["/privacy", "_blank", "noopener"]);
    expect(link.querySelector(".vv-sr-only")?.textContent).toBe(" (opens in a new tab)");
  });

  it("puts nothing that is typed into the browser's storage or the address", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-private" });
    render(<FreshEnquiry />);
    const address = window.location.href;
    choose("Wedding");
    giveGuests("80");
    fireEvent.change(screen.getByRole("textbox", { name: /^Your name/u }), { target: { value: "Ailsa" } });
    send();
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    expect([window.localStorage.length, window.sessionStorage.length, window.location.href]).toEqual([0, 0, address]);
  });
});

// What a guest is told when Send does not go, or goes and its answer cannot be
// read. Each answer is the one the API's enquiry route, or a proxy in front of
// it, sends, taken by the real client and the real enquiry call; only the
// network is stood in for.
describe("FreshEnquiry — what a Send that did not plainly go is told", () => {
  /** The real enquiry call, answered once with `answer`. */
  async function answeredWith(answer: Response): Promise<void> {
    const real = await vi.importActual<typeof Configurations>("../../../api/configurations.js");
    mocks.submitGuestEnquiry.mockImplementationOnce(async (input) => {
      const before = globalThis.fetch;
      globalThis.fetch = () => Promise.resolve(answer);
      try {
        return await real.submitGuestEnquiry(input as Configurations.GuestEnquiryInput);
      } finally {
        globalThis.fetch = before;
      }
    });
  }

  function json(body: unknown, status: number): Response {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }

  /** The real enquiry call, whose request never gets an answer: the connection drops. */
  async function neverAnswered(): Promise<void> {
    const real = await vi.importActual<typeof Configurations>("../../../api/configurations.js");
    mocks.submitGuestEnquiry.mockImplementationOnce(async (input) => {
      const before = globalThis.fetch;
      globalThis.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
      try {
        return await real.submitGuestEnquiry(input as Configurations.GuestEnquiryInput);
      } finally {
        globalThis.fetch = before;
      }
    });
  }

  it("tells a guest whose enquiry the API stored that it is sent, though its answer could not be read, and never asks for it again", async () => {
    // A 201 the API sends only once the enquiry is stored, in a shape this page does not know.
    await answeredWith(json({ data: { enquiryId: "00000000-0000-4000-8000-0000000000e7" } }, 201));
    render(<FreshEnquiry />);
    send();
    const confirmation = await screen.findByRole("status", { name: FRESH_ENQUIRY_SENT_TITLE });
    expect(confirmation.textContent).toContain(FRESH_ENQUIRY_SENT_LINE);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send enquiry" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(confirmation); });
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1);
  });

  it("shows what was sent after an answer it could not read, as after one it could", async () => {
    await answeredWith(json({ data: { enquiryId: "00000000-0000-4000-8000-0000000000e8" } }, 201));
    render(<FreshEnquiry />);
    giveGuests("80");
    send();
    await screen.findByRole("status", { name: FRESH_ENQUIRY_SENT_TITLE });
    giveGuests("120");
    expect(subject()).toBe("Enquiry — 80 guests");
    expect(letter()).toContain("80 guests, date still open.");
    expect(await screen.findByText("Your later changes were not sent.")).toBeTruthy();
  });

  it.each([
    ["what it was sent (400)", json({ error: "Validation failed", code: "VALIDATION_ERROR", details: [{ code: "too_big", maximum: 255, path: ["email"], message: "Too big" }] }, 400)],
    ["the venue it names (404)", json({ error: "Venue not found", code: "NOT_FOUND" }, 404)],
  ])("points to the telephone, without asking for another Send, when the API refuses %s", async (_what, answer) => {
    await answeredWith(answer);
    render(<FreshEnquiry />);
    send();
    expect((await screen.findByRole("alert")).textContent).toBe("Enquiry not sent. Please call the hall.");
    expect(document.querySelector('a[href^="tel:"]')).toBeTruthy();
  });

  // The API answers in the 400s only before it stores an enquiry. Anything else can come after: a server's failure, a
  // proxy that gives up on it, a page that is not the API's answer, one cut short.
  it.each([
    ["the route's own failure (500)", () => json({ error: "Failed to create enquiry", code: "INTERNAL_ERROR" }, 500)],
    ["the API's own failure (500)", () => json({ error: "Internal server error.", code: "INTERNAL_ERROR" }, 500)],
    ["no database connection in time (503)", () => json({ error: "Venviewer is too busy to do this just now. Try again in a moment.", code: "DB_POOL_FULL" }, 503)],
    ["a bare 502 from the proxy in front of it", () => new Response(null, { status: 502 })],
    ["a bare 504 from the proxy in front of it", () => new Response(null, { status: 504 })],
    ["a 200 that is a page, not the API's answer", () => new Response("<!doctype html><title>Gateway</title>", { status: 200, headers: { "content-type": "text/html" } })],
    ["a 201 cut short as it came", () => new Response("{\"data\":{\"enquiryId\":", { status: 201, headers: { "content-type": "application/json" } })],
  ])("says no answer came to say whether the enquiry reached the hall, and to call before sending again, after %s", async (_what, answer) => {
    await answeredWith(answer());
    render(<FreshEnquiry />);
    send();
    expect((await screen.findByRole("alert")).textContent).toBe(FRESH_ENQUIRY_UNANSWERED);
    expect(FRESH_ENQUIRY_UNANSWERED).toBe("No answer came back to say whether this enquiry reached the hall. Send it again: unchanged, it goes once.");
    expect(document.querySelector('a[href^="tel:"]')).toBeTruthy();
  });

  it("says no answer came to say whether the enquiry reached the hall when the connection drops", async () => {
    await neverAnswered();
    render(<FreshEnquiry />);
    send();
    expect((await screen.findByRole("alert")).textContent).toBe(FRESH_ENQUIRY_UNANSWERED);
  });

  it("says Send is busy while it works, leaves it a button that keeps the keyboard, and sends once however often it is pressed", async () => {
    let refuse: (error: Error) => void = () => undefined;
    mocks.submitGuestEnquiry.mockImplementationOnce(() => new Promise((_resolve, reject: (error: Error) => void) => { refuse = reject; }));
    render(<FreshEnquiry />);
    fireEvent.change(screen.getByLabelText("Your email"), { target: { value: "couple@example.test" } });
    const sendButton = screen.getByRole("button", { name: "Send enquiry" });
    sendButton.focus();
    fireEvent.click(sendButton);
    await screen.findByText(FRESH_ENQUIRY_SENDING);
    expect(sendButton.hasAttribute("disabled")).toBe(false);
    expect(sendButton.getAttribute("aria-disabled")).toBe("true");
    expect(sendButton.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(sendButton);
    // Pressed again, and Enter in a field, while it works.
    fireEvent.click(sendButton);
    const form = sendButton.closest("form");
    if (form === null) throw new Error("Send stands outside its form");
    fireEvent.submit(form);
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1);
    // It does not go: Send takes a press again, and the keyboard is still on it.
    refuse(new ApiError(500, "Internal server error.", "INTERNAL_ERROR"));
    expect((await screen.findByRole("alert")).textContent).toBe(FRESH_ENQUIRY_UNANSWERED);
    expect(sendButton.getAttribute("aria-disabled")).toBeNull();
    expect(sendButton.getAttribute("aria-busy")).toBe("false");
    expect(document.activeElement).toBe(sendButton);
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-again", message: "Your enquiry has been sent to the events team" });
    fireEvent.click(sendButton);
    expect(await screen.findByRole("status", { name: FRESH_ENQUIRY_SENT_TITLE })).toBeTruthy();
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(2);
  });

  it("draws no press, and no hover, on a busy Send, which takes none", () => {
    const css = readFileSync("src/pages/fresh/fresh.css", "utf8");
    expect(css).toMatch(/\.fr-cta:active:not\(\[aria-disabled="true"\]\)\s*\{\s*transform: scale\(0\.97\);/u);
    expect(css).not.toMatch(/\.fr-cta:active\s*\{/u);
    expect(css).toMatch(/\.fr-cta:hover:not\(\[aria-disabled="true"\]\)\s*\{\s*background:/u);
    expect(css).not.toMatch(/\.fr-cta:hover\s*\{/u);
  });

  it("draws Send as the page's other green buttons, which are links: without the browser's own border", () => {
    const css = readFileSync("src/pages/fresh/fresh.css", "utf8");
    expect(/^\.fr-cta \{[^}]*\}/mu.exec(css)?.[0]).toMatch(/^ {2}border: 0;/mu);
  });

  it("keeps the shape of Send, of Copy beside it, and of a room or an occasion, while the keyboard is on them", () => {
    const css = readFileSync("src/pages/fresh/fresh.css", "utf8");
    // The page's focus outline squares the corners of what it is drawn round. Send keeps the keyboard after a failure,
    // so without a rule of its own, after the page's and as strong, it would stay a square block beside a round one.
    // "Ask about this room" puts the keyboard on the room's button, which was drawn square beside the round occasions.
    const page = css.search(/^\.fr-root :focus-visible \{[^}]*border-radius: 2px;/mu);
    const own = css.search(/^\.fr-cta:focus-visible,\s*\.fr-enq-copy:focus-visible,\s*\.fr-enq-pills button:focus-visible \{\s*border-radius: 999px;\s*\}/mu);
    expect(page, "the page's own rule").toBeGreaterThan(-1);
    expect(own, "after it").toBeGreaterThan(page);
  });
});

// Blake, 13 and 14 November 2026: the front door refuses an event date before
// the guest's own today, in his words, "Choose a date from today onwards."
// The form checks its own fields (noValidate), so Send is held and focus goes
// to the date field, marked invalid with the reason attached, as the email's
// problem is. The review of #405 (Q3), as the release lead ruled: a date past
// the last the API takes, and one that is not a calendar date, are held too,
// each in the owner's own words of 14 November (fresh-copy.ts). A date not on
// the calendar is named first (it cannot be compared with today), then a year
// past the last, then a date before today.
describe("FreshEnquiry — a date from today", () => {
  const zone = process.env["TZ"];
  beforeEach(() => {
    // West of Greenwich, where the UTC date is tomorrow by the evening.
    process.env["TZ"] = "America/Los_Angeles";
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    if (zone === undefined) Reflect.deleteProperty(process.env, "TZ");
    else process.env["TZ"] = zone;
  });

  function dateField(): HTMLInputElement {
    const field = screen.getByTestId("enquiry-composer").querySelector<HTMLInputElement>("input[type='date']");
    if (field === null) throw new Error("No date field");
    return field;
  }

  /** A browser that keeps what a guest typed in the date field, where
   *  happy-dom clears what is not a date of four-digit year. */
  function typedIntoDate(field: HTMLInputElement, typed: string): void {
    Object.defineProperty(field, "value", { configurable: true, get: () => typed, set: () => undefined });
    fireEvent.input(field);
  }

  /** Send held on the date: nothing posted, focus on the field, which is
   *  marked invalid with `reason` beside it, said once as Send finds it. */
  function expectHeldOnTheDate(field: HTMLInputElement, reason: string): void {
    expect(mocks.submitGuestEnquiry).not.toHaveBeenCalled();
    expect(document.activeElement, "focus after Send").toBe(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    const described = document.getElementById(field.getAttribute("aria-describedby") ?? "");
    expect(described?.textContent, "the reason beside the field").toBe(reason);
    expect(screen.getByRole("alert").textContent, "the reason said once, at Send").toBe(reason);
  }

  it("names its three refusals apart, each in the owner's words", () => {
    expect([FRESH_ENQUIRY_DATE_BEFORE_TODAY, FRESH_ENQUIRY_DATE_AFTER_LAST, FRESH_ENQUIRY_DATE_NOT_A_DATE]).toEqual([
      "Choose a date from today onwards.",
      "Choose a year with four digits.",
      "Choose a date from the calendar.",
    ]);
  });

  it("holds Send for a date before the guest's own today, and takes focus to the date with the reason", () => {
    // 22:30 on 30 April in California, 05:30 on 1 May in UTC.
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    render(<FreshEnquiry />);
    const date = dateField();
    expect(date.min, "the picker's earliest day is the guest's today").toBe("2027-04-30");
    fireEvent.change(date, { target: { value: "2027-04-29" } });
    send();
    expectHeldOnTheDate(date, "Choose a date from today onwards.");
  });

  it("sends the guest's own today, though the UTC date is already tomorrow", async () => {
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-today" });
    render(<FreshEnquiry />);
    fireEvent.change(dateField(), { target: { value: "2027-04-30" } });
    send();
    await waitFor(() => {
      expect(mocks.submitGuestEnquiry).toHaveBeenCalledWith(expect.objectContaining({ eventDate: "2027-04-30" }), { stopAfterMs: 35_000 });
    });
  });

  it("reads today when Send is pressed: a form left open past midnight holds yesterday and sends the new day", async () => {
    // 23:59:30 on 30 April, local.
    vi.setSystemTime(new Date("2027-05-01T06:59:30Z"));
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-midnight" });
    render(<FreshEnquiry />);
    const date = dateField();
    fireEvent.change(date, { target: { value: "2027-04-30" } });
    // 00:00:30 on 1 May, local.
    vi.setSystemTime(new Date("2027-05-01T07:00:30Z"));
    send();
    expectHeldOnTheDate(date, "Choose a date from today onwards.");
    fireEvent.change(date, { target: { value: "2027-05-01" } });
    send();
    await waitFor(() => {
      expect(mocks.submitGuestEnquiry).toHaveBeenCalledWith(expect.objectContaining({ eventDate: "2027-05-01" }), { stopAfterMs: 35_000 });
    });
  });

  // A browser that lets a fifth year digit through even with max set
  // (Chromium caps the year; Firefox and Safari were not measured) posts
  // "20277-05-01", which the API refuses, and the guest could only be told
  // to try again. It is a day on the calendar, and after today, so it is
  // named for its year, never "from today onwards".
  it("holds Send for a year past the last the API takes: \"Choose a year with four digits.\"", () => {
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    render(<FreshEnquiry />);
    const date = dateField();
    typedIntoDate(date, "20277-05-01");
    send();
    expectHeldOnTheDate(date, "Choose a year with four digits.");
  });

  // A day the calendar does not have cannot be compared with today, so it is
  // named first, even in a year that is also past the last or before today.
  it.each([
    ["30 February", "2027-02-30"],
    ["29 February in a year with none", "2027-02-29"],
    ["a thirteenth month", "2027-13-01"],
    ["the year 0000, before any the API takes", "0000-05-01"],
    ["30 February of a year past the last", "20277-02-30"],
  ])("holds Send for a date not on the calendar (%s): \"Choose a date from the calendar.\"", (_case, typed) => {
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    render(<FreshEnquiry />);
    const date = dateField();
    typedIntoDate(date, typed);
    send();
    expectHeldOnTheDate(date, "Choose a date from the calendar.");
  });

  it("says the reason quietly once the guest changes the date, and drops it for a date from today", () => {
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    render(<FreshEnquiry />);
    const date = dateField();
    fireEvent.change(date, { target: { value: "2027-04-29" } });
    send();
    expectHeldOnTheDate(date, "Choose a date from today onwards.");
    fireEvent.change(date, { target: { value: "2027-04-28" } });
    expect(screen.queryByRole("alert"), "no alert while the guest picks again").toBeNull();
    expect(date.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Choose a date from today onwards.")).toBeTruthy();
    fireEvent.change(date, { target: { value: "2027-05-02" } });
    expect(date.getAttribute("aria-invalid")).toBe("false");
    expect(date.hasAttribute("aria-describedby")).toBe(false);
    expect(screen.queryByText("Choose a date from today onwards.")).toBeNull();
  });

  // What a browser's own date control gives the page for a date that is not
  // one. Measured in Chromium 156 on 15 November 2026: with 30/02/2027 typed,
  // or a date typed in part, the control's value is empty and it reports no
  // change; only its validity says so (badInput). The form checks its own
  // fields, so until it read that, such an enquiry went with no date at all.
  // controlHolds leaves the control so.

  it("holds Send for a date the browser's own control could not read (30 February, or a date typed in part): \"Choose a date from the calendar.\"", () => {
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    render(<FreshEnquiry />);
    const date = dateField();
    controlHolds(date, true);
    expect(date.value, "the control gives the page no value for it").toBe("");
    send();
    expectHeldOnTheDate(date, "Choose a date from the calendar.");
  });

  it("is not quietened by the release of the key that sent the form, nor by a key that still leaves no date", () => {
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    render(<FreshEnquiry />);
    const date = dateField();
    controlHolds(date, true);
    send();
    expectHeldOnTheDate(date, "Choose a date from the calendar.");
    fireEvent.keyUp(date, { key: "Enter", code: "Enter" });
    fireEvent.keyUp(date, { key: "1", code: "Digit1" });
    expect(screen.getByRole("alert").textContent, "still said as Send said it").toBe("Choose a date from the calendar.");
    expect(date.getAttribute("aria-invalid")).toBe("true");
  });

  it.each([
    ["with the keyboard", (field: HTMLInputElement): void => { fireEvent.keyUp(field, { key: "Backspace", code: "Backspace" }); }],
    ["with the picker's own Clear, seen when the guest leaves the field", (field: HTMLInputElement): void => { fireEvent.blur(field); }],
  ] as const)("drops the reason once the guest empties the control (%s), which reports no change, and then sends the enquiry with no date", async (_how, emptied) => {
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-no-date" });
    render(<FreshEnquiry />);
    const date = dateField();
    controlHolds(date, true);
    send();
    expectHeldOnTheDate(date, "Choose a date from the calendar.");
    // The last part cleared: the control is empty, its value as empty as before.
    controlHolds(date, false);
    emptied(date);
    expect(date.getAttribute("aria-invalid")).toBe("false");
    expect(date.hasAttribute("aria-describedby")).toBe(false);
    expect(screen.queryByText("Choose a date from the calendar.")).toBeNull();
    send();
    await waitFor(() => { expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1); });
    expect((mocks.submitGuestEnquiry.mock.calls[0]?.[0] as { eventDate?: unknown }).eventDate).toBeUndefined();
  });

  it("follows the control as the guest corrects it: a date before today is told so quietly, and one from today is sent", async () => {
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-corrected" });
    render(<FreshEnquiry />);
    const date = dateField();
    controlHolds(date, true);
    send();
    expectHeldOnTheDate(date, "Choose a date from the calendar.");
    // 30 February corrected to the 28th, which the control reports as a change.
    controlHolds(date, false);
    fireEvent.change(date, { target: { value: "2027-02-28" } });
    expect(screen.queryByRole("alert"), "no alert while the guest corrects it").toBeNull();
    expect(screen.queryByText("Choose a date from the calendar.")).toBeNull();
    expect(screen.getByText("Choose a date from today onwards.")).toBeTruthy();
    fireEvent.change(date, { target: { value: "2028-02-28" } });
    expect(date.getAttribute("aria-invalid")).toBe("false");
    expect(screen.queryByText("Choose a date from today onwards.")).toBeNull();
    send();
    await waitFor(() => {
      expect(mocks.submitGuestEnquiry).toHaveBeenCalledWith(expect.objectContaining({ eventDate: "2028-02-28" }), { stopAfterMs: 35_000 });
    });
  });

  // Part-way through typing a date is the ordinary way to a whole one, so the
  // form does not say "from the calendar" over a guest who is still typing:
  // Send says it, if what the control holds is still no date by then.
  it("says nothing while the guest is part-way through retyping a date, until Send finds it", () => {
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    render(<FreshEnquiry />);
    const date = dateField();
    fireEvent.change(date, { target: { value: "2027-04-29" } });
    send();
    expectHeldOnTheDate(date, "Choose a date from today onwards.");
    // One part deleted to retype it: the control reports its value empty, and
    // what it holds is no date. Then a digit, which it does not report.
    controlHolds(date, true);
    fireEvent.change(date, { target: { value: "" } });
    fireEvent.keyUp(date, { key: "3", code: "Digit3" });
    fireEvent.blur(date);
    expect(date.getAttribute("aria-invalid")).toBe("false");
    expect(date.hasAttribute("aria-describedby")).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Choose a date from the calendar.")).toBeNull();
    send();
    expectHeldOnTheDate(date, "Choose a date from the calendar.");
  });

  // The review of #438 (EG4): behaviours the form relies on, pinned.
  it("names the date first when the date and the email are both wrong, and takes focus to the date", () => {
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    render(<FreshEnquiry />);
    const date = dateField();
    fireEvent.change(date, { target: { value: "2027-04-29" } });
    send("not an address");
    expectHeldOnTheDate(date, "Choose a date from today onwards.");
    expect(screen.getByText("Enter a valid email address.").getAttribute("role"), "seen, and not spoken over the date").toBeNull();
  });

  it("keeps the reason as Send said it when the guest leaves the field while it still holds no date", () => {
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    render(<FreshEnquiry />);
    const date = dateField();
    controlHolds(date, true);
    send();
    expectHeldOnTheDate(date, "Choose a date from the calendar.");
    fireEvent.blur(date);
    expect(screen.getByRole("alert").textContent, "still said as Send said it").toBe("Choose a date from the calendar.");
    expect(date.getAttribute("aria-invalid")).toBe("true");
  });

  // Measured in Chromium (the review's EG2; the owner kept it as built on 16
  // November 2026): the date field stops at four digits, so a doubled key in
  // the year leaves 0277, not 20277. Year 277 is a day on the calendar, long
  // before today, so it is told "from today onwards", never "four digits".
  it("tells the year a doubled key leaves in Chromium, 0277, that the date is before today", () => {
    expect(eventDateRefusal("0277-05-01", "2027-04-30")).toBe("before-today");
    vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
    render(<FreshEnquiry />);
    const date = dateField();
    fireEvent.change(date, { target: { value: "0277-05-01" } });
    send();
    expectHeldOnTheDate(date, "Choose a date from today onwards.");
  });
});

// Blake, 12 November 2026: a hidden trap on the public forms. The front door
// sends what its hidden field holds and how long the form was open before
// Send; the API judges a hit, keeps the enquiry and emails nobody.
describe("FreshEnquiry — its hidden trap", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "performance"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("sends an empty hidden field and how long the form was open before Send", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-trap" });
    render(<FreshEnquiry />);
    act(() => { vi.advanceTimersByTime(12_500); });
    send();
    await waitFor(() => {
      expect(mocks.submitGuestEnquiry).toHaveBeenCalledWith(expect.objectContaining({ email: "couple@example.test", trap: "", openMs: 12_500 }), { stopAfterMs: 35_000 });
    });
  });

  it("sends whatever a script put in the hidden field, whether or not it said so", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-trap" });
    render(<FreshEnquiry />);
    hiddenTrapIn(screen.getByTestId("enquiry-composer")).value = "https://example.test/offer";
    send();
    await waitFor(() => {
      expect(mocks.submitGuestEnquiry).toHaveBeenCalledWith(expect.objectContaining({ trap: "https://example.test/offer", openMs: 0 }), { stopAfterMs: 35_000 });
    });
  });

  it("keeps the hidden field out of a person's reach by eye, keyboard and screen reader, and carries nothing in its attributes that autofill or a password manager reads", () => {
    render(<FreshEnquiry />);
    const form = screen.getByTestId("enquiry-composer");
    expectOutOfReach(hiddenTrapIn(form), form);
  });
});

// a11y-2: a keyboard or screen-reader visitor must hear what the page says.
// The email's problem appeared beside a field they were not on, with focus
// left on Send, so nothing was spoken; a sent enquiry unmounted the focused
// Send button, dropping focus to the page, and its confirmation arrived in a
// status region created with its words already in it.
describe("FreshEnquiry — what a keyboard and a screen reader are told", () => {
  it.each([
    ["no address", "", FRESH_ENQUIRY_EMAIL_REQUIRED],
    ["an address that is not one", "jane@", FRESH_ENQUIRY_EMAIL_INVALID],
  ])("takes focus to the email field, which names its problem, when Send finds %s", (_case, address, problem) => {
    render(<FreshEnquiry />);
    if (address !== "") fireEvent.change(screen.getByLabelText("Your email"), { target: { value: address } });
    const sendButton = screen.getByRole("button", { name: "Send enquiry" });
    sendButton.focus();
    fireEvent.click(sendButton);
    expect(mocks.submitGuestEnquiry).not.toHaveBeenCalled();
    const field = screen.getByRole("textbox", { name: /^Your email/u, description: problem });
    expect(document.activeElement, "focus after Send").toBe(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });

  // Review of #405, F1. Enter in the email field sends the form with focus
  // already in that field, so moving focus there says nothing. The problem
  // line is an alert when Send finds it, a new one each Send, so a repeated
  // Enter is heard again.
  it("says the email's problem when Enter in the field finds it, and again on the next Enter", () => {
    render(<FreshEnquiry />);
    const field = screen.getByLabelText<HTMLInputElement>("Your email");
    pressEnterIn(field);
    expect(mocks.submitGuestEnquiry).not.toHaveBeenCalled();
    expect(document.activeElement, "focus stays in the field").toBe(field);
    const first = screen.getByRole("alert");
    expect(first.textContent).toBe(FRESH_ENQUIRY_EMAIL_REQUIRED);
    pressEnterIn(field);
    const again = screen.getByRole("alert");
    expect(again.textContent).toBe(FRESH_ENQUIRY_EMAIL_REQUIRED);
    expect(again, "a new alert, so a screen reader hears it again").not.toBe(first);
  });

  it("does not interrupt: the problem is no alert when the guest leaves the field, or types again after Send", () => {
    render(<FreshEnquiry />);
    const field = screen.getByLabelText<HTMLInputElement>("Your email");
    fireEvent.blur(field);
    expect(screen.getByText(FRESH_ENQUIRY_EMAIL_REQUIRED)).toBeTruthy();
    expect(screen.queryByRole("alert"), "on leaving the field").toBeNull();
    pressEnterIn(field);
    expect(screen.getByRole("alert").textContent).toBe(FRESH_ENQUIRY_EMAIL_REQUIRED);
    fireEvent.change(field, { target: { value: "jane@" } });
    expect(screen.getByText(FRESH_ENQUIRY_EMAIL_INVALID)).toBeTruthy();
    expect(screen.queryByRole("alert"), "while typing after Send").toBeNull();
  });

  it("takes focus to the confirmation once the enquiry is sent, named by the words on it", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-3" });
    render(<FreshEnquiry />);
    fireEvent.change(screen.getByLabelText("Your email"), { target: { value: "couple@example.test" } });
    const sendButton = screen.getByRole("button", { name: "Send enquiry" });
    sendButton.focus();
    fireEvent.click(sendButton);
    const confirmation = await screen.findByRole("status", { name: FRESH_ENQUIRY_SENT_TITLE });
    await waitFor(() => {
      expect(document.activeElement, "focus after sending").toBe(confirmation);
    });
    expect(screen.getByRole("status", { name: FRESH_ENQUIRY_SENT_TITLE })).toBe(confirmation);
    expect(confirmation.textContent).toContain(FRESH_ENQUIRY_SENT_LINE);
  });
});

describe("FreshEnquiry — the room beside the letter", () => {
  const rooms = (): readonly (string | null)[] => [...document.querySelectorAll(".fr-enq-photo img")].map((picture) => picture.getAttribute("src"));

  const named = (): string | null | undefined => document.querySelector(".fr-enq-room-name")?.textContent;

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("answers the whole number and all at once: 120 on its way never speaks of 12, in the room, its name, the answer or the letter", () => {
    render(<FreshEnquiry />);
    choose("Wedding");
    const before = [named(), letter(), ...answer(), ...rooms()];
    act(() => { guestsField().focus(); });
    for (const typed of ["1", "12", "120"]) {
      giveGuests(typed);
      act(() => { vi.advanceTimersByTime(200); });
      expect([named(), letter(), ...answer(), ...rooms()], `with ${typed} typed`).toEqual(before);
    }
    act(() => { vi.advanceTimersByTime(300); });
    expect(answer()[0]).toBe("For 120 seated for the wedding breakfast, The Grand Hall is the right scale — published capacity 180.");
    expect(letter()).toContain("120 guests, date still open.\nThe Grand Hall looks the right scale for our numbers.");
    expect(named()).toBe("The Grand Hall");
    giveGuests("55");
    act(() => { vi.advanceTimersByTime(500); });
    expect(named(), "the name and the sentence change together").toBe("The Saloon");
    expect(answer()[0]).toContain("For 55 ");
  });

  it("has its picture by itself, as on the about page, and leaves it until later where the page asks for that", () => {
    const { rerender } = render(<FreshEnquiry />);
    expect(rooms()).toHaveLength(1);
    rerender(<FreshEnquiry pictureMayCome={false} />);
    expect(rooms()).toEqual([]);
    expect(named(), "the hall is dark, and named").toBe("The Grand Hall");
  });

  it("stands written as the page opens, and writes in what the visitor's answers change", () => {
    const inked = (): readonly (string | null)[] => [...document.querySelectorAll(".fr-enq-ink")].map((words) => words.textContent);
    render(<FreshEnquiry />);
    expect(inked(), "an ink that nobody sees kept Chrome at work for as long as the page was open").toEqual([]);
    choose("Dinner");
    giveGuests("55");
    act(() => { vi.advanceTimersByTime(500); });
    expect(inked()).toContain("The Saloon");
    expect(inked()).toContain(answer()[0]);
  });

  it("answers at once when the field is left", () => {
    render(<FreshEnquiry />);
    choose("Dinner");
    act(() => { guestsField().focus(); });
    giveGuests("55");
    expect(named()).toBe("The Grand Hall");
    act(() => { guestsField().blur(); });
    expect(named()).toBe("The Saloon");
    expect(letter()).toContain("55 guests");
  });

  it("sends the last digit though the page has not answered it yet, and then shows what it sent", () => {
    mocks.submitGuestEnquiry.mockReturnValueOnce(new Promise(() => undefined));
    render(<FreshEnquiry />);
    choose("Dinner");
    fireEvent.change(screen.getByLabelText("Your email"), { target: { value: "couple@example.test" } });
    act(() => { guestsField().focus(); });
    giveGuests("55");
    expect(letter()).not.toContain("55 guests");
    fireEvent.submit(screen.getByTestId("enquiry-composer"));
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1);
    expect(mocks.submitGuestEnquiry.mock.calls[0]?.[0]).toMatchObject({ guestCount: 55, message: letter() });
    expect(letter()).toContain("55 guests");
    expect(named()).toBe("The Saloon");
  });
});
