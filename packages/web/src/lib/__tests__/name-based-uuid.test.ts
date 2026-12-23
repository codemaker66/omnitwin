import { createHash, randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { nameBasedUuid } from "../name-based-uuid.js";

// ---------------------------------------------------------------------------
// The version 5 UUID of a name, made in the browser without a request. Every
// build must give the same UUID for the same name for ever: two people's pages
// from two releases rely on it. So the values here are fixed, and two of them
// are the catalogue's own ids, made by the API's stock import from the same
// standard.
// ---------------------------------------------------------------------------

/** The catalogue's namespace (packages/api import-venue-stock). */
const CATALOGUE = "43033bd6-17fd-599e-b305-0bd60dec57f0";

/** The same standard over Node's own SHA-1, as the API's stock import makes it. */
function byNodesOwnHash(namespace: string, name: string): string {
  const digest = createHash("sha1").update(Buffer.concat([Buffer.from(namespace.replaceAll("-", ""), "hex"), Buffer.from(name, "utf8")])).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}

describe("a name-based UUID", () => {
  it("is the catalogue's own id for a catalogue name, as the API's stock import makes it", () => {
    expect(nameBasedUuid(CATALOGUE, "round-table-6ft")).toBe("a1ef4d89-7786-5878-bee1-87b3fac28200");
    expect(nameBasedUuid(CATALOGUE, "banquet-chair")).toBe("4dfcae64-b6e3-54f8-817f-af041edab935");
  });

  it("gives these fixed values, for an empty name, a name in other scripts and a long one", () => {
    const namespace = "2f30b051-8677-551c-b438-5b19938f8e87";
    expect(nameBasedUuid(CATALOGUE, "piece-identity-replacement")).toBe(namespace);
    expect(nameBasedUuid(namespace, "")).toBe("acd85143-8b7b-564a-a349-6bdaa0ca1a1b");
    expect(nameBasedUuid(namespace, "Salle à manger — ☃")).toBe("e582aa18-2bc6-5e78-9022-0f0794eac26c");
    expect(nameBasedUuid(namespace, "x".repeat(200))).toBe("bb38a19c-25d0-5873-af42-b487c630b1ec");
  });

  it("is the same as the standard made over Node's own SHA-1, for every length of name across the hash's blocks", () => {
    const differing: string[] = [];
    for (let length = 0; length < 300; length += 1) {
      const namespace = randomUUID();
      const name = randomBytes(length).toString("latin1");
      if (nameBasedUuid(namespace, name) !== byNodesOwnHash(namespace, name)) differing.push(`${String(length)}: ${namespace}`);
    }
    expect(differing).toEqual([]);
  });

  it("is a version 5 UUID that the API's and the device copy's schemas take, whatever the case of the namespace", () => {
    const made = nameBasedUuid(CATALOGUE.toUpperCase(), "banquet-chair");
    expect(made).toBe("4dfcae64-b6e3-54f8-817f-af041edab935");
    expect(z.uuid().safeParse(made).success).toBe(true);
    expect(made[14]).toBe("5");
  });
});
