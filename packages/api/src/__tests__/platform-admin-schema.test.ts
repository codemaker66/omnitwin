import { describe, expect, it } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { users } from "../db/schema.js";

describe("platform admin user schema", () => {
  it("stores Venviewer platform authority separately from venue user role", () => {
    const cols = getTableColumns(users);
    expect(cols.role.name).toBe("role");
    expect(cols.platformRole.name).toBe("platform_role");
    expect(cols.platformRole.getSQLType()).toBe("varchar(20)");
    expect(cols.platformRole.notNull).toBe(true);
  });
});
