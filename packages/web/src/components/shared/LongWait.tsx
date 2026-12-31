import type { ReactElement } from "react";
import { ActivityIndicator, ActivityStatus } from "./Activity.js";
import { loadWhole, useSignInWait } from "./PageOpening.js";
import "./LongWait.css";

// ---------------------------------------------------------------------------
// A wait for something that this page cannot give up by itself: who is signed
// in. The sign-in service's own script asks for that, and nobody gives up a
// question of its that is never answered (components/auth/SignInPlace.tsx).
// After a long wait the page says so and offers to begin again. Not inside the
// planner: to begin again there could cost somebody their work.
// ---------------------------------------------------------------------------

/** On a page that says more than this: "Checking your account…" */
export function LongWaitStatus({ children, variant, className = "" }: {
  readonly children: string;
  readonly variant?: "inline" | "panel";
  readonly className?: string;
}): ReactElement {
  const long = useSignInWait();
  return (
    <div className={`vv-long-wait ${className}`.trim()}>
      <ActivityStatus variant={variant}>{long ? "This is taking longer than usual." : children}</ActivityStatus>
      {long && <button type="button" className="vv-button" onClick={loadWhole}>Try again</button>}
    </div>
  );
}

/** On a page that says nothing else yet: "Checking access…" */
export function LongWaitPanel({ children }: { readonly children: string }): ReactElement {
  const long = useSignInWait();
  return (
    <section className="vv-state-panel">
      <div className="vv-long-wait__words" role="status" aria-live="polite">
        <ActivityIndicator size={48} />
        <h1>{children}</h1>
        {long && <p>This is taking longer than usual.</p>}
      </div>
      {long && (
        <div className="vv-state-actions">
          <button type="button" className="vv-button primary" onClick={loadWhole}>Try again</button>
        </div>
      )}
    </section>
  );
}
