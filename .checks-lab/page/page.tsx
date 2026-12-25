// The page that WebKit's own exchange of words is let loose on: lines of the kinds the app has, each of several texts. ?guard=new|old|none
import { Component, Fragment, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import * as now from "guard-now";
import * as before from "guard-before";

interface Said { done: number; late: boolean; sending: boolean; rooms: readonly string[]; chosen: string | null; live: number; at: string }
const ROOMS = ["Grand Hall. ", "Library. ", "Saloon. ", "Robing Room. ", "Reception Room. "];
/** The states one after the other, the same for every guard and every way: each changes a few things at random. */
function states(count: number): readonly Said[] {
  let seed = 20261225;
  const any = (below: number): number => { seed = (Math.imul(seed, 48271) >>> 0) % 2147483647; return seed % below; };
  const all: Said[] = [{ done: 0, late: false, sending: true, rooms: ROOMS.slice(0, 3), chosen: null, live: 30, at: "13:05" }];
  while (all.length < count) {
    const next = { ...all[all.length - 1] as Said };
    for (let changes = 1 + any(3); changes > 0; changes -= 1) {
      const what = any(7);
      if (what === 0) next.done += 1;
      if (what === 1) next.late = !next.late;
      if (what === 2) next.sending = !next.sending;
      if (what === 3) next.rooms = [...ROOMS].sort(() => any(3) - 1).slice(0, 1 + any(5));
      if (what === 4) next.chosen = next.chosen === null ? "Grand Hall" : null;
      if (what === 5) next.live += 1;
      if (what === 6) next.at = `13:${String(10 + any(40))}`;
    }
    all.push(next);
  }
  return all;
}
const SAID = states(200);
function Lines({ done, late, sending, rooms, chosen, live, at }: Readonly<Said>): ReactNode {
  return <main>
    <h1 data-line="never changes">Today at Trades Hall</h1>
    <p data-line="a word that goes, one put in front, a number">{late && <b>Late. </b>}{sending ? "Sending" : null} your enquiry for {80 + done} guests</p>
    <p data-line="a count">{done} of 2 checks done</p>
    <p data-line="texts that move">{rooms.map((room) => <Fragment key={room}>{room}</Fragment>)}</p>
    <p data-line="words round an element">Doors at <strong>{at}</strong>, <em>{done} of 9</em> ready, {80 + done} guests, live for {live} minutes</p>
    <p data-line="one text, then parts">{chosen === null ? "Choose a room for the dinner" : <><b>{chosen}</b> is chosen for {done} dinner</>}</p>
    <ul data-line="rows">{rooms.map((room, place) => <li key={room}>{room}holds {place + done} dinners</li>)}</ul>
    <select data-line="a choice" aria-label="Room"><option>Grand Hall with {done} dinners</option><option>Library</option></select>
    <label data-line="a line with a field">{done} guests at <b>{at}</b> <input id="field" aria-label="Guests" /></label>
    <p data-line="never changes, of parts">The {"Grand"} Hall and the {"Library"}</p>
  </main>;
}
/** Without a guard the whole view is lost; the app shows its recovery screen then. */
class Kept extends Component<{ readonly children: ReactNode }, { readonly lost: string | null }> {
  override state: { readonly lost: string | null } = { lost: null };
  static getDerivedStateFromError(error: unknown): { readonly lost: string } { return { lost: String(error) }; }
  override render(): ReactNode { return this.state.lost === null ? this.props.children : <p id="lost">{this.state.lost}</p>; }
}
const guard = new URLSearchParams(location.search).get("guard") ?? "new";
if (guard === "new") now.keepGoingWhenTranslated();
if (guard === "old") before.keepGoingWhenTranslated();
const errors: string[] = [], reported: string[] = [];
let now_ = 0;
window.addEventListener("error", (event) => { errors.push(event.message); });
const container = document.getElementById("root");
if (container === null) throw new Error("no root");
const root = createRoot(container);
const read = (within: ParentNode): Record<string, string> => Object.fromEntries([...within.querySelectorAll("[data-line]")].map((line) => [line.getAttribute("data-line") ?? "", line.textContent ?? ""]));
Object.assign(window, {
  reported,
  step(at: number) { now_ = at; flushSync(() => { root.render(<Kept><Lines {...SAID[at] as Said} /></Kept>); }); return "drawn"; },
  type() { document.getElementById("field")?.focus(); return document.activeElement?.id; },
  /** What the page says, and what React would have drawn in one nobody touched. */
  said() {
    const at = now_, clean = document.createElement("div");
    const other = createRoot(clean);
    flushSync(() => { other.render(<Lines {...SAID[at] as Said} />); });
    const truth = read(clean);
    other.unmount();
    return JSON.stringify({ guard, page: read(document), truth, focused: document.activeElement?.id === "field", lost: document.getElementById("lost")?.textContent ?? null, errors, reported });
  },
});
flushSync(() => { root.render(<Kept><Lines {...SAID[0] as Said} /></Kept>); });
document.title = "drawn";
