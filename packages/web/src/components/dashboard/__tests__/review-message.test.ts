import { describe, expect, it } from "vitest";
import type { GangwayNoteLine } from "@omnitwin/types";
import { goneChangedWords, goneWords, noLongerStanding, stands, withoutLines } from "../reviews/review-message.js";

const WINDOW = "1, between the window wall and Table 4's chairs", DOOR = "2, between the door wall and Table 4's chairs";
const line = (where: string, note: string): GangwayNoteLine => ({ where, line: `${where} (0.66 m): ${note}`, ids: [where] });
const tight = line(WINDOW, "Too tight"), trolleys = line(WINDOW, "The trolleys pass here"), asked = line(DOOR, "Take one chair off the end"), long = line(DOOR, "Two things:\nthe end chair,\nthe table itself");

describe("a line of ours in a message", () => {
  it("stands in it where it is a whole line, word for word", () => {
    for (const message of [tight.line, `Hello\n${tight.line}`, `${tight.line}\nThanks`, `Hello\n${tight.line}\nThanks`]) expect(stands(tight.line, message), message).toBe(true);
    for (const message of ["", `Hello, ${tight.line}`, `${tight.line}, sorry`, tight.line.toLowerCase()]) expect(stands(tight.line, message), message).toBe(false);
    expect(stands(long.line, `Hello\n${long.line}\nThanks`)).toBe(true);
    expect(stands(long.line, long.line.replace("the end chair", "both end chairs"))).toBe(false);
  });

  it.each([
    ["the first", `${tight.line}\nHello\nThanks`, "Hello\nThanks"],
    ["in the middle", `Hello\n${tight.line}\nThanks`, "Hello\nThanks"],
    ["the last", `Hello\nThanks\n${tight.line}`, "Hello\nThanks"],
    ["the last, with a line's end after it", `Hello\n${tight.line}\n`, "Hello\n"],
    ["all there is", tight.line, ""],
    ["there twice", `${tight.line}\nHello\n${tight.line}`, "Hello"],
    ["there twice, one after the other", `Hello\n${tight.line}\n${tight.line}\nThanks`, "Hello\nThanks"],
    ["between empty lines, which are the person's", `Hello\n\n${tight.line}\n\nThanks`, "Hello\n\n\nThanks"],
    ["not there as we wrote it", `Hello\n${tight.line}, sorry`, `Hello\n${tight.line}, sorry`],
  ])("goes out of it with its own line's end and nothing else, where it is %s", (_where, message, left) => {
    expect(withoutLines(message, [tight.line])).toBe(left);
  });

  it("goes out whole where its note has lines of its own", () => {
    expect(withoutLines(`Hello\n${long.line}\n${tight.line}`, [long.line])).toBe(`Hello\n${tight.line}`);
  });
});

describe("what a message still has of notes that no longer stand", () => {
  const said = (message: string, had: readonly GangwayNoteLine[], standing: readonly GangwayNoteLine[]): readonly (string | null)[] => {
    const gone = noLongerStanding(message, had, standing.map((one) => one.line));
    return [goneWords(gone), goneChangedWords(gone)];
  };
  const GONE = "This is in the message and no longer stands";

  it("is told as we wrote it, or by its place where somebody has changed it", () => {
    expect(said(`${tight.line}\n${asked.line}`, [tight, asked], [asked])).toEqual([`${GONE}: “${tight.line}”.`, null]);
    expect(said(`${tight.line}, sorry\n${asked.line}`, [tight, asked], [asked])).toEqual([null, `${GONE}, in words that you have changed: ${WINDOW}.`]);
    expect(said(`${tight.line}\n${asked.line}!`, [tight, asked], [])).toEqual([`${GONE}: “${tight.line}”.`, `${GONE}, in words that you have changed: ${DOOR}.`]);
  });

  it("is nothing where every line stands, or where the line is out of the message", () => {
    expect(said(`${tight.line}\n${asked.line}, please`, [tight, asked], [tight, asked])).toEqual([null, null]);
    expect(said(asked.line, [tight, asked], [asked])).toEqual([null, null]);
    expect(said("", [tight, asked], [])).toEqual([null, null]);
  });

  it("is not a line that stands and that somebody has changed, though an earlier one of the same place no longer does", () => {
    // Decided anew in other words; the earlier line was taken out by hand, and the one that stands has a word more.
    expect(said(`${trolleys.line}, at noon`, [tight, trolleys], [trolleys])).toEqual([null, null]);
    // With both of them changed, one is still too many.
    expect(said(`${tight.line}, sorry\n${trolleys.line}, at noon`, [tight, trolleys], [trolleys])).toEqual([null, `${GONE}, in words that you have changed: ${WINDOW}.`]);
  });
});
