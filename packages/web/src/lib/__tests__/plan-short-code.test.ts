import { describe, expect, it } from "vitest";
import { ShortCodeSchema } from "@omnitwin/types";
import { planShortCode } from "../plan-short-code.js";

describe("a plan's six characters", () => {
  it("are the ones that the platform gives, letter for letter", () => {
    const everything = Array.from({ length: 0x180 }, (_, at) => String.fromCodePoint(at));
    for (const one of everything) {
      const code = `k7m2p${one}`;
      if (code === code.trim().toLowerCase()) expect([one, planShortCode(code) !== null]).toEqual([one, ShortCodeSchema.safeParse(code).success]);
    }
  });

  it("are taken as somebody types them", () => {
    expect([planShortCode("K7M2PQ"), planShortCode(" k7m2pq ")]).toEqual(["k7m2pq", "k7m2pq"]);
  });

  it("are nothing else", () => {
    for (const other of [undefined, "", "k7m2p", "k7m2pqr", "k7m2p0", "k7m2/q", "studio", "new", "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d02"]) expect(planShortCode(other)).toBeNull();
  });
});
