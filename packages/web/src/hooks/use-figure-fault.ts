import { useId, useState } from "react";

/** A typed figure that could not be read, and the words that say what is wrong with it. */
export interface FigureFault {
  /** What to say beside the field, or null while there is nothing to say. */
  readonly fault: string | null;
  /** The id of those words, for the field's `aria-describedby`. */
  readonly faultId: string;
  /** The person has left the field: a figure half typed is not called wrong before that. */
  readonly leave: () => void;
  /** They pressed to use it: from now on an empty field is wrong too. */
  readonly refuse: () => void;
}

/**
 * Marks a figure that stands for nothing, once the person has left the field
 * or pressed to use it. The mark goes as soon as the text changes, so nobody
 * is told off for the figure they are putting right.
 */
export function useFigureFault(text: string, read: (text: string) => number | null, words: (text: string) => string): FigureFault {
  const faultId = useId();
  const [judged, setJudged] = useState<{ readonly text: string; readonly needed: boolean } | null>(null);
  const standing = judged !== null && judged.text === text ? judged : null;
  const wrong = standing !== null && read(text) === null && (standing.needed || text.trim() !== "");
  return {
    fault: wrong ? words(text) : null,
    faultId,
    leave: () => { setJudged({ text, needed: standing?.needed === true }); },
    refuse: () => { setJudged({ text, needed: true }); },
  };
}
