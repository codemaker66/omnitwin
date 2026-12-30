/**
 * What follows a guest's surname: letters of an honour, an office or a degree
 * ("OBE"), a suffix ("Jr"), or a note in brackets ("(plus one)"). None of it is
 * the surname, so the A to Z and a seat's initials look past it. Left out on
 * purpose: letters that are a surname when a list is typed in capitals (MA, BA,
 * MBA, MENG, RIBA), and the words Senior and Junior.
 */

/** Letters after a name, without full stops. Written so, or all in capitals: "Kc" and "Md" are names. */
const LETTERS: ReadonlySet<string> = new Set([
  "BEM", "MBE", "OBE", "CBE", "KBE", "DBE", "GBE", "MVO", "LVO", "CVO", "KCVO", "DCVO", "GCVO", "RVM",
  "CB", "KCB", "DCB", "GCB", "CMG", "KCMG", "DCMG", "GCMG", "KG", "KT", "CH", "VC", "GC", "GM", "MC", "MM",
  "DSO", "DSC", "DFC", "AFC", "QPM", "KPM", "QVRM", "TD", "VR", "ADC", "DL", "JP", "QC", "KC", "WS", "MP", "MSP", "MEP",
  "FRS", "FRSE", "FRSA", "FRCS", "FRCP", "FRCGP", "FRCA", "FRICS", "MRICS", "FSA", "FCA",
  "MD", "MBChB", "MBCHB", "BSc", "BSC", "MSc", "MSC", "BEng", "MEng", "PhD", "PHD", "DPhil", "DPHIL", "MPhil", "MPHIL", "LLB", "LLM",
]);
const SUFFIX = /^(?:(?:jr|jnr|sr|snr|esq)|II|III|IV)$/u;
const BRACKETS: Readonly<Record<string, string>> = { ")": "(", "]": "[" };

export function wordsOf(name: string): readonly string[] {
  return name.split(/\s+/u).filter((word) => word !== "");
}

/** Where what stands last before `end` begins, when it is something after a name; else null. The first word never is. */
function lastPart(words: readonly string[], end: number): number | null {
  const last = words[end - 1];
  if (last === undefined || end < 2) return null;
  const opening = BRACKETS[last.slice(-1)];
  if (opening !== undefined) {
    for (let at = end - 1; at > 0; at -= 1) if (words[at]?.startsWith(opening) === true) return at;
    return null;
  }
  const bare = last.replace(/[.,]/gu, "");
  if (SUFFIX.test(bare) || SUFFIX.test(bare.toLowerCase())) return end - 1;
  // The second of two words is the surname, whatever it looks like: "Sandeep KC", and "MORAG BEM" in a list typed in capitals.
  return LETTERS.has(bare) && end > 2 ? end - 1 : null;
}

/** A name as its surname and given names stand in it, and the words after it, in order. */
export function nameAndAfter(name: string): { readonly name: string; readonly after: readonly string[] } {
  const words = wordsOf(name);
  let end = words.length;
  for (let from = lastPart(words, end); from !== null; from = lastPart(words, end)) end = from;
  const before = words.slice(0, end).join(" ").replace(/\s*,$/u, "");
  return end === words.length || before === "" ? { name, after: [] } : { name: before, after: words.slice(end) };
}
