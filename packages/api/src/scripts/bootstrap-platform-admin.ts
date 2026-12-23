import "dotenv/config";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { EmailSchema } from "@omnitwin/types";
import { createDb, type Database } from "../db/client.js";
import { users } from "../db/schema.js";
import { operatorArguments, startedWithThisFile } from "../lib/operator-script.js";

// ---------------------------------------------------------------------------
// Make somebody a Venviewer platform administrator, by email:
//
//   pnpm --filter @omnitwin/api platform-admin:bootstrap -- --email <address> [--name <name>]
//
// VENVIEWER_PLATFORM_ADMIN_BOOTSTRAP_SECRET must be set, and the same secret is
// then asked for and not shown, or read from a pipe. It is never taken on the
// command line, where the shell's history keeps it and anybody signed in to the
// computer can read it in the list of running programs.
// ---------------------------------------------------------------------------

const BOOTSTRAP_SECRET_ENV = "VENVIEWER_PLATFORM_ADMIN_BOOTSTRAP_SECRET";
const MIN_BOOTSTRAP_SECRET_LENGTH = 32;

export interface BootstrapPlatformAdminArgs {
  readonly email: string;
  readonly name: string | null;
}

export interface BootstrapPlatformAdminResult {
  readonly mode: "created" | "updated";
  readonly userId: string;
  readonly email: string;
  readonly role: "admin";
  readonly platformRole: "admin";
  readonly clerkLinked: boolean;
}

function defaultNameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? "";
  return local.trim().length > 0 ? local.trim() : "Venviewer platform admin";
}

function readFlagValue(argv: readonly string[], flag: string): string | null {
  const index = argv.indexOf(flag);
  if (index === -1) return null;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

export function parseBootstrapPlatformAdminArgs(argv: readonly string[]): BootstrapPlatformAdminArgs {
  if (argv.some((arg) => arg === "--secret" || arg.startsWith("--secret="))) {
    throw new Error("--secret is not taken on the command line, where the shell keeps it. Leave it out: it is asked for next. The one just typed is in the shell's history now, so choose another");
  }
  const allowedFlags = new Set(["--email", "--name"]);
  for (const arg of argv) {
    if (arg.startsWith("--") && !allowedFlags.has(arg)) {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const rawEmail = readFlagValue(argv, "--email");
  const rawName = readFlagValue(argv, "--name");
  if (rawEmail === null) throw new Error("--email is required");

  const emailResult = EmailSchema.safeParse(rawEmail);
  if (!emailResult.success) throw new Error("--email must be a valid email address");

  const name = rawName === null ? null : rawName.trim();
  if (name !== null && (name.length === 0 || name.length > 200)) {
    throw new Error("--name must be 1-200 characters when provided");
  }

  return {
    email: emailResult.data.toLowerCase(),
    name,
  };
}

/** The first line of `input`: asked for and not shown at a terminal, read as it comes from a pipe. */
export async function readBootstrapSecret(
  input: NodeJS.ReadableStream & { readonly isTTY?: boolean },
  prompt: (words: string) => void,
): Promise<string> {
  const terminal = input.isTTY === true;
  if (terminal) prompt("Bootstrap secret (not shown): ");
  // At a terminal readline writes back what is typed: here, to nowhere.
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => { done(); } });
  const lines = createInterface({ input, output: nowhere, terminal });
  try {
    return await new Promise<string>((resolve, reject) => {
      lines.once("line", resolve);
      lines.once("SIGINT", () => { reject(new Error("Stopped; nothing was changed")); });
      lines.once("close", () => { reject(new Error("No secret was given")); });
    });
  } finally {
    lines.close();
    if (terminal) prompt("\n");
  }
}

export function assertBootstrapSecret(
  suppliedSecret: string,
  env: { readonly VENVIEWER_PLATFORM_ADMIN_BOOTSTRAP_SECRET?: string },
): void {
  const expectedSecret = env[BOOTSTRAP_SECRET_ENV];
  if (expectedSecret === undefined || expectedSecret.length < MIN_BOOTSTRAP_SECRET_LENGTH) {
    throw new Error(`${BOOTSTRAP_SECRET_ENV} must be set to at least ${String(MIN_BOOTSTRAP_SECRET_LENGTH)} characters`);
  }
  if (suppliedSecret !== expectedSecret) {
    throw new Error("Bootstrap secret did not match");
  }
}

export async function bootstrapPlatformAdmin(
  db: Database,
  args: BootstrapPlatformAdminArgs,
): Promise<BootstrapPlatformAdminResult> {
  const [existing] = await db
    .select()
    .from(users)
    .where(eq(users.email, args.email))
    .limit(1);

  const now = new Date();
  if (existing !== undefined) {
    const [updated] = await db
      .update(users)
      .set({
        name: args.name ?? existing.name,
        role: "admin",
        platformRole: "admin",
        updatedAt: now,
      })
      .where(eq(users.id, existing.id))
      .returning();
    if (updated === undefined) {
      throw new Error("Failed to update platform admin user");
    }
    return {
      mode: "updated",
      userId: updated.id,
      email: updated.email,
      role: "admin",
      platformRole: "admin",
      clerkLinked: updated.clerkId !== null,
    };
  }

  const [created] = await db
    .insert(users)
    .values({
      clerkId: null,
      email: args.email,
      name: args.name ?? defaultNameFromEmail(args.email),
      role: "admin",
      platformRole: "admin",
      venueId: null,
    })
    .returning();
  if (created === undefined) {
    throw new Error("Failed to create platform admin user");
  }

  return {
    mode: "created",
    userId: created.id,
    email: created.email,
    role: "admin",
    platformRole: "admin",
    clerkLinked: false,
  };
}

async function main(): Promise<void> {
  const args = parseBootstrapPlatformAdminArgs(operatorArguments(process.argv));
  const databaseUrl = process.env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl.trim().length === 0) {
    throw new Error("DATABASE_URL is required");
  }
  assertBootstrapSecret(await readBootstrapSecret(process.stdin, (words) => { process.stderr.write(words); }), process.env);

  const db = createDb(databaseUrl);
  const result = await bootstrapPlatformAdmin(db, args);
  process.stdout.write([
    `Platform admin ${result.mode}: ${result.email}`,
    `userId=${result.userId}`,
    `role=${result.role}`,
    `platformRole=${result.platformRole}`,
    `clerkLinked=${String(result.clerkLinked)}`,
    "Next: sign in with this exact verified Clerk email address.",
  ].join("\n"));
  process.stdout.write("\n");
}

if (startedWithThisFile(process.argv[1], import.meta.url)) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Platform admin bootstrap failed: ${message}\n`);
    process.exitCode = 1;
  });
}
