/** An element's markup without the words that say from when a part of it is
 *  (DayBoardAsRead). A read that fails brings those and nothing else: whatever
 *  can be pressed keeps its place. */
export function withoutMarks(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const mark of copy.querySelectorAll(".dayboard-as-read")) mark.remove();
  return copy.innerHTML;
}

/** Those words, each with the heading whose line it stands on. */
export function marksOf(element: Element): readonly string[] {
  return [...element.querySelectorAll(".dayboard-as-read")].map((mark) =>
    `${mark.closest(".dayboard-as-read-line")?.firstElementChild?.textContent ?? "no heading"}: ${mark.textContent ?? ""}`);
}
