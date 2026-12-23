import { useId, type ReactElement } from "react";
import type { BothChanged } from "./rota-unsaved.js";

// ---------------------------------------------------------------------------
// The same thing changed by two people: what is recorded now beside what this
// person has typed, both whole. Said as soon as it is known, and nothing of
// either is chosen for them.
// ---------------------------------------------------------------------------

export function AlsoChanged({ by, changes }: {
  /** Who made the change on record, where it is recorded. */
  readonly by: string | null;
  readonly changes: readonly BothChanged[];
}): ReactElement {
  const id = useId();
  return (
    <div role="status">
      {changes.length > 0 && (
        <section className="rota-both" aria-labelledby={id}>
          <h3 id={id}>{by ?? "Someone"} changed this too</h3>
          <p className="rota-field__hint">If you save, yours takes the place of what is recorded.</p>
          <dl>
            {changes.map((change) => (
              <div key={change.label}>
                <dt>{change.label}</dt>
                <dd><span>Recorded now:</span> {change.recorded}</dd>
                <dd><span>Yours:</span> {change.mine}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}
