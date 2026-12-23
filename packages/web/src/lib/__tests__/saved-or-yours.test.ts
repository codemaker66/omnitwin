import { describe, expect, it } from "vitest";
import { fieldStanding } from "../saved-or-yours.js";

interface Card { readonly name: string; readonly phone: string; }
const same = (field: keyof Card, one: Card, other: Card): boolean => one[field] === other[field];
const stand = (shown: Card, now: Card, typed: Card): unknown => fieldStanding(["name", "phone"] as const, same, { shown, now, typed });
const SHOWN: Card = { name: "Moira", phone: "1" };

describe("a form open on a record that somebody else changed", () => {
  it("takes what is stored into a field nobody touched", () => {
    expect(stand(SHOWN, { name: "Moira", phone: "2" }, { name: "Morag", phone: "1" })).toEqual({ take: ["phone"], ask: [] });
  });
  it("asks about a field both changed", () => {
    expect(stand(SHOWN, { name: "Mairi", phone: "1" }, { name: "Morag", phone: "1" })).toEqual({ take: [], ask: ["name"] });
  });
  it("asks nothing when both came to the same words, or when nothing moved", () => {
    expect(stand(SHOWN, { name: "Morag", phone: "1" }, { name: "Morag", phone: "1" })).toEqual({ take: [], ask: [] });
    expect(stand(SHOWN, SHOWN, { name: "Morag", phone: "9" })).toEqual({ take: [], ask: [] });
  });
  it("asks when what was typed is an emptied box", () => {
    expect(stand(SHOWN, { name: "Moira", phone: "2" }, { name: "Moira", phone: "" })).toEqual({ take: [], ask: ["phone"] });
  });
});
