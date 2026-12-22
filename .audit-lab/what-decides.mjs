// The counts a change to the planner is decided by, read from a run of the generated sessions and said in one line: the
// put-backs stored, those a save took away though its person had not read them, the tables written over by a put-back
// nothing else was done to, those written over by a step that came to put back a table standing there already, the tables
// stored twice, the last acts no save stored (those given up to a put-back's mark apart, the put-backs that left the
// table as a colleague had it apart from the rest, and the removals given up to a change made since apart too), the work on a put-back that gave way because its save went unheard,
// the same given way to a live change of a table then taken away, the tables only one person touched that ended wrong, and
// the changes an older act made, and how many sessions met each of the four orders told by their moments (each with how many
// of those ended losing a table or work), and how many sessions got at least half the steps of each order and how many all but
// its last (so that a count of none can be told from a near miss). The line goes into the results table, so that the planners run side by side can
// be read there.
//   node what-decides.mjs <a run's output>
import fs from "node:fs";
const file = process.argv[2];
const text = file !== undefined && fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
const lines = text.split("\n").filter((line) => line.includes("{\"variant\"")).map((line) => line.slice(line.indexOf("{\"variant\"")));
const tally = (counts) => Object.entries(counts ?? {}).map(([kind, count]) => `${kind === "" ? "untagged" : kind} ${String(count)}`).join(", ") || "none";
const orders = (met, losing) => Object.entries(met ?? {}).map(([name, count]) => `${name} ${String(count)} (${String(losing?.[name] ?? "not counted")} losing)`).join(", ") || "none counted by this judge";
const reached = (counts) => Object.entries(counts ?? {}).map(([name, count]) => `${name} ${String(count.halfway)} / ${String(count.allButTheLast)}`).join(", ") || "not counted by this judge";
const sum = (counts) => Object.values(counts ?? {}).reduce((total, count) => total + count, 0);
if (lines.length === 0) console.log("no summary line: the sessions did not finish");
for (const line of lines) {
  let read;
  try { read = JSON.parse(line); } catch { console.log("a summary line that cannot be read"); continue; }
  if (read.keptSessions !== undefined) {
    console.log(`${read.variant}: ${String(read.keptSessions)} sessions of the kept-work order, ${String(read.failures)} failing; orders met ${orders(read.ordersMet, undefined)}; orders reached, at least half the steps / all but the last ${reached(read.ordersReached)}; sessions taking away an unread put-back ${String(read.sessionsTakingAwayAPutBack)}; written over by a bare put-back ${String(read.sessionsWrittenOverByABarePutBack)}; written over by a step onto a standing table ${String(read.sessionsWrittenOverByAStep)}; ever storing a table twice ${String(read.sessionsStoringATableTwice)}`);
    continue;
  }
  if (read.sessions === undefined) continue;
  console.log([
    `${read.variant}: ${String(read.sessions)} sessions`,
    `put-backs stored ${String(sum(read.putBacksByKind))} (${tally(read.putBacksByKind)})`,
    `put-backs taken away unread ${String(sum(read.putBacksTakenByTag))} (${tally(read.putBacksTakenByTag)}), in sessions ${String(read.sessionsTakingAwayAPutBack.count)} and ${String(read.sessionsTakingAwayAnUnseenPutBack.count)} by the two tags`,
    `written over by a bare put-back ${String(sum(read.writtenOverByABarePutBack))}, in ${String(read.sessionsWrittenOverByABarePutBack.count)} sessions`,
    `written over by a step onto a standing table ${String(sum(read.writtenOverByAStep))}, in ${String(read.sessionsWrittenOverByAStep.count)} sessions`,
    `a table stored twice in ${String(read.sessionsStoringATableTwice.count)} sessions, at the end of ${String(read.sessionsEndingWithATableTwice.count)}`,
    `last acts no save stored in ${String(read.sessionsWithAnActNeverSaved.count)} sessions, ${String(read.sessionsWithAnActNeverSavedNorGivenUpToAMark)} without those given up to a mark, ${String(read.sessionsWithAnActNeverSavedNorGivenWay)} without the put-backs that left the table as it stood either, ${String(read.sessionsWithAnActNeverSavedNorGivenUpNorGivenWay ?? "(not counted by this judge)")} without the removals given up to a change since too (${tally(read.neverSavedByKind)})`,
    `work on a put-back given way after an unheard save ${String(sum(read.workGivenWayByTag))}, in ${String(read.sessionsWhereWorkGaveWay.count)} sessions (${tally(read.workGivenWayByTag)})`,
    `work on a put-back given way to a live change of a table then taken away ${String(read.tablesWhereWorkWentLive)}, in ${String(read.sessionsWhereWorkWentLive.count)} sessions`,
    `work a put-back came back with gone and never stored in ${String(read.sessionsLosingWorkAPutBackCameWith?.count ?? "(not counted by this judge)")} sessions (${tally(read.workAPutBackCameWithGone)})`,
    `tables ending as neither of the two left them in ${String(read.sessionsEndingAsNobodyLeftIt?.count)} sessions (${tally(read.nobodysByKind)})`,
    `a table only one person touched ending wrong in ${String(read.sessionsFailingOwnTables.count)} sessions (${tally(read.ownByKind)})`,
    `older acts saved (${tally(read.olderActsByTag)})`,
    `unexplained (${tally(read.unexplainedByKind)})`,
    `orders met ${orders(read.ordersMet, read.ordersMetLosing)}`,
    `orders reached, at least half the steps / all but the last ${reached(read.ordersReached)}`,
    `unsettled ${String(read.unsettled)}`,
  ].join("; "));
}
