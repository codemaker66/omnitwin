import { describe, expect, it } from "vitest";
import { deadlineName, doorName, doorTimeName } from "../event-details-names.js";

describe("the names of the rows on the event details", () => {
  it("say which deadline, door and time", () => {
    expect(deadlineName(0)).toBe("Deadline 1");
    expect(doorName({ label: "", events: [] }, 1)).toBe("Door 2");
    expect(doorName({ label: "  Side door ", events: [] }, 1)).toBe("Door 2, Side door");
    expect(doorTimeName({ label: "Side door", events: [] }, 1, 0)).toBe("Door 2, Side door, time 1");
  });
});
