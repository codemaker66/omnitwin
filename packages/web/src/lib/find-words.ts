import { plainLetters } from "@omnitwin/types";

/** Without the marks that one person types and another leaves out: "O'Neill" is found as "oneill" as well. */
const asLooked = (words: string): string => plainLetters(words).replace(/['\u2018\u2019`\u00B4]/gu, "");

/**
 * What tells whether words hold all that somebody typed into a search: each of
 * them, in any order, with or without its accents and however many spaces
 * stand between them. Null where nothing was typed.
 */
export function finder(typed: string): ((words: string) => boolean) | null {
  const looked = asLooked(typed).split(/[\s,]+/u).filter((word) => word !== "");
  return looked.length === 0 ? null : (words) => { const plain = asLooked(words); return looked.every((word) => plain.includes(word)); };
}
