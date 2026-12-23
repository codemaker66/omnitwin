import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRADES_HALL_SITE, TRADES_HALL_VENUE_SLUG } from "../lib/venue-site.js";
import { verifyVenueSite } from "../scripts/verify-venue-site.js";

// The live check says "the sky answers" only when the API itself did: a gateway
// in front of an API that is down answers 503 as well.

const VENUE = { id: "11111111-1111-4111-8111-111111111111", slug: TRADES_HALL_VENUE_SLUG, ...TRADES_HALL_SITE };

describe("the check of a deployed venue's site and sky", () => {
  let said: string[] = [];
  beforeEach(() => {
    said = [];
    const keep = (text: string | Uint8Array): boolean => { said.push(String(text)); return true; };
    vi.spyOn(process.stdout, "write").mockImplementation(keep);
    vi.spyOn(process.stderr, "write").mockImplementation(keep);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  async function check(status: number, body: unknown): Promise<boolean> {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => Promise.resolve(input instanceof URL && input.pathname === "/venues"
      ? Response.json({ data: [VENUE] })
      : Response.json(body, { status })));
    return verifyVenueSite(new URL("https://api.example.test"));
  }

  it("accepts the API's own answer that the sky cannot be read just now", async () => {
    await expect(check(503, { error: "No forecast", code: "SKY_UNAVAILABLE" })).resolves.toBe(true);
    expect(said.join("")).toContain("Sky: 503 SKY_UNAVAILABLE");
  });

  it.each([[{ message: "upstream connect error" }], [{ error: "Busy", code: "DATABASE_UNAVAILABLE" }], [null]])("refuses any other 503: %j", async (body) => {
    await expect(check(503, body)).resolves.toBe(false);
    expect(said.join("")).toContain("without the API's SKY_UNAVAILABLE code");
  });
});
