import { randomUUID } from "node:crypto";
import { GUEST_FINDER_LIMITS, type FoundGuest } from "@omnitwin/types/plan-guests";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { JwtUser } from "../middleware/auth.js";

// ---------------------------------------------------------------------------
// Looking for a guest who asks for their name to be taken away, and taking it
// away, with no database: who may, what is refused before anything is read,
// and what the log says. What is found and what goes is proven on a real one,
// by plan-guest-removal-postgres.test.ts.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

const services = vi.hoisted(() => ({ find: vi.fn(), remove: vi.fn() }));
vi.mock("../services/plan-guest-erasure.js", () => ({ findPlanGuests: services.find, removePlanGuests: services.remove }));
const { guestCardRoutes } = await import("../routes/guest-cards.js");

const VENUE = "3c1d9b52-8e07-4f6a-b2d4-71a05c9e8f13";
const person = (role: string, venueId: string | null, platformRole: JwtUser["platformRole"] = "none"): JwtUser =>
  ({ id: randomUUID(), email: "somebody@example.com", name: "TEST ONLY", role, venueId, platformRole });
const MANAGER = person("manager", VENUE);
const FOUND: FoundGuest = {
  planId: randomUUID(), seated: true, key: randomUUID(), fits: "whole", planName: "A dinner", planDeleted: false, removeOn: "2027-07-24",
  guestName: "CANARYGUEST Morven", guestParty: "", hasNeeds: true, standsIn: ["name"],
};

const lines: string[] = [];
let server: FastifyInstance;
beforeAll(async () => {
  server = Fastify({ logger: { level: "info", stream: { write: (line: string) => { lines.push(line); } } } });
  await server.register(guestCardRoutes, { db: {} as never, prefix: "/guest-cards" });
  await server.inject({ method: "POST", url: "/guest-cards/find" });
}, 60_000);
afterAll(async () => { await server.close(); });
beforeEach(() => {
  services.find.mockReset().mockResolvedValue({ found: [FOUND], more: false });
  services.remove.mockReset().mockResolvedValue({ kind: "removed", guests: 1, parties: 0 });
  lines.length = 0;
});

const post = async (what: "find" | "remove", body: unknown, user: JwtUser | null = MANAGER) => {
  const answer = await server.inject({
    method: "POST", url: `/guest-cards/${what}`, headers: { "content-type": "application/json", ...(user === null ? {} : { authorization: `Bearer ${JSON.stringify(user)}` }) }, payload: JSON.stringify(body),
  });
  return { status: answer.statusCode, text: answer.body, body: answer.json<{ code?: string; data?: unknown }>(), cache: answer.headers["cache-control"] };
};
const FIND = { name: "CANARYGUEST Morven", planId: null };
const REMOVE = { guests: [{ planId: FOUND.planId, seated: true, key: FOUND.key, guestName: FOUND.guestName, guestParty: "", take: "guest" }] };

describe("a guest who asks for their name to be taken away", () => {
  it("is looked for, and taken away, by an administrator or a manager of a venue, at that venue alone", async () => {
    for (const user of [person("admin", VENUE), MANAGER, person("manager", VENUE, "admin")]) {
      expect(await post("find", FIND, user)).toMatchObject({ status: 200, body: { data: { found: [FOUND], more: false } }, cache: "private, no-store" });
      expect(services.find.mock.calls.at(-1)?.slice(1)).toEqual([VENUE, FIND]);
      expect(await post("remove", REMOVE, user)).toMatchObject({ status: 200, body: { data: { guests: 1, parties: 0 } } });
      expect(services.remove.mock.calls.at(-1)?.slice(1)).toEqual([VENUE, user.id, REMOVE]);
    }
  });

  it("is nobody else's to look for: not the staff's, the hallkeeper's or the planner's, and not the platform's own", async () => {
    const others = [...["staff", "hallkeeper", "sales", "caterer", "planner", "client"].map((role) => person(role, VENUE)), person("admin", null), person("admin", null, "admin"), person("client", null, "admin"), person("client", VENUE, "admin")];
    for (const user of others) {
      for (const [what, body] of [["find", FIND], ["remove", REMOVE]] as const) {
        // Said before the request is read, so that a wrong one tells them no more.
        for (const sent of [body, {}]) expect(await post(what, sent, user), `${user.role} ${user.platformRole}`).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
      }
    }
    for (const what of ["find", "remove"] as const) expect((await post(what, FIND, null)).status).toBe(401);
    expect([services.find.mock.calls, services.remove.mock.calls]).toEqual([[], []]);
  });

  it("a request that is none is refused without what it says", async () => {
    const one = REMOVE.guests[0];
    const wrong: readonly (readonly ["find" | "remove", unknown])[] = [
      ["find", { name: "CANARYGUEST" }], ["find", { ...FIND, name: "x" }], ["find", { ...FIND, name: "..." }], ["find", { ...FIND, name: "CANARYGUEST\nMorven" }],
      ["find", { ...FIND, name: `CANARYGUEST ${"x".repeat(GUEST_FINDER_LIMITS.name)}` }], ["find", { ...FIND, planId: "CANARYGUEST" }], ["find", { ...FIND, venueId: randomUUID() }],
      ["remove", { guests: [] }], ["remove", { guests: [{ ...one, take: "needs" }] }], ["remove", { guests: [{ ...one, take: "party" }] }], ["remove", { guests: [{ ...one, name: "CANARYGUEST" }] }], ["remove", { guests: [{ ...one, guestName: undefined }] }],
    ];
    for (const [what, body] of wrong) {
      const answer = await post(what, body);
      expect([answer.status, answer.body.code, answer.text.includes("CANARYGUEST")], JSON.stringify(body)).toEqual([400, "VALIDATION_ERROR", false]);
    }
    expect([services.find.mock.calls, services.remove.mock.calls]).toEqual([[], []]);
  });

  it("nothing goes where one of the plans is not the venue's or one of the guests is not as they were found, and one that somebody holds is to be tried again", async () => {
    services.remove.mockResolvedValueOnce({ kind: "not-there" });
    expect(await post("remove", REMOVE)).toMatchObject({ status: 404, body: { code: "PLAN_NOT_FOUND" } });
    services.remove.mockResolvedValueOnce({ kind: "changed" });
    const changed = await post("remove", REMOVE);
    expect([changed.status, changed.body.code, changed.text.includes("CANARYGUEST")]).toEqual([409, "GUESTS_CHANGED", false]);
    services.remove.mockRejectedValueOnce(new Error("Failed query", { cause: Object.assign(new Error("CANARYGUEST"), { code: "40P01" }) }));
    const held = await post("remove", REMOVE);
    expect([held.status, held.text.includes("CANARYGUEST")]).toEqual([409, false]);
  });

  it("the log says how many, and never for whom", async () => {
    await post("find", FIND);
    await post("remove", REMOVE);
    const said = lines.map((line) => JSON.parse(line) as { event?: string }).filter(({ event }) => event !== undefined);
    expect(said).toEqual([
      expect.objectContaining({ event: "guest_cards.searched", venueId: VENUE, found: 1, more: false }),
      expect.objectContaining({ event: "guest_cards.removed", venueId: VENUE, guests: 1, parties: 0 }),
    ]);
    expect(lines.join("")).not.toMatch(/CANARYGUEST|Morven/u);
  });
});
