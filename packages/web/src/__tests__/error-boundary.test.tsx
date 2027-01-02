import { describe, it, expect, vi, afterEach, beforeEach, type MockInstance } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import type { ErrorInfo } from "react";
import { ApiError } from "../api/client.js";
import { AppErrorBoundary, classifyError } from "../error-boundary.js";

const captureBoundaryErrorMock = vi.hoisted(() =>
  vi.fn<(error: Error, info: ErrorInfo) => Promise<void>>(() => Promise.resolve()),
);

vi.mock("../observability/sentry.js", () => ({
  captureBoundaryError: captureBoundaryErrorMock,
}));

// ---------------------------------------------------------------------------
// classifyError — pure function, fully tested in isolation
// ---------------------------------------------------------------------------

/** What the app's own client throws for a request that got no answer. */
function noAnswer(): ApiError {
  return new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
}

describe("classifyError", () => {
  it("classifies a fetch TypeError as network", () => {
    const err = new TypeError("Failed to fetch");
    expect(classifyError(err)).toBe("network");
  });

  it("classifies a TypeError mentioning network as network", () => {
    const err = new TypeError("network request failed");
    expect(classifyError(err)).toBe("network");
  });

  it("classifies a generic Error mentioning NetworkError as network", () => {
    const err = new Error("NetworkError when attempting to fetch resource");
    expect(classifyError(err)).toBe("network");
  });

  it("classifies a plain runtime Error as render", () => {
    const err = new Error("Cannot read properties of undefined");
    expect(classifyError(err)).toBe("render");
  });

  it("classifies a TypeError unrelated to network as render", () => {
    const err = new TypeError("foo is not a function");
    expect(classifyError(err)).toBe("render");
  });

  it("classifies null as render", () => {
    expect(classifyError(null)).toBe("render");
  });

  it("classifies a request that got no answer as network", () => {
    expect(classifyError(noAnswer())).toBe("network");
  });

  it("classifies an answer of the server as render, whatever it says", () => {
    expect(classifyError(new ApiError(500, "Internal server error.", "INTERNAL_ERROR"))).toBe("render");
    expect(classifyError(new ApiError(503, "NetworkError between two of our servers", "UNAVAILABLE"))).toBe("render");
    expect(classifyError(new ApiError(404, "This plan is not here.", "NOT_FOUND"))).toBe("render");
  });

  it("classifies an answer that came and could not be read as render, though its status is 0 as well", () => {
    expect(classifyError(new ApiError(0, "The answer could not be read.", "RESPONSE_VALIDATION_ERROR"))).toBe("render");
  });

  it("needs both the client's name and its code to call an error the network", () => {
    expect(classifyError(Object.assign(new Error("The hall could not be drawn"), { code: "NETWORK_ERROR" }))).toBe("render");
    expect(classifyError(Object.assign(new Error("The hall could not be drawn"), { name: "ApiError", status: 0 }))).toBe("render");
  });
});

// ---------------------------------------------------------------------------
// AppErrorBoundary — render-time integration
//
// React logs caught errors to console.error during a boundary catch. We
// silence that noise so the test output stays clean; the boundary still
// runs its own console.error, which we also silence here.
// ---------------------------------------------------------------------------

class Thrower extends Component<{ readonly error: Error; readonly children?: ReactNode }> {
  override render(): ReactNode {
    throw this.props.error;
  }
}

describe("AppErrorBoundary", () => {
  let consoleSpy: MockInstance<(...data: unknown[]) => void>;

  beforeEach(() => {
    captureBoundaryErrorMock.mockClear();
    consoleSpy = vi.spyOn(console, "error").mockImplementation(() => { /* silence */ });
  });

  afterEach(() => {
    consoleSpy.mockRestore();
    cleanup();
  });

  it("shows the network heading + 'Try again' CTA when a fetch error escapes a child", () => {
    const { getByText, getByTestId } = render(
      <AppErrorBoundary>
        <Thrower error={new TypeError("Failed to fetch")} />
      </AppErrorBoundary>,
    );
    expect(getByTestId("error-boundary-network")).toBeDefined();
    expect(getByText("Couldn't reach the server")).toBeDefined();
    expect(getByText("Check your internet connection, then try again.")).toBeDefined();
    expect(getByText("Try again")).toBeDefined();
  });

  it("shows the connection's words when a request that got no answer reaches a page", () => {
    const { getByText, getByTestId } = render(
      <AppErrorBoundary>
        <Thrower error={noAnswer()} />
      </AppErrorBoundary>,
    );
    expect(getByTestId("error-boundary-network")).toBeDefined();
    expect(getByText("Couldn't reach the server")).toBeDefined();
    expect(getByText("Check your internet connection, then try again.")).toBeDefined();
    expect(getByText("Try again")).toBeDefined();
  });

  it("shows plain words and 'Reload Page' for a fault, and never the error's own", () => {
    const { getByText, getByTestId } = render(
      <AppErrorBoundary>
        <Thrower error={new Error("scene graph corrupted")} />
      </AppErrorBoundary>,
    );
    expect(getByTestId("error-boundary-render")).toBeDefined();
    expect(getByText("Something went wrong")).toBeDefined();
    expect(getByText(
      "This page stopped because of a fault on our side. Reload it to carry on. Anything you had not saved may need entering again.",
    )).toBeDefined();
    expect(getByText("Reload Page")).toBeDefined();
    // Attributes too: a title would show it as well.
    expect(document.body.innerHTML).not.toContain("scene graph corrupted");
  });

  it("reports caught render errors to the observability layer", () => {
    const error = new Error("scene graph corrupted");
    render(
      <AppErrorBoundary>
        <Thrower error={error} />
      </AppErrorBoundary>,
    );

    const firstCall = captureBoundaryErrorMock.mock.calls.at(0);
    expect(firstCall).toBeDefined();
    if (firstCall === undefined) throw new Error("Expected observability capture call");
    expect(firstCall[0]).toBe(error);
    expect(firstCall[1].componentStack).toContain("Thrower");
  });

  it("renders children when no error has occurred", () => {
    const { getByText } = render(
      <AppErrorBoundary>
        <div>safe content</div>
      </AppErrorBoundary>,
    );
    expect(getByText("safe content")).toBeDefined();
  });
});

describe("the recovery screen as a page", () => {
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => { /* silence */ }); });
  afterEach(() => { vi.restoreAllMocks(); cleanup(); });

  // It stands in for the whole page, so it carries the page's one main
  // landmark: a screen reader's "go to main" lands on what went wrong.
  it("is the page's main landmark, holding the alert and its heading", () => {
    const { getByRole } = render(
      <AppErrorBoundary>
        <Thrower error={new Error("scene graph corrupted")} />
      </AppErrorBoundary>,
    );
    const main = getByRole("main");
    expect(main.contains(getByRole("alert"))).toBe(true);
    expect(main.contains(getByRole("heading", { level: 1, name: "Something went wrong" }))).toBe(true);
  });
});
