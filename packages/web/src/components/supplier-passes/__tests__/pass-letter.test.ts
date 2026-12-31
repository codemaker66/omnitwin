import { SUPPLIER_PASS_LINE_TITLES } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { factsOfMade, stopsAnew } from "../pass-letter.js";
import { ARRIVAL, NOW, emailingBoard, pass } from "./pass-fixtures.js";

// What the letter of a pass that was made before will say, and the day its first link stops.

const now = new Date(NOW);
const draft = pass({
  status: "draft", live: false, issuedAt: null, link: null, eventLines: { arrivalId: ARRIVAL, changed: [] },
  items: [{ title: "Catering notes", arrivalWindow: null }, { title: SUPPLIER_PASS_LINE_TITLES.arrival, arrivalWindow: "12:00, the back lane" }],
});

describe("the arrival in the letter of a pass that was made before", () => {
  it("is the Day Board's as it is now, not the one the pass was made with", () => {
    expect(factsOfMade(emailingBoard(), draft, now).arrivals).toEqual([{ title: SUPPLIER_PASS_LINE_TITLES.arrival, window: "14:30, the side door" }]);
  });

  it("is left out once the Day Board has it no longer, and is the pass's own where the board does not say", () => {
    expect(factsOfMade(emailingBoard({ eventLines: { catering: [], arrivals: [] } }), draft, now).arrivals).toEqual([]);
    const { eventLines: _lines, ...older } = emailingBoard();
    expect(factsOfMade(older, draft, now).arrivals).toEqual([{ title: SUPPLIER_PASS_LINE_TITLES.arrival, window: "12:00, the back lane" }]);
  });
});

describe("the day asked for with a copied link", () => {
  const board = { eventLastMomentAt: "2026-12-05T23:00:00.000Z" };

  it("is a new one where the event was moved past the day that a draft was made with", () => {
    const stops = stopsAnew(board, { issuedAt: null, expiresAt: "2026-12-02T23:00:00.000Z" }, now);
    expect(Date.parse(stops ?? "")).toBeGreaterThan(Date.parse(board.eventLastMomentAt));
  });

  it("is left to the API where the pass's own day outlives the event, or it had a link before", () => {
    expect(stopsAnew(board, { issuedAt: null, expiresAt: "2026-12-12T23:00:00.000Z" }, now)).toBeUndefined();
    expect(stopsAnew(board, { issuedAt: NOW, expiresAt: "2026-12-02T23:00:00.000Z" }, now)).toBeUndefined();
    expect(stopsAnew({ eventLastMomentAt: null }, { issuedAt: null, expiresAt: "2026-12-02T23:00:00.000Z" }, now)).toBeUndefined();
  });
});
