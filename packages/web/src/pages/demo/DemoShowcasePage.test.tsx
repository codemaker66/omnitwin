import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DemoShowcasePage } from "./DemoShowcasePage.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function expectChapter(name: string): void {
  expect(screen.getByRole("button", { name }).getAttribute("aria-current")).toBe("step");
}

/** Goes to a chapter by its dot at the foot, with the focus on nothing in particular. */
function openChapter(name: string): void {
  fireEvent.click(screen.getByRole("button", { name }));
  expectChapter(name);
  expect(document.activeElement).toBe(document.body);
}

/** Puts the keyboard on a control, as the Tab key does. */
function takeKeyboardTo(name: string): HTMLElement {
  const control = screen.getByRole("button", { name });
  control.focus();
  expect(document.activeElement).toBe(control);
  return control;
}

/** The keyboard is on the title of the chapter now shown, which a browser lets take it only with a tabindex: the test environment gives it to anything. */
function expectKeyboardOnTitle(chapter: number): void {
  const title = document.getElementById(`demo-title-${String(chapter - 1)}`);
  expect(title?.closest("[data-slide]")?.hasAttribute("hidden")).toBe(false);
  expect(document.activeElement).toBe(title);
  expect(title?.getAttribute("tabindex")).toBe("-1");
}

/** The arrow says that it goes no further and is not switched off: a browser drops the keyboard from a button the moment it is, and the test environment does not. */
function expectGoesNoFurther(name: string): void {
  const arrow = screen.getByRole("button", { name });
  expect(arrow.getAttribute("aria-disabled")).toBe("true");
  expect(arrow.hasAttribute("disabled")).toBe(false);
}

/** What a screen reader is given of an element: its text without the parts that are hidden from it. */
function heardIn(element: HTMLElement): string | undefined {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent?.trim();
}

/** An element's own opacity; the test environment says nothing where no rule sets one. */
function opacityOf(element: HTMLElement): number {
  const declared = getComputedStyle(element).opacity;
  return declared === "" ? 1 : Number(declared);
}

describe("Elaine's display-only showcase", () => {
  it("navigates by controls and keyboard without leaving the first or last chapter", () => {
    render(<DemoShowcasePage />);
    expectChapter("Chapter 1: The welcome");
    expectGoesNoFurther("Previous chapter");
    fireEvent.click(screen.getByRole("button", { name: "Previous chapter" }));
    fireEvent.keyDown(document, { key: "ArrowLeft" });
    expectChapter("Chapter 1: The welcome");

    fireEvent.click(screen.getByRole("button", { name: "Begin showcase" }));
    expectChapter("Chapter 2: The place");
    fireEvent.click(screen.getByRole("button", { name: "Next chapter" }));
    expectChapter("Chapter 3: The possibilities");
    fireEvent.keyDown(document, { key: "PageUp" });
    expectChapter("Chapter 2: The place");
    fireEvent.keyDown(document, { key: "End" });
    expectChapter("Chapter 8: Built around you");
    expectGoesNoFurther("Next chapter");
    fireEvent.click(screen.getByRole("button", { name: "Next chapter" }));
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expectChapter("Chapter 8: Built around you");
    fireEvent.keyDown(document, { key: "Home" });
    expectChapter("Chapter 1: The welcome");
  });

  it("gives the keyboard to the next title when the button that was pressed leaves with its slide", () => {
    render(<DemoShowcasePage />);
    const takesFocus = vi.spyOn(HTMLElement.prototype, "focus");
    fireEvent.click(takeKeyboardTo("Begin showcase"));
    expectKeyboardOnTitle(2);
    expect(takesFocus).toHaveBeenLastCalledWith({ preventScroll: true });

    // The title leaves with its slide too, and hands the keyboard on.
    for (let chapter = 3; chapter <= 8; chapter += 1) {
      fireEvent.keyDown(document.activeElement ?? document, { key: "ArrowRight" });
      expectKeyboardOnTitle(chapter);
    }
  });

  it("gives the keyboard to the next title when an arrow key leaves the slide that held it", () => {
    render(<DemoShowcasePage />);
    openChapter("Chapter 3: The possibilities");
    fireEvent.keyDown(takeKeyboardTo("Conference"), { key: "ArrowRight" });
    expectKeyboardOnTitle(4);
  });

  it("leaves the keyboard on the arrow that reached the last or the first slide, and says it goes no further", () => {
    render(<DemoShowcasePage />);
    openChapter("Chapter 7: The opportunity");
    const next = takeKeyboardTo("Next chapter");
    expect(next.hasAttribute("aria-disabled")).toBe(false);
    fireEvent.click(next);
    expectChapter("Chapter 8: Built around you");
    expect(document.activeElement).toBe(next);
    expectGoesNoFurther("Next chapter");

    fireEvent.click(screen.getByRole("button", { name: "Chapter 2: The place" }));
    const previous = takeKeyboardTo("Previous chapter");
    expect(previous.hasAttribute("aria-disabled")).toBe(false);
    fireEvent.click(previous);
    expectChapter("Chapter 1: The welcome");
    expect(document.activeElement).toBe(previous);
    expectGoesNoFurther("Previous chapter");
  });

  it("leaves the keyboard on a control that stays where it is", () => {
    render(<DemoShowcasePage />);
    openChapter("Chapter 2: The place");
    const next = takeKeyboardTo("Next chapter");
    fireEvent.click(next);
    expectChapter("Chapter 3: The possibilities");
    expect(document.activeElement).toBe(next);
  });

  it("moves no focus for someone who presents with the keys and has it on nothing in particular", () => {
    render(<DemoShowcasePage />);
    expect(document.activeElement).toBe(document.body);
    for (const key of [...Array.from({ length: 8 }, () => "ArrowRight"), "ArrowLeft", "Home", "End"]) {
      fireEvent.keyDown(document.body, { key });
      expect(document.activeElement).toBe(document.body);
    }
    expectChapter("Chapter 8: Built around you");
  });

  it("reads out which chapter is shown, and keeps the short count for the eye", () => {
    render(<DemoShowcasePage />);
    const count = screen.getByRole("status");
    expect(heardIn(count)).toBe("Chapter 1 of 8: The welcome");

    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(screen.getByRole("status")).toBe(count);
    expect(heardIn(count)).toBe("Chapter 2 of 8: The place");
    const short = within(count).getByText(/^02/u);
    expect(short.textContent).toBe("02 / 08");
    expect(short.getAttribute("aria-hidden")).toBe("true");
    expect(within(count).getByText("Chapter 2 of 8: The place").classList.contains("vv-sr-only")).toBe(true);
  });

  it("fades only the count's total, and rings no title", () => {
    const sheet = document.createElement("style");
    sheet.textContent = readFileSync("src/pages/demo/demo-showcase.css", "utf8");
    document.head.append(sheet);
    try {
      render(<DemoShowcasePage />);
      const short = within(screen.getByRole("status")).getByText(/^01/u);
      expect(opacityOf(short)).toBe(1);
      expect(opacityOf(within(short).getByText("/ 08"))).toBe(0.45);
      const titles = document.querySelectorAll<HTMLElement>('[id^="demo-title-"]');
      expect(titles).toHaveLength(8);
      for (const title of titles) {
        title.focus();
        expect(getComputedStyle(title).outlineStyle).toBe("none");
      }
    } finally {
      sheet.remove();
    }
  });

  it("changes only the illustrative arrangement without requests or stored venue changes", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const storageSpy = vi.spyOn(Storage.prototype, "setItem");
    render(<DemoShowcasePage />);
    fireEvent.click(screen.getByRole("button", { name: "Chapter 3: The possibilities" }));

    for (const layout of ["Conference", "Reception", "Dinner"]) {
      fireEvent.click(screen.getByRole("button", { name: layout }));
      expect(screen.getByRole("button", { name: layout }).getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("img", { name: `Illustrative ${layout.toLowerCase()} arrangement, not a measured or approved room plan` })).toBeTruthy();
      expectChapter("Chapter 3: The possibilities");
    }

    fireEvent.click(screen.getByRole("button", { name: "Conference" }));
    fireEvent.click(screen.getByRole("button", { name: "Chapter 6: The handover" }));
    expect(screen.getByRole("img", { name: "Illustrative dinner arrangement, not a measured or approved room plan" })).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(storageSpy).not.toHaveBeenCalled();
  });

  it("identifies the conversational example as a future scripted experience", () => {
    render(<DemoShowcasePage />);
    fireEvent.click(screen.getByRole("button", { name: "Chapter 5: A helping hand" }));
    expect(screen.getByText("PRODUCT VISION / SCRIPTED EXAMPLE")).toBeTruthy();
    expect(screen.getByText("A future Venviewer experience")).toBeTruthy();
    expect(screen.getByText("VENUE REVIEW BEFORE ANY CHANGE")).toBeTruthy();
    expect(screen.getByText("Illustration only. No live AI request or booking action.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("keeps both printable floor plans' SVG definitions unique and locally referenced", () => {
    const { container } = render(<DemoShowcasePage />);
    const plans = [...container.querySelectorAll("svg.demo-floorplan")];
    expect(plans).toHaveLength(2);
    const allIds = [...container.querySelectorAll("[id]")].map(element => element.id);
    expect(new Set(allIds).size).toBe(allIds.length);
    for (const plan of plans) {
      const ownIds = new Set([...plan.querySelectorAll("[id]")].map(element => element.id));
      for (const element of plan.querySelectorAll("[fill], [filter]")) {
        for (const attribute of ["fill", "filter"]) {
          const match = /^url\(#(.+)\)$/.exec(element.getAttribute(attribute) ?? "");
          if (match) expect(ownIds.has(match[1] ?? "")).toBe(true);
        }
      }
    }
  });

  it("offers the same downloadable PDF from the header and the closing chapter", () => {
    render(<DemoShowcasePage />);
    const headerLink = screen.getByRole("link", { name: "PDF deck" });
    expect(headerLink.getAttribute("href")).toBe("/demo/venviewer-elaine-showcase.pdf");
    expect(headerLink.hasAttribute("download")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Chapter 8: Built around you" }));
    const closingLink = screen.getByRole("link", { name: "Keep the presentation" });
    expect(closingLink.getAttribute("href")).toBe(headerLink.getAttribute("href"));
    expect(closingLink.hasAttribute("download")).toBe(true);
  });
});
