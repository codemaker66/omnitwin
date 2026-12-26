import { planContentDigest, planDocumentDigest, StoredPlanDocumentV1Schema, type PlanDocumentV1, type PlanRow, type StoredPlanDocumentV1 } from "@omnitwin/types";
import { planStoredContentDigest, travelFromStored } from "@omnitwin/types/plan-held";
import { projectionDifferences } from "@omnitwin/types/plan-projection";
import type { PlanSaveRequest, RevisionConflictDetails } from "@omnitwin/types/plan-save";

// ---------------------------------------------------------------------------
// Whether a history of many devices saving the same plans can be true (tests
// only). It is given two accounts of what happened that know nothing of each
// other: what every device sent and was answered, in the order in which that
// happened in this one process, and each state a transaction left a plan in,
// written down by the database itself while the plan was still held
// (helpers/plan-history.ts). It says in words where the two do not agree.
//
//   lost       a version was stored on top of another than the one its sender had
//   stored     what was answered as saved is not there, or is not what was sent
//   invented   a version that nobody sent, or one save in two versions
//   rows       the plan's rows are not what its document says
//   admitted   a save was stored that its sender could not make at that moment
//   words      words that had been removed came back, or a note was lost to somebody who was not shown it
//   conflict   a refusal said something that is not so
//   opened     a plan was opened as it never stood, or as it stood before something already told
//
// Nothing here reads a clock.
// ---------------------------------------------------------------------------

/** Who a device speaks for. */
export interface HistoryAsker {
  readonly user: { readonly id: string; readonly venueId: string | null; readonly role: string } | null;
  /** Whether it presents the plan's own claim secret. */
  readonly secret: boolean;
}

/** One plan as one transaction left it. */
export interface PlanState {
  readonly seq: number;
  readonly planId: string;
  /** Null once the plan's row has been deleted. */
  readonly plan: {
    readonly revision: number; readonly removals: number; readonly review_status: string; readonly venue_id: string;
    readonly user_id: string | null; readonly is_public_preview: boolean; readonly deleted_at: string | null;
  } | null;
  readonly document: unknown;
  readonly contentDigest: string | null;
  readonly rows: readonly PlanRow[];
  /** Every save record there is, in the order of their versions. */
  readonly saves: readonly { readonly saveId: string; readonly revision: number; readonly notesInId: boolean }[];
  /** Every entry of the plan's history that names a version, in order. */
  readonly entries: readonly { readonly revision: number; readonly source: string }[];
}

interface Asked { readonly device: string; readonly asker: HistoryAsker; readonly planId: string; readonly sentAt: number; readonly answeredAt: number }
export interface SentSave extends Asked {
  readonly kind: "save";
  readonly saveId: string;
  readonly body: PlanSaveRequest;
  readonly status: number;
  readonly code: string | null;
  readonly details: unknown;
  readonly saved: { readonly revision: number; readonly currentRevision: number; readonly digest: string; readonly replayed: boolean } | null;
}
export interface OpenedPlan extends Asked {
  readonly kind: "open";
  readonly revision: number;
  readonly removals: number;
  readonly digest: string;
  readonly notesShown: boolean;
}
export interface PlanHistory {
  readonly states: readonly PlanState[];
  readonly asked: readonly (SentSave | OpenedPlan)[];
  /** How many of the API's connections were ended under it while it worked. */
  readonly ended: number;
}

/** What is wrong, under one of the names above, and the plan and the version it is about. */
export interface Untrue { readonly rule: "lost" | "stored" | "invented" | "rows" | "admitted" | "words" | "conflict" | "opened" | "answers"; readonly planId: string; readonly says: string }

/** Every refusal a device that does nothing wrong may meet. */
const REFUSALS = new Set(["REVISION_CONFLICT", "WORDS_REMOVED", "CONFIG_LOCKED", "PLAN_NOT_FOUND", "PLAN_NOT_YOURS", "RETRY", "HELD_PIECE_OMITTED", "NOTE_HELD"]);
/** The states of a review in which a plan is closed to everybody but the venue's own admin. */
const CLOSED = new Set(["submitted", "under_review", "approved", "archived"]);

/** A value as one text, whatever the order its keys were written in; what is undefined is left out, as JSON does. */
export function asText(value: unknown): string {
  return JSON.stringify(value, (_key, held: unknown) => (typeof held === "object" && held !== null && !Array.isArray(held)
    ? Object.fromEntries(Object.entries(held).sort(([a], [b]) => (a < b ? -1 : 1))) : held));
}

interface Piece { readonly id: string; readonly stacked?: readonly Piece[] | undefined; readonly notes?: unknown }
const everyPiece = (pieces: readonly Piece[]): readonly Piece[] => pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])]);

/** A document without what only its rows or only the server holds of a piece: its note and what is carried for it. */
function bare(document: { readonly room: { readonly pieces: readonly object[] } }): string {
  const without = (piece: object): object => Object.fromEntries(Object.entries(piece)
    .filter(([key]) => key !== "notes" && key !== "carried" && key !== "noteHeld")
    .map(([key, held]: [string, unknown]) => [key, key === "stacked" && Array.isArray(held) ? held.map((member: object) => without(member)) : held]));
  return asText({ ...document, room: { ...document.room, pieces: document.room.pieces.map(without) } });
}

const noteOf = (row: PlanRow): string | null => {
  const { metadata } = row;
  const note: unknown = typeof metadata === "object" && metadata !== null && "notes" in metadata ? metadata.notes : null;
  return typeof note === "string" && note !== "" ? note : null;
};
const notesOf = (state: PlanState): ReadonlyMap<string, string> => new Map(state.rows.flatMap((row) => {
  const note = noteOf(row);
  return note === null ? [] : [[row.id, note] as const];
}));

/** Every word somebody wrote in a plan: its pieces' labels and notes. */
function wordsOf(state: PlanState): ReadonlySet<string> {
  const pieces = everyPiece((state.document as StoredPlanDocumentV1).room.pieces) as readonly (Piece & { readonly label?: string })[];
  return new Set([...pieces.flatMap(({ label }) => (label === undefined || label === "" ? [] : [label])), ...notesOf(state).values()]);
}

/** The digest a device's copy of this state has. */
function digestOf(state: PlanState, stored: StoredPlanDocumentV1, notesShown: boolean): string {
  const notes = notesOf(state);
  const travels: PlanDocumentV1 = travelFromStored(stored, (id) => notes.get(id));
  return notesShown ? planDocumentDigest(travels) : planContentDigest(travels);
}

/** Why this asker could not save this plan as it stood; null when they could. Written from the contract, and from none of the code that decides it. */
function notAdmitted(state: PlanState, { user }: HistoryAsker): string | null {
  const { plan } = state;
  if (plan === null || plan.deleted_at !== null) return "the plan was gone";
  const ofTheVenue = user !== null && user.venueId === plan.venue_id;
  if (!plan.is_public_preview && !ofTheVenue && (user === null || user.id !== plan.user_id)) return "the plan was not open to them";
  if (CLOSED.has(plan.review_status) && !(ofTheVenue && user.role === "admin")) return `the plan was ${plan.review_status}`;
  return null;
}

const isConflict = (details: unknown): details is RevisionConflictDetails => typeof details === "object" && details !== null && "previousSaveLanded" in details;

/** Everything in this history that cannot be true. */
export function untrueIn({ states, asked, ended }: PlanHistory): readonly Untrue[] {
  const found: Untrue[] = [];
  const saves = asked.filter((one): one is SentSave => one.kind === "save");

  for (const planId of new Set(states.map((state) => state.planId))) {
    const wrong = (rule: Untrue["rule"], says: string): void => { found.push({ rule, planId, says }); };
    const stood = states.filter((state) => state.planId === planId).sort((a, b) => a.seq - b.seq);
    const sent = saves.filter((save) => save.planId === planId);
    const opened = asked.filter((one): one is OpenedPlan => one.kind === "open" && one.planId === planId);
    const documents = new Map<PlanState, StoredPlanDocumentV1>();
    for (const state of stood) {
      if (state.plan === null) continue;
      const read = StoredPlanDocumentV1Schema.safeParse(state.document);
      if (!read.success) {
        wrong("rows", `version ${String(state.plan.revision)}: its stored document cannot be read`);
        continue;
      }
      documents.set(state, read.data);
      const fields = projectionDifferences(state.rows, read.data).map(({ field }) => field);
      if (fields.length > 0) wrong("rows", `version ${String(state.plan.revision)}: its rows differ from its document in ${fields.join(", ")}`);
      if (planStoredContentDigest(read.data) !== state.contentDigest) wrong("rows", `version ${String(state.plan.revision)}: the digest kept beside its document is another document's`);
    }

    // --- From each state to the next -------------------------------------------
    /** The first state of each version, and the save that made it. */
    const versions = new Map<number, { readonly state: PlanState; readonly saveId: string }>();
    const removedWords = new Set<string>();
    for (const [index, now] of stood.entries()) {
      const before = stood[index - 1];
      if (before === undefined) continue;
      if (before.plan === null) {
        wrong("invented", "something was written to the plan after it had been deleted");
        continue;
      }
      if (now.plan === null) continue;
      const [was, is] = [documents.get(before), documents.get(now)];
      if (was === undefined || is === undefined) continue;
      const { revision } = now.plan;
      const words = wordsOf(now);
      for (const word of words) if (removedWords.has(word)) wrong("words", `version ${String(revision)} holds "${word}" again, which had been removed`);

      if (revision === before.plan.revision) {
        if (now.saves.length !== before.saves.length) wrong("invented", `version ${String(revision)}: its save records changed and no version was stored`);
        const removed = now.plan.removals !== before.plan.removals;
        if (!removed && (asText(is) !== asText(was) || asText(now.rows) !== asText(before.rows))) wrong("lost", `version ${String(revision)} was changed in place`);
        if (removed) for (const word of wordsOf(before)) if (!words.has(word)) removedWords.add(word);
        continue;
      }

      if (revision !== before.plan.revision + 1) {
        wrong("lost", `version ${String(revision)} came straight after ${String(before.plan.revision)}`);
        continue;
      }
      const record = now.saves.at(-1);
      const entry = now.entries.at(-1);
      if (now.saves.length !== before.saves.length + 1 || record?.revision !== revision) wrong("invented", `version ${String(revision)} has no save record of its own`);
      if (now.entries.length !== before.entries.length + 1 || entry?.revision !== revision || entry.source !== "plan_document") wrong("invented", `version ${String(revision)} has no entry of its own in the plan's history`);
      if (record === undefined) continue;
      versions.set(revision, { state: now, saveId: record.saveId });

      const candidates = sent.filter((save) => save.saveId === record.saveId);
      if (candidates.length === 0) {
        wrong("invented", `version ${String(revision)} is a save that no device sent`);
        continue;
      }
      const { plan: standing } = before;
      const why = candidates.map((save): readonly (readonly [Untrue["rule"], string])[] => {
        const notesShown = !save.body.withheld.includes("notes");
        const [had, has, wrote] = [notesOf(before), notesOf(now), new Map(everyPiece(save.body.document.room.pieces).map((piece) => [piece.id, typeof piece.notes === "string" && piece.notes !== "" ? piece.notes : null]))];
        const wrongNotes = [...wrote].filter(([id, note]) => (has.get(id) ?? null) !== (note ?? (notesShown ? null : had.get(id) ?? null)));
        const refusal = notAdmitted(before, save.asker);
        return [
          ...(save.body.expectedRevision === standing.revision ? [] : [["lost", `it was made from version ${String(save.body.expectedRevision)}`] as const]),
          ...(save.body.baseDigest === digestOf(before, was, notesShown) ? [] : [["lost", "its sender's copy was not the version it replaced"] as const]),
          ...(save.body.removals === standing.removals ? [] : [["admitted", `it was made after ${String(save.body.removals)} removals, and there had been ${String(standing.removals)}`] as const]),
          ...(refusal === null ? [] : [["admitted", refusal] as const]),
          ...(bare(save.body.document) === bare(is) ? [] : [["stored", "what stands is not the document that was sent"] as const]),
          ...(wrongNotes.length === 0 ? [] : [["words", `${String(wrongNotes.length)} notes are not what was sent, or what was kept for a sender who was not shown them`] as const]),
        ];
      }).sort((a, b) => a.length - b.length)[0] ?? [];
      for (const [rule, says] of why) wrong(rule, `version ${String(revision)}, saved by ${candidates.map(({ device }) => device).join(" or ")}: ${says}`);
    }
    const made = [...versions].map(([, { saveId }]) => saveId);
    if (new Set(made).size !== made.length) wrong("invented", "one save made two versions");

    // --- What each device was told ---------------------------------------------
    const last = Math.max(0, ...stood.flatMap(({ plan }) => (plan === null ? [] : [plan.revision])));
    /** What had been told of the plan, and when: the version an answer named. */
    const told = [
      ...sent.flatMap((save) => (save.saved !== null ? [{ at: save.answeredAt, revision: save.saved.currentRevision }]
        : save.code === "REVISION_CONFLICT" && isConflict(save.details) ? [{ at: save.answeredAt, revision: save.details.currentRevision }] : [])),
      ...opened.map((one) => ({ at: one.answeredAt, revision: one.revision })),
    ];
    const knownBefore = (at: number): number => Math.max(0, ...told.filter((one) => one.at < at).map(({ revision }) => revision));
    const standingAs = (revision: number, removals: number): readonly PlanState[] =>
      stood.filter((state) => documents.has(state) && state.plan?.revision === revision && state.plan.removals === removals);
    const firstAnswers = new Map<string, number>();

    for (const save of sent) {
      const who = `${save.device}, asked at ${String(save.sentAt)}`;
      const notesShown = !save.body.withheld.includes("notes");
      const { saved } = save;
      if (saved !== null) {
        const version = versions.get(saved.revision);
        if (version?.saveId !== save.saveId) wrong("stored", `${who}, was told that version ${String(saved.revision)} is its save, and it is not`);
        if (saved.digest !== save.body.digest) wrong("stored", `${who}, was told another digest than its document's`);
        if (saved.currentRevision < saved.revision || saved.currentRevision > last) wrong("stored", `${who}, was told of version ${String(saved.currentRevision)}, which there never was`);
        if (saved.currentRevision < knownBefore(save.sentAt)) wrong("opened", `${who}, was told that version ${String(saved.currentRevision)} stands, after a newer one had been told`);
        if (!saved.replayed) firstAnswers.set(save.saveId, (firstAnswers.get(save.saveId) ?? 0) + 1);
        continue;
      }
      if (save.status >= 500) continue;
      if (save.code === null || !REFUSALS.has(save.code)) {
        wrong("answers", `${who}, was answered ${String(save.status)} ${save.code ?? "with no code"}`);
        continue;
      }
      if (save.code === "REVISION_CONFLICT") {
        const { details } = save;
        if (!isConflict(details)) {
          wrong("conflict", `${who}, was refused for another version and not told which`);
          continue;
        }
        const { currentRevision, previousSaveLanded: landed } = details;
        if (currentRevision > last || currentRevision < knownBefore(save.sentAt)) wrong("conflict", `${who}, was told that version ${String(currentRevision)} stands, and it did not then`);
        if (currentRevision === save.body.expectedRevision && standingAs(currentRevision, save.body.removals).some((state) => {
          const document = documents.get(state);
          return document !== undefined && digestOf(state, document, notesShown) === save.body.baseDigest;
        })) wrong("conflict", `${who}, was refused for a change nobody had made`);

        // Of the version after the one it was made from: the only one an unanswered save of this device could have made.
        const next = versions.get(save.body.expectedRevision + 1);
        if (next?.saveId === save.saveId && !candidatesDiffer(sent, save.saveId)) wrong("conflict", `${who}, was refused, and this very save is version ${String(save.body.expectedRevision + 1)}`);
        const named = next !== undefined && save.body.previousSaveIds.includes(next.saveId);
        const hidden = next?.state.saves.at(-1)?.notesInId === true && !notesShown;
        if (landed.state === "landed" && (!named || landed.saveId !== next.saveId || landed.revision !== save.body.expectedRevision + 1)) wrong("conflict", `${who}, was told that a save of its own had been stored, and it had not`);
        if (landed.state === "none" && named) wrong("conflict", `${who}, was not told that its earlier save had been stored as version ${String(save.body.expectedRevision + 1)}`);
        if (landed.state === "cannot-say" && next?.saveId !== save.saveId && !hidden && next !== undefined && !candidatesDiffer(sent, next.saveId)) {
          wrong("conflict", `${who}, was told that nobody can say whether its earlier save was stored, and the record says so`);
        }
        continue;
      }
      if (save.code === "WORDS_REMOVED") {
        const removals = typeof save.details === "object" && save.details !== null && "removals" in save.details ? save.details.removals : null;
        if (removals === save.body.removals || !stood.some(({ plan }) => plan !== null && plan.removals === removals)) wrong("conflict", `${who}, was refused for words that nobody had removed`);
        continue;
      }
      if (save.code === "CONFIG_LOCKED" && !stood.some((state) => state.plan !== null && CLOSED.has(state.plan.review_status))) wrong("conflict", `${who}, was refused for a review there never was`);
      if ((save.code === "PLAN_NOT_FOUND" || save.code === "PLAN_NOT_YOURS") && !stood.some((state) => ["the plan was gone", "the plan was not open to them"].includes(notAdmitted(state, save.asker) ?? ""))) {
        wrong("conflict", `${who}, was told that the plan is not there for them, and it always was`);
      }
    }
    for (const [saveId, times] of firstAnswers) if (times > 1) wrong("stored", `the save ${saveId} was answered as stored for the first time ${String(times)} times`);

    for (const one of opened) {
      const who = `${one.device}, asked at ${String(one.sentAt)}`;
      if (!standingAs(one.revision, one.removals).some((state) => {
        const document = documents.get(state);
        return document !== undefined && digestOf(state, document, one.notesShown) === one.digest;
      })) wrong("opened", `${who}, was shown version ${String(one.revision)} as it never stood`);
      if (one.revision < knownBefore(one.sentAt)) wrong("opened", `${who}, was shown version ${String(one.revision)} after a newer one had been told`);
    }
  }

  // Each connection that is ended can fail the one request it was working for, and nothing else may.
  const failed = saves.filter(({ status }) => status >= 500);
  if (failed.length > ended) {
    const answers = failed.map(({ status, code }) => `${String(status)} ${code ?? "without a code"}`);
    const each = [...new Set(answers)].sort().map((answer) => `${String(answers.filter((one) => one === answer).length)} times ${answer}`).join(", ");
    found.push({ rule: "answers", planId: "", says: `${String(failed.length)} saves failed on the server (${each}), and only ${String(ended)} connections were ended` });
  }
  return found;
}

/** Whether one worked-out id was sent by askers who are shown different things: whose the stored one was, the server does not say. */
function candidatesDiffer(sent: readonly SentSave[], saveId: string): boolean {
  return new Set(sent.filter((save) => save.saveId === saveId).map(({ asker }) => asText(asker))).size > 1;
}
