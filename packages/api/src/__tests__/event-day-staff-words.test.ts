import { describe, expect, it } from "vitest";
import {
  EventDayOpsBoardSchema,
  EventDaySafeTextSchema,
  PUBLIC_CLAIM_PHRASES,
  type EventDayIssue,
  type EventDayOpsBoard,
} from "@omnitwin/types";
import { boardForOlderPages, heldTogether, issueForOlderPages, staffNote, statusLine } from "../services/event-day-staff-words.js";

// ---------------------------------------------------------------------------
// Staff's own words held together, never reworded (services/event-day-staff-
// words.ts). For a reader that carries the public-wording rule (a page from
// before staff's own words; the API as it was before, reading stored status
// lines) each phrase the rule refuses has its spaces and hyphen made
// no-break: the same words to the eye, the same length, and the rule passes.
// ---------------------------------------------------------------------------

/** The words a person reads, whatever space or hyphen characters carry them. */
function asRead(text: string): string {
  return text.replace(/\u00a0/gu, " ").replace(/\u2011/gu, "-");
}

/** What a reader carrying the rule makes of the text: it must take it. */
function ruleTakes(text: string): boolean {
  return EventDaySafeTextSchema.safeParse(text).success;
}

/** Held together, the text must read exactly as written, keep its length
 *  and pass the rule. */
function expectHeldAsWritten(text: string): void {
  const held = heldTogether(text);
  expect(asRead(held)).toBe(text);
  expect(held.length).toBe(text.length);
  expect(ruleTakes(held)).toBe(true);
}

describe("staff's own words held together", () => {
  it("holds every phrase of the rule's own list: in a sentence, doubled, at the start, at the end, in capitals", () => {
    for (const phrase of PUBLIC_CLAIM_PHRASES) {
      const capitalised = `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}`;
      for (const text of [
        `Supplier says the drapes are ${phrase} but has no certificate on site.`,
        `${phrase} ${phrase}`,
        `${phrase}, ${phrase}.`,
        `${capitalised} at the start.`,
        `At the end: ${phrase}`,
        phrase,
        phrase.toUpperCase(),
        `NOT ${phrase.toUpperCase()} YET`,
      ]) {
        expect(ruleTakes(text)).toBe(false);
        expectHeldAsWritten(text);
      }
    }
  });

  it("holds every pair of phrases side by side, run together and one beginning inside the other", () => {
    for (const first of PUBLIC_CLAIM_PHRASES) {
      for (const second of PUBLIC_CLAIM_PHRASES) {
        expectHeldAsWritten(`${first} ${second}`);
        expectHeldAsWritten(`${first}${second}`);
        expectHeldAsWritten(`${first}-${second}`);
      }
    }
    for (const text of [
      "Doors not fire approved for occupancy yet.",
      "Truss is legally compliant safe working load still unknown, no certificate on site.",
      "Rig certified safe, legally compliant safe, survey-grade survey-grade.",
    ]) {
      expectHeldAsWritten(text);
    }
  });

  it("never rewords: a warning stays the warning it was written as", () => {
    for (const text of [
      "Side ramp is not guaranteed accessible today, use the main door.",
      "Drapes are not fire approved.",
      "This rig is not legally compliant.",
    ]) {
      const held = heldTogether(text);
      expect(asRead(held)).toBe(text);
      expect(held).not.toMatch(/review required|requires appropriate|not legally certified|human review/u);
    }
  });

  it("holds only the phrases, and leaves every other word, space and hyphen as it was", () => {
    expect(heldTogether("Drapes fire approved, side-door open, see below.")).toBe("Drapes fire\u00a0approved, side-door open, see below.");
    expect(heldTogether("Survey-grade scan of the side-room")).toBe("Survey\u2011grade scan of the side-room");
    expect(heldTogether("Use the north stair.")).toBe("Use the north stair.");
  });

  it("is the same when applied twice", () => {
    for (const text of ["fire approved for occupancy", "legally compliant safe", "Black Label production ready"]) {
      expect(heldTogether(heldTogether(text))).toBe(heldTogether(text));
    }
  });

  it("holds generated text made of the rule's phrases thrown together, every time", () => {
    let state = 20261216;
    const next = (n: number): number => {
      state ^= state << 13; state >>>= 0;
      state ^= state >>> 17;
      state ^= state << 5; state >>>= 0;
      return state % n;
    };
    const between = ["", " ", ", ", " not ", " safe ", " ready ", "\n", "-", " for occupancy "];
    for (let sample = 0; sample < 500; sample += 1) {
      const parts: string[] = [];
      const pieces = 1 + next(8);
      for (let piece = 0; piece < pieces; piece += 1) {
        const phrase = PUBLIC_CLAIM_PHRASES[next(PUBLIC_CLAIM_PHRASES.length)] ?? "fire approved";
        parts.push(next(2) === 0 ? phrase : phrase.toUpperCase(), between[next(between.length)] ?? " ");
      }
      const text = parts.join("").trim();
      if (text.length > 0) expectHeldAsWritten(text);
    }
  });

  it("cuts a status line at 500 characters, then holds what is left, and never throws", () => {
    // A phrase whole before the cut, and one the cut runs through.
    const text = `Issue logged: ${"x".repeat(440)} fire approved ${"w".repeat(25)} certified safe ${"y".repeat(100)}.`;
    expect(text.indexOf("fire approved") + "fire approved".length).toBeLessThan(497);
    expect(text.indexOf("certified safe")).toBeLessThan(497);
    expect(text.indexOf("certified safe") + "certified safe".length).toBeGreaterThan(497);
    const line = statusLine(text);
    expect(line.length).toBeLessThanOrEqual(500);
    expect(line.endsWith("...")).toBe(true);
    expect(ruleTakes(line)).toBe(true);
    expect(asRead(line)).toBe(`${text.slice(0, 497).trimEnd()}...`);
    expect(asRead(statusLine("Issue logged: Ramp not guaranteed accessible."))).toBe("Issue logged: Ramp not guaranteed accessible.");
  });

  it("gives an escalation note built from an issue as written, cut at 500 the same way", () => {
    expect(staffNote("Ramp: Side ramp is not guaranteed accessible today.")).toBe("Ramp: Side ramp is not guaranteed accessible today.");
    const long = `Ramp: ${"z".repeat(600)}`;
    expect(staffNote(long)).toBe(`${long.slice(0, 497)}...`);
  });
});

describe("what a page from before staff's own words is given", () => {
  const issue: EventDayIssue = {
    id: "00000000-0000-4000-8000-000000009001",
    eventId: "00000000-0000-4000-8000-000000009002",
    phaseId: null,
    opsTaskId: null,
    title: "Ramp not guaranteed accessible",
    detail: "Side ramp is not guaranteed accessible today, use the main door.",
    status: "open",
    severity: "urgent",
    source: "hallkeeper",
    reportedBy: null,
    assignedTo: null,
    escalationNote: null,
    createdAt: "2026-12-16T09:00:00.000Z",
    updatedAt: "2026-12-16T09:00:00.000Z",
    resolvedAt: null,
  };

  function board(): EventDayOpsBoard {
    return {
      event: {
        id: issue.eventId, venueId: "00000000-0000-4000-8000-000000009003", createdBy: null, name: "Dinner", eventType: null,
        status: "ready_for_ops", startsAt: null, endsAt: null, guestCount: 0, clientName: null, notes: null,
        createdAt: issue.createdAt, updatedAt: issue.updatedAt,
      },
      phases: [],
      handoffPack: null,
      assignments: [],
      issues: [issue],
      statusUpdates: [],
      setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 },
      supplierArrivals: [],
      escalationNotes: [`${issue.title}: ${issue.detail}`],
      changesSinceLastHandoff: {
        handoffPackId: null, summary: "No compiled handoff pack is linked to this event yet.",
        added: [], removed: [], changed: [], currentSnapshotHash: null, previousSnapshotHash: null,
      },
      sourceStatus: "missing_handoff",
    };
  }

  it("holds the detail and every escalation note together, and leaves the rest of the board as it was", () => {
    const asWritten = board();
    const older = boardForOlderPages(asWritten);
    expect(older.issues.map((held) => asRead(held.detail))).toEqual([issue.detail]);
    expect(older.issues.every((held) => ruleTakes(held.detail))).toBe(true);
    expect(older.escalationNotes.map(asRead)).toEqual(asWritten.escalationNotes);
    expect(older.escalationNotes.every(ruleTakes)).toBe(true);
    expect(EventDayOpsBoardSchema.safeParse(older).success).toBe(true);
    expect({ ...older, issues: [], escalationNotes: [] }).toEqual({ ...asWritten, issues: [], escalationNotes: [] });
    // The title never carried the rule, and is left exactly as written.
    expect(issueForOlderPages(issue).title).toBe(issue.title);
  });
});
