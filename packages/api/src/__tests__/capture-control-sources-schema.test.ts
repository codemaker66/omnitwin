import { describe, expect, it } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { captureControlSourceRecords } from "../db/schema.js";

describe("capture control source records Drizzle schema", () => {
  it("exposes capture-control evidence columns", () => {
    expect(getTableName(captureControlSourceRecords)).toBe("capture_control_source_records");

    const cols = getTableColumns(captureControlSourceRecords);
    expect(cols.venueSlug.name).toBe("venue_slug");
    expect(cols.roomSlug.name).toBe("room_slug");
    expect(cols.runtimePackageId.name).toBe("runtime_package_id");
    expect(cols.transformArtifactId.name).toBe("transform_artifact_id");
    expect(cols.sourceId.name).toBe("source_id");
    expect(cols.sourceClass.name).toBe("source_class");
    expect(cols.poseAuthorityLevel.name).toBe("pose_authority_level");
    expect(cols.qaStatus.name).toBe("qa_status");
    expect(cols.sourceRecord.name).toBe("source_record");
    expect(cols.reviewNote.name).toBe("review_note");
    expect(cols.registeredBy.name).toBe("registered_by");
  });
});
