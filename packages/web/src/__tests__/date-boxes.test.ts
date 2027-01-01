import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// A date box without a latest day takes a year of six figures, so the browser
// waits for two more: somebody who types a date and then a time writes the
// time into the year (20 June 2026, 18:30 becomes the year 202618). With a
// latest day in a year of four figures it goes on by itself. Where nothing
// else says how late a day may be: 9999-12-31, or 9999-12-31T23:59 with a time.
// ---------------------------------------------------------------------------

const SRC = join(process.cwd(), "src");

/** Every date box in a page's source, as it is written there. */
function dateBoxes(source: string): readonly string[] {
  return [...source.matchAll(/type="(?:date|datetime-local)"/gu)].map(({ index }) => {
    const from = source.lastIndexOf("<input", index);
    return source.slice(from, source.indexOf("/>", index) + 2).replace(/\s+/gu, " ");
  });
}

const pages = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tsx") && !file.includes("__tests__"))
  .map((file) => ({ file: file.replaceAll("\\", "/"), boxes: dateBoxes(readFileSync(join(SRC, file), "utf8")) }))
  .filter(({ boxes }) => boxes.length > 0);

describe("the boxes for a date", () => {
  it("are found where they are", () => {
    expect(pages.map(({ file }) => file)).toContain("pages/diary/components/BookingDrawer.tsx");
    expect(dateBoxes('<label>Day<input\n  type="date"\n  value={day}\n/></label><input type="text" max={3} />')).toEqual(['<input type="date" value={day} />']);
  });

  it("each have a latest day, so that what is typed next never runs into the year", () => {
    const without = pages.flatMap(({ file, boxes }) => boxes.filter((box) => !/ max=/u.test(box)).map((box) => `${file}: ${box.slice(0, 90)}`));
    expect(without).toEqual([]);
  });

  it("name that day in the form their kind of box reads", () => {
    const wrong = pages.flatMap(({ file, boxes }) => boxes.flatMap((box) => {
      const said = / max="([^"]*)"/u.exec(box)?.[1];
      const form = box.includes('type="date"') ? /^\d{4}-\d{2}-\d{2}$/u : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u;
      return said === undefined || form.test(said) ? [] : [`${file}: ${said}`];
    }));
    expect(wrong).toEqual([]);
  });
});
