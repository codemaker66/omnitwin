import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  SUPPLIER_PASS_MAX_DAYS_AFTER_EVENT,
  checkSupplierPassExpiry,
  defaultSupplierPassExpiry,
  latestSupplierPassExpiry,
  oneEmailAddress,
  supplierCoordinationPayloadDigest,
  type CreateSupplierCoordinationPackInput,
  type SupplierCoordinationPackItem,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import {
  configurations,
  handoffPacks,
  supplierCoordinationPackItems,
  supplierCoordinationPacks,
  supplierInstructions,
  suppliers,
  venues,
} from "../db/schema.js";
import type { EmailTransaction } from "./email.js";
import {
  ASK_ABOUT_THE_MEAL,
  DAY_WITH_A_MEAL_SOURCE,
  dietaryNeedsWritten,
  linesForPart,
  readEventLines,
  type EventLines,
  type WrittenLine,
} from "./supplier-pass-lines.js";
import { NO_EVENT_MOMENTS, readEventMoments } from "./supplier-passes.js";

// ---------------------------------------------------------------------------
// Making a supplier's pass from the approved plan: what may go on one, whom it
// may be for, and when it stops. A pass that is made and copied by hand
// (routes/supplier-coordination.ts) and one that is made and emailed in one
// press (supplier-pass-emails.ts) are made here, by the same rules. A refusal
// is given back as the answer it becomes, in words that say what to do next.
// ---------------------------------------------------------------------------

type SupplierInstructionRow = typeof supplierInstructions.$inferSelect;
export type SupplierPackRow = typeof supplierCoordinationPacks.$inferSelect;

export interface PassRefusal {
  readonly ok: false;
  readonly status: 403 | 404 | 409 | 422;
  readonly body: { readonly error: string; readonly code: string; readonly details?: { readonly latestExpiresAt: string } };
}

function refuse(status: PassRefusal["status"], body: PassRefusal["body"]): PassRefusal {
  return { ok: false, status, body };
}

async function loadPackSource(db: Database, handoffPackId: string): Promise<{
  readonly handoffPackId: string;
  readonly eventId: string | null;
  readonly venueId: string;
  readonly venueName: string | null;
  readonly status: string;
  readonly snapshotHash: string;
  readonly version: number;
  readonly sourceLabel: string;
  readonly compiledAt: Date;
} | null> {
  const [source] = await db.select({
    handoffPackId: handoffPacks.id,
    eventId: handoffPacks.eventId,
    venueId: configurations.venueId,
    venueName: venues.name,
    status: handoffPacks.status,
    snapshotHash: handoffPacks.snapshotHash,
    version: handoffPacks.version,
    sourceLabel: handoffPacks.sourceLabel,
    compiledAt: handoffPacks.compiledAt,
  })
    .from(handoffPacks)
    .innerJoin(configurations, eq(handoffPacks.configId, configurations.id))
    .leftJoin(venues, eq(configurations.venueId, venues.id))
    .where(and(eq(handoffPacks.id, handoffPackId), isNull(configurations.deletedAt)))
    .limit(1);
  return source ?? null;
}

export function dateFromOptionalIso(value: string | null | undefined): Date | null {
  return value === undefined || value === null ? null : new Date(value);
}

/**
 * Every pass stops working on a date (A Door for Everyone Outside, stage 1):
 * the one asked for, else seven days after the event. A pass whose event has
 * no date must be given one.
 */
export function passExpiry(
  requested: Date | null,
  eventLastMoment: Date | null,
  now: Date,
): { readonly ok: true; readonly expiresAt: Date } | PassRefusal {
  const expiresAt = requested ?? defaultSupplierPassExpiry(eventLastMoment);
  const check = checkSupplierPassExpiry(expiresAt, eventLastMoment, now);
  if (check === "ok" && expiresAt !== null) return { ok: true, expiresAt };
  const details = { latestExpiresAt: latestSupplierPassExpiry(eventLastMoment, now).toISOString() };
  switch (check) {
    case "past":
      return refuse(422, { error: "That day has already passed. Choose a later day for the pass to stop working.", code: "PASS_EXPIRY_PAST", details });
    case "too_late":
      return refuse(422, {
        error: `A pass can stay open until ${String(SUPPLIER_PASS_MAX_DAYS_AFTER_EVENT)} days after the event at most.`,
        code: "PASS_EXPIRY_TOO_LATE", details,
      });
    default:
      return refuse(422, { error: "Choose the day this pass stops working: the event has no date in the Diary yet.", code: "PASS_EXPIRY_REQUIRED", details });
  }
}

function uniqueNonNull(values: readonly (string | null)[]): readonly string[] {
  return [...new Set(values.filter((value): value is string => value !== null))];
}

interface SupplierOnFile {
  readonly id: string;
  readonly name: string;
  readonly venueId: string | null;
  readonly contactName: string | null;
  readonly email: string | null;
  readonly phone: string | null;
}

async function resolveSupplier(
  db: Database, supplierId: string | null, venueId: string,
): Promise<SupplierOnFile | "missing" | "venue_mismatch" | null> {
  if (supplierId === null) return null;
  const [supplier] = await db.select({
    id: suppliers.id,
    name: suppliers.name,
    venueId: suppliers.venueId,
    contactName: suppliers.contactName,
    email: suppliers.email,
    phone: suppliers.phone,
  })
    .from(suppliers)
    .where(and(eq(suppliers.id, supplierId), isNull(suppliers.deletedAt)))
    .limit(1);
  if (supplier === undefined) return "missing";
  if (supplier.venueId !== null && supplier.venueId !== venueId) return "venue_mismatch";
  return supplier;
}

/** One item of a pass before it is written. */
type PassItem = Pick<SupplierCoordinationPackItem, "supplierInstructionId" | "kind" | "title" | "detail" | "arrivalWindow" | "sourceRef">;

function lineItem(line: WrittenLine, supplierInstructionId: string | null): PassItem {
  return {
    supplierInstructionId,
    kind: line.kind === "arrival" ? "load_in_window" : "handoff_instruction",
    title: line.title,
    detail: line.detail,
    arrivalWindow: line.arrivalWindow,
    sourceRef: line.sourceRef,
  };
}

/** What goes on a pass: the chosen parts of the plan, then the lines from the
 *  event's own record, when asked for: a catering part's, once however many of
 *  them are chosen, and the arrival. */
function passItems(
  chosen: readonly SupplierInstructionRow[],
  lines: EventLines | null,
  arrival: WrittenLine | null,
  needsWritten: boolean,
): readonly PassItem[] {
  const parts: PassItem[] = [];
  const brought = new Map<string, PassItem>();
  for (const instruction of chosen) {
    const forPart = lines === null ? null : linesForPart(instruction, lines, needsWritten);
    for (const line of forPart?.lines ?? []) {
      if (!brought.has(line.kind)) brought.set(line.kind, lineItem(line, instruction.id));
    }
    if (forPart?.inPlaceOfItsWords !== true) {
      parts.push({
        supplierInstructionId: instruction.id,
        kind: "requirement",
        title: instruction.title,
        detail: instruction.sourceRef === DAY_WITH_A_MEAL_SOURCE ? ASK_ABOUT_THE_MEAL : instruction.detail,
        arrivalWindow: instruction.arrivalWindow,
        sourceRef: instruction.sourceRef,
      });
    }
  }
  return [...parts, ...brought.values(), ...(arrival === null ? [] : [lineItem(arrival, null)])];
}

function orderedInstructions(
  inputIds: readonly string[],
  rows: readonly SupplierInstructionRow[],
): readonly SupplierInstructionRow[] | null {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const ordered: SupplierInstructionRow[] = [];
  for (const id of inputIds) {
    const row = byId.get(id);
    if (row === undefined) return null;
    ordered.push(row);
  }
  return ordered;
}

/** A pass that may be made, with everything on it, and nothing of it written yet. */
export interface PreparedPass {
  readonly input: CreateSupplierCoordinationPackInput;
  readonly source: NonNullable<Awaited<ReturnType<typeof loadPackSource>>>;
  readonly supplier: SupplierOnFile | null;
  readonly supplierId: string | null;
  readonly items: readonly PassItem[];
  readonly sourceDigest: string;
  readonly firstCategory: string | null;
  readonly expiresAt: Date;
  readonly now: Date;
}

/** What a pass is called: by whom it is for, else by its first part. */
export function passTitle({ input, firstCategory }: Pick<PreparedPass, "input" | "firstCategory">): string {
  return input.title ?? `${firstCategory ?? "Supplier"} coordination pack`;
}

export async function preparePass(db: Database, { pass: input, mayIssue, now }: {
  readonly pass: CreateSupplierCoordinationPackInput;
  /** Whether whoever asks may issue passes for this venue. */
  readonly mayIssue: (venueId: string) => boolean;
  readonly now: Date;
}): Promise<{ readonly ok: true; readonly pass: PreparedPass } | PassRefusal> {
  const source = await loadPackSource(db, input.handoffPackId);
  if (source === null) {
    return refuse(404, { error: "Handoff pack not found", code: "NOT_FOUND" });
  }
  // Sending a link in the venue's name to someone outside it is the events
  // team's call: staff, managers and admins. Hallkeepers read passes on the
  // event board; they do not issue them.
  if (!mayIssue(source.venueId)) {
    return refuse(403, { error: "Insufficient permissions", code: "FORBIDDEN" });
  }
  if (source.status !== "compiled" && source.status !== "exported") {
    return refuse(409, {
      error: "Supplier packs require a current compiled handoff pack",
      code: "HANDOFF_PACK_NOT_SHAREABLE",
    });
  }

  const instructionRows = await db.select().from(supplierInstructions)
    .where(inArray(supplierInstructions.id, input.supplierInstructionIds));
  const selectedInstructions = orderedInstructions(input.supplierInstructionIds, instructionRows);
  if (
    selectedInstructions === null ||
    selectedInstructions.some((instruction) => instruction.handoffPackId !== source.handoffPackId)
  ) {
    return refuse(422, {
      error: "Supplier instructions must belong to the selected handoff pack",
      code: "SUPPLIER_INSTRUCTION_MISMATCH",
    });
  }

  const instructionSupplierIds = uniqueNonNull(selectedInstructions.map((instruction) => instruction.supplierId));
  if (instructionSupplierIds.length > 1) {
    return refuse(422, {
      error: "A supplier pack cannot span multiple linked suppliers",
      code: "MULTIPLE_SUPPLIERS_SELECTED",
    });
  }
  if (
    input.supplierId !== undefined &&
    input.supplierId !== null &&
    instructionSupplierIds.length === 1 &&
    instructionSupplierIds[0] !== input.supplierId
  ) {
    return refuse(422, {
      error: "Selected instructions are linked to a different supplier",
      code: "SUPPLIER_MISMATCH",
    });
  }

  const effectiveSupplierId = input.supplierId ?? instructionSupplierIds[0] ?? null;
  const supplier = await resolveSupplier(db, effectiveSupplierId, source.venueId);
  if (supplier === "missing") {
    return refuse(404, { error: "Supplier not found", code: "NOT_FOUND" });
  }
  if (supplier === "venue_mismatch") {
    return refuse(422, { error: "Supplier belongs to a different venue", code: "VENUE_MISMATCH" });
  }

  const moments = source.eventId === null ? NO_EVENT_MOMENTS : await readEventMoments(db, source.eventId, source.venueId);
  const expiry = passExpiry(dateFromOptionalIso(input.expiresAt), moments.lastAt, now);
  if (!expiry.ok) return expiry;

  const withLines = input.eventLines !== undefined && source.eventId !== null;
  const eventLines = !withLines || source.eventId === null ? null
    : await readEventLines(db, { eventId: source.eventId, venueId: source.venueId, eventStartsAt: moments.firstAt });
  if (withLines && eventLines === null) return refuse(404, { error: "Event not found", code: "NOT_FOUND" });
  const arrivalId = input.eventLines?.arrivalId ?? null;
  const arrival = arrivalId === null ? null : eventLines?.arrivals.find((offered) => offered.id === arrivalId)?.line ?? null;
  if (arrivalId !== null && arrival === null) {
    return refuse(422, {
      error: "That arrival is no longer on this event's Day Board. Choose another, or none, and make the pass again.",
      code: "ARRIVAL_NOT_ON_THIS_EVENT",
    });
  }
  const needsWritten = eventLines !== null && await dietaryNeedsWritten(db, source.handoffPackId);
  const items = passItems(selectedInstructions, eventLines, arrival, needsWritten);
  const sourceDigest = supplierCoordinationPayloadDigest({
    handoffPackId: source.handoffPackId,
    sourceSnapshotHash: source.snapshotHash,
    supplierInstructionIds: selectedInstructions.map((instruction) => instruction.id),
    itemTitles: items.map((item) => item.title),
    itemDetails: items.map((item) => item.detail),
  });

  return { ok: true, pass: { input, source, supplier, supplierId: effectiveSupplierId, items, sourceDigest, firstCategory: selectedInstructions[0]?.category ?? null, expiresAt: expiry.expiresAt, now } };
}

/** The address in a supplier's record, where it is one that an email can go to. Nobody checks what is typed there. */
export function addressOnFile(supplier: Pick<SupplierOnFile, "email"> | null): string | null {
  const read = oneEmailAddress(supplier?.email ?? "");
  return read.ok ? read.address : null;
}

/** Writes the pass and what is on it, as a draft: it has no link yet, so it opens for nobody. */
export async function insertPass(tx: EmailTransaction, pass: PreparedPass, createdBy: string): Promise<SupplierPackRow> {
  const { input, source, supplier, items } = pass;
  const [pack] = await tx.insert(supplierCoordinationPacks).values({
    venueId: source.venueId,
    handoffPackId: source.handoffPackId,
    eventId: source.eventId,
    supplierId: pass.supplierId,
    title: passTitle(pass),
    contactName: input.contactName ?? supplier?.contactName ?? null,
    contactEmail: input.contactEmail ?? addressOnFile(supplier),
    contactPhone: input.contactPhone ?? supplier?.phone ?? null,
    status: "draft",
    sourceSnapshotHash: source.snapshotHash,
    sourceDigest: pass.sourceDigest,
    sourceLabel: source.sourceLabel,
    safeStatus: "supplier_safe_operations_handoff",
    createdBy,
    expiresAt: pass.expiresAt,
    updatedAt: pass.now,
  }).returning();
  if (pack === undefined) throw new Error("supplier coordination pack insert returned no row");

  await tx.insert(supplierCoordinationPackItems)
    .values(items.map((item, index) => ({ ...item, packId: pack.id, sortOrder: index })));
  return pack;
}
