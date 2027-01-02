import type { PlanEnvelopeV1 } from "@omnitwin/types";
import { enquiringOf } from "../core/protocol/enquiry-form.js";
import { ENQUIRY_LIMITS, NO_ENQUIRY, type EnquiryPress, type EnquiryState, type EnquiryStop, type EnquiryWords } from "../core/protocol/enquiry.js";
import { phaseOf } from "../core/protocol/phase.js";
import { sendingOf } from "../core/protocol/send-form.js";
import type { BridgeState, SendPress, SendState, SendStop } from "../core/protocol/state.js";
import { TIMING } from "../core/protocol/timing.js";
import type { BridgeRecordV1, PlanAbout } from "../core/records/types.js";
import type { Sending } from "../ports/studio-surface.js";
import { standingWith } from "./rows.js";

// ---------------------------------------------------------------------------
// Any state of the button and the form of a send, as the bridge itself would
// give it: its own words for a state that stands so. Nothing has to happen for
// one to be shown, so Studio can draw each of them in turn.
// ---------------------------------------------------------------------------

type Form = (record: BridgeRecordV1, at: string) => Partial<BridgeState>;

const pressed = (at: string, name: string | null = null): SendPress => ({ key: "", name, digest: null, held: null, at });
const sending = (send: Pick<SendState, "step"> & Partial<SendState>): SendState => ({ why: null, press: null, unsaid: false, sent: null, shut: false, ...send });
const about = (record: BridgeRecordV1, more: Partial<PlanAbout>): BridgeRecordV1 => ({ ...record, about: { ...record.about, ...more } });
/** The plan as it is once it has gone: closed for changes, or open to the venue's own people. */
const gone = (record: BridgeRecordV1, at: string, as: "sent" | "approved" | "archived" = "sent"): Partial<BridgeState> => {
  const isClosed = !record.about.changesUnderReview || as === "archived";
  return { readOnly: isClosed ? as : null, record: about(record, { viewReason: isClosed ? as : null, reviewStatus: as === "sent" ? "submitted" : as, canSend: null, canWithdraw: as === "sent", sentAt: at }) };
};
const stopped = (why: SendStop, more: Form = () => ({})): Form => (record, at) => ({ send: sending({ step: "stopped", why, press: pressed(at) }), ...more(record, at) });
/** Nobody knows whether it went, so it is noted still, and there is no other. */
const unknown = (why: SendStop, more: Partial<BridgeState> = {}): Form => (record, at) => ({
  send: sending({ step: "stopped", why, press: pressed(at), unsaid: true }), record: { ...record, sending: { key: "", revision: record.about.revision, digest: "", removals: 0, pressedAt: at } }, ...more,
});

/** Why a send has stopped, each with what stands around it then. */
const STOPPED: Readonly<Record<Exclude<SendStop, "no-name" | "long-name">, Form>> = {
  "not-saved": stopped("not-saved", () => ({ changed: true, online: false })),
  empty: stopped("empty", (record) => ({ copy: { digest: record.base?.digest ?? null, mark: "", pieces: 0, event: "none", brief: null } })),
  // The newer version is a colleague's, and a reload brings it in.
  moved: stopped("moved", () => ({ reload: "newer" })),
  "words-removed": stopped("words-removed", () => ({ reload: "removed" })),
  "words-in-doubt": stopped("words-in-doubt", (record) => ({ record: { ...record, inDoubt: [{ id: "one", field: "notes", text: "A note, one", instead: null, own: false }] } })),
  "already-there": (record, at) => ({ ...gone(record, at), send: sending({ step: "stopped", why: "already-there", sent: { at, name: null } }) }),
  "not-open": stopped("not-open", (record) => ({ record: about(record, { canSend: null }) })),
  "signed-out": stopped("signed-out", () => ({ stopped: { cause: "signed-out", reason: null } })),
  "no-access": stopped("no-access", () => ({ stopped: { cause: "no-access", reason: null } })),
  gone: stopped("gone", () => ({ stopped: { cause: "gone", reason: null } })),
  busy: stopped("busy"),
  failed: stopped("failed"),
  "not-finished": stopped("not-finished"),
  "not-known": stopped("not-known"),
  "taken-back": stopped("taken-back"),
};

/** What a venue might write. The longest is as long as the platform takes. */
const ASKED = "Please keep the fire door by the stage clear.\nTwo tables fewer would do it.";
const CLOSED = "We are closed for repairs that week. Could it be the week after?";
const LONG = `${"The tables by the windows stand in the way of the doors, and the chairs there have to come in by a hand's width. ".repeat(17)}Thank you.`;
const answered = (reviewStatus: "changes_requested" | "rejected", note: string | null): Form => (record, at) => ({ record: about(record, { reviewStatus, answeredAt: at }), answer: { status: reviewStatus, at, note } });

const FORMS: Readonly<Record<string, Form>> = {
  button: () => ({}),
  asking: () => ({ send: sending({ step: "asking" }) }),
  "asking unsaved": () => ({ send: sending({ step: "asking" }), changed: true }),
  "asking no-name": (_record, at) => ({ send: sending({ step: "asking", why: "no-name", press: pressed(at, " ") }) }),
  "asking unnamed": (record) => ({ record: about(record, { name: "Untitled Layout" }), send: sending({ step: "asking" }) }),
  "asking long-name": (_record, at) => ({ send: sending({ step: "asking", why: "long-name", press: pressed(at, "A plan ".repeat(TIMING.sendNameMax / 5)) }) }),
  "saving-first": (_record, at) => ({ send: sending({ step: "saving-first", press: pressed(at) }), changed: true }),
  sending: (_record, at) => ({ send: sending({ step: "sending", press: pressed(at) }) }),
  "sending shut": (_record, at) => ({ send: sending({ step: "sending", press: pressed(at), shut: true }) }),
  "sending no-answer": (_record, at) => ({ send: sending({ step: "sending", press: pressed(at), unsaid: true }) }),
  sent: (record, at) => ({ ...gone(record, at), send: sending({ step: "sent", sent: { at, name: null } }) }),
  "sent another-name": (record, at) => ({ ...gone(record, at), send: sending({ step: "sent", sent: { at, name: "The board's dinner" } }) }),
  ...Object.fromEntries(Object.entries(STOPPED).map(([why, form]) => [`stopped ${why}`, form])),
  // They went on changing the plan after the press: it is saved, and can be sent as it is now.
  "stopped moved-here": stopped("moved"),
  // Known from a reading of the plan, and that says what the venue wrote as well.
  "stopped changes-asked": (record, at) => ({ ...answered("changes_requested", ASKED)(record, at), send: sending({ step: "stopped", why: "taken-back", press: pressed(at) }) }),
  "stopped turned-down": (record, at) => ({ ...answered("rejected", CLOSED)(record, at), send: sending({ step: "stopped", why: "taken-back", press: pressed(at) }) }),
  "stopped withdrawn": stopped("taken-back", (record) => ({ record: about(record, { reviewStatus: "withdrawn" }) })),
  "stopped approved": (record, at) => ({ ...gone(record, at, "approved"), send: sending({ step: "stopped", why: "already-there", sent: { at, name: null } }) }),
  "stopped archived": (record, at) => ({ ...gone(record, at, "archived"), send: sending({ step: "stopped", why: "already-there", sent: { at, name: null } }) }),
  "unknown signed-out": unknown("signed-out", { stopped: { cause: "signed-out", reason: null } }),
  "unknown no-access": unknown("no-access", { stopped: { cause: "no-access", reason: null } }),
  "unknown gone": unknown("gone", { stopped: { cause: "gone", reason: null } }),
  "unknown failed": unknown("failed", { silent: true }),
  // What the venue has answered stands beside the button, and beside the form while that is open.
  "answer changes-asked": answered("changes_requested", ASKED),
  "answer turned-down": answered("rejected", CLOSED),
  "answer approved": (record, at) => gone(record, at, "approved"),
  // Somebody at the venue has changed it over the approval.
  "answer approved and-changed": (record, at) => {
    const given = gone(record, at, "approved");
    return { ...given, record: about(given.record ?? record, { class: "owned", reader: "owner", format: 2, savedSinceSent: true, sentVersion: 1, approvedVersion: 1 }) };
  },
  "answer without-a-note": answered("changes_requested", null),
  "answer long": answered("changes_requested", LONG),
  // Told by a word on where the plan stands, and not by a reading: whether it can be sent is not known then either.
  "answer unread": (record, at) => ({ record: about(record, { reviewStatus: "changes_requested", answeredAt: at, canSend: null }), online: false }),
  "answer asking": (record, at) => ({ ...answered("changes_requested", ASKED)(record, at), send: sending({ step: "asking" }) }),
};

// --- A visitor's, who sends the plan with an enquiry -------------------------

/** What somebody might type, and more than a field takes. */
const TYPED: EnquiryWords = { email: "ella@example.com", name: "Ella Reid", phone: "", message: "Can we visit before we decide?" };
const TOO_MUCH = "We would like to know a little more about the hall. ".repeat(ENQUIRY_LIMITS.message / 50);
/** The digest of the key that one went under: any will do here. */
const BY = "0".repeat(64);
/** The enquiry's own state, and what stands around it then. */
interface Visit { readonly enquiry: Partial<EnquiryState>; readonly plan?: Form }
type Visiting = (at: string) => Visit;

const given = (at: string): EnquiryPress => ({ key: "", at, words: TYPED, trap: "", openMs: null, before: null, seen: null, body: null });
const opens = (more: Partial<EnquiryState> = {}, plan?: Form): Visiting => () => ({ enquiry: { isOpen: true, words: TYPED, ...more }, ...(plan === undefined ? {} : { plan }) });
const went = (record: BridgeRecordV1, at: string, isSavedSince = false): Partial<BridgeState> => ({ record: about(record, { enquiry: { at, revision: isSavedSince ? null : record.about.revision, by: BY } }) });
const halted = (why: EnquiryStop, plan?: Form, more: Partial<EnquiryState> = {}): Visiting => (at) => ({ enquiry: { isOpen: true, step: "stopped", why, words: TYPED, press: given(at), ...more }, ...(plan === undefined ? {} : { plan }) });
/** Whoever is at the page now is told nothing of what was typed. */
const ended = (why: EnquiryStop, plan?: Form, more: Partial<EnquiryState> = {}): Visiting => () => ({ enquiry: { isOpen: true, step: "stopped", why, ...more }, ...(plan === undefined ? {} : { plan }) });
const inAnAccount: Form = (record) => ({ record: about(record, { class: "owned", reader: "owner", canSend: "review" }) });

const VISITS: Readonly<Record<string, Visiting>> = {
  button: () => ({ enquiry: {} }),
  asking: opens({ words: NO_ENQUIRY.words }),
  "asking filled-in": opens(),
  "asking no-email": opens({ words: { ...TYPED, email: "" }, problem: { field: "email", why: "missing" } }),
  "asking wrong-email": opens({ words: { ...TYPED, email: "ella@example" }, problem: { field: "email", why: "wrong" } }),
  "asking long-message": opens({ words: { ...TYPED, message: TOO_MUCH }, problem: { field: "message", why: "long" } }),
  "asking unsaved": opens({}, () => ({ changed: true })),
  "saving-first": (at) => ({ enquiry: { isOpen: true, step: "saving-first", words: TYPED, press: given(at) }, plan: () => ({ changed: true }) }),
  sending: (at) => ({ enquiry: { isOpen: true, step: "sending", words: TYPED, press: given(at) } }),
  "sending shut": (at) => ({ enquiry: { step: "sending", words: TYPED, press: given(at) } }),
  "sending no-answer": (at) => ({ enquiry: { isOpen: true, step: "sending", words: TYPED, press: given(at), unsaid: given(at) } }),
  sent: (at) => ({ enquiry: { isOpen: true, step: "sent", sent: { at, revision: 1, words: TYPED } }, plan: went }),
  "sent without-the-plan": (at) => ({ enquiry: { isOpen: true, step: "sent", sent: { at, revision: null, words: TYPED } } }),
  "sent from-an-account": (at) => ({ enquiry: { isOpen: true, step: "sent", sent: { at, revision: 1, words: TYPED } }, plan: inAnAccount }),
  // Their sign-in had ended meanwhile, and nothing of what they wrote was kept.
  "sent signed-out-since": (at) => ({ enquiry: { isOpen: true, step: "sent", sent: { at, revision: 1, words: null } }, plan: went }),
  // It has gone, and the form is shut: once more as it is, or with what has changed since.
  "went the-same": () => ({ enquiry: {}, plan: went }),
  "went changed-since": () => ({ enquiry: {}, plan: (record, at) => went(record, at, true) }),
  "asking the-same": opens({}, went),
  "asking changed-since": opens({}, (record, at) => went(record, at, true)),
  "stopped offline": halted("offline", () => ({ online: false })),
  "stopped not-saved": halted("not-saved", () => ({ changed: true, online: false })),
  "stopped empty": halted("empty", (record) => ({ copy: { digest: record.base?.digest ?? null, mark: "", pieces: 0, event: "none", brief: null } })),
  "stopped moved": halted("moved", () => ({ reload: "newer" })),
  "stopped moved-here": halted("moved"),
  "stopped words-removed": halted("words-removed", () => ({ reload: "removed" })),
  "stopped words-in-doubt": halted("words-in-doubt", (record) => ({ record: { ...record, inDoubt: [{ id: "one", field: "notes", text: "A note, one", instead: null, own: false }] } })),
  "stopped already-there": halted("already-there", (record, at) => ({ readOnly: "sent", record: about(record, { viewReason: "sent", reviewStatus: "submitted", canSend: null, sentAt: at }) })),
  "stopped not-open": halted("not-open", (record) => ({ record: about(record, { canSend: null }) })),
  // By the platform's own word, which this page's reading of the plan does not have yet.
  "stopped not-open just-now": halted("not-open", undefined, { isRefused: true }),
  "stopped no-access": halted("no-access", () => ({ stopped: { cause: "no-access", reason: null } })),
  "stopped gone": halted("gone", () => ({ stopped: { cause: "gone", reason: null } })),
  "stopped busy": halted("busy"),
  "stopped busy-until": (at) => halted("busy", undefined, { until: { at: new Date(Date.parse(at) + 1_500_000).toISOString(), isHourly: true } })(at),
  "stopped busy-with-a-flood": (at) => halted("busy", undefined, { until: { at: new Date(Date.parse(at) + 40_000).toISOString(), isHourly: false } })(at),
  // An earlier one had no answer, and this one was refused.
  "stopped busy-after-another": (at) => halted("busy", undefined, { until: { at: new Date(Date.parse(at) + 1_500_000).toISOString(), isHourly: true }, unsaid: { ...given(at), words: { ...TYPED, email: "ela@example.com" } } })(at),
  "stopped failed": halted("failed"),
  "stopped not-finished": halted("not-finished"),
  "stopped not-known": (at) => halted("not-known", undefined, { unsaid: given(at) })(at),
  "stopped not-known and-changed": (at) => halted("not-known", undefined, { unsaid: { ...given(at), words: { ...TYPED, email: "ela@example.com" } } })(at),
  "stopped in-account": ended("in-account", inAnAccount),
  "stopped in-account with-a-message": ended("in-account", inAnAccount, { words: { ...NO_ENQUIRY.words, message: TYPED.message } }),
  "stopped in-account-since": (at) => ended("in-account-since", inAnAccount, { went: { at, revision: 1, by: BY }, words: { ...NO_ENQUIRY.words, message: TYPED.message } })(at),
  "stopped in-account-unsaid": ended("in-account-unsaid", inAnAccount, { words: { ...NO_ENQUIRY.words, message: TYPED.message } }),
  "stopped signed-out": ended("signed-out", () => ({ personGone: true, online: false })),
  "stopped signed-out-since": ended("signed-out-since", () => ({ personGone: true, online: false })),
};
const OF_A_VISITOR = "enquiry ";
export const FORM_NAMES: readonly string[] = [...Object.keys(FORMS), ...Object.keys(VISITS).map((name) => `${OF_A_VISITOR}${name}`)];

export function formNamed(name: string, envelope: PlanEnvelopeV1, wallNow: number): Sending {
  const visit = name.startsWith(OF_A_VISITOR) ? VISITS[name.slice(OF_A_VISITOR.length)] : undefined, form = FORMS[name];
  if (form === undefined && visit === undefined) throw new Error(`The form of a send has no state "${name}". It has: ${FORM_NAMES.join(", ")}`);
  const at = new Date(wallNow).toISOString();
  const { state, record } = standingWith(envelope, "device", at);
  const sendable = about(record, visit === undefined ? { canSend: "review" } : { class: "preview", reader: "maker", reviewStatus: "draft", canSend: "enquiry" });
  const { enquiry = {}, plan = () => ({}) } = visit?.(at) ?? {};
  const all: BridgeState = { ...state, flight: null, record: sendable, copy: { digest: record.base?.digest ?? null, mark: "", pieces: 1, event: record.base?.eventHeld === true ? "here" : "none", brief: envelope.document.brief }, ...(form ?? plan)(sendable, at) };
  const stands = { ...all, ...phaseOf(all) };
  return visit === undefined ? sendingOf(stands, wallNow) : enquiringOf(stands, { ...NO_ENQUIRY, ...enquiry }, wallNow);
}
