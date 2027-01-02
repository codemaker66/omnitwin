import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { captureBoundaryError } from "./observability/sentry.js";

// ---------------------------------------------------------------------------
// AppErrorBoundary — top-level recovery UI
//
// Two kinds of error get different words because they have different remedies:
//   - network: a request that got no answer, either as the browser says it (a
//     TypeError about "fetch" or "network", or "NetworkError" in the message)
//     or as the app's own client does (an ApiError with the code
//     NETWORK_ERROR) → "Try again", after a look at the connection, without
//     which a reload won't help
//   - render: anything else thrown during React render, every other ApiError
//     included → "Reload Page", because a remount is the most reliable recovery
//
// The words are for the person reading, and are the same for every fault. The
// error itself goes whole to the error reports (and to the console in
// development), never to the screen.
//
// classifyError is exported and pure so the heuristic is testable without
// rendering React.
// ---------------------------------------------------------------------------

export type AppErrorKind = "network" | "render";

export function classifyError(error: Error | null): AppErrorKind {
  if (error === null) return "render";
  // The app's client (api/client.ts) throws an ApiError with this code for a
  // request that got no answer. No other one is known to be a lost connection,
  // whatever its message says about a network: a server answered, or took too
  // long, or sent what the app could not read (the last two have status 0 as
  // well). It is known by its name and code, not by its class: this file belongs
  // to the first download of the site, which must not grow by the client.
  if (error.name === "ApiError") {
    return "code" in error && error.code === "NETWORK_ERROR" ? "network" : "render";
  }
  // Browsers throw TypeError("Failed to fetch") for network failures from
  // fetch(). Some polyfills throw with "NetworkError" in the message.
  const msg = error.message.toLowerCase();
  if (error.name === "TypeError" && (msg.includes("fetch") || msg.includes("network"))) {
    return "network";
  }
  if (msg.includes("networkerror")) return "network";
  return "render";
}

interface ErrorBoundaryState {
  readonly hasError: boolean;
  readonly error: Error | null;
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    void captureBoundaryError(error, info);

    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.error("VenViewer uncaught error:", error, info.componentStack);
    }
  }

  override render(): ReactNode {
    if (this.state.hasError) return <RecoveryScreen error={this.state.error} />;
    return this.props.children;
  }
}

/** The recovery screen, shared with the route error boundary
 *  (route-error-boundary.tsx) so every failure reads the same. `kind` is how
 *  it reads when the caller knows more than the error's own words do (a page
 *  whose code would not load for want of a network). The error decides the
 *  kind and nothing else: no word of it is drawn, as it is the program's own
 *  and may hold what was never meant for a screen. */
export function RecoveryScreen({ error, kind = classifyError(error) }: {
  readonly error: Error | null;
  readonly kind?: AppErrorKind;
}): ReactNode {
  const heading = kind === "network" ? "Couldn't reach the server" : "Something went wrong";
  const body = kind === "network"
    ? "Check your internet connection, then try again."
    : "This page stopped because of a fault on our side. Reload it to carry on. Anything you had not saved may need entering again.";
  const cta = kind === "network" ? "Try again" : "Reload Page";
  // It stands in for the whole page, so it is the page's main landmark.
  return (
    <main>
    <div
      role="alert"
      data-testid={`error-boundary-${kind}`}
      style={{
        minHeight: "100vh", display: "flex", flexDirection: "column",
        alignItems: "center", justifyContent: "center", gap: 16, padding: "0 24px",
        fontFamily: "'Inter', system-ui, sans-serif", color: "#333", background: "#f5f5f0",
      }}
    >
      <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>{heading}</h1>
      <p style={{ fontSize: 14, color: "#666", maxWidth: 400, textAlign: "center" }}>
        {body}
      </p>
      <button
        type="button"
        onClick={() => { window.location.reload(); }}
        style={{
          padding: "10px 24px", fontSize: 14, fontWeight: 600,
          background: "#1a1a2e", color: "#fff", border: "none",
          borderRadius: 8, cursor: "pointer",
        }}
      >
        {cta}
      </button>
    </div>
    </main>
  );
}
