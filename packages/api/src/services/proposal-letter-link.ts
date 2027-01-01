import { sql, type SQL } from "drizzle-orm";
import { emailSends, proposalShareTokens, proposals } from "../db/schema.js";
import { outerColumn } from "../utils/outer-column.js";
import { ONCE_QUIET_SECONDS } from "./email.js";
import { EMAILED_LINK_PREFIX } from "./proposal-link.js";

/**
 * Whether the link of the row being read is that of a letter that did not go,
 * for a query over `proposals` that looks at each one's links: nobody has it.
 * It is what emailStanding (services/email-standing.ts) says of the letter's
 * email, under the key the letter was sent by (services/proposal-emails.ts). A
 * letter that went, that is on its way, or that nobody can tell of leaves its
 * link counted; and so does one that was opened, whatever its email says.
 */
export function isLinkOfALetterThatDidNotGo(): SQL {
  const link = proposalShareTokens;
  return sql`(starts_with(${link.tokenPrefix}, ${EMAILED_LINK_PREFIX}) AND ${link.lastViewedAt} IS NULL AND NOT COALESCE((
    SELECT ${emailSends.status} IN ('sent', 'complained', 'pending', 'queued') FROM ${emailSends}
    WHERE ${emailSends.idempotencyKey} IN (
      SELECT concat_ws(':', 'proposal-emailed', ${outerColumn(proposals.id)}, ${outerColumn(link.id)}, version)
      FROM generate_series(1, ${outerColumn(proposals.currentVersion)}) AS version)
    LIMIT 1), ${link.revokedAt} IS NULL AND ${link.createdAt} > now() - make_interval(secs => ${ONCE_QUIET_SECONDS})))`;
}
