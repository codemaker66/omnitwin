import { useCallback, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { letPressesGo, pressesOnTheirWay, usePressesOnTheirWay } from "../../../lib/press-line.js";
import { forgetUnsentWords, unsentWordsNamed } from "../../../lib/unsent-words.js";
import { ConfirmModal } from "../../shared/ConfirmModal.js";
import { forgetDeskWords, unsavedWordsNamed } from "../desk-words.js";
import { forgetWords, proposalsWithWords } from "./proposal-memory.js";

// ---------------------------------------------------------------------------
// Signing out leaves the page, and with it the words written on the Proposals
// desk and not yet saved as a version (proposal-memory.ts), those in any other
// desk's form (desk-words.ts), and those written in a conversation and not yet
// sent (lib/unsent-words.ts). The person signing out is asked first
// while any of theirs are here, one question that names them all; leaving
// them, the words are forgotten before the sign-out goes. The same question
// names the presses that are still on their way (lib/press-line.ts): they are
// sent under this person's sign-in or not at all.
// ---------------------------------------------------------------------------

interface Asking {
  readonly person: string;
  readonly signOut: () => void;
  readonly proposals: number;
  /** What the other desks' forms and the conversations hold: "an email to a client". */
  readonly named: readonly string[];
}

const LIST = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });

interface Question {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
}

const ON_THEIR_WAY = (presses: readonly string[]): string =>
  `Still on its way: ${LIST.format(presses)}. If you sign out now, what has not been sent yet is not saved.`;

/** `presses`: what is still on its way by now. */
function questionFor({ proposals, named }: Asking, presses: readonly string[]): Question {
  if (proposals === 0 && named.length === 0) {
    return presses.length === 0
      ? { title: "Sign out?", message: "Nothing is on its way any more. The page says what came of it.", confirmLabel: "Sign out", cancelLabel: "Stay signed in" }
      : { title: "Sign out before everything is sent?", message: ON_THEIR_WAY(presses), confirmLabel: "Sign out now", cancelLabel: "Stay signed in" };
  }
  const words = wordsQuestion(proposals, named);
  return presses.length === 0 ? words : { ...words, message: `${words.message}\n${ON_THEIR_WAY(presses)}` };
}

function wordsQuestion(proposals: number, named: readonly string[]): Question {
  const what = proposals === 1 ? "one proposal" : `${String(proposals)} proposals`;
  if (named.length === 0) {
    return {
      title: "Sign out with proposal words not saved?",
      message: `What you wrote for ${what} is not saved yet. It is still on the Proposals desk; signing out loses it.`,
    };
  }
  return {
    title: "Sign out with words not saved?",
    message: `You have not finished with ${LIST.format([...(proposals === 0 ? [] : [what]), ...named])}. Signing out loses what you wrote.`,
  };
}

/** `askFirst` signs out at once, or once the person chooses to leave their
 *  words; `question` is the dialog to show meanwhile. Staying, focus goes back
 *  to the control signed out from, as the dialog hands it back; `onStay` gives
 *  it a place when that control has gone from sight (in a menu that closed as
 *  the question took focus) or the click never gave it focus (Safari). */
export function useSignOutWords(person: string | null, onStay: () => void): {
  readonly askFirst: (signOut: () => void) => void;
  readonly question: ReactElement | null;
} {
  const [asking, setAsking] = useState<Asking | null>(null);
  const presses = usePressesOnTheirWay(person);
  const askFirst = useCallback((signOut: () => void): void => {
    const proposals = person === null ? 0 : proposalsWithWords(person);
    const named = person === null ? [] : [...unsavedWordsNamed(person), ...unsentWordsNamed(person)];
    if (person === null || (proposals === 0 && named.length === 0 && pressesOnTheirWay(person).length === 0)) signOut();
    else setAsking({ person, signOut, proposals, named });
  }, [person]);
  const stay = (): void => {
    setAsking(null);
    // Once the dialog has gone and handed focus back.
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active === null || active === document.body || active.closest("[hidden]") !== null) onStay();
    });
  };
  const question = asking === null ? null : createPortal(
    <ConfirmModal confirmLabel="Discard and sign out" {...questionFor(asking, presses)}
      onCancel={stay}
      onConfirm={() => { setAsking(null); forgetWords(asking.person); forgetDeskWords(asking.person); forgetUnsentWords(asking.person); letPressesGo(asking.person); asking.signOut(); }} />,
    document.body,
  );
  return { askFirst, question };
}
