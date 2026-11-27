import { z } from "zod";

/**
 * The lane the night shift's sessions carry in their metadata. The launcher's
 * startup check counts as its own every session whose lane is its config's,
 * and the shift's sweep stops every session of this lane that no job holds, so
 * no launcher may take it.
 */
export const SHIFT_LANE = "shift";

/**
 * `sandbox.config.json` (git-ignored; `sandbox.config.example.json` beside it
 * is the template, and a test parses it with this schema).
 */
export const sandboxConfigSchema = z
  .object({
    workRoot: z.string().min(1),
    ledgerFile: z.string().min(1),
    keyDir: z.string().min(1),
    keyFile: z.string().regex(/^[\w.-]+$/u),
    // Refused in any letter case or spacing, so no launcher lane is ever read as the shift's.
    lane: z
      .string()
      .min(1)
      .refine(
        (lane) => lane.trim().toLowerCase() !== SHIFT_LANE,
        `lane '${SHIFT_LANE}' is the night shift's: a launcher with it would count the shift's sessions as its own, and the shift's sweep would stop the launcher's; choose another lane`,
      ),
    laneCapUsd: z.number().positive(),
    orgCapUsd: z.number().positive(),
  })
  .strict();

export type SandboxConfig = z.infer<typeof sandboxConfigSchema>;
