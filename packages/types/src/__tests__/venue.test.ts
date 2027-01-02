import { describe, it, expect } from "vitest";
import {
  VenueIdSchema,
  VenueSlugSchema,
  BrandColourSchema,
  VenueSchema,
  CreateVenueSchema,
  TimezoneSchema,
} from "../venue.js";

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const VALID_UUID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const VALID_DATETIME = "2025-01-15T10:30:00.000Z";

const validVenue = {
  id: VALID_UUID,
  name: "Trades Hall Glasgow",
  address: "85 Glassford Street, Glasgow G1 1UH",
  slug: "trades-hall-glasgow",
  logoUrl: "https://example.com/logo.png",
  brandColour: "#1A2B3C",
  createdAt: VALID_DATETIME,
  updatedAt: VALID_DATETIME,
};

const validCreateVenue = {
  name: "Trades Hall Glasgow",
  address: "85 Glassford Street, Glasgow G1 1UH",
  slug: "trades-hall-glasgow",
  logoUrl: "https://example.com/logo.png",
  brandColour: "#1A2B3C",
};

describe("VenueIdSchema", () => {
  it.each([
    ["accepts a valid UUID v4", VALID_UUID, true],
    ["rejects a non-UUID string", "not-a-uuid", false],
    ["rejects an empty string", "", false],
    ["rejects a number", 12345, false],
  ] as const)("%s", (_case, value, taken) => {
    expect(VenueIdSchema.safeParse(value).success).toBe(taken);
  });
});

describe("VenueSlugSchema", () => {
  it.each([
    ["accepts a valid slug", "trades-hall-glasgow", true],
    ["accepts a single word slug", "venue", true],
    ["rejects uppercase characters", "Trades-Hall", false],
    ["rejects spaces", "trades hall", false],
    ["rejects leading hyphen", "-trades-hall", false],
    ["rejects trailing hyphen", "trades-hall-", false],
    ["rejects consecutive hyphens", "trades--hall", false],
    ["rejects empty string", "", false],
    ["rejects slug over 100 characters", "a".repeat(101), false],
    ["accepts slug of exactly 100 characters", "a".repeat(100), true],
  ] as const)("%s", (_case, value, taken) => {
    expect(VenueSlugSchema.safeParse(value).success).toBe(taken);
  });
});

describe("BrandColourSchema", () => {
  it.each([
    ["accepts a valid hex colour", "#FF5733", true],
    ["accepts lowercase hex colour", "#ff5733", true],
    ["accepts mixed case hex colour", "#aAbBcC", true],
    ["accepts null", null, true],
    ["rejects 3-digit hex shorthand", "#F00", false],
    ["rejects 8-digit hex (with alpha)", "#FF5733AA", false],
    ["rejects missing hash", "FF5733", false],
    ["rejects non-hex characters", "#GGGGGG", false],
    ["rejects empty string", "", false],
  ] as const)("%s", (_case, value, taken) => {
    expect(BrandColourSchema.safeParse(value).success).toBe(taken);
  });
});

describe("VenueSchema", () => {
  it("accepts a fully valid venue", () => {
    const result = VenueSchema.safeParse(validVenue);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("Trades Hall Glasgow");
    }
  });

  it("trims whitespace from name", () => {
    const result = VenueSchema.safeParse({ ...validVenue, name: "  Trades Hall  " });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("Trades Hall");
    }
  });

  it("trims whitespace from address", () => {
    const result = VenueSchema.safeParse({ ...validVenue, address: "  85 Glassford Street  " });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.address).toBe("85 Glassford Street");
    }
  });

  it.each(["id", "name", "address", "slug", "logoUrl", "brandColour", "createdAt", "updatedAt"] as const)("rejects missing %s", (field) => {
    const { [field]: _, ...rest } = validVenue;
    expect(VenueSchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ["accepts null logoUrl", { logoUrl: null }, true],
    ["accepts null brandColour", { brandColour: null }, true],
    ["rejects whitespace-only name (empty after trim)", { name: "   " }, false],
    ["rejects whitespace-only address (empty after trim)", { address: "   " }, false],
    ["rejects invalid UUID for id", { id: "not-a-uuid" }, false],
    ["rejects invalid URL for logoUrl", { logoUrl: "not-a-url" }, false],
    ["rejects invalid hex for brandColour", { brandColour: "red" }, false],
    ["rejects invalid datetime for createdAt", { createdAt: "not-a-date" }, false],
    ["rejects invalid datetime for updatedAt", { updatedAt: "2025-13-45" }, false],
    ["rejects name exceeding 200 characters", { name: "A".repeat(201) }, false],
    ["accepts name of exactly 200 characters", { name: "A".repeat(200) }, true],
    ["rejects address exceeding 500 characters", { address: "A".repeat(501) }, false],
    ["rejects empty string name", { name: "" }, false],
  ] as const)("%s", (_case, change, taken) => {
    expect(VenueSchema.safeParse({ ...validVenue, ...change }).success).toBe(taken);
  });
});

describe("CreateVenueSchema", () => {
  it("accepts a fully valid create venue payload", () => {
    const result = CreateVenueSchema.safeParse(validCreateVenue);
    expect(result.success).toBe(true);
  });

  it.each(["name", "address", "slug", "logoUrl", "brandColour"] as const)("rejects missing %s", (field) => {
    const { [field]: _, ...rest } = validCreateVenue;
    expect(CreateVenueSchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ["id", VALID_UUID],
    ["createdAt", VALID_DATETIME],
  ] as const)("does not accept %s field (strips extra keys)", (field, value) => {
    expect(field in CreateVenueSchema.parse({ ...validCreateVenue, [field]: value })).toBe(false);
  });

  it("accepts null for both nullable fields", () => {
    const result = CreateVenueSchema.safeParse({
      ...validCreateVenue,
      logoUrl: null,
      brandColour: null,
    });
    expect(result.success).toBe(true);
  });
});

describe("TimezoneSchema", () => {
  it("takes every name the runtime's own formatter takes, however it is written", () => {
    for (const zone of ["Europe/London", "europe/london", "US/Eastern", "UTC", "America/New_York"]) {
      expect(TimezoneSchema.safeParse(zone).data, zone).toBe(zone);
    }
  });

  it("refuses a zone nobody knows and an offset, which has no summer time", () => {
    for (const zone of ["", "Mars/Base", "+01:00", "-05:00", "London time"]) {
      expect(TimezoneSchema.safeParse(zone).success, zone).toBe(false);
    }
  });
});
