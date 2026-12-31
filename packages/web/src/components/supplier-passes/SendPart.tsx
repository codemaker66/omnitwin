import { useId, type ReactElement, type RefObject } from "react";
import type { SupplierPassEmailing, SupplierPassLetter } from "@omnitwin/types";
import { ActivityIndicator } from "../shared/Activity.js";
import { answerWords, goesToWords } from "./pass-email-words.js";
import type { SendStop } from "./send-pass.js";

// ---------------------------------------------------------------------------
// The end of the sheet, where a pass goes: to which address, the email itself
// as it will read, one press that sends it, and the quiet second way, which is
// the message to copy.
//
// The first button is one element whatever it says, so the keyboard stays on
// it while a press is on its way and when something has stopped it.
// ---------------------------------------------------------------------------

/** Where it goes: `to` is null until there is one whole address, and `ask` stands where somebody has to give one. */
export interface PassAddress {
  readonly to: string | null;
  readonly ask: { readonly why: string; readonly typed: string; readonly problem: string | null } | null;
}

/** The quiet way to another address, for a pass that is made already: a new one goes where the supplier's record says. */
export interface AnotherAddress {
  /** The address in their record, where that is another than the pass goes to. */
  readonly record: string | null;
  readonly onPress: () => void;
}

/** What is on its way from this sheet. */
export type SendWork = "send" | "copy" | "plan" | null;

/** The email as it will be read, its button marked among the words and nothing to press. */
function PassLetter({ letter }: { readonly letter: SupplierPassLetter }): ReactElement {
  const paragraph = (lines: readonly string[]): ReactElement => <p key={lines.join("\n")}>{lines.join("\n")}</p>;
  return (
    <div className="issue-pass-letter" role="group" aria-label="The email">
      <p className="issue-pass-letter-subject">{letter.subject}</p>
      {letter.opening.map(paragraph)}
      <p><span className="issue-pass-letter-button">{letter.button}</span> <span className="issue-pass-letter-mark">(a button)</span></p>
      {letter.closing.map(paragraph)}
    </div>
  );
}

export function SendPart({ holder, emailing, address, another, letter, stop, work, blocker, fieldRef, primaryRef, onTyped, onSend, onCopy, onNewPlan, onFresh, onClose }: {
  readonly holder: string | null;
  readonly emailing: SupplierPassEmailing;
  readonly address: PassAddress;
  readonly another: AnotherAddress | null;
  readonly letter: SupplierPassLetter | null;
  readonly stop: SendStop | null;
  readonly work: SendWork;
  /** Why nothing can be made of the sheet as it stands, by the element that says it. */
  readonly blocker: string | null;
  readonly fieldRef: RefObject<HTMLInputElement>;
  readonly primaryRef: RefObject<HTMLButtonElement>;
  readonly onTyped: (typed: string) => void;
  readonly onSend: () => void;
  readonly onCopy: () => void;
  readonly onNewPlan: () => void;
  readonly onFresh: () => void;
  readonly onClose: () => void;
}): ReactElement {
  const ids = { field: useId(), why: useId(), problem: useId(), goes: useId() };
  const { ask, to } = address;
  const then = stop?.then ?? "send";
  // Nothing goes by email from here, or nothing does just now: the message is what is left.
  const onlyMessage = emailing.refusal !== null || then === "message";
  const sendable = !onlyMessage && (then === "send" || then === "again");
  const unsure = then === "again";
  const busy = work !== null;
  const blocked = blocker !== null && (sendable || onlyMessage);

  const primary = onlyMessage ? { says: "Copy the message instead", press: onCopy }
    : then === "new_plan" ? { says: "Open it on the new plan", press: onNewPlan }
      : then === "withdrawn" ? { says: "Make a fresh pass", press: onFresh }
        : { says: unsure ? "Send it again" : "Send pass", press: onSend };
  const working = work === "send" ? "Sending the pass…" : work === "plan" ? "Reading the board…" : work === "copy" && onlyMessage ? "Making the pass…" : null;

  return (
    <>
      {sendable && holder !== null && (
        <div className="issue-pass-email">
          <h3>The email</h3>
          {ask !== null && (
            <div className="issue-pass-field">
              <label htmlFor={ids.field}>Email address</label>
              <input
                ref={fieldRef}
                id={ids.field}
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={ask.typed}
                disabled={busy || unsure}
                aria-invalid={ask.problem !== null}
                aria-describedby={ask.problem === null ? ids.why : `${ids.problem} ${ids.why}`}
                onChange={(event) => { onTyped(event.target.value); }}
              />
              {ask.problem !== null && <p id={ids.problem} className="issue-pass-error" role="alert">{ask.problem}</p>}
              <small id={ids.why}>{ask.why}</small>
            </div>
          )}
          <p id={ids.goes} className="issue-pass-goes">{to !== null && goesToWords(to, holder, emailing)}</p>
          {another !== null && !unsure && (
            <div className="issue-pass-another">
              {another.record !== null && <p>Their record has {another.record} now.</p>}
              <button type="button" className="issue-pass-button" aria-disabled={busy} onClick={() => { if (!busy) another.onPress(); }}>Send it to another address</button>
            </div>
          )}
          {letter !== null && <PassLetter letter={letter} />}
          <p>{answerWords(emailing)}</p>
        </div>
      )}
      {emailing.refusal !== null && stop === null && <p>{emailing.refusal.error}</p>}
      {blocked && <p className="issue-pass-why" id={`${ids.why}-blocker`}>{blocker}</p>}
      {stop !== null && <p className="issue-pass-error" role="alert">{stop.says}</p>}
      <div className="issue-pass-row">
        <button
          ref={primaryRef}
          type="button"
          className="issue-pass-button is-primary"
          disabled={blocked}
          aria-disabled={busy}
          aria-busy={working !== null}
          aria-describedby={blocked ? `${ids.why}-blocker` : sendable && to !== null ? ids.goes : undefined}
          onClick={() => { if (!busy) primary.press(); }}
        >
          {working !== null && <ActivityIndicator size={18} />}
          {working ?? primary.says}
        </button>
        {sendable && !unsure && (
          <button
            type="button"
            className="issue-pass-button"
            disabled={blocked}
            aria-disabled={busy}
            aria-busy={work === "copy"}
            onClick={() => { if (!busy) onCopy(); }}
          >
            {work === "copy" && <ActivityIndicator size={18} />}
            {work === "copy" ? "Making the pass…" : "Copy the message instead"}
          </button>
        )}
        {unsure && <button type="button" className="issue-pass-button" aria-disabled={busy} onClick={() => { if (!busy) onClose(); }}>Close without sending again</button>}
      </div>
      <p className="vv-sr-only" role="status">{working !== null && (work === "send" && holder !== null ? `Sending the pass to ${holder}.` : "")}</p>
    </>
  );
}
