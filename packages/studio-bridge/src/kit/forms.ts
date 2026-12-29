import type { PlanEnvelopeV1 } from "@omnitwin/types";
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
  "answer without-a-note": answered("changes_requested", null),
  "answer long": answered("changes_requested", LONG),
  // Told by a word on where the plan stands, and not by a reading: whether it can be sent is not known then either.
  "answer unread": (record, at) => ({ record: about(record, { reviewStatus: "changes_requested", answeredAt: at, canSend: null }), online: false }),
  "answer asking": (record, at) => ({ ...answered("changes_requested", ASKED)(record, at), send: sending({ step: "asking" }) }),
};
export const FORM_NAMES: readonly string[] = Object.keys(FORMS);

export function formNamed(name: string, envelope: PlanEnvelopeV1, wallNow: number): Sending {
  const form = FORMS[name];
  if (form === undefined) throw new Error(`The form of a send has no state "${name}". It has: ${FORM_NAMES.join(", ")}`);
  const at = new Date(wallNow).toISOString();
  const { state, record } = standingWith(envelope, "device", at);
  const sendable = about(record, { canSend: "review" });
  const all: BridgeState = { ...state, flight: null, record: sendable, copy: { digest: record.base?.digest ?? null, mark: "", pieces: 1, event: record.base?.eventHeld === true ? "here" : "none", brief: envelope.document.brief }, ...form(sendable, at) };
  return sendingOf({ ...all, ...phaseOf(all) }, wallNow);
}
