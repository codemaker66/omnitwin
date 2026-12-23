import { describe, expect, it } from "vitest";
import { violatesPhaseTemplateUnique } from "../routes/events.js";

// ---------------------------------------------------------------------------
// Which refusals of a new phase POST /events/:id/phases answers "This event
// already has a phase of that kind" (409): only a unique violation (23505) of
// event_phases_event_template_unique. Another constraint's unique violation
// is not that, and is thrown as before. The route's own insert cannot raise
// another today (a phase's id is a fresh UUID), so the constraint's name is
// held here, on both shapes a refusal reaches the route in: the driver's own
// error (the Neon driver, as production uses it) and drizzle's wrapper with
// the driver's error as its cause (node-postgres). No database.
// ---------------------------------------------------------------------------

/** A PostgreSQL refusal as the driver raises it: its SQLSTATE and the constraint it names. */
function refusal(code: string, constraint: string): Error {
  return Object.assign(new Error(`TEST ONLY: refused by ${constraint}`), { code, constraint });
}

/** The same refusal as drizzle passes it on: a wrapper whose cause is the driver's error. */
function wrapped(cause: Error): Error {
  return new Error("TEST ONLY: Failed query: insert into \"event_phases\"", { cause });
}

describe("violatesPhaseTemplateUnique", () => {
  it.each([
    ["the driver's own error", (error: Error): Error => error],
    ["drizzle's wrapper", wrapped],
  ] as const)("is the template's own unique violation, as %s", (_shape, shaped) => {
    expect(violatesPhaseTemplateUnique(shaped(refusal("23505", "event_phases_event_template_unique")))).toBe(true);
  });

  it.each([
    ["the driver's own error", (error: Error): Error => error],
    ["drizzle's wrapper", wrapped],
  ] as const)("is not another constraint's unique violation, as %s", (_shape, shaped) => {
    expect(violatesPhaseTemplateUnique(shaped(refusal("23505", "event_phases_pkey")))).toBe(false);
    expect(violatesPhaseTemplateUnique(shaped(refusal("23505", "event_phases_event_id_id_unique")))).toBe(false);
  });

  it("is not another refusal that names the template's constraint", () => {
    expect(violatesPhaseTemplateUnique(wrapped(refusal("23503", "event_phases_event_template_unique")))).toBe(false);
    expect(violatesPhaseTemplateUnique(new Error("TEST ONLY: no SQLSTATE at all"))).toBe(false);
  });
});
