import type { ReactElement } from "react";

/** The lines somebody typed: each by itself, without the empty ones between them, as the sheet's PDF reads them. */
export function typedLines(text: string): readonly string[] {
  return text.split(/[\r\n]+/u).map((line) => line.trim()).filter((line) => line.length > 0);
}

/** A care note as it was typed. A second line begins on its own, so that one
 *  table's allergy never runs on into the next one's; a note of one line stays a sentence. */
export function TypedLines({ text, className }: { readonly text: string; readonly className?: string }): ReactElement {
  const lines = typedLines(text);
  if (lines.length < 2) return <span className={className}>{lines[0] ?? ""}</span>;
  return <ul className={className === undefined ? "hk-typed-lines" : `hk-typed-lines ${className}`}>
    {lines.map((line, index) => <li key={`${String(index)}-${line}`}>{line}</li>)}
  </ul>;
}
