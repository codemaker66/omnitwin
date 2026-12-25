import { createElement as h, Fragment, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { keepGoingWhenTranslated as looksAway } from "../../packages/web/src/lib/translated-page.js";
import { keepGoingWhenTranslated as looksAlways } from "./translated-page.v2.js";

// Lab only: what the guard costs a page that nobody translated. The same rows drawn, changed and removed through React.
const guards: Record<string, () => void> = { none: () => undefined, "none again": () => undefined, looksAway, looksAlways };
const later = (): Promise<void> => new Promise((done) => { requestAnimationFrame(() => { setTimeout(done, 0); }); });

function Rows({ count, guests }: { readonly count: number; readonly guests: number }): ReactNode {
  return h("ul", null, Array.from({ length: count }, (_, row) => h("li", { key: row }, h("b", null, `Row ${String(row)}`), " for ", guests, " guests")));
}

declare global { interface Window { churn: (guard: string, rows: number, times: number) => Promise<Record<string, number[]>>; order: () => Promise<string[]> } }

window.churn = async (guard, rows, times) => {
  guards[guard]?.();
  const place = document.createElement("div"); document.body.append(place);
  const root = createRoot(place);
  const took: Record<string, number[]> = { draw: [], change: [], remove: [], all: [] };
  const step = async (name: string, count: number, guests: number): Promise<number> => {
    await later();
    const from = performance.now();
    flushSync(() => { root.render(h(Rows, { count, guests })); });
    await Promise.resolve(); await Promise.resolve(); // what is told of the changes is told now
    const ms = performance.now() - from;
    took[name]?.push(ms);
    return ms;
  };
  flushSync(() => { root.render(h(Rows, { count: 0, guests: 0 })); });
  for (let time = 0; time < times; time += 1) took["all"]?.push(await step("draw", rows, 80) + await step("change", rows, 95) + await step("remove", 0, 95));
  return took;
};

window.order = async () => {
  looksAway();
  const place = document.createElement("p"); document.body.append(place);
  const root = createRoot(place), said: string[] = [];
  const draw = async (rooms: readonly string[]): Promise<void> => { flushSync(() => { root.render(rooms.map((room) => h(Fragment, { key: room }, room))); }); await later(); said.push(place.innerText); };
  await draw(["Grand Hall.", "Library.", "Saloon."]);
  for (const text of [...place.childNodes]) { const tag: string = "font"; const words = document.createElement(tag); words.textContent = `(${text.textContent ?? ""})`; text.replaceWith(words); }
  await later(); said.push(place.innerText);
  await draw(["Library.", "Grand Hall.", "Saloon."]);
  await draw(["Saloon.", "Library.", "Grand Hall."]);
  return said;
};
