import type { ReactElement } from "react";
import { ActivityStatus } from "../shared/Activity.js";

/** Signed in, and the new planner is being loaded. The link is for when that load comes to nothing, or was stopped. */
export function OpeningThePlanner({ address }: { readonly address: string }): ReactElement {
  return (
    <div className="auth-page__loading">
      <ActivityStatus>Opening the planner…</ActivityStatus>
      <p><a href={address}>Open the planner</a></p>
    </div>
  );
}
