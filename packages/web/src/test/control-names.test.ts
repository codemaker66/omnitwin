import { afterEach, describe, expect, it } from "vitest";
import { holdsWords, namesMissingTheirWords, shownWords } from "./control-names.js";

// The guard that every staff surface's names are checked with: what it counts
// as shown, and what it counts as held.

afterEach(() => { document.body.innerHTML = ""; });

function mount(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  return host;
}

describe("the names guard", () => {
  it("holds whole words only: New is not held inside Renewal", () => {
    expect(holdsWords("Renewal, 3", ["new"])).toBe(false);
    expect(holdsWords("3 Renewals", ["3", "renewal"])).toBe(false);
    expect(holdsWords("3 New", ["3", "new"])).toBe(true);
    expect(holdsWords("Client 7 New, Saturday 13 March 2027", ["client", "7", "new"])).toBe(true);
  });

  it("counts words marked aria-hidden as shown, and finds the name that drops them", () => {
    const host = mount(`<button aria-label="New"><span aria-hidden="true">3</span> New</button>`);
    expect(namesMissingTheirWords(host)).toEqual([{ shows: "3 new", named: "New" }]);
  });

  it("leaves out only words a row marks as drawn for the eye alone", () => {
    const host = mount(`<button><span aria-hidden="true" data-unspoken>Sat 13 Mar</span> Client 7</button>`);
    expect(shownWords(host.querySelector("button") ?? host)).toEqual(["client", "7"]);
    expect(namesMissingTheirWords(host)).toEqual([]);
  });

  it("refuses the mark on words a screen reader still reads", () => {
    const host = mount(`<button><span data-unspoken>Sat 13 Mar</span> Client 7</button>`);
    expect(() => namesMissingTheirWords(host)).toThrow(/data-unspoken on an element a screen reader still reads/u);
  });
});
