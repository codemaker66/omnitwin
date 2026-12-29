import { describe, expect, it } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { runtimeTransformArtifacts } from "../db/schema.js";

describe("runtime transform artifacts Drizzle schema", () => {
  it("exposes reviewed transform artifact registration columns", () => {
    expect(getTableName(runtimeTransformArtifacts)).toBe("runtime_transform_artifacts");

    const cols = getTableColumns(runtimeTransformArtifacts);
    expect(cols.runtimePackageId.name).toBe("runtime_package_id");
    expect(cols.venueSlug.name).toBe("venue_slug");
    expect(cols.roomSlug.name).toBe("room_slug");
    expect(cols.transformArtifactId.name).toBe("transform_artifact_id");
    expect(cols.transformArtifact.name).toBe("transform_artifact");
    expect(cols.reviewNote.name).toBe("review_note");
    expect(cols.registeredBy.name).toBe("registered_by");
  });
});
