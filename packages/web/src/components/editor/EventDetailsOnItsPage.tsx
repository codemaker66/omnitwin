import { createContext, useContext, useLayoutEffect, useRef, type ReactElement, type ReactNode, type RefObject } from "react";
import { INK, sheetLook, SIZE } from "./event-details-look.js";
import { goldNoteStyle } from "./EventDetailsFieldNotes.js";

// ---------------------------------------------------------------------------
// What the Event details sheet has only as a page of its own
// (pages/PlanDetailsPage.tsx): the head of the page, which names the plan, and
// the fields of a plan whose details can only be read now.
// ---------------------------------------------------------------------------

export const BACK_TO_THE_PLAN = "Back to the plan";
/** The page reads its plan, and the sheet on it the details: one wait to whoever is waiting. */
export const READING_THE_DETAILS = "Opening the details…";

/** A field that goes takes the keyboard with it, to nowhere: whoever was in one goes on from this heading. */
function useTakesTheKeyboard(isInAnothersPlace: boolean): RefObject<HTMLHeadingElement> {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (isInAnothersPlace && (at === null || at === document.body)) headingRef.current?.focus();
  }, [isInAnothersPlace]);
  return headingRef;
}

export interface DetailsPageHeaderProps {
  /** Null where nobody has named the plan, and where nobody is signed in who may read its name. */
  readonly name: string | null;
  /** The page has put this sheet in the place of another, whose field may have had the keyboard. */
  readonly isInAnothersPlace: boolean;
}

export function DetailsPageHeader({ name, isInAnothersPlace }: DetailsPageHeaderProps): ReactElement {
  const headingRef = useTakesTheKeyboard(isInAnothersPlace);
  return (
    <header className="event-details__head">
      <h1 style={{ color: INK.accent }}>{name ?? "Your plan"}</h1>
      <h2 ref={headingRef} tabIndex={-1} style={{ color: INK.title }}>Details for the venue</h2>
      <p style={{ color: INK.quiet }}>Whom to call on the day, access, doors and dietary needs. They go on the venue&rsquo;s setup sheet.</p>
    </header>
  );
}

/** The page while there is no sheet to put on it: the plan is being read, or can't be opened. */
export function DetailsPageFrame({ children, foot }: { readonly children: ReactNode; readonly foot: ReactNode }): ReactElement {
  return (
    <main className="event-details__around" style={{ ...sheetLook("paper"), background: INK.behind }}>
      <div className="event-details event-details--page" style={{ display: "flex", flexDirection: "column", background: INK.ground, color: INK.words }}>
        <div className="event-details__only">{children}</div>
        <div className="event-details__only-foot" style={{ borderTop: `1px solid ${INK.edge}` }}>{foot}</div>
      </div>
    </main>
  );
}

/** The heading of that page. Where the sheet has just gone from it, the keyboard goes on from here. */
export function FrameHeading({ isInAnothersPlace, children }: { readonly isInAnothersPlace: boolean; readonly children: ReactNode }): ReactElement {
  return <h1 ref={useTakesTheKeyboard(isInAnothersPlace)} tabIndex={-1}>{children}</h1>;
}

/** What the sheet's sentences call the thing it is for: a layout over the older planner, and on the page a plan. */
export type SheetIsFor = "layout" | "plan";
const IsFor = createContext<SheetIsFor>("layout");
export const useSheetIsFor = (): SheetIsFor => useContext(IsFor);

const OnlyToReadHere = createContext(false);
/** Whether the details can only be read now. Then nothing is offered that adds to them or takes something off. */
export const useOnlyToRead = (): boolean => useContext(OnlyToReadHere);

/** What is pressed to change the sheet's parts. Not there where they can only be read. */
export function ToChange({ children }: { readonly children: ReactNode }): ReactElement | null {
  return useOnlyToRead() ? null : <>{children}</>;
}
/** In the place of what adds a part, where nobody has filled that part in and nobody can now. */
export function NothingRecorded(): ReactElement {
  return <p style={{ margin: 0, fontSize: SIZE.line, color: INK.quiet }}>Nothing recorded.</p>;
}

/** Why the details can only be read now, to somebody who has something typed on the page or not. */
export function whyOnlyToRead(because: string, holdsWords: boolean): string {
  return holdsWords ? `${because} What you typed stays on this page, but it can’t be saved as things stand.` : because;
}

export interface FieldsOfTheSheetProps {
  /** Undefined over the older planner, where nothing is put around them. */
  readonly page: { readonly onlyToRead: string | null } | undefined;
  readonly holdsWords: boolean;
  readonly children: ReactNode;
}

/**
 * The fields. On a page of its own they are switched off where the plan's
 * details can only be read now, with why above them; but words that somebody
 * has typed and not saved are never closed to them. `display: contents`: the
 * fields stay the form's own rows. The elements are the same either way, so
 * that switching them off or on puts no other field in the place of the one
 * being written in.
 */
export function FieldsOfTheSheet({ page, holdsWords, children }: FieldsOfTheSheetProps): ReactElement {
  if (page === undefined) return <>{children}</>;
  const because = page.onlyToRead;
  const isOff = because !== null && !holdsWords;
  return (
    <IsFor.Provider value="plan">
      <OnlyToReadHere.Provider value={isOff}>
        {because !== null && <p style={{ ...goldNoteStyle, margin: 0 }}>{whyOnlyToRead(because, holdsWords)}</p>}
        <fieldset role="presentation" disabled={isOff} style={{ display: "contents" }}>{children}</fieldset>
      </OnlyToReadHere.Provider>
    </IsFor.Provider>
  );
}
