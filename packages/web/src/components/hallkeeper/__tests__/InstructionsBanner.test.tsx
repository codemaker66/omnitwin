import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { EventInstructionsSchema } from "@omnitwin/types";
import { InstructionsBanner } from "../InstructionsBanner.js";

// ---------------------------------------------------------------------------
// A phase deadline reads in the venue's zone and British 24-hour time
// (roadmap N4), whatever language the reader's phone is set to. The day-of
// contact's number is dialled as "Keep in view" dials it.
// ---------------------------------------------------------------------------

afterEach(cleanup);

describe("InstructionsBanner", () => {
  it("gives a phase deadline in the venue's zone and 24-hour time", () => {
    const instructions = EventInstructionsSchema.parse({
      // Saturday 19 September 2026, 18:30 in Glasgow (BST).
      phaseDeadlines: [{ phase: "furniture", deadline: "2026-09-19T17:30:00.000Z", reason: "" }],
    });
    render(<InstructionsBanner instructions={instructions} timezone="Europe/London" eventDay="2026-09-19" />);
    expect(screen.getByText("18:30")).toBeTruthy();
  });

  // An hour alone reads as the event's day: Friday's "18:00" would send a crew in on the Saturday evening.
  const threeDeadlines = EventInstructionsSchema.parse({
    phaseDeadlines: [
      { phase: "structure", deadline: "2026-09-18T17:00:00.000Z", reason: "" },
      // 00:30 on the Saturday in Glasgow, still Friday in UTC.
      { phase: "furniture", deadline: "2026-09-18T23:30:00.000Z", reason: "" },
      { phase: "dress", deadline: "2026-09-19T09:00:00.000Z", reason: "Florist at ten" },
    ],
  });
  const chip = (phase: string): string | null | undefined => screen.getByText(phase).parentElement?.textContent;

  it("names the day of a deadline that is not on the event's day, and gives the others their hour alone", () => {
    render(<InstructionsBanner instructions={threeDeadlines} timezone="Europe/London" eventDay="2026-09-19" />);
    expect(chip("Structure")).toBe("StructureFri 18 Sept, 18:00");
    expect(chip("Furniture")).toBe("Furniture00:30");
    expect(chip("Dress")).toBe("Dress10:00· Florist at ten");
  });

  it("names every deadline's day when no booking says which day the event is", () => {
    render(<InstructionsBanner instructions={threeDeadlines} timezone="Europe/London" eventDay={null} />);
    expect(chip("Structure")).toBe("StructureFri 18 Sept, 18:00");
    expect(chip("Furniture")).toBe("FurnitureSat 19 Sept, 00:30");
    expect(chip("Dress")).toBe("DressSat 19 Sept, 10:00· Florist at ten");
  });

  // A phone dials the bracketed 0 too when the link keeps it: +4407700900123, a wrong number.
  it("dials the day-of contact's number without the (0), and shows it as it was typed", () => {
    const instructions = EventInstructionsSchema.parse({
      dayOfContact: { name: "Catherine Bell", role: "Event manager", phone: "+44 (0)7700 900123", email: "" },
    });
    render(<InstructionsBanner instructions={instructions} timezone="Europe/London" eventDay={null} />);
    expect(screen.getByRole("link", { name: "+44 (0)7700 900123" }).getAttribute("href")).toBe("tel:+447700900123");
  });
});
