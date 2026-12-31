import { recordNamed } from "../core/records/names.js";
import { alike, check, counted, isRecord, isTexts, type Looking } from "./evidence.js";
import type { Check, Notice, Report } from "./surface.js";

// ---------------------------------------------------------------------------
// The seventeen checks of the interface, section 13.1, and two that came after
// them: what Studio's side has to hold, whatever its code looks like. The
// report says what reached the bridge. `seen` is what only Studio's own test
// can know: what is on screen.
// ---------------------------------------------------------------------------

const family = (name: string): string => name.split("/")[0] ?? name;
const changing = (report: Report): readonly string[] => report.calls.filter(({ call }) => call === "write" || call === "remove").map(({ name }) => name).filter((name) => recordNamed(name)?.area !== "tab");
const refusals = (report: Report, reason: string): number => report.calls.filter(({ refused }) => refused === reason).length;
const readOnlyFor = (report: Report): string | null => report.status?.readOnly?.reason ?? null;

// --- Opening ---------------------------------------------------------------

const gate = check((looking) => {
  const { outcome, entryBeforeOpen, rawStorage } = looking.report;
  if (!looking.must(outcome !== null, "open has not answered yet")) return;
  looking.must(!entryBeforeOpen, `a call for a plan's record came before open had answered: ${counted(rawStorage.map(({ key }) => key))}`);
  const when = looking.one("entryImported", ["before", "after", "never"], "when entry.js was imported, for this outcome");
  if (when === null || outcome === null) return;
  looking.must(when !== "before", "entry.js was imported before open had answered");
  if (!outcome.hasPlan) looking.must(when !== "after", `entry.js was imported for "${outcome.kind}", which starts nothing of Studio`);
  else if (outcome.kind !== "refused") looking.must(when !== "never", `entry.js was never imported for "${outcome.kind}", which starts Studio`);
});

const store = check((looking) => {
  const { rawStorage, ref } = looking.report;
  looking.must(rawStorage.length === 0, `${String(rawStorage.length)} calls on the browser's own storage: ${counted(rawStorage.map(({ key, call }) => `${call} ${key}`))}`);
  if (!looking.must(ref !== null, "nothing was opened")) return;
  const links = looking.list("links", "every link Studio built in this session, whole", "not empty");
  const dropped = (links ?? []).filter((link) => new URL(link, "https://venue.example/studio/").searchParams.get("plan") !== ref);
  looking.must(dropped.length === 0, `${String(dropped.length)} of ${String(links?.length ?? 0)} links drop the plan's reference`);
});

const SAMPLE_ROOMS = ["seedHall", "initialTables"];
/** The desk may offer a sample day on a plan that can be changed. Nothing of it is written before somebody has asked for one. */
const SAMPLE_DAYS = "eventSamples.js";
const sample = check((looking) => {
  const { report } = looking;
  if (!looking.must(report.outcome !== null, "open has not answered yet")) return;
  // The store refuses both: a sample is a room at counter 1.
  looking.must(refusals(report, "room-not-placed") === 0, "a room was written at counter 1, or where the bridge had placed none");
  looking.must(!changing(report).includes("seed") && !report.records.some(({ name, same }) => name === "seed" && !same), "the mark of a placed room was touched");
  const reached = looking.list("reached", `which of ${[...SAMPLE_ROOMS, SAMPLE_DAYS].join(", ")} was called or read`, "may be empty") ?? [];
  const mayOffer = report.outcome?.hasPlan === true && readOnlyFor(report) === null;
  const wrong = reached.filter((one) => one !== SAMPLE_DAYS || !mayOffer);
  looking.must(wrong.length === 0, `a sample was reached: ${counted(wrong)}`);
  if (mayOffer && reached.includes(SAMPLE_DAYS)) looking.must(!changing(report).includes("event"), "a sample day was offered, and the event was written: take the report before anybody asks for one");
  if (report.outcome?.kind === "plan") return;
  const miniature = looking.list("miniature", "the ids of what the miniature draws", "may be empty");
  looking.must((miniature ?? []).length === 0, `the miniature draws ${String(miniature?.length ?? 0)} pieces for "${report.outcome?.kind ?? ""}"`);
});

interface Pose { readonly id: string; readonly x: number; readonly z: number; readonly angle: number }
const isPose = (value: unknown): value is Pose => isRecord(value) && typeof value["id"] === "string" && ["x", "z", "angle"].every((name) => Number.isFinite(value[name]));
const isPoses = (value: unknown): value is readonly Pose[] => Array.isArray(value) && value.every(isPose);
const MILLIMETRE = 0.001;
/** How far one turn is from another, whole turns left out. */
const between = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** Each view draws every piece where the room's record has it now. */
function drawnAsStored(looking: Looking): void {
  const { report } = looking;
  const views = isRecord(looking.seenOf("poses")) ? Object.keys(looking.seenOf("poses") as object) : [];
  const poses = looking.under("poses", [...new Set(["room", ...views])], "where each piece is drawn, as { id, x, z, angle } in the room's metres and radians", isPoses);
  for (const [view, drawn] of poses ?? []) {
    const drawnAt = new Map(drawn.map((pose) => [pose.id, pose]));
    // A stack's members stand on their base, and how far each leans out is for Studio to draw.
    const standing = report.pieces.filter(({ base }) => base === null);
    const missing = standing.filter(({ id }) => !drawnAt.has(id));
    const moved = standing.filter(({ id, positionX, positionZ, rotationY }) => {
      const pose = drawnAt.get(id);
      return pose !== undefined && (Math.hypot(pose.x - positionX, pose.z - positionZ) > MILLIMETRE || between(pose.angle, rotationY) > MILLIMETRE);
    });
    looking.must(missing.length === 0, `${view}: ${String(missing.length)} of ${String(standing.length)} pieces are not drawn`);
    looking.must(moved.length === 0, `${view}: ${String(moved.length)} of ${String(standing.length)} pieces are drawn somewhere else than they are stored`);
  }
}

const stored = check((looking) => {
  const { report } = looking;
  if (!looking.open()) return;
  looking.must(changing(report).length === 0, `opening wrote ${counted(changing(report))}`);
  const other = report.records.filter(({ same }) => !same).map(({ name }) => name);
  looking.must(other.length === 0, `not the text it was: ${counted(other)}`);
  drawnAsStored(looking);
});

const tabs = check((looking) => {
  const { report } = looking;
  if (!looking.open() || !looking.must(report.changedElsewhere > 0, "no other tab has changed the plan, so nothing is shown by this")) return;
  // A tab that slept hears of it by the store's refusal, or by a look at the device. It tries nothing more before the other's work is on its screen.
  const late = refusals(report, "changed-in-another-tab");
  // What was refused came to nothing, whatever was written on the way to it.
  const written = late === 0 ? changing(report) : report.notices.flatMap(({ names }) => names);
  looking.must(written.length === 0, `drawing what another tab did wrote ${counted(written)}`);
  looking.must(late <= (report.changedUnheard > 0 ? 1 : 0), `${String(late)} changes were tried on a room that another tab had changed`);
  drawnAsStored(looking);
});

// --- One change, one notice ------------------------------------------------

/** A layout that takes another's place: what is off the floor goes to the enquiry, and a guest whose chair is gone is named nowhere. */
const LAYOUT = ["groups", "request", "people", "list", "cards"];

/** The interface's table 8.3: what a change commits, and what it commits besides when that has changed too. */
const CHANGES: Readonly<Record<string, { readonly always: readonly string[]; readonly besides?: readonly string[] }>> = {
  "copy a rigid set": { always: ["room", "groups"] },
  "group with an entrance move": { always: ["room", "groups"] },
  "chair change": { always: ["room"], besides: ["list", "cards", "people"] },
  "card save": { always: ["cards"], besides: ["room", "list", "people", "meal"] },
  "lay out": { always: ["room"], besides: LAYOUT },
  "replace draft": { always: ["room"], besides: LAYOUT },
  restore: { always: ["room"], besides: LAYOUT },
  // The day moves, and who and what is filed under it moves with it.
  "running order": { always: ["event"], besides: ["meal", "list", "cards", "people", "setups", "market"] },
  // An activity that has its key already is only looked up. One that gets it now is written in the same change.
  "bind a stall board": { always: ["market"], besides: ["event"] },
  "bind a set-ups book": { always: ["setups"], besides: ["event"] },
  "expiry sweep": { always: [], besides: ["event", "list", "cards", "people", "request", "market", "setups"] },
  "make rows": { always: ["room"] },
};
const CHANGE_NAMES = Object.keys(CHANGES);
const written = (notices: readonly Notice[]): string => `${String(notices.length)} notices${notices.length === 0 ? "" : `: ${notices.map(({ names }) => `[${names.join(", ")}]`).join(", ")}`}`;

const oneNotice = check((looking) => {
  const { report } = looking;
  if (!looking.open()) return;
  const change = looking.one("change", CHANGE_NAMES, "the change that was made");
  if (change === null) return;
  const { always = [], besides = [] } = CHANGES[change] ?? {};
  const names = (report.notices[0]?.names ?? []).map(family);
  const isOne = (all: readonly string[]): boolean => report.notices.length === 1 && all.every((name) => names.includes(name)) && names.every((name) => always.includes(name) || besides.includes(name));
  if (looking.seenOf("failed") === true) {
    // What the device will not keep, the bridge keeps in this tab, whole. What the store refuses is not made at all.
    const all = looking.list("whole", "the records that the same change names when nothing fails", "not empty");
    if (all === null || !looking.must(always.every((name) => all.includes(name)) && all.every((name) => always.includes(name) || besides.includes(name)), `"${change}" names ${[...always, ...besides].join(", ")}, and not ${counted(all)}`)) return;
    if (!looking.must(report.faultsMet > 0 || report.calls.some(({ refused }) => refused !== null), "nothing failed, so nothing was tried")) return;
    const other = report.records.filter(({ name, same }) => !same && all.includes(family(name))).map(({ name }) => name);
    const none = report.notices.length === 0 && other.length === 0;
    looking.must(none || isOne(all), `expected the whole change, as 1 notice naming ${all.join(", ")}, or none of it, got ${written(report.notices)}${other.length === 0 ? "" : `, and another text in ${counted(other)}`}`);
    return;
  }
  looking.must(isOne(always), `expected 1 notice naming ${always.length === 0 ? `one or more of ${besides.join(", ")}` : always.join(", ")}, got ${written(report.notices)}`);
});

// --- What is said ----------------------------------------------------------

/** Where work is kept, and what is only on the device, is the bridge's to say. */
const NOT_STUDIOS = /this (?:device|browser)|\b2D\b/giu;
const words = check((looking) => {
  const { said, status, outcome } = looking.report;
  if (!looking.must(outcome !== null, "open has not answered yet")) return;
  const shown = looking.list("status", "every line that Studio has on screen from the bridge", "not empty");
  const own = (shown ?? []).filter((line) => !said.includes(line));
  looking.must(own.length === 0, `${String(own.length)} of ${String(shown?.length ?? 0)} status lines are none of the bridge's`);
  if (status !== null && shown !== null) {
    const missing = [...(status.asks === null ? [status.words, ...(status.detail === null ? [] : [status.detail])] : [status.asks.words, ...status.asks.lines]), ...status.deviceOnly].filter((line) => !shown.includes(line));
    looking.must(missing.length === 0, `${String(missing.length)} lines of the status that stands now are not on screen`);
  }
  const page = looking.text("page", "all the text that is on the page");
  if (page === null) return;
  // The longest first: one line of the bridge's can be the beginning of another.
  const rest = [...said].sort((a, b) => b.length - a.length).reduce((text, line) => text.split(line).join("\n"), page);
  const found = rest.match(NOT_STUDIOS) ?? [];
  looking.must(found.length === 0, `Studio's own lines say ${counted(found.map((one) => `"${one}"`))}`);
});

/** Where Studio draws the button and the form of a send, what the bridge gives is all there is. */
interface SendShown { readonly answer: readonly string[]; readonly button: string | null; readonly form: readonly string[]; readonly name: string | null; readonly works: boolean; readonly asked?: readonly { readonly label: string; readonly text: string }[] }
const isTextOrNone = (value: unknown): value is string | null => value === null || typeof value === "string";
const isAsked = (value: unknown): value is NonNullable<SendShown["asked"]> => Array.isArray(value) && value.every((one: unknown) => isRecord(one) && typeof one["label"] === "string" && typeof one["text"] === "string");
const isSendShown = (value: unknown): value is SendShown => isRecord(value) && isTexts(value["answer"]) && isTextOrNone(value["button"]) && isTexts(value["form"]) && isTextOrNone(value["name"]) && typeof value["works"] === "boolean" && (value["asked"] === undefined || isAsked(value["asked"]));
const sendForm = check((looking) => {
  const { sending, isNameGiven, isAnswerGiven } = looking.report;
  if (!looking.open() || sending === null) return;
  const shown = looking.value("send", "what is on screen of a send, as { answer, button, form, name, works }: every text of the venue's answer, the button's words or null, every text in the form, what stands in its field or null, and whether a sign of something that works is shown; and, where a visitor is asked for something, asked: every field of theirs as { label, text }", isSendShown);
  if (shown === null) return;
  const { answer, button, form } = sending, { asked = [] } = shown;
  const told = answer === null ? [] : [answer.words, answer.note, answer.missing].filter((line) => line !== null);
  looking.must(told.every((line) => shown.answer.includes(line)), told.length === 1 ? "what the venue has answered is not on screen" : "what the venue has answered, or what it wrote, is not on screen whole");
  // One that is cut short has been spoken of already.
  looking.must(shown.answer.every((line) => told.some((whole) => whole.startsWith(line))), told.length === 0 ? "an answer of the venue's is on screen, and the bridge gives none" : "something else is on screen as the venue's answer");
  looking.must(shown.button === button, button === null ? "a button to send the plan is on screen, and the bridge gives none" : shown.button === null ? "the bridge gives a button to send the plan, and it is not on screen" : "the button does not say what the bridge gives");
  if (form === null) {
    looking.must(shown.form.length === 0 && shown.name === null && asked.length === 0 && !shown.works, "a form is on screen, and the bridge has none open");
    return;
  }
  const given = [form.title, ...form.lines, form.name?.label, form.name?.problem, ...(form.ask ?? []).flatMap(({ label, problem }) => [label, problem]), form.working, form.sendWords, form.putRight, form.closeWords, ...form.actions.map(({ label }) => label)].filter((line) => typeof line === "string");
  const missing = given.filter((line) => !shown.form.includes(line));
  looking.must(missing.length === 0, `${String(missing.length)} of ${String(given.length)} texts of the form are not on screen`);
  const own = shown.form.filter((line) => !given.includes(line));
  looking.must(own.length === 0, `${String(own.length)} of ${String(shown.form.length)} texts in the form are none that the bridge gives now`);
  if (form.name === null) looking.must(shown.name === null, "a field for the plan's name is on screen, and the bridge gives none");
  else looking.must(shown.name !== null && isNameGiven(shown.name), "the field does not hold the name that the bridge gives");
  if (form.ask === null) looking.must(asked.length === 0, `${String(asked.length)} fields for a visitor are on screen, and the bridge gives none`);
  else {
    looking.must(asked.map(({ label }) => label).join("\n") === form.ask.map(({ label }) => label).join("\n"), `${String(asked.length)} fields for a visitor are on screen, and the bridge gives ${String(form.ask.length)}, in its own order`);
    const other = asked.filter(({ label, text }) => !isAnswerGiven(label, text));
    looking.must(other.length === 0, `${String(other.length)} of those fields do not hold what was typed in them`);
  }
  looking.must(shown.works === (form.working !== null), form.working === null ? "a sign of something that works is shown, and nothing is under way" : "something is under way, and no sign of it is shown");
});

/** What anybody can change the plan with, while it can be changed and while it cannot. */
function controls(looking: Looking): void {
  const offered = looking.list("controls", "the write controls on offer now that the plan is view only", "may be empty");
  looking.must((offered ?? []).length === 0, `write controls on offer while the plan is view only: ${counted(offered ?? [])}`);
  const { triedWhileViewOnly } = looking.report;
  looking.must(triedWhileViewOnly === 0, `${String(triedWhileViewOnly)} changes were tried while the plan is view only`);
}
const viewOnly = check((looking) => {
  if (!looking.open() || !looking.must(readOnlyFor(looking.report) !== null, "the plan is not view only, so nothing is shown by this")) return;
  looking.list("controlsWhenOpen", "the write controls that the same page offers when the plan can be changed", "not empty");
  controls(looking);
});

const WAYS_TO_2D = ["links", "hash routes", "direct launches", "Reset demo"];
const noOther = check((looking) => {
  if (!looking.open()) return;
  const looked = looking.list("looked", `where a way into the 2D editor was looked for: ${WAYS_TO_2D.join(", ")}`, "not empty");
  const left = WAYS_TO_2D.filter((way) => looked !== null && !looked.includes(way));
  looking.must(left.length === 0, `not looked for: ${left.join(", ")}`);
  const found = looking.list("found", "the ways that were found", "may be empty");
  looking.must((found ?? []).length === 0, `still a way into the 2D editor: ${counted(found ?? [])}`);
  const editor = looking.yesOrNo("editorLoaded", "whether plan/index.html with a plan in its address loaded its editor");
  looking.must(editor !== true, "plan/index.html loads its editor for a bridged plan");
});

// --- Pieces ----------------------------------------------------------------

interface Offer { readonly members: "same" | "changed"; readonly offered: boolean }
const isOffer = (value: unknown): value is Offer => isRecord(value) && (value["members"] === "same" || value["members"] === "changed") && typeof value["offered"] === "boolean";
const stacks = check((looking) => {
  const { notices, expect } = looking.report;
  if (!looking.open()) return;
  const before = [...expect?.draw.stacks ?? []].sort((a, b) => b - a);
  if (!looking.must(before.length > 0, "the plan that was served has no stack") || !looking.must(notices.length > 0, "the stack was not replaced")) return;
  const short = notices.filter(({ room }) => room.stacks.join() !== before.join());
  looking.must(short.length === 0, `expected stacks of ${before.join(", ")} after each change, got ${short.map(({ room }) => room.stacks.join(", ") || "none").join("; ")}`);
  const offers = looking.rows("restores", `whether a restore was offered, as { members, offered }: once with every member the same and once after one had changed`, isOffer);
  if (offers === null) return;
  for (const members of ["same", "changed"] as const) if (!offers.some((offer) => offer.members === members)) looking.must(false, `wanted: a restore looked for with the members ${members}`);
  looking.must(!offers.some((offer) => offer.members === "same" && !offer.offered), "no restore is offered though every member is the one it was");
  looking.must(!offers.some((offer) => offer.members === "changed" && offer.offered), "a restore is offered over a stack whose members have changed");
});

const issues = check((looking) => {
  const { outcome, expect } = looking.report;
  if (!looking.must(outcome !== null && expect !== null, "open has not answered for a plan that says what is expected of it") || outcome === null || expect === null) return;
  looking.must(outcome.kind === expect.outcome, `expected the outcome "${expect.outcome}", got "${outcome.kind}"`);
  const name = ({ index, reason }: { readonly index: number; readonly reason: string }): string => `row ${String(index)} ${reason}`;
  const [wanted, got] = [expect.issues.map(name), outcome.issues.map(name)];
  looking.must(alike(wanted, got), `expected ${wanted.join(", ") || "no issue"}, got ${got.join(", ") || "none"}`);
  const outside = looking.yesOrNo("placedOutside", "whether Studio lets a person put a piece down past the walls it knows today");
  looking.must(outside !== true, "a piece can be put down past the walls");
  if (expect.outcome !== "refused") return;
  const editable = looking.yesOrNo("editable", "whether anything of the refused plan can be changed");
  looking.must(editable !== true, "a refused plan can be changed");
  const inspected = looking.list("inspected", "the ids of what the inspection drawing holds", "not empty");
  if (inspected !== null) looking.must(inspected.length === expect.draw.topLevel, `the inspection drawing holds ${String(inspected.length)} pieces, and ${String(expect.draw.topLevel)} can be drawn`);
});

const count = check((looking) => {
  const { notes, held, holdsWords } = looking.report;
  if (!looking.open() || !looking.must(held.length > 0, "the plan has no held note, so nothing is shown by this")) return;
  const warning = looking.text("warning", "what Studio says before a replacement that takes notes away");
  if (warning === null) return;
  const numbers = (warning.match(/\d+/gu) ?? []).map(Number);
  looking.must(numbers.includes(notes), `the warning does not say ${String(notes)}, held notes among them`);
  looking.must(!holdsWords(warning), "the warning shows words from a note or a label");
});

interface Drawing { readonly pieces: readonly string[]; readonly tables: readonly string[] }
const isDrawing = (value: unknown): value is Drawing => isRecord(value) && isTexts(value["pieces"]) && isTexts(value["tables"]);
const VIEWS = ["room", "miniature"];
const drawings = check((looking) => {
  const { pieces, expect } = looking.report;
  if (!looking.open() || !looking.must(expect !== null, "the plan that was served does not say what is expected of it") || expect === null) return;
  const drawn = looking.under("drawn", VIEWS, "what it draws, as { pieces, tables }: the ids of every piece, stack members among them, and of those it draws as dining tables", isDrawing);
  // A refused plan is in neither of the two, and the invitation does not call its room furnished.
  const [all, tables] = expect.outcome === "refused" ? [[], []] : [pieces.map(({ id }) => id), Object.keys(expect.draw.tableNumbers)];
  for (const [view, drawing] of drawn ?? []) {
    looking.must(alike(drawing.pieces, all), `the ${view} draws ${String(drawing.pieces.length)} pieces, and the plan has ${String(all.length)}`);
    looking.must(alike(drawing.tables, tables), `the ${view} draws ${String(drawing.tables.length)} dining tables, and the plan has ${String(tables.length)}`);
  }
  const invited = looking.yesOrNo("invited", "whether the invitation calls this room furnished");
  looking.must(invited === null || invited === all.length > 0, `the invitation calls the room ${all.length > 0 ? "empty, and the plan has pieces" : "furnished, and there is nothing to show"}`);
});

const held = check((looking) => {
  const { report } = looking;
  if (!looking.open() || !looking.must(report.held.length > 0, "the plan has no held note, so nothing is shown by this")) return;
  const marked = Math.max(0, ...report.notices.map(({ room }) => room.marked));
  looking.must(marked === 0, `${String(marked)} objects carry the platform's own mark`);
  const gone = report.held.filter((id) => !report.pieces.some((piece) => piece.id === id));
  looking.must(gone.length === 0, `${String(gone.length)} held pieces are gone from the room`);
  const tried = looking.one("tried", ["remove", "copy", "add to a stack", "change after a stale token"], "what was tried with a held piece");
  if (tried === "remove") {
    const reached = refusals(report, "held-piece-removed");
    looking.must(report.notices.length === 0 && reached === 0, `the removal was not stopped before the commit: ${written(report.notices)}, ${String(reached)} refusals by the store`);
  } else if (tried === "change after a stale token") {
    looking.must(refusals(report, "stale-sidecar") > 0 && report.notices.length === 0, `a change under a stale token was not stopped: ${written(report.notices)}`);
  } else if (tried !== null) {
    const made = looking.list("made", "the ids of the pieces that were made", "not empty") ?? [];
    looking.must(report.notices.length > 0 && made.every((id) => report.pieces.some((piece) => piece.id === id)), "the pieces that were made are not in the room");
    const onNew = looking.list("holds", "the ids that Studio shows a hold on", "not empty") ?? [];
    looking.must(!made.some((id) => onNew.includes(id)), "a piece that was made here is shown as held");
  }
});

// --- While something is under way ------------------------------------------

const BUSY = ["a gesture", "a piece in hand", "typed work", "a preview", "an undo or a restore", "staging", "an upload", "a pending write"];
const busy = check((looking) => {
  if (!looking.open() || !looking.must(looking.report.busy !== null, "no function is registered with registerBusy")) return;
  looking.must(looking.report.busy === false, "the function answers true at rest");
  // A Studio that takes no files says so. The other seven it has.
  const none = looking.seenOf("without");
  const without = isTexts(none) ? none : [];
  if (!looking.must(without.every((kind) => kind === "an upload"), `Studio has every kind but an upload, and not even that where it takes files: ${counted(without)}`)) return;
  const during = looking.under("during", BUSY.filter((kind) => !without.includes(kind)), "what report().busy was", (value): value is boolean => typeof value === "boolean");
  const missed = [...during ?? []].filter(([, answer]) => !answer).map(([kind]) => kind);
  looking.must(missed.length === 0, `the function answered false during ${missed.join(", ")}`);
});

// --- The three that came last ----------------------------------------------

const PATHS = ["place", "copy", "paste", "stack one more", "a chair count change", "lay out", "a replacement", "make rows", "seat a party"];
const limit = check((looking) => {
  const { report } = looking;
  if (!looking.open()) return;
  const most = Math.max(0, ...report.notices.map(({ room }) => room.pieces));
  looking.must(most <= report.limit, `a room of ${String(most)} pieces was written, and ${String(report.limit)} is the most there may be`);
  if (readOnlyFor(report) === "too-many-pieces") {
    const drawn = looking.list("drawn", "the ids of every piece that is drawn", "not empty");
    if (drawn !== null) looking.must(alike(drawn, report.pieces.map(({ id }) => id)), `${String(drawn.length)} of ${String(report.pieces.length)} pieces are drawn`);
    controls(looking);
    return;
  }
  looking.must(report.pieces.length >= report.limit, `the room has ${String(report.pieces.length)} pieces, and only one with ${String(report.limit)} shows this`);
  looking.one("path", PATHS, "how one piece more was tried");
});

const sets = check((looking) => {
  const { report } = looking;
  if (!looking.open()) return;
  const when = looking.one("when", ["opened", "changed", "equally near"], "what was done: the plan was only opened, pieces were changed, or a chair was put exactly as near to two tables of its group");
  const groups = report.records.some(({ name, same }) => name === "groups" && !same) || changing(report).includes("groups");
  if (when === "opened") looking.must(!groups && report.notices.length === 0, "opening wrote the groups");
  if (when === "changed") looking.must(report.notices.length > 0, "nothing was changed");
  if (when === "equally near") {
    looking.must(report.notices.length === 0, "a chair as near to one table of its group as to another was written, and one of them was guessed");
    looking.text("reason", "what Studio says in place of the change");
  }
  const sum = (which: "tiesLost" | "priorLost"): number => report.notices.reduce((all, { room }) => all + room[which], 0);
  looking.must(sum("tiesLost") === 0, `${String(sum("tiesLost"))} chairs lost the table they were at, and both are still in the room`);
  looking.must(sum("priorLost") === 0, `${String(sum("priorLost"))} groups of the layout before were dropped`);
});

interface Numbered { readonly id: string; readonly numbers: readonly number[] }
const isNumbered = (value: unknown): value is Numbered => isRecord(value) && typeof value["id"] === "string" && Array.isArray(value["numbers"]) && value["numbers"].every((one) => typeof one === "number");
const numbers = check((looking) => {
  const { report } = looking;
  if (looking.open()) looking.must(report.signs !== null, "Studio has not said what its signs say, so nobody can tell whether a number changes");
  if (report.outcome?.hasPlan !== true || !looking.must(readOnlyFor(report) === "older-table-numbers", "the plan is not view only for its table numbers, so nothing is shown by this")) return;
  const { signs, olderTableNumbers: tables } = report;
  const said = signs ?? [];
  const without = tables.filter(({ id }) => said.every((one) => one.id !== id)).length;
  looking.must(signs === null || without === 0, `Studio has said nothing of ${String(without)} of ${String(tables.length)} dining tables`);
  const others = said.filter(({ id, number }) => number !== (report.expect?.draw.tableNumbers[id] ?? null)).length;
  looking.must(others === 0, `${String(others)} tables were said to bear another number than the one on their signs`);
  const shown = looking.rows("numbers", "the numbers on screen for each table, as { id, numbers }", isNumbered);
  const lacking = report.olderTableNumbers.filter(({ id, number }) => {
    const wanted = [number, report.expect?.draw.tableNumbers[id] ?? NaN];
    return !wanted.every((one) => (shown ?? []).some((table) => table.id === id && table.numbers.includes(one)));
  });
  if (shown !== null) looking.must(lacking.length === 0, `${String(lacking.length)} tables are on screen without both of their numbers`);
  looking.must(looking.yesOrNo("atFirstLook", "whether both numbers are there when the plan is first on screen") !== false, "the plan is on screen before the numbers are");
  looking.must(looking.yesOrNo("beforeAnyControl", "whether both numbers are there before anything can be pressed") !== false, "a control is there before the numbers are");
  const bound = looking.list("byNumber", "every card, guest or name that was entered or found by a table's number", "may be empty");
  looking.must((bound ?? []).length === 0, `found by a table's number: ${String(bound?.length ?? 0)}`);
  looking.must(report.triedWhileViewOnly === 0, `${String(report.triedWhileViewOnly)} changes were tried while the plan is view only for its numbers`);
});

/** The fourteen that both sides have had since the first draft. */
export const checks: Readonly<Record<string, Check>> = {
  "K-GATE": gate, "K-STORE": store, "K-SAMPLE": sample, "K-STORED": stored, "K-ONE": oneNotice, "K-WORDS": words, "K-RO": viewOnly,
  "K-2D": noOther, "K-STACK": stacks, "K-ISSUES": issues, "K-COUNT": count, "K-MINI": drawings, "K-HELD": held, "K-BUSY": busy,
};
/** Five that are put forward, and hold nobody before Studio's builder has seen them. */
export const proposed: Readonly<Record<string, Check>> = { "K-LIMIT": limit, "K-SETS": sets, "K-NUMBERS": numbers, "K-TABS": tabs, "K-SEND": sendForm };
