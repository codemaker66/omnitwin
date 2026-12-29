import { describe, expect, it } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import {
  activities,
  clientAccounts,
  contacts,
  followUpTasks,
  opportunities,
  opportunityStatusHistory,
  packageSelections,
  proposalComments,
  proposalShareTokens,
  proposals,
  quotes,
} from "../db/schema.js";

describe("commercial spine Drizzle schema", () => {
  it("exposes CRM, proposal-share, and package tables under SQL names", () => {
    expect(getTableName(clientAccounts)).toBe("client_accounts");
    expect(getTableName(contacts)).toBe("contacts");
    expect(getTableName(opportunities)).toBe("opportunities");
    expect(getTableName(opportunityStatusHistory)).toBe("opportunity_status_history");
    expect(getTableName(activities)).toBe("activities");
    expect(getTableName(followUpTasks)).toBe("follow_up_tasks");
    expect(getTableName(proposalShareTokens)).toBe("proposal_share_tokens");
    expect(getTableName(proposalComments)).toBe("proposal_comments");
    expect(getTableName(packageSelections)).toBe("package_selections");
  });

  it("links proposals and quotes to opportunities", () => {
    const proposalCols = getTableColumns(proposals);
    const quoteCols = getTableColumns(quotes);
    expect(proposalCols.opportunityId.name).toBe("opportunity_id");
    expect(quoteCols.opportunityId.name).toBe("opportunity_id");
  });

  it("stores share tokens as hashes and package money as integer minor units", () => {
    const tokenCols = getTableColumns(proposalShareTokens);
    expect(tokenCols.tokenHash.name).toBe("token_hash");
    expect(tokenCols.tokenHash.getSQLType()).toBe("varchar(64)");

    const packageCols = getTableColumns(packageSelections);
    expect(packageCols.unitAmountMinor.getSQLType()).toBe("integer");
    expect(packageCols.totalMinor.getSQLType()).toBe("integer");
    expect(packageCols.quantity.getSQLType()).toBe("integer");
  });
});
