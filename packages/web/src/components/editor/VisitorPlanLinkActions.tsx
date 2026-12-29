import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { PLAN_VIEW_LINK_DAYS } from "@omnitwin/types";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import { ActivityIndicator } from "../shared/Activity.js";
import {
  formatLinkUntil,
  PLAN_LINK_MAY_BE_LISTED,
  type VisitorPlanLinks,
} from "../../hooks/use-visitor-plan-links.js";
import "./VisitorPlanPdfActions.css";
import "./VisitorPlanLinkActions.css";

// ---------------------------------------------------------------------------
// VisitorPlanLinkActions — "Copy a view-only link" beside the PDF
// (fix-first item 11).
//
// Shared by the desktop Share lens (dark dock) and the phone's "Send your
// plan" sheet (ivory), like VisitorPlanPdfActions, and by the sent screen of
// the enquiry form (dark). Before the action it says
// what the link does and does not do; after, it gives the link (once), when
// it stops working, and a way to stop it. The planner address never appears:
// the link is its own token, and it can only read.
//
// Stopping asks once first, in the row, because a stopped link cannot be
// started again; Escape answers "Keep it" there and goes no further. When the
// browser will not copy, the link is selected in its box, its address in
// view, and the sentence says how to copy it on this device.
//
// A button at work is never switched off: it says it is busy (aria-busy) and
// takes no press (aria-disabled), so the keyboard stays on it. Where the
// button pressed goes away (the link shown in Make's place, a stopped row, the
// list loaded in the place of "Load them again"), the keyboard left on the
// bare page goes to what stands in its place.
// ---------------------------------------------------------------------------

interface ToneClasses {
  readonly button: string;
  readonly note: string;
  /** What to do now: never fainter than the routine lines beside it. */
  readonly instruction: string;
  readonly hint: string;
  readonly error: string;
  readonly result: string;
  readonly resultLabel: string;
  readonly detail: string;
  readonly actions: string;
  readonly chip: string;
}

const TONES: Readonly<Record<"dock" | "sheet", ToneClasses>> = {
  dock: {
    button: "lens-panel__button lens-panel__button--ghost visitor-pdf__target",
    note: "lens-panel__note",
    instruction: "visitor-link__instruction",
    hint: "lens-panel__note",
    error: "lens-panel__error",
    result: "lens-panel__share-result",
    resultLabel: "lens-panel__share-result-label",
    detail: "lens-panel__paragraph",
    actions: "lens-panel__share-buttons",
    chip: "lens-panel__chip-link visitor-pdf__target",
  },
  sheet: {
    button: "visitor-pdf__button visitor-link__button--quiet visitor-pdf__target",
    note: "visitor-pdf__note",
    instruction: "visitor-pdf__note",
    hint: "visitor-pdf__hint",
    error: "visitor-pdf__error",
    result: "visitor-pdf__result",
    resultLabel: "visitor-pdf__result-label",
    detail: "visitor-pdf__file",
    actions: "visitor-pdf__actions",
    chip: "visitor-pdf__chip visitor-pdf__target",
  },
};

export const PLAN_LINK_CONSEQUENCE =
  "Saves your latest change, then copies a link. Whoever opens it sees this plan as it is saved, including later changes, without prices, and cannot change it.";
// Saving the plan to an account ends its links: they read guest plans only.
export const PLAN_LINK_RETENTION =
  `It works for ${String(PLAN_VIEW_LINK_DAYS)} days, unless you stop it or save the plan to an account. The plan is kept while it works.`;
export const PLAN_LINK_STOP_QUESTION = "Stop this link? Whoever has it can no longer open the plan.";
const COPY_REFUSED = "The browser did not allow copying.";

/** How to copy selected text here: a key only where there is a keyboard to press it on. */
export function copyByHand(): string {
  const keyboard = typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (!keyboard) return "copy it from the box.";
  const apple = typeof navigator !== "undefined" && /Macintosh|Mac OS X|iPad|iPhone/u.test(navigator.userAgent);
  return apple ? "press ⌘C to copy it." : "press Ctrl C to copy it.";
}

/** Selects the whole link with its start in view: the address, not the end of its token. */
function selectWhole(field: HTMLInputElement): void {
  field.setSelectionRange(0, field.value.length, "backward");
  field.scrollLeft = 0;
}

/** The keyboard was on a control that has gone, and is now on the bare page. */
function keyboardDropped(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

/** Someone typing in another field keeps the keyboard. */
function typingElsewhere(field: HTMLElement): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === field) return false;
  return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
    || active instanceof HTMLSelectElement || active.isContentEditable;
}

interface VisitorPlanLinkActionsProps {
  readonly links: VisitorPlanLinks;
  readonly tone: "dock" | "sheet";
  /** Why a link cannot be made yet, in plain words; null when it can. */
  readonly unavailableReason: string | null;
}

export function VisitorPlanLinkActions({ links, tone, unavailableReason }: VisitorPlanLinkActionsProps): ReactElement {
  const c = TONES[tone];
  const { state, list, madeLabels, stoppingId, stopNote, madeMayBeListed, make, copyAgain, stop, reloadList } = links;
  const making = state.phase === "making";
  const made = state.phase === "made" ? state : null;
  // The line after a stop is said here only when the keyboard was left where
  // it is; otherwise the keyboard is taken to the line, which reads it once.
  const [noteToSay, setNoteToSay] = useState<string | null>(null);
  const announcement = noteToSay ?? (made === null
    ? ""
    : made.copied ? "View-only link copied" : "View-only link made");

  // A refused copy: the link is selected in its box, unless the person is
  // typing somewhere else, and the sentence says which of the two happened.
  const fieldRef = useRef<HTMLInputElement>(null);
  const refusedId = useId();
  const [selectedForCopy, setSelectedForCopy] = useState(false);
  const refusals = made?.copyRefusals ?? 0;
  const madeUrl = made?.url ?? null;
  const refused = made !== null && !made.copied;
  // Before the screen is painted, so the sentence never shows one state for a
  // frame and then the other.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (refusals === 0 || field === null) return;
    if (typingElsewhere(field)) {
      setSelectedForCopy(false);
      return;
    }
    field.focus();
    selectWhole(field);
    setSelectedForCopy(true);
  }, [refusals, madeUrl]);

  // Make keeps the keyboard while it works. "Make another" goes as it starts,
  // and Make itself once the link is shown: the keyboard goes to what took
  // their place, Make while it works and Copy once the link is copied (a
  // refused copy puts it on the link itself, above). This and the two moves
  // below that an answer brings are made before the screen is painted, so no
  // key pressed in between falls on the page.
  const rootRef = useRef<HTMLDivElement>(null);
  const makeRef = useRef<HTMLButtonElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const wasMaking = useRef(false);
  const copiedNow = made?.copied === true;
  useLayoutEffect(() => {
    if (making) {
      wasMaking.current = true;
      if (keyboardDropped()) makeRef.current?.focus();
      return;
    }
    if (!wasMaking.current) return;
    wasMaking.current = false;
    if (copiedNow && keyboardDropped()) copyRef.current?.focus();
  }, [making, copiedNow]);

  // The list loaded in the place of "Load them again": the keyboard goes to its first Stop, or to Make.
  const listPhase = list.phase;
  const reloadPressed = useRef(false);
  useLayoutEffect(() => {
    if (listPhase !== "ready" || !reloadPressed.current) return;
    reloadPressed.current = false;
    if (!keyboardDropped()) return;
    (rootRef.current?.querySelector<HTMLButtonElement>("[data-testid='visitor-link-stop']") ?? makeRef.current)?.focus();
  }, [listPhase]);

  // One question at a time, in the row of the link it is about.
  const [asking, setAsking] = useState<string | null>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const stopButtons = useRef(new Map<string, HTMLButtonElement>());
  const askedId = useId();
  const noteRef = useRef<HTMLParagraphElement>(null);
  const stopAsked = useRef(false);
  // Kept, or asked to stop: the keyboard goes back to that row's Stop once it
  // is there again (busy, while the link is being stopped).
  const backTo = useRef<string | null>(null);
  useEffect(() => {
    if (asking !== null) {
      keepRef.current?.focus();
      return;
    }
    const row = backTo.current;
    backTo.current = null;
    if (row !== null) stopButtons.current.get(row)?.focus();
  }, [asking]);
  // The row's Stop has gone (or is busy) once it is answered: the keyboard goes to what happened, unless the person has
  // taken it elsewhere meanwhile (typing in another field, say), where it stays and the line is said instead.
  useLayoutEffect(() => {
    if (stopNote === null) {
      setNoteToSay(null);
      return;
    }
    if (!stopAsked.current) return;
    stopAsked.current = false;
    if (keyboardDropped() || rootRef.current?.contains(document.activeElement) === true) noteRef.current?.focus();
    else setNoteToSay(stopNote);
  }, [stopNote]);
  const keep = (linkId: string): void => {
    backTo.current = linkId;
    setAsking(null);
  };
  // Escape answers "Keep it" while the keyboard is on the question. It opens after the sheet or form it sits in, so
  // the planner's keyboard owner asks it first, and theirs (which would take a link shown once with it) waits for
  // another press.
  const questionRef = useRef<HTMLDivElement>(null);
  useEscapeLayer("modal", {
    open: asking === null ? false : () => questionRef.current?.contains(document.activeElement) === true,
    onEscape: () => { if (asking !== null) keep(asking); },
  });

  const stopLine = stopNote === null ? null : (
    <p className={`${c.note} visitor-link__stop-note`} ref={noteRef} tabIndex={-1} data-testid="visitor-link-stop-note">{stopNote}</p>
  );

  return (
    <div ref={rootRef} className={`visitor-link visitor-link--${tone} visitor-pdf--${tone}`} data-testid="visitor-link">
      <span className="visitor-pdf__live" role="status" aria-live="polite" aria-atomic="true">{announcement}</span>

      {/* First in the block: the keyboard is put on this line, and Tab goes on from it to the block's own controls.
          After the list nothing may follow it that takes the keyboard, and in the phone's sheet Tab would then
          leave the dialog for the page behind it. */}
      {stopLine}

      {unavailableReason !== null ? (
        <p className={c.note} data-testid="visitor-link-unavailable">{unavailableReason}</p>
      ) : made === null && (
        <>
          <button
            ref={makeRef}
            type="button"
            className={c.button}
            onClick={make}
            aria-disabled={making || undefined}
            aria-busy={making}
            data-testid="visitor-link-make"
          >
            {making && <ActivityIndicator size={18} />}
            {making ? "Making the link…" : state.phase === "error" ? "Try again" : "Copy a view-only link"}
          </button>
          {state.phase === "idle" && (
            <>
              <p className={c.hint} data-testid="visitor-link-consequence">{PLAN_LINK_CONSEQUENCE}</p>
              <p className={c.hint} data-testid="visitor-link-retention">{PLAN_LINK_RETENTION}</p>
            </>
          )}
        </>
      )}

      {state.phase === "error" && (
        // One line on screen, but only its first part is the alert. The pointer to the list joins it once the list
        // read since the failure has answered, outside the alert, so the alert is not said again.
        <p className={c.error}>
          <span role="alert" data-testid="visitor-link-error">{state.message}</span>
          {madeMayBeListed && <>{" "}<span data-testid="visitor-link-may-be-listed">{PLAN_LINK_MAY_BE_LISTED}</span></>}
        </p>
      )}

      {made !== null && (
        <div className={c.result} data-testid="visitor-link-result">
          <span className={c.resultLabel}>{made.copied ? "Link copied" : "Your view-only link"}</span>
          <input
            ref={fieldRef}
            className="visitor-link__url visitor-pdf__target"
            type="text"
            readOnly
            value={made.url}
            aria-label="View-only link"
            aria-describedby={refused ? refusedId : undefined}
            onFocus={(event) => { selectWhole(event.currentTarget); }}
            data-testid="visitor-link-url"
          />
          {refused && (
            <p className={c.instruction} id={refusedId} data-testid="visitor-link-copy-refused">
              {COPY_REFUSED} {selectedForCopy ? `The link is selected: ${copyByHand()}` : "Copy the link from the box."}
            </p>
          )}
          <p className={c.detail} data-testid="visitor-link-until">
            Works until {formatLinkUntil(made.expiresAt, made.timezone)}, unless you stop it or save the plan to an
            account. Nobody can change the plan through it.
          </p>
          <div className={c.actions}>
            <button type="button" ref={copyRef} className={c.chip} onClick={copyAgain} data-testid="visitor-link-copy">
              {made.copied ? "Copy again" : "Copy"}
            </button>
            <button type="button" className={c.chip} onClick={make} data-testid="visitor-link-another">
              Make another
            </button>
          </div>
          <p className={c.hint}>
            This link can&apos;t be shown again once you leave; you can stop it below or make another.
          </p>
        </div>
      )}

      {list.phase === "ready" && list.links.length > 0 && (
        <div className="visitor-link__list-wrap" data-testid="visitor-link-list">
          <span className={c.resultLabel}>Working links</span>
          <ul className="visitor-link__list">
            {list.links.map((link) => {
              const madeAt = madeLabels.get(link.id) ?? "";
              const stopping = stoppingId === link.id;
              return (
                <li key={link.id} className="visitor-link__row">
                  <span className="visitor-link__row-text">
                    Made {madeAt} · works until {formatLinkUntil(link.expiresAt, link.timezone)}
                    {/* Made in the new planner, whose page said so. The line above is about the links made here. */}
                    {link.outlivesClaim === true && ", also after you save the plan to an account"}
                  </span>
                  {asking === link.id ? (
                    <div className="visitor-link__ask" role="group" aria-labelledby={askedId} ref={questionRef}>
                      <p className="visitor-link__question" id={askedId}>{PLAN_LINK_STOP_QUESTION}</p>
                      <div className={c.actions}>
                        <button
                          type="button"
                          className={c.chip}
                          onClick={() => {
                            backTo.current = link.id;
                            stopAsked.current = true;
                            setAsking(null);
                            stop(link.id);
                          }}
                        >
                          Stop it
                        </button>
                        <button type="button" ref={keepRef} className={c.chip} onClick={() => { keep(link.id); }}>
                          Keep it
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      ref={(button) => {
                        if (button === null) stopButtons.current.delete(link.id);
                        else stopButtons.current.set(link.id, button);
                      }}
                      className={`${c.chip} visitor-link__stop`}
                      onClick={() => { if (stoppingId === null) setAsking(link.id); }}
                      aria-disabled={stoppingId !== null || undefined}
                      aria-busy={stopping}
                      aria-label={stopping ? `Stopping the link made ${madeAt}` : `Stop the link made ${madeAt}`}
                      data-testid="visitor-link-stop"
                    >
                      {stopping && <ActivityIndicator size={14} />}
                      {stopping ? "Stopping…" : "Stop"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {list.phase === "error" && (
        <div className={c.actions} data-testid="visitor-link-list-error">
          <p className={c.note}>The links already made couldn&apos;t be loaded.</p>
          <button
            type="button"
            className={c.chip}
            onClick={() => {
              reloadPressed.current = true;
              reloadList();
            }}
          >
            Load them again
          </button>
        </div>
      )}
    </div>
  );
}
