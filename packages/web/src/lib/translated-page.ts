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
// back, for the browser to translate again. In a page nobody translated none
// of this comes up, and React's own changes are not even looked at. Should a
// part be gone there all the same, the fault is ours or an extension's: that
// page stays open too, and the error service hears of it.
// ---------------------------------------------------------------------------

import { reportFailure } from "../observability/failure-reports.js";

interface TreeWriters {
  appendChild: (this: Node, node: Node) => Node;
  insertBefore: (this: Node, node: Node, before: Node | null) => Node;
  removeChild: (this: Node, child: Node) => Node;
}

/** Lets React go on in a page whose texts the browser has replaced. Call once, before the first render. */
export function keepGoingWhenTranslated(): void {
  const standIns = new WeakMap<Node, Node>();
  const taken = new WeakSet<Node>();
  let translated = false;

  const changed = new MutationObserver((records) => {
    for (const { target } of records) {
      const standIn = standIns.get(target);
      if (target.parentNode === null && standIn?.parentNode) standIn.parentNode.replaceChild(target, standIn);
    }
  });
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
  };
  const translation = new MutationObserver(note);
  let looking = false;
  const look = (): void => {
    translation.observe(document, { childList: true, subtree: true });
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
  const writers: TreeWriters = Node.prototype;
  const { appendChild, insertBefore, removeChild } = writers;
  /** A text that is put somewhere else is in the page again: its stand-in goes. */
  const leaveNothingBehind = (node: Node): void => {
    if (!translated || node.parentNode !== null) return;
    const words = standIns.get(node);
    if (words?.parentNode) removeChild.call(words.parentNode, words);
  };
  writers.appendChild = function append(node) {
    lookAway();
    leaveNothingBehind(node);
    return appendChild.call(this, node);
  };
  writers.insertBefore = function insertBeforeWhatStands(node, before) {
    lookAway();
    leaveNothingBehind(node);
    const standing = standingIn(before, this);
    if (before && standing === null) tell("insertBefore", before, this);
    return insertBefore.call(this, node, standing);
  };
  writers.removeChild = function removeWhatStands(child) {
    lookAway();
    const standing = standingIn(child, this);
    if (standing === null) tell("removeChild", child, this);
    else removeChild.call(this, standing);
    return child;
  };
  look();
}
