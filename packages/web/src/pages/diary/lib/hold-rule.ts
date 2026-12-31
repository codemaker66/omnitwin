import { ruledDecision, ruledNextStep, type HoldRule } from "@omnitwin/types";
import { BOARD_COPY } from "../board-copy.js";
import { formatInlineDay, formatWallTime, msToWallInput, wallInstant } from "./board-time.js";
import type { DrawerForm } from "./drawer-form.js";

// ---------------------------------------------------------------------------
// A new hold's three details, filled in from the venue's own rule (T-1157): the
// decision date, the next action, and the day it is due. They are worked out
// from the form as it stands and never written into it, so a date nobody
// touched follows the booking's start, and one that somebody changed is theirs.
// What is saved is what the form shows. The dates themselves come from
// @omnitwin/types, where the venue's settings take them from too.
// ---------------------------------------------------------------------------

/** What the page has read of the venue's rule. */
export type HoldRuleReading =
  | { readonly kind: "reading" }
  | { readonly kind: "set"; readonly rule: HoldRule; readonly timeZone: string }
  /** The venue has none. */
  | { readonly kind: "none" }
  | { readonly kind: "unread" };

/** The fields the rule fills, in the order the form shows them. */
export const RULED_FIELDS = ["decisionAt", "nextAction", "nextActionDueAt"] as const;
export type RuledField = (typeof RULED_FIELDS)[number];

export function isRuledField(field: string): field is RuledField {
  return RULED_FIELDS.some((ruled) => ruled === field);
}

export interface RuledHold {
  /** What the rule fills in, among the fields nobody has touched. */
  readonly filled: Readonly<Partial<Record<RuledField, string>>>;
  /** Where they come from, or why they are empty; null where the rule has no part in it. */
  readonly line: string | null;
}

const UNRULED: RuledHold = { filled: {}, line: null };

/** @param own The fields the person has changed: they are left as they are. */
export function ruledHold(reading: HoldRuleReading | null, typed: DrawerForm, own: ReadonlySet<RuledField>, nowMs: number): RuledHold {
  const words = BOARD_COPY.drawer.holdRule;
  if (reading === null || reading.kind === "none" || RULED_FIELDS.every((field) => own.has(field))) return UNRULED;
  if (reading.kind !== "set") return { filled: {}, line: reading.kind === "unread" ? words.unread : null };
  const { rule, timeZone } = reading;

  const ruled = own.has("decisionAt") ? null : ruledDecision(rule, { nowMs, startMs: wallInstant(typed.startsAt), timeZone });
  // The next step is counted back from the decision as the form shows it, whoever gave it.
  const decisionMs = ruled === null ? wallInstant(typed.decisionAt) : ruled.ms;
  const nextMs = own.has("nextActionDueAt") || decisionMs === null ? null : ruledNextStep(rule, { nowMs, decisionMs, timeZone });
  const filled = {
    ...(ruled === null || ruled.ms === null ? {} : { decisionAt: msToWallInput(ruled.ms) }),
    ...(own.has("nextAction") ? {} : { nextAction: rule.nextStep }),
    ...(nextMs === null ? {} : { nextActionDueAt: msToWallInput(nextMs) }),
  };

  const line = (): string | null => {
    if (ruled !== null && ruled.ms === null) return ruled.beforeStart ? words.tooClose : words.passed;
    if (!own.has("nextActionDueAt") && nextMs === null && decisionMs !== null) return words.stepPassed;
    const names = RULED_FIELDS.filter((field) => filled[field] !== undefined);
    if (names.length < RULED_FIELDS.length) return names.length === 0 ? null : words.partly(names.map((field) => BOARD_COPY.drawer.fields[field].toLowerCase()));
    return ruled?.beforeStart === true ? words.sooner : words.filled;
  };
  return { filled, line: line() };
}

/** What a hold filled in by the rule will say, for whoever presses without
 *  scrolling to its dates; null while there is no decision date to say. */
export function holdSays(form: DrawerForm, nowMs: number): string | null {
  const decisionMs = wallInstant(form.decisionAt);
  if (decisionMs === null) return null;
  const nextMs = wallInstant(form.nextActionDueAt);
  return BOARD_COPY.drawer.holdRule.says(
    `${formatInlineDay(decisionMs, nowMs)}, ${formatWallTime(decisionMs)}`,
    nextMs === null ? null : formatInlineDay(nextMs, nowMs),
  );
}

// ---------------------------------------------------------------------------
// Whoever may set the rule is told once, on this device, that there can be one.
// A device that keeps nothing tells them again: storage never stops the drawer.
// ---------------------------------------------------------------------------

export function holdRuleToldKey(userId: string): string {
  return `venviewer:diary-hold-rule-told:${userId}`;
}

export function toldOfHoldRule(userId: string): boolean {
  try {
    return window.localStorage.getItem(holdRuleToldKey(userId)) !== null;
  } catch {
    return false;
  }
}

export function noteToldOfHoldRule(userId: string): void {
  try {
    window.localStorage.setItem(holdRuleToldKey(userId), "1");
  } catch {
    // A private window, or no room: it is said again next time.
  }
}
