import { Fragment, useState, type ReactElement, type ReactNode } from "react";

// -----------------------------------------------------------------------------
// letter-ink — the letter writes itself.
//
// When an answer changes the letter, only the words that changed come in, as
// ink taking to paper; the rest of the page stands still. The text itself is
// complete from the first frame, so what is read, copied and tested is always
// the whole letter.
// -----------------------------------------------------------------------------

export interface ChangedSpan {
  readonly start: number;
  readonly end: number;
}

const WORD = /[\p{L}\p{N}'’]/u;

function inWord(text: string, index: number): boolean {
  return index > 0 && index < text.length && WORD.test(text.charAt(index - 1)) && WORD.test(text.charAt(index));
}

/** The part of `after` that is not in `before`, widened to whole words: a
 *  count that goes from 12 to 120 is written again as a number, not as a 0. */
export function changedSpan(before: string, after: string): ChangedSpan {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before.charAt(start) === after.charAt(start)) start += 1;
  let tail = 0;
  while (tail < shorter - start && before.charAt(before.length - 1 - tail) === after.charAt(after.length - 1 - tail)) tail += 1;
  // Whole words in both: "an event" to "a wedding" is two new words, not the
  // end of one.
  while (inWord(after, start) || inWord(before, start)) start -= 1;
  while (inWord(after, after.length - tail) || inWord(before, before.length - tail)) tail -= 1;
  return { start, end: after.length - tail };
}

interface Written {
  readonly text: string;
  readonly before: string;
  /** Counts the changes, so that each is written in anew. */
  readonly change: number;
}

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
/** What a line is not broken inside: a number and what it counts, a day and its
 *  month, a price and the one it runs to, a room and its capacity, and a dash,
 *  which no line opens with. */
const TIED = new RegExp(`(\\S+ [—–](?=\\s)|\\d+ guests\\b|\\d+ (?:${MONTHS})\\b(?: \\d{4})?|£[\\d,]+–£[\\d,]+|\\S+ \\(\\d+\\))`, "u");

/** The words as they are, with those kept on one line. */
export function tied(text: string): ReactNode {
  return text.split(TIED).map((part, index) => (
    index % 2 === 1 ? <span key={index} className="fr-enq-tied">{part}</span> : <Fragment key={index}>{part}</Fragment>
  ));
}

/** The letter in its paragraphs, which stand half a line apart and not a whole
 *  one. The empty line between them stays in the text, so that the letter reads,
 *  and is copied from the page, exactly as it is sent. */
export function paragraphs(text: string, draw: (part: string, from: number) => ReactNode): ReactElement[] {
  let from = 0;
  return text.split("\n\n").map((part, index) => {
    const at = from;
    from += part.length + 2;
    return <Fragment key={index}>{index > 0 && "\n\n"}<span className="fr-enq-para">{draw(part, at)}</span></Fragment>;
  });
}

/** Whether these words have changed since the page opened with them. */
export function useRewritten(words: string): boolean {
  const [first, forget] = useState<string | null>(words);
  // Taken up while rendering, so the new words are never drawn once without their ink.
  if (first !== null && first !== words) forget(null);
  return first !== words;
}

/** Words that are written in as they come. Those that the page opens with stand there: nobody is at its foot to see them
 *  written, and Chrome, which leaves that part undrawn until somebody comes near (fresh.css), asked for frame after frame
 *  for as long as an ink that had dried there lay unseen. */
export function Inked({ rewritten, children }: {
  readonly rewritten: boolean;
  readonly children: ReactNode;
}): ReactElement {
  const [fresh] = useState(rewritten);
  return <span className={fresh ? "fr-enq-ink" : undefined}>{children}</span>;
}

export function LetterInk({ text, letter = false }: {
  readonly text: string;
  /** Whether it is the letter itself, set in paragraphs, and not one line. */
  readonly letter?: boolean;
}): ReactElement {
  const [written, setWritten] = useState<Written>({ text, before: text, change: 0 });
  // Taken up while rendering, so the words are never drawn once without their ink.
  if (written.text !== text) setWritten({ text, before: written.text, change: written.change + 1 });
  const { start, end } = changedSpan(written.before, written.text);
  const changed = written.change > 0 && start < end;
  const draw = (part: string, from: number): ReactNode => {
    const inkFrom = Math.max(0, start - from);
    const inkTo = Math.min(part.length, end - from);
    if (!changed || inkFrom >= inkTo) return tied(part);
    return (
      <>
        {tied(part.slice(0, inkFrom))}
        <span key={written.change} className="fr-enq-ink">{tied(part.slice(inkFrom, inkTo))}</span>
        {tied(part.slice(inkTo))}
      </>
    );
  };
  return <>{letter ? paragraphs(written.text, draw) : draw(written.text, 0)}</>;
}
