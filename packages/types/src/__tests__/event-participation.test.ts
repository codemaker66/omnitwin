import { describe, expect, it } from "vitest";
import { EventParticipantSchema, LetInToEventSchema, TakenUpSchema } from "../event-participation.js";

describe("letting somebody in to an event", () => {
  it("keeps an address trimmed and in small letters, takes the person for a client, and needs no name", () => {
    expect(LetInToEventSchema.parse({ email: "  Morag.Reid@Example.Test " })).toEqual({ email: "morag.reid@example.test", name: null, part: "client" });
    expect(LetInToEventSchema.parse({ email: "pa@example.test", name: "  Isla Ross ", part: "planner" })).toEqual({ email: "pa@example.test", name: "Isla Ross", part: "planner" });
  });

  it("refuses what is no address, a name of spaces or too long a one, a part there is not, and anything it does not know", () => {
    const takes = (body: Record<string, unknown>): boolean => LetInToEventSchema.safeParse({ email: "morag@example.test", ...body }).success;
    expect(takes({})).toBe(true);
    for (const email of ["", "morag", "morag@", "a b@example.test", `${"m".repeat(250)}@example.test`]) expect(takes({ email }), email).toBe(false);
    for (const name of ["", "   ", "n".repeat(201)]) expect(takes({ name }), name).toBe(false);
    for (const body of [{ part: "staff" }, { role: "admin" }, { userId: "someone" }]) expect(takes(body), JSON.stringify(body)).toBe(false);
  });
});

describe("what is told of them", () => {
  const row = { id: "11111111-1111-4111-8111-111111111111", email: "morag@example.test", name: null, part: "client", takenUp: true,
    takenUpAt: null, addedAt: null, addedByName: null, removedAt: null, removedByName: null };

  it("holds somebody whose moments nobody recorded, and gives no account away", () => {
    expect(EventParticipantSchema.parse(row)).toEqual(row);
    expect(EventParticipantSchema.parse({ ...row, userId: "22222222-2222-4222-8222-222222222222" })).toEqual(row);
  });

  it("counts what was taken up, and says whether the account works for a venue", () => {
    expect(TakenUpSchema.parse({ takenUp: 0, worksForAVenue: true })).toEqual({ takenUp: 0, worksForAVenue: true });
    for (const takenUp of [-1, 0.5, "1"]) expect(TakenUpSchema.safeParse({ takenUp, worksForAVenue: false }).success, String(takenUp)).toBe(false);
  });
});
