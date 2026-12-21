// ---------------------------------------------------------------------------
// What each person did, and whether this head loses what master keeps.
//
// The search plays one string of moves on two worlds, the head under test and
// master at the merge base, and brings both to rest. This file holds the part
// of that which is plain data: the record of each person's acts, the settle
// policy as a loop over a host the rig supplies, and the verdict that sets the
// two worlds' endings side by side. Nothing here touches the planner.
//
// A table is told by its name; its work is a string (its spot and its
// centrepiece); a table taken away has the value null. An act is what a
// person's own move left on their own screen, read just after it.
// ---------------------------------------------------------------------------

export type TableName = string;
export type WorkValue = string;

/** What a person's own move left on a table on their own screen: its value, or null when it left none. */
export interface Act {
  readonly person: string;
  readonly table: TableName;
  readonly value: WorkValue | null;
  /** The index of the move, counted the same in both worlds, so that two acts can be told apart by order. */
  readonly index: number;
  /** The revision the person's page held when it acted. */
  readonly heldRevision: number;
  /** The index of the move that sent the first save carrying the act; null while none has. */
  readonly sentAt: number | null;
}

/** A copy of the layout a page was delivered: by a read, or as the answer to its own save. */
export interface Delivery {
  readonly person: string;
  readonly revision: number;
  readonly index: number;
  readonly kind: "read" | "answer";
}

/** The rows the server stored at a revision, by the table each belongs to (a table stored twice has two). */
export interface StoredRevision {
  readonly revision: number;
  readonly tables: Readonly<Record<TableName, readonly WorkValue[]>>;
}

/** How a page stands once the world has been brought to rest. */
export interface PageEnding {
  readonly person: string;
  readonly dirty: boolean;
  readonly asked: boolean;
  readonly heldRevision: number;
  readonly storedRevision: number;
}

/** Everything one world says of a string once it has settled. */
export interface WorldRecord {
  /** The rows the server holds at the end, by table: none (taken away), one, or more than one (stored twice). */
  readonly endings: Readonly<Record<TableName, readonly WorkValue[]>>;
  readonly acts: readonly Act[];
  readonly deliveries: readonly Delivery[];
  /** Every stored revision, in order, the layout as it opened first. */
  readonly stored: readonly StoredRevision[];
  /** What each table was when the layout opened (a table placed later has none). */
  readonly originals: Readonly<Record<TableName, WorkValue>>;
  readonly pages: readonly PageEnding[];
}

/** What a head is held to by itself, with no master beside it. */
export interface HeadChecks {
  /** Saves that named a row twice, by its id and its identity. */
  readonly namedTwice: number;
  /** Stored rows that belong to no table anyone placed. */
  readonly strays: number;
  /** Errors the stand-in did not plan, each as a line. */
  readonly unplanned: readonly string[];
}

export const NO_CHECKS: HeadChecks = { namedTwice: 0, strays: 0, unplanned: [] };

export type LossClass = "stored-twice" | "nobodys" | "older-than-master" | "unsettled";

export interface Loss {
  readonly class: LossClass;
  readonly table: TableName | null;
  readonly person: string | null;
  readonly head: string;
  readonly master: string;
  readonly why: string;
}

export interface GaveWay {
  readonly table: TableName;
  readonly person: string;
  /** The revision that stored the colleague's change. */
  readonly changeRevision: number;
  readonly why: string;
}

export interface Verdict {
  /** What this head loses that master keeps. */
  readonly losses: readonly Loss[];
  /** A removal master keeps that this head gives way on, to a colleague's later change the remover had not been delivered. */
  readonly gaveWay: readonly GaveWay[];
  /** Tables both worlds keep as a person's act, the acts differing: the later save wins. Told, never counted. */
  readonly swapped: readonly TableName[];
  /** Tables where this head is better than master. */
  readonly headBetter: readonly TableName[];
  /** Tables both worlds end wrong in alike: older than this change. */
  readonly sharedOlder: readonly TableName[];
  /** What the head is held to with no master beside it. */
  readonly absolute: readonly string[];
}

/** The record number of a table that is nobody's: no act of any person left it so. */
export const NOBODYS = -1;

/** How a table ends, in words. */
export function describeEnding(rows: readonly WorkValue[]): string {
  if (rows.length === 0) return "gone";
  if (rows.length === 1) return `one ${rows[0] ?? ""}`;
  return `${String(rows.length)} rows ${[...rows].sort().join(" + ")}`;
}

function sameEnding(one: readonly WorkValue[], other: readonly WorkValue[]): boolean {
  return one.length === other.length && one.every((value, index) => value === other[index]);
}

/**
 * Where a table's ending stands in the record of its acts: the index of the latest act whose outcome is the ending;
 * 0 when nobody acted on it and it is as it opened; `NOBODYS` when it is some other way. A table stored twice has no record.
 */
export function recordOf(world: WorldRecord, table: TableName): number {
  const rows = world.endings[table] ?? [];
  if (rows.length > 1) return NOBODYS;
  const ending = rows.length === 0 ? null : rows[0] ?? null;
  const acts = world.acts.filter((act) => act.table === table);
  const matching = acts.filter((act) => act.value === ending);
  if (matching.length > 0) return Math.max(...matching.map((act) => act.index));
  if (acts.length === 0 && ending !== null && ending === world.originals[table]) return 0;
  return NOBODYS;
}

/** The rows a table had at a revision, as the latest stored revision at or before it says. */
function rowsAt(world: WorldRecord, table: TableName, revision: number): readonly WorkValue[] | null {
  let found: readonly WorkValue[] | null = null;
  for (const stored of world.stored) {
    if (stored.revision > revision) break;
    found = stored.tables[table] ?? [];
  }
  return found;
}

export interface Excuse {
  readonly excused: boolean;
  readonly why: string;
  readonly changeRevision: number | null;
  readonly person: string | null;
}

function notExcused(why: string, person: string | null = null, changeRevision: number | null = null): Excuse {
  return { excused: false, why, changeRevision, person };
}

/**
 * Whether the head keeps a colleague's change where master keeps a removal, and the removal gives way. It does when the page
 * that removed the table had not been delivered a read, nor an answer to its own save, that held the colleague's real later
 * change by the time its removal was sent. A removal sent after the page was delivered the change is deliberate and takes
 * effect, and so is a removal of the table as the colleague left it.
 */
export function removalGaveWay(head: WorldRecord, master: WorldRecord, table: TableName): Excuse {
  const kept = head.endings[table] ?? [];
  const value = kept[0];
  if (kept.length !== 1 || value === undefined) return notExcused("the head does not keep one copy of the table");
  if ((master.endings[table] ?? []).length !== 0) return notExcused("master does not keep a removal of it");
  const index = recordOf(master, table);
  const removal = master.acts.find((act) => act.table === table && act.value === null && act.index === index);
  if (removal === undefined) return notExcused("no removal of a person's explains master's ending");
  const seen = rowsAt(head, table, removal.heldRevision);
  if (seen !== null && seen.length === 1 && seen[0] === value) return notExcused("the remover's page already held the table as it is kept", removal.person);
  const change = head.stored.find((stored) => stored.revision > removal.heldRevision && sameEnding(stored.tables[table] ?? [], [value]));
  if (change === undefined) return notExcused("no stored revision after the removal's page last read holds the table as it is kept", removal.person);
  const sentAt = removal.sentAt ?? removal.index;
  const delivered = head.deliveries.find((one) => one.person === removal.person && one.revision >= change.revision && one.index <= sentAt);
  if (delivered !== undefined) {
    return notExcused(`the page was delivered revision ${String(delivered.revision)} by a ${delivered.kind} before it sent the removal`, removal.person, change.revision);
  }
  return { excused: true, why: "the page had not been delivered the colleague's change when it sent the removal", changeRevision: change.revision, person: removal.person };
}

function unsettled(page: PageEnding): boolean {
  return page.dirty || page.asked || page.heldRevision !== page.storedRevision;
}

function tablesOf(...worlds: readonly WorldRecord[]): TableName[] {
  const names = new Set<TableName>();
  for (const world of worlds) {
    for (const name of Object.keys(world.endings)) names.add(name);
    for (const name of Object.keys(world.originals)) names.add(name);
    for (const act of world.acts) names.add(act.table);
  }
  return [...names].sort();
}

/** Sets the two worlds' endings side by side and says what this head loses that master keeps, and what is only told. */
export function judge(head: WorldRecord, master: WorldRecord, checks: HeadChecks = NO_CHECKS): Verdict {
  const losses: Loss[] = [];
  const gaveWay: GaveWay[] = [];
  const swapped: TableName[] = [];
  const headBetter: TableName[] = [];
  const sharedOlder: TableName[] = [];
  for (const table of tablesOf(head, master)) {
    const headRows = head.endings[table] ?? [];
    const masterRows = master.endings[table] ?? [];
    const lost = (cls: LossClass, why: string): void => {
      losses.push({ class: cls, table, person: null, head: describeEnding(headRows), master: describeEnding(masterRows), why });
    };
    if (headRows.length > 1 && masterRows.length > 1) {
      sharedOlder.push(table);
    } else if (headRows.length > 1) {
      lost("stored-twice", "the head stores the table twice and master at most once");
    } else if (masterRows.length > 1) {
      headBetter.push(table);
    } else {
      const headRecord = recordOf(head, table);
      const masterRecord = recordOf(master, table);
      if (headRecord === NOBODYS && masterRecord === NOBODYS) {
        sharedOlder.push(table);
      } else if (headRecord === NOBODYS) {
        lost("nobodys", "the head ends the table as no person's act left it, and master ends it as a person's act or as it opened");
      } else if (masterRecord === NOBODYS) {
        headBetter.push(table);
      } else if (!sameEnding(headRows, masterRows)) {
        const oneGone = headRows.length === 0 || masterRows.length === 0;
        if (!oneGone || headRecord === masterRecord) {
          swapped.push(table);
        } else if (headRecord > masterRecord) {
          headBetter.push(table);
        } else {
          const excuse = removalGaveWay(head, master, table);
          if (excuse.excused && excuse.person !== null && excuse.changeRevision !== null) {
            gaveWay.push({ table, person: excuse.person, changeRevision: excuse.changeRevision, why: excuse.why });
          } else {
            lost("older-than-master", `the head ends on an act older than the one master ends on: ${excuse.why}`);
          }
        }
      }
    }
  }
  for (const page of head.pages) {
    if (!unsettled(page)) continue;
    const beside = master.pages.find((one) => one.person === page.person);
    if (beside === undefined || !unsettled(beside)) {
      losses.push({
        class: "unsettled", table: null, person: page.person, head: pageWords(page), master: beside === undefined ? "no page" : pageWords(beside),
        why: "the head's page does not come to rest where master's does",
      });
    }
  }
  const absolute: string[] = [];
  if (checks.namedTwice > 0) absolute.push(`a save named a row twice (${String(checks.namedTwice)})`);
  if (checks.strays > 0) absolute.push(`a stray row (${String(checks.strays)})`);
  for (const page of head.pages) if (unsettled(page)) absolute.push(`page ${page.person} unsettled`);
  for (const line of checks.unplanned) absolute.push(`an error the stand-in did not plan: ${line}`);
  return { losses, gaveWay, swapped, headBetter, sharedOlder, absolute };
}

function pageWords(page: PageEnding): string {
  const words = [page.dirty ? "dirty" : "", page.asked ? "asked" : "", page.heldRevision === page.storedRevision ? "" : `held ${String(page.heldRevision)} of ${String(page.storedRevision)}`];
  const told = words.filter((word) => word.length > 0).join(", ");
  return told.length > 0 ? told : "settled";
}

// --- the record of acts ---------------------------------------------------------------------------------------------

/** What a person's screen shows of each table: every value it shows (a table shown twice shows two). */
export type Screen = ReadonlyMap<TableName, readonly WorkValue[]>;

/** One table's values on a screen as a single value: none is null, one is itself, more than one is told as such. */
export function screenValue(values: readonly WorkValue[] | undefined): WorkValue | null {
  if (values === undefined || values.length === 0) return null;
  if (values.length === 1) return values[0] ?? null;
  return `twice ${[...values].sort().join(" + ")}`;
}

/**
 * A person's acts, as their own screen shows them: a move is an act on each table whose value changed between the screen
 * before and the screen after. Keep mine is an act on every table of the screen, Show their version gives up the acts not yet
 * stored, and a reload or a colleague's copy adopted are no acts.
 */
export class ActsRecord {
  readonly #acts: Act[] = [];

  /** The person's own move changed what their screen shows. */
  moved(person: string, before: Screen, after: Screen, index: number, heldRevision: number): void {
    const names = new Set([...before.keys(), ...after.keys()]);
    for (const table of [...names].sort()) {
      const was = screenValue(before.get(table));
      const now = screenValue(after.get(table));
      if (was !== now) this.#acts.push({ person, table, value: now, index, heldRevision, sentAt: null });
    }
  }

  /** Keep mine: the person's whole screen goes to the layout, an act on every table it shows. */
  keptMine(person: string, screen: Screen, index: number, heldRevision: number): void {
    for (const table of [...screen.keys()].sort()) {
      this.#acts.push({ person, table, value: screenValue(screen.get(table)), index, heldRevision, sentAt: null });
    }
  }

  /** Show their version: the person gives up the acts that no save has stored. */
  gaveUp(person: string, isStored: (act: Act) => boolean): void {
    const kept = this.#acts.filter((act) => act.person !== person || isStored(act));
    this.#acts.length = 0;
    this.#acts.push(...kept);
  }

  /** A save of the person's went out: it carries every act of theirs that no save carried yet. */
  sent(person: string, index: number): void {
    this.#acts.forEach((act, at) => {
      if (act.person === person && act.sentAt === null) this.#acts[at] = { ...act, sentAt: index };
    });
  }

  list(): readonly Act[] {
    return [...this.#acts];
  }
}

// --- the settle policy ----------------------------------------------------------------------------------------------

/** What the rig offers the settle policy: each call acts on every page or request of its kind and says how many it moved. */
export interface SettleHost {
  /** Answers every held request, the oldest first or the newest first. */
  releaseRequests(order: "oldest-first" | "newest-first"): number;
  /** Brings every dropped link back up. */
  bringLinksUp(): number;
  /** Serves every held live read as the server is now. */
  releaseReads(): number;
  /** The people whose pages are asking which version to keep. */
  askedPages(): readonly string[];
  /** The person answers the question: keeps their version, or shows the colleague's. */
  answer(person: string, choice: "keep-mine" | "show-theirs"): void;
  /** The people whose pages hold work that no save carries and that have nothing out. */
  dirtyIdlePages(): readonly string[];
  /** The person's page sends its save. */
  send(person: string): void;
}

export const MAX_SETTLE_ROUNDS = 40;

export interface SettleResult {
  readonly rounds: number;
  /** False when the last round still moved something. */
  readonly rested: boolean;
}

/**
 * Brings a world to rest: first every held request is answered, every link comes back and every held read is served; then, up
 * to `MAX_SETTLE_ROUNDS` times, every asked page answers, every dirty page with nothing out sends, and every request is
 * answered and every read served, until a round moves nothing.
 */
export function settle(host: SettleHost, choice: "keep-mine" | "show-theirs", order: "oldest-first" | "newest-first" = "oldest-first"): SettleResult {
  host.releaseRequests(order);
  host.bringLinksUp();
  host.releaseReads();
  for (let round = 1; round <= MAX_SETTLE_ROUNDS; round += 1) {
    let moved = 0;
    for (const person of host.askedPages()) {
      host.answer(person, choice);
      moved += 1;
    }
    for (const person of host.dirtyIdlePages()) {
      host.send(person);
      moved += 1;
    }
    moved += host.releaseRequests(order);
    moved += host.bringLinksUp();
    moved += host.releaseReads();
    if (moved === 0) return { rounds: round, rested: true };
  }
  return { rounds: MAX_SETTLE_ROUNDS, rested: false };
}
