import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastContainer } from "../ToastContainer.js";
import { noticesBelongTo, useToastStore } from "../../../stores/toast-store.js";

// ---------------------------------------------------------------------------
// Release audit, a11y-5. The notifications' live region was created together
// with its first message, which screen readers commonly do not announce, so
// "Venue settings saved" was never heard. And every notification, errors
// included, went after four seconds whatever the reader was doing.
// ---------------------------------------------------------------------------

function region(): HTMLElement {
  return screen.getByRole("status", { name: "Notifications" });
}

function say(message: string, type: "success" | "error" | "info" = "success"): void {
  act(() => { useToastStore.getState().addToast(message, type); });
}

function pass(ms: number): void {
  act(() => { vi.advanceTimersByTime(ms); });
}

beforeEach(() => {
  vi.useFakeTimers();
  useToastStore.getState().releaseToasts();
  useToastStore.setState({ toasts: [] });
  // Somebody is signed in: a notice that names no person is kept for nobody otherwise.
  noticesBelongTo("u1");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ToastContainer", () => {
  it("names which notice each Dismiss takes away, and keeps staying notices until each is dismissed", () => {
    render(<ToastContainer />);
    act(() => {
      useToastStore.getState().addToast("Henderson wedding: the value £15,000 was not saved.", "error", { stay: true });
      useToastStore.getState().addToast("Merchants dinner: the next step \"Send the menus\" did not save. It is as it was.", "error", { stay: true });
    });
    expect(screen.getAllByRole("button", { name: /^Dismiss notification: /u }).map((button) => button.getAttribute("aria-label"))).toEqual([
      "Dismiss notification: Henderson wedding: the value £15,000 was not saved.",
      "Dismiss notification: Merchants dinner: the next step \"Send the menus\" did not save. It is as it was.",
    ]);
    pass(60_000);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification: Henderson wedding: the value £15,000 was not saved." }));
    expect(screen.getAllByRole("alert").map((notice) => notice.textContent)).toEqual([
      "Merchants dinner: the next step \"Send the menus\" did not save. It is as it was.×",
    ]);
  });

  it("names a long notice's Dismiss in a few words, cut at a word with an ellipsis", () => {
    render(<ToastContainer />);
    const long = "Third deal: the next step \"Send the menus, the revised floor plan for the Grand Hall with the top table moved to "
      + "the north wall, and the wine list\" due 9 Oct 2026 was not saved. It was changed elsewhere; open the deal to see what was saved.";
    act(() => { useToastStore.getState().addToast(long, "error", { stay: true }); });
    const name = screen.getByRole("button", { name: /^Dismiss notification: /u }).getAttribute("aria-label") ?? "";
    const said = name.slice("Dismiss notification: ".length);
    expect(said.length).toBeLessThanOrEqual(80);
    expect(said.endsWith("…")).toBe(true);
    expect(said.startsWith("Third deal: the next step \"Send the menus, the revised floor plan")).toBe(true);
    expect(long.startsWith(said.slice(0, -1))).toBe(true);
  });

  it("names each notice from its start, not cut at a full stop inside a deal's name, so notices of different deals are told apart", () => {
    render(<ToastContainer />);
    act(() => {
      useToastStore.getState().addToast("Mr. & Mrs. Henderson wedding: the value £15,000 did not save. It is as it was.", "error", { stay: true });
      useToastStore.getState().addToast("Mr. & Mrs. Lennox dinner: the value £9,500 did not save. It is as it was.", "error", { stay: true });
      useToastStore.getState().addToast("Mr. & Mrs. Henderson wedding: the value £15,000 was not saved. It was changed elsewhere; open the deal to see what was saved.", "error", { stay: true });
    });
    expect(screen.getAllByRole("button", { name: /^Dismiss notification: /u }).map((button) => button.getAttribute("aria-label"))).toEqual([
      "Dismiss notification: Mr. & Mrs. Henderson wedding: the value £15,000 did not save. It is as it was.",
      "Dismiss notification: Mr. & Mrs. Lennox dinner: the value £9,500 did not save. It is as it was.",
      "Dismiss notification: Mr. & Mrs. Henderson wedding: the value £15,000 was not saved. It was changed…",
    ]);
  });

  it("has its live region on the page before any notification, so the first is announced", () => {
    render(<ToastContainer />);
    const before = region();
    expect(before.getAttribute("aria-live")).toBe("polite");
    expect(before.textContent).toBe("");

    say("Venue settings saved");
    // The same element, now holding the message: it was not created with its text.
    expect(region()).toBe(before);
    expect(before.textContent).toContain("Venue settings saved");
  });

  it("keeps the region when the last notification goes", () => {
    render(<ToastContainer />);
    const before = region();
    say("Venue settings saved");
    pass(4000);
    expect(region()).toBe(before);
    expect(before.textContent).toBe("");
  });

  it("keeps a notification while the pointer rests on it, then gives it its full time again", () => {
    render(<ToastContainer />);
    say("The status could not be changed", "error");
    pass(3000);

    fireEvent.mouseEnter(region());
    pass(60_000);
    expect(region().textContent).toContain("could not be changed");

    fireEvent.mouseLeave(region());
    pass(3999);
    expect(region().textContent).toContain("could not be changed");
    pass(1);
    expect(region().textContent).toBe("");
  });

  it("keeps it while the keyboard is inside it, whatever the pointer does", () => {
    render(<ToastContainer />);
    say("The status could not be changed", "error");
    const dismiss = screen.getByRole("button", { name: /^Dismiss notification: /u });

    fireEvent.mouseEnter(region());
    // Really focused: where the keyboard is gets looked up, not remembered.
    act(() => { dismiss.focus(); });
    expect(document.activeElement).toBe(dismiss);
    fireEvent.mouseLeave(region());
    pass(60_000);
    expect(region().textContent).toContain("could not be changed");

    // Focus leaves the notifications altogether.
    act(() => { dismiss.blur(); });
    fireEvent.blur(dismiss, { relatedTarget: document.body });
    pass(4000);
    expect(region().textContent).toBe("");
  });

  it("keeps a notification that arrives while one is being read, and starts its clock when the reader moves on", () => {
    render(<ToastContainer />);
    say("Enquiry declined", "info");
    fireEvent.mouseEnter(region());
    say("Opportunity created. It is in the pipeline.");
    pass(60_000);
    expect(region().textContent).toContain("Opportunity created");

    fireEvent.mouseLeave(region());
    pass(4000);
    expect(region().textContent).toBe("");
  });

  // Review of #378. Focus was remembered in a flag cleared only by a blur, and
  // a dismissed button is removed without a blur ever reaching the region, so
  // one keyboard dismissal left every later notification on screen for good.
  it("lets later notifications go after one is dismissed from the keyboard", () => {
    render(<ToastContainer />);
    say("The status could not be changed", "error");
    const dismiss = screen.getByRole("button", { name: /^Dismiss notification: /u });
    dismiss.focus();
    expect(document.activeElement).toBe(dismiss);
    fireEvent.click(dismiss);
    expect(region().textContent).toBe("");

    say("Venue settings saved");
    pass(4000);
    expect(region().textContent).toBe("");
  });

  it("moves focus to the next notification when a focused one is dismissed, and back where it came from after the last", () => {
    render(<><button type="button">Save settings</button><ToastContainer /></>);
    const origin = screen.getByRole("button", { name: "Save settings" });
    origin.focus();
    say("Venue settings saved");
    say("Opportunity created. It is in the pipeline.");
    const [first, second] = screen.getAllByRole("button", { name: /^Dismiss notification: /u });
    if (first === undefined || second === undefined) throw new Error("Two notifications were expected");

    // Tab from the page into the notifications.
    fireEvent.focus(first, { relatedTarget: origin });
    first.focus();
    fireEvent.click(first);
    expect(document.activeElement).toBe(second);
    // Still being read: it stays.
    pass(60_000);
    expect(region().textContent).toContain("Opportunity created");

    fireEvent.click(second);
    expect(region().textContent).toBe("");
    expect(document.activeElement).toBe(origin);
  });

  it("does not hold the clock for a pointer that was over a notification now gone", () => {
    render(<ToastContainer />);
    say("Enquiry declined", "info");
    fireEvent.mouseEnter(region());
    fireEvent.click(screen.getByRole("button", { name: /^Dismiss notification: /u }));
    // No mouseleave arrives until the pointer next moves; the stack is empty.
    say("Venue settings saved");
    pass(4000);
    expect(region().textContent).toBe("");
  });

  it("announces each notification as it arrives, not the whole stack again", () => {
    render(<ToastContainer />);
    expect(region().getAttribute("aria-atomic")).toBe("false");
  });

  it("still lets a notification be dismissed by hand, and still marks an error as an alert", () => {
    render(<ToastContainer />);
    say("The status could not be changed", "error");
    expect(screen.getByRole("alert").textContent).toContain("could not be changed");
    fireEvent.click(screen.getByRole("button", { name: /^Dismiss notification: /u }));
    expect(region().textContent).toBe("");
  });
});
