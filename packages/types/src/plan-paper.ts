import { z } from "zod";

// ---------------------------------------------------------------------------
// A plan on paper, for whoever may share it: GET /plans/:id/paper.
//
// The file goes inside an answer like every other one of the plan's addresses,
// and not as a file by itself. So the page knows which version it shows, and an
// answer that was cut short is no answer.
// ---------------------------------------------------------------------------

/** How a PDF begins, "%PDF-", as it stands in base64. */
const BEGINS_AS_A_PDF = "JVBERi0";

export const PlanPaperSchema = z.object({
  /** What the file is called: "Grand Hall plan.pdf". */
  name: z.string().min(1).max(200),
  /** The file itself, in base64. */
  pdf: z.base64().startsWith(BEGINS_AS_A_PDF),
  /** The version of the plan that it shows, and when that was saved. */
  revision: z.number().int().nonnegative(),
  savedAt: z.iso.datetime(),
  /** The venue's own clock, by which the sheet itself says when that was. */
  timezone: z.string().min(1).max(100),
});
export type PlanPaper = z.infer<typeof PlanPaperSchema>;
