import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { PLAN_VIEW_LINK_DAYS } from "@omnitwin/types";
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
// plan" sheet (ivory), like VisitorPlanPdfActions. Before the action it says
// what the link does and does not do; after, it gives the link (once), when
// it stops working, and a way to stop it. The planner address never appears:
// the link is its own token, and it can only read.
//
// Stopping asks once first, in the row, because a stopped link cannot be
// started again; Escape answers "Keep it" there and goes no further. When the
// browser will not copy, the link is selected in its box, its address in
// view, and the sentence says how to copy it on this device.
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
  const { state, list, madeLabels, stoppingId, stopNote, make, copyAgain, stop, reloadList } = links;
  const making = state.phase === "making";
  const made = state.phase === "made" ? state : null;
  // The line after a stop is not announced here: the keyboard is taken to it,
  // which reads it once.
  const announcement = made === null
    ? ""
    : made.copied ? "View-only link copied" : "View-only link made";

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

  // One question at a time, in the row of the link it is about.
  const [asking, setAsking] = useState<string | null>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const stopButtons = useRef(new Map<string, HTMLButtonElement>());
  const askedId = useId();
  const noteRef = useRef<HTMLParagraphElement>(null);
  const stopAsked = useRef(false);
  // Kept: the keyboard goes back to that row's Stop, once it is there again.
  const keptId = useRef<string | null>(null);
  useEffect(() => {
    if (asking !== null) {
      keepRef.current?.focus();
      return;
    }
    const kept = keptId.current;
    keptId.current = null;
    if (kept !== null) stopButtons.current.get(kept)?.focus();
  }, [asking]);
  // The row's Stop has gone (or is busy) once it is answered: the keyboard goes to what happened.
  useEffect(() => {
    if (stopNote === null || !stopAsked.current) return;
    stopAsked.current = false;
    noteRef.current?.focus();
  }, [stopNote]);
  const keep = (linkId: string): void => {
    keptId.current = linkId;
    setAsking(null);
  };

  return (
    <div className={`visitor-link visitor-link--${tone} visitor-pdf--${tone}`} data-testid="visitor-link">
      <span className="visitor-pdf__live" role="status" aria-live="polite" aria-atomic="true">{announcement}</span>

      {unavailableReason !== null ? (
        <p className={c.note} data-testid="visitor-link-unavailable">{unavailableReason}</p>
      ) : made === null && (
        <>
          <button
            type="button"
            className={c.button}
            onClick={make}
            disabled={making}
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
        <p className={c.error} role="alert" data-testid="visitor-link-error">
          {state.message}
          {state.mayExist && list.phase === "ready" ? ` ${PLAN_LINK_MAY_BE_LISTED}` : ""}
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
            <button type="button" className={c.chip} onClick={copyAgain} data-testid="visitor-link-copy">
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
                  </span>
                  {asking === link.id ? (
                    <div
                      className="visitor-link__ask"
                      role="group"
                      aria-labelledby={askedId}
                      onKeyDown={(event) => {
                        if (event.key !== "Escape") return;
                        // Answered here, so the planner's own Escape (which would close
                        // the sheet, and the link shown once with it) waits for another press.
                        event.preventDefault();
                        keep(link.id);
                      }}
                    >
                      <p className="visitor-link__question" id={askedId}>{PLAN_LINK_STOP_QUESTION}</p>
                      <div className={c.actions}>
                        <button
                          type="button"
                          className={c.chip}
                          onClick={() => {
                            setAsking(null);
                            stopAsked.current = true;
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
                      onClick={() => { setAsking(link.id); }}
                      disabled={stoppingId !== null}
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
          <button type="button" className={c.chip} onClick={reloadList}>Load them again</button>
        </div>
      )}

      {stopNote !== null && (
        <p className={c.note} ref={noteRef} tabIndex={-1} data-testid="visitor-link-stop-note">{stopNote}</p>
      )}
    </div>
  );
}
