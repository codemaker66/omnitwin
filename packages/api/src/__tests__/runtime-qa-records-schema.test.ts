import { describe, expect, it } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import { runtimeQaRecords } from "../db/schema.js";

describe("runtime QA records Drizzle schema", () => {
  it("exposes reviewed QA and public exposure registration columns", () => {
    expect(getTableName(runtimeQaRecords)).toBe("runtime_qa_records");

    const cols = getTableColumns(runtimeQaRecords);
    expect(cols.runtimePackageId.name).toBe("runtime_package_id");
    expect(cols.recordId.name).toBe("record_id");
    expect(cols.recordJson.name).toBe("record_json");
    expect(cols.signedTransformArtifactId.name).toBe("signed_transform_artifact_id");
    expect(cols.publicExposureDecision.name).toBe("public_exposure_decision");
    expect(cols.assetEvidenceStatus.name).toBe("asset_evidence_status");
    expect(cols.runtimeStatus.name).toBe("runtime_status");
    expect(cols.reviewedBy.name).toBe("reviewed_by");
  });
});
