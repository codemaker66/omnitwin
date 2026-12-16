import { within } from "@testing-library/react";

// ---------------------------------------------------------------------------
// A control is named by the words on it (WCAG 2.5.3, label in name). Someone
// who works by voice says what they see ("click Find", "click 24 In use"),
// and the browser looks for those words in the control's accessible name. So
// a name holds the words the control shows, unbroken and in their order (the
// rule engine's own test); the controls repaired here put them first, and say
// whatever a screen reader should hear besides after them.
//
// The words a control shows are its text, less what is drawn for no one: the
// `vv-sr-only` words (said after the visible ones), hidden elements and a
// printed key. Text marked aria-hidden still counts: it is on the screen,
// which is the point. One mark alone takes shown words out of the test:
// `data-unspoken`, on an aria-hidden element a row draws for the eye and says
// otherwise or not at all (a short date tile whose whole date is said, a
// cut-off message, an avatar's initials). It is refused anywhere else. The test
// document draws no style sheet, so words a narrow window keeps off the screen
// count here as shown: the name must hold them anyway (and the sheets' own
// cases hold that such words are clipped, never removed).
// ---------------------------------------------------------------------------

const NAMED_ROLES = ["button", "link", "tab", "menuitem", "option", "checkbox", "radio", "switch"] as const;

function shownText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (!(node instanceof Element)) return "";
  // A key printed beside a control (Find's "Ctrl K") is a hint, not its label:
  // the shortcut is named by aria-keyshortcuts.
  if (node.hasAttribute("hidden") || node.classList.contains("vv-sr-only") || node.tagName === "KBD") return "";
  if (node.hasAttribute("data-unspoken")) {
    if (node.getAttribute("aria-hidden") !== "true") throw new Error(`data-unspoken on an element a screen reader still reads: ${node.outerHTML.slice(0, 120)}`);
    return "";
  }
  let text = "";
  for (const child of Array.from(node.childNodes)) text += shownText(child);
  return text;
}

/** Words as a person would say them: lower case, letters and digits only. */
export function wordsOf(text: string): string[] {
  return text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
}

/** The words a control shows, in document order. */
export function shownWords(element: Element): string[] {
  return wordsOf(shownText(element));
}

/**
 * Whether a name holds the shown words unbroken, in their order, as whole
 * words: "New" is not held by "Renewal". Compared letter by letter inside the
 * run, so that where the test's document puts a space between two pieces of a
 * control does not decide the answer, but the run must start and end where
 * the name's own words do.
 */
export function holdsWords(name: string, shown: readonly string[]): boolean {
  const target = shown.join("");
  if (target === "") return true;
  const words = wordsOf(name);
  const starts = new Set<number>();
  const ends = new Set<number>();
  let at = 0;
  for (const word of words) { starts.add(at); at += word.length; ends.add(at); }
  const joined = words.join("");
  for (let index = joined.indexOf(target); index >= 0; index = joined.indexOf(target, index + 1)) {
    if (starts.has(index) && ends.has(index + target.length)) return true;
  }
  return false;
}

export interface NameFault {
  readonly shows: string;
  readonly named: string;
}

/**
 * Every control inside `container` whose accessible name does not hold the
 * words it shows, unbroken and in their order. Empty when each one can be
 * called by what it says.
 */
export function namesMissingTheirWords(container: HTMLElement): NameFault[] {
  const faults: NameFault[] = [];
  for (const role of NAMED_ROLES) {
    within(container).queryAllByRole(role, {
      name: (name, element) => {
        const shown = shownWords(element);
        if (!holdsWords(name, shown)) {
          faults.push({ shows: shown.join(" "), named: name });
        }
        return false;
      },
    });
  }
  return faults;
}

/** A row of a desk's ledger, found by the title it shows. */
export function rowTitled(title: string): (name: string, element: Element) => boolean {
  return (_name, element) => element.classList.contains("enq-row")
    && (element.querySelector(".enq-row__title")?.textContent ?? "").trim() === title;
}

/** The accessible name a control is given, as a screen reader would hear it. */
export function nameOf(element: HTMLElement, role: (typeof NAMED_ROLES)[number] = "button"): string {
  const seen: { name: string | null } = { name: null };
  within(element.ownerDocument.body).queryAllByRole(role, {
    name: (name, candidate) => {
      if (candidate === element) seen.name = name;
      return false;
    },
  });
  if (seen.name === null) throw new Error(`no ${role} is that element`);
  return seen.name;
}

/** What a control's description says: the text of the elements it names in
 *  aria-describedby, drawn or not. */
export function describedBy(element: Element | null | undefined): string {
  if (element === null || element === undefined) return "";
  return (element.getAttribute("aria-describedby") ?? "").split(/\s+/u).filter(Boolean)
    .map((id) => element.ownerDocument.getElementById(id)?.textContent?.trim() ?? "").join(" ");
}

/** The same test for controls already in hand (a ledger's rows). */
export function namesMissingTheirWordsAmong(controls: readonly HTMLElement[], role: (typeof NAMED_ROLES)[number] = "button"): NameFault[] {
  const faults: NameFault[] = [];
  for (const control of controls) {
    const shown = shownWords(control);
    const named = nameOf(control, role);
    if (!holdsWords(named, shown)) faults.push({ shows: shown.join(" "), named });
  }
  return faults;
}
