import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// Two things about the notes that only their stylesheets hold: a line that is
// read aloud stays in the page while it is empty, because the first words put
// in one that was not there may go unheard; and the heading the focus comes
// back to is not under the staff header.
// ---------------------------------------------------------------------------

/** What the sheet says of exactly this selector, wherever it stands in a list of them. */
function rulesOf(file: string, selector: string): string {
  const sheet = readFileSync(resolve("src/components/dashboard/notes", file), "utf8").replaceAll(/\/\*[\s\S]*?\*\//gu, "");
  return [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
    .filter(([, selectors]) => (selectors ?? "").split(",").some((one) => one.trim() === selector))
    .map(([, , rules]) => rules ?? "").join(" ");
}

describe("the notes' stylesheets", () => {
  it.each([
    ["how many a search found", "NoteBox.css", ".note-find__said"],
    ["that a note was taken back, in the box", "NoteBox.css", ".note-look"],
    ["that a note was taken back, where it is read", "NotesOn.css", ".notes-on__quiet"],
  ])("keep the empty line that says %s in the page, where a screen reader hears it speak", (_says, file, line) => {
    expect(rulesOf(file, line)).not.toBe("");
    expect(rulesOf(file, `${line}:empty`)).toContain("position: absolute");
    expect(`${rulesOf(file, line)} ${rulesOf(file, `${line}:empty`)}`).not.toMatch(/display:\s*none/u);
  });

  it("bring the heading of the notes into view below the staff header, which is 166 px at its tallest", () => {
    const clear = /scroll-margin-top:\s*(\d+)px/u.exec(rulesOf("NotesOn.css", ".notes-on h3"))?.[1];
    expect(Number(clear)).toBeGreaterThan(166);
  });
});
