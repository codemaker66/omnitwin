import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, type RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";
import { ApiError } from "../../../api/client.js";
import { VisitContext } from "../../../lib/visit.js";

const mocks = vi.hoisted(() => ({
  submitGuestEnquiry: vi.fn<(input: unknown) => Promise<unknown>>(),
}));
vi.mock("../../../api/configurations.js", () => ({ submitGuestEnquiry: mocks.submitGuestEnquiry }));

const { FreshEnquiry } = await import("../FreshEnquiry.js");
const { EARLIER_MAY_HAVE_ARRIVED } = await import("../../../api/enquiry-limit-words.js");
const {
  FRESH_ENQUIRY_CRAFT_PREFIX,
  FRESH_ENQUIRY_DATE_LABEL,
  FRESH_ENQUIRY_REFUSED,
  FRESH_ENQUIRY_SENDING,
  FRESH_ENQUIRY_SENT_TITLE,
  FRESH_ENQUIRY_SUBMIT,
  FRESH_ENQUIRY_UNANSWERED,
} = await import("../fresh-copy.js");

// ---------------------------------------------------------------------------
// A visitor half-way through the enquiry form looks at the terms, the rooms or
// the tour, and comes back. Those pages open inside the app, so the form is
// taken down and built again; every word must still be there, and a Send must
// still end in an answer. Only on the way back, though: a page opened anew may
// be opened by somebody else.
// ---------------------------------------------------------------------------

afterEach(() => {
  cleanup();
  mocks.submitGuestEnquiry.mockReset();
  window.history.replaceState({}, "", "/");
});

/** The site as one visitor has it open. */
interface LoadedSite {
  /** A page with the form opens: a visit of its own by its name, or the way back to one. */
  readonly open: (visit?: string, address?: string) => void;
  /** The page on the screen goes to another visit without being built again, as its own "#enquire" link does. */
  readonly goOn: (visit: string) => void;
  /** Another page opens in its place. */
  readonly leave: () => void;
}

let sites = 0;
function loadedSite(): LoadedSite {
  sites += 1;
  const site = String(sites);
  const page = (visit: string): ReactElement => <VisitContext.Provider value={`${site} ${visit}`}><FreshEnquiry /></VisitContext.Provider>;
  let shown: RenderResult | null = null;
  return {
    open: (visit = "first", address = "/") => {
      window.history.replaceState({}, "", address);
      shown = render(page(visit));
    },
    goOn: (visit) => { shown?.rerender(page(visit)); },
    leave: cleanup,
  };
}

const field = (label: RegExp | string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(label);
const NAMES = { guests: /^Guests \(optional\)/u, date: FRESH_ENQUIRY_DATE_LABEL, name: /^Your name/u, email: "Your email", phone: /^Phone/u } as const;
function give(values: Partial<Record<keyof typeof NAMES, string>>): void {
  for (const [name, value] of Object.entries(values)) {
    fireEvent.change(field(NAMES[name as keyof typeof NAMES]), { target: { value } });
  }
}
function press(name: string): void {
  fireEvent.click(screen.getByRole("button", { name }));
}

/** Everything the visitor has given, as the form shows it, and the letter it makes. */
function onTheForm(): Record<string, unknown> {
  return {
    fields: Object.values(NAMES).map((label) => field(label).value),
    pills: screen.getAllByRole("button").filter((pill) => pill.hasAttribute("aria-pressed"))
      .map((pill) => `${pill.textContent ?? ""}: ${pill.getAttribute("aria-pressed") ?? ""}`),
    letter: document.querySelector(".fr-enq-body")?.textContent,
  };
}

/** The API's answer to the next Send, given when the test says. */
function heldAnswer(): { readonly arrive: () => Promise<void>; readonly fail: (error: Error) => Promise<void> } {
  let resolve: (answer: unknown) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  mocks.submitGuestEnquiry.mockImplementationOnce(() => new Promise((ok, no) => { resolve = ok; reject = no; }));
  return {
    arrive: () => act(async () => { resolve({ enquiryId: "enq-held" }); await Promise.resolve(); }),
    fail: (error) => act(async () => { reject(error); await Promise.resolve(); }),
  };
}

const GIVEN = { guests: "120", date: "2099-03-14", name: "Ailsa", email: "ailsa@example.test", phone: "0141 000 0000" } as const;

describe("what was given in the enquiry form, after a look at another page", () => {
  it("is all there when the visitor comes back, however often", () => {
    const site = loadedSite();
    const address = "/?room=saloon&craft=THE%20MALTMEN#enquire";
    site.open("first", address);
    press("Wedding");
    press("The Saloon");
    give(GIVEN);
    const asLeft = onTheForm();
    expect(asLeft).toMatchObject({ fields: ["120", "2099-03-14", "Ailsa", "ailsa@example.test", "0141 000 0000"] });
    expect(asLeft.pills).toContain("The Saloon: false");
    expect(asLeft.letter).toContain(`${FRESH_ENQUIRY_CRAFT_PREFIX} The Maltmen.`);
    for (const time of [1, 2]) {
      site.leave();
      site.open("first", address);
      expect(onTheForm(), `time ${String(time)}`).toEqual(asLeft);
    }
    expect([window.localStorage.length, window.sessionStorage.length], "in the browser's storage").toEqual([0, 0]);
  });

  it("is on none that is opened anew, which has its own, and each is there on the way back to it", () => {
    const site = loadedSite();
    site.open("first");
    const empty = onTheForm();
    give(GIVEN);
    const asLeft = onTheForm();
    site.leave();
    site.open("second", "/fresh");
    expect(onTheForm()).toEqual(empty);
    give({ guests: "40" });
    site.leave();
    site.open("first");
    expect(onTheForm()).toEqual(asLeft);
    site.leave();
    site.open("second", "/fresh");
    expect(field(NAMES.guests).value).toBe("40");
    expect(field(NAMES.email).value).toBe("");
  });

  // The page's own "Ask about a date" goes to "#enquire", which is one more place in the browser's history.
  it("is there at every address that the page has had meanwhile", () => {
    const site = loadedSite();
    site.open("first");
    site.goOn("first, at the form");
    give(GIVEN);
    const asLeft = onTheForm();
    for (const visit of ["first", "first, at the form", "first"]) {
      site.leave();
      site.open(visit);
      expect(onTheForm(), visit).toEqual(asLeft);
    }
  });

  it("is posted as it was left, with no time from a form that opened with the visitor's address already in it", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-1" });
    const site = loadedSite();
    site.open();
    press("Wedding");
    give(GIVEN);
    site.leave();
    site.open();
    press(FRESH_ENQUIRY_SUBMIT);
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    const sent = mocks.submitGuestEnquiry.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(sent).toMatchObject({ email: GIVEN.email, name: GIVEN.name, phone: GIVEN.phone, eventDate: GIVEN.date, eventType: "wedding", guestCount: 120, trap: "" });
    // The API reads a Send within three seconds of the form's opening as a script's, and tells the hall nothing of it.
    expect("openMs" in sent).toBe(false);
  });

  it("still sends the time where the address was yet to be typed", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-1" });
    const site = loadedSite();
    site.open();
    give({ guests: "120" });
    site.leave();
    site.open();
    give({ email: GIVEN.email });
    press(FRESH_ENQUIRY_SUBMIT);
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    expect(mocks.submitGuestEnquiry.mock.calls[0]?.[0]).toMatchObject({ guestCount: 120, openMs: expect.any(Number) as number });
  });
});

describe("how long it is kept", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "performance"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("is ten minutes from when the form was left, and then the next person finds it empty", () => {
    const site = loadedSite();
    site.open();
    const empty = onTheForm();
    give(GIVEN);
    act(() => { vi.advanceTimersByTime(60 * 60_000); });
    const asLeft = onTheForm();
    // However long the form was open, and each time it is left the ten minutes begin again.
    for (let time = 0; time < 2; time += 1) {
      site.leave();
      vi.advanceTimersByTime(10 * 60_000 - 1);
      site.open();
      expect(onTheForm()).toEqual(asLeft);
    }
    site.leave();
    vi.advanceTimersByTime(10 * 60_000);
    site.open();
    expect(onTheForm()).toEqual(empty);
  });
});

/** That the hall has it, with the visitor's own copy, and nothing to send again. */
function expectSaidAsSent(): void {
  expect(screen.getByRole("status", { name: FRESH_ENQUIRY_SENT_TITLE })).toBeTruthy();
  expect([...document.querySelectorAll(".fr-enq-signed p")].map((line) => line.textContent))
    .toEqual([GIVEN.name, GIVEN.email, GIVEN.phone]);
  expect(screen.queryByRole("button", { name: FRESH_ENQUIRY_SUBMIT })).toBeNull();
}

describe("an enquiry that was sent", () => {
  // Someone who came back to an empty form would wonder whether it had gone, and send it again.
  it("is still said to be sent when the visitor comes back, and a page opened anew begins another", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-1" });
    const site = loadedSite();
    site.open("first");
    const empty = onTheForm();
    give(GIVEN);
    press(FRESH_ENQUIRY_SUBMIT);
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    for (const time of [1, 2]) {
      site.leave();
      site.open("first");
      expect(screen.queryByText(FRESH_ENQUIRY_SENT_TITLE), `time ${String(time)}`).not.toBeNull();
      expectSaidAsSent();
    }
    site.leave();
    site.open("second");
    expect(onTheForm()).toEqual(empty);
    expect(screen.queryByText(FRESH_ENQUIRY_SENT_TITLE)).toBeNull();
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1);
  });
});

describe("a Send whose answer comes while the visitor looks at another page", () => {
  it("is still under way when they come back, takes no second press, and is said to be sent when it is, without taking the keyboard", async () => {
    const held = heldAnswer();
    const site = loadedSite();
    site.open();
    give(GIVEN);
    press(FRESH_ENQUIRY_SUBMIT);
    site.leave();
    site.open();
    press(FRESH_ENQUIRY_SENDING);
    fireEvent.submit(screen.getByTestId("enquiry-composer"));
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1);
    await held.arrive();
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    expectSaidAsSent();
    expect(document.activeElement).toBe(document.body);
  });

  it("waits for them where they sent it, though the page they looked at has a form of its own", async () => {
    const held = heldAnswer();
    const site = loadedSite();
    site.open("first");
    give(GIVEN);
    press(FRESH_ENQUIRY_SUBMIT);
    site.leave();
    site.open("second", "/fresh");
    await held.arrive();
    expect(screen.queryByText(FRESH_ENQUIRY_SENT_TITLE)).toBeNull();
    expect(screen.getByRole("button", { name: FRESH_ENQUIRY_SUBMIT })).toBeTruthy();
    site.leave();
    site.open("first");
    expectSaidAsSent();
    expect(document.activeElement).toBe(document.body);
  });

  it("is told as it would have been when it did not go, with every word still in the form for the next Send", async () => {
    const held = heldAnswer();
    const site = loadedSite();
    site.open();
    give(GIVEN);
    press(FRESH_ENQUIRY_SUBMIT);
    site.leave();
    await held.fail(new ApiError(404, "Venue not found", "NOT_FOUND"));
    site.open();
    expect(screen.getByRole("alert").textContent).toBe(FRESH_ENQUIRY_REFUSED);
    expect(onTheForm()).toMatchObject({ fields: Object.values(GIVEN) });
    // And again after another look elsewhere, until something changes it.
    site.leave();
    site.open();
    expect(screen.getByRole("alert").textContent).toBe(FRESH_ENQUIRY_REFUSED);
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-2" });
    press(FRESH_ENQUIRY_SUBMIT);
    await screen.findByText(FRESH_ENQUIRY_SENT_TITLE);
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(2);
  });

  it("is remembered when nobody could tell whether it arrived, so that a later refusal does not call it unsent", async () => {
    const held = heldAnswer();
    const site = loadedSite();
    site.open();
    give(GIVEN);
    press(FRESH_ENQUIRY_SUBMIT);
    site.leave();
    await held.fail(new ApiError(500, "Internal server error.", "INTERNAL_ERROR"));
    site.open();
    expect(screen.getByRole("alert").textContent).toBe(FRESH_ENQUIRY_UNANSWERED);
    mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(404, "Venue not found", "NOT_FOUND"));
    press(FRESH_ENQUIRY_SUBMIT);
    await waitFor(() => { expect(screen.getByRole("alert").textContent).toBe(`${FRESH_ENQUIRY_REFUSED} ${EARLIER_MAY_HAVE_ARRIVED}`); });
  });
});
