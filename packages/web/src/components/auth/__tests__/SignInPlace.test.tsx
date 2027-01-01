import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ClerkProvider } from "@clerk/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LongWaitStatus } from "../../shared/LongWait.js";
import { LoginPage } from "../../../pages/LoginPage.js";
import { OAuthConsentPage } from "../../../pages/OAuthConsentPage.js";
import { RegisterPage } from "../../../pages/RegisterPage.js";

// ---------------------------------------------------------------------------
// The sign-in service's own script asks who is here and how its form is set,
// and gives neither question up; the form then needs code of its own. On a line
// that had gone dead the page said "Loading secure sign-in.", or nothing at
// all, for as long as somebody stayed (T-1096). The library that starts the
// script is the real one here: only the script is played. The times stand in
// figures.
// ---------------------------------------------------------------------------

const KEY = `pk_test_${btoa("clerk.silent.test$")}`;
const LONG = "This is taking longer than usual.";

/** The script that the sign-in service sends: it starts, or fails, when the case says so. */
function playedScript() {
  let settle: { readonly start: () => void; readonly fail: (error: Error) => void } | undefined;
  const started = new Promise<void>((start, fail) => { settle = { start, fail }; });
  // As the service's own: the form's place is laid down empty, and drawn in later.
  const root = document.createElement("div");
  root.className = "cl-rootBox";
  const lay = (place: HTMLElement): void => { place.append(root); };
  const service = {
    loaded: false,
    load: () => started,
    addListener: () => () => undefined,
    __internal_lastEmittedResources: { client: {}, session: null, user: null, organization: null },
    mountSignIn: lay, unmountSignIn: () => undefined,
    mountSignUp: lay, unmountSignUp: () => undefined,
  };
  return {
    service,
    start: (): void => { service.loaded = true; settle?.start(); },
    fail: (): void => { settle?.fail(new Error("The sign-in service did not answer")); },
    laid: (): boolean => root.isConnected,
    draw: (): void => { root.append(Object.assign(document.createElement("p"), { textContent: "The form" })); },
  };
}

const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** Opens a page, or none yet, under the service; gives back a way to move on to another. */
function show(page: ReactElement | null, script: ReturnType<typeof playedScript>): (next: ReactElement) => void {
  const site = (here: ReactElement | null): ReactElement => (
    <MemoryRouter><ClerkProvider publishableKey={KEY} Clerk={script.service as never}>{here}</ClerkProvider></MemoryRouter>
  );
  const { rerender } = render(site(page));
  return (next) => { rerender(site(next)); };
}

/** Presses the one button there is, which loads the page whole, past the browser's own store. */
function beginAgain(): void {
  const reload = vi.spyOn(window.location, "reload").mockImplementation(() => undefined);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(reload).toHaveBeenCalledExactlyOnceWith(true);
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe.each([
  { name: "the sign-in page", page: <LoginPage />, waits: "Loading secure sign-in.", fails: "Secure sign-in is unavailable." },
  { name: "the account page", page: <RegisterPage />, waits: "Loading secure account creation.", fails: "Secure account creation is unavailable." },
])("$name", ({ page, waits, fails }) => {
  it("says after 25 seconds that it takes long and offers to begin again, until the form itself is drawn", async () => {
    const script = playedScript();
    show(page, script);
    await pass(24_999);
    expect(screen.getByRole("status").textContent).toBe(waits);
    expect(screen.queryByRole("button")).toBeNull();
    await pass(1);
    expect(screen.getByRole("status").textContent).toBe(LONG);
    beginAgain();

    // Started, with the form's place laid: there is still nothing in it.
    script.start();
    await pass(0);
    expect(script.laid()).toBe(true);
    expect(screen.getByRole("status").textContent).toBe(LONG);

    script.draw();
    await pass(0);
    expect(screen.getByText("The form")).toBeDefined();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps its one button when the service then says that it cannot start", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const script = playedScript();
    show(page, script);
    await pass(25_000);
    const button = screen.getByRole("button", { name: "Try again" });
    button.focus();
    script.fail();
    await pass(0);
    expect(screen.getByRole("alert").textContent).toBe(fails);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button")).toBe(button);
    expect(document.activeElement).toBe(button);
  });

  it("offers to begin again as soon as the service says that it cannot start", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const script = playedScript();
    show(page, script);
    script.fail();
    await pass(0);
    expect(screen.getByRole("alert").textContent).toBe(fails);
    beginAgain();
  });
});

// The page that somebody is led to once they have signed in has only begun to wait: after they typed their name and password for
// longer than a wait may last, and after a long wait for a form that their browser then filled in at once.
it.each([
  { waited: 2_000, stood: 40_000 },
  { waited: 20_000, stood: 2_000 },
])("counts neither $waited ms of waiting for the form nor the $stood ms that it stood on the page towards the next wait", async ({ waited, stood }) => {
  const script = playedScript();
  const goTo = show(<LoginPage />, script);
  await pass(waited);
  script.start();
  await pass(0);
  script.draw();
  await pass(stood);
  goTo(<LongWaitStatus>Opening your workspace…</LongWaitStatus>);
  await pass(24_999);
  expect(screen.getByRole("status").textContent).toBe("Opening your workspace…");
  expect(screen.queryByRole("button")).toBeNull();
  await pass(1);
  expect(screen.getByRole("status").textContent).toBe(LONG);
});

describe("the consent page", () => {
  it("waits in the same way, and gives its place to the words for somebody who is not signed in", async () => {
    const script = playedScript();
    show(<OAuthConsentPage />, script);
    await pass(24_999);
    expect(screen.getByRole("status").textContent).toBe("Loading secure consent.");
    await pass(1);
    expect(screen.getByRole("status").textContent).toBe(LONG);
    beginAgain();

    script.start();
    await pass(0);
    expect(screen.getByText("Sign in required.")).toBeDefined();
    expect(screen.queryByText(LONG)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows nothing of the wait to somebody who comes once the service has started", async () => {
    const script = playedScript();
    const goTo = show(null, script);
    script.start();
    await pass(0);
    goTo(<OAuthConsentPage />);
    expect(screen.getByText("Sign in required.")).toBeDefined();
    expect(screen.queryByText("Loading secure consent.")).toBeNull();
  });

  it("offers to begin again as soon as the service says that it cannot start", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const script = playedScript();
    show(<OAuthConsentPage />, script);
    script.fail();
    await pass(0);
    expect(screen.getByRole("alert").textContent)
      .toBe("Consent screen unavailable. Try again, or return to the requesting application.");
    beginAgain();
  });
});
