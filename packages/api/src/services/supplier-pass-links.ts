import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { generalAuditLog, supplierCoordinationPacks, supplierCoordinationShareTokens } from "../db/schema.js";
import type { EmailTransaction } from "./email.js";
import { EMAILED_LINK_PREFIX, hashShareToken, linkMadeByHand } from "./proposal-link.js";
import type { PassRefusal, SupplierPackRow } from "./supplier-pass-make.js";
import { SUPPLIER_PASS_AUDIT, SUPPLIER_PASS_AUDIT_TARGET, samePassHolder } from "./supplier-passes.js";

// ---------------------------------------------------------------------------
// The link that opens a supplier's pass. Whoever holds it reads the pass and
// answers it, so only its hash is stored. A pass has one that opens at a time:
// making another closes the ones before it, whether it is copied by hand or
// goes by email, and a pass that takes the place of an earlier one withdraws
// that one in the same transaction.
//
// One made on the desk is random. One that goes by email is worked out from
// the press that sends it (proposal-link.ts says why), and begins as every
// emailed link does, so its row says which it is.
//
// Locks, in this order: the pass, the pass it takes the place of, then their
// links. A withdrawal and a supplier's reply take a pass before its links too.
// ---------------------------------------------------------------------------

type ShareTokenRow = typeof supplierCoordinationShareTokens.$inferSelect;
type Reader = Pick<Database, "select">;

/** The link a press emails, of the event a pass is made for or of the pass that is sent. `clientKey` is that press's own
 *  secret: never stored, logged or answered. */
export function emailedPassLink(press: { readonly of: "event" | "pass"; readonly id: string; readonly clientKey: string }): string {
  const made = ["venviewer.supplier-pass-emailed.v1", press.of, press.id, press.clientKey].join("\n");
  return `${EMAILED_LINK_PREFIX}${createHash("sha256").update(made, "utf8").digest("base64url")}`;
}

/** A link made on the desk that no pass has yet. */
export async function linkNobodyHas(db: Reader): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const token = linkMadeByHand(() => randomBytes(32).toString("base64url"));
    const [existing] = await db.select({ id: supplierCoordinationShareTokens.id })
      .from(supplierCoordinationShareTokens)
      .where(eq(supplierCoordinationShareTokens.tokenHash, hashShareToken(token)))
      .limit(1);
    if (existing === undefined) return token;
  }
  throw new Error("unable to generate unique supplier share token");
}

export const PASS_WITHDRAWN_WORDS = "This pass was withdrawn. Make a fresh pass to send the supplier a new link.";

export const PASS_MISMATCH = {
  ok: false,
  status: 422,
  body: {
    error: "A fresh pass can only replace an earlier pass for the same supplier on the same event.",
    code: "SUPERSEDED_PASS_MISMATCH",
  },
} as const satisfies PassRefusal;

/** Whom a pass is for, where, and which it is; no id yet for one that is about to be made. */
type Holder = Pick<SupplierPackRow, "venueId" | "eventId" | "supplierId" | "title"> & { readonly id: string | null };

/**
 * The earlier pass that this one takes the place of; null for none. It may do
 * so only for the same venue, the same event and the same holder; anything
 * else is refused in the same words, so the answer never says whether another
 * venue's pass exists.
 */
export async function passToSupersede(db: Reader, pack: Holder, supersedesPackId: string | null): Promise<SupplierPackRow | "mismatch" | null> {
  if (supersedesPackId === null) return null;
  const [earlier] = await db.select().from(supplierCoordinationPacks)
    .where(eq(supplierCoordinationPacks.id, supersedesPackId))
    .limit(1);
  return earlier !== undefined && earlier.id !== pack.id && earlier.venueId === pack.venueId
    && earlier.eventId !== null && earlier.eventId === pack.eventId && samePassHolder(earlier, pack) ? earlier : "mismatch";
}

/** A pass, held until the transaction ends. */
export async function holdPass(tx: EmailTransaction, packId: string): Promise<SupplierPackRow | undefined> {
  const [pack] = await tx.select().from(supplierCoordinationPacks).where(eq(supplierCoordinationPacks.id, packId)).for("update");
  return pack;
}

export function isWithdrawn(pack: Pick<SupplierPackRow, "status" | "revokedAt">): boolean {
  return pack.revokedAt !== null || pack.status === "revoked" || pack.status === "expired";
}

export interface LinkMade {
  readonly shareToken: ShareTokenRow;
  readonly pack: SupplierPackRow;
  /** How many links to this pass, and to the one it takes the place of, stopped opening. */
  readonly closed: number;
}

const openLinkOf = (packId: string) =>
  and(eq(supplierCoordinationShareTokens.packId, packId), isNull(supplierCoordinationShareTokens.revokedAt));

/** Makes the pass's link, closes the ones before it, and withdraws the pass it takes the place of; null, with nothing
 *  written, where the pass was withdrawn in the meantime. */
export async function linkForPass(tx: EmailTransaction, { packId, token, createdBy, expiresAt, superseded, now }: {
  readonly packId: string;
  readonly token: string;
  readonly createdBy: string;
  readonly expiresAt: Date;
  readonly superseded: SupplierPackRow | null;
  readonly now: Date;
}): Promise<LinkMade | null> {
  // The pass is read again under a row lock: a withdrawal that landed since
  // it was checked wins, and no new link is made for it.
  const locked = await holdPass(tx, packId);
  if (locked === undefined || isWithdrawn(locked)) return null;
  const earlier = superseded === null ? undefined : await holdPass(tx, superseded.id);

  // One link opens at a time, so one that went astray stops working the
  // moment its replacement exists.
  const closedLinks = await tx.update(supplierCoordinationShareTokens)
    .set({ revokedAt: now }).where(openLinkOf(packId)).returning({ id: supplierCoordinationShareTokens.id });

  const [shareToken] = await tx.insert(supplierCoordinationShareTokens).values({
    packId,
    tokenHash: hashShareToken(token),
    tokenPrefix: token.slice(0, 8),
    createdBy,
    expiresAt,
    // The moment it is written, under the pass's lock: its newest link is the last one made.
    createdAt: sql`clock_timestamp()`,
  }).returning();
  if (shareToken === undefined) throw new Error("supplier share token insert returned no row");

  const [pack] = await tx.update(supplierCoordinationPacks)
    .set({ status: locked.status === "draft" ? "issued" : locked.status, issuedAt: locked.issuedAt ?? now, expiresAt, updatedAt: now })
    .where(eq(supplierCoordinationPacks.id, packId))
    .returning();
  if (pack === undefined) throw new Error("supplier pack update returned no row");

  const about = { actorUserId: createdBy, targetType: SUPPLIER_PASS_AUDIT_TARGET } as const;
  const where = { venueId: pack.venueId, eventId: pack.eventId };
  const audit: (typeof generalAuditLog.$inferInsert)[] = [{
    ...about,
    action: SUPPLIER_PASS_AUDIT.issued,
    targetId: packId,
    summary: "Supplier pass link made.",
    metadata: { ...where, tokenPrefix: shareToken.tokenPrefix, expiresAt: expiresAt.toISOString(), closedLinks: closedLinks.length },
  }];

  let closedOfEarlier = 0;
  if (earlier !== undefined) {
    // The earlier pass is withdrawn, never deleted: what its holder was
    // told, and what they acknowledged, stays on record.
    closedOfEarlier = (await tx.update(supplierCoordinationShareTokens)
      .set({ revokedAt: now }).where(openLinkOf(earlier.id)).returning({ id: supplierCoordinationShareTokens.id })).length;
    await tx.update(supplierCoordinationPacks)
      .set({ status: "revoked", revokedAt: earlier.revokedAt ?? now, updatedAt: now })
      .where(and(eq(supplierCoordinationPacks.id, earlier.id), eq(supplierCoordinationPacks.venueId, pack.venueId)));
    audit.push({
      ...about,
      action: SUPPLIER_PASS_AUDIT.replaces,
      targetId: packId,
      summary: "Fresh supplier pass replaces an earlier one.",
      metadata: { ...where, previousPackId: earlier.id },
    }, {
      ...about,
      action: SUPPLIER_PASS_AUDIT.withdrawn,
      targetId: earlier.id,
      summary: "Supplier pass withdrawn: replaced by a fresh pass.",
      metadata: { ...where, reason: "replaced", replacedByPackId: packId },
    });
  }
  await tx.insert(generalAuditLog).values(audit);
  return { shareToken, pack, closed: closedLinks.length + closedOfEarlier };
}
