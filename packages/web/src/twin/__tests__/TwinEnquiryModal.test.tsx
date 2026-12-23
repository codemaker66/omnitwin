import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  GUEST_ENQUIRY_LATEST_EVENT_DATE,
  GUEST_ENQUIRY_LIMITS,
  GuestEnquirySchema,
  TRADES_HALL_ENQUIRY_VENUE_SLUG,
} from "@omnitwin/types";
import { TwinEnquiryModal } from "../TwinEnquiryModal.js";
import { TWIN_ENQUIRE_EMAIL_INVALID, TWIN_ENQUIRE_GENERIC_ERROR, TWIN_ENQUIRE_UNANSWERED } from "../twin-copy.js";
import { pressEnterIn } from "../../test/implicit-submit.js";
import { ApiError } from "../../api/client.js";
import { expectOutOfReach, hiddenTrapIn } from "../../test/enquiry-trap.js";

// -----------------------------------------------------------------------------
// TwinEnquiryModal — the one-click, stay-in-the-twin enquiry (finding [2]).
//
// Renders under happy-dom; the network call is mocked. We pin the contract that
// matters: a valid submit posts a VENUE-anchored enquiry (venueSlug, not a
// config) and reaches the success state; an invalid email is blocked before any
// network call.
//
// The slug assertion is load-bearing. This test previously asserted the ASSET
// slug ("trades-hall"), which is not a row in `venues` — so it ratified the very
// bug that made every walkthrough enquiry 404. Asserting the exported constant
// (rather than a literal) is what stops the two namespaces drifting again.
// -----------------------------------------------------------------------------

const { submitMock } = vi.hoisted(() => ({ submitMock: vi.fn() }));
vi.mock("../../api/configurations.js", () => ({ submitGuestEnquiry: submitMock }));

function renderModal(): void {
  render(
    <TwinEnquiryModal
      venueName="Trades Hall Glasgow"
      onClose={vi.fn()}
    />,
  );
}

describe("TwinEnquiryModal", () => {
  beforeEach(() => {
    // Each case starts from an empty form: what one types is kept for the tab (twin-enquiry-draft.ts).
    sessionStorage.clear();
    submitMock.mockReset();
    submitMock.mockResolvedValue({ enquiryId: "e1", message: "ok" });
  });

  afterEach(() => {
    cleanup();
  });

  it("posts a venue-anchored enquiry and shows the success state", async () => {
    renderModal();
    fireEvent.change(screen.getByLabelText(/^email/i), {
      target: { value: "guest@example.com" },
    });
    fireEvent.submit(screen.getByTestId("twin-enquiry-form"));
    await waitFor(() => {
      expect(submitMock).toHaveBeenCalledWith(
        expect.objectContaining({
          venueSlug: TRADES_HALL_ENQUIRY_VENUE_SLUG,
          email: "guest@example.com",
        }),
      );
    });
    expect(await screen.findByText(/enquiry sent/i)).toBeTruthy();
  });

  it("blocks submit on an invalid email — no network call", () => {
    renderModal();
    fireEvent.change(screen.getByLabelText(/^email/i), {
      target: { value: "not-an-email" },
    });
    fireEvent.submit(screen.getByTestId("twin-enquiry-form"));
    expect(submitMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  // Review of #405, F1. Enter in the email field sends the form with focus
  // already there, so only the alert says what Send found. It is a new alert
  // each Send, so a repeated Enter is heard again, for the email's problem and
  // the message's alike.
  it.each([
    ["an email the API refuses", "jane@gmail.c", "", TWIN_ENQUIRE_EMAIL_INVALID],
    ["a message over the limit", "guest@example.com", "b".repeat(3214), "Messages can be up to 2,000 characters. Yours is 3,214."],
  ])("says %s again on each Enter in the email field", (_case, address, brief, problem) => {
    renderModal();
    const field = screen.getByLabelText<HTMLInputElement>(/^email/i);
    fireEvent.change(field, { target: { value: address } });
    if (brief !== "") fireEvent.change(screen.getByRole("textbox", { name: "Anything else?" }), { target: { value: brief } });
    pressEnterIn(field);
    const first = screen.getByRole("alert");
    expect(first.textContent).toBe(problem);
    pressEnterIn(field);
    const again = screen.getByRole("alert");
    expect(again.textContent).toBe(problem);
    expect(again, "a new alert, so a screen reader hears it again").not.toBe(first);
    expect(submitMock).not.toHaveBeenCalled();
  });

  // enquiries-crm-2: the API refuses a long name, telephone or message, or a
  // guest count past its limit, as "Validation failed", which this form then
  // shows with no field named. The fields take no more than the API accepts;
  // the message is held at Send instead (below).
  it("takes no more in any field than the API accepts", () => {
    renderModal();
    const limits: readonly [string, number][] = [
      ["Your name", screen.getByRole<HTMLInputElement>("textbox", { name: "Your name" }).maxLength],
      ["Phone", screen.getByRole<HTMLInputElement>("textbox", { name: "Phone" }).maxLength],
      ["Guests", Number(screen.getByRole<HTMLInputElement>("spinbutton", { name: "Guests" }).max)],
    ];
    expect(limits).toEqual([
      ["Your name", GUEST_ENQUIRY_LIMITS.nameLength],
      ["Phone", GUEST_ENQUIRY_LIMITS.phoneLength],
      ["Guests", GUEST_ENQUIRY_LIMITS.guestCount],
    ]);
  });

  // Review of #405, F5. A maxlength message field cut a longer paste at the
  // API's limit without a word, and the events team got a brief that stopped
  // mid-sentence. The field keeps everything; Send holds the enquiry, says
  // why in the alert the email's problem uses, and takes the guest there.
  it("keeps a long pasted message and holds Send, saying how long it is", () => {
    renderModal();
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
    const message = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else?" });
    expect(message.hasAttribute("maxlength"), "a maxlength field cuts a paste without a word").toBe(false);
    const brief = "b".repeat(3214);
    fireEvent.change(message, { target: { value: brief } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
    expect(submitMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Messages can be up to 2,000 characters. Yours is 3,214.");
    expect(document.activeElement, "focus after Send").toBe(message);
    expect(message.value).toBe(brief);
  });

  // Review of #405, Q1 and Q2. The sentence was said in the alert above the
  // form while focus went to the message at its foot, out of view on a
  // phone, and it kept the first count while the guest cut the message. It
  // is now said beside the message, which names it as its problem, where
  // focus lands; and it follows the message as the guest cuts it, quietly,
  // until it fits.
  it("says the message's length beside it, where focus lands, and follows the guest's cuts until it fits", async () => {
    renderModal();
    const form = screen.getByTestId("twin-enquiry-form");
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
    const message = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else?" });
    fireEvent.change(message, { target: { value: "b".repeat(3214) } });
    const send = screen.getByRole("button", { name: "Send to the events team" });
    fireEvent.click(send);

    const held = "Messages can be up to 2,000 characters. Yours is 3,214.";
    expect(screen.getByRole("textbox", { name: "Anything else?", description: held })).toBe(message);
    expect(message.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement, "focus after Send").toBe(message);
    const sentence = screen.getByRole("alert");
    expect(sentence.textContent).toBe(held);
    // Beside the field: inside the form, directly above the message, not in the box above the form.
    expect(form.contains(sentence)).toBe(true);
    expect(sentence.nextElementSibling).toBe(message);

    // Cut, and the number follows, without an alert at each keystroke.
    fireEvent.change(message, { target: { value: "b".repeat(2950) } });
    expect(screen.queryByRole("alert"), "no alert while the guest edits").toBeNull();
    expect(screen.getByRole("textbox", {
      name: "Anything else?", description: "Messages can be up to 2,000 characters. Yours is 2,950.",
    })).toBe(message);

    // Short enough: the sentence goes, and Send sends.
    fireEvent.change(message, { target: { value: "b".repeat(1950) } });
    expect(message.getAttribute("aria-invalid")).toBe("false");
    expect(message.hasAttribute("aria-describedby")).toBe(false);
    expect(screen.queryByText(/^Messages can be up to/u)).toBeNull();
    fireEvent.click(send);
    await waitFor(() => {
      expect(submitMock).toHaveBeenCalledWith(expect.objectContaining({ message: "b".repeat(1950) }));
    });
  });

  // Counted as the API counts, or a message one past the limit is sent and
  // refused, or one at it is held for nothing: what is posted (trimmed), in
  // Unicode code points, as zod 4 reads a string's length. An emoji outside
  // the basic plane is one, though it is two UTF-16 units.
  it("holds a message one past the API's limit and sends one at it, counting as the API does", async () => {
    const limit = GUEST_ENQUIRY_LIMITS.messageLength;
    const onePast = `${"a".repeat(limit)}🎻`;
    const atLimit = ` \n${"a".repeat(limit - 1)}🎻\n `;
    expect(atLimit.trim().length, "UTF-16 units: a count of these would hold it").toBe(limit + 1);
    const apiTakes = (text: string): boolean => GuestEnquirySchema.safeParse({
      venueSlug: TRADES_HALL_ENQUIRY_VENUE_SLUG, email: "guest@example.com", message: text,
    }).success;
    renderModal();
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
    const message = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else?" });
    const send = screen.getByRole("button", { name: "Send to the events team" });

    fireEvent.change(message, { target: { value: onePast } });
    fireEvent.click(send);
    expect(submitMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Messages can be up to 2,000 characters. Yours is 2,001.");
    expect(apiTakes(onePast.trim()), "the API refuses it too").toBe(false);

    fireEvent.change(message, { target: { value: atLimit } });
    fireEvent.click(send);
    await waitFor(() => {
      expect(submitMock).toHaveBeenCalledWith(expect.objectContaining({ message: atLimit.trim() }));
    });
    expect(apiTakes(atLimit.trim()), "the API takes it").toBe(true);
  });

  // Review of #405, F2: a date field with no max takes a year of five digits
  // (a doubled key), which the API refuses as "Validation failed".
  it("takes no year in the date field that the API refuses", () => {
    renderModal();
    const date = screen.getByLabelText<HTMLInputElement>("Event date");
    expect(date.type).toBe("date");
    expect(date.max).toBe(GUEST_ENQUIRY_LATEST_EVENT_DATE);
  });

  // Blake, 13 November 2026: no event date before today. The walkthrough's
  // form sets the date field's min to the guest's own today, so the browser
  // refuses an earlier date in its own words. happy-dom does not run that
  // check on a date field; a browser does, and min is what it reads.
  describe("its date field", () => {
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

    it("takes no date before the guest's own today, which is not the UTC date", () => {
      // 22:30 on 30 April in California, 05:30 on 1 May in UTC.
      vi.setSystemTime(new Date("2027-05-01T05:30:00Z"));
      renderModal();
      expect(screen.getByLabelText<HTMLInputElement>("Event date").min).toBe("2027-04-30");
    });

    it("reads today when Send is pressed, so a form left open past midnight takes the new day", () => {
      // 23:59:30 on 30 April, local.
      vi.setSystemTime(new Date("2027-05-01T06:59:30Z"));
      renderModal();
      const date = screen.getByLabelText<HTMLInputElement>("Event date");
      fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
      fireEvent.change(date, { target: { value: "2027-04-30" } });
      expect(date.min).toBe("2027-04-30");
      // 00:00:30 on 1 May, local, with nothing touched since.
      vi.setSystemTime(new Date("2027-05-01T07:00:30Z"));
      // A browser checks the field against min just before the form's submit
      // event, before anything the form does on Send can draw it again.
      let minAsChecked = "";
      screen.getByTestId("twin-enquiry-form").addEventListener("submit", () => { minAsChecked = date.min; }, { capture: true });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      // 30 April is now yesterday and refused; 1 May, today, is taken.
      expect(minAsChecked).toBe("2027-05-01");
    });
  });

  it("does not post a guest count past what the API accepts", () => {
    renderModal();
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
    const guests = screen.getByRole<HTMLInputElement>("spinbutton", { name: "Guests" });
    fireEvent.change(guests, { target: { value: String(GUEST_ENQUIRY_LIMITS.guestCount + 1) } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
    expect(submitMock).not.toHaveBeenCalled();
    expect(guests.checkValidity()).toBe(false);
  });

  // Blake, 12 November 2026: a hidden trap on the public forms. The form
  // sends what its hidden field holds and how long it was open before Send;
  // the API judges a hit, keeps the enquiry and emails nobody.
  describe("its hidden trap", () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "performance"] }); });
    afterEach(() => { vi.useRealTimers(); });

    it("sends an empty hidden field and how long the form was open before Send", async () => {
      renderModal();
      act(() => { vi.advanceTimersByTime(4200); });
      fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      await waitFor(() => {
        expect(submitMock).toHaveBeenCalledWith(expect.objectContaining({ email: "guest@example.com", trap: "", openMs: 4200 }));
      });
    });

    it("sends whatever a script put in the hidden field, whether or not it said so", async () => {
      renderModal();
      const form = screen.getByTestId("twin-enquiry-form");
      // Set as a script sets it, with no input event for React to hear.
      hiddenTrapIn(form).value = "https://example.test/offer";
      fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      await waitFor(() => {
        expect(submitMock).toHaveBeenCalledWith(expect.objectContaining({ trap: "https://example.test/offer", openMs: 0 }));
      });
    });

    it("keeps the hidden field out of a person's reach by eye, keyboard and screen reader, and carries nothing in its attributes that autofill or a password manager reads", () => {
      renderModal();
      const form = screen.getByTestId("twin-enquiry-form");
      expectOutOfReach(hiddenTrapIn(form), form);
    });
  });

  it("says when a refused guest can send again, and keeps what they typed when the form is closed and opened again, until it is sent (T-963)", async () => {
    const words = "This enquiry was not sent. Many enquiries have been sent from this network in the last hour. You can send it again in 40 minutes.";
    submitMock.mockReset();
    // The route's refusal: its details name the limit and the wait; its message is never shown.
    submitMock.mockRejectedValueOnce(new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED",
      { limit: "network", max: 60, retryAfterSeconds: 40 * 60 }));
    renderModal();
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.test" } });
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Morag" } });
    fireEvent.change(screen.getByLabelText("Guests"), { target: { value: "120" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Anything else?" }), { target: { value: "Ceilidh after dinner." } });
    fireEvent.submit(screen.getByTestId("twin-enquiry-form"));
    expect((await screen.findByRole("alert")).textContent).toBe(words);

    const typed = (): Record<string, string> => ({
      email: screen.getByLabelText<HTMLInputElement>(/^email/i).value,
      name: screen.getByLabelText<HTMLInputElement>("Your name").value,
      guests: screen.getByLabelText<HTMLInputElement>("Guests").value,
      message: screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else?" }).value,
    });
    const asTyped = { email: "guest@example.test", name: "Morag", guests: "120", message: "Ceilidh after dinner." };
    expect(typed()).toEqual(asTyped);

    // Closed to wait, and opened again: it is all still there.
    cleanup();
    renderModal();
    expect(typed()).toEqual(asTyped);

    // Sent at once from what was kept: no time is sent, so the hidden trap's
    // shortest time cannot hold back its emails; the hidden field still is.
    // Sent, the draft is let go: the next form starts empty.
    submitMock.mockResolvedValueOnce({ enquiryId: "e2", message: "ok" });
    fireEvent.submit(screen.getByTestId("twin-enquiry-form"));
    await waitFor(() => { expect(submitMock).toHaveBeenCalledTimes(2); });
    const resent: unknown = submitMock.mock.calls[1]?.[0];
    expect(resent).toMatchObject({ email: "guest@example.test", message: "Ceilidh after dinner.", trap: "" });
    expect(resent).not.toHaveProperty("openMs");
    await screen.findByText("guest@example.test");
    cleanup();
    renderModal();
    expect(typed()).toEqual({ email: "", name: "", guests: "", message: "" });
  });

  it("names on its thank-you the address the enquiry went to, whatever the field holds by then (T-963)", async () => {
    let answer: (value: unknown) => void = () => undefined;
    submitMock.mockReset();
    submitMock.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    renderModal();
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.test" } });
    fireEvent.submit(screen.getByTestId("twin-enquiry-form"));
    await waitFor(() => { expect(submitMock).toHaveBeenCalledTimes(1); });
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "someone-else@example.test" } });
    await act(async () => { answer({ enquiryId: "e4", message: "ok" }); await Promise.resolve(); });
    expect(await screen.findByText("guest@example.test")).toBeDefined();
    expect(screen.queryByText("someone-else@example.test")).toBeNull();
  });

  it("keeps what was typed in a form opened again while an earlier send was on its way (T-963)", async () => {
    let answer: (value: unknown) => void = () => undefined;
    submitMock.mockReset();
    submitMock.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    renderModal();
    const message = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else?" });
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.test" } });
    fireEvent.change(message(), { target: { value: "Ceilidh after dinner." } });
    fireEvent.submit(screen.getByTestId("twin-enquiry-form"));
    await waitFor(() => { expect(submitMock).toHaveBeenCalledTimes(1); });

    // Closed while it is on its way, opened again, and a second thought typed.
    cleanup();
    renderModal();
    fireEvent.change(message(), { target: { value: "Ceilidh after dinner, and a piper." } });
    await act(async () => { answer({ enquiryId: "e3", message: "ok" }); await Promise.resolve(); });

    cleanup();
    renderModal();
    expect(message().value).toBe("Ceilidh after dinner, and a piper.");
  });

  it("says a refusal that is not the route's limit in its own words, and a send with no answer as one that may have arrived, never in the API's or the client's (T-963)", async () => {
    const failures = [
      new ApiError(400, "Validation failed", "VALIDATION_ERROR", []),
      new ApiError(404, "Venue not found", "NOT_FOUND"),
      new ApiError(500, "Failed to create enquiry", "INTERNAL_ERROR"),
      new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"),
      new ApiError(0, "Server returned an unexpected response shape for POST /public/enquiries", "RESPONSE_VALIDATION_ERROR"),
    ];
    renderModal();
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.test" } });
    for (const failure of failures) {
      submitMock.mockRejectedValueOnce(failure);
      fireEvent.submit(screen.getByTestId("twin-enquiry-form"));
      const words = failure.status >= 400 && failure.status < 500 ? TWIN_ENQUIRE_GENERIC_ERROR : TWIN_ENQUIRE_UNANSWERED;
      await waitFor(() => { expect(screen.getByRole("alert").textContent).toBe(words); });
      expect(screen.queryByText(failure.message)).toBeNull();
      await waitFor(() => { expect(screen.queryByRole("button", { name: /sending/i })).toBeNull(); });
    }
    expect(submitMock).toHaveBeenCalledTimes(failures.length);
    expect(screen.getByLabelText<HTMLInputElement>(/^email/i).value).toBe("guest@example.test");
  });

  // The draft comes back with the form, so without these words a form opened
  // again after a lost answer would read as one never sent, and sending it
  // would be a second enquiry the guest did not know of.
  describe("a form opened again after a send with no answer (T-963)", () => {
    const emailField = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(/^email/i);
    const describedBy = (): string => (screen.getByRole("dialog").getAttribute("aria-describedby") ?? "").split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    async function sendAndFail(failure: Error): Promise<void> {
      submitMock.mockRejectedValueOnce(failure);
      fireEvent.submit(screen.getByTestId("twin-enquiry-form"));
      await screen.findByRole("alert");
      await waitFor(() => { expect(screen.queryByRole("button", { name: /sending/i })).toBeNull(); });
    }
    function openAgain(): void {
      cleanup();
      renderModal();
    }
    const lost = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
    const refused = new ApiError(400, "Validation failed", "VALIDATION_ERROR", []);

    beforeEach(() => {
      submitMock.mockReset();
      renderModal();
      fireEvent.change(emailField(), { target: { value: "guest@example.test" } });
    });

    it("says first that it may have arrived, and what sending again would do, with the draft in its fields", async () => {
      await sendAndFail(lost);
      expect(screen.getByRole("alert").textContent).toBe(TWIN_ENQUIRE_UNANSWERED);
      openAgain();
      expect(emailField().value).toBe("guest@example.test");
      expect(screen.getByText(TWIN_ENQUIRE_UNANSWERED)).toBeTruthy();
      expect(describedBy(), "heard as the form opens").toBe(TWIN_ENQUIRE_UNANSWERED);
      expect(screen.queryByRole("alert"), "and so not an alert as well").toBeNull();
    });

    it("says so too when the form was closed while the enquiry was on its way", async () => {
      submitMock.mockReturnValueOnce(new Promise(() => undefined));
      fireEvent.submit(screen.getByTestId("twin-enquiry-form"));
      await waitFor(() => { expect(submitMock).toHaveBeenCalledTimes(1); });
      openAgain();
      expect(screen.getByText(TWIN_ENQUIRE_UNANSWERED)).toBeTruthy();
    });

    it("says nothing of a send that was refused: it never reached the venue", async () => {
      await sendAndFail(refused);
      openAgain();
      expect(screen.queryByText(TWIN_ENQUIRE_UNANSWERED)).toBeNull();
      expect(screen.getByRole("dialog").getAttribute("aria-describedby")).toBeNull();
    });

    it("still says it after a later send is refused, and no more once one has arrived", async () => {
      await sendAndFail(lost);
      await sendAndFail(refused);
      openAgain();
      expect(screen.getByText(TWIN_ENQUIRE_UNANSWERED), "the first may still have arrived").toBeTruthy();
      submitMock.mockResolvedValueOnce({ enquiryId: "e9", message: "ok" });
      fireEvent.submit(screen.getByTestId("twin-enquiry-form"));
      await screen.findByText("guest@example.test");
      openAgain();
      expect(screen.queryByText(TWIN_ENQUIRE_UNANSWERED)).toBeNull();
      expect(emailField().value).toBe("");
    });
  });

  it("shows work during submission and removes it on failure", async () => {
    let rejectRequest: ((reason: Error) => void) | undefined;
    submitMock.mockImplementation(() => new Promise((_resolve, reject) => { rejectRequest = reject; }));
    renderModal();
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
    fireEvent.submit(screen.getByTestId("twin-enquiry-form"));
    const working = screen.getByRole("button", { name: /sending/i });
    expect(working.getAttribute("aria-busy")).toBe("true");
    expect(working.querySelector("[data-activity-indicator]")).not.toBeNull();
    await act(async () => { rejectRequest?.(new Error("Offline")); await Promise.resolve(); });
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /sending/i })).toBeNull();
    expect(screen.getByTestId("twin-enquiry-form").querySelector("[data-activity-indicator]")).toBeNull();
  });
});
