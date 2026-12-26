import type { ReactElement } from "react";
import { ActivityStatus } from "../shared/Activity.js";
import { useLongWait } from "../shared/PageOpening.js";
import "./SignInPlace.css";

/** Signed in, and the new planner is being loaded. The link is for when that load comes to nothing, or was stopped. */
export function OpeningThePlanner({ address }: { readonly address: string }): ReactElement {
  const long = useLongWait();
  return (
    <div className="sign-in-wait">
      <div className="sign-in-wait__words"><ActivityStatus>{long ? "This is taking longer than usual." : "Opening the planner…"}</ActivityStatus></div>
      <a className="vv-button primary" href={address}>Open the planner</a>
    </div>
  );
}
