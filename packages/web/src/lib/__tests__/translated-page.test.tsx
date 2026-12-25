import { Fragment, type ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({ captureWarning: vi.fn((_message: string, _tags: Readonly<Record<string, string>>) => Promise.resolve()) }));
vi.mock("../../observability/sentry.js", () => sentry);

const { resetFailureReportsForTests } = await import("../../observability/failure-reports.js");
const { keepGoingWhenTranslated } = await import("../translated-page.js");

const own: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(Node.prototype);

/** Every guard watches the page for as long as the page lives. One left over from an earlier case would do the work of the one that is tried. */
const watching: MutationObserver[] = [];
vi.stubGlobal("MutationObserver", class extends MutationObserver {
  constructor(tell: MutationCallback) {
    super(tell);
    watching.push(this);
  }
});

/** What Chrome's and Edge's translation does: each text goes, and a <font> with other words is put where it stood; or beside it first, or once it has gone. */
function swapForFonts(root: Node, when: "at once" | "first" | "then" = "at once"): void {
  for (const child of [...root.childNodes]) {
    if (!(child instanceof Text)) { swapForFonts(child, when); continue; }
    const tag: string = "font";
    const words = document.createElement(tag), next = child.nextSibling;
    words.textContent = `(${child.data})`;
    if (when === "at once") { child.replaceWith(words); continue; }
    if (when === "first") child.after(words);
    child.remove();
    if (when === "then") root.insertBefore(words, next);
  }
}

/**
 * What Safari's does (WebKit's TextManipulationController::replace): the texts of a paragraph go one by one, in no order, and so does
 * an element between them, which comes back. Then plain texts go in, as many as the new sentence has parts and in its own order.
 */
function swapAsSafariDoes(paragraph: Node): void {
  const parts = [...paragraph.childNodes], elements = parts.filter((part) => !(part instanceof Text));
  const words = parts.flatMap((part) => part instanceof Text ? [part.data] : []).reverse();
  for (const every of [1, 0]) parts.forEach((part, at) => { if (at % 2 === every) part.remove(); });
  for (const said of words.length > 0 ? [words.slice(0, 2).join(""), ...words.slice(2)] : []) paragraph.appendChild(document.createTextNode(`(${said})`));
  for (const element of elements) paragraph.appendChild(element);
  for (const element of elements) swapAsSafariDoes(element);
}

/**
 * What Firefox's does (its translations-document's updateElement): every part of a paragraph goes, and then come back the elements and as
 * many of the page's own texts as the new sentence needs, with the new words in them. A browser tells of what is done in a part that is out
 * of the page, too, and happy-dom does not: so the words are written and the inner parts done first here. Each text is written twice, which
 * nothing says a browser never does.
 */
function swapAsFirefoxDoes(paragraph: Node, needed = 1): void {
  const parts = [...paragraph.childNodes], elements = parts.filter((part) => !(part instanceof Text));
  const texts = parts.filter((part) => part instanceof Text), again = texts.slice(0, needed), said = texts.map((text) => text.data);
  again.forEach((text, at) => { text.data = "("; text.data = `(${said.slice(at, at === again.length - 1 ? undefined : at + 1).join("")})`; });
  for (const element of elements) swapAsFirefoxDoes(element, needed);
  for (const part of parts) part.remove();
  for (const part of [...again, ...elements]) paragraph.appendChild(part);
}

/** Safari's, where the new sentence has one part only: a bold word in it is said there, and its element does not come back. */
function swapForOneSentence(paragraph: Node): void {
  const words = paragraph.textContent ?? "";
  const takeOut = (element: Node): void => {
    for (const part of [...element.childNodes]) { if (part.nodeName !== "INPUT") takeOut(part); part.remove(); if (part.nodeName === "INPUT") paragraph.appendChild(part); }
  };
  takeOut(paragraph);
  paragraph.insertBefore(document.createTextNode(`(${words})`), paragraph.firstChild);
}

/**
 * Changes the page as a browser does by itself: once the page's own scripts have ended, never straight after React has drawn, and without
 * the page's own insertBefore and removeChild. happy-dom's replaceWith, remove and textContent go through them, where no browser's do,
 * and would pass for a change that React asked for, so they are as they were meanwhile.
 */
async function natively(change: () => void): Promise<void> {
  await seen();
  const guarded: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(Node.prototype);
  Object.defineProperties(Node.prototype, own);
  change();
  Object.defineProperties(Node.prototype, guarded);
  await seen();
}

async function translate(root: Node, swap: (root: Node) => void = swapForFonts): Promise<void> {
  await natively(() => { swap(root); });
}

/** A page hears of its own changes once the script that made them has ended. */
async function seen(): Promise<void> {
  await Promise.resolve();
}

interface Line { readonly sending: boolean; readonly late: boolean; readonly guests: number; readonly first?: string }
const FIRST: Line = { sending: true, late: false, guests: 80 };

/** A line with a word that comes and goes, one that is put in front of a text, and a number that changes. */
function Status({ sending, late, guests, first = "Sending" }: Line): ReactNode {
  return <p data-testid="status">{late && <b>Late.</b>}{sending ? first : null} your enquiry for {guests} guests</p>;
}

/** Rooms in a line, each a text of its own that moves with its key. */
function Rooms({ order }: { readonly order: readonly string[] }): ReactNode {
  return <p data-testid="rooms">{order.map((room) => <Fragment key={room}>{room}</Fragment>)}</p>;
}

/** A bold word that React writes without holding its text, a bold count whose texts it holds, and a field in the line itself. */
function Doors({ at, ready, guests }: { readonly at: ReactNode; readonly ready: number; readonly guests: number }): ReactNode {
  return <label data-testid="doors">Doors at <strong>{at}</strong>, <em>{ready} of 2</em> rooms ready, {guests} guests <input /></label>;
}
const DOORS = { at: "13:05", ready: 0, guests: 80 };

/** A line of bold words alone. React holds no text of it. */
function Open({ rooms }: { readonly rooms: readonly string[] }): ReactNode {
  return <p data-testid="open">{rooms.map((room, at) => <b key={at}>{room}</b>)}</p>;
}

afterEach(async () => {
  cleanup();
  Object.defineProperties(Node.prototype, own);
  await seen();
  for (const guard of watching.splice(0)) guard.disconnect();
  resetFailureReportsForTests();
  sentry.captureWarning.mockClear();
});

// That such a page is lost without this, recovery screen and all, only a real browser shows: e2e/day-board.spec.ts.
describe("a page the browser has translated", () => {
  it.each([
    ["takes a word away", { ...FIRST, sending: false }, "( your enquiry for )(80)( guests)"],
    ["puts something in front of a word", { ...FIRST, late: true }, "Late.(Sending)( your enquiry for )(80)( guests)"],
    ["changes a number", { ...FIRST, guests: 95 }, "(Sending)( your enquiry for )95( guests)"],
  ])("says what it now says when React %s", async (_what, next, line) => {
    keepGoingWhenTranslated();
    const view = render(<Status {...FIRST} />);
    await translate(screen.getByTestId("status"));
    view.rerender(<Status {...next} />);
    await seen();
    expect(screen.getByTestId("status").textContent).toBe(line);
    cleanup();
    expect(screen.queryByTestId("status")).toBeNull();
    expect(sentry.captureWarning).not.toHaveBeenCalled();
  });

  it.each([
    ["beside it first", "first", "( your enquiry for )95( guests)"],
    ["in once it has gone, and then has the whole line as React drew it", "then", " your enquiry for 95 guests"],
  ] as const)("knows a text's own words from its neighbour's when they are put %s", async (_where, when, now) => {
    keepGoingWhenTranslated();
    const view = render(<Status {...FIRST} />);
    const line = screen.getByTestId("status");
    await translate(line, (root) => { swapForFonts(root, when); });
    view.rerender(<Status {...FIRST} sending={false} guests={95} />);
    await seen();
    expect(line.textContent).toBe(now);
    await translate(line, (root) => { swapForFonts(root, when); });
    view.rerender(<Status {...FIRST} sending={false} guests={110} />);
    await seen();
    expect(line.textContent).toContain("110");
    expect(line.textContent).not.toMatch(/80|95/u);
  });

  it.each([
    ["to the end", ["Saloon.", "Grand Hall.", "Library."], "(Saloon.)Grand Hall.Library."],
    ["in front of another", ["Library.", "Grand Hall.", "Saloon."], "(Library.)Grand Hall.(Saloon.)"],
  ])("leaves no words behind where React moves a text %s", async (_where, order, line) => {
    keepGoingWhenTranslated();
    const view = render(<Rooms order={["Grand Hall.", "Library.", "Saloon."]} />);
    await translate(screen.getByTestId("rooms"));
    view.rerender(<Rooms order={order} />);
    await seen();
    expect(screen.getByTestId("rooms").textContent).toBe(line);
  });

  it("translates a changed number again, and changes it again", async () => {
    keepGoingWhenTranslated();
    const view = render(<Status {...FIRST} />);
    const line = screen.getByTestId("status");
    await translate(line);
    view.rerender(<Status {...FIRST} guests={95} />);
    await seen();
    await translate(line);
    expect(line.textContent).toContain("(95)");
    view.rerender(<Status {...FIRST} guests={110} />);
    await seen();
    expect(line.textContent).toContain("110");
    expect(line.textContent).not.toMatch(/80|95/u);
  });

  it("tells the error service nothing of what goes missing after a translation", async () => {
    keepGoingWhenTranslated();
    const view = render(<Status {...FIRST} />);
    const line = screen.getByTestId("status");
    await translate(line);
    await natively(() => { line.firstChild?.remove(); });
    view.rerender(<Status {...FIRST} sending={false} />);
    expect(line.textContent).toBe("( your enquiry for )(80)( guests)");
    expect(sentry.captureWarning).not.toHaveBeenCalled();
  });

  it("changes nothing in a page nobody translated", () => {
    keepGoingWhenTranslated();
    const parent = document.createElement("div"), last = document.createElement("i"), first = document.createElement("b");
    parent.append(last);
    expect(parent.insertBefore(first, last)).toBe(first);
    expect([...parent.children]).toEqual([first, last]);
    expect(parent.removeChild(first)).toBe(first);
    expect([...parent.children]).toEqual([last]);
    expect(parent.appendChild(first)).toBe(first);
    expect([...parent.children]).toEqual([last, first]);
    expect(sentry.captureWarning).not.toHaveBeenCalled();
  });

  it("does not take React's own changes for a translation", async () => {
    keepGoingWhenTranslated();
    const view = render(<Rooms order={["Grand Hall.", "Library."]} />);
    for (const order of [["Saloon.", "Library."], ["Library.", "Grand Hall."]]) {
      view.rerender(<Rooms order={order} />);
      await seen();
      expect(screen.getByTestId("rooms").textContent).toBe(order.join(""));
    }
  });

  it("does not take a script that writes its own line anew for a translation", async () => {
    keepGoingWhenTranslated();
    const line = document.createElement("p");
    line.append("Loading");
    document.body.append(line);
    await natively(() => { line.textContent = ""; line.append("Ready"); });
    line.appendChild(document.createElement("b"));
    expect(line.textContent).toBe("Ready");
    line.remove();
  });
});

describe("a page that Safari has translated", () => {
  it.each([
    ["takes a word away", FIRST, { ...FIRST, sending: false }, " your enquiry for 80 guests"],
    ["puts something in front of a word", FIRST, { ...FIRST, late: true }, "Late.Sending your enquiry for 80 guests"],
    ["takes away what stood in front of it", { ...FIRST, late: true }, FIRST, "Sending your enquiry for 80 guests"],
    ["changes a number", { ...FIRST, late: true }, { ...FIRST, late: true, guests: 95 }, "Late.Sending your enquiry for 95 guests"],
  ])("has the paragraph as React drew it when React %s", async (_what, first, next, line) => {
    keepGoingWhenTranslated();
    const view = render(<Status {...first} />);
    const status = screen.getByTestId("status");
    await translate(status, swapAsSafariDoes);
    expect(status.textContent).toContain("( guests80)");
    view.rerender(<Status {...next} />);
    await seen();
    expect(status.textContent).toBe(line);
    cleanup();
    expect(screen.queryByTestId("status")).toBeNull();
    expect(sentry.captureWarning).not.toHaveBeenCalled();
  });

  it("leaves no words behind where React moves a text", async () => {
    keepGoingWhenTranslated();
    const view = render(<Rooms order={["Grand Hall.", "Library.", "Saloon."]} />);
    await translate(screen.getByTestId("rooms"), swapAsSafariDoes);
    view.rerender(<Rooms order={["Saloon.", "Grand Hall.", "Library."]} />);
    await seen();
    expect(screen.getByTestId("rooms").textContent).toBe("Saloon.Grand Hall.Library.");
  });

  it.each([
    ["a number in the line", DOORS, { ...DOORS, guests: 81 }, "Doors at 13:05, 0 of 2 rooms ready, 81 guests "],
    ["a bold word", DOORS, { ...DOORS, at: "13:10" }, "Doors at 13:10, 0 of 2 rooms ready, 80 guests "],
    ["a bold word to nothing", DOORS, { ...DOORS, at: "" }, "Doors at , 0 of 2 rooms ready, 80 guests "],
    ["a bold part without a word", { ...DOORS, at: "" }, { ...DOORS, at: "13:10" }, "Doors at 13:10, 0 of 2 rooms ready, 80 guests "],
    ["a bold word into two parts", DOORS, { ...DOORS, at: <><i>13</i>:10</> }, "Doors at 13:10, 0 of 2 rooms ready, 80 guests "],
    ["a bold count", DOORS, { ...DOORS, ready: 1 }, "Doors at 13:05, 1 of 2 rooms ready, 80 guests "],
  ])("has the whole line back, with every word of it, when one sentence stood for all of it and React changes %s", async (_what, first, next, line) => {
    keepGoingWhenTranslated();
    const view = render(<><Doors {...first} /><Status {...FIRST} /></>);
    const doors = screen.getByTestId("doors"), field = screen.getByRole("textbox");
    await translate(view.container, (page) => { page.childNodes.forEach(swapForOneSentence); });
    expect(doors.textContent).toBe(`(Doors at ${first.at}, 0 of 2 rooms ready, 80 guests )`);
    field.focus();
    const goOn = (): void => { view.rerender(<><Doors {...next} /><Status {...FIRST} /></>); };
    // Into a bold word, which holds nothing but its text, React writes by textContent: no browser takes that through the page's own functions.
    if (typeof next.at === "string" && next.at !== first.at) await natively(goOn); else goOn();
    await seen();
    expect(doors.textContent).toBe(line);
    expect([...doors.children].map((part) => part.nodeName)).toEqual(["STRONG", "EM", "INPUT"]);
    // Somebody may be typing in it.
    expect(document.activeElement).toBe(field);
    // Nothing has changed in the other line, so it stays as it was translated.
    expect(screen.getByTestId("status").textContent).toBe("(Sending your enquiry for 80 guests)");
    // What the browser writes the next time is no change of React's: undone at once, it would be translated again without an end.
    await translate(doors, swapForOneSentence);
    await seen();
    expect(doors.textContent).toBe(`(${line})`);
  });

  it.each([
    ["changes two of them at once", swapAsSafariDoes, ["Saloon. ", "Library. "]],
    ["adds one", swapForOneSentence, ["Grand Hall. ", "Reception. ", "Saloon. "]],
  ])("has every word right in a line of bold words alone when React %s", async (_what, swap, rooms) => {
    keepGoingWhenTranslated();
    const view = render(<Open rooms={["Grand Hall. ", "Reception. "]} />);
    const open = screen.getByTestId("open");
    await translate(open, swap);
    const goOn = (): void => { view.rerender(<Open rooms={rooms} />); };
    if (rooms.length === 2) await natively(goOn); else goOn();
    await seen();
    expect(open.textContent).toBe(rooms.join(""));
  });

  it("leaves alone what something else put into the page in that moment", async () => {
    keepGoingWhenTranslated();
    const page = (more: boolean): ReactNode => <><Status {...FIRST} />{more && <p>More.</p>}</>;
    const view = render(page(false));
    const toolbar = document.createElement("aside");
    await natively(() => { swapAsSafariDoes(screen.getByTestId("status")); view.container.append(toolbar); });
    view.rerender(page(true));
    expect(toolbar.isConnected).toBe(true);
    expect(view.container.textContent).toContain("More.");
  });

  it.each([
    ["writes into that", "13:10"],
    ["leaves nothing in that", ""],
  ])("loses no word when the whole sentence stood in a bold part of the line and React %s", async (_what, at) => {
    keepGoingWhenTranslated();
    const view = render(<Doors {...DOORS} />);
    const doors = screen.getByTestId("doors");
    const [bold] = doors.children;
    if (bold === undefined) throw new Error("the line has a bold part");
    await translate(doors, () => {
      const words = doors.textContent ?? "";
      for (const part of [...doors.childNodes]) if (part instanceof Text) part.remove();
      bold.firstChild?.remove();
      bold.appendChild(document.createTextNode(`(${words})`));
    });
    await natively(() => { view.rerender(<Doors {...DOORS} at={at} />); });
    await seen();
    expect(doors.textContent).toBe(`Doors at ${at}, 0 of 2 rooms ready, 80 guests `);
    view.rerender(<Doors {...DOORS} at={at} guests={81} />);
    expect(doors.textContent).toBe(`Doors at ${at}, 0 of 2 rooms ready, 81 guests `);
  });

  it("goes on when the paragraph is translated once more, before React comes back to it and after", async () => {
    keepGoingWhenTranslated();
    const rooms = <Rooms order={["Grand Hall.", "Library."]} />;
    const view = render(<><Status {...FIRST} />{rooms}</>);
    const status = screen.getByTestId("status");
    for (const late of [true, false]) {
      await translate(status, swapAsSafariDoes);
      // The second time in one go with a line that is translated for the first time.
      await translate(view.container, (page) => { page.childNodes.forEach(swapAsSafariDoes); });
      view.rerender(<><Status {...FIRST} late={late} />{rooms}</>);
      await seen();
      expect(status.textContent).toBe(`${late ? "Late." : ""}Sending your enquiry for 80 guests`);
    }
  });
});

describe("a page that Firefox has translated", () => {
  /** What is said, in whatever order: a new sentence has its own. */
  const letters = (text: string | null): string => Array.from(text ?? "").filter((letter) => !"()".includes(letter)).sort().join("");

  it.each([
    ["takes a word away", false, { ...FIRST, sending: false }, " your enquiry for 80 guests"],
    ["puts something in front of a word", false, { ...FIRST, late: true }, "Late.Sending your enquiry for 80 guests"],
    ["changes the first word, which all of them stand in now", false, { ...FIRST, first: "Reading" }, "Reading your enquiry for 80 guests"],
    ["changes a number behind a bold word", true, { ...FIRST, late: true, guests: 95 }, "Late.Sending your enquiry for 95 guests"],
  ])("has the paragraph as React drew it, time after time, when React %s", async (_what, late, next, line) => {
    keepGoingWhenTranslated();
    const first = { ...FIRST, late }, was = `${late ? "Late." : ""}Sending your enquiry for 80 guests`;
    const view = render(<Status {...first} />);
    const status = screen.getByTestId("status");
    for (const [now, then, needed] of [[next, line, 1], [first, was, 2], [next, line, 1]] as const) {
      const words = status.textContent;
      await translate(status, (paragraph) => { swapAsFirefoxDoes(paragraph, needed); });
      await seen();
      expect(status.textContent).toContain("(");
      expect(letters(status.textContent)).toBe(letters(words));
      view.rerender(<Status {...now} />);
      await seen();
      expect(status.textContent).toBe(then);
    }
    expect(sentry.captureWarning).not.toHaveBeenCalled();
  });

  it("has only React's new words in a bold part that came back without any", async () => {
    keepGoingWhenTranslated();
    const view = render(<Doors {...DOORS} />);
    const doors = screen.getByTestId("doors");
    await translate(doors, (paragraph) => {
      swapAsFirefoxDoes(paragraph);
      doors.querySelector("strong")?.firstChild?.remove();
    });
    expect(doors.querySelector("strong")?.textContent).toBe("");
    view.rerender(<Doors {...DOORS} at={<><i>13</i>:10</>} />);
    await seen();
    expect(doors.textContent).toBe("Doors at 13:10, 0 of 2 rooms ready, 80 guests ");
  });
});

describe("a page nobody translated that lost a part of itself", () => {
  /** A line of two parts; the second is the one that goes missing. */
  function Parts({ late, sending }: { readonly late: boolean; readonly sending: boolean }): ReactNode {
    return <p data-testid="parts">Your enquiry. {late && <b>Late.</b>}{sending && <i>Sending to the Grand Hall</i>}</p>;
  }

  it.each([
    ["take it away", "removeChild", { late: false, sending: false }, "Your enquiry. "],
    ["put something in front of it", "insertBefore", { late: true, sending: true }, "Your enquiry. Late."],
  ])("stays open when React goes to %s, and tells the error service once, without a word of the page", async (_what, doing, next, line) => {
    keepGoingWhenTranslated();
    const views = [render(<Parts late={false} sending />), render(<Parts late={false} sending />)];
    await seen();
    for (const part of document.querySelectorAll("i")) part.remove();
    for (const view of views) view.rerender(<Parts {...next} />);
    expect(screen.getAllByTestId("parts").map((part) => part.textContent)).toEqual([line, line]);
    expect(sentry.captureWarning.mock.calls).toEqual([["Venviewer failure: page-not-as-drawn", { failure: "page-not-as-drawn", doing, missing: "i", within: "p" }]]);
  });

  it("tells it of a text, too, that went and nothing came for", async () => {
    keepGoingWhenTranslated();
    const view = render(<Status {...FIRST} />);
    const line = screen.getByTestId("status");
    await natively(() => { line.firstChild?.remove(); });
    view.rerender(<Status {...FIRST} sending={false} />);
    expect(line.textContent).toBe(" your enquiry for 80 guests");
    expect(sentry.captureWarning.mock.calls).toEqual([["Venviewer failure: page-not-as-drawn", { failure: "page-not-as-drawn", doing: "removeChild", missing: "#text", within: "p" }]]);
  });
});
