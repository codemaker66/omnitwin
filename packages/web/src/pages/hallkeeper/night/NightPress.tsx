import type { ReactElement } from "react";
import { ActivityIndicator } from "../../../components/shared/Activity.js";
import type { Presses } from "./use-presses.js";

/** One press of the night's panel, and why it did not go, where it did not. */
export function NightPress({ presses, at, label, name, kind, focus, problem, onPress }: {
  readonly presses: Presses;
  /** The key it is pressed under. */
  readonly at: string;
  readonly label: string;
  /** Its full name, where the label alone does not say what it is about. */
  readonly name?: string;
  /** The night's one great press. */
  readonly kind?: "close";
  readonly focus?: string;
  /** Fuller words for what went wrong, where the page has them; empty where they stand elsewhere. */
  readonly problem?: string;
  readonly onPress: () => void;
}): ReactElement {
  const busy = presses.busy.has(at);
  const failed = presses.problems.get(at);
  return (
    <>
      <button type="button" className={`night-button${kind === "close" ? " is-close" : ""}`} data-focus={focus} aria-label={name} aria-busy={busy} aria-disabled={busy} onClick={onPress}>
        {busy && <ActivityIndicator size={14} />}
        {label}
      </button>
      <p className="night-problem" role="status">{failed === undefined ? "" : problem ?? failed}</p>
    </>
  );
}
