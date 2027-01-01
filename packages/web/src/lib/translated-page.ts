// ---------------------------------------------------------------------------
// A page the visitor's browser has translated.
//
// Translation in the browser (Chrome's, Edge's, an extension's) takes each
// text out of the page and puts a <font> with the translated words in its
// place. React still holds the text it made. When it then removes that text,
// or puts something in front of it, the page refuses with a NotFoundError,
// because the text is no longer there, and the whole view is lost: a guest
// reading the site in their own language met the recovery screen. When it
// only changes that text, nothing fails, and the old words stay on screen.
//
// So each text's stand-in is remembered. A removal takes the stand-in away,
// what goes in front of the text goes in front of the stand-in, a text that
// is moved leaves no stand-in behind, and one that changes takes its place
// back, for the browser to translate again.
//
// Safari takes all the texts of a paragraph out, those in its bold words too,
// and puts plain ones in, as many as its own sentence needs and in its own
// order (WebKit's TextManipulationController::replace), so none of them stands
// for one of React's. Firefox does the same, but writes its words into the
// page's own texts and leaves out those that it has no use for. There the
// whole paragraph is put back as React drew it before React goes on in it, and
// is the browser's to translate again.
//
// In a page nobody translated none of this comes up, and what React puts in
// or takes out is not even looked at. Should a part be gone there all the same,
// the fault is ours or an extension's: that page stays open too, and the error
// service hears of it.
// ---------------------------------------------------------------------------

import { reportFailure } from "../observability/failure-reports.js";

interface TreeWriters {
  appendChild: (this: Node, node: Node) => Node;
  insertBefore: (this: Node, node: Node, before: Node | null) => Node;
  removeChild: (this: Node, child: Node) => Node;
}

/** An element whose words were exchanged: its children as React drew them, and what each text among them said. */
interface Exchanged {
  readonly drawn: readonly Node[];
  readonly said: ReadonlyMap<Text, string>;
  /** React holds nothing in it: it has one string there, or none, and writes over what stands there without asking for it. */
  readonly isString: boolean;
}

/** React leaves a mark of its own on every element and every text that it holds. One without it nobody will come back for. */
const isHeld = (node: Node): boolean => Object.keys(node).length > 0;

/** What there is in a text, or in an element: its children, and the words of each text among them. */
const inside = (part: Node): readonly unknown[] =>
  part instanceof Text ? [part.data] : [...part.childNodes].flatMap((child): readonly unknown[] => child instanceof Text ? [child, child.data] : [child]);

/** The children that an element had before all this was done to it. */
function childrenBefore(element: Node, done: readonly MutationRecord[]): readonly Node[] {
  let children: readonly Node[] = [...element.childNodes];
  for (const { addedNodes, removedNodes, nextSibling } of [...done].reverse()) {
    const came = [...addedNodes], others = children.filter((child) => !came.includes(child));
    const at = nextSibling === null ? -1 : others.indexOf(nextSibling);
    children = at === -1 ? [...others, ...removedNodes] : [...others.slice(0, at), ...removedNodes, ...others.slice(at)];
  }
  return children;
}

/** Lets React go on in a page whose texts the browser has replaced. Call once, before the first render. */
export function keepGoingWhenTranslated(): void {
  const standIns = new WeakMap<Node, Node>();
  const taken = new WeakSet<Node>();
  /** The paragraph that a text or an element is part of, where parts went and have no stand-ins: every element in it that something was taken from. */
  const exchanged = new WeakMap<Node, Map<Node, Exchanged>>();
  /** What was in each of them once its words had been exchanged. What is in it besides, React has written since. */
  const insideAfter = new WeakMap<Node, readonly unknown[]>();
  const isNewer = (part: Node): boolean => {
    const now = inside(part), then = insideAfter.get(part);
    return now.length !== then?.length || now.some((one, at) => one !== then[at]);
  };
  let translated = false;

  const writers: TreeWriters = Node.prototype;
  const { appendChild, insertBefore, removeChild } = writers;
  /** Puts the whole paragraph back as React drew it, now that React goes on in a part of it. What stands where it should is not moved: it may be a field somebody is typing in. */
  const putBack = (part: Node): void => {
    const paragraph = exchanged.get(part);
    if (paragraph === undefined) return;
    // A string that React has written since, or is about to, is what the line now says there.
    const older = [...paragraph].filter(([element, { isString }]) => !(isString && (isNewer(element) || element === part)));
    paragraph.clear();
    for (const [element, { drawn, said }] of older) {
      for (const [text, before] of said) if (!isNewer(text)) text.data = before;
      for (const node of [...element.childNodes]) if (!drawn.includes(node)) removeChild.call(element, node);
      let next: Node | null = null;
      for (const node of [...drawn].reverse()) {
        if (node.parentNode !== element || node.nextSibling !== next) insertBefore.call(element, node, next);
        next = node;
      }
    }
  };

  const changed = new MutationObserver((records) => {
    // What the browser did is read before this, and what is done here is not taken for its doing.
    lookAway();
    for (const { target } of records) {
      const standIn = standIns.get(target);
      const part = exchanged.has(target) || target.parentNode === null ? target : target.parentNode;
      if ((exchanged.get(part)?.size ?? 0) > 0) {
        if (isNewer(part)) putBack(part);
      } else if (target.parentNode === null && standIn?.parentNode) {
        const { parentNode } = standIn;
        insertBefore.call(parentNode, target, standIn);
        removeChild.call(parentNode, standIn);
      }
    }
  });
  /** Parts that React holds went, nothing stands for each of them by itself, and words came: remembers each paragraph as it was. */
  const remember = (records: readonly MutationRecord[]): void => {
    const steps = new Map<Node, MutationRecord[]>(), takenFrom = new Map<Node, Node>(), saidBefore = new Map<Node, string>();
    // What was taken out counts, too: an element with nothing in it to exchange, or whose words went along as they were. What only got
    // something, a toolbar at the end of the page, is no part of it.
    const touched = new Set<Node>();
    for (const record of records) {
      const { target, oldValue, removedNodes } = record, earlier = steps.get(target);
      if (oldValue !== null) saidBefore.set(target, saidBefore.get(target) ?? oldValue);
      else if (earlier === undefined) steps.set(target, [record]);
      else earlier.push(record);
      for (const node of removedNodes) {
        takenFrom.set(node, target);
        touched.add(target).add(node);
      }
    }
    for (const element of touched) {
      if (element instanceof Text || exchanged.get(element)?.has(element) === true) continue;
      const around = new Set([element]), outside = (part: Node): Node | null => takenFrom.get(part) ?? part.parentNode;
      for (let outer = outside(element); outer !== null && touched.has(outer) && !around.has(outer); outer = outside(outer)) around.add(outer);
      const outermost = [...around].at(-1) ?? element;
      const paragraph = exchanged.get(outermost) ?? new Map<Node, Exchanged>();
      exchanged.set(outermost, paragraph);
      const drawn = childrenBefore(element, steps.get(element) ?? []), texts = drawn.filter((node) => node instanceof Text);
      const isString = !drawn.some(isHeld);
      paragraph.set(element, { drawn, said: new Map(texts.map((text) => [text, saidBefore.get(text) ?? text.data])), isString });
      // The new sentence has no place for it. Out of sight it has its words again, so that React is seen to write over them, be it with none.
      if (isString && !element.isConnected) for (const node of drawn) insertBefore.call(element, node, null);
      for (const part of [element, ...texts]) {
        exchanged.set(part, paragraph);
        insideAfter.set(part, inside(part));
      }
      for (const text of texts) changed.observe(text, { characterData: true });
      if (isString) changed.observe(element, { childList: true, characterData: true, subtree: true });
    }
    translated = true;
  };
  const note = (records: readonly MutationRecord[]): void => {
    for (const { addedNodes, removedNodes, previousSibling, nextSibling } of records) {
      for (const gone of removedNodes) {
        if (!(gone instanceof Text) || gone.parentNode !== null) continue;
        // Some put the words beside the text first; a neighbour that already stands for another text is not this one's.
        const words = [...addedNodes, previousSibling, nextSibling].find((node) => node?.nodeName === "FONT" && !taken.has(node));
        if (words === undefined || words === null) continue;
        standIns.set(gone, words);
        taken.add(words);
        changed.observe(gone, { characterData: true });
        translated = true;
      }
    }
    const went = records.some(({ removedNodes }) => [...removedNodes].some((node) => isHeld(node) && !standIns.get(node)?.parentNode));
    if (went && records.some(({ addedNodes }) => addedNodes.length > 0)) remember(records);
  };
  const translation = new MutationObserver(note);
  let looking = false;
  const look = (): void => {
    translation.observe(document, { childList: true, subtree: true, characterDataOldValue: true });
    looking = true;
  };
  /** Nobody translates between two of React's own changes, so while it draws there is nothing to see, and a long list costs what it did. */
  const lookAway = (): void => {
    if (!looking) return;
    note(translation.takeRecords());
    translation.disconnect();
    looking = false;
    queueMicrotask(look);
  };

  /** What stands for a node of React's in `parent`: itself, the translation's words, or nothing any more. */
  const standingIn = (node: Node | null | undefined, parent: Node): Node | null => {
    if (!node || node.parentNode === parent) return node ?? null;
    const words = standIns.get(node);
    return words?.parentNode === parent ? words : null;
  };
  /** What React looked for is gone, and no translation took it. */
  const tell = (doing: "insertBefore" | "removeChild", missing: Node, parent: Node): void => {
    if (!translated) reportFailure("page-not-as-drawn", { doing, missing: missing.nodeName.toLowerCase(), within: parent.nodeName.toLowerCase() });
  };
  /** A text that is put somewhere else is in the page again: its stand-in goes. */
  const leaveNothingBehind = (node: Node): void => {
    if (!translated || node.parentNode !== null) return;
    const words = standIns.get(node);
    if (words?.parentNode) removeChild.call(words.parentNode, words);
  };
  const beforeReactGoesOnIn = (paragraph: Node): void => {
    lookAway();
    if (translated) putBack(paragraph);
  };
  writers.appendChild = function append(node) {
    beforeReactGoesOnIn(this);
    leaveNothingBehind(node);
    return appendChild.call(this, node);
  };
  writers.insertBefore = function insertBeforeWhatStands(node, before) {
    beforeReactGoesOnIn(this);
    leaveNothingBehind(node);
    const standing = standingIn(before, this);
    if (before && standing === null) tell("insertBefore", before, this);
    return insertBefore.call(this, node, standing);
  };
  writers.removeChild = function removeWhatStands(child) {
    beforeReactGoesOnIn(this);
    const standing = standingIn(child, this);
    if (standing === null) tell("removeChild", child, this);
    else removeChild.call(this, standing);
    return child;
  };
  look();
}
