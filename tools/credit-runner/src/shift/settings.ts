import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { expandHome } from "../config.js";
import { keyFolderProblem } from "../keys.js";
import { REPO_URL } from "../sandbox/brief.js";
import { describeError } from "../task.js";

/** A real calendar day, not just the right shape ("2026-02-30" is refused). */
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u, "expected a YYYY-MM-DD date")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "not a real calendar date");

/** A bare file name inside keyDir: no separators, no "..". Never read here. */
const bareFileNameSchema = z
  .string()
  .regex(/^[\w.-]+$/u, "must be a bare file name inside keyDir")
  .refine((name) => !name.includes(".."), "must not contain '..'");

const clockSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u, "expected HH:MM, 00:00 to 23:59");

const potSchema = z
  .object({
    /** Neutral id used in logs, the ledger and the board. */
    id: z.string().regex(/^[a-z0-9-]{1,24}$/u, "pot id must match ^[a-z0-9-]{1,24}$"),
    /** Shown on the board; lives only in the private file. */
    label: z.string().min(1),
    keyFile: bareFileNameSchema,
    grantUsd: z.number().positive(),
    cycleStart: dateSchema,
    cycleEnd: dateSchema,
    reserveUsd: z.number().min(0).default(10),
    confirmedNoCard: z.boolean(),
    /** Why the pot is kept out, e.g. "kept for another use"; null when it is in play. */
    hold: z.string().min(1).nullable(),
  })
  .strict()
  .refine((pot) => pot.cycleEnd > pot.cycleStart, { message: "cycleEnd must be after cycleStart", path: ["cycleEnd"] });

/**
 * The one form of repository URL delivery pushes to: https on github.com, with
 * no credentials. The token is a header only an https push sends; an SSH URL
 * would push with this PC's own SSH identity instead, and any other host or
 * scheme is not the repository. Groups: the owner and the repository's name.
 */
export const GITHUB_HTTPS_REPO = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/u;

const settingsSchema = z
  .object({
    /** The shift's work root: every state file lives under it. Required: there is no machine path to fall back on. */
    workRoot: z.string().min(1),
    keyDir: z.string().min(1),
    repoUrl: z.string().regex(GITHUB_HTTPS_REPO, "must be https://github.com/<owner>/<repo>, with no credentials: delivery pushes with its token over https only").default(REPO_URL),
    baseBranch: z.string().min(1).default("master"),
    publisherRepo: z.string().min(1),
    gitleaksPath: z.string().min(1),
    githubTokenFile: bareFileNameSchema.nullable().default(null),
    pots: z.array(potSchema).min(1),
    dayCapUsd: z.number().positive().default(40),
    maxRunningPerPot: z.number().int().positive().default(2),
    maxOpenPrs: z.number().int().positive().default(8),
    quietHours: z.object({ from: clockSchema, to: clockSchema }).strict().nullable().default(null),
    privateNames: z.array(z.string().min(1)).default([]),
  })
  .strict()
  .superRefine((settings, ctx) => {
    const seen = new Set<string>();
    for (const pot of settings.pots) {
      if (seen.has(pot.id)) {
        ctx.addIssue({ code: "custom", message: `duplicate pot id '${pot.id}'`, path: ["pots"] });
      }
      seen.add(pot.id);
    }
  });

export interface Pot {
  readonly id: string;
  readonly label: string;
  readonly keyFile: string;
  readonly grantUsd: number;
  readonly cycleStart: string;
  readonly cycleEnd: string;
  readonly reserveUsd: number;
  readonly confirmedNoCard: boolean;
  readonly hold: string | null;
}

export interface ShiftSettings {
  readonly workRoot: string;
  readonly keyDir: string;
  readonly repoUrl: string;
  readonly baseBranch: string;
  readonly publisherRepo: string;
  readonly gitleaksPath: string;
  readonly githubTokenFile: string | null;
  readonly pots: readonly Pot[];
  readonly dayCapUsd: number;
  readonly maxRunningPerPot: number;
  readonly maxOpenPrs: number;
  readonly quietHours: { readonly from: string; readonly to: string } | null;
  readonly privateNames: readonly string[];
}

const absolute = (value: string): string => path.resolve(expandHome(value));

export function parseSettings(raw: unknown): ShiftSettings {
  const parsed = settingsSchema.parse(raw);
  return {
    ...parsed,
    workRoot: absolute(parsed.workRoot),
    keyDir: absolute(parsed.keyDir),
    publisherRepo: absolute(parsed.publisherRepo),
    gitleaksPath: absolute(parsed.gitleaksPath),
  };
}

/**
 * The settings file, parsed, with a work root outside every git work tree:
 * keys.ts's keyFolderProblem rule, as for a key folder. The work root holds
 * the ledger, the runs' outputs, the board and the token's neighbours, so a
 * work root inside a checkout is one careless `git add` from a public record.
 */
export async function loadSettings(file: string): Promise<ShiftSettings> {
  const raw: unknown = JSON.parse(await readFile(file, "utf8"));
  let settings: ShiftSettings;
  try {
    settings = parseSettings(raw);
  } catch (error) {
    throw new Error(`settings file ${file}: ${describeError(error)}`);
  }
  const problem = await keyFolderProblem(settings.workRoot);
  if (problem === "repository") throw new Error(`settings file ${file}: workRoot is inside the repository; keep it outside every git work tree, where no git add can reach its ledger, runs and board`);
  if (problem === "work-tree") {
    throw new Error(`settings file ${file}: workRoot is inside a git work tree (a .git in it or a folder above it); keep it outside every git work tree, where no git add can reach its ledger, runs and board`);
  }
  return settings;
}
