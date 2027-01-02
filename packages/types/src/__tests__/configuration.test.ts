import { describe, it, expect } from "vitest";
import {
  ConfigurationIdSchema,
  ConfigurationStatusSchema,
  CONFIGURATION_STATUSES,
  LayoutStyleSchema,
  LAYOUT_STYLES,
  Vec3Schema,
  PlacedObjectSchema,
  ConfigurationSchema,
  CreateConfigurationSchema,
} from "../configuration.js";

const VALID_UUID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const VALID_VENUE_UUID = "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e";
const VALID_SPACE_UUID = "c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f";
const VALID_USER_UUID = "d4e5f6a7-b8c9-4d0e-9f2a-3b4c5d6e7f80";
const VALID_ASSET_UUID = "e5f6a7b8-c9d0-4e1f-aa3b-4c5d6e7f8091";
const VALID_DATETIME = "2025-01-15T10:30:00.000Z";

const validPlacedObject = {
  id: VALID_UUID,
  configurationId: VALID_SPACE_UUID, // any valid UUID
  assetDefinitionId: VALID_ASSET_UUID,
  positionX: "1.000",
  positionY: "0.000",
  positionZ: "2.500",
  rotationX: "0.000",
  rotationY: "1.571",
  rotationZ: "0.000",
  scale: "1.000",
  sortOrder: 0,
  metadata: null,
};

const validConfiguration = {
  id: VALID_UUID,
  venueId: VALID_VENUE_UUID,
  spaceId: VALID_SPACE_UUID,
  userId: VALID_USER_UUID,
  name: "Wedding Setup A",
  state: "draft" as const,
  layoutStyle: "ceremony" as const,
  isPublicPreview: false,
  guestCount: 100,
  isTemplate: false,
  visibility: "private" as const,
  thumbnailUrl: null,
  lightmapUrl: null,
  publishedAt: null,
  createdAt: VALID_DATETIME,
  updatedAt: VALID_DATETIME,
};

const validCreateConfiguration = {
  venueId: VALID_VENUE_UUID,
  spaceId: VALID_SPACE_UUID,
  name: "Wedding Setup A",
  layoutStyle: "ceremony" as const,
};

describe("ConfigurationIdSchema", () => {
  it.each([
    ["accepts a valid UUID", VALID_UUID, true],
    ["rejects a non-UUID string", "not-a-uuid", false],
    ["rejects an empty string", "", false],
  ] as const)("%s", (_case, value, taken) => {
    expect(ConfigurationIdSchema.safeParse(value).success).toBe(taken);
  });
});

describe("ConfigurationStatusSchema", () => {
  it.each([
    ["accepts 'draft'", "draft", true],
    ["accepts 'published'", "published", true],
    ["rejects 'archived' (not a valid status)", "archived", false],
    ["rejects 'Draft' (case sensitive)", "Draft", false],
    ["rejects 'PUBLISHED' (case sensitive)", "PUBLISHED", false],
    ["rejects empty string", "", false],
    ["rejects a number", 0, false],
    ["rejects null", null, false],
  ] as const)("%s", (_case, value, taken) => {
    expect(ConfigurationStatusSchema.safeParse(value).success).toBe(taken);
  });

  it("has exactly 2 valid statuses", () => {
    expect(CONFIGURATION_STATUSES).toHaveLength(2);
  });

  it("contains the expected statuses", () => {
    expect(CONFIGURATION_STATUSES).toEqual(["draft", "published"]);
  });
});

describe("LayoutStyleSchema", () => {
  it.each(LAYOUT_STYLES)("accepts '%s'", (style) => {
    expect(LayoutStyleSchema.safeParse(style).success).toBe(true);
  });

  it("has exactly 8 layout styles", () => {
    expect(LAYOUT_STYLES).toHaveLength(8);
  });

  it("contains all expected styles", () => {
    expect(LAYOUT_STYLES).toEqual([
      "ceremony",
      "dinner-rounds",
      "dinner-banquet",
      "theatre",
      "boardroom",
      "cabaret",
      "cocktail",
      "custom",
    ]);
  });

  it.each([
    ["rejects 'wedding' (not a valid style)", "wedding"],
    ["rejects 'Ceremony' (case sensitive)", "Ceremony"],
    ["rejects empty string", ""],
    ["rejects null", null],
    ["rejects a number", 1],
  ] as const)("%s", (_case, value) => {
    expect(LayoutStyleSchema.safeParse(value).success).toBe(false);
  });
});

describe("Vec3Schema", () => {
  it.each([
    ["accepts valid coordinates", { x: 1, y: 2, z: 3 }, true],
    ["accepts zero vector", { x: 0, y: 0, z: 0 }, true],
    ["accepts negative values", { x: -10.5, y: -20.3, z: -0.001 }, true],
    ["rejects Infinity for x", { x: Infinity, y: 0, z: 0 }, false],
    ["rejects -Infinity for y", { x: 0, y: -Infinity, z: 0 }, false],
    ["rejects NaN for z", { x: 0, y: 0, z: NaN }, false],
    ["rejects missing x", { y: 0, z: 0 }, false],
    ["rejects missing y", { x: 0, z: 0 }, false],
    ["rejects missing z", { x: 0, y: 0 }, false],
    ["rejects string values", { x: "1", y: "2", z: "3" }, false],
  ] as const)("%s", (_case, value, taken) => {
    expect(Vec3Schema.safeParse(value).success).toBe(taken);
  });
});

// The flat shape of a stored row.
describe("PlacedObjectSchema", () => {
  it("accepts a valid placed object", () => {
    const result = PlacedObjectSchema.safeParse(validPlacedObject);
    expect(result.success).toBe(true);
  });

  it.each(["id", "configurationId", "assetDefinitionId", "positionX", "positionY", "positionZ", "rotationX", "scale", "sortOrder"] as const)(
    "rejects missing %s",
    (field) => {
      const { [field]: _, ...rest } = validPlacedObject;
      expect(PlacedObjectSchema.safeParse(rest).success).toBe(false);
    },
  );

  it.each([
    ["rejects invalid UUID for id", { id: "bad" }, false],
    ["rejects invalid UUID for assetDefinitionId", { assetDefinitionId: "bad" }, false],
    ["rejects negative sortOrder", { sortOrder: -1 }, false],
    ["rejects float sortOrder", { sortOrder: 1.5 }, false],
    ["accepts metadata as null", { metadata: null }, true],
    ["accepts metadata as a record of unknown values", { metadata: { note: "front row", priority: 1 } }, true],
    ["accepts numeric string for positionX", { positionX: "-5.123" }, true],
  ] as const)("%s", (_case, change, taken) => {
    expect(PlacedObjectSchema.safeParse({ ...validPlacedObject, ...change }).success).toBe(taken);
  });
});

describe("ConfigurationSchema", () => {
  it("accepts a fully valid draft configuration", () => {
    const result = ConfigurationSchema.safeParse(validConfiguration);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("Wedding Setup A");
      expect(result.data.state).toBe("draft");
    }
  });

  it("accepts a published configuration with lightmapUrl and publishedAt", () => {
    const published = {
      ...validConfiguration,
      state: "published",
      lightmapUrl: "https://cdn.example.com/lightmap.exr",
      publishedAt: "2025-02-01T14:00:00.000Z",
    };
    const result = ConfigurationSchema.safeParse(published);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.state).toBe("published");
      expect(result.data.lightmapUrl).toBe("https://cdn.example.com/lightmap.exr");
      expect(result.data.publishedAt).toBe("2025-02-01T14:00:00.000Z");
    }
  });

  it("accepts a draft with null lightmapUrl and null publishedAt", () => {
    const result = ConfigurationSchema.safeParse(validConfiguration);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.lightmapUrl).toBeNull();
      expect(result.data.publishedAt).toBeNull();
    }
  });

  it("accepts null userId (anonymous configuration)", () => {
    const result = ConfigurationSchema.safeParse({ ...validConfiguration, userId: null });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.userId).toBeNull();
    }
  });

  it("accepts all visibility values", () => {
    for (const vis of ["private", "staff", "public"] as const) {
      const result = ConfigurationSchema.safeParse({ ...validConfiguration, visibility: vis });
      expect(result.success).toBe(true);
    }
  });

  it("trims whitespace from name", () => {
    const result = ConfigurationSchema.safeParse({ ...validConfiguration, name: "  Wedding Setup A  " });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("Wedding Setup A");
    }
  });

  it("accepts all layout styles in a configuration", () => {
    for (const style of LAYOUT_STYLES) {
      const result = ConfigurationSchema.safeParse({ ...validConfiguration, layoutStyle: style });
      expect(result.success).toBe(true);
    }
  });

  it.each([
    ["rejects missing id", "id"],
    ["rejects missing venueId", "venueId"],
    ["rejects missing spaceId", "spaceId"],
    ["rejects missing name", "name"],
    ["rejects missing state", "state"],
    ["rejects missing layoutStyle", "layoutStyle"],
    ["rejects missing lightmapUrl (required but nullable)", "lightmapUrl"],
    ["rejects missing publishedAt (required but nullable)", "publishedAt"],
    ["rejects missing createdAt", "createdAt"],
    ["rejects missing updatedAt", "updatedAt"],
  ] as const)("%s", (_case, field) => {
    const { [field]: _, ...rest } = validConfiguration;
    expect(ConfigurationSchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ["accepts isPublicPreview true", { isPublicPreview: true }, true],
    ["accepts isTemplate true", { isTemplate: true }, true],
    ["rejects whitespace-only name", { name: "   " }, false],
    ["rejects empty string name", { name: "" }, false],
    ["rejects name exceeding 200 characters", { name: "A".repeat(201) }, false],
    ["accepts name of exactly 200 characters", { name: "A".repeat(200) }, true],
    ["rejects invalid UUID for id", { id: "bad" }, false],
    ["rejects invalid UUID for venueId", { venueId: "bad" }, false],
    ["rejects invalid UUID for spaceId", { spaceId: "bad" }, false],
    ["rejects invalid state value", { state: "pending" }, false],
    ["rejects invalid layoutStyle value", { layoutStyle: "wedding" }, false],
    ["rejects invalid URL for lightmapUrl", { lightmapUrl: "not-a-url" }, false],
    ["rejects invalid datetime for publishedAt", { publishedAt: "not-a-date" }, false],
    ["rejects invalid datetime for createdAt", { createdAt: "nope" }, false],
    ["rejects negative guestCount", { guestCount: -1 }, false],
    ["accepts guestCount of 0", { guestCount: 0 }, true],
  ] as const)("%s", (_case, change, taken) => {
    expect(ConfigurationSchema.safeParse({ ...validConfiguration, ...change }).success).toBe(taken);
  });
});

describe("CreateConfigurationSchema", () => {
  it("accepts a valid create configuration payload", () => {
    const result = CreateConfigurationSchema.safeParse(validCreateConfiguration);
    expect(result.success).toBe(true);
  });

  it.each([
    ["defaults guestCount to 0 when omitted", "guestCount", 0],
    ["defaults isTemplate to false when omitted", "isTemplate", false],
    ["defaults visibility to 'private' when omitted", "visibility", "private"],
  ] as const)("%s", (_case, field, value) => {
    expect(CreateConfigurationSchema.parse(validCreateConfiguration)[field]).toBe(value);
  });

  it.each(["venueId", "spaceId", "name", "layoutStyle"] as const)("rejects missing %s", (field) => {
    const { [field]: _, ...rest } = validCreateConfiguration;
    expect(CreateConfigurationSchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ["id", VALID_UUID],
    ["state", "draft"],
    ["lightmapUrl", "https://example.com/lightmap.exr"],
    ["publishedAt", VALID_DATETIME],
  ] as const)("does not accept %s field (strips extra keys)", (field, value) => {
    expect(field in CreateConfigurationSchema.parse({ ...validCreateConfiguration, [field]: value })).toBe(false);
  });
});
