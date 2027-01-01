import { useId, useState, type ReactElement } from "react";
import "./LongWords.css";

// ---------------------------------------------------------------------------
// Somebody's words, whole for a screen reader and shortened to a few lines for
// the eye when they are long, with a way to read the rest (T-1025).
// ---------------------------------------------------------------------------

/** Longer than this, or in more lines, words are shortened: about six lines of the panel. */
const LONG = { characters: 320, lines: 6 } as const;

export function isLong(words: string): boolean {
  return words.length > LONG.characters || words.split("\n").length > LONG.lines;
}

export function LongWords({ words, className, whose }: {
  readonly words: string;
  readonly className: string;
  /** Whose words the button opens, for a screen reader: "their message". */
  readonly whose: string;
}): ReactElement {
  const id = useId();
  const [whole, setWhole] = useState(false);
  const long = isLong(words);
  return (
    <>
      <blockquote id={id} className={`${className}${long && !whole ? " enq-shortened" : ""}`}>{words}</blockquote>
      {long && (
        <button type="button" className="enq-more-words" aria-expanded={whole} aria-controls={id} onClick={() => { setWhole((shown) => !shown); }}>
          {whole ? "Show less" : "Read all of it"}<span className="vv-sr-only">: {whose}</span>
        </button>
      )}
    </>
  );
}
