// ---------------------------------------------------------------------------
// A page the visitor's browser has translated.
//
// Translation in the browser (Chrome's, Edge's, an extension's) takes each
// text out of the page and puts a <font> with the translated words in its
// place. React still holds the text it made. When it then removes that text,
// or puts something in front of it, the page refuses with a NotFoundError,
// because the text is no longer there, and the whole view is lost: a guest
// reading the site in their own language met the recovery screen.
//
// So a removal of what has already gone does nothing, and what was to go in
// front of it goes to the end of its parent. The words the translation left
// may then stay beside the new ones until the view is next drawn; the page
// stays in use. In a page nobody translated neither case comes up.
// ---------------------------------------------------------------------------

interface TreeWriters {
  removeChild: (this: Node, child: Node) => Node;
  insertBefore: (this: Node, node: Node, before: Node | null) => Node;
}

/** Lets React go on in a page whose texts something else has replaced. Call once, before the first render. */
export function keepGoingWhenTranslated(): void {
  const writers: TreeWriters = Node.prototype;
  const { removeChild, insertBefore } = writers;
  writers.removeChild = function removeIfThere(child) {
    return child.parentNode === this ? removeChild.call(this, child) : child;
  };
  writers.insertBefore = function insertWhereItCan(node, before) {
    return insertBefore.call(this, node, before?.parentNode === this ? before : null);
  };
}
