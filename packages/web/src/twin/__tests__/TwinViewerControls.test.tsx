import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { ApiError } from "../../api/client.js";
import { TwinViewerControls } from "../TwinViewerControls.js";
import { unansweredTwinEnquiries } from "../enquiry-draft.js";

const { submitMock } = vi.hoisted(() => ({ submitMock: vi.fn() }));
vi.mock("../../api/configurations.js", () => ({ submitGuestEnquiry: submitMock }));

// -----------------------------------------------------------------------------
// TwinViewerControls — the enquire / share / fullscreen rail.
//
// Renders under happy-dom (plain DOM). We pin the contract that matters: the
// enquire link points into the real planner funnel; share falls back to the
// clipboard and announces "Link copied" in the live region; and fullscreen is
// only offered where the browser actually supports it.
// -----------------------------------------------------------------------------

function renderControls(): void {
  const ref = createRef<HTMLDivElement>();
  render(
    <TwinViewerControls
      venueName="Trades Hall Glasgow"
      viewerRef={ref}
    />,
  );
}

describe("TwinViewerControls", () => {
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // No native share sheet → the share button must fall back to the clipboard.
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", {
      value: undefined,
      configurable: true,
    });
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("opens the in-twin enquiry modal from the Enquire button", async () => {
    renderControls();
    // No modal until asked.
    expect(screen.queryByTestId("twin-enquiry-form")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /enquire about hosting/i }));
    // The form loads on demand (it is not on the twin's first load), then opens. Its
    // first import also loads @omnitwin/types' enquiry schemas and zod, cold in this
    // suite (about 1.4 s), so the wait is longer than the 1 s default.
    expect(await screen.findByTestId("twin-enquiry-form", {}, { timeout: 5_000 })).toBeTruthy();
  });

  it("copies the link and announces it politely on share", async () => {
    renderControls();
    fireEvent.click(
      screen.getByLabelText("Copy link to this walkthrough"),
    );
    expect(await screen.findByText("Link copied")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(window.location.href);
  });

  it("hides the fullscreen toggle where the API is unavailable", () => {
    Object.defineProperty(document, "fullscreenEnabled", {
      value: false,
      configurable: true,
    });
    renderControls();
    expect(screen.queryByLabelText("Enter full screen")).toBeNull();
  });

  it("offers fullscreen where the API is supported", () => {
    Object.defineProperty(document, "fullscreenEnabled", {
      value: true,
      configurable: true,
    });
    renderControls();
    expect(screen.getByLabelText("Enter full screen")).toBeTruthy();
  });
});

/** Everything the page has put in the browser's storage, as one text. */
function storedText(): string {
  const parts: string[] = [];
  for (const storage of [window.sessionStorage, window.localStorage]) {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null) parts.push(key, storage.getItem(key) ?? "");
    }
  }
  return parts.join("\n");
}

describe("TwinViewerControls — what the guest typed", () => {
  const MESSAGE = "A dinner for 120 on a Saturday in March";

  beforeEach(() => {
    submitMock.mockReset();
    submitMock.mockResolvedValue({ enquiryId: "e1", message: "ok" });
    unansweredTwinEnquiries.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  async function openForm(): Promise<HTMLElement> {
    const enquire = screen.getByRole("button", { name: /enquire about hosting/i });
    fireEvent.click(enquire);
    // The form loads on demand; cold in this suite its first import takes over a second.
    await screen.findByTestId("twin-enquiry-form", {}, { timeout: 5_000 });
    return enquire;
  }

  function typedMessage(): string {
    return screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else?" }).value;
  }

  function typedEmail(): string {
    return screen.getByLabelText<HTMLInputElement>(/^email/i).value;
  }

  function guests(): HTMLInputElement {
    return screen.getByRole<HTMLInputElement>("spinbutton", { name: "Guests" });
  }

  it("keeps it when the form is put away and opened again, and never writes it to storage", async () => {
    renderControls();
    const enquire = await openForm();
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Anything else?" }), { target: { value: MESSAGE } });

    // A press on the dark margin puts the form away.
    const overlay = screen.getByRole("dialog");
    fireEvent.pointerDown(overlay);
    fireEvent.pointerUp(overlay);
    fireEvent.click(overlay);
    expect(screen.queryByTestId("twin-enquiry-form")).toBeNull();

    fireEvent.click(enquire);
    expect(typedMessage()).toBe(MESSAGE);
    expect(typedEmail()).toBe("guest@example.com");

    // Escape puts it away too, and the words still come back.
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByTestId("twin-enquiry-form")).toBeNull();
    fireEvent.click(enquire);
    expect(typedMessage()).toBe(MESSAGE);

    // Memory only.
    expect(storedText()).not.toContain(MESSAGE);
    expect(storedText()).not.toContain("guest@example.com");
  });

  // One open page can serve several people: a tablet in the hall, a shared
  // computer. The next one must not read this one's address and telephone.
  it("keeps it for ten minutes after the form was put away, then starts empty", async () => {
    renderControls();
    const enquire = await openForm();
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Anything else?" }), { target: { value: MESSAGE } });
    vi.useFakeTimers({ toFake: ["Date"] });
    const tenMinutes = 10 * 60 * 1000;

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    vi.setSystemTime(Date.now() + tenMinutes - 1);
    fireEvent.click(enquire);
    expect(typedMessage(), "a moment before the ten minutes are up").toBe(MESSAGE);
    expect(typedEmail()).toBe("guest@example.com");

    // Counted from the last time it was put away.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    vi.setSystemTime(Date.now() + tenMinutes);
    fireEvent.click(enquire);
    expect(typedMessage(), "once the ten minutes are up").toBe("");
    expect(typedEmail()).toBe("");
  });

  it("starts empty again once a send has succeeded", async () => {
    renderControls();
    const enquire = await openForm();
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Anything else?" }), { target: { value: MESSAGE } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
    await screen.findByRole("heading", { name: "Enquiry sent" });
    await act(async () => { await Promise.resolve(); });

    fireEvent.click(screen.getByRole("button", { name: "Back to the walkthrough" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(enquire);
    expect(typedMessage()).toBe("");
    expect(typedEmail()).toBe("");
    // The sent screen has said it: the next form does not say it again.
    expect(screen.getByRole("status").textContent).toBe("");
  });

  describe("when the answer to a send comes late", () => {
    let arrive: () => void;
    let refuse: () => void;
    let lose: () => void;

    beforeEach(() => {
      submitMock.mockImplementation(() => new Promise((resolve, reject) => {
        lose = () => { reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
        arrive = () => { resolve({ enquiryId: "e1", message: "ok" }); };
        refuse = () => {
          reject(new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED",
            { limit: "network", max: 60, retryAfterSeconds: 40 * 60 }));
        };
      }));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    /** Sends, and waits past the 35 seconds the form is held for. */
    function sendAndWait(): void {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
      fireEvent.change(screen.getByRole("textbox", { name: "Anything else?" }), { target: { value: MESSAGE } });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      act(() => { vi.advanceTimersByTime(35_000); });
    }

    async function theAnswerComes(answer: () => void = arrive): Promise<void> {
      await act(async () => {
        answer();
        await Promise.resolve();
        await Promise.resolve();
      });
    }

    const ARRIVED =
      "An enquiry you sent before has arrived, and the events team will reply to the address you gave. Sending now sends another.";
    const EARLIER_ARRIVED =
      "An enquiry you sent before your last one has arrived, and the events team will reply to the address you gave. Sending now sends another.";
    const NOT_SENT =
      "This enquiry was not sent. Many enquiries have been sent from this network in the last hour. You can send it again in 40 minutes.";
    const EARLIER_MAY = "An earlier one you sent may have arrived.";

    it("says so at the next opening, which starts empty, when the form was closed before it came", async () => {
      renderControls();
      const enquire = await openForm();
      sendAndWait();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await theAnswerComes();
      expect(screen.queryByRole("dialog")).toBeNull();

      fireEvent.click(enquire);
      expect(typedMessage()).toBe("");
      expect(screen.getByRole("dialog", { name: "Enquire about Trades Hall Glasgow", description: ARRIVED })).toBeTruthy();
    });

    it("says so over a form that was closed and opened again before it came", async () => {
      renderControls();
      const enquire = await openForm();
      sendAndWait();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      fireEvent.click(enquire);
      expect(typedMessage()).toBe(MESSAGE);
      expect(screen.getByRole("status").textContent).toBe("");

      await theAnswerComes();
      expect(screen.getByRole("status").textContent).toBe(ARRIVED);
      expect(typedMessage(), "the form open now is left as it is").toBe(MESSAGE);
    });

    // Both outcomes were said. At the next opening the arrival would stand alone.
    it("lets go of an earlier arrival with the form that said it, so nobody takes it for the later enquiry", async () => {
      renderControls();
      const enquire = await openForm();
      fireEvent.change(guests(), { target: { value: "120" } });
      sendAndWait();
      const theFirstArrives = arrive;
      fireEvent.change(guests(), { target: { value: "140" } });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      await theAnswerComes(theFirstArrives);
      expect(screen.getByRole("status").textContent).toBe(EARLIER_ARRIVED);
      await theAnswerComes(refuse);
      expect(screen.getByRole("alert").textContent).toBe(NOT_SENT);

      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      fireEvent.click(enquire);
      expect(guests().value).toBe("140");
      expect(screen.getByRole("status").textContent).toBe("");
      expect(screen.queryByText(EARLIER_ARRIVED)).toBeNull();
    });

    // The corrected words stand in the form, and the venue has only the first
    // ones: the sentence over them must not pass for the last one's answer.
    it.each([
      { from: "the same form", openedAgain: false },
      { from: "the form opened next", openedAgain: true },
    ])("calls an earlier enquiry one sent before the last when it arrives after the last, sent from $from, was refused", async ({ openedAgain }) => {
      renderControls();
      const enquire = await openForm();
      fireEvent.change(guests(), { target: { value: "120" } });
      sendAndWait();
      const theFirstArrives = arrive;
      if (openedAgain) {
        fireEvent.click(screen.getByRole("button", { name: "Close" }));
        fireEvent.click(enquire);
      }
      fireEvent.change(guests(), { target: { value: "140" } });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      await theAnswerComes(refuse);
      expect(screen.getByRole("alert").textContent).toBe(`${NOT_SENT} ${EARLIER_MAY}`);
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await theAnswerComes(theFirstArrives);

      fireEvent.click(enquire);
      expect(guests().value).toBe("140");
      expect(screen.getByRole("status").textContent).toBe(EARLIER_ARRIVED);
      expect(screen.getByRole("dialog", { name: "Enquire about Trades Hall Glasgow", description: EARLIER_ARRIVED })).toBeTruthy();
    });

    it.each([
      { order: "the earlier one first", lastFirst: false },
      { order: "the last one first", lastFirst: true },
    ])("says that the last enquiry has arrived when both came after the form was closed, $order", async ({ lastFirst }) => {
      renderControls();
      const enquire = await openForm();
      fireEvent.change(guests(), { target: { value: "120" } });
      sendAndWait();
      const theFirstArrives = arrive;
      fireEvent.change(guests(), { target: { value: "140" } });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      act(() => { vi.advanceTimersByTime(35_000); });
      const theLastArrives = arrive;
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await theAnswerComes(lastFirst ? theLastArrives : theFirstArrives);
      await theAnswerComes(lastFirst ? theFirstArrives : theLastArrives);

      fireEvent.click(enquire);
      expect(guests().value).toBe("");
      expect(screen.getByRole("status").textContent).toBe(ARRIVED);
    });

    // One that arrives over a form that has sent since is not that form's last.
    it("calls an arrival it has said one sent before the last, once the form that says it has sent one of its own", async () => {
      renderControls();
      const enquire = await openForm();
      fireEvent.change(guests(), { target: { value: "120" } });
      sendAndWait();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await theAnswerComes();
      fireEvent.click(enquire);
      expect(screen.getByRole("status").textContent).toBe(ARRIVED);

      fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "guest@example.com" } });
      fireEvent.change(guests(), { target: { value: "140" } });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      expect(screen.getByRole("status").textContent).toBe(EARLIER_ARRIVED);
      await theAnswerComes(refuse);
      expect(screen.getByRole("status").textContent).toBe(EARLIER_ARRIVED);
      expect(screen.getByRole("alert").textContent).toBe(NOT_SENT);
    });

    const REFUSED =
      "The last enquiry you sent did not reach the events team. Many enquiries had been sent from the same network in an hour. You can send it again in 40 minutes.";

    it("says a refusal at the next opening, over the words, when the form was closed before it came", async () => {
      renderControls();
      const enquire = await openForm();
      sendAndWait();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await theAnswerComes(refuse);
      expect(screen.queryByRole("dialog")).toBeNull();

      fireEvent.click(enquire);
      expect(screen.getByRole("dialog", { name: "Enquire about Trades Hall Glasgow", description: REFUSED })).toBeTruthy();
      expect(typedMessage()).toBe(MESSAGE);

      // Said once: the opening after that does not say it again.
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      fireEvent.click(enquire);
      expect(screen.queryByText(REFUSED)).toBeNull();
    });

    it("tells the wait as it stands when the form is opened, not when the refusal came", async () => {
      renderControls();
      const enquire = await openForm();
      sendAndWait();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await theAnswerComes(refuse);
      vi.setSystemTime(Date.now() + 9 * 60 * 1000);
      fireEvent.click(enquire);
      expect(screen.getByRole("status").textContent).toBe(REFUSED.replace("40 minutes", "31 minutes"));
    });

    // Two sends, neither answered in time, and the form closed.
    it.each([
      { first: "has arrived", answer: "arrive", after: false, said: `${EARLIER_ARRIVED} ${REFUSED}` },
      { first: "is still not heard of", answer: null, after: false, said: `${REFUSED} ${EARLIER_MAY}` },
      { first: "is refused after it", answer: "refuse", after: true, said: REFUSED },
    ] as const)("says which of two was refused when the earlier one $first", async ({ answer, after, said }) => {
      renderControls();
      const enquire = await openForm();
      fireEvent.change(guests(), { target: { value: "120" } });
      sendAndWait();
      const theFirst = { arrive, refuse };
      fireEvent.change(guests(), { target: { value: "140" } });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      act(() => { vi.advanceTimersByTime(35_000); });
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      if (answer !== null && !after) await theAnswerComes(theFirst[answer]);
      await theAnswerComes(refuse);
      if (answer !== null && after) await theAnswerComes(theFirst[answer]);

      fireEvent.click(enquire);
      expect(guests().value).toBe("140");
      expect(screen.getByRole("status").textContent).toBe(said);
      expect(screen.getByRole("dialog", { name: "Enquire about Trades Hall Glasgow", description: said })).toBeTruthy();
    });

    // "An earlier one you sent" is said to the guest who sent it, while it matters.
    const FORGOTTEN = [
      { once: "the ten minutes are up", forgets: async (enquire: HTMLElement): Promise<void> => {
        fireEvent.click(screen.getByRole("button", { name: "Close" }));
        vi.setSystemTime(Date.now() + 10 * 60 * 1000);
        fireEvent.click(enquire);
        await Promise.resolve();
      } },
      { once: "a later one has arrived", forgets: async (enquire: HTMLElement): Promise<void> => {
        fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
        await theAnswerComes();
        fireEvent.click(screen.getByRole("button", { name: "Back to the walkthrough" }));
        fireEvent.click(enquire);
      } },
    ];
    it.each(FORGOTTEN)("speaks of no earlier enquiry beside a refusal once $once", async ({ forgets }) => {
      renderControls();
      const enquire = await openForm();
      sendAndWait();
      await forgets(enquire);
      expect(typedMessage()).toBe("");

      fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "another@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      await theAnswerComes(refuse);
      expect(screen.getByRole("alert").textContent).toBe(NOT_SENT);
    });

    // Its connection may be lost long after the form said that nobody can tell.
    it.each(FORGOTTEN)("still speaks of none when that one's connection is lost after $once", async ({ forgets }) => {
      renderControls();
      const enquire = await openForm();
      sendAndWait();
      const theFirstIsLost = lose;
      await forgets(enquire);
      await theAnswerComes(theFirstIsLost);

      fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: "another@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      await theAnswerComes(refuse);
      expect(screen.getByRole("alert").textContent).toBe(NOT_SENT);
    });

    it("says a refusal over a form opened again before it came, until that form sends", async () => {
      renderControls();
      const enquire = await openForm();
      sendAndWait();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      fireEvent.click(enquire);
      await theAnswerComes(refuse);
      expect(screen.getByRole("status").textContent).toBe(REFUSED);

      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      expect(screen.queryByText(REFUSED)).toBeNull();
    });

    // The later one is in, and the form said so. Told of the earlier one's
    // refusal next, the guest would send it all again.
    it("says nothing of an earlier enquiry's refusal once a later one, sent from the form opened next, has arrived", async () => {
      renderControls();
      const enquire = await openForm();
      fireEvent.change(guests(), { target: { value: "120" } });
      sendAndWait();
      const theFirstIsRefused = refuse;
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      fireEvent.click(enquire);
      fireEvent.change(guests(), { target: { value: "140" } });
      fireEvent.click(screen.getByRole("button", { name: "Send to the events team" }));
      await theAnswerComes();
      expect(screen.getByRole("heading", { name: "Enquiry sent" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Back to the walkthrough" }));
      await theAnswerComes(theFirstIsRefused);

      fireEvent.click(enquire);
      expect(guests().value).toBe("");
      expect(screen.getByRole("status").textContent).toBe("");
      expect(screen.getByRole("dialog").getAttribute("aria-describedby")).toBeNull();
    });

    // It goes with the words: whoever opens the form by then may be somebody else.
    it.each([
      { what: "an arrival", answer: (): void => { arrive(); } },
      { what: "a refusal", answer: (): void => { refuse(); } },
    ])("says nothing of $what once the ten minutes are up", async ({ answer }) => {
      renderControls();
      const enquire = await openForm();
      sendAndWait();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await theAnswerComes(answer);
      vi.setSystemTime(Date.now() + 10 * 60 * 1000);

      fireEvent.click(enquire);
      expect(typedMessage()).toBe("");
      expect(screen.getByRole("status").textContent).toBe("");
      expect(screen.getByRole("dialog").getAttribute("aria-describedby")).toBeNull();
    });

    it("keeps what was changed after the send, which has not been sent", async () => {
      renderControls();
      const enquire = await openForm();
      sendAndWait();
      fireEvent.change(screen.getByRole("textbox", { name: "Anything else?" }), { target: { value: "For 140 now" } });
      await theAnswerComes();
      fireEvent.click(screen.getByRole("button", { name: "Back to the walkthrough" }));

      fireEvent.click(enquire);
      expect(typedMessage()).toBe("For 140 now");
    });
  });
});
