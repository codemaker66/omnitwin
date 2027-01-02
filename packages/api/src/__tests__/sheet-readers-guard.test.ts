import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// Who reads an approved sheet, and whether what they show follows a line that
// the venue changed on it since (services/change-sheet-line.ts).
//
// A change is a record of its own and nothing of the plan is written, so
// whatever is read from the frozen sheet, from the layout frozen for a phase or
// from a pack made of them has the approved numbers until the changes are laid
// over it (sheetAsServed, layChangesOver). This reads the production code as
// TypeScript and holds that every place that reads one is on a list below: it
// follows the changes, or it is said why it does not. A new one is on neither
// until somebody puts it there, and has thought of the changed lines.
//
// What the ones that follow show is proved in sheet-line-changes-postgres,
// hallkeeper-day-postgres and changeover; what a page says over a pack, in the
// web's own suites.
// ---------------------------------------------------------------------------

const SRC = resolve(import.meta.dirname, "..");

/** Functions that hand out an approved sheet or make one of its record. */
const HANDS_ONE_OUT = new Set(["assembleSheetDataV2", "approvedSheet", "getLatestSnapshot", "getLatestApprovedSnapshot", "parseHallkeeperSnapshotPayload", "resolveApprovedSnapshotPayload"]);
/** Tables whose `payload` is a frozen sheet or layout. */
const FROZEN = new Set(["configurationSheetSnapshots", "canonicalLayoutSnapshots", "phaseLayoutSnapshots"]);
/** Tables of a handoff pack's rows, which are made from the frozen sheet. */
const PACKED = new Set(["opsTasks", "pickListItems"]);
/** What lays the changes over a sheet, or tells a copy of it by them. `sheetFor` is the sheet's own route's, over sheetAsServed. */
const LAYS_THEM_OVER = new Set(["sheetAsServed", "layChangesOver", "sheetFor", "linesOnCopy"]);

/** What shows the numbers and notes that hold, and to whom. */
const FOLLOWS: Readonly<Record<string, string>> = {
  "routes/hallkeeper-sheet.ts | GET /:configId/v2": "the sheet's page, and what is printed from it",
  "routes/hallkeeper-sheet.ts | GET /:configId/sheet": "the sheet on paper",
  "routes/hallkeeper-sheet.ts | GET /:configId/summary": "the Day Board's card, and how many lines were changed for a page that shows a pack",
  "routes/hallkeeper-sheet.ts | GET /changeover": "what moves between two layouts of a room",
  "routes/hallkeeper-sheet.ts | POST /:configId/line-changes": "the sheet in the answer to a change",
  "services/hallkeeper-day-data.ts | readSheet": "the day's print: its cover and each sheet in it",
  "services/sheet-paper-check.ts | resolveSheetPaperCheck": "whether a printed copy is still the sheet, by the mark of its lines",
};

/** What does not follow, and why that is right or who says so beside it. */
const DOES_NOT: Readonly<Record<string, string>> = {
  // The changes' own service: it reads what was approved, to compare with it.
  "services/change-sheet-line.ts | changeSheetLine": "reads the approved line that a change is made to",
  "services/change-sheet-line.ts | wasItsNote": "reads the approved note that a change is made to",
  "services/sheet-line-changes.ts | approvedSheet": "hands out the approved sheet for the two above and below",
  "services/sheet-line-changes.ts | changesInForce": "reads the approved notes that the changes are told by",
  "services/sheet-line-changes.ts | changesOnOtherPlans": "reads the approved lines of the other plans, to tell which differ",
  // What assembles, makes or keeps a sheet, before the changes are laid over it.
  "services/hallkeeper-sheet-v2-data.ts | assembleSheetDataV2": "gives the sheet and its changes apart, to those that lay them over it",
  "services/hallkeeper-sheet-v2-data.ts | loadLatestApprovedSnapshot": "reads it for the assembly",
  "services/hallkeeper-sheet-v2-data.ts | parseStoredSnapshotPayload": "reads it for the assembly",
  "services/sheet-snapshot.ts | createSnapshot": "makes a version of the plan as it is drawn: no version ever holds a change",
  "services/sheet-snapshot.ts | approveSnapshot": "stamps a version as approved",
  "services/sheet-snapshot.ts | getLatestSnapshot": "hands a version out to the review and the evidence",
  "services/sheet-snapshot.ts | getLatestApprovedSnapshot": "hands a version out to the review and the evidence",
  "services/sheet-snapshot.ts | hydrateSnapshotRow": "reads a version for those above",
  "services/sheet-snapshot.ts | pruneSnapshotsForConfig": "which old drafts of a closed layout may go",
  // The review is of the plan as it was handed in.
  "routes/configuration-reviews.ts | executeTransition": "asks whether a newer version was handed in",
  "routes/configuration-reviews.ts | POST /:configId/review/approve": "the version that is approved",
  "routes/configuration-reviews.ts | POST /:configId/review/reject": "the version that is sent back",
  "routes/configuration-reviews.ts | POST /:configId/review/request-changes": "the version that is sent back",
  "routes/configuration-reviews.ts | GET /:configId/snapshot/latest": "the version on the Reviews page, as it was handed in",
  "routes/configuration-reviews.ts | GET /:configId/review/gangways": "the tight places of the version that was handed in; it reads no line of the sheet",
  "services/gangway-decisions.ts | decideGangways": "the tight places of the version that they are decided on; it reads no line of the sheet",
  "services/gangway-decisions.ts | earlierTightGangways": "the tight places of the last version that came with a list of them; it reads no line of the sheet",
  "services/evidence-runtime.ts | generateEvidencePackFromConfiguration": "evidence about a version by its hash; its count of lines and guests is of the plan",
  "services/plan-send.ts | keptSend": "which version a plan's file came from",
  // The six dietary counts are on no line of the sheet. A note that a line was given since is said to the office beside them (noteChangedOn).
  "services/plan-dietary-facts.ts | readPlanDietaryFacts": "how many guests need what, for a caterer's pass; no line has them",
  "services/supplier-pass-dietary.ts | readEventPlans": "how many guests need what on each plan of the event; no line has them",
  "services/event-numbers.ts | readEventNumbers": "how many guests a version was drawn for; no line has them",
  // A layout frozen for a phase of the event.
  "routes/events.ts | buildPhaseGraph": "the event's phases with the layouts frozen for them, as frozen",
  "routes/phase-layout-snapshots.ts | POST /:eventId/phases/:phaseId/layout-snapshots": "freezes a layout for a phase",
  "routes/room-layout-timeline.ts | GET /layout-timeline": "the drawn plans of a room, one after another: a plan is never changed",
  "services/inventory-reservation-source.ts | readSnapshots": "the stock pages count an event's pieces from the layouts frozen for its phases, so a line changed to thirteen still counts as twelve there",
  // A handoff pack is made from the plan as approved. The event's page, the pack's own and the sheet's Reset say so beside it (madeFromPlanWords).
  "services/ops-compiler.ts | compileOpsHandoffPackFromConfiguration": "makes the pack from the plan as approved",
  "services/ops-compiler.ts | latestApprovedSnapshots": "the versions that a pack is made from and compared with",
  "services/ops-compiler.ts | hydrateSnapshot": "reads a version for the pack",
  "services/ops-compiler.ts | sheetEvidenceOf": "what a standing pack was made from",
  "services/ops-compiler.ts | carryTaskProgress": "carries the floor's marks from one pack to the next",
  "services/ops-compiler.ts | getOpsHandoffPackBundle": "the pack, on the event's page, the sheet's Reset and its own page",
  "services/event-day-ops.ts | loadTaskWithEvent": "one task of the pack, on the event's page",
  "services/event-day-ops.ts | recordedStatusAnswer": "one task of the pack, on the event's page",
  "services/event-day-ops.ts | updateOpsTaskStatus": "marks one task of the pack",
  "services/event-day-ops.ts | updateOpsTaskStatusIfStillHeld": "marks one task of the pack",
  "routes/event-day-ops.ts | opsTaskAccessResponse": "whose task it is",
  "routes/event-day-ops.ts | validateIssueReferences": "whether the task of an issue is the event's",
  "services/event-mission-control.ts | startEventMission": "the event's live run copies the pack's tasks, below them on the same page",
  // What is taken out of a record, by whom it names or how old it is; a changed note is taken out of the changes by the same.
  "services/dietary-retention.ts | lapsedLayouts": "finds dietary notes that are past their time",
  "services/dietary-retention.ts | removeLapsed": "takes them out",
  "services/dietary-retention.ts | forgetNotesOnPasses": "takes the word of them off the passes that were made from the sheet",
  "services/people-erasure.ts | rewordLayouts": "takes a person out",
  "services/piece-note-retention.ts | sheetHasPieceNote": "finds notes on pieces that are past their time",
  "services/piece-note-retention.ts | removeLayoutPieceNotes": "takes them out",
};

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "test-support" || entry.name === "scripts" ? [] : sourceFiles(path);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

const nameOfCalled = (node: ts.Node): string | null => ts.isIdentifier(node) ? node.text : ts.isPropertyAccessExpression(node) ? node.name.text : null;
const isTableOf = (tables: ReadonlySet<string>, node: ts.Node | undefined): boolean => node !== undefined && tables.has(nameOfCalled(node) ?? "");

/** The route a node stands in, or the outermost function or constant that has a name. */
function placeOf(node: ts.Node): { readonly name: string; readonly body: ts.Node } {
  let named: { readonly name: string; readonly body: ts.Node } | null = null;
  for (let at: ts.Node = node; !ts.isSourceFile(at); at = at.parent) {
    if (ts.isCallExpression(at) && ts.isPropertyAccessExpression(at.expression) && /^(?:get|post|put|patch|delete)$/u.test(at.expression.name.text)) {
      const [path] = at.arguments;
      if (path !== undefined && ts.isStringLiteralLike(path) && path.text.startsWith("/")) return { name: `${at.expression.name.text.toUpperCase()} ${path.text}`, body: at };
    }
    if (ts.isFunctionDeclaration(at) && at.name !== undefined) named = { name: at.name.text, body: at };
    if (ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) && ts.isSourceFile(at.parent.parent.parent)) named = { name: at.name.text, body: at };
  }
  return named ?? { name: "(the file itself)", body: node.getSourceFile() };
}

/** Whether a node reads an approved sheet's pieces, or what was made of them. */
function readsOne(node: ts.Node): boolean {
  if (ts.isCallExpression(node) && HANDS_ONE_OUT.has(nameOfCalled(node.expression) ?? "")) return true;
  if (ts.isPropertyAccessExpression(node) && node.name.text === "payload" && isTableOf(FROZEN, node.expression)) return true;
  // So does "const { payload } = table".
  if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && isTableOf(FROZEN, node.initializer) && node.name.elements.some(({ name, propertyName }) => nameOfCalled(propertyName ?? name) === "payload")) return true;
  // Its hash vouches for its numbers as they were approved.
  if (ts.isPropertyAccessExpression(node) && node.name.text === "sourceHash" && isTableOf(FROZEN, node.expression)) return true;
  // select().from(table) has the payload with the rest; a pack's rows are its numbers whatever is asked of them.
  if (!ts.isCallExpression(node) || nameOfCalled(node.expression) !== "from") return false;
  if (isTableOf(PACKED, node.arguments[0])) return true;
  const selected = ts.isPropertyAccessExpression(node.expression) ? node.expression.expression : undefined;
  return isTableOf(FROZEN, node.arguments[0]) && selected !== undefined && ts.isCallExpression(selected) && nameOfCalled(selected.expression) === "select" && selected.arguments.length === 0;
}

function uses(body: ts.Node, names: ReadonlySet<string>): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && names.has(nameOfCalled(node.expression) ?? "")) found = true;
    ts.forEachChild(node, visit);
  };
  visit(body);
  return found;
}

/** Each place that reads one, and whether it lays the changes over what it read. */
const readers = new Map(sourceFiles(SRC).flatMap((path) => {
  const text = readFileSync(path, "utf8");
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: [string, boolean][] = [];
  const visit = (node: ts.Node): void => {
    if (readsOne(node)) {
      const place = placeOf(node);
      found.push([`${relative(SRC, path).replaceAll("\\", "/")} | ${place.name}`, uses(place.body, LAYS_THEM_OVER)]);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}));

describe("whoever reads an approved sheet", () => {
  it("is on one of the two lists: it follows the lines changed since, or it is said why it does not", () => {
    const listed = [...Object.keys(FOLLOWS), ...Object.keys(DOES_NOT)];
    expect(new Set(listed).size).toBe(listed.length);
    expect([...readers.keys()].sort()).toEqual(listed.sort());
  });

  it("and lays the changes over what it read where it is said to follow them, and nowhere else", () => {
    expect([...readers].filter(([, lays]) => lays).map(([name]) => name).sort()).toEqual(Object.keys(FOLLOWS).sort());
  });
});
