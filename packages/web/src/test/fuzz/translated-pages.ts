// ---------------------------------------------------------------------------
// Random pages that a browser translates while React goes on changing them.
//
// Each page is drawn twice: once where a stand-in for a browser's translation
// exchanges the words between React's changes, and once where nobody does.
// Every line of the first has to say what the second says, and a line that the
// guard (lib/translated-page.ts) puts back has to be as React drew it, element
// for element. The stand-ins do to a page what the browsers' own sources do.
//
// e2e/fuzz/translated.fuzz.ts runs it in Chromium, Firefox and WebKit.
// ---------------------------------------------------------------------------

import { createElement, Fragment, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { keepGoingWhenTranslated } from "../../lib/translated-page.js";
import { dice, type Dice } from "./seeded.js";

/**
 * How a translation exchanges a line's words. "font": Chrome and Edge put one element with other words where each text stood, at once, beside
 * it before it goes or after it has gone. "parts" and "sentence": Safari takes everything out and puts new texts in, several or a single one.
 * "own texts": Firefox writes its words into the page's own texts and leaves out those it has no use for.
 */
export type Way = "font" | "font first" | "font then" | "parts" | "sentence" | "own texts";

/** A text with a key of its own, so that React moves it. */
interface Moving { readonly key: number; readonly text: string }
interface Box { readonly key: number; readonly tag: string; readonly parts: readonly Part[] }
type Part = string | Moving | Box;

const isBox = (part: Part): part is Box => typeof part !== "string" && "tag" in part;

/** Makes lines, and changes them, with words that never come twice. */
function maker(roll: Dice): { readonly line: () => Box; readonly change: (line: Box) => Box } {
  let made = 0;
  const next = (): number => { made += 1; return made; };
  const word = (): string => `${roll.pick(["hall", "guests", "of", "ready", "dinner", "at", "13:05", "booked"])}${String(next())} `;
  const part = (depth: number): Part => {
    if (roll.chance(0.5)) return word();
    return roll.chance(0.4) ? { key: next(), text: word() } : box(roll.pick(["b", "i", "strong", "em"]), depth + 1);
  };
  /** Half of the bold words are one string, which React writes without holding a text of it. */
  const box = (tag: string, depth: number): Box => ({
    key: next(), tag, parts: depth > 0 && (depth > 2 || roll.chance(0.5)) ? [word()] : Array.from({ length: roll.between(1, 4) }, () => part(depth)),
  });
  /** What a page does to a line: another word, one part more or fewer, two that change places, one string where several parts were or the other way round. */
  const change = (one: Box, depth: number): Box => {
    const parts = [...one.parts], at = roll.between(0, Math.max(0, parts.length - 1)), was = parts[at];
    if (was === undefined) return { ...one, parts: [word()] };
    if (isBox(was) && roll.chance(0.6)) { parts[at] = change(was, depth + 1); return { ...one, parts }; }
    const other = roll.between(0, parts.length - 1);
    switch (roll.between(0, 5)) {
      case 0: parts.splice(at, 1); break;
      case 1: parts.splice(other, 0, part(depth)); break;
      case 2: parts[at] = parts[other] ?? was; parts[other] = was; break;
      case 3: return { ...one, parts: parts.length === 1 ? [word(), part(depth)] : [word()] };
      default: parts[at] = typeof was === "string" || isBox(was) ? word() : { ...was, text: word() };
    }
    return { ...one, parts };
  };
  return { line: () => box("p", 0), change: (line) => change(line, 0) };
}

const draw = (box: Box): ReactNode => createElement(box.tag, { key: box.key }, ...box.parts.map((part) => {
  if (typeof part === "string") return part;
  return isBox(part) ? draw(part) : createElement(Fragment, { key: part.key }, part.text);
}));

function mixed<T>(roll: Dice, list: readonly T[]): readonly T[] {
  const left = [...list], out: T[] = [];
  while (left.length > 0) out.push(...left.splice(roll.between(0, left.length - 1), 1));
  return out;
}
const textsIn = (node: Node): readonly Text[] => [...node.childNodes].flatMap((child) => child instanceof Text ? [child] : textsIn(child));
const elementsIn = (node: Node): readonly Node[] => [...node.childNodes].flatMap((child) => child instanceof Text ? [] : [child, ...elementsIn(child)]);

function putFonts(root: Node, way: Way): void {
  for (const child of [...root.childNodes]) {
    if (child.nodeName === "FONT") continue;
    if (!(child instanceof Text)) { putFonts(child, way); continue; }
    const tag: string = "font", words = document.createElement(tag), next = child.nextSibling;
    words.textContent = `(${child.data})`;
    if (way === "font") { child.replaceWith(words); continue; }
    if (way === "font first") child.after(words);
    child.remove();
    if (way === "font then") root.insertBefore(words, next);
  }
}

/** New words go only where a text of the line was before, beside it or in its bold word. An element that gets none stays out. */
function putNewTexts(roll: Dice, line: Node, way: Way): void {
  const texts = textsIn(line), elements = elementsIn(line), said = texts.map((text) => text.data);
  const around = new Map([...texts, ...elements].map((part) => [part, part.parentNode ?? line] as const)), outside = (part: Node): Node => around.get(part) ?? line;
  const [first, ...others] = new Set((way === "sentence" ? texts.slice(0, 1) : mixed(roll, texts)).map(outside));
  if (first === undefined) return;
  const places = [first, ...others.filter(() => roll.chance(0.75))], needed = new Set<Node>();
  for (const place of places) for (let part = place; part !== line; part = outside(part)) needed.add(part);
  for (const part of mixed(roll, [...texts, ...elements])) part.parentNode?.removeChild(part);
  const put = (place: Node, part: Node): void => { place.insertBefore(part, place.childNodes[roll.between(0, place.childNodes.length)] ?? null); };
  for (const element of elements) if (needed.has(element)) put(outside(element), element);
  places.forEach((place, at) => {
    const words = said.splice(0, at === places.length - 1 ? said.length : Math.max(1, Math.floor(said.length / (places.length - at))));
    put(place, document.createTextNode(`(${words.join("")})`));
  });
}

/** Its texts are used in their order, its elements come wherever the new sentence has them. */
function writeIntoOwnTexts(roll: Dice, element: Node): void {
  const parts = [...element.childNodes], texts = parts.filter((part) => part instanceof Text), others = parts.filter((part) => !(part instanceof Text));
  const said = texts.map((text) => text.data), used = texts.slice(0, texts.length === 0 ? 0 : roll.between(1, texts.length)), rest = [...mixed(roll, others)];
  for (const part of parts) part.remove();
  used.forEach((text, at) => { text.data = `(${said.slice(at, at === used.length - 1 ? undefined : at + 1).join("")})`; });
  while (used.length + rest.length > 0) {
    const part = (rest.length === 0 || (used.length > 0 && roll.chance(0.5)) ? used : rest).shift();
    if (part !== undefined) element.appendChild(part);
  }
  for (const other of others) writeIntoOwnTexts(roll, other);
}

/** What a line says, in whatever order: a new sentence has its own, and marks what it says. */
const saidIn = (line: Element): string => (line.textContent ?? "").split(/[()\s]+/u).filter((word) => word !== "").sort().join(" ");

export interface RandomPages {
  readonly translations: number;
  /** Lines that were as React drew them after its change, and lines that were still as the browser had left them. */
  readonly asDrawn: number;
  readonly asLeft: number;
  /** What a page did just before, and what one of its lines said and should have said. */
  readonly wrong: readonly string[];
}

/** Tries pages from `seed` on, each translated in some of `ways`. Without the guard, to see what it is for. */
export async function tryRandomPages(seed: number, pages: number, ways: readonly [Way, ...Way[]], guarded = true): Promise<RandomPages> {
  const own: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(Node.prototype), RealObserver = MutationObserver, watching: MutationObserver[] = [], wrong: string[] = [];
  // Every guard watches the page for as long as the page lives, so the last page's is sent away before the next.
  globalThis.MutationObserver = class extends RealObserver {
    constructor(tell: MutationCallback) { super(tell); watching.push(this); }
  };
  /** A page hears of its own changes before anything else happens in it, and a browser translates in a turn of its own. */
  const turn = (): Promise<void> => new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); done(); };
    port2.postMessage(null);
  });
  let translations = 0, asDrawn = 0, asLeft = 0;
  for (let page = seed; page < seed + pages && wrong.length < 5; page += 1) {
    const roll = dice(page), make = maker(roll), container = document.createElement("div"), untouched = document.createElement("div");
    let lines: readonly Box[] = Array.from({ length: roll.between(1, 3) }, make.line), before = "";
    if (guarded) keepGoingWhenTranslated();
    document.body.append(container);
    const root = createRoot(container), truth = createRoot(untouched), left = new Map<Element, string>();
    const say = (what: string): void => { wrong.push(`page ${String(page)}: ${what}; before: ${before}; now: ${container.innerHTML}`); };
    try {
      flushSync(() => { root.render(lines.map(draw)); });
      for (let step = 0; step < 8 && wrong.length === 0; step += 1) {
        await turn();
        if (roll.chance(0.8)) {
          const way = roll.pick(ways), guardedNow: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(Node.prototype);
          before = container.innerHTML;
          Object.defineProperties(Node.prototype, own);
          for (const line of [...container.children]) {
            // Safari and Firefox leave a line alone that they have translated, until the page changes it.
            if (roll.chance(0.3) || (!way.startsWith("font") && (line.textContent ?? "").includes("("))) continue;
            if (way.startsWith("font")) putFonts(line, way);
            else if (way === "own texts") writeIntoOwnTexts(roll, line);
            else putNewTexts(roll, line, way);
          }
          Object.defineProperties(Node.prototype, guardedNow);
          translations += 1;
          const given = container.innerHTML;
          for (const line of container.children) left.set(line, line.innerHTML);
          await turn();
          if (container.innerHTML !== given) say(`undid a translation (${way}) at once, which left ${given}`);
        }
        const at = roll.between(0, lines.length - 1);
        lines = roll.chance(0.1) ? mixed(roll, lines) : lines.map((line, n) => {
          let changed = line;
          if (n === at) for (let changes = roll.between(1, 3); changes > 0; changes -= 1) changed = make.change(changed);
          return changed;
        });
        flushSync(() => { root.render(lines.map(draw)); });
        await turn();
        flushSync(() => { truth.render(lines.map(draw)); });
        for (const [n, line] of [...untouched.children].entries()) {
          const have = container.children[n];
          if (have?.innerHTML === line.innerHTML) asDrawn += 1;
          // One <font> for one text goes by itself. In the other ways a line is as the browser left it or as React drew it, and nothing between.
          else if (have !== undefined && saidIn(have) === saidIn(line) && (ways[0].startsWith("font") || left.get(have) === have.innerHTML)) asLeft += 1;
          else say(`line ${String(n)} should be ${line.innerHTML}`);
        }
      }
      flushSync(() => { root.unmount(); truth.unmount(); });
    } catch (error) { say(String(error)); }
    container.remove();
    // It looks at the page again once React has drawn: only then can it be sent away.
    await turn();
    Object.defineProperties(Node.prototype, own);
    for (const guard of watching.splice(0)) guard.disconnect();
  }
  globalThis.MutationObserver = RealObserver;
  return { translations, asDrawn, asLeft, wrong };
}
