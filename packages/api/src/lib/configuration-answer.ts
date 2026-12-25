import type { configurations } from "../db/schema.js";

// ---------------------------------------------------------------------------
// A plan's own row, as the routes that answer it whole send it.
//
// Eight answers send every column of a plan's row, two of them to anyone who
// holds the plan's link. Migration 0115 gave the row three columns that say
// how the API keeps the plan and are nobody else's business; the one read that
// answers them (GET /plans/:id) says them in its own words. Each of the eight
// goes through here, so it sends what it sent before, key for key and in the
// same order.
//
// A plan that is kept as a document says one word more: that it opens in
// Trades Hall Studio. The address in people's mails and bookmarks is the older
// planner's, and only this tells its page to lead them on. It is a word for
// what to do, and not the number the row is kept under. A page that was loaded
// before it does not know the key and passes over it.
// ---------------------------------------------------------------------------

type OwnBusiness = "planFormat" | "removals" | "notesRemovedAt";

/** The row without the columns that are the API's own. Every other key keeps its place; `openIn` is there only for a plan that opens in Studio. */
export function configurationAnswer<Plan extends Pick<typeof configurations.$inferSelect, OwnBusiness>>(plan: Plan): Omit<Plan, OwnBusiness> & { readonly openIn?: "studio" } {
  const { planFormat, removals: _removals, notesRemovedAt: _notesRemovedAt, ...answered } = plan;
  return planFormat === 1 ? answered : { ...answered, openIn: "studio" };
}
