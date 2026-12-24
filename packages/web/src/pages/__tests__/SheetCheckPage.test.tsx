import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { SheetPaperCheckResult } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { checkSheetPaper } from "../../api/sheet-paper-check.js";
import { SheetCheckPage, describeSheetCheck } from "../SheetCheckPage.js";

vi.mock("../../api/sheet-paper-check.js", () => ({ checkSheetPaper: vi.fn() }));

const SNAPSHOT = "5b8f2c1e-3d4a-4f6b-9c7d-1e2f3a4b5c6d";
const CONFIG = "9a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const ISSUED = `/sheet-check?s=${SNAPSHOT}&v=7&h=0123456789abcdef&p=2026-10-17T06:02`;
const DRAFT = `/sheet-check?c=${CONFIG}&p=2026-10-17T06:02`;

function mount(entry: string): void {
  render(<MemoryRouter initialEntries={[entry]}>
    <Routes><Route path="/sheet-check" element={<SheetCheckPage />} /></Routes>
  </MemoryRouter>);
}

function answer(result: SheetPaperCheckResult): void {
  vi.mocked(checkSheetPaper).mockResolvedValue(result);
}

beforeEach(() => { vi.mocked(checkSheetPaper).mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("SheetCheckPage answers one question", () => {
  it("shows the shared activity while checking, then says the copy is current", async () => {
    let resolve: (result: SheetPaperCheckResult) => void = () => undefined;
    vi.mocked(checkSheetPaper).mockReturnValue(new Promise((done) => { resolve = done; }));
    mount(ISSUED);
    expect(screen.getByText("Checking this copy…")).toBeTruthy();
    expect(document.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(screen.getByText("Hallkeeper sheet check").closest("article")?.querySelector("[aria-busy='true']")).not.toBeNull();
    await act(async () => { resolve({ state: "current", version: 7 }); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "This is the current sheet." })).toBeTruthy();
    expect(screen.getByText("v7")).toBeTruthy();
    expect(screen.getByText("Your copy is v7, printed 17 Oct 06:02.")).toBeTruthy();
    expect(document.querySelector("[data-activity-indicator]")).toBeNull();
    expect(document.querySelector("article")?.getAttribute("data-tone")).toBe("current");
    // Only the link's identifiers go to the server; the printed time stays on the page.
    expect(checkSheetPaper).toHaveBeenCalledWith({ s: SNAPSHOT, v: 7, h: "0123456789abcdef" }, expect.any(AbortSignal));
  });

  it("tells a superseded copy which version to ask for, in words as well as colour", async () => {
    answer({ state: "superseded", currentVersion: 9 });
    mount(ISSUED);
    expect(await screen.findByRole("heading", { name: "Superseded." })).toBeTruthy();
    expect(screen.getByText("Ask the duty manager for v9 before setting up.")).toBeTruthy();
    expect(screen.getByText("v9")).toBeTruthy();
    expect(screen.getByText("The version to use")).toBeTruthy();
  });

  it("tells a draft printout that an approved version replaced it", async () => {
    answer({ state: "superseded", currentVersion: 3 });
    mount(DRAFT);
    expect(await screen.findByRole("heading", { name: "Not the approved sheet." })).toBeTruthy();
    expect(screen.getByText("This copy was printed before approval. Ask the duty manager for v3.")).toBeTruthy();
    expect(screen.getByText("Your copy is a draft, printed 17 Oct 06:02.")).toBeTruthy();
    expect(checkSheetPaper).toHaveBeenCalledWith({ c: CONFIG }, expect.any(AbortSignal));
  });

  it("gives every refusal a next step", () => {
    const issued = { kind: "issued" as const, version: 7, printed: null };
    const draft = { kind: "working" as const, version: null, printed: null };
    const results: [SheetPaperCheckResult, typeof issued | typeof draft][] = [
      [{ state: "superseded", currentVersion: 9 }, issued],
      [{ state: "not_approved" }, issued],
      [{ state: "not_approved" }, draft],
      [{ state: "retired" }, issued],
      [{ state: "unknown" }, issued],
    ];
    for (const [result, claim] of results) {
      expect(describeSheetCheck(result, claim).lede).toMatch(/Ask the duty manager/u);
    }
    expect(describeSheetCheck({ state: "not_approved" }, issued).headline).toBe("Being revised.");
    expect(describeSheetCheck({ state: "not_approved" }, draft).headline).toBe("Not approved yet.");
    expect(describeSheetCheck({ state: "retired" }, issued).headline).toBe("No longer in use.");
    expect(describeSheetCheck({ state: "unknown" }, issued).headline).toBe("Can't confirm this copy.");
  });

  it("uses no system words in anything it can say", () => {
    const claim = { kind: "issued" as const, version: 7, printed: null };
    const all: SheetPaperCheckResult[] = [
      { state: "current", version: 7 }, { state: "superseded", currentVersion: 9 },
      { state: "not_approved" }, { state: "retired" }, { state: "unknown" },
    ];
    for (const result of all) {
      const { headline, lede } = describeSheetCheck(result, claim);
      expect(`${headline} ${lede}`).not.toMatch(/\b(?:hash|snapshot|token|handoff|config(?:uration)?|fingerprint)\b/iu);
    }
  });
});

describe("SheetCheckPage left open", () => {
  const CURRENT = "This is the current sheet.";
  let shown = "visible";

  beforeEach(() => {
    shown = "visible";
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(Date.parse("2026-10-17T09:40:00.000Z"));
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => shown === "visible" ? "visible" : "hidden");
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  async function putAwayFor(ms: number): Promise<void> {
    shown = "hidden";
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await Promise.resolve(); });
    const asked = vi.mocked(checkSheetPaper).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    // No call is made from a pocket, however long it stays there.
    expect(checkSheetPaper).toHaveBeenCalledTimes(asked);
    shown = "visible";
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await Promise.resolve(); });
  }

  it("asks again when the phone comes out of a pocket, and says when it asked", async () => {
    vi.mocked(checkSheetPaper).mockResolvedValueOnce({ state: "current", version: 7 }).mockResolvedValueOnce({ state: "superseded", currentVersion: 8 });
    mount(ISSUED);
    expect(await screen.findByRole("heading", { name: CURRENT })).toBeTruthy();
    const checkedAt = (): string => screen.getByText(/Checked at/u).textContent ?? "";
    const first = checkedAt();
    expect(first).toMatch(/^Checked at \d\d:40\. This check says only/u);

    // Version 8 is issued while the phone is away.
    await putAwayFor(9 * 60_000);
    expect(await screen.findByRole("heading", { name: "Superseded." })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: CURRENT })).toBeNull();
    expect(checkSheetPaper).toHaveBeenCalledTimes(2);
    expect(checkedAt()).toMatch(/^Checked at \d\d:49\. /u);
  });

  it("does not ask again for a glance away", async () => {
    answer({ state: "current", version: 7 });
    mount(ISSUED);
    expect(await screen.findByRole("heading", { name: CURRENT })).toBeTruthy();
    await putAwayFor(5_000);
    expect(checkSheetPaper).toHaveBeenCalledTimes(1);
  });

  it("asks now and then while it stays in view, without a word until the answer changes", async () => {
    vi.mocked(checkSheetPaper).mockResolvedValueOnce({ state: "current", version: 7 });
    mount(ISSUED);
    expect(await screen.findByRole("heading", { name: CURRENT })).toBeTruthy();
    let resolve: (result: SheetPaperCheckResult) => void = () => undefined;
    vi.mocked(checkSheetPaper).mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000); });
    expect(checkSheetPaper).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: CURRENT })).toBeTruthy();
    expect(screen.queryByText("Checking this copy…")).toBeNull();
    await act(async () => { resolve({ state: "superseded", currentVersion: 8 }); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "Superseded." })).toBeTruthy();
  });

  it("stops saying the copy is current when it can no longer ask", async () => {
    vi.mocked(checkSheetPaper).mockResolvedValueOnce({ state: "current", version: 7 })
      .mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    mount(ISSUED);
    expect(await screen.findByRole("heading", { name: CURRENT })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000); });
    expect(await screen.findByRole("heading", { name: "Can't check: no signal." })).toBeTruthy();
    expect(screen.queryByText(/Checked at/u)).toBeNull();
  });

  it("stops saying the copy is current when a later ask is never answered", async () => {
    vi.mocked(checkSheetPaper).mockResolvedValueOnce({ state: "current", version: 7 }).mockReturnValue(new Promise(() => undefined));
    mount(ISSUED);
    expect(await screen.findByRole("heading", { name: CURRENT })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000); });
    expect(screen.getByRole("heading", { name: CURRENT })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000); });
    expect(await screen.findByText("Checking this copy…")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: CURRENT })).toBeNull();
  });
});

describe("SheetCheckPage without signal", () => {
  it("says it cannot check, repeats the paper's own version, and asks again when signal returns", async () => {
    vi.mocked(checkSheetPaper)
      .mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockResolvedValueOnce({ state: "current", version: 7 });
    mount(ISSUED);
    expect(await screen.findByRole("heading", { name: "Can't check: no signal." })).toBeTruthy();
    expect(screen.getByText("Your copy is v7, printed 17 Oct 06:02.")).toBeTruthy();
    await act(async () => { window.dispatchEvent(new Event("online")); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "This is the current sheet." })).toBeTruthy();
    expect(checkSheetPaper).toHaveBeenCalledTimes(2);
  });

  it("hears the signal return from the moment it says there is none, even when a slow frame delays React's effects", async () => {
    // T-736. React's scheduler hands the event loop back once a task has run 5 ms. On a loaded
    // runner that can fall between committing "no signal" and running the effects, so the page
    // must already be listening by then. This clock reads 6 ms later at every call, so the
    // scheduler yields at that point every time instead of now and then.
    const realNow = performance.now.bind(performance);
    let skew = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => { skew += 6; return realNow() + skew; });
    // The signal returns at the first moment anything outside React can see "no signal".
    let signalled = false;
    const observer = new MutationObserver(() => {
      if (signalled || document.querySelector("h1")?.textContent !== "Can't check: no signal.") return;
      signalled = true;
      window.dispatchEvent(new Event("online"));
    });
    vi.mocked(checkSheetPaper)
      .mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockResolvedValueOnce({ state: "current", version: 7 });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    try {
      mount(ISSUED);
      expect(await screen.findByRole("heading", { name: "This is the current sheet." })).toBeTruthy();
    } finally {
      observer.disconnect();
      clock.mockRestore();
    }
    expect(signalled).toBe(true);
    expect(checkSheetPaper).toHaveBeenCalledTimes(2);
  });

  it("asks once per returning signal, never in a loop while the network still fails", async () => {
    const offline = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
    vi.mocked(checkSheetPaper).mockRejectedValue(offline);
    mount(ISSUED);
    expect(await screen.findByRole("heading", { name: "Can't check: no signal." })).toBeTruthy();
    await act(async () => { window.dispatchEvent(new Event("online")); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "Can't check: no signal." })).toBeTruthy();
    await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
    expect(checkSheetPaper).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("offers Try again when the check fails for another reason", async () => {
    vi.mocked(checkSheetPaper)
      .mockRejectedValueOnce(new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED"))
      .mockResolvedValueOnce({ state: "unknown" });
    mount(ISSUED);
    expect(await screen.findByRole("heading", { name: "Can't check right now." })).toBeTruthy();
    expect(screen.getByText("Try again in a minute, or ask the duty manager.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Can't confirm this copy." })).toBeTruthy();
  });

  it("installs the offline answer, scoped to the check page only", async () => {
    const register = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { onLine: true, serviceWorker: { register } });
    answer({ state: "current", version: 7 });
    mount(ISSUED);
    await waitFor(() => { expect(register).toHaveBeenCalledWith("/sheet-check-sw.js", { scope: "/sheet-check" }); });
  });
});

describe("SheetCheckPage with a link that is not a sheet check", () => {
  it("says so and points to the printed code, without asking the server", () => {
    mount("/sheet-check?s=not-a-snapshot&v=7");
    expect(screen.getByRole("heading", { name: "This link is not a sheet check." })).toBeTruthy();
    expect(screen.getByText("Scan the code at the foot of a printed hallkeeper sheet, or ask the duty manager.")).toBeTruthy();
    expect(checkSheetPaper).not.toHaveBeenCalled();
  });
});
