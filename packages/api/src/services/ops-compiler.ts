import type { FastifyBaseLogger } from "fastify";
import { and, desc, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { ZodError } from "zod";
import {
  BeoDocumentSchema,
  EventArchitectCandidateSchema,
  EventConfigurationLinkSchema,
  EventPhaseGraphSchema,
  EventPhaseSchema,
  EventScenarioSchema,
  EventSchema,
  FurniturePickListSchema,
  HandoffPackSchema,
  OpsHandoffPackBundleSchema,
  OpsSequenceStepSchema,
  OpsTaskSchema,
  PickListItemSchema,
  RoomFlipPlanSchema,
  SafeOpsTextSchema,
  SnapshotDiffPayloadSchema,
  SnapshotDiffSchema,
  SupplierInstructionSchema,
  TaskGroupSchema,
  WITH_CHAIRS,
  LayoutVariantSchema,
  PhaseLayoutSnapshotSchema,
  dressingWords,
  approvedWithWords,
  eventDisplayName,
  guestsInOneLine,
  guestsOnSheet,
  opsHandoffPayloadDigest,
  safePlanningLanguage,
  NAMES_CAN_BE_NEEDS,
  chairNotesOnPlan,
  type BeoDocument,
  type ConfigurationSheetSnapshot,
  type EventPhase,
  type EventPhaseGraph,
  type EventMissionSpatialAnchor,
  type EventArchitectGuestFlowEvidence,
  type FurniturePickList,
  type HandoffPack,
  type OpsHandoffPackBundle,
  type OpsSequenceStep,
  type OpsTask,
  type PickListItem,
  type RoomFlipPlan,
  type SheetEventNumbers,
  type SnapshotDiff,
  type SnapshotDiffPayload,
  type SupplierInstruction,
  type TableDressingPart,
  type TaskGroup,
  type WordsAloneKind,
  type Zone,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import {
  beoDocuments,
  breakdownSequences,
  configurationSheetSnapshots,
  configurations,
  eventArchitectCandidates,
  eventConfigurationLinks,
  eventPhases,
  eventScenarios,
  events,
  furniturePickLists,
  generalAuditLog,
  handoffPacks,
  layoutVariants,
  loadInSequences,
  opsTasks,
  phaseLayoutSnapshots,
  pickListItems,
  roomFlipPlans,
  snapshotDiffs,
  supplierInstructions,
  taskCompletionEvents,
  taskGroups,
  venues,
} from "../db/schema.js";
import { heldTogether } from "./event-day-staff-words.js";
import { eventNumbersNow } from "./hallkeeper-sheet-v2-data.js";
import { parseHallkeeperSnapshotPayload } from "./layout-coordinate-space.js";
import { newestHandoffPack } from "./newest-handoff-pack.js";
import {
  EventArchitectOpsReviewEvidenceIntegrityError,
  getEventArchitectOpsReviewGate,
} from "./event-architect.js";

type SnapshotRow = typeof configurationSheetSnapshots.$inferSelect;
type HandoffPackRow = typeof handoffPacks.$inferSelect;
type TaskGroupRow = typeof taskGroups.$inferSelect;
type OpsTaskRow = typeof opsTasks.$inferSelect;
type FurniturePickListRow = typeof furniturePickLists.$inferSelect;
type PickListItemRow = typeof pickListItems.$inferSelect;
type SupplierInstructionRow = typeof supplierInstructions.$inferSelect;
type LoadInSequenceRow = typeof loadInSequences.$inferSelect;
type BreakdownSequenceRow = typeof breakdownSequences.$inferSelect;
type RoomFlipPlanRow = typeof roomFlipPlans.$inferSelect;
type BeoDocumentRow = typeof beoDocuments.$inferSelect;
type SnapshotDiffRow = typeof snapshotDiffs.$inferSelect;

export class OpsHandoffSourceNotFoundError extends Error {
  constructor(readonly configId: string) {
    super(`Configuration ${configId} was not found.`);
    this.name = "OpsHandoffSourceNotFoundError";
  }
}

export class OpsHandoffApprovedSnapshotRequiredError extends Error {
  constructor(readonly configId: string) {
    super(`Configuration ${configId} does not have an approved snapshot.`);
    this.name = "OpsHandoffApprovedSnapshotRequiredError";
  }
}

export class OpsHandoffEventNotFoundError extends Error {
  constructor(readonly eventId: string) {
    super(`Event ${eventId} was not found.`);
    this.name = "OpsHandoffEventNotFoundError";
  }
}

export interface OpsHandoffBlockingReviewGate {
  readonly source: "event_architect_guest_flow";
  readonly reason: EventArchitectGuestFlowEvidence["reviewGate"]["reason"];
  readonly requiredData: EventArchitectGuestFlowEvidence["reviewGate"]["requiredData"];
  readonly resolution: "reviewed_evidence_artifact_required";
}

export class OpsHandoffBlockingReviewGateError extends Error {
  constructor(readonly gate: OpsHandoffBlockingReviewGate) {
    super("Event Architect review evidence blocks Ops handoff compilation.");
    this.name = "OpsHandoffBlockingReviewGateError";
  }
}

export class OpsHandoffEvidenceIntegrityError extends Error {
  constructor(readonly configId: string) {
    super(`Event Architect evidence for configuration ${configId} is not valid.`);
    this.name = "OpsHandoffEvidenceIntegrityError";
  }
}

export class OpsHandoffEventBindingRequiredError extends Error {
  constructor(readonly configId: string, readonly eventId: string) {
    super(`Configuration ${configId} is not bound to event ${eventId} in the same venue.`);
    this.name = "OpsHandoffEventBindingRequiredError";
  }
}

export function eventArchitectOpsCompilationReviewGate(
  reviewGate: EventArchitectGuestFlowEvidence["reviewGate"] | null,
): OpsHandoffBlockingReviewGate | null {
  if (reviewGate === null) return null;
  return {
    source: "event_architect_guest_flow",
    reason: reviewGate.reason,
    requiredData: reviewGate.requiredData,
    resolution: "reviewed_evidence_artifact_required",
  };
}

export function eventGraphBindsConfiguration(
  graph: EventPhaseGraph,
  configId: string,
  venueId: string,
): boolean {
  if (graph.event.venueId !== venueId) return false;
  return graph.configurationLinks.some((link) =>
    link.eventId === graph.event.id && link.configurationId === configId
  );
}

interface DraftTaskGroup {
  readonly key: string;
  readonly title: string;
  readonly kind: "setup" | "breakdown" | "room_flip" | "supplier" | "review";
  readonly sortOrder: number;
}

interface DraftOpsTask {
  readonly groupKey: string;
  readonly phaseId: string | null;
  readonly kind: "setup" | "breakdown" | "room_flip" | "supplier" | "review_gate" | "note";
  readonly title: string;
  readonly detail: string;
  readonly sortOrder: number;
  readonly dueLabel: string | null;
  readonly sourceRef: string | null;
  readonly spatialAnchors: readonly EventMissionSpatialAnchor[];
}

interface DraftPickListItem {
  readonly name: string;
  readonly category: string;
  readonly quantity: number;
  readonly sourcePhase: string | null;
  readonly sourceZone: string | null;
  readonly notes: string | null;
  readonly sortOrder: number;
}

interface DraftSupplierInstruction {
  readonly supplierId: string | null;
  readonly category: string;
  readonly title: string;
  readonly detail: string;
  readonly arrivalWindow: string | null;
  readonly sourceRef: string | null;
  readonly sortOrder: number;
}

interface DraftSequenceStep {
  readonly stepNumber: number;
  readonly title: string;
  readonly detail: string;
  readonly sortOrder: number;
}

interface DraftRoomFlipPlan {
  readonly phaseId: string | null;
  readonly fromPhaseLabel: string | null;
  readonly toPhaseLabel: string | null;
  readonly durationMinutes: number;
  readonly taskCount: number;
  readonly reviewGateCount: number;
  readonly notes: string;
}

interface DraftOpsHandoff {
  readonly summary: string;
  readonly sourceLabel: string;
  readonly digest: string;
  readonly taskGroups: readonly DraftTaskGroup[];
  readonly opsTasks: readonly DraftOpsTask[];
  readonly pickListTitle: string;
  readonly pickListItems: readonly DraftPickListItem[];
  readonly supplierInstructions: readonly DraftSupplierInstruction[];
  readonly loadInSequence: readonly DraftSequenceStep[];
  readonly breakdownSequence: readonly DraftSequenceStep[];
  readonly roomFlipPlans: readonly DraftRoomFlipPlan[];
  readonly beoTitle: string;
  readonly beoBody: string;
  readonly snapshotDiff: Omit<SnapshotDiff, "id" | "handoffPackId" | "createdAt">;
}

function toIso(value: Date): string {
  return value.toISOString();
}

function toIsoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

/** The most one text of a pack is written with. A page refuses one of over
 *  4,000 characters (SafeOpsTextSchema). */
const LONGEST_TEXT = 3800;

/**
 * How a text of a pack is worded, by who reads it.
 *   - The venue's own team: heldTogether (event-day-staff-words.ts). The pack
 *     of an event is the crew's working paper and only the team opens it
 *     (eventAccessResponse, routes/ops-handoff.ts), so what the planner and the
 *     client wrote stands there as they wrote it.
 *   - Anybody else: safePlanningLanguage, the house's wording. A supplier's
 *     pass shows the supplier lines, the pack's source label and the count of
 *     what changed (routes/supplier-coordination.ts), and the pack's summary is
 *     handed to the draft of a supplier's message (OpsHandoffPage.tsx), so
 *     these keep it in every pack, and so do the supplier tasks, which copy the
 *     lines. A pack without an event keeps it throughout: the layout's own
 *     owner can open that one, and may be a client.
 * Text held together slips past the rule that stops the venue making claims in
 * public (SafeOpsTextSchema), so it must never reach a supplier, a client or
 * the public.
 */
type Wording = (text: string) => string;

function opsWording(text: string, wording: Wording): string {
  return wording(text).replace(/\s+\n/gu, "\n").trim();
}

/** Where a long text may be parted, the best place first: between two pieces'
 *  notes (" \u00b7 ", manifest-generator-v2.ts), lines, sentences, words. */
const PARTINGS: readonly RegExp[] = [/ \u00b7 /gu, /\n+/gu, /(?<=[.!?])\s+/gu, /\s+/gu];

/**
 * A planner's words in parts that fit, the first within `first` characters and
 * the others within `then`. Nothing is left out: a crew that reads to the end
 * of a text must have read all of it. A part ends at the best parting in its
 * second half, or, in a text with none there, wherever it is full.
 */
export function inParts(text: string, first: number, then: number): readonly string[] {
  const parts: string[] = [];
  let rest = text;
  let room = first;
  while (rest.length > room) {
    let end = room;
    let next = room;
    for (const parting of PARTINGS) {
      const at = [...rest.slice(0, room + 1).matchAll(parting)].filter((match) => match.index > room / 2).at(-1);
      if (at === undefined) continue;
      end = at.index;
      next = at.index + at[0].length;
      break;
    }
    // Never through the middle of one character: an emoji is two code units.
    if (end === next && /[\uD800-\uDBFF]/u.test(rest.charAt(end - 1))) { end -= 1; next -= 1; }
    parts.push(rest.slice(0, end));
    rest = rest.slice(next).trimStart();
    room = then;
  }
  return rest.length === 0 ? parts : [...parts, rest];
}

function safeOpsText(text: string, wording: Wording, maxLength = LONGEST_TEXT): string {
  const trimmed = opsWording(text, wording);
  const fallback = trimmed.length > 0 ? trimmed : "No additional operations note was captured.";
  const bounded = fallback.length <= maxLength ? fallback : `${fallback.slice(0, maxLength - 3).trim()}...`;
  return SafeOpsTextSchema.parse(bounded);
}

function itemKey(item: { readonly name: string; readonly category: string }): string {
  return `${item.category.trim().toLowerCase()}\u0000${item.name.trim().toLowerCase()}`;
}

function titleCase(value: string): string {
  return value
    .split(/[-_\s]+/u)
    .filter((part) => part.length > 0)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function hydrateSnapshot(row: SnapshotRow): ConfigurationSheetSnapshot {
  const payload = parseHallkeeperSnapshotPayload(row.payload, row.coordinateSpace);
  if (payload === null) {
    throw new Error(`Stored sheet snapshot ${row.id} failed payload validation`);
  }
  return {
    id: row.id,
    configurationId: row.configurationId,
    version: row.version,
    payload,
    diagramUrl: row.diagramUrl,
    // Retired public copy: never served, whatever a legacy row holds.
    pdfUrl: null,
    sourceHash: row.sourceHash,
    createdAt: toIso(row.createdAt),
    createdBy: row.createdBy,
    approvedAt: toIsoOrNull(row.approvedAt),
    approvedBy: row.approvedBy,
  };
}

function serializeHandoffPack(row: HandoffPackRow): HandoffPack {
  return HandoffPackSchema.parse({
    id: row.id,
    eventId: row.eventId,
    configId: row.configId,
    snapshotId: row.snapshotId,
    snapshotHash: row.snapshotHash,
    version: row.version,
    status: row.status,
    sourceLabel: row.sourceLabel,
    summary: row.summary,
    createdBy: row.createdBy,
    compiledAt: toIso(row.compiledAt),
    updatedAt: toIso(row.updatedAt),
  });
}

function serializeTaskGroup(row: TaskGroupRow): TaskGroup {
  return TaskGroupSchema.parse({
    id: row.id,
    handoffPackId: row.handoffPackId,
    title: row.title,
    kind: row.kind,
    sortOrder: row.sortOrder,
    createdAt: toIso(row.createdAt),
  });
}

function serializeOpsTask(row: OpsTaskRow): OpsTask {
  return OpsTaskSchema.parse({
    id: row.id,
    handoffPackId: row.handoffPackId,
    taskGroupId: row.taskGroupId,
    phaseId: row.phaseId,
    kind: row.kind,
    title: row.title,
    detail: row.detail,
    status: row.status,
    sortOrder: row.sortOrder,
    dueLabel: row.dueLabel,
    sourceRef: row.sourceRef,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });
}

function serializeFurniturePickList(row: FurniturePickListRow): FurniturePickList {
  return FurniturePickListSchema.parse({
    id: row.id,
    handoffPackId: row.handoffPackId,
    title: row.title,
    totalItems: row.totalItems,
    createdAt: toIso(row.createdAt),
  });
}

function serializePickListItem(row: PickListItemRow): PickListItem {
  return PickListItemSchema.parse({
    id: row.id,
    pickListId: row.pickListId,
    name: row.name,
    category: row.category,
    quantity: row.quantity,
    sourcePhase: row.sourcePhase,
    sourceZone: row.sourceZone,
    notes: row.notes,
    sortOrder: row.sortOrder,
    createdAt: toIso(row.createdAt),
  });
}

function serializeSupplierInstruction(row: SupplierInstructionRow): SupplierInstruction {
  return SupplierInstructionSchema.parse({
    id: row.id,
    handoffPackId: row.handoffPackId,
    supplierId: row.supplierId,
    category: row.category,
    title: row.title,
    detail: row.detail,
    arrivalWindow: row.arrivalWindow,
    sourceRef: row.sourceRef,
    sortOrder: row.sortOrder,
    createdAt: toIso(row.createdAt),
  });
}

function serializeLoadInSequence(row: LoadInSequenceRow): OpsSequenceStep {
  return OpsSequenceStepSchema.parse({
    id: row.id,
    handoffPackId: row.handoffPackId,
    kind: "load_in",
    stepNumber: row.stepNumber,
    title: row.title,
    detail: row.detail,
    sortOrder: row.sortOrder,
    createdAt: toIso(row.createdAt),
  });
}

function serializeBreakdownSequence(row: BreakdownSequenceRow): OpsSequenceStep {
  return OpsSequenceStepSchema.parse({
    id: row.id,
    handoffPackId: row.handoffPackId,
    kind: "breakdown",
    stepNumber: row.stepNumber,
    title: row.title,
    detail: row.detail,
    sortOrder: row.sortOrder,
    createdAt: toIso(row.createdAt),
  });
}

function serializeRoomFlipPlan(row: RoomFlipPlanRow): RoomFlipPlan {
  return RoomFlipPlanSchema.parse({
    id: row.id,
    handoffPackId: row.handoffPackId,
    phaseId: row.phaseId,
    fromPhaseLabel: row.fromPhaseLabel,
    toPhaseLabel: row.toPhaseLabel,
    durationMinutes: row.durationMinutes,
    taskCount: row.taskCount,
    reviewGateCount: row.reviewGateCount,
    notes: row.notes,
    createdAt: toIso(row.createdAt),
  });
}

function serializeBeoDocument(row: BeoDocumentRow): BeoDocument {
  return BeoDocumentSchema.parse({
    id: row.id,
    handoffPackId: row.handoffPackId,
    title: row.title,
    body: row.body,
    sourceSnapshotHash: row.sourceSnapshotHash,
    safeStatus: row.safeStatus,
    createdAt: toIso(row.createdAt),
  });
}

function serializeSnapshotDiff(row: SnapshotDiffRow): SnapshotDiff {
  return SnapshotDiffSchema.parse({
    id: row.id,
    handoffPackId: row.handoffPackId,
    previousSnapshotHash: row.previousSnapshotHash,
    currentSnapshotHash: row.currentSnapshotHash,
    addedCount: row.addedCount,
    removedCount: row.removedCount,
    changedCount: row.changedCount,
    summary: row.summary,
    payload: row.payload,
    createdAt: toIso(row.createdAt),
  });
}

interface PieceCount {
  readonly name: string;
  readonly category: string;
  readonly qty: number;
}

/** Chairs at tables in a plan frozen without a floor plan, by the store list's own name for them (types sheet-brief.ts). */
const SEATED_CHAIRS = "Chairs for the tables";

/**
 * What the store sends out for a frozen plan (T-695 api-eventday-sheet-9):
 * every placed piece counted by name and category from the frozen floor plan,
 * a chair set at a table included although the manifest folds it into the
 * table's row ("Round Table with 10 chairs"), plus the accessories the
 * manifest implies, already multiplied per parent. A plan frozen without a
 * floor plan has only the manifest's totals, where the chairs at a table are
 * a number in the table's name: they are counted as chairs of no known kind.
 * The sheet's store list counts the same way (types sheet-brief.ts
 * sheetStoreList), grouped for the store rather than by category.
 */
function placedCounts(payload: ConfigurationSheetSnapshot["payload"]): readonly PieceCount[] {
  const plan = payload.floorPlan ?? null;
  const counts = new Map<string, { readonly name: string; readonly category: string; qty: number }>();
  const add = (name: string, category: string, qty: number): void => {
    const key = itemKey({ name, category });
    const existing = counts.get(key);
    if (existing === undefined) counts.set(key, { name, category, qty });
    else existing.qty += qty;
  };
  if (plan === null) {
    for (const entry of payload.totals.entries) {
      const seated = entry.category === "table" ? WITH_CHAIRS.exec(entry.name) : null;
      if (seated?.[1] === undefined || seated[2] === undefined) { add(entry.name, entry.category, entry.qty); continue; }
      add(seated[1], entry.category, entry.qty);
      add(SEATED_CHAIRS, "chair", entry.qty * Number(seated[2]));
    }
    return [...counts.values()];
  }
  for (const object of plan.objects) add(object.name, object.category, 1);
  for (const phase of payload.phases) {
    for (const zone of phase.zones) {
      for (const row of zone.rows) {
        if (row.isAccessory) add(row.name, row.category, row.qty);
      }
    }
  }
  return [...counts.values()];
}

interface CountChanges {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
}

/** What was added, removed or changed in quantity between two counts, in
 *  the words the pack shows ("12 x Round Table", "Round Table: 10 -> 12"). */
function countChanges(currentCounts: readonly PieceCount[], previousCounts: readonly PieceCount[]): CountChanges {
  const current = new Map(currentCounts.map((entry) => [itemKey(entry), entry]));
  const previous = new Map(previousCounts.map((entry) => [itemKey(entry), entry]));
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  for (const [key, entry] of current) {
    const prior = previous.get(key);
    if (prior === undefined) {
      added.push(`${String(entry.qty)} x ${entry.name}`);
    } else if (prior.qty !== entry.qty) {
      changed.push(`${entry.name}: ${String(prior.qty)} -> ${String(entry.qty)}`);
    }
  }
  for (const [key, entry] of previous) {
    if (!current.has(key)) removed.push(`${String(entry.qty)} x ${entry.name}`);
  }
  return { added, removed, changed };
}

/** A table row with chairs set at it, as the manifest generator names it
 *  ("Round Table with 10 chairs", manifest-generator-v2.ts generateManifestV2). */
const SEATED_TABLE_ROW = / with \d+ chairs$/u;

/** The manifest's rows of tables with chairs set at them. A bare table's row
 *  is left out: it bears the table's own name, which the placed count uses
 *  for every table of that kind, seated or not (T-695 review I3). */
function seatedTableRows(payload: ConfigurationSheetSnapshot["payload"]): readonly PieceCount[] {
  return payload.totals.entries.filter((entry) => entry.category === "table" && SEATED_TABLE_ROW.test(entry.name));
}

function hasChairsAtTables(payload: ConfigurationSheetSnapshot["payload"]): boolean {
  return seatedTableRows(payload).length > 0;
}

/**
 * What the changes say instead of a chairs line when either plan has no
 * floor plan. That is what marks a plan frozen before 6 September 2026
 * (466bee60 added the floor plan to every approved sheet; the payload schema
 * leaves it absent in older ones): such a plan counts the chairs at each
 * table in the table's row name, but never recorded which chairs they were.
 */
const CHAIRS_AT_TABLES_NOT_COMPARED = "Chairs at tables can't be compared with a plan frozen before 6 September 2026.";

/** One thing that a sheet's tables of one kind are dressed with. */
interface KindDressing {
  readonly part: TableDressingPart;
  /** How many of the tables have it, and in which parts of the room. */
  tables: number;
  readonly zones: Map<Zone, number>;
  /** Those of them that have a name of their own. */
  readonly names: Set<string>;
  /** Every table of the kind, and every name that one of them alone has. */
  readonly ofTables: number;
  readonly named: ReadonlySet<string>;
}

/** What a sheet's tables are dressed with, kind by kind. Empty where no line says it, as on every sheet frozen before 29 December 2026. */
function tablesDressing(payload: ConfigurationSheetSnapshot["payload"]): ReadonlyMap<string, KindDressing> {
  const kinds = new Map<string, { readonly zone: Zone; readonly row: SheetRow }[]>();
  for (const { zone, rows } of payload.phases.flatMap((phase) => phase.zones)) for (const row of rows) {
    if (row.category !== "table") continue;
    const kind = WITH_CHAIRS.exec(row.name)?.[1] ?? row.name;
    kinds.set(kind, [...(kinds.get(kind) ?? []), { zone, row }]);
  }
  const said = new Map<string, KindDressing>();
  for (const [kind, lines] of kinds) {
    const labels = lines.flatMap(({ row }) => row.labels ?? []);
    const named = new Set(labels.filter((name) => labels.indexOf(name) === labels.lastIndexOf(name)));
    const ofTables = lines.reduce((sum, { row }) => sum + row.qty, 0);
    for (const { zone, row } of lines) for (const { part, words, tables, names = [] } of row.dressing ?? []) {
      const entry = said.get(`${kind}: ${words}`) ?? { part, tables: 0, zones: new Map<Zone, number>(), names: new Set<string>(), ofTables, named };
      entry.tables += tables;
      entry.zones.set(zone, (entry.zones.get(zone) ?? 0) + tables);
      for (const name of names) if (named.has(name)) entry.names.add(name);
      said.set(`${kind}: ${words}`, entry);
    }
  }
  return said;
}

/**
 * Whether as many tables have it, and the same ones as far as the two sheets
 * can tell. On every table of the kind it is the same, renumbered or moved. By
 * their names where each has one of its own on both sheets, wherever they
 * stand. Else no table that both sheets name may have it on one of them alone,
 * and as many must stand in each part of the room.
 */
function sameDressing(now: KindDressing, before: KindDressing | undefined): boolean {
  if (before === undefined || now.tables !== before.tables) return false;
  if (now.tables === now.ofTables && before.tables === before.ofTables) return true;
  if ([...now.named].some((name) => before.named.has(name) && now.names.has(name) !== before.names.has(name))) return false;
  if (now.names.size === now.tables && before.names.size === before.tables) return [...now.names].every((name) => before.names.has(name));
  return now.zones.size === before.zones.size && [...now.zones].every(([zone, tables]) => before.zones.get(zone) === tables);
}

/**
 * What the changes say of the tables' dressing. A cloth is a line of its own
 * and so among the counts, but its line does not say which tables it is for; a
 * place setting, a chair style and a centrepiece are on no count. An earlier
 * sheet that says nothing of it may be one from before a line said it, so that
 * is no change of the plan. Never the words themselves: a supplier reads the
 * changes too, and a typed centrepiece can hold a name.
 */
function dressingChange(current: ConfigurationSheetSnapshot["payload"], previous: ConfigurationSheetSnapshot["payload"]): string | null {
  const [now, before] = [tablesDressing(current), tablesDressing(previous)];
  if (now.size === before.size && [...now].every(([key, said]) => sameDressing(said, before.get(key)))) return null;
  return before.size === 0
    ? "The earlier plan says nothing of what its tables are dressed with, so this can't be compared."
    : "What the tables are dressed with has changed.";
}

function compileSnapshotDiff(
  snapshot: ConfigurationSheetSnapshot,
  previousSnapshot: ConfigurationSheetSnapshot | null,
): DraftOpsHandoff["snapshotDiff"] {
  if (previousSnapshot === null) {
    const payload = SnapshotDiffPayloadSchema.parse({ added: [], removed: [], changed: [] });
    return {
      previousSnapshotHash: null,
      currentSnapshotHash: snapshot.sourceHash,
      addedCount: 0,
      removedCount: 0,
      changedCount: 0,
      summary: safeOpsText("No previous approved snapshot is available for comparison.", safePlanningLanguage),
      payload,
    };
  }

  // Like for like: placed pieces on both sides, or, when either plan was
  // frozen before floor plans were kept, the manifest's totals on both, so a
  // count of pieces is never reported as a change against a count of rows.
  // With pieces on both sides, the rows of seated tables are compared too:
  // they name the chairs set at each table ("Round Table with 4 chairs"), so
  // a re-seating that keeps every count still shows (T-695 review C7). Their
  // names never match a placed count's, so no name carries two counts (review
  // I3, I4). One change can still show on two lines: a table added with its
  // chairs is listed as a placed table and as a seated row (review Z3).
  const piecesOnBoth = (snapshot.payload.floorPlan ?? null) !== null && (previousSnapshot.payload.floorPlan ?? null) !== null;
  const lines = piecesOnBoth
    ? [
      countChanges(placedCounts(snapshot.payload), placedCounts(previousSnapshot.payload)),
      countChanges(seatedTableRows(snapshot.payload), seatedTableRows(previousSnapshot.payload)),
    ]
    : [countChanges(snapshot.payload.totals.entries, previousSnapshot.payload.totals.entries)];
  const merged = (pick: (changes: CountChanges) => readonly string[]): string[] =>
    lines.flatMap(pick).sort((a, b) => a.localeCompare(b));

  const payload = SnapshotDiffPayloadSchema.parse({
    added: merged((changes) => changes.added),
    removed: merged((changes) => changes.removed),
    changed: merged((changes) => changes.changed),
  });
  const changedCount = payload.changed.length;
  const addedCount = payload.added.length;
  const removedCount = payload.removed.length;
  const counted = addedCount + removedCount + changedCount === 0
    ? null
    : `${String(addedCount)} added, ${String(removedCount)} removed, ${String(changedCount)} quantity changed since the previous approved snapshot.`;
  // Against a plan frozen without a floor plan, the model of the chairs set
  // at its tables is unknown, so no comparison can say whether they changed:
  // say so, never "No furniture count changes" (T-695 review C6).
  const chairsNotCompared = !piecesOnBoth && (hasChairsAtTables(snapshot.payload) || hasChairsAtTables(previousSnapshot.payload));
  const furniture = chairsNotCompared
    ? [counted, CHAIRS_AT_TABLES_NOT_COMPARED].filter((part): part is string => part !== null).join(" ")
    : counted ?? "No furniture count changes since the previous approved snapshot.";
  const summary = [furniture, dressingChange(snapshot.payload, previousSnapshot.payload)].filter((part): part is string => part !== null).join(" ");

  return {
    previousSnapshotHash: previousSnapshot.sourceHash,
    currentSnapshotHash: snapshot.sourceHash,
    addedCount,
    removedCount,
    changedCount,
    summary: safeOpsText(summary, safePlanningLanguage),
    payload,
  };
}

function compilePickList(snapshot: ConfigurationSheetSnapshot, wording: Wording): readonly DraftPickListItem[] {
  return [...placedCounts(snapshot.payload)]
    .sort((a, b) => `${a.category}:${a.name}`.localeCompare(`${b.category}:${b.name}`))
    .map((entry, index) => ({
      name: safeOpsText(entry.name, wording, 180),
      category: safeOpsText(entry.category, wording, 70),
      quantity: entry.qty,
      sourcePhase: null,
      sourceZone: null,
      notes: null,
      sortOrder: index,
    }));
}

/** Said where a row's notes go on in the next task. */
const MORE_BELOW = " Its notes go on in the next task.";
/** Said where what a row's tables are dressed with goes on in the next task. */
const DRESSING_BELOW = ". What they are dressed with goes on in the next task.";
const SAME_PIECES = "The same pieces as in the task before, not more of them.";

/**
 * What a row's tables are dressed with, as a sentence of the task that sets
 * them. It stands before the notes, which are taken out from " Notes: " on when
 * their time is up (piece-note-retention.ts), so the same letters typed in a
 * chair style or a centrepiece are held together with a no-break space.
 */
function dressingSentence(row: SheetRow, wording: Wording): string {
  const said = opsWording(dressingWords([row]).join(" \u00b7 "), wording).replaceAll(" Notes: ", "\u00a0Notes: ");
  return said.length === 0 || /[.!?]$/u.test(said) ? said : `${said}.`;
}

function compileSetupTasks(snapshot: ConfigurationSheetSnapshot, wording: Wording): readonly DraftOpsTask[] {
  const tasks: DraftOpsTask[] = [];
  for (const phase of snapshot.payload.phases) {
    for (const zone of phase.zones) {
      for (const row of zone.rows) {
        if (row.qty === 0) continue;
        const zoneLabel = titleCase(zone.zone);
        const phaseLabel = titleCase(phase.phase);
        const title = `Set ${String(row.qty)} x ${row.name}`;
        const place = `Place in ${zoneLabel} during ${phaseLabel}.`;
        const dressing = inParts(dressingSentence(row, wording), LONGEST_TEXT / 2, LONGEST_TEXT / 2);
        const laid = dressing.length === 0 ? [place]
          : dressing.map((part, index) => `${index === 0 ? place : SAME_PIECES} ${part}${index + 1 < dressing.length ? DRESSING_BELOW : ""}`);
        const lastLaid = laid.at(-1) ?? place;
        const [notes, ...moreNotes] = inParts(opsWording(row.notes, wording), LONGEST_TEXT - lastLaid.length - MORE_BELOW.length - 10, LONGEST_TEXT - 200);
        // The notes stand last, after "Notes: ": when their time is up they
        // are taken from there on (piece-note-retention.ts).
        const [detail, ...moreDressing] = [...laid.slice(0, -1), `${lastLaid}${moreNotes.length > 0 ? MORE_BELOW : ""}${notes === undefined ? "" : ` Notes: ${notes}`}`];
        tasks.push({
          groupKey: "setup",
          phaseId: null,
          kind: "setup",
          title: safeOpsText(title, wording, 220),
          detail: safeOpsText(detail, wording),
          sortOrder: tasks.length,
          dueLabel: null,
          sourceRef: row.key,
          spatialAnchors: row.positions.map((position) => ({
            coordinateSpace: "real_m_v1",
            configurationId: snapshot.configurationId,
            snapshotId: snapshot.id,
            objectId: position.objectId,
            xM: position.x,
            zM: position.z,
            floorLabel: null,
            label: safeOpsText(`${row.name} - ${zoneLabel}`, wording, 200),
            source: "frozen_snapshot",
          })),
        });
        const goOn = (what: string, words: string): void => {
          tasks.push({
            groupKey: "setup",
            phaseId: null,
            kind: "setup",
            title: `${safeOpsText(title, wording, 190)}: ${what}`,
            detail: safeOpsText(words, wording),
            sortOrder: tasks.length,
            dueLabel: null,
            sourceRef: row.key,
            spatialAnchors: [],
          });
        };
        moreDressing.forEach((words, index) => { goOn(`more of their dressing (${String(index + 2)} of ${String(laid.length)})`, words); });
        moreNotes.forEach((part, index) => { goOn(`more notes (${String(index + 2)} of ${String(moreNotes.length + 1)})`, `${SAME_PIECES} Notes: ${part}`); });
      }
    }
  }
  return tasks;
}

function compileBreakdownTasks(snapshot: ConfigurationSheetSnapshot, wording: Wording): readonly DraftOpsTask[] {
  return [...placedCounts(snapshot.payload)]
    .sort((a, b) => `${a.category}:${a.name}`.localeCompare(`${b.category}:${b.name}`))
    .map((entry, index) => ({
      groupKey: "breakdown",
      phaseId: null,
      kind: "breakdown" as const,
      title: safeOpsText(`Break down ${entry.name}`, wording, 220),
      detail: safeOpsText(`Account for ${String(entry.qty)} x ${entry.name} from the approved handoff pack.`, wording),
      sortOrder: index,
      dueLabel: null,
      sourceRef: `${entry.category}:${entry.name}`,
      spatialAnchors: [],
    }));
}

function compileSequences(snapshot: ConfigurationSheetSnapshot, kind: "load_in" | "breakdown", wording: Wording): readonly DraftSequenceStep[] {
  const phases = kind === "load_in" ? snapshot.payload.phases : [...snapshot.payload.phases].reverse();
  const steps = phases
    .map((phase, index) => {
      const rowCount = phase.zones.reduce((count, zone) => count + zone.rows.length, 0);
      return {
        stepNumber: index + 1,
        title: safeOpsText(`${kind === "load_in" ? "Load in" : "Break down"} ${titleCase(phase.phase)}`, wording, 180),
        detail: safeOpsText(`${String(rowCount)} row(s) from the approved snapshot are grouped in this phase.`, wording),
        sortOrder: index,
      };
    })
    .filter((step) => !step.detail.startsWith("0 row"));

  if (steps.length > 0) return steps;

  return [{
    stepNumber: 1,
    title: kind === "load_in" ? "Confirm load-in scope" : "Confirm breakdown scope",
    detail: "No phase rows were captured in the approved snapshot; confirm scope before issuing the handoff.",
    sortOrder: 0,
  }];
}

function categoryOrNameIncludes(
  entries: readonly { readonly name: string; readonly category: string }[],
  needles: readonly string[],
): boolean {
  return entries.some((entry) => {
    const haystack = `${entry.category} ${entry.name}`.toLowerCase();
    const words = haystack.split(/[^\p{L}\p{N}]+/u);
    // "av" is a word of its own, and also in the middle of "Chiavari".
    return needles.some((needle) => needle.length > 2 ? haystack.includes(needle) : words.includes(needle));
  });
}

/** The items the technical and the decor supplier lines are written for. */
const TECHNICAL_ITEMS: readonly string[] = ["av", "audio", "lighting", "stage", "screen", "microphone"];
const DECOR_ITEMS: readonly string[] = ["decor", "linen", "cloth", "runner", "centrepiece", "candle", "floral"];

/**
 * The linen and the centrepieces that the plan gives the tables, kind by kind,
 * in a fixed order: on how many of them, in which parts of the room and, where
 * not every one has it, on which by name. No count shows a centrepiece, and a
 * plan can hold flowers and nothing else that is a decor supplier's.
 */
function decorOnTables(payload: ConfigurationSheetSnapshot["payload"]): readonly string[] {
  return [...tablesDressing(payload)].filter(([, { part }]) => part === "linen" || part === "centrepiece")
    .map(([what, { tables, ofTables, zones, names }]) => JSON.stringify([what, tables, [...zones].sort(), tables === ofTables ? "every table" : [...names].sort()]))
    .sort();
}

function compileSupplierInstructions(snapshot: ConfigurationSheetSnapshot): readonly DraftSupplierInstruction[] {
  const entries = snapshot.payload.totals.entries;
  const instructions = snapshot.payload.instructions;
  const drafts: DraftSupplierInstruction[] = [];

  if (categoryOrNameIncludes(entries, TECHNICAL_ITEMS)) {
    drafts.push({
      supplierId: null,
      category: "technical",
      title: "Technical supplier handoff",
      detail: "Technical items appear in the approved snapshot. Confirm delivery, setup order, and removal timing against the handoff pack.",
      arrivalWindow: null,
      sourceRef: "snapshot.totals",
      sortOrder: drafts.length,
    });
  }

  if (categoryOrNameIncludes(entries, DECOR_ITEMS) || decorOnTables(snapshot.payload).length > 0) {
    drafts.push({
      supplierId: null,
      category: "decor",
      title: "Decor supplier handoff",
      detail: "Decor and dressing items appear in the approved snapshot. Use the pick list and setup tasks as the source for quantities and room zones.",
      arrivalWindow: null,
      sourceRef: "snapshot.totals",
      sortOrder: drafts.length,
    });
  }

  if (instructions?.dietary !== null && instructions?.dietary !== undefined) {
    drafts.push({
      supplierId: null,
      category: "catering",
      title: "Catering notes",
      detail: "Dietary information is captured in the approved snapshot. Catering should review the hallkeeper sheet and confirm assumptions with staff.",
      arrivalWindow: null,
      sourceRef: "snapshot.instructions.dietary",
      sortOrder: drafts.length,
    });
  }

  const accessNotes = instructions?.accessNotes.trim() ?? "";
  if (accessNotes.length > 0) {
    drafts.push({
      supplierId: null,
      category: "logistics",
      title: "Load-in access notes",
      detail: `Access note from approved snapshot: ${accessNotes}`,
      arrivalWindow: null,
      sourceRef: "snapshot.instructions.accessNotes",
      sortOrder: drafts.length,
    });
  }

  if (drafts.length === 0) {
    drafts.push({
      supplierId: null,
      category: "operations",
      title: "Supplier coordination check",
      detail: "No supplier-specific notes were captured in the approved snapshot; confirm supplier scope before dispatch.",
      arrivalWindow: null,
      sourceRef: "snapshot",
      sortOrder: 0,
    });
  }

  return drafts.map((draft, index) => ({
    ...draft,
    category: safeOpsText(draft.category, safePlanningLanguage, 70),
    title: safeOpsText(draft.title, safePlanningLanguage, 180),
    detail: safeOpsText(draft.detail, safePlanningLanguage),
    sortOrder: index,
  }));
}

function compileRoomFlipPlans(eventGraph: EventPhaseGraph | null, wording: Wording): readonly DraftRoomFlipPlan[] {
  if (eventGraph === null) return [];
  // Phases can tie on sortOrder (two added at once); the id settles the
  // order, so a flip's neighbours never depend on the order rows arrive in.
  const phases = [...eventGraph.phases].sort((a, b) =>
    a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const plans: DraftRoomFlipPlan[] = [];

  phases.forEach((phase, index) => {
    const isRoomFlip = phase.templateKey === "room-flip" || /room\s*flip|reset|turnaround/iu.test(phase.name);
    if (!isRoomFlip) return;
    const previous = phases[index - 1] ?? null;
    const next = phases[index + 1] ?? null;
    plans.push({
      phaseId: phase.id,
      fromPhaseLabel: previous?.name ?? null,
      toPhaseLabel: next?.name ?? null,
      durationMinutes: phase.durationMinutes,
      taskCount: Math.max(phase.opsTasksCount, 1),
      reviewGateCount: phase.reviewGatesCount,
      notes: safeOpsText(`${phase.name} is an internal planning handoff phase. Confirm reset scope against the approved snapshot before staff execution.`, wording),
    });
  });

  return plans;
}

function compileRoomFlipTasks(plans: readonly DraftRoomFlipPlan[], wording: Wording): readonly DraftOpsTask[] {
  return plans.map((plan, index) => ({
    groupKey: "room_flip",
    phaseId: plan.phaseId,
    kind: "room_flip" as const,
    title: safeOpsText(`Prepare room flip ${String(index + 1)}`, wording, 220),
    detail: safeOpsText(`${plan.fromPhaseLabel ?? "Prior phase"} -> ${plan.toPhaseLabel ?? "next phase"}; target duration ${String(plan.durationMinutes)} min. ${plan.notes}`, wording),
    sortOrder: index,
    dueLabel: plan.durationMinutes > 0 ? `${String(plan.durationMinutes)} min planning window` : null,
    sourceRef: plan.phaseId,
    spatialAnchors: [],
  }));
}

/**
 * How many the room is set for, as the pack says it: the event's number at the
 * moment the pack is made, and what the layout was approved with where that is
 * another. A pack is kept as it was made, so it says so; when the number
 * changes the next compile makes a new pack, since these words are part of it.
 */
function guestsWhenMade(snapshot: ConfigurationSheetSnapshot, eventNumbers: SheetEventNumbers | null): string {
  const guests = guestsOnSheet({ numbers: eventNumbers, layout: snapshot.payload.config.guestCount, approved: true });
  return [`${guestsInOneLine(guests)}.`, approvedWithWords(guests)].filter((words) => words !== null).join(" ");
}

interface BeoInput {
  readonly snapshot: ConfigurationSheetSnapshot;
  /** guestsWhenMade's words. */
  readonly guests: string;
  readonly eventGraph: EventPhaseGraph | null;
  /** The special instructions and the client's notes, each in the parts it is carried in: the first stands here. */
  readonly specialInstructions: readonly string[];
  readonly clientNotes: readonly string[];
  readonly digest: string;
  readonly pickList: readonly DraftPickListItem[];
  readonly setupTaskCount: number;
  readonly supplierInstructionCount: number;
}

/** Said of a text whose rest is in tasks of its own (compileReadingTasks). */
const REST_IN_TASKS = " (the rest is in the setup tasks)";

function beoBodyOf(input: BeoInput): string {
  const { payload } = input.snapshot;
  const eventLine = input.eventGraph === null
    ? "Event: no event record linked to this handoff pack."
    : `Event: ${input.eventGraph.event.name} (${input.eventGraph.event.status}).`;
  const [notesHere, ...notesElsewhere] = input.clientNotes;
  const notes = notesHere === undefined
    ? "Client/event notes: none supplied for this compiler run."
    : `Client/event notes${notesElsewhere.length > 0 ? REST_IN_TASKS : ""}: ${notesHere}`;
  const [specialHere, ...specialElsewhere] = input.specialInstructions;
  const specialLine = specialHere === undefined
    ? "Special instructions: none captured in the approved snapshot."
    : `Special instructions${specialElsewhere.length > 0 ? REST_IN_TASKS : ""}: ${specialHere}`;

  return [
    `BEO internal operations handoff for ${payload.config.name}.`,
    eventLine,
    `Venue: ${payload.venue.name}; room: ${payload.space.name}.`,
    `Guests when this pack was made: ${input.guests}`,
    `Snapshot: v${String(input.snapshot.version)}; hash ${input.snapshot.sourceHash}.`,
    `Pick list items: ${String(input.pickList.length)}; total quantity ${String(input.pickList.reduce((sum, item) => sum + item.quantity, 0))}.`,
    `Setup tasks: ${String(input.setupTaskCount)}; supplier notes: ${String(input.supplierInstructionCount)}.`,
    specialLine,
    notes,
    "Review note: this is an internal operations handoff from approved planning data; unresolved review gates remain visible in related evidence surfaces.",
    `Compiler digest: ${input.digest}.`,
  ].join("\n");
}

/** The sources of the tasks that carry the rest of a long text, which quote all of it they are about. */
const SPECIAL_INSTRUCTIONS_SOURCE = "snapshot.instructions.specialInstructions";
const CLIENT_NOTES_SOURCE = "compile.clientNotes";
const READING_TASK_SOURCES: ReadonlySet<string> = new Set([SPECIAL_INSTRUCTIONS_SOURCE, CLIENT_NOTES_SOURCE]);

/**
 * The special instructions (up to 4,000 characters) and the client's notes (as
 * many again) in the parts they are carried in. The event document holds both
 * whole while they fit beside its other lines, `others` characters of them; the
 * rest of a longer one goes into tasks of its own.
 */
function partInstructions(special: string, notes: string, others: number): { readonly special: readonly string[]; readonly notes: readonly string[] } {
  const room = LONGEST_TEXT - others;
  if (special.length + notes.length <= room) return { special: inParts(special, room, room), notes: inParts(notes, room, room) };
  // One within its half stands whole and leaves the other the rest of the room.
  // One over it is parted, and says so within the room it has.
  const half = Math.floor(room / 2);
  const first = (own: string, other: string): number =>
    own.length <= half ? half : Math.max(half, room - other.length) - REST_IN_TASKS.length;
  return {
    special: inParts(special, first(special, notes), LONGEST_TEXT),
    notes: inParts(notes, first(notes, special), LONGEST_TEXT),
  };
}

/** The parts of a long text that its document could not hold, as tasks to read before the room is set. */
function compileReadingTasks(what: string, parts: readonly string[], sourceRef: string, wording: Wording): readonly DraftOpsTask[] {
  return parts.slice(1).map((part, index) => ({
    groupKey: "setup",
    phaseId: null,
    kind: "setup" as const,
    title: `Read the rest of the ${what} (${String(index + 2)} of ${String(parts.length)})`,
    detail: safeOpsText(part, wording),
    sortOrder: index,
    dueLabel: null,
    sourceRef,
    spatialAnchors: [],
  }));
}

/** The source of the task that sends whoever sets the room to what is typed on guests' chairs. */
const CHAIR_NOTES_SOURCE = "snapshot.floorPlan.chairNotes";

/**
 * A chair at a table is counted in its table's line, and a row of chairs has
 * one line for them all, so no other task says which chair somebody wrote a
 * note on, and the note can be an allergy. This one says how many chairs have
 * one and sends whoever sets the room to the setup sheet, which has the words
 * and the place. What stands on a chair by itself is counted apart, words that
 * may be more than a name before the names: with one on every seat they would
 * hide how many notes there are to read. It quotes none, so nothing has to be
 * taken out of it when a note's time is up (piece-note-retention.ts).
 */
function compileChairNotesTask(snapshot: ConfigurationSheetSnapshot, wording: Wording): readonly DraftOpsTask[] {
  const typed = chairNotesOnPlan(snapshot.payload);
  const chairsWith = (kind: WordsAloneKind | undefined): number => typed.filter((words) => words.kind === kind).reduce((sum, words) => sum + words.chairs.length, 0);
  const notes = chairsWith(undefined), unsure = chairsWith("unsure"), names = chairsWith("name");
  if (notes + unsure + names === 0) return [];
  const chairsOf = (count: number): string => (count === 1 ? "1 chair" : `${String(count)} chairs`), more = (count: number): string => (count === 1 ? "1 more" : `${String(count)} more`);
  const chairs = notes > 0 ? notes : unsure > 0 ? unsure : names, one = chairs === 1;
  const said = notes > 0 ? (one ? "note" : "notes") : unsure > 0 ? "words" : one ? "name" : "names";
  const detail = [
    `When this pack was made, ${chairsOf(chairs)} had ${said === "words" ? "words that may be more than a name" : `a ${notes > 0 ? "note" : "name"}`} on the approved setup sheet.`,
    `Read ${one && said !== "words" ? "it" : "them"} there before the room is set: the sheet shows which ${one ? "chair it is" : "chairs they are"}.`,
    ...(notes > 0 && unsure > 0 ? [`It has words that may be more than a name on ${more(unsure)}. Read them too.`] : []),
    ...(names === 0 ? [] : notes + unsure === 0 ? [NAMES_CAN_BE_NEEDS] : [`It has a name on ${more(names)} as well. ${NAMES_CAN_BE_NEEDS} Read ${names === 1 ? "it" : "these"} too.`]),
  ].join(" ");
  return [{
    groupKey: "setup",
    phaseId: null,
    kind: "setup",
    title: one ? `Read the ${said} on a guest's chair` : `Read the ${said} on ${String(chairs)} guests' chairs`,
    detail: safeOpsText(detail, wording),
    sortOrder: 0,
    dueLabel: null,
    sourceRef: CHAIR_NOTES_SOURCE,
    spatialAnchors: [],
  }];
}

export function compileOpsHandoffDraft(input: {
  readonly snapshot: ConfigurationSheetSnapshot;
  readonly previousSnapshot: ConfigurationSheetSnapshot | null;
  readonly eventGraph: EventPhaseGraph | null;
  /** What the pack's event says now of how many it is for; null when it has none going ahead. */
  readonly eventNumbers: SheetEventNumbers | null;
  readonly clientNotes: string | null;
}): DraftOpsHandoff {
  const wording: Wording = input.eventGraph === null ? safePlanningLanguage : heldTogether;
  const pickListItems = compilePickList(input.snapshot, wording);
  const supplierInstructions = compileSupplierInstructions(input.snapshot);
  const rowTasks = [...compileChairNotesTask(input.snapshot, wording), ...compileSetupTasks(input.snapshot, wording)];
  const guests = guestsWhenMade(input.snapshot, input.eventNumbers);
  const beo = {
    snapshot: input.snapshot,
    guests,
    eventGraph: input.eventGraph,
    pickList: pickListItems,
    supplierInstructionCount: supplierInstructions.length,
  };
  const special = opsWording(input.snapshot.payload.instructions?.specialInstructions ?? "", wording);
  const notes = opsWording(input.clientNotes ?? "", wording);
  // The document without either text, but with what it says of one that is
  // missing: a digest is 64 characters, and a few tasks to read can add a
  // figure to the count of them.
  const others = opsWording(beoBodyOf({
    ...beo, specialInstructions: special === "" ? [] : [""], clientNotes: notes === "" ? [] : [""],
    digest: "0".repeat(64), setupTaskCount: rowTasks.length,
  }), wording).length + 4;
  const texts = partInstructions(special, notes, others);
  const setupTasks = [
    ...compileReadingTasks("special instructions", texts.special, SPECIAL_INSTRUCTIONS_SOURCE, wording),
    ...compileReadingTasks("client's notes", texts.notes, CLIENT_NOTES_SOURCE, wording),
    ...rowTasks,
  ].map((task, index) => ({ ...task, sortOrder: index }));
  const breakdownTasks = compileBreakdownTasks(input.snapshot, wording);
  const roomFlipPlans = compileRoomFlipPlans(input.eventGraph, wording);
  const roomFlipTasks = compileRoomFlipTasks(roomFlipPlans, wording);
  const taskGroups: readonly DraftTaskGroup[] = [
    { key: "setup", title: "Setup tasks", kind: "setup", sortOrder: 0 },
    { key: "room_flip", title: "Room flip tasks", kind: "room_flip", sortOrder: 1 },
    { key: "supplier", title: "Supplier notes", kind: "supplier", sortOrder: 2 },
    { key: "breakdown", title: "Breakdown tasks", kind: "breakdown", sortOrder: 3 },
  ];
  const supplierTasks: readonly DraftOpsTask[] = supplierInstructions.map((instruction, index) => ({
    groupKey: "supplier",
    phaseId: null,
    kind: "supplier",
    title: instruction.title,
    detail: instruction.detail,
    sortOrder: index,
    dueLabel: instruction.arrivalWindow,
    sourceRef: instruction.sourceRef,
    spatialAnchors: [],
  }));
  const allTasks = [
    ...setupTasks,
    ...roomFlipTasks.map((task, index) => ({ ...task, sortOrder: setupTasks.length + index })),
    ...supplierTasks.map((task, index) => ({ ...task, sortOrder: setupTasks.length + roomFlipTasks.length + index })),
    ...breakdownTasks.map((task, index) => ({
      ...task,
      sortOrder: setupTasks.length + roomFlipTasks.length + supplierTasks.length + index,
    })),
  ];
  const digest = opsHandoffPayloadDigest({
    snapshotHash: input.snapshot.sourceHash,
    guests,
    taskTitles: allTasks.map((task) => task.title),
    pickList: pickListItems.map((item) => ({ name: item.name, quantity: item.quantity })),
    supplierInstructionTitles: supplierInstructions.map((instruction) => instruction.title),
  });
  const snapshotDiff = compileSnapshotDiff(input.snapshot, input.previousSnapshot);
  const summary = safeOpsText(
    `${input.snapshot.payload.space.name} handoff compiled from approved snapshot v${String(input.snapshot.version)}: ` +
    `${String(pickListItems.length)} pick-list line(s), ${String(allTasks.length)} task(s), ${String(supplierInstructions.length)} supplier note(s).`,
    safePlanningLanguage,
  );

  return {
    summary,
    sourceLabel: safeOpsText(`Approved configuration snapshot v${String(input.snapshot.version)}`, safePlanningLanguage, 180),
    digest,
    taskGroups,
    opsTasks: allTasks,
    pickListTitle: safeOpsText(`${input.snapshot.payload.space.name} furniture pick list`, wording, 180),
    pickListItems,
    supplierInstructions,
    loadInSequence: compileSequences(input.snapshot, "load_in", wording),
    breakdownSequence: compileSequences(input.snapshot, "breakdown", wording),
    roomFlipPlans,
    beoTitle: safeOpsText(`${input.snapshot.payload.config.name} BEO internal handoff`, wording, 180),
    beoBody: safeOpsText(beoBodyOf({
      ...beo, specialInstructions: texts.special, clientNotes: texts.notes, digest, setupTaskCount: setupTasks.length,
    }), wording),
    snapshotDiff,
  };
}

async function latestApprovedSnapshots(
  db: Database,
  configId: string,
): Promise<readonly ConfigurationSheetSnapshot[]> {
  const rows = await db.select()
    .from(configurationSheetSnapshots)
    .where(and(
      eq(configurationSheetSnapshots.configurationId, configId),
      isNotNull(configurationSheetSnapshots.approvedAt),
    ))
    .orderBy(desc(configurationSheetSnapshots.version))
    .limit(2);
  return rows.map(hydrateSnapshot);
}

async function assertEventArchitectOpsCompilationReady(
  db: Database,
  configId: string,
): Promise<void> {
  const [row] = await db.select({ payload: eventArchitectCandidates.payload })
    .from(eventArchitectCandidates)
    .where(eq(eventArchitectCandidates.configurationId, configId))
    .limit(1);
  if (row === undefined) return;

  const candidate = EventArchitectCandidateSchema.safeParse(row.payload);
  if (!candidate.success) throw new OpsHandoffEvidenceIntegrityError(configId);
  // The candidate payload remains immutable planning evidence and cannot
  // approve itself. Only a current, separately persisted, digest-bound review
  // artifact can resolve the gate at this boundary.
  const gate = eventArchitectOpsCompilationReviewGate(
    candidate.data.guestFlowEvidence.reviewGate,
  );
  if (gate === null) return;
  try {
    const review = await getEventArchitectOpsReviewGate(db, candidate.data.candidateId);
    if (review?.status === "approved" && !review.blockingForOpsCompilation) return;
  } catch (error: unknown) {
    if (error instanceof EventArchitectOpsReviewEvidenceIntegrityError) {
      throw new OpsHandoffEvidenceIntegrityError(configId);
    }
    throw error;
  }
  throw new OpsHandoffBlockingReviewGateError(gate);
}

async function loadEventGraph(db: Database, eventId: string): Promise<EventPhaseGraph> {
  const [eventRow] = await db.select()
    .from(events)
    .where(and(eq(events.id, eventId), isNull(events.deletedAt)))
    .limit(1);
  if (eventRow === undefined) throw new OpsHandoffEventNotFoundError(eventId);

  const [phaseRows, scenarioRows, variantRows, linkRows, snapshotRows, venueRows] = await Promise.all([
    db.select().from(eventPhases).where(eq(eventPhases.eventId, eventId)).orderBy(eventPhases.sortOrder, eventPhases.id),
    db.select().from(eventScenarios).where(eq(eventScenarios.eventId, eventId)).orderBy(eventScenarios.createdAt),
    db.select().from(layoutVariants).where(eq(layoutVariants.eventId, eventId)).orderBy(layoutVariants.createdAt),
    db.select().from(eventConfigurationLinks).where(eq(eventConfigurationLinks.eventId, eventId)).orderBy(eventConfigurationLinks.createdAt),
    db.select({ snapshot: phaseLayoutSnapshots })
      .from(phaseLayoutSnapshots)
      .innerJoin(eventPhases, eq(phaseLayoutSnapshots.eventPhaseId, eventPhases.id))
      .where(eq(eventPhases.eventId, eventId))
      .orderBy(phaseLayoutSnapshots.createdAt),
    db.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, eventRow.venueId)).limit(1),
  ]);
  const venueZone = venueRows[0]?.timeZone ?? "Europe/London";

  return EventPhaseGraphSchema.parse({
    event: EventSchema.parse({
      id: eventRow.id,
      venueId: eventRow.venueId,
      createdBy: eventRow.createdBy,
      // The pack's documents name the event as people read it: an event
      // stored without a name (made before eventNameFor named every new one)
      // by its occasion and the venue's day. The stored name is not changed.
      name: eventDisplayName(eventRow, venueZone),
      eventType: eventRow.eventType,
      status: eventRow.status,
      startsAt: toIsoOrNull(eventRow.startsAt),
      endsAt: toIsoOrNull(eventRow.endsAt),
      guestCount: eventRow.guestCount,
      clientName: eventRow.clientName,
      notes: eventRow.notes,
      createdAt: toIso(eventRow.createdAt),
      updatedAt: toIso(eventRow.updatedAt),
    }),
    phases: phaseRows.map((row): EventPhase => EventPhaseSchema.parse({
      id: row.id,
      eventId: row.eventId,
      spaceId: row.spaceId,
      templateKey: row.templateKey,
      name: row.name,
      sortOrder: row.sortOrder,
      startsAt: toIsoOrNull(row.startsAt),
      durationMinutes: row.durationMinutes,
      guestCount: row.guestCount,
      opsTasksCount: row.opsTasksCount,
      reviewGatesCount: row.reviewGatesCount,
      densityStatus: row.densityStatus,
      densityLabel: row.densityLabel,
      staffConflictsStatus: row.staffConflictsStatus,
      staffConflictsLabel: row.staffConflictsLabel,
      notes: row.notes,
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
    })),
    scenarios: scenarioRows.map((row) => EventScenarioSchema.parse({
      id: row.id,
      eventId: row.eventId,
      phaseId: row.phaseId,
      name: row.name,
      status: row.status,
      assumptions: row.assumptions,
      seed: row.seed,
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
    })),
    layoutVariants: variantRows.map((row) => LayoutVariantSchema.parse({
      id: row.id,
      eventId: row.eventId,
      configurationId: row.configurationId,
      name: row.name,
      status: row.status,
      guestCount: row.guestCount,
      notes: row.notes,
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
    })),
    configurationLinks: linkRows.map((row) => EventConfigurationLinkSchema.parse({
      id: row.id,
      eventId: row.eventId,
      configurationId: row.configurationId,
      layoutVariantId: row.layoutVariantId,
      linkType: row.linkType,
      createdAt: toIso(row.createdAt),
    })),
    phaseLayoutSnapshots: snapshotRows.map((row) => PhaseLayoutSnapshotSchema.parse({
      id: row.snapshot.id,
      eventPhaseId: row.snapshot.eventPhaseId,
      layoutVariantId: row.snapshot.layoutVariantId,
      configurationId: row.snapshot.configurationId,
      snapshotHash: row.snapshot.snapshotHash,
      status: row.snapshot.status,
      objectCount: row.snapshot.objectCount,
      guestCount: row.snapshot.guestCount,
      payload: row.snapshot.payload,
      createdAt: toIso(row.snapshot.createdAt),
      frozenAt: toIsoOrNull(row.snapshot.frozenAt),
    })),
  });
}

export async function getOpsHandoffPackBundle(
  db: Database,
  handoffPackId: string,
): Promise<OpsHandoffPackBundle | null> {
  const [packRow] = await db.select().from(handoffPacks).where(eq(handoffPacks.id, handoffPackId)).limit(1);
  if (packRow === undefined) return null;

  const [
    groupRows,
    taskRows,
    pickListRows,
    supplierInstructionRows,
    loadInRows,
    breakdownRows,
    roomFlipRows,
    beoRows,
    diffRows,
  ] = await Promise.all([
    db.select().from(taskGroups).where(eq(taskGroups.handoffPackId, handoffPackId)).orderBy(taskGroups.sortOrder),
    db.select().from(opsTasks).where(eq(opsTasks.handoffPackId, handoffPackId)).orderBy(opsTasks.sortOrder),
    db.select().from(furniturePickLists).where(eq(furniturePickLists.handoffPackId, handoffPackId)).limit(1),
    db.select().from(supplierInstructions).where(eq(supplierInstructions.handoffPackId, handoffPackId)).orderBy(supplierInstructions.sortOrder),
    db.select().from(loadInSequences).where(eq(loadInSequences.handoffPackId, handoffPackId)).orderBy(loadInSequences.sortOrder),
    db.select().from(breakdownSequences).where(eq(breakdownSequences.handoffPackId, handoffPackId)).orderBy(breakdownSequences.sortOrder),
    db.select().from(roomFlipPlans).where(eq(roomFlipPlans.handoffPackId, handoffPackId)).orderBy(roomFlipPlans.createdAt),
    db.select().from(beoDocuments).where(eq(beoDocuments.handoffPackId, handoffPackId)).limit(1),
    db.select().from(snapshotDiffs).where(eq(snapshotDiffs.handoffPackId, handoffPackId)).limit(1),
  ]);

  const pickListRow = pickListRows[0];
  const beoRow = beoRows[0];
  const diffRow = diffRows[0];
  if (pickListRow === undefined || beoRow === undefined || diffRow === undefined) return null;

  const pickItemRows = await db.select()
    .from(pickListItems)
    .where(eq(pickListItems.pickListId, pickListRow.id))
    .orderBy(pickListItems.sortOrder);

  return OpsHandoffPackBundleSchema.parse({
    pack: serializeHandoffPack(packRow),
    taskGroups: groupRows.map(serializeTaskGroup),
    opsTasks: taskRows.map(serializeOpsTask),
    furniturePickList: serializeFurniturePickList(pickListRow),
    pickListItems: pickItemRows.map(serializePickListItem),
    supplierInstructions: supplierInstructionRows.map(serializeSupplierInstruction),
    loadInSequence: loadInRows.map(serializeLoadInSequence),
    breakdownSequence: breakdownRows.map(serializeBreakdownSequence),
    roomFlipPlans: roomFlipRows.map(serializeRoomFlipPlan),
    beoDocument: serializeBeoDocument(beoRow),
    snapshotDiff: serializeSnapshotDiff(diffRow),
  });
}


/**
 * What a pack tells the floor and the suppliers, without its ids, times or
 * task progress. A compile whose draft reads exactly as the newest pack does
 * would say nothing new, so it returns that pack instead of making another
 * one (T-695 api-eventday-sheet-2).
 */
interface HandoffContent {
  readonly pack: readonly [string, string];
  readonly tasks: readonly (readonly [string, string | null, string, string, number, string | null, string | null])[];
  readonly pickList: readonly [string, readonly (readonly [string, string, number, string | null, string | null, string | null, number])[]];
  readonly suppliers: readonly (readonly [string | null, string, string, string, string | null, string | null, number])[];
  readonly loadIn: readonly (readonly [number, string, string, number])[];
  readonly breakdown: readonly (readonly [number, string, string, number])[];
  /** Sorted: a pack's room flips are written together and read back unordered. */
  readonly roomFlips: readonly string[];
  readonly beo: readonly [string, string];
  readonly diff: readonly [string | null, string, number, number, number, string, readonly string[], readonly string[], readonly string[]];
}

function roomFlipKey(plan: DraftRoomFlipPlan | RoomFlipPlan): string {
  return JSON.stringify([plan.phaseId, plan.fromPhaseLabel, plan.toPhaseLabel, plan.durationMinutes, plan.taskCount, plan.reviewGateCount, plan.notes]);
}

function draftContent(draft: DraftOpsHandoff): HandoffContent {
  const diff = draft.snapshotDiff;
  return {
    pack: [draft.summary, draft.sourceLabel],
    tasks: draft.opsTasks.map((task) => [task.kind, task.phaseId, task.title, task.detail, task.sortOrder, task.dueLabel, task.sourceRef] as const),
    pickList: [draft.pickListTitle, draft.pickListItems.map((item) =>
      [item.name, item.category, item.quantity, item.sourcePhase, item.sourceZone, item.notes, item.sortOrder] as const)],
    suppliers: draft.supplierInstructions.map((item) =>
      [item.supplierId, item.category, item.title, item.detail, item.arrivalWindow, item.sourceRef, item.sortOrder] as const),
    loadIn: draft.loadInSequence.map((step) => [step.stepNumber, step.title, step.detail, step.sortOrder] as const),
    breakdown: draft.breakdownSequence.map((step) => [step.stepNumber, step.title, step.detail, step.sortOrder] as const),
    roomFlips: draft.roomFlipPlans.map(roomFlipKey).sort(),
    beo: [draft.beoTitle, draft.beoBody],
    diff: [diff.previousSnapshotHash, diff.currentSnapshotHash, diff.addedCount, diff.removedCount, diff.changedCount, diff.summary,
      diff.payload.added, diff.payload.removed, diff.payload.changed],
  };
}

function bundleContent(bundle: OpsHandoffPackBundle): HandoffContent {
  const diff = bundle.snapshotDiff;
  return {
    pack: [bundle.pack.summary, bundle.pack.sourceLabel],
    tasks: bundle.opsTasks.map((task) => [task.kind, task.phaseId, task.title, task.detail, task.sortOrder, task.dueLabel, task.sourceRef] as const),
    pickList: [bundle.furniturePickList.title, bundle.pickListItems.map((item) =>
      [item.name, item.category, item.quantity, item.sourcePhase, item.sourceZone, item.notes, item.sortOrder] as const)],
    suppliers: bundle.supplierInstructions.map((item) =>
      [item.supplierId, item.category, item.title, item.detail, item.arrivalWindow, item.sourceRef, item.sortOrder] as const),
    loadIn: bundle.loadInSequence.map((step) => [step.stepNumber, step.title, step.detail, step.sortOrder] as const),
    breakdown: bundle.breakdownSequence.map((step) => [step.stepNumber, step.title, step.detail, step.sortOrder] as const),
    roomFlips: bundle.roomFlipPlans.map(roomFlipKey).sort(),
    beo: [bundle.beoDocument.title, bundle.beoDocument.body],
    diff: [diff.previousSnapshotHash, diff.currentSnapshotHash, diff.addedCount, diff.removedCount, diff.changedCount, diff.summary,
      diff.payload.added, diff.payload.removed, diff.payload.changed],
  };
}

/** A stored pack as read for comparison: the pack (null if not found), or,
 *  when the current schema no longer reads it, where the schema refused it. */
type StoredPackRead =
  | { readonly readable: true; readonly bundle: OpsHandoffPackBundle | null }
  | { readonly readable: false; readonly issuePaths: readonly string[] };

/**
 * A stored pack for comparison, or the paths the current schema refuses in
 * it (a phrase since refused, a limit since tightened). Such a pack cannot be
 * what this compile would write, and the compile replaces it: if the read
 * threw instead, every recompile of the plan would fail with it, where a
 * recompile is the way to a pack the board can read again (T-695 review H8).
 * The paths name fields, never their contents.
 */
async function readStoredPack(db: Database, handoffPackId: string): Promise<StoredPackRead> {
  try {
    return { readable: true, bundle: await getOpsHandoffPackBundle(db, handoffPackId) };
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return { readable: false, issuePaths: error.issues.map((issue) => issue.path.map(String).join(".")) };
    }
    throw error;
  }
}

export interface OpsHandoffCompileResult {
  readonly bundle: OpsHandoffPackBundle;
  /** False when the event's newest pack already said this and was returned. */
  readonly created: boolean;
}

type CompileTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * What a task asks the floor to do: its words, the phase it belongs to and
 * where its pieces stand. Two tasks with the same line ask for the same
 * work. Not the task's place in the pack's order, and not the snapshot its
 * anchors were read from: a newly approved plan that leaves a row's pieces
 * where they stood asks for that row again in the same words, at the same
 * places.
 */
function taskLine(task: {
  readonly kind: string;
  readonly phaseId: string | null;
  readonly title: string;
  readonly detail: string;
  readonly dueLabel: string | null;
  readonly sourceRef: string | null;
  readonly spatialAnchors: readonly EventMissionSpatialAnchor[];
}): string {
  const places = task.spatialAnchors
    .map((anchor) => JSON.stringify([anchor.objectId, anchor.xM, anchor.zM, anchor.floorLabel, anchor.label]))
    .sort();
  return JSON.stringify([task.kind, task.phaseId, task.title, task.detail, task.dueLabel, task.sourceRef, places]);
}

/**
 * Sources of lines whose words point at notes without quoting them. The
 * catering line asks catering to read the dietary notes, and a set-up line the
 * crew to read those on guests' chairs; a change to those notes leaves its
 * words as they were, so a mark on it cannot say which notes were read. Such a
 * line is never carried: it is confirmed again on every new pack, and the
 * earlier mark stays on the pack it was made on.
 */
const LINES_THAT_DO_NOT_QUOTE_THEIR_NOTES: ReadonlySet<string> = new Set(["snapshot.instructions.dietary", CHAIR_NOTES_SOURCE]);

type SheetPayload = ConfigurationSheetSnapshot["payload"];
type SheetRow = SheetPayload["phases"][number]["zones"][number]["rows"][number];
type SheetPiece = NonNullable<SheetPayload["floorPlan"]>["objects"][number];

/** A frozen sheet, read once for what its lines stand on. */
interface SheetEvidence {
  readonly payload: SheetPayload;
  /** Each manifest row by its key, with its phase and zone. */
  readonly rows: ReadonlyMap<string, readonly { readonly phase: string; readonly zone: string; readonly row: SheetRow }[]>;
  /** Each piece of the frozen floor plan by its id; null for a sheet frozen without one. */
  readonly pieces: ReadonlyMap<string, SheetPiece> | null;
  /** The pieces no row places: the chairs set at tables, which the manifest folds into their tables' rows. */
  readonly unplaced: readonly SheetPiece[];
}

function byObjectId<T extends { readonly objectId: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.objectId < b.objectId ? -1 : a.objectId > b.objectId ? 1 : 0));
}

function sheetEvidence(payload: SheetPayload): SheetEvidence {
  const rows = new Map<string, { readonly phase: string; readonly zone: string; readonly row: SheetRow }[]>();
  const placed = new Set<string>();
  for (const phase of payload.phases) {
    for (const zone of phase.zones) {
      for (const row of zone.rows) {
        rows.set(row.key, [...(rows.get(row.key) ?? []), { phase: phase.phase, zone: zone.zone, row }]);
        for (const position of row.positions) placed.add(position.objectId);
      }
    }
  }
  const plan = payload.floorPlan ?? null;
  return {
    payload,
    rows,
    pieces: plan === null ? null : new Map(plan.objects.map((piece) => [piece.objectId, piece])),
    unplaced: plan === null ? [] : byObjectId(plan.objects.filter((piece) => !placed.has(piece.objectId))),
  };
}

/**
 * What a set-up line was asked against: its row as frozen (each piece's place
 * and turn, the row's notes and names) and each of its pieces as the floor
 * plan froze it (model, size, turn, the planner's own note on it). A table set
 * with chairs also stands on the chairs at it, and a dressing row (cloths,
 * runners) on the pieces of its zone, the linen the plan gives the tables among
 * them, and the seated chairs it may dress: a cloth's row says how many, not
 * for which tables.
 * Which table a chair is set at is not frozen, so every chair set at a table
 * counts for every seated table's line: a chair that moves, turns or changes
 * model starts each seated table's line again. Null when the sheet was frozen
 * without a floor plan, or a row or one of its pieces cannot be found: nothing
 * then shows the work is the same.
 */
function setupBasis(sheet: SheetEvidence, key: string | null): string | null {
  const { pieces } = sheet;
  if (key === null || pieces === null) return null;
  const found = sheet.rows.get(key) ?? [];
  const entry = found[0];
  if (entry === undefined || found.length !== 1) return null;
  const { phase, zone, row } = entry;
  if (!row.isAccessory && row.positions.length === 0) return null;
  const piecesAt = (positions: readonly { readonly objectId: string }[]): SheetPiece[] | null => {
    const at: SheetPiece[] = [];
    for (const position of positions) {
      const piece = pieces.get(position.objectId);
      if (piece === undefined) return null;
      at.push(piece);
    }
    return byObjectId(at);
  };
  const own = piecesAt(row.positions);
  const dressed = row.isAccessory
    ? piecesAt([...sheet.rows.values()].flat()
      .filter((other) => other.zone === zone && !other.row.isAccessory)
      .flatMap((other) => other.row.positions))
    : [];
  if (own === null || dressed === null) return null;
  const linen = row.isAccessory
    ? [...sheet.rows.values()].flat().filter((other) => other.zone === zone)
      .flatMap((other) => (other.row.dressing ?? []).filter((said) => said.part === "linen").map((said) => JSON.stringify([other.row.name, said]))).sort()
    : [];
  const seated = SEATED_TABLE_ROW.test(row.name) || row.isAccessory ? sheet.unplaced : [];
  return JSON.stringify([phase, zone, { ...row, positions: byObjectId(row.positions) }, own, dressed, linen, seated]);
}

/** The supplier lines whose words never change, by their title, and the items each is written for. */
const SUPPLIER_LINE_ITEMS: ReadonlyMap<string, readonly string[]> = new Map([
  ["Technical supplier handoff", TECHNICAL_ITEMS],
  ["Decor supplier handoff", DECOR_ITEMS],
]);

/** Counts in a fixed order, so the same counts listed differently read the same. */
function countsInOrder(counts: readonly PieceCount[]): string[] {
  return counts.map((count) => JSON.stringify([itemKey(count), count.qty])).sort();
}

/**
 * What a supplier line was asked against. The technical and decor lines ask
 * the supplier to confirm delivery, setup order and removal for the items
 * they are written for, in words that never change, so they stand on every
 * count, manifest row and floor-plan piece of those items: one microphone
 * becoming twenty starts the line again; a table moved elsewhere does not.
 * The decor line also stands on the linen and the centrepieces on the tables,
 * which no count shows whole: other flowers on them start it again.
 * The coordination check, written when no supplier note was captured, stands
 * on every count in the sheet. The access line quotes its note in its words.
 * Null for any other supplier line, and for a sheet frozen without a floor
 * plan.
 */
function supplierBasis(sheet: SheetEvidence, task: { readonly title: string; readonly sourceRef: string | null }): string | null {
  const { payload, pieces } = sheet;
  if (task.sourceRef === "snapshot.instructions.accessNotes") return "";
  if (task.sourceRef === "snapshot") return JSON.stringify([countsInOrder(payload.totals.entries), countsInOrder(placedCounts(payload))]);
  const items = task.sourceRef === "snapshot.totals" ? SUPPLIER_LINE_ITEMS.get(task.title) : undefined;
  if (items === undefined || pieces === null) return null;
  const forTheLine = (item: { readonly name: string; readonly category: string }): boolean => categoryOrNameIncludes([item], items);
  return JSON.stringify([
    countsInOrder(payload.totals.entries.filter(forTheLine)),
    countsInOrder(placedCounts(payload).filter(forTheLine)),
    [...sheet.rows.values()].flat().filter((entry) => forTheLine(entry.row))
      .map((entry) => JSON.stringify([entry.phase, entry.zone, { ...entry.row, positions: byObjectId(entry.row.positions) }]))
      .sort(),
    byObjectId([...pieces.values()].filter(forTheLine)),
    ...(items === DECOR_ITEMS ? [decorOnTables(payload)] : []),
  ]);
}

/**
 * What a line stands on in its sheet beyond its own words (taskLine). A mark
 * travels to a pack compiled from another sheet only when its line reads the
 * same and stands on the same; within one sheet the words decide. Null when
 * that cannot be established, and for a line that is never carried.
 */
function lineBasis(
  sheet: SheetEvidence | "same sheet",
  task: { readonly kind: string; readonly title: string; readonly sourceRef: string | null },
): string | null {
  if (task.sourceRef !== null && LINES_THAT_DO_NOT_QUOTE_THEIR_NOTES.has(task.sourceRef)) return null;
  if (sheet === "same sheet") return "";
  switch (task.kind) {
    case "setup":
      // The rest of a long text quotes what it is about.
      if (task.sourceRef !== null && READING_TASK_SOURCES.has(task.sourceRef)) return "";
      return setupBasis(sheet, task.sourceRef);
    case "breakdown":
      // "Account for 12 x Round Table": the count and the piece are its words.
      return "";
    case "room_flip":
      // Read from the event's running order, never from the sheet.
      return "";
    case "supplier":
      return supplierBasis(sheet, task);
    default:
      return null;
  }
}

/** The evidence of the sheet a standing pack was compiled from; null if it no longer reads. */
async function sheetEvidenceOf(tx: CompileTransaction, snapshotId: string): Promise<SheetEvidence | null> {
  const [row] = await tx.select({ payload: configurationSheetSnapshots.payload, coordinateSpace: configurationSheetSnapshots.coordinateSpace })
    .from(configurationSheetSnapshots)
    .where(eq(configurationSheetSnapshots.id, snapshotId))
    .limit(1);
  const payload = row === undefined ? null : parseHallkeeperSnapshotPayload(row.payload, row.coordinateSpace);
  return payload === null ? null : sheetEvidence(payload);
}

/** What became of the floor's marks when a new pack took a pack's place. */
interface CarriedTaskProgress {
  /** Marked tasks (any state but "todo") whose line the new pack asks for again. */
  readonly kept: number;
  /** Marked tasks whose line the new pack no longer asks for. */
  readonly leftOnEarlierPack: number;
}

/**
 * A new pack is taking the place of this layout's own standing pack on the
 * Event Day board. Each new task that asks for the same work as a task of
 * that pack (taskLine) takes that task's state, the moment it was last
 * changed and its completion history: who moved it, from what to what, with
 * what note and when. Lines that read alike are paired in the board's order.
 * The history is copied without its idempotency keys: a key names a press
 * made on the earlier task, and answers only for that task.
 *
 * A new pack compiled from another approved sheet asks for the same work only
 * where the line also stands on the same frozen evidence (lineBasis): a table
 * turned round, a chair at it moved, a piece's own note changed, leave the
 * words as they were but not the work.
 *
 * A marked task whose line the new pack no longer asks for (its words, where
 * its pieces stand, or what it stands on, changed) is not carried: the new
 * line starts at "todo", and the mark stays, with its history, on the pack it
 * was made on. No pack is ever deleted by a compile.
 *
 * The earlier tasks are read FOR SHARE. A status write holds its task's row
 * until it commits (event-day-ops.ts), so a write still in flight is waited
 * for and the task is copied as that write left it. Taken after the event,
 * the layout and the sheet: the order every writer of a task keeps.
 */
async function carryTaskProgress(
  tx: CompileTransaction,
  earlierPackId: string,
  fresh: readonly { readonly id: string; readonly line: string; readonly basis: string | null }[],
  basisOfEarlier: (task: { readonly kind: string; readonly title: string; readonly sourceRef: string | null }) => string | null,
): Promise<CarriedTaskProgress> {
  const earlier = await tx.select({
    id: opsTasks.id,
    kind: opsTasks.kind,
    phaseId: opsTasks.phaseId,
    title: opsTasks.title,
    detail: opsTasks.detail,
    dueLabel: opsTasks.dueLabel,
    sourceRef: opsTasks.sourceRef,
    spatialAnchors: opsTasks.spatialAnchors,
    status: opsTasks.status,
  })
    .from(opsTasks)
    .where(eq(opsTasks.handoffPackId, earlierPackId))
    .orderBy(opsTasks.sortOrder, opsTasks.id)
    .for("share");

  const unclaimed = new Map<string, { readonly id: string; readonly basis: string }[]>();
  for (const task of fresh) {
    if (task.basis === null) continue;
    unclaimed.set(task.line, [...(unclaimed.get(task.line) ?? []), { id: task.id, basis: task.basis }]);
  }
  const pairs: { readonly earlierId: string; readonly freshId: string }[] = [];
  let kept = 0;
  let leftOnEarlierPack = 0;
  for (const task of earlier) {
    const basis = basisOfEarlier(task);
    const candidates = basis === null ? undefined : unclaimed.get(taskLine(task));
    const at = candidates?.findIndex((candidate) => candidate.basis === basis) ?? -1;
    const freshId = at < 0 ? undefined : candidates?.splice(at, 1)[0]?.id;
    if (freshId !== undefined) pairs.push({ earlierId: task.id, freshId });
    if (task.status === "todo") continue;
    if (freshId === undefined) leftOnEarlierPack += 1;
    else kept += 1;
  }
  if (pairs.length === 0) return { kept, leftOnEarlierPack };

  // Copied inside PostgreSQL, so every instant is kept to the microsecond it
  // was stamped with; through the API's Date the completion history of one
  // task could come back in another order.
  const paired = sql.join(pairs.map((pair) => sql`(${pair.earlierId}::uuid, ${pair.freshId}::uuid)`), sql`, `);
  await tx.execute(sql`
    update ${opsTasks} as fresh
       set status = earlier.status, updated_at = earlier.updated_at
      from ${opsTasks} as earlier, (values ${paired}) as pair (earlier_id, fresh_id)
     where fresh.id = pair.fresh_id and earlier.id = pair.earlier_id
       and (earlier.status <> 'todo'
         or exists (select 1 from ${taskCompletionEvents} as moved where moved.ops_task_id = earlier.id))`);
  await tx.execute(sql`
    insert into ${taskCompletionEvents} (ops_task_id, event_id, actor_user_id, from_status, to_status, note, created_at)
    select pair.fresh_id, moved.event_id, moved.actor_user_id, moved.from_status, moved.to_status, moved.note, moved.created_at
      from ${taskCompletionEvents} as moved
      join (values ${paired}) as pair (earlier_id, fresh_id) on moved.ops_task_id = pair.earlier_id`);
  return { kept, leftOnEarlierPack };
}

/**
 * Compile the configuration's approved snapshot into the event's handoff
 * pack. When the pack that stands for the event (newest-handoff-pack.ts) is
 * already this configuration's, from the same approved snapshot, and says
 * exactly what this compile would, it is returned: its tasks keep what the
 * floor has marked, and no supplier pass is told the plan changed. Otherwise
 * a new pack is made and becomes the event's: a new snapshot, a change to the
 * event's own plan (its room flips, its name or status, how many the room is
 * set for or are expected, the notes given), or
 * another layout's pack standing for the event since. A new pack that takes
 * the place of this layout's own standing pack keeps the floor's marks on
 * every line it still asks for (carryTaskProgress); another layout's pack is
 * another plan, and none of its marks are taken.
 */
export async function compileOpsHandoffPackFromConfiguration(
  db: Database,
  input: {
    readonly configId: string;
    readonly eventId: string | null;
    readonly clientNotes: string | null;
    readonly actorUserId: string | null;
    /** The request's logger: told when an unreadable stored pack is replaced. */
    readonly logger?: FastifyBaseLogger;
  },
): Promise<OpsHandoffCompileResult> {
  const [config] = await db.select({
    id: configurations.id,
    venueId: configurations.venueId,
  })
    .from(configurations)
    .where(and(eq(configurations.id, input.configId), isNull(configurations.deletedAt)))
    .limit(1);
  if (config === undefined) throw new OpsHandoffSourceNotFoundError(input.configId);

  // Refused here, before any lock: no approved sheet, a candidate not ready,
  // an event the layout is not bound to. What the pack copies is read again
  // inside the transaction, under its locks.
  if ((await latestApprovedSnapshots(db, input.configId)).length === 0) {
    throw new OpsHandoffApprovedSnapshotRequiredError(input.configId);
  }
  await assertEventArchitectOpsCompilationReady(db, input.configId);
  const boundEvent = input.eventId === null ? null : await loadEventGraph(db, input.eventId);
  if (boundEvent !== null && !eventGraphBindsConfiguration(boundEvent, input.configId, config.venueId)) {
    throw new OpsHandoffEventBindingRequiredError(input.configId, boundEvent.event.id);
  }

  const { result, replaced } = await db.transaction(async (tx): Promise<{
    readonly result: OpsHandoffCompileResult;
    readonly replaced: { readonly packId: string; readonly issuePaths: readonly string[] } | null;
  }> => {
    // One compile of this event at a time, whichever of its layouts (with no
    // event, one of this layout at a time): the second waits here, then reads
    // the event's newest pack as the first left it.
    const scopeKey = input.eventId === null ? `configuration:${input.configId}` : `event:${input.eventId}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`ops-handoff:${scopeKey}`}, 0))`);
    // The house order the erasure keeps (people-erasure.ts): the event and the
    // layout before the sheet. KEY SHARE, which the pack's foreign keys take
    // anyway, waits only on a writer holding them FOR UPDATE (an approval, an
    // erasure, and an undeclared signed-in save of a guest plan, which holds
    // the layout FOR UPDATE (routes/placed-objects.ts)) and holds up no other
    // edit of the layout.
    if (input.eventId !== null) {
      await tx.select({ id: events.id }).from(events).where(eq(events.id, input.eventId)).for("key share");
    }
    await tx.select({ id: configurations.id }).from(configurations).where(eq(configurations.id, input.configId)).for("key share");
    // The newest approved sheet, read and locked in one statement, and the
    // event read again, under those locks. A writer that held the event or
    // the layout FOR UPDATE (an approval, an erasure) has committed by now,
    // and none can start on this layout while the compile holds it. NO KEY
    // UPDATE on the sheet holds up no row that only references it (a new pack
    // among them) and lets one compile of it run at a time, whichever event
    // it is for, as the version below is counted per sheet. A writer of the
    // sheet that this compile's KEY SHARE on the layout does not wait for
    // (the piece-note retention, which holds the layout FOR NO KEY UPDATE)
    // is waited on here, and READ COMMITTED then returns the row
    // as that writer left it: the pack copies the event, the layout and the
    // sheet as they now read, never text an erasure or a retention took out
    // while this waited. Always taken after the event and the layout, so none
    // cross.
    const [newest] = await tx.select().from(configurationSheetSnapshots)
      .where(and(eq(configurationSheetSnapshots.configurationId, input.configId), isNotNull(configurationSheetSnapshots.approvedAt)))
      .orderBy(desc(configurationSheetSnapshots.version))
      .limit(1)
      .for("no key update");
    if (newest === undefined) throw new OpsHandoffApprovedSnapshotRequiredError(input.configId);
    const snapshot = hydrateSnapshot(newest);
    // The approved sheet before it, read after that lock, only for what changed.
    const [before] = await tx.select().from(configurationSheetSnapshots)
      .where(and(
        eq(configurationSheetSnapshots.configurationId, input.configId),
        isNotNull(configurationSheetSnapshots.approvedAt),
        lt(configurationSheetSnapshots.version, newest.version),
      ))
      .orderBy(desc(configurationSheetSnapshots.version))
      .limit(1);
    const previousSnapshot = before === undefined ? null : hydrateSnapshot(before);
    const eventGraph = input.eventId === null ? null : await loadEventGraph(tx, input.eventId);
    if (eventGraph !== null && !eventGraphBindsConfiguration(eventGraph, input.configId, config.venueId)) {
      throw new OpsHandoffEventBindingRequiredError(input.configId, eventGraph.event.id);
    }
    const draft = compileOpsHandoffDraft({
      snapshot,
      previousSnapshot,
      eventGraph,
      eventNumbers: input.eventId === null ? null : await eventNumbersNow(tx, input.eventId, config.venueId),
      clientNotes: input.clientNotes,
    });

    // The pack that stands for the event, as the Event Day board, the supplier
    // passes and a proposal read it (newest-handoff-pack.ts). It is returned
    // only when it is this layout's, from this snapshot, saying exactly what
    // this compile would: a pack of another layout, or an older one of this
    // layout, is not the event's, so the compile makes this layout current.
    const standing = await newestHandoffPack(tx, input.eventId === null
      ? { eventId: null, configId: input.configId }
      : { eventId: input.eventId, venueId: config.venueId });
    // A standing pack the schema no longer reads is replaced, and said so in
    // the log and the new pack's audit row (review K3).
    let replaced: { readonly packId: string; readonly issuePaths: readonly string[] } | null = null;
    if (standing !== null && standing.configId === input.configId && standing.snapshotId === snapshot.id) {
      const stored = await readStoredPack(tx, standing.id);
      if (!stored.readable) {
        replaced = { packId: standing.id, issuePaths: stored.issuePaths };
      } else if (stored.bundle !== null && JSON.stringify(bundleContent(stored.bundle)) === JSON.stringify(draftContent(draft))) {
        return { result: { bundle: stored.bundle, created: false }, replaced: null };
      }
    }

    const [latestPack] = await tx.select({ version: handoffPacks.version })
      .from(handoffPacks)
      .where(eq(handoffPacks.snapshotId, snapshot.id))
      .orderBy(desc(handoffPacks.version))
      .limit(1);
    const version = (latestPack?.version ?? 0) + 1;

    const [pack] = await tx.insert(handoffPacks).values({
      eventId: input.eventId,
      configId: input.configId,
      snapshotId: snapshot.id,
      snapshotHash: snapshot.sourceHash,
      version,
      status: "compiled",
      sourceLabel: draft.sourceLabel,
      summary: draft.summary,
      createdBy: input.actorUserId,
    }).returning();
    if (pack === undefined) throw new Error("Handoff pack insertion returned no row.");

    const groupRows = await tx.insert(taskGroups).values(draft.taskGroups.map((group) => ({
      handoffPackId: pack.id,
      title: group.title,
      kind: group.kind,
      sortOrder: group.sortOrder,
    }))).returning();
    const groupByKey = new Map<string, string>();
    draft.taskGroups.forEach((group, index) => {
      const row = groupRows[index];
      if (row !== undefined) groupByKey.set(group.key, row.id);
    });

    const taskRows = draft.opsTasks.length === 0 ? [] : await tx.insert(opsTasks).values(draft.opsTasks.map((task) => ({
      handoffPackId: pack.id,
      taskGroupId: groupByKey.get(task.groupKey) ?? null,
      phaseId: task.phaseId,
      kind: task.kind,
      title: task.title,
      detail: task.detail,
      status: "todo",
      sortOrder: task.sortOrder,
      dueLabel: task.dueLabel,
      sourceRef: task.sourceRef,
      spatialAnchors: [...task.spatialAnchors],
    }))).returning({ id: opsTasks.id, sortOrder: opsTasks.sortOrder });

    // The pack this one replaces on the board, when it is this layout's own:
    // what the floor marked there travels to the lines this pack still asks
    // for. A task's place in the order is its own in a pack, so it names the
    // row each draft task became. Compiled from another approved sheet, a line
    // must also stand on the same frozen evidence in both (lineBasis).
    let taskProgress: (CarriedTaskProgress & { readonly fromPackId: string }) | null = null;
    if (standing !== null && standing.configId === input.configId) {
      const sameSheet = standing.snapshotId === snapshot.id;
      const freshSheet = sameSheet ? "same sheet" : sheetEvidence(snapshot.payload);
      const earlierSheet = sameSheet ? "same sheet" : await sheetEvidenceOf(tx, standing.snapshotId);
      const rowBySortOrder = new Map(taskRows.map((row) => [row.sortOrder, row.id]));
      const fresh = draft.opsTasks.flatMap((task) => {
        const id = rowBySortOrder.get(task.sortOrder);
        return id === undefined ? [] : [{ id, line: taskLine(task), basis: lineBasis(freshSheet, task) }];
      });
      taskProgress = {
        fromPackId: standing.id,
        ...await carryTaskProgress(tx, standing.id, fresh, (task) => (earlierSheet === null ? null : lineBasis(earlierSheet, task))),
      };
    }

    const [pickList] = await tx.insert(furniturePickLists).values({
      handoffPackId: pack.id,
      title: draft.pickListTitle,
      totalItems: draft.pickListItems.reduce((sum, item) => sum + item.quantity, 0),
    }).returning();
    if (pickList === undefined) throw new Error("Furniture pick list insertion returned no row.");

    if (draft.pickListItems.length > 0) {
      await tx.insert(pickListItems).values(draft.pickListItems.map((item) => ({
        pickListId: pickList.id,
        name: item.name,
        category: item.category,
        quantity: item.quantity,
        sourcePhase: item.sourcePhase,
        sourceZone: item.sourceZone,
        notes: item.notes,
        sortOrder: item.sortOrder,
      })));
    }

    await tx.insert(supplierInstructions).values(draft.supplierInstructions.map((instruction) => ({
      handoffPackId: pack.id,
      supplierId: instruction.supplierId,
      category: instruction.category,
      title: instruction.title,
      detail: instruction.detail,
      arrivalWindow: instruction.arrivalWindow,
      sourceRef: instruction.sourceRef,
      sortOrder: instruction.sortOrder,
    })));

    await tx.insert(loadInSequences).values(draft.loadInSequence.map((step) => ({
      handoffPackId: pack.id,
      stepNumber: step.stepNumber,
      title: step.title,
      detail: step.detail,
      sortOrder: step.sortOrder,
    })));

    await tx.insert(breakdownSequences).values(draft.breakdownSequence.map((step) => ({
      handoffPackId: pack.id,
      stepNumber: step.stepNumber,
      title: step.title,
      detail: step.detail,
      sortOrder: step.sortOrder,
    })));

    if (draft.roomFlipPlans.length > 0) {
      await tx.insert(roomFlipPlans).values(draft.roomFlipPlans.map((plan) => ({
        handoffPackId: pack.id,
        phaseId: plan.phaseId,
        fromPhaseLabel: plan.fromPhaseLabel,
        toPhaseLabel: plan.toPhaseLabel,
        durationMinutes: plan.durationMinutes,
        taskCount: plan.taskCount,
        reviewGateCount: plan.reviewGateCount,
        notes: plan.notes,
      })));
    }

    await tx.insert(beoDocuments).values({
      handoffPackId: pack.id,
      title: draft.beoTitle,
      body: draft.beoBody,
      sourceSnapshotHash: snapshot.sourceHash,
      safeStatus: "internal_operations_handoff",
    });

    await tx.insert(snapshotDiffs).values({
      handoffPackId: pack.id,
      previousSnapshotHash: draft.snapshotDiff.previousSnapshotHash,
      currentSnapshotHash: draft.snapshotDiff.currentSnapshotHash,
      addedCount: draft.snapshotDiff.addedCount,
      removedCount: draft.snapshotDiff.removedCount,
      changedCount: draft.snapshotDiff.changedCount,
      summary: draft.snapshotDiff.summary,
      payload: draft.snapshotDiff.payload as SnapshotDiffPayload,
    });

    await tx.insert(generalAuditLog).values({
      actorUserId: input.actorUserId,
      action: "ops_handoff.compiled",
      targetType: "handoff_pack",
      targetId: pack.id,
      summary: "Ops handoff pack compiled from approved snapshot.",
      metadata: {
        configId: input.configId,
        eventId: input.eventId,
        snapshotId: snapshot.id,
        digest: draft.digest,
        ...(replaced === null ? {} : { replacedUnreadablePackId: replaced.packId, unreadableIssuePaths: replaced.issuePaths }),
        // Counts and the earlier pack's id, never a task's words.
        ...(taskProgress === null ? {} : { taskProgress }),
      },
    });

    const bundle = await getOpsHandoffPackBundle(tx, pack.id);
    if (bundle === null) throw new Error("Handoff pack bundle could not be loaded after insertion.");
    return { result: { bundle, created: true }, replaced };
  });
  // Told once the new pack is kept: the pack's id and the paths the schema
  // refused, never what the pack says (review K3).
  if (replaced !== null) {
    input.logger?.warn(
      { handoffPackId: replaced.packId, replacedBy: result.bundle.pack.id, issuePaths: replaced.issuePaths },
      "ops_handoff.stored_pack_unreadable",
    );
  }
  return result;
}
