import { PUBLIC_CLAIM_PHRASES, type EventDayIssue, type EventDayOpsBoard } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Staff's own words on the event day, never reworded.
//
// An issue's title and detail, a task's title, and the board's notes and
// status lines built from them are staff's words to each other, read only by
// the venue's own team (the board answers venue staff alone, canManageVenue).
// The owner exempted them from the rule that stops the venue making claims in
// public (5 December 2026). The house's public rewording (safePlanningLanguage)
// must never touch them: it can turn a warning round ("not fire approved"
// becomes "not requires appropriate fire review"), and for some words it
// leaves a phrase its own rule still refuses, which then threw and took the
// whole board down for every page.
//
// Three kinds of reader still carry that rule, and one field carries it for
// every reader. For these alone each phrase the rule refuses is HELD TOGETHER
// (heldTogether): its spaces become no-break spaces and its hyphen a no-break
// hyphen. The words read exactly as written, keep their length, and pass the
// rule.
//   - A page from before staff's own words (EventDayStaffTextSchema), open all
//     day on a tablet, which refuses a whole board over one such phrase in an
//     issue's detail or an escalation note. The API serves the words as written
//     only to a page that asks (STAFF_WORDS_HEADER); every other reader gets
//     them held together (issueForOlderPages, boardForOlderPages).
//   - The board's stored status lines ("Issue logged: <title>."), which the API
//     as it was before reads with the rule: held together when written
//     (statusLine), so a rollback of the API never blanks a board.
//   - The handoff pack of an event, the crew's own working paper, whose schemas
//     carry the rule in every reader (SafeOpsTextSchema: the open page, Mission
//     Control, an older API). What the planner and the client wrote is held
//     together when the pack is compiled (Wording, ops-compiler.ts), never what
//     a supplier can be sent, nor a pack without an event.
//   - A supplier arrival's detail on the board, the room and the door in the
//     office's words, whose schema (EventDaySupplierArrivalSchema) carries the
//     rule: held together each time the board is read (supplierArrivalLine in
//     event-day-ops.ts). A door called "the fire approved exit" would
//     otherwise take the whole board down for everyone.
// Only ever on staff-only fields. Text held together slips past the rule, so
// it must never be used on anything a client, a supplier or the public reads.
//
// When it can go: the older-page half (issueForOlderPages, boardForOlderPages
// and the header's check in routes/event-day-ops.ts) once no page from before
// this release can still be open, a week at the earliest after this release's
// web went live (follow-up of T-803). The status-line half stays while any API
// that reads status lines with the rule may be rolled back to, and the pack's
// and the arrival's while their schemas carry the rule.
// ---------------------------------------------------------------------------

/** The most an escalation note or a status line holds, as the board has
 *  always cut them. */
const LINE_LIMIT = 500;

/** Written as escapes: typed out, they look like the plain ones, and an editor can turn them into those. */
const NO_BREAK_SPACE = "\u00a0";
const NO_BREAK_HYPHEN = "\u2011";

/** The rule's own phrases, as it reads them (whole words, any case). */
const PUBLIC_CLAIM = new RegExp(`\\b(?:${PUBLIC_CLAIM_PHRASES.join("|")})\\b`, "giu");

/**
 * Staff's words with every phrase the public-wording rule refuses held
 * together by a no-break space (U+00A0) or no-break hyphen (U+2011): the same
 * words to the eye, the same length, never reworded, and no longer that phrase
 * to the rule. Repeated until nothing changes, since a phrase can begin inside
 * one just held ("fire approved for occupancy"). Each pass that changes
 * anything removes a space or a hyphen, so it ends. Never throws.
 */
export function heldTogether(text: string): string {
  let held = text;
  for (;;) {
    const next = held.replace(PUBLIC_CLAIM, (phrase) => phrase.replace(/ /gu, NO_BREAK_SPACE).replace(/-/gu, NO_BREAK_HYPHEN));
    if (next === held) return held;
    held = next;
  }
}

/** A line cut, as the board has always cut its notes and status lines, to
 *  LINE_LIMIT characters with an ellipsis. Never reworded. */
function cut(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= LINE_LIMIT ? trimmed : `${trimmed.slice(0, LINE_LIMIT - 3).trimEnd()}...`;
}

/** An escalation note built from an issue's own words, as written: cut, never
 *  reworded (escalationNotes reads staff text). */
export function staffNote(text: string): string {
  return cut(text);
}

/** A status line the board stores ("Issue logged: <title>."), quoting staff's
 *  words: cut, then held together, so the API as it was before can read it
 *  after a rollback. Never reworded, never thrown. */
export function statusLine(text: string): string {
  return heldTogether(cut(text));
}

/** An issue as a page from before staff's own words reads it: its detail held
 *  together. Nothing stored is changed. */
export function issueForOlderPages(issue: EventDayIssue): EventDayIssue {
  return { ...issue, detail: heldTogether(issue.detail) };
}

/** The board as a page from before staff's own words reads it: every issue's
 *  detail and every escalation note held together. */
export function boardForOlderPages(board: EventDayOpsBoard): EventDayOpsBoard {
  return {
    ...board,
    issues: board.issues.map(issueForOlderPages),
    escalationNotes: board.escalationNotes.map(heldTogether),
  };
}
