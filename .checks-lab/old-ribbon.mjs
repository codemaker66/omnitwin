// Before this change the When ribbon started with the planner, its fold closed: on a linked plan at a desk it read the
// room's Diary and asked for the Diary's live line. The stand-in answers the read with a Diary that holds nothing, and
// the line's refusal is taken off the list of things nobody was told about. With this change neither may be asked for
// while the fold is closed, so nothing is answered there and either one fails the run.
import { GRAND_HALL, SALOON, VENUE } from "./frames-lib.mjs";
const { FakeApi } = await import("./planner-lib.mjs");

export function letTheOldRibbonRead(session) {
  const usual = FakeApi.prototype.answer;
  FakeApi.prototype.answer = function answer(route) {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== "GET" || url.pathname !== "/calendar") return usual.call(this, route);
    this.log.push({ at: Date.now() - this.startedAt, method: "GET", path: url.pathname, status: 200 });
    return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: { data: {
      venueId: VENUE.id, range: { from: url.searchParams.get("from"), to: url.searchParams.get("to") },
      rooms: [{ id: GRAND_HALL.id, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON.id, name: "Saloon", slug: "saloon", sortOrder: 1 }],
      entries: [], conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
      turnaroundRules: [{ spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true }],
    } } }).catch(() => undefined);
  };
  const diaryLine = (what) => what.method === "SOCKET" && what.path.endsWith("/ws/diary");
  const open = session.open.bind(session);
  session.open = (options, work) => open(options, (shot) => {
    const { api } = shot;
    const refuse = api.refuse.bind(api);
    api.unknown = api.unknown.filter((one) => !diaryLine(one));
    api.refuse = (what) => { if (!diaryLine(what)) refuse(what); };
    return work(shot);
  });
}
