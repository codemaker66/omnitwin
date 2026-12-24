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
// what goes in front of the text goes in front of the stand-in, and a text
// that changes takes its place back, for the browser to translate again. In
// a page nobody translated none of this comes up.
// ---------------------------------------------------------------------------

interface TreeWriters {
  removeChild: (this: Node, child: Node) => Node;
  insertBefore: (this: Node, node: Node, before: Node | null) => Node;
}

/** Lets React go on in a page whose texts the browser has replaced. Call once, before the first render. */
export function keepGoingWhenTranslated(): void {
  const standIns = new WeakMap<Node, Node>();
  const taken = new WeakSet<Node>();
  /** What stands for a node of React's in `parent`: itself, the translation's words, or nothing any more. */
  const standingIn = (node: Node | null | undefined, parent: Node): Node | null => {
    if (!node || node.parentNode === parent) return node ?? null;
    const words = standIns.get(node);
    return words?.parentNode === parent ? words : null;
  };

  const writers: TreeWriters = Node.prototype;
  const { removeChild, insertBefore } = writers;
  writers.removeChild = function removeWhatStands(child) {
    const standing = standingIn(child, this);
    if (standing !== null) removeChild.call(this, standing);
    return child;
  };
  writers.insertBefore = function insertBeforeWhatStands(node, before) {
    return insertBefore.call(this, node, standingIn(before, this));
  };

  const changed = new MutationObserver((records) => {
    for (const { target } of records) {
      const standIn = standIns.get(target);
      if (target.parentNode === null && standIn?.parentNode) standIn.parentNode.replaceChild(target, standIn);
    }
  });
  new MutationObserver((records) => {
    for (const { addedNodes, removedNodes, previousSibling, nextSibling } of records) {
      for (const gone of removedNodes) {
        if (!(gone instanceof Text) || gone.parentNode !== null) continue;
        // Some put the words beside the text first; a neighbour that already stands for another text is not this one's.
        const words = [...addedNodes, previousSibling, nextSibling].find((node) => node?.nodeName === "FONT" && !taken.has(node));
        if (words === undefined || words === null) continue;
        standIns.set(gone, words);
        taken.add(words);
        changed.observe(gone, { characterData: true });
      }
    }
  }).observe(document, { childList: true, subtree: true });
}
