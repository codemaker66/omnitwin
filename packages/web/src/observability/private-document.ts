// Opening guest seating inside the editor leaves the router on the same page.
// A one-way signal covers this load, including a return from the back/forward
// cache, without changing the visitor's preference or affecting other tabs.
const privacy = new AbortController();
export const privateDocumentSignal = privacy.signal;

export function markPrivateDocument(): void {
  privacy.abort();
}
