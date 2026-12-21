import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IssuedPlanViewLink, PlanViewLink } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { setLayoutTimelineMutationLock } from "../../../lib/layout-timeline-preview-lock.js";
import { formatLinkUntil, useVisitorPlanLinks } from "../../../hooks/use-visitor-plan-links.js";
import { formatDateInVenueClock } from "../../../lib/plan-view-drawing.js";
import { VisitorPlanLinkActions } from "../VisitorPlanLinkActions.js";
import { VisitorPlanPdfSheet } from "../VisitorPlanPdfSheet.js";

// ---------------------------------------------------------------------------
// "Copy a view-only link" (fix-first item 11): save first, make the link, put
// it on the clipboard, show it once; list working links and stop them. Only
// the network, the autosave flush and the clipboard are stubbed; the hook,
// the component and the editor store are real.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ create: vi.fn(), list: vi.fn(), stop: vi.fn(), flush: vi.fn(), write: vi.fn() }));
vi.mock("../../../api/plan-view.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/plan-view.js")>(),
  createPlanViewLink: mocks.create,
  listPlanViewLinks: mocks.list,
  stopPlanViewLink: mocks.stop,
}));
vi.mock("../EditorBridge.js", () => ({ flushAutoSave: mocks.flush }));

const CONFIG_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "Qm9va2luZ3NBcmVOb3RUb2tlbnNCdXRUaGlzSXNPbmV";
const MADE: IssuedPlanViewLink = {
  id: "22222222-2222-4222-8222-222222222222",
  prefix: TOKEN.slice(0, 8),
  createdAt: "2026-10-17T13:02:00.000Z",
  expiresAt: "2026-11-16T13:02:00.000Z",
  token: TOKEN,
};
const NO_ANSWER = "No link came back. Check the connection and try again.";
/** The same, where the working links are listed below it. */
const NO_ANSWER_LISTED = `${NO_ANSWER} If one was made, it is listed below, where you can stop it.`;
const QUESTION = "Stop this link? Whoever has it can no longer open the plan.";
const EARLIER: PlanViewLink = {
  id: "33333333-3333-4333-8333-333333333333",
  prefix: "AbCdEfGh",
  createdAt: "2026-10-15T09:30:00.000Z",
  expiresAt: "2026-11-14T09:30:00.000Z",
};

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** A device with a keyboard (a fine pointer that can hover), or a phone. */
function deviceIs(kind: "desk" | "phone", userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"): void {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: kind === "desk" && query === "(hover: hover) and (pointer: fine)" }));
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
}

/** Press Stop on a row, then the answer to its question. */
function stopRow(index: number): void {
  fireEvent.click(screen.getAllByTestId("visitor-link-stop")[index] as HTMLElement);
  fireEvent.click(screen.getByRole("button", { name: "Stop it" }));
}

function Harness({ configId = CONFIG_ID, tone = "sheet" }: {
  readonly configId?: string | null;
  readonly tone?: "dock" | "sheet";
}): React.ReactElement {
  const links = useVisitorPlanLinks(configId);
  return <VisitorPlanLinkActions links={links} tone={tone} unavailableReason={null} />;
}

/** Whether the words are in a polite region, to be spoken there. */
function announced(words: string | null): boolean {
  return screen.getAllByRole("status").some((region) => region.textContent === words);
}

beforeEach(() => {
  // The day the link is made: a date shows its year only when it is not this
  // year's, so the expiry reads "16 November" only while it is still 2026.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(MADE.createdAt));
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.flush.mockResolvedValue(true);
  mocks.list.mockResolvedValue([]);
  mocks.write.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: mocks.write }, configurable: true });
  useEditorStore.getState().reset();
  useEditorStore.setState({ configId: CONFIG_ID, isPublicPreview: true });
  setLayoutTimelineMutationLock(false);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "clipboard");
  setLayoutTimelineMutationLock(false);
  useEditorStore.getState().reset();
});

describe("view-only link", () => {
  it("says what the link does and does not do before it is made", async () => {
    render(<Harness />);
    expect(screen.getByTestId("visitor-link-make").textContent).toBe("Copy a view-only link");
    expect(screen.getByTestId("visitor-link-consequence").textContent).toBe(
      "Saves your latest change, then copies a link. Whoever opens it sees this plan as it is saved, including later changes, without prices, and cannot change it.",
    );
    expect(screen.getByTestId("visitor-link-retention").textContent)
      .toBe("It works for 30 days, unless you stop it or save the plan to an account. The plan is kept while it works.");
    await waitFor(() => { expect(mocks.list).toHaveBeenCalledTimes(1); });
  });

  it("saves, shows the shared Activity while making, then copies a link that carries no plan id", async () => {
    const response = deferred<IssuedPlanViewLink>();
    mocks.create.mockReturnValue(response.promise);
    render(<Harness />);

    fireEvent.click(screen.getByTestId("visitor-link-make"));
    const button = await screen.findByRole("button", { name: /Making the link/u });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.querySelector("[data-activity-indicator='particles']")).not.toBeNull();
    await waitFor(() => { expect(mocks.create).toHaveBeenCalledWith(CONFIG_ID); });
    expect(mocks.flush.mock.invocationCallOrder[0]).toBeLessThan(mocks.create.mock.invocationCallOrder[0] ?? 0);

    mocks.list.mockResolvedValue([MADE]);
    await act(async () => { response.resolve(MADE); await response.promise; });

    const url = `${window.location.origin}/plan-view/${TOKEN}`;
    await waitFor(() => { expect(mocks.write).toHaveBeenCalledWith(url); });
    const result = await screen.findByTestId("visitor-link-result");
    expect(within(result).getByText("Link copied")).toBeTruthy();
    const field = screen.getByTestId("visitor-link-url");
    expect((field as HTMLInputElement).value).toBe(url);
    expect((field as HTMLInputElement).readOnly).toBe(true);
    expect(url).not.toContain(CONFIG_ID);
    expect(screen.getByTestId("visitor-link-until").textContent)
      .toBe("Works until 16 November, unless you stop it or save the plan to an account. Nobody can change the plan through it.");
    expect(document.querySelector("[data-activity-indicator='particles']")).toBeNull();
    expect(screen.getAllByRole("status").some((region) => region.textContent === "View-only link copied")).toBe(true);
    // The working links are read again, so the new one can be stopped.
    await waitFor(() => { expect(screen.getByTestId("visitor-link-list")).toBeTruthy(); });
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it("shows the link to copy by hand when the clipboard is refused", async () => {
    mocks.create.mockResolvedValue(MADE);
    mocks.write.mockRejectedValue(new DOMException("Not allowed", "NotAllowedError"));
    render(<Harness />);
    fireEvent.click(screen.getByTestId("visitor-link-make"));
    const result = await screen.findByTestId("visitor-link-result");
    expect(within(result).getByText("Your view-only link")).toBeTruthy();
    expect(screen.getByTestId("visitor-link-copy").textContent).toBe("Copy");

    mocks.write.mockResolvedValue(undefined);
    fireEvent.click(screen.getByTestId("visitor-link-copy"));
    await waitFor(() => { expect(within(screen.getByTestId("visitor-link-result")).getByText("Link copied")).toBeTruthy(); });
  });

  describe("when the browser refuses to copy", () => {
    const refused = (): void => { mocks.write.mockRejectedValue(new DOMException("Not allowed", "NotAllowedError")); };
    const field = (): HTMLInputElement => screen.getByTestId<HTMLInputElement>("visitor-link-url");
    const isSelected = (): boolean => document.activeElement === field()
      && field().selectionStart === 0 && field().selectionEnd === field().value.length;

    it.each([
      ["a Windows computer", "desk", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "press Ctrl C to copy it."],
      ["a Mac", "desk", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "press ⌘C to copy it."],
      ["a phone, which has no such key", "phone", "Mozilla/5.0 (Linux; Android 14; Pixel 8)", "copy it from the box."],
    ] as const)("says so and selects the link in its box, on %s", async (_device, kind, agent, how) => {
      deviceIs(kind, agent);
      refused();
      mocks.create.mockResolvedValue(MADE);
      render(<Harness />);
      fireEvent.click(screen.getByTestId("visitor-link-make"));
      const said = await screen.findByTestId("visitor-link-copy-refused");
      expect(said.textContent).toBe(`The browser did not allow copying. The link is selected: ${how}`);
      expect(isSelected()).toBe(true);
      // Selected from its end back to its start, so the box shows the address, not the end of the token.
      expect(field().selectionDirection).toBe("backward");
      // A screen reader lands on the box and hears the sentence with it.
      expect(field().getAttribute("aria-describedby")).toBe(said.id);
    });

    it("never shows the sentence for an unselected link while the link is being selected, on a slow device", async () => {
      // A render longer than React's slice of time lets the page be seen between drawing the sentence and the work
      // that follows it, as a slow phone does.
      function SlowHarness(): React.ReactElement {
        const links = useVisitorPlanLinks(CONFIG_ID);
        const until = performance.now() + 8;
        while (performance.now() < until) { /* a slow device */ }
        return <VisitorPlanLinkActions links={links} tone="sheet" unavailableReason={null} />;
      }
      deviceIs("phone", "Mozilla/5.0 (Linux; Android 14; Pixel 8)");
      refused();
      mocks.create.mockResolvedValue(MADE);
      render(<SlowHarness />);
      // Every wording the sentence has had in the page, from before the press.
      const shown = new Set<string>();
      const watch = new MutationObserver(() => {
        const said = document.querySelector("[data-testid='visitor-link-copy-refused']");
        if (said !== null) shown.add(said.textContent ?? "");
      });
      watch.observe(document.body, { childList: true, subtree: true, characterData: true });
      fireEvent.click(screen.getByTestId("visitor-link-make"));
      await screen.findByTestId("visitor-link-copy-refused");
      await waitFor(() => { expect(isSelected()).toBe(true); });
      watch.disconnect();
      expect([...shown]).toEqual(["The browser did not allow copying. The link is selected: copy it from the box."]);
    });

    it("selects it again at every refused press, and takes the sentence away once a copy works", async () => {
      deviceIs("desk");
      mocks.create.mockResolvedValue(MADE);
      render(<Harness />);
      fireEvent.click(screen.getByTestId("visitor-link-make"));
      await screen.findByText("Link copied");
      expect(screen.queryByTestId("visitor-link-copy-refused")).toBeNull();

      refused();
      for (let press = 0; press < 2; press += 1) {
        field().blur();
        fireEvent.click(screen.getByTestId("visitor-link-copy"));
        await waitFor(() => { expect(isSelected()).toBe(true); });
        expect(field().selectionDirection).toBe("backward");
        expect(screen.getByTestId("visitor-link-copy-refused")).toBeTruthy();
      }

      mocks.write.mockReset();
      mocks.write.mockResolvedValue(undefined);
      fireEvent.click(screen.getByTestId("visitor-link-copy"));
      await screen.findByText("Link copied");
      expect(screen.queryByTestId("visitor-link-copy-refused")).toBeNull();
    });

    it("says what to do now in the dock's own words' colour, never the faint hint's", async () => {
      deviceIs("desk");
      refused();
      mocks.create.mockResolvedValue(MADE);
      render(<Harness tone="dock" />);
      fireEvent.click(screen.getByTestId("visitor-link-make"));
      const said = await screen.findByTestId("visitor-link-copy-refused");
      expect(said.className).toBe("visitor-link__instruction");
      expect(screen.getByTestId("visitor-link-until").className).toBe("lens-panel__paragraph");
    });

    it("never takes the keyboard from somebody typing in another field, and then does not call the link selected", async () => {
      deviceIs("desk");
      refused();
      const making = deferred<IssuedPlanViewLink>();
      mocks.create.mockReturnValue(making.promise);
      render(<><Harness /><input aria-label="Your email" /></>);
      fireEvent.click(screen.getByTestId("visitor-link-make"));
      await waitFor(() => { expect(mocks.create).toHaveBeenCalledTimes(1); });
      screen.getByLabelText("Your email").focus();
      await act(async () => { making.resolve(MADE); await making.promise; });
      expect((await screen.findByTestId("visitor-link-copy-refused")).textContent)
        .toBe("The browser did not allow copying. Copy the link from the box.");
      expect(document.activeElement).toBe(screen.getByLabelText("Your email"));
    });
  });

  it("refuses to make a link to an older plan when the latest change has not saved", async () => {
    mocks.flush.mockResolvedValue(false);
    render(<Harness />);
    fireEvent.click(screen.getByTestId("visitor-link-make"));
    expect((await screen.findByTestId("visitor-link-error")).textContent)
      .toBe("Your latest change hasn't saved, so the link would show an older plan. Check the connection and try again.");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(screen.getByTestId("visitor-link-make").textContent).toBe("Try again");
  });

  it("waits for the room timeline preview to end", () => {
    setLayoutTimelineMutationLock(true);
    render(<Harness />);
    fireEvent.click(screen.getByTestId("visitor-link-make"));
    expect(screen.getByTestId("visitor-link-error").textContent).toBe("Exit the room timeline preview, then make the link.");
    expect(mocks.flush).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiError(409, "limit", "VIEW_LINK_LIMIT"), "This plan already has five working links. Stop one below to make another."],
    [new ApiError(404, "gone", "NOT_FOUND"), "This plan isn't stored any more, so there is nothing to link to. Reload the page to start a new plan."],
    [new ApiError(429, "slow down", "HTTP_ERROR"), "Several links have been made from this connection in the last hour. Try again in an hour, or share the plan as a PDF."],
    [new ApiError(400, "no", "VALIDATION_ERROR"), "The link couldn't be made. Check the connection and try again, or share the plan as a PDF."],
    [new ApiError(0, "offline", "NETWORK_ERROR"), NO_ANSWER_LISTED],
    [new ApiError(502, "bad gateway", "HTTP_ERROR"), NO_ANSWER_LISTED],
    [new ApiError(201, "unreadable", "RESPONSE_VALIDATION_ERROR"), NO_ANSWER_LISTED],
  ])("every refusal names a way forward (%#)", async (error, message) => {
    mocks.create.mockRejectedValue(error);
    render(<Harness />);
    fireEvent.click(screen.getByTestId("visitor-link-make"));
    expect((await screen.findByTestId("visitor-link-error")).textContent).toBe(message);
    expect(screen.queryByTestId("visitor-link-result")).toBeNull();
  });

  it("shows a link whose answer was lost among the working links, where it can be stopped", async () => {
    // The server's own list: the link is made there, and only the answer is dropped on its way back.
    const working: PlanViewLink[] = [EARLIER];
    mocks.list.mockImplementation(() => Promise.resolve([...working]));
    mocks.stop.mockImplementation((_plan: string, id: string) => {
      working.splice(working.findIndex((link) => link.id === id), 1);
      return Promise.resolve();
    });
    mocks.create.mockImplementation(() => {
      const { token: _token, ...stored } = MADE;
      working.unshift(stored);
      return Promise.reject(new ApiError(0, "dropped", "NETWORK_ERROR"));
    });
    render(<Harness />);
    expect(within(await screen.findByTestId("visitor-link-list")).getAllByRole("listitem")).toHaveLength(1);

    fireEvent.click(screen.getByTestId("visitor-link-make"));
    expect((await screen.findByTestId("visitor-link-error")).textContent).toBe(NO_ANSWER_LISTED);
    await waitFor(() => { expect(screen.getAllByTestId("visitor-link-stop")).toHaveLength(2); });
    expect(within(screen.getByTestId("visitor-link-list")).getAllByRole("listitem")[0]?.textContent).toMatch(/^Made 17 Oct, 13:02/u);

    stopRow(0);
    await waitFor(() => { expect(screen.getAllByTestId("visitor-link-stop")).toHaveLength(1); });
    expect(mocks.stop).toHaveBeenCalledWith(CONFIG_ID, MADE.id);
    expect(working).toEqual([EARLIER]);
  });

  it("points to no list when the working links could not be read", async () => {
    mocks.list.mockRejectedValue(new ApiError(0, "offline", "NETWORK_ERROR"));
    mocks.create.mockRejectedValue(new ApiError(0, "dropped", "NETWORK_ERROR"));
    render(<Harness />);
    await screen.findByTestId("visitor-link-list-error");
    fireEvent.click(screen.getByTestId("visitor-link-make"));
    expect((await screen.findByTestId("visitor-link-error")).textContent).toBe(NO_ANSWER);
    await waitFor(() => { expect(mocks.list).toHaveBeenCalledTimes(2); });
    expect(screen.getByTestId("visitor-link-error").textContent).toBe(NO_ANSWER);
  });

  it("shows all five links, made here or elsewhere, when the limit refuses another", async () => {
    const five = Array.from({ length: 5 }, (_, index): PlanViewLink => ({
      ...EARLIER, id: `33333333-3333-4333-8333-33333333333${String(index)}`, createdAt: `2026-10-1${String(index)}T09:30:00.000Z`,
    })).reverse();
    mocks.list.mockResolvedValueOnce(five.slice(3)).mockResolvedValue(five);
    mocks.create.mockRejectedValue(new ApiError(409, "limit", "VIEW_LINK_LIMIT"));
    render(<Harness />);
    await waitFor(() => { expect(screen.getAllByTestId("visitor-link-stop")).toHaveLength(2); });
    fireEvent.click(screen.getByTestId("visitor-link-make"));
    await screen.findByTestId("visitor-link-error");
    await waitFor(() => { expect(screen.getAllByTestId("visitor-link-stop")).toHaveLength(5); });
  });

  it("lists working links and stops one, with Activity on that row only", async () => {
    mocks.list.mockResolvedValue([MADE, EARLIER]);
    const stopping = deferred<undefined>();
    mocks.stop.mockReturnValue(stopping.promise);
    render(<Harness />);

    const list = await screen.findByTestId("visitor-link-list");
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[1]?.textContent).toMatch(/^Made 15 Oct, \d{2}:30 · works until 14 November/u);

    const stopButtons = within(list).getAllByTestId("visitor-link-stop");
    expect(stopButtons).toHaveLength(2);
    stopRow(1);
    expect(mocks.stop).toHaveBeenCalledWith(CONFIG_ID, EARLIER.id);
    const busy = within(list).getAllByTestId("visitor-link-stop")[1] as HTMLElement;
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.textContent).toBe("Stopping…");
    expect(busy.querySelector("[data-activity-indicator='particles']")).not.toBeNull();
    // One stop at a time.
    expect(within(list).getAllByTestId("visitor-link-stop").every((button) => button.hasAttribute("disabled"))).toBe(true);

    await act(async () => { stopping.resolve(undefined); await stopping.promise; });
    expect(within(screen.getByTestId("visitor-link-list")).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByTestId("visitor-link-stop-note").textContent)
      .toBe("Stopped the link made 15 Oct, 09:30. Anyone holding it now sees that it no longer works.");
    expect(document.querySelector("[data-activity-indicator='particles']")).toBeNull();
  });

  it("asks once before stopping, says what stopping does, and does nothing until it is answered", async () => {
    mocks.list.mockResolvedValue([MADE, EARLIER]);
    mocks.stop.mockResolvedValue(undefined);
    render(<Harness />);
    await screen.findByTestId("visitor-link-list");
    fireEvent.click(screen.getAllByTestId("visitor-link-stop")[1] as HTMLElement);

    const question = QUESTION;
    const asked = screen.getByRole("group", { name: question });
    expect(within(screen.getAllByRole("listitem")[1] as HTMLElement).getByText(question)).toBeTruthy();
    expect(mocks.stop).not.toHaveBeenCalled();
    // The keyboard is on the answer that changes nothing, so Enter pressed twice stops nothing.
    const keep = within(asked).getByRole("button", { name: "Keep it" });
    expect(document.activeElement).toBe(keep);

    fireEvent.click(keep);
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(screen.queryByText(question)).toBeNull();
    const stopAgain = screen.getAllByTestId("visitor-link-stop")[1];
    expect(document.activeElement).toBe(stopAgain);

    // One question at a time: asking about another link leaves this one.
    fireEvent.click(stopAgain as HTMLElement);
    fireEvent.click(screen.getByTestId("visitor-link-stop"));
    expect(screen.getAllByText(question)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Stop it" }));
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(mocks.stop).toHaveBeenCalledWith(CONFIG_ID, MADE.id);
    const note = await screen.findByTestId("visitor-link-stop-note");
    expect(document.activeElement).toBe(note);
  });

  it("says so when a link could not be stopped, once, and keeps it listed", async () => {
    mocks.list.mockResolvedValue([EARLIER]);
    mocks.stop.mockRejectedValue(new ApiError(0, "offline", "NETWORK_ERROR"));
    render(<Harness />);
    await screen.findByTestId("visitor-link-stop");
    stopRow(0);
    const note = await screen.findByTestId("visitor-link-stop-note");
    expect(note.textContent).toBe("The link made 15 Oct, 09:30 couldn't be stopped. Check the connection and try again.");
    expect(within(screen.getByTestId("visitor-link-list")).getAllByRole("listitem")).toHaveLength(1);
    expect(document.activeElement).toBe(note);
    expect(announced(note.textContent)).toBe(false);
  });

  it("names the link it stopped, and the link left keeps the seconds that told the two apart", async () => {
    const at = (id: string, createdAt: string): PlanViewLink => ({ ...EARLIER, id, createdAt });
    mocks.list.mockResolvedValue([
      at("33333333-3333-4333-8333-333333333301", "2026-10-15T09:30:41.200Z"),
      at("33333333-3333-4333-8333-333333333302", "2026-10-15T09:30:07.900Z"),
    ]);
    mocks.stop.mockResolvedValue(undefined);
    render(<Harness />);
    await screen.findByTestId("visitor-link-list");
    stopRow(1);

    const note = await screen.findByTestId("visitor-link-stop-note");
    expect(note.textContent).toBe("Stopped the link made 15 Oct, 09:30:07. Anyone holding it now sees that it no longer works.");
    const rows = within(screen.getByTestId("visitor-link-list")).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent?.split(" · ")[0])).toEqual(["Made 15 Oct, 09:30:41"]);
    expect(screen.getByTestId("visitor-link-stop").getAttribute("aria-label")).toBe("Stop the link made 15 Oct, 09:30:41");
    // Said once: the keyboard is taken to the line, and the polite region does not say it again.
    expect(document.activeElement).toBe(note);
    expect(announced(note.textContent)).toBe(false);
  });

  it("keeps the link on Escape and goes no further, so the sheet it sits in, and a link shown once, stay open", async () => {
    mocks.list.mockResolvedValue([EARLIER]);
    const close = vi.fn();
    render(<VisitorPlanPdfSheet configId={CONFIG_ID} roomName="Grand Hall" onClose={close} />);
    fireEvent.click(await screen.findByTestId("visitor-link-stop"));
    const keep = screen.getByRole("button", { name: "Keep it" });
    expect(document.activeElement).toBe(keep);

    fireEvent.keyDown(keep, { key: "Escape", code: "Escape" });
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(close).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByTestId("visitor-link-stop"));

    // The next Escape is the sheet's own.
    fireEvent.keyDown(screen.getByTestId("visitor-link-stop"), { key: "Escape", code: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("stopping the link just made withdraws it from the screen", async () => {
    mocks.create.mockResolvedValue(MADE);
    mocks.stop.mockResolvedValue(undefined);
    render(<Harness />);
    mocks.list.mockResolvedValue([MADE]);
    fireEvent.click(screen.getByTestId("visitor-link-make"));
    await screen.findByTestId("visitor-link-result");
    await screen.findByTestId("visitor-link-stop");
    stopRow(0);
    await waitFor(() => { expect(screen.queryByTestId("visitor-link-result")).toBeNull(); });
    expect(screen.getByTestId("visitor-link-make").textContent).toBe("Copy a view-only link");
  });

  it("offers to load the list again when it could not be read", async () => {
    mocks.list.mockRejectedValueOnce(new ApiError(0, "offline", "NETWORK_ERROR"));
    render(<Harness />);
    const failed = await screen.findByTestId("visitor-link-list-error");
    mocks.list.mockResolvedValue([EARLIER]);
    fireEvent.click(within(failed).getByRole("button", { name: "Load them again" }));
    expect(await screen.findByTestId("visitor-link-list")).toBeTruthy();
  });

  it("tells two links made in the same minute apart by their seconds, in the row and on its Stop", async () => {
    const at = (id: string, createdAt: string): PlanViewLink => ({ ...EARLIER, id, createdAt });
    mocks.list.mockResolvedValue([
      at("33333333-3333-4333-8333-333333333301", "2026-10-15T09:30:41.200Z"),
      at("33333333-3333-4333-8333-333333333302", "2026-10-15T09:30:07.900Z"),
      at("33333333-3333-4333-8333-333333333303", "2026-10-15T09:29:59.000Z"),
    ]);
    render(<Harness />);
    const rows = within(await screen.findByTestId("visitor-link-list")).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent?.split(" · ")[0])).toEqual([
      "Made 15 Oct, 09:30:41", "Made 15 Oct, 09:30:07", "Made 15 Oct, 09:29",
    ]);
    expect(screen.getAllByTestId("visitor-link-stop").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Stop the link made 15 Oct, 09:30:41", "Stop the link made 15 Oct, 09:30:07", "Stop the link made 15 Oct, 09:29",
    ]);
  });

  it("does nothing for a plan that has not saved yet", () => {
    render(<Harness configId={null} />);
    fireEvent.click(screen.getByTestId("visitor-link-make"));
    expect(mocks.flush).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
  });
});

describe("the last day, in the venue's clock", () => {
  const atHome = process.env["TZ"];
  /** A browser whose own clock is in that zone. Node reads TZ afresh at each change. */
  const browserIn = (zone: string): void => { process.env["TZ"] = zone; };
  afterEach(() => { process.env["TZ"] = atHome; });

  // 00:30 on 5 December in Glasgow is still 4 December in New York.
  const expiresAt = "2026-12-05T00:30:00.000Z";
  const createdAt = "2026-11-05T00:30:00.000Z";
  const link: PlanViewLink = { ...EARLIER, createdAt, expiresAt, timezone: "Europe/London" };

  it("is the day the recipient's page gives, for an organiser in New York", async () => {
    vi.setSystemTime(new Date(createdAt));
    browserIn("America/New_York");
    expect(new Date(expiresAt).getDate()).toBe(4);
    mocks.create.mockResolvedValue({ ...MADE, createdAt, expiresAt, timezone: "Europe/London" });
    mocks.list.mockResolvedValue([link]);
    render(<Harness />);
    const row = within(await screen.findByTestId("visitor-link-list")).getByRole("listitem");
    expect(formatDateInVenueClock(expiresAt, "Europe/London")).toBe("5 December 2026");
    // When it was made stays in the organiser's own clock, as they made it.
    expect(row.textContent).toMatch(/^Made 4 Nov, 19:30 · works until 5 December/u);
    fireEvent.click(screen.getByTestId("visitor-link-make"));
    expect((await screen.findByTestId("visitor-link-until")).textContent).toMatch(/^Works until 5 December, unless/u);
  });

  it("keeps the venue's clock over the change to winter time and into a new year", () => {
    browserIn("America/New_York");
    // Glasgow is an hour ahead of UTC until 25 October 2026 at 01:00 UTC.
    expect(formatLinkUntil("2026-10-24T23:30:00.000Z", "Europe/London", new Date("2026-10-01T12:00:00Z"))).toBe("25 October");
    expect(formatLinkUntil("2026-10-25T23:30:00.000Z", "Europe/London", new Date("2026-10-01T12:00:00Z"))).toBe("25 October");
    // The year is the venue's too: in New York it is still 31 December at both instants.
    expect(formatLinkUntil("2027-01-01T00:30:00.000Z", "Europe/London", new Date("2026-12-02T00:30:00Z"))).toBe("1 January 2027");
    expect(formatLinkUntil("2027-01-30T00:30:00.000Z", "Europe/London", new Date("2027-01-01T00:30:00Z"))).toBe("30 January");
  });

  it("reads an older API's link, which names no clock, on the browser's own, as before", async () => {
    vi.setSystemTime(new Date(createdAt));
    const { timezone: _timezone, ...older } = link;
    mocks.list.mockResolvedValue([older]);
    browserIn("America/New_York");
    render(<Harness />);
    const row = within(await screen.findByTestId("visitor-link-list")).getByRole("listitem");
    expect(row.textContent).toMatch(/^Made 4 Nov, 19:30 · works until 4 December/u);
  });

  it("falls back to UTC, as the recipient's page does, for a clock this browser does not know", () => {
    browserIn("America/New_York");
    expect(formatDateInVenueClock(expiresAt, "Mars/Olympus")).toBe("5 December 2026");
    expect(formatLinkUntil(expiresAt, "Mars/Olympus", new Date(createdAt))).toBe("5 December");
  });
});
