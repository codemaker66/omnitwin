import type { PlanEnvelopeV1, PlanViewReason } from "@omnitwin/types";
import { loadedOf, newRecord } from "../core/protocol/loaded.js";
import { opened } from "../core/protocol/opening.js";
import { isClosed } from "../core/protocol/phase.js";
import type { BridgeState, Cause, Reason } from "../core/protocol/state.js";
import { statusOf } from "../core/protocol/status.js";
import type { BridgeRecordV1 } from "../core/records/types.js";
import type { ReadOnlyReason, Status } from "../ports/studio-surface.js";
import { READ_ONLY_WORDS } from "../core/protocol/words.js";

// ---------------------------------------------------------------------------
// Any row of the interface's table of words (9.2), as the bridge itself would
// give it: its own words for a state that stands in that row. Nothing has to
// happen for one to be shown, so Studio can draw each of them in turn.
// ---------------------------------------------------------------------------

type Row = (state: BridgeState, record: BridgeRecordV1, at: string) => Partial<BridgeState>;

const notSaved = (cause: Cause, more: Partial<BridgeState> = {}): Row => () => ({ phase: "not-saved", cause, changed: true, newOpen: true, ...more });
const TOO_MANY: Reason = { kind: "pieces", pieces: 1012, limit: 1000 };

const ROWS: Readonly<Record<string, Row>> = {
  opening: () => ({ phase: "opening" }),
  saved: () => ({ phase: "saved" }),
  saving: () => ({ phase: "saving", changed: true }),
  "not-saved offline": notSaved("offline", { online: false }),
  "not-saved unreachable": notSaved("unreachable", { silent: true }),
  "not-saved paused": notSaved("paused", { paused: true }),
  "not-saved saving-not-open": notSaved("saving-not-open"),
  "not-saved signed-out": notSaved("signed-out"),
  "not-saved no-access": notSaved("no-access"),
  "not-saved gone": notSaved("gone"),
  "not-saved sign-in-or-not-found": notSaved("sign-in-or-not-found"),
  "not-saved too-large": notSaved("too-large", { reason: TOO_MANY }),
  "not-saved refused": notSaved("refused", { reason: { kind: "placement", pieces: 3 } }),
  "not-saved words-in-doubt": (state, record, at) => ({
    ...notSaved("words-in-doubt")(state, record, at),
    record: { ...record, inDoubt: ["one", "another"].map((id) => ({ id, field: "notes" as const, text: `A note, ${id}`, instead: null, own: false })) },
  }),
  "changed-elsewhere newer": (_state, record, at) => {
    const revision = record.about.revision + 1;
    return { phase: "changed-elsewhere", cause: "newer", changed: true, told: { revision, at, by: "Ben" }, record: { ...record, choice: { revision, digest: "" } } };
  },
  "changed-elsewhere sent": (_state, record) => ({
    phase: "changed-elsewhere", cause: "sent", changed: true, newOpen: true, readOnly: "sent", record: { ...record, about: { ...record.about, viewReason: "sent", canWithdraw: true } },
  }),
  // While words are asked about, the page says "Not saved" (above): there is no such row of "View only".
  ...Object.fromEntries((Object.keys(READ_ONLY_WORDS) as ReadOnlyReason[]).filter((reason) => reason !== "words-in-doubt").map((readOnly): readonly [string, Row] => [`view-only ${readOnly}`, (state, record) => ({
    phase: "view-only", readOnly, record: { ...record, about: { ...record.about, viewReason: isClosed({ readOnly }) ? readOnly as PlanViewReason : null } },
    ...(readOnly === "too-many-pieces" && state.copy !== null ? { copy: { ...state.copy, pieces: 1012 } } : {}),
  })])),
};
export const ROW_NAMES: readonly string[] = Object.keys(ROWS);

/** `keptOn`: where the store keeps this page's work now, so that no row says that a full device has it. */
export function rowOf(name: string, envelope: PlanEnvelopeV1, keptOn: Status["keptOn"], wallNow: number): Status {
  const row = ROWS[name];
  if (row === undefined) throw new Error(`The table has no row "${name}". It has: ${ROW_NAMES.join(", ")}`);
  const at = new Date(wallNow).toISOString();
  const { about, base } = loadedOf(envelope);
  const record = newRecord({ ...about, mode: "edit", viewReason: null }, base);
  const { state } = opened({ ref: about.id, person: "", known: null, online: true, visible: true, client: { bridge: "", studio: "" }, locks: true }, at);
  const standing: BridgeState = { ...state, started: true, record, copy: { digest: base.digest, mark: "", pieces: 0 }, keptOn };
  return statusOf({ ...standing, ...row(standing, record, at) }, wallNow);
}
