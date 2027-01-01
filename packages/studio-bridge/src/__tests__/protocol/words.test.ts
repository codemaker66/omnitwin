import { describe, expect, it } from "vitest";
import { ACTION_IDS } from "../../ports/studio-surface.js";
import * as words from "../../core/protocol/words.js";
import { statusOf } from "../../core/protocol/status.js";
import { opened } from "../../core/protocol/step.js";
import { phaseOf } from "../../core/protocol/phase.js";
import { canTakeThePlaceOf } from "../../core/protocol/history-sheet.js";
import type { BridgeState, Cause, Reason } from "../../core/protocol/state.js";
import { loadedOf, newRecord } from "../../core/protocol/loaded.js";
import { annasPlan, PLAN } from "../../model/protocol/made-up.js";
import { handle, tokenOf } from "../../model/protocol/server.js";
import { PlanEnvelopeV1Schema } from "@omnitwin/types";

const NOW = "2026-12-24T14:05:00.000Z";
const LATER = Date.parse("2026-12-24T15:00:00.000Z");
const { answer } = handle(annasPlan(), { what: "load", ref: PLAN, auth: { token: tokenOf("anna"), claimSecret: null } }, "anna", NOW);
const loaded = loadedOf(PlanEnvelopeV1Schema.parse((answer as { readonly json: { readonly data: unknown } }).json.data));

/** An open plan with work the platform has not confirmed, and whatever a case is about. */
function state(more: Partial<BridgeState> = {}): BridgeState {
  const first = opened({ ref: PLAN, person: "anna", known: null, online: true, visible: true, locks: false, client: { bridge: "1", studio: "1" } }, NOW).state;
  const { readOnly = null } = more;
  const record = newRecord({ ...loaded.about, viewReason: readOnly === "sent" || readOnly === "approved" || readOnly === "saving-not-open" ? readOnly : null }, loaded.base);
  const all: BridgeState = { ...first, started: true, flight: null, record, copy: { digest: "another", mark: "", pieces: 2, event: "none", brief: null }, ...more };
  return { ...all, ...phaseOf(all) };
}
const saved = (more: Partial<BridgeState> = {}): BridgeState => state({ copy: { digest: loaded.base.digest, mark: "", pieces: 2, event: "none", brief: null }, ...more });
const stopped = (cause: Cause, reason: Reason | null = null): BridgeState => state({ stopped: { cause, reason } });
const said = (from: BridgeState): string => {
  const { words: short, detail } = statusOf(from, LATER);
  return detail === null ? short : `${short} | ${detail}`;
};

describe("an earlier version takes the place of the plan as it is saved, and of nothing else (contract 6.6)", () => {
  it.each<[string, BridgeState, boolean]>([
    ["nothing is under way", saved(), true],
    ["work is not saved yet", state(), false],
    ["a press is being carried out", saved({ pressing: "restore" }), false],
    ["saving is closed", saved({ stopped: { cause: "saving-not-open", reason: null } }), false],
    ["the page waits to be loaded again", saved({ reload: "newer" }), false],
    ["the venue has it", saved({ readOnly: "sent" }), false],
  ])("%s", (_, from, may) => {
    expect(canTakeThePlaceOf(from)).toBe(may ? loaded.base.revision : null);
  });
});

describe("every state and cause has exactly its words (contract 5.1)", () => {
  it.each<[string, BridgeState, string]>([
    ["opening", state({ started: false }), "Opening"],
    ["saved", saved(), "Saved"],
    ["saving", state(), "Saving"],
    ["offline", state({ online: false }), "Offline: kept on this device"],
    ["unreachable", state({ silent: true }), "Offline: kept on this device"],
    ["paused", state({ paused: true }), "Saving is paused for a moment. Kept on this device."],
    ["saving not open", stopped("saving-not-open"), "Not saved: kept on this device | Changes stay on this device"],
    ["signed out", stopped("signed-out"), "Not saved: kept on this device | Your sign-in has ended. Changes save when you sign in."],
    ["a sign-in the platform refused", stopped("signed-out", { kind: "said", sentence: "Confirm your email address first." }), "Not saved: kept on this device | Confirm your email address first."],
    ["no access", stopped("no-access"), "Not saved: kept on this device | You can no longer change this plan."],
    ["gone", stopped("gone"), "Not saved: kept on this device | This plan is no longer on Venviewer."],
    ["sign in, or not found", stopped("sign-in-or-not-found"), "Not saved: kept on this device | This plan was not found. If it is saved to an account, sign in to save these changes."],
    ["too many pieces", stopped("too-large", { kind: "pieces", pieces: 1012, limit: 1000 }), "Not saved: kept on this device | This plan has 1,012 pieces. Venviewer keeps up to 1,000. Remove 12 to save."],
    ["too large", stopped("too-large", { kind: "size", bytes: 2_100_000, limit: 2_000_000 }), "Not saved: kept on this device | This plan is too large to save from here: 2,051 KB, and Venviewer takes up to 1,954 KB."],
    ["pieces outside the room", stopped("refused", { kind: "placement", pieces: 3 }), "Not saved | 3 pieces are outside the room as Venviewer has it. Move them in to save."],
    ["a held piece removed", stopped("refused", { kind: "held" }), "Not saved | A piece with a note that cannot be shown here was removed. Put it back to save."],
    ["somebody else's note in the way", stopped("refused", { kind: "note-there" }), "Not saved: kept on this device | The other version has a note that cannot be shown here, and yours would take its place. Show the other version to go on."],
    ["a document it cannot be saved as", stopped("refused", { kind: "document" }), "Not saved: kept on this device | This plan could not be saved as it is. Nothing is lost."],
    ["records gone", stopped("refused", { kind: "fault" }), "Not saved | This device’s records of the plan are missing or cannot be read. Reload to open the plan again."],
    // Nothing of it is kept anywhere, and no sign-in would save it.
    ["records gone, and then the sign-in", { ...stopped("sign-in-or-not-found"), reload: "fault" }, "Not saved | This plan was not found. If it is saved to an account, sign in to open it."],
    ["records gone, and then the plan", { ...stopped("gone"), reload: "fault", keptOn: "tab" }, "Not saved | This plan is no longer on Venviewer."],
    ["changed elsewhere", state({ record: { ...newRecord(loaded.about, loaded.base), choice: { revision: 2, digest: "x" } }, told: { revision: 2, at: "2026-12-24T14:05:00.000Z", by: "Cara" } }),
      `Changed elsewhere | Cara changed this plan at ${words.moment("2026-12-24T14:05:00.000Z", LATER)}. Your changes are only on this device until you choose. Cara’s version stays in “Earlier versions”, without its notes.`],
    ["changed elsewhere, and nobody says by whom or when", state({ record: { ...newRecord(loaded.about, loaded.base), choice: { revision: 2, digest: "x" } } }),
      "Changed elsewhere | This plan was changed elsewhere. Your changes are only on this device until you choose. The other version stays in “Earlier versions”, without its notes."],
    ["changed elsewhere twice", state({ record: { ...newRecord(loaded.about, loaded.base), choice: { revision: 3, digest: "x" } }, told: { revision: 3, at: "2026-12-24T14:05:00.000Z", by: null } }),
      `Changed elsewhere | This plan was changed at ${words.moment("2026-12-24T14:05:00.000Z", LATER)}. 2 versions have been saved since the one you changed. Your changes are only on this device until you choose. The other version stays in “Earlier versions”, without its notes.`],
    ["changed elsewhere, and what is known is of a version before it", state({ record: { ...newRecord(loaded.about, loaded.base), choice: { revision: 3, digest: "x" } }, told: { revision: 2, at: "2026-12-24T14:05:00.000Z", by: "Cara" } }),
      "Changed elsewhere | This plan was changed elsewhere. 2 versions have been saved since the one you changed. Your changes are only on this device until you choose. The other version stays in “Earlier versions”, without its notes."],
    ["sent to the venue", state({ readOnly: "sent" }), "Changed elsewhere | This plan was sent to the venue, so it cannot be changed now. Your changes since then are kept on this device."],
    ["approved", state({ readOnly: "approved" }), "Changed elsewhere | This plan is approved, so it cannot be changed now. Your changes since then are kept on this device."],
    ["view only: sent", saved({ readOnly: "sent" }), "With The venue · view only"],
    ["view only, and what it was closed for is over", { ...saved({ readOnly: "sent" }), record: newRecord(loaded.about, loaded.base), reload: "opened" }, "View only | This plan can be changed again. Reload to change it."],
    ["view only: saving is not open", saved({ readOnly: "saving-not-open" }), "View only: saving is not open yet"],
  ])("%s", (_name, from, expected) => {
    expect(said(from)).toBe(expected);
  });
});

describe("where the work is kept", () => {
  it("with only this tab holding it, no line says that the device does", () => {
    const every: readonly BridgeState[] = [
      state({ online: false }), state({ paused: true }), stopped("signed-out"), stopped("gone"), stopped("saving-not-open"), stopped("refused", { kind: "placement", pieces: 1 }), stopped("refused", { kind: "held" }), stopped("refused", { kind: "document" }),
      state({ readOnly: "sent" }), state({ record: { ...newRecord(loaded.about, loaded.base), choice: { revision: 2, digest: "x" } } }), state({ notice: { kind: "restored", at: null } }), state({ notice: { kind: "not-made", known: true, after: null } }), state({ notice: { kind: "not-made", known: true, after: "2026-12-24T14:05:00.000Z" } }), state({ notice: { kind: "not-made", known: false, after: null } }),
    ];
    for (const from of every) {
      const text = said({ ...from, keptOn: "tab" });
      expect(text).not.toMatch(/on this device|Nothing is lost/u);
      if (from.phase !== "saving") expect(text).toMatch(/in this tab/u);
    }
  });
});

describe("the words themselves", () => {
  const sentences = (value: unknown, given: readonly unknown[] = [2, 1, true]): readonly string[] => {
    if (typeof value === "string") return [value];
    if (typeof value === "function") return sentences((value as (...given: readonly unknown[]) => unknown)(...given), given);
    return typeof value === "object" && value !== null ? Object.values(value).flatMap((one) => sentences(one, given)) : [];
  };
  const { STATE_WORDS, REASON_WORDS, CHANGED_WORDS, NOTICE_WORDS, ASIDE_WORDS, RELOAD_WORDS, READ_ONLY_WORDS, ACTION_WORDS, RESTORE_WORDS, SEND_WORDS, SEND_STOPPED_WORDS, SEND_UNKNOWN_WORDS, GUEST_WORDS } = words;
  const { wordsInDoubt, ...REASONS } = REASON_WORDS;
  const { wordsChanged, ...NOTICES } = NOTICE_WORDS;
  /** Where words of a plan can stand: on pieces, in its event, and in both. */
  const PLACES = [{ pieces: 1, event: false }, { pieces: 2, event: false }, { pieces: 0, event: true }, { pieces: 2, event: true }];
  const { date, noDate, ...SENDING } = SEND_WORDS;
  const MORE = [[], [SEND_WORDS.order], [SEND_WORDS.guests, SEND_WORDS.order, SEND_WORDS.exclusive]];
  const ofEvent = MORE.flatMap((more) => [date("Saturday 2 October 2027", more), noDate(more)]);
  const ofSending = [...sentences({ SENDING, SEND_STOPPED_WORDS, SEND_UNKNOWN_WORDS }, ["the venue", "14:31"]), ...ofEvent];
  const all = [...sentences({ STATE_WORDS, REASONS, inDoubt: PLACES.map((where) => wordsInDoubt(where, ["Mary Smith"], 0)), CHANGED_WORDS, NOTICES, changed: PLACES.map(wordsChanged), ASIDE_WORDS, RELOAD_WORDS, READ_ONLY_WORDS, ACTION_WORDS, RESTORE_WORDS }), ...ofSending];
  const ofGuests = [...sentences({ GUEST_WORDS: { ...GUEST_WORDS, moved: [GUEST_WORDS.moved("Rory", "Isla"), GUEST_WORDS.moved(null, "Isla")] } }, [2, true]), ...sentences({ seats: GUEST_WORDS.seats, movedMore: GUEST_WORDS.movedMore }, [1])];

  it("are plain: no praise, no apology, no exclamation, and none of the building's own terms", () => {
    expect(all.length).toBeGreaterThan(60);
    for (const text of [...all, ...ofGuests]) expect(text).not.toMatch(/!|\b(sorry|oops|great|perfect|successfully|please|error|sync|conflict|revision|server|bridge|digest|payload|token)\b/iu);
  });

  it("of guests, each says where their names are, and with only this tab holding them none says that the device does", () => {
    expect(ofGuests.length).toBeGreaterThan(45);
    const { stopped, only, some, tooLate } = GUEST_WORDS;
    for (const text of [only, some, tooLate, ...Object.values(stopped)]) expect(words.inThisTab(text)).not.toMatch(/on this device/u);
    // Whoever reads them is a guest's host, and nobody's record.
    for (const text of ofGuests) expect(text).not.toMatch(/\b(data|record|store|stored|user|personal|delete|deleted|expire|expires|policy|consent)\b/iu);
  });

  it("of a send, none names the way it goes", () => {
    expect(ofSending.length).toBeGreaterThan(35);
    for (const text of ofSending) expect(text).not.toMatch(/\b(email|message|review|enquiry|submit|submitted|request|key|version)\b/iu);
  });

  it("only what comes after it names an email, and beside that the page, which says it whether one arrives or not", () => {
    const next = Object.values(words.SEND_NEXT_WORDS);
    expect(next.filter((text) => !/\bpage\b/u.test(text))).toEqual([]);
    for (const text of next) expect(text).not.toMatch(/!|\b(please|enquiry|submit|submitted|request|server|soon|shortly)\b/iu);
  });

  it("while nobody knows whether a plan went, none says that it did, and none that it did not", () => {
    const { goes, goesOn, whether, carriesOn, sending, noAnswer, button } = SEND_WORDS;
    for (const text of [button("Trades Hall"), goes("Trades Hall"), goesOn("Trades Hall"), whether("Trades Hall"), carriesOn, sending, noAnswer, ...Object.values(SEND_UNKNOWN_WORDS)]) expect(text).not.toMatch(/^Sent\b|\bnot sent\b|\bwas(?:n't| not) sent\b|\bis with\b|\bnot with\b/iu);
    expect([noAnswer, ...Object.values(SEND_UNKNOWN_WORDS)].filter((text) => !/may have gone|whether/u.test(text))).toEqual([]);
  });

  it("a control has its words for each action there is", () => {
    expect(Object.keys(words.ACTION_WORDS).sort()).toEqual([...ACTION_IDS].sort());
  });

  it("one piece is a piece, and two are pieces", () => {
    expect([words.REASON_WORDS.outside(1), words.REASON_WORDS.outside(0), words.NOTICE_WORDS.wordsChanged({ pieces: 1, event: false }), words.REASON_WORDS.wordsInDoubt({ pieces: 2, event: false }, ["Mary Smith"], 0)]).toEqual([
      "1 piece is outside the room as Venviewer has it. Move it in to save.", "Some pieces are outside the room as Venviewer has it. Move them in to save.",
      "Words were removed from 1 piece for privacy.", "Words on 2 pieces may have been removed from this plan for privacy: “Mary Smith”. Do they stay?",
    ]);
  });

  it("words that went from the event are said to be there, and beside those on pieces in one sentence", () => {
    const [inEvent, inBoth] = [{ pieces: 0, event: true }, { pieces: 3, event: true }];
    expect([words.NOTICE_WORDS.wordsChanged(inEvent), words.NOTICE_WORDS.wordsChanged(inBoth), words.REASON_WORDS.wordsInDoubt(inEvent, ["Mary Smith"], 0), words.REASON_WORDS.wordsInDoubt(inBoth, ["Mary Smith"], 0)]).toEqual([
      "Words were removed from the event details for privacy.", "Words were removed from 3 pieces and the event details for privacy.",
      "Words in the event details may have been removed from this plan for privacy: “Mary Smith”. Do they stay?", "Words on 3 pieces and in the event details may have been removed from this plan for privacy: “Mary Smith”. Do they stay?",
    ]);
  });

  it("the words that are asked about are named, each on one line, and of a long note its beginning", () => {
    expect(words.REASON_WORDS.wordsInDoubt({ pieces: 5, event: false }, ["Mary\n Smith", `${"a".repeat(99)} long`, "three"], 1_002)).toBe(
      `Words on 5 pieces may have been removed from this plan for privacy: “Mary Smith”, “${"a".repeat(99)}…”, “three” and 1,002 more. Do they stay?`,
    );
  });

  it("a moment is a time today, a day this week, and a date past that", () => {
    const at = (iso: string): string => words.moment(iso, LATER);
    expect([at("2026-12-24T14:05:00.000Z"), at("2026-12-22T14:05:00.000Z"), at("2026-12-01T14:05:00.000Z")]).toEqual([
      expect.stringMatching(/^\d\d:05$/u), expect.stringMatching(/^Tuesday \d\d:05$/u), expect.stringMatching(/^1 December \d\d:05$/u),
    ]);
  });

  it("a line about a send can stand for days, and says the day as a person would", () => {
    const { SEND_WORDS: { went }, SEND_STOPPED_WORDS: stops } = words;
    const lines = (iso: string): readonly string[] => {
      const when = words.whenOf(iso, LATER);
      return [went("Trades Hall", when), stops["not-finished"]("Trades Hall", when)].map((line) => line.replace(/\d\d:05/u, "14:05"));
    };
    expect(["2026-12-24T14:05:00.000Z", "2026-12-22T14:05:00.000Z", "2026-12-01T14:05:00.000Z"].map(lines)).toEqual(["today at 14:05", "on Tuesday at 14:05", "on 1 December at 14:05"].map((when) => [
      `Sent to Trades Hall ${when}`, `This plan is not with Trades Hall. A send ${when} was not finished.`,
    ]));
  });

  it("the question before an earlier room is brought back says which notes will be deleted, and nothing where none will", () => {
    const { bringAsks } = words.HISTORY_WORDS, asked = "Bring this room back? It takes the place of what stands there now, and that stays in this list.";
    expect([0, 1, 2, 1200].map(bringAsks)).toEqual([asked, `${asked} One note will be permanently deleted.`, `${asked} 2 notes will be permanently deleted.`, `${asked} 1,200 notes will be permanently deleted.`]);
  });
});
