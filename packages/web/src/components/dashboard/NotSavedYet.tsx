import type { ReactElement } from "react";

// ---------------------------------------------------------------------------
// What a person has typed on a desk and not saved, each with its way back.
// For the ivory sheet's own region that says what is new (role="status"), so
// that a line appearing here is read out.
// ---------------------------------------------------------------------------

export interface NotSaved {
  readonly key: string;
  readonly title: string;
  readonly opening?: boolean;
  /** Opens it again; null when what it was about is no longer there. */
  readonly onOpen: (() => void) | null;
  /** What became of it, when it cannot be opened: "has been retired". */
  readonly gone?: string;
  readonly onLetGo?: () => void;
}

/** The classes of the sheet it stands on. */
const LOOKS = {
  sheet: { notice: "enq-notice", link: "enq-link" },
  stock: { notice: "inventory-notice inventory-kept", link: "inventory-kept-link" },
  clients: { notice: "onboarding-kept", link: "onboarding-kept-link" },
} as const;

export function NotSavedYet({ intro, items, on = "sheet" }: {
  readonly intro: string; readonly items: readonly NotSaved[]; readonly on?: keyof typeof LOOKS;
}): ReactElement | null {
  if (items.length === 0) return null;
  const { notice, link } = LOOKS[on];
  return (
    <div className={notice}>
      <p>{intro}</p>
      <ul>
        {items.map(({ key, title, opening = false, onOpen, gone = "is no longer listed", onLetGo }) => (
          <li key={key}>
            {onOpen === null
              ? <span>{title}, which {gone}. <button type="button" className={link} aria-label={`Let it go: ${title}`} onClick={onLetGo}>Let it go</button></span>
              : <button type="button" className={link} aria-disabled={opening} onClick={onOpen}>{title}</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
