import { cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Inked, LetterInk, changedSpan, tied, useRewritten } from "../letter-ink.js";

afterEach(cleanup);

function changed(before: string, after: string): string {
  const { start, end } = changedSpan(before, after);
  return after.slice(start, end);
}

describe("the words that changed", () => {
  it.each([
    ["for a dinner — 12 guests, on", "for a dinner — 120 guests, on", "120"],
    ["for an event — guest", "for a wedding — guest", "a wedding"],
    ["the Saloon.", "the Saloon.", ""],
    ["Dinner for 55", "Dinner", ""],
    ["", "Hello,", "Hello,"],
    ["We're considering", "We've considered", "We've considered"],
  ])("from %j to %j: %j", (before, after, words) => {
    expect(changed(before, after)).toBe(words);
  });

  it("is a line of its own when a line comes in", () => {
    expect(changed("still open.\n\nCould you", "still open.\nThe Saloon looks the right scale.\n\nCould you"))
      .toContain("The Saloon looks the right scale.");
  });
});

describe("what is kept on one line", () => {
  it.each([
    ["for a wedding — 120 guests, on 14 May 2027.", ["wedding —", "120 guests", "14 May 2027"]],
    ["Published 2027/28 wedding room hire runs £650–£2,900 by package.", ["£650–£2,900"]],
    ["The Reception Room (60) and The Grand Hall (180) would also hold you.", ["Room (60)", "Hall (180)"]],
    ["The Grand Hall looks the right scale for our numbers.", []],
  ])("%s", (text, together) => {
    const { container } = render(<p>{tied(text)}</p>);
    expect(container.textContent, "the words are as they were").toBe(text);
    expect([...container.querySelectorAll(".fr-enq-tied")].map((part) => part.textContent)).toEqual(together);
  });
});

describe("a line of its own", () => {
  function Answer({ lines }: { readonly lines: readonly string[] }): ReactElement {
    const rewritten = useRewritten(lines.join("\n"));
    return <>{lines.map((line) => <p key={line}><Inked rewritten={rewritten}>{line}</Inked></p>)}</>;
  }

  it("stands there if the page opens with it, and is written in whenever it comes later", () => {
    const { container, rerender } = render(<Answer lines={["The Saloon", "What it costs"]} />);
    const inked = (): (string | null)[] => [...container.querySelectorAll(".fr-enq-ink")].map((line) => line.textContent);
    expect(inked(), "nobody sees the first ones come").toEqual([]);
    rerender(<Answer lines={["The Grand Hall", "What it costs"]} />);
    expect(inked(), "the one that changed, and not the one beside it").toEqual(["The Grand Hall"]);
    rerender(<Answer lines={["The Saloon", "What it costs"]} />);
    expect(inked(), "and the first again when it comes back").toEqual(["The Saloon"]);
    expect(container.textContent).toBe("The SaloonWhat it costs");
  });
});

describe("the letter as it is written", () => {
  it("is set in paragraphs, reads as it is sent, and inks a change that runs over two of them", () => {
    const before = "Hello,\n\nWe're considering a wedding.\n\nThank you,";
    const after = "Hello,\n\nWe're considering a dinner — 55 guests.\nThe Saloon looks right.\n\nCould you help?\n\nThank you,";
    const { container, rerender } = render(<LetterInk letter text={before} />);
    rerender(<LetterInk letter text={after} />);
    expect(container.textContent).toBe(after);
    expect([...container.querySelectorAll(".fr-enq-para")].map((part) => part.textContent)).toEqual(after.split("\n\n"));
    expect([...container.querySelectorAll(".fr-enq-ink")].map((part) => part.textContent))
      .toEqual(["dinner — 55 guests.\nThe Saloon looks right.", "Could you help?"]);
  });


  it("is always the whole letter, and inks only what changed", () => {
    const { container, rerender } = render(<LetterInk text="for a dinner — 12 guests" />);
    expect(container.querySelector(".fr-enq-ink"), "nothing is written in as the page opens").toBeNull();
    rerender(<LetterInk text="for a dinner — 120 guests" />);
    expect(container.textContent).toBe("for a dinner — 120 guests");
    const first = container.querySelector(".fr-enq-ink");
    expect(first?.textContent).toBe("120");
    rerender(<LetterInk text="for a dinner — 121 guests" />);
    expect(container.textContent).toBe("for a dinner — 121 guests");
    expect(container.querySelector(".fr-enq-ink"), "written in anew").not.toBe(first);
    rerender(<LetterInk text="for a dinner — guests" />);
    expect(container.textContent).toBe("for a dinner — guests");
  });
});
