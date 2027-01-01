import type {
  ConfigurationReviewStatus, PlanClass, PlanDecision, PlanDocumentV1, PlanReader, PlanViewReason, PlanWithheldSection,
} from "@omnitwin/types";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import type { PlanSendRequest } from "@omnitwin/types/plan-send";
import type { PlanListedText, PlanListedTextField } from "@omnitwin/types/plan-texts";
import type { StudioIssue, StudioPort } from "../../ports/index.js";
import type { OlderTableNumber, PlanStore } from "../../ports/studio-surface.js";
import type { PlanGuestSet } from "@omnitwin/types/plan-guests";
import type { Missing } from "./guest-merge.js";
import type { GuestsRecordV1, ReadGuests } from "./guests-record.js";
import type { Scope } from "./scope.js";

// ---------------------------------------------------------------------------
// The records on the device, as the saving half sees them: what it may ask of
// them, and the shapes that cross. The saving half never reads a record of
// Studio's itself. It asks for a look, and is given the document the records
// make; it asks for a version to be placed, and is told whether it was.
// ---------------------------------------------------------------------------

/** What the last good load said of the plan. Kept on the device, so that a copy opens with no network. */
export interface PlanAbout {
  readonly id: string;
  readonly code: string | null;
  readonly name: string;
  /** What decides who may open it: "preview" is a visitor's, which belongs to nobody yet. */
  readonly class: PlanClass;
  /** The platform's version when this was read. A copy may descend from an earlier one, or from one saved here since. */
  readonly revision: number;
  /** 1 while the plan's record is its rows, 2 once it is its document. */
  readonly format: 1 | 2;
  readonly guestCount: number;
  /** `name` is null in a record written before a plan could be sent from here. */
  readonly venue: { readonly id: string; readonly slug: string; readonly name: string | null };
  readonly space: {
    readonly slug: string; readonly name: string;
    readonly widthM: number; readonly lengthM: number; readonly heightM: number; readonly outline: unknown;
  };
  readonly reader: PlanReader;
  readonly mode: "edit" | "view";
  readonly viewReason: PlanViewReason | null;
  readonly reviewStatus: ConfigurationReviewStatus;
  readonly canWithdraw: boolean;
  /** How this person may send the plan to its venue now (6.1). This, and the three below the next two, are null in a record written before that could be done from here. */
  readonly canSend: "enquiry" | "review" | null;
  /** Whether a review leaves this person free to change the plan, as it does the venue's own admin and nobody else there. No, in such a record. */
  readonly changesUnderReview: boolean;
  /** Whether they may give out links that only show this plan. No, in a record written before that could be done from here. */
  readonly canShare: boolean;
  /** Whether this browser may put it in an account: it made the plan, and the plan is nobody's. No, in such a record. */
  readonly canClaim: boolean;
  /** How many hours after its last save it is removed, being nobody's with nothing that keeps it. Null for a plan that stays, and in such a record. */
  readonly removedAfterHours: number | null;
  /** When the venue answered, while the plan stands so: it asked for changes, or turned the plan down. Null where nobody recorded that, and for somebody who has only the link. */
  readonly answeredAt: string | null;
  /** When it went, while its review holds it. */
  readonly sentAt: string | null;
  /** Whether it was saved again after that. Null where nobody recorded which version went. */
  readonly savedSinceSent: boolean | null;
  /** The number of the venue's own version that went, while its review holds the plan, and of the one that it approved last. Null where there is none, where nobody recorded it, and in a record written before it was asked for. */
  readonly sentVersion: number | null;
  readonly approvedVersion: number | null;
  /** The last version that went to the venue with an enquiry: `revision` is null where the plan was saved again since, and `by` says which press it was: the digest of the key that this went under. Null where none went, for a reader who is not told, and in a record written before one could go from here. */
  readonly enquiry: { readonly at: string; readonly revision: number | null; readonly by: string; /** As for a review. */ readonly version?: number | undefined } | null;
  readonly limits: { readonly pieces: number; readonly bodyBytes: number };
  readonly decisions: readonly Decision[];
  readonly olderTableNumbers: readonly OlderTableNumber[];
  readonly tableNumbering: "agrees" | "differs" | "none";
}

/** What else of a plan stands on this device, by its keys alone: neither draft is the bridge's to read. */
export interface Beside {
  /** The older planner's draft of it under the reader's own account. */
  readonly olderOwn: boolean;
  /** The older planner's draft of it from before anybody signed in. That planner opens it only while the plan is a visitor's. */
  readonly olderNobodys: boolean;
  /** A room or an event that Studio keeps for itself. */
  readonly studioDraft: boolean;
}

/** A stored value the document does not carry as it is stored: the platform's own words for it, with the base of a stack member's stack. */
export type Decision = PlanDecision & { readonly memberOf: string | null };

/** The server's version a copy descends from. */
export interface PlanBase {
  readonly revision: number;
  /** As this reader was given it. */
  readonly digest: string;
  /** The digest of the same with every text a person wrote left out. Taking words out of a plan never changes it: another one at the same revision says that somebody wrote over the version in place. */
  readonly layout: string;
  /** How often words had been taken out of the plan when the copy was read. */
  readonly removals: number;
  readonly withheld: readonly PlanWithheldSection[];
  /** Every text of it a person wrote: once there is unsent work they are nowhere else on the device (3.7). Also the notes this device sent that its reader is not shown again, and what an event said while its reader was given it. */
  readonly texts: readonly PlanListedText[];
  /** The pieces whose note this reader was not given, and the token only a fresh load changes. */
  readonly heldIds: readonly string[];
  readonly heldToken: string;
  /** This copy was read without the plan's event, and its reader is given that by now. Absent where nobody says so. */
  readonly eventHeld?: true | undefined;
  /** The server's own times. */
  readonly savedAt: string;
  readonly checkedAt: string;
  /** This device made it: it is set aside before a server's copy replaces it (3.8). */
  readonly ownLastSave: boolean;
}

export interface UnansweredSave {
  readonly saveId: string;
  readonly expectedRevision: number;
  readonly digest: string;
  readonly texts: readonly PlanListedText[];
  /** Sent by "Keep mine", over a version the person had been shown. Until it is known to have landed the choice stands. */
  readonly chosen: boolean;
}

/** Why a version was set aside: whose it was, and which press or step did it. "nobodys": it was made here with nobody signed in, and is not called theirs. */
export type SetAsideWhy = "mine" | "theirs" | "nobodys" | "own-last-save" | "open-saved-version" | "unreadable";

export interface SetAsideNote {
  readonly id: string;
  readonly at: string;
  /** Never removed before this day. */
  readonly until: string;
  readonly why: SetAsideWhy;
}

/**
 * A text of the copy whose words the server may have taken out. `instead`: the text without somebody who is named in it,
 * where only they are in doubt. Null: all of it is, and what the plan has there by then takes its place. `own`: the
 * person has written it, over what stood there. While a record holds any, the plan takes no change: they answer first.
 */
export interface WordInDoubt { readonly id: string; readonly field: PlanListedTextField; readonly text: string; readonly instead: string | null; readonly own: boolean }

/**
 * A send to the venue that has no answer yet: what it stands for, the key that makes it one send however often it is
 * asked for, and when the person pressed. It is on the device before it leaves, and goes once its answer is known (6.1).
 */
export interface SendUnderWay extends PlanSendRequest { readonly key: string; readonly pressedAt: string }

/** The bridge's own record of a working copy (3.7). */
export interface BridgeRecordV1 {
  readonly v: 1;
  readonly about: PlanAbout;
  /** Null for records whose base was never recorded. */
  readonly base: PlanBase | null;
  /** Oldest first, at most twenty, all against one revision. */
  readonly unanswered: readonly UnansweredSave[];
  /** `texts`: what was on the server, or may have been, and is not in the base: of saves that nobody asks after any more, what a save of this device's own took off the plan, which an undo can bring back, whom a colleague has named in the plan since the copy was made, and what a person was asked about and has let stay. `any`: the id of one past twenty went, and from then on "none landed" counts as "cannot say" (4.4). */
  readonly dropped: { readonly any: boolean; readonly texts: readonly PlanListedText[] };
  readonly setAside: readonly SetAsideNote[];
  readonly inDoubt: readonly WordInDoubt[];
  /** The version of the server's that a choice is being asked about, for as long as it is not made. */
  readonly choice: { readonly revision: number; readonly digest: string } | null;
  /**
   * The copy is the person's to keep or let go though it may equal its base: they brought it back, or the server cannot
   * say what became of a save of it. "opened": it was made here with nobody signed in, and they have asked to see it.
   * Whose it is only they can say, so nothing of it is sent before they have, not even over the version it was made from.
   */
  readonly personDecides: boolean | "opened";
  /**
   * What this person has been given of the work made here with nobody signed in, as it stood then: the plan by its digest,
   * and what is beside it by another. It stands under nobody's name still, for whoever made it. What has not changed there
   * since is not named to them again. `later`: what is beside the plan is offered once they have kept the plan.
   */
  readonly fromNobody: { readonly plan: string | null; readonly rest: string | null; readonly later: boolean } | null;
  /** Null in a record written before a plan could be sent from here. */
  readonly sending: SendUnderWay | null;
}

/** A copy of nobody's work for a person who has asked to see it: of the plan alone where that waits, and otherwise of what is beside it. `given`: what they have been given with it. */
export interface Brings {
  readonly plan: boolean;
  readonly given: NonNullable<BridgeRecordV1["fromNobody"]>;
  /** With what is beside the plan: guests of theirs are joined to this person's, by Studio's number for the room. */
  readonly guests?: { readonly slot: string; readonly newId: () => string } | null;
}

/** A plan that was begun here, and when. `workedAt`: when it was last seen to change here with something in it, or null while nothing is. */
export interface BegunPlan { readonly planId: string; readonly at: string; readonly workedAt: string | null }

/** Which plan a reference names and which venue it is at, as the last good load said: a copy is found by it with no network. */
export interface KnownPlan { readonly planId: string; readonly code: string | null; readonly venueId: string }

/**
 * What Studio's record of the event has in it that would travel. "sent": it goes with the plan. "here": this reader was
 * given the plan without its event, and what stands here is their own, or was the plan's while they were given it.
 */
export type EventHere = "none" | "sent" | "here";

export type ComposeResult =
  | {
    readonly kind: "document";
    readonly document: PlanSentDocumentV1;
    readonly digest: string;
    readonly pieces: number;
    readonly texts: readonly PlanListedText[];
    /** Texts on the device that the document leaves out: notes that the server has and does not show to this reader, and an event's that is "here" (4.6). */
    readonly keptTexts: readonly PlanListedText[];
    readonly carriesNote: boolean;
    readonly event: EventHere;
  }
  /** A fault, not an edit. Nothing is sent, and the plan is loaded again (4.1; rows 16, 22, 44). */
  | { readonly kind: "fault"; readonly fault: "room-missing" | "room-unreadable" | "room-not-placed" | "groups-unreadable" | "count-unreadable" | "event-unreadable" }
  /** The work is kept, and not sent until it changes (4.5; rows 39, 41, 63). Paths, never a value. Its texts are named as a document's are, because words taken out of the plan are taken out of it too. */
  | {
    readonly kind: "refused";
    readonly why: "field-not-named" | "local-id" | "invalid" | "held-piece-missing";
    readonly paths: readonly string[];
    readonly pieces: number;
    readonly texts: readonly PlanListedText[];
    readonly keptTexts: readonly PlanListedText[];
    readonly event: EventHere;
  };

/** What stands under a scope at one moment. Looking writes nothing. */
export interface DeviceLook {
  /** Of the exact texts read: the same texts have the same mark, and no others do. */
  readonly mark: string;
  readonly bridge: { readonly kind: "none" } | { readonly kind: "record"; readonly record: BridgeRecordV1 } | { readonly kind: "unreadable" };
  /** The document Studio's records make; null where this scope has nothing at all, neither a room nor a record of the bridge's. With only the bridge's record there it is the fault `room-missing`: a room that is gone is never an empty plan. */
  readonly copy: ComposeResult | null;
  /** When Studio last wrote the room, by the device's own clock: for a line of text. */
  readonly writtenAt: string | null;
  /** What this scope has that stays on the device, by the names of names.ts: whole records, and what of the event's is not sent. */
  readonly names: readonly string[];
  /** Whether the device gives the copy back, or only this tab's memory does. */
  readonly keptOn: "device" | "tab";
}

/** What stands under a scope of the plan's guests. Looking writes nothing. */
export interface GuestsLook {
  /** Of the exact texts read, as a look's. */
  readonly mark: string;
  readonly record: ReadGuests;
  /** Whom Studio's own records name. */
  readonly here: PlanGuestSet | "guests-unreadable";
  readonly missing: Missing;
  /** The event's own date, as the plan has it here. */
  readonly eventDate: string | null;
  /** The day on which all of it went from this device, until somebody has been told. */
  readonly wentOn: string | null;
  /** What Studio keeps in the same two records and no plan takes along: names that were given to tables, and who is not to sit together. */
  readonly beside: { readonly tables: boolean; readonly apart: boolean };
  readonly keptOn: "device" | "tab";
}

/** A set of guests to stand in Studio's records from now on, and the bridge's record of it. Without a set, that record alone. */
export interface PlacingGuests {
  readonly scope: Scope;
  /** The mark of the look this was judged from. If other texts stand there now, nothing is written. */
  readonly over: string;
  readonly slot: string;
  readonly set?: PlanGuestSet;
  /** Null: this device knows of no guests that are kept with the plan. */
  readonly record: GuestsRecordV1 | null;
  /** Names were taken away for somebody who asked, or after their day: this tab forgets what it could bring them back with. */
  readonly removal?: boolean;
}

/** A text to be other words from now on, or none. */
export interface TextEdit { readonly id: string; readonly field: PlanListedTextField; readonly text: string | null }

export interface Placing {
  readonly scope: Scope;
  /** The mark of the look this was judged from. If other texts stand there now, nothing is written (3.7, item 2). */
  readonly over: string;
  readonly put:
    | { readonly kind: "document"; readonly document: PlanDocumentV1; readonly savedAt: string }
    /** A version set aside, as it was kept. */
    | { readonly kind: "version"; readonly id: string };
  readonly record: BridgeRecordV1;
  /** Before Studio starts, this tab's memory will do where the device keeps nothing. Just before a reload it would go with the page: then the answer is "refused", and nothing is changed. */
  readonly orInTab: boolean;
}

/** Of a document that is not to be placed: what Studio's own reading refuses of it. */
export type Shown = { readonly ok: true } | { readonly ok: false; readonly issues: readonly StudioIssue[] };

/** A version set aside, as it is asked for by the ones who read or reword it. `texts` are all its listed texts, a note of a held piece among them. */
export interface VersionAside { readonly id: string; readonly record: BridgeRecordV1; readonly texts: readonly PlanListedText[] }

/** What one tab leaves for the others at the same plan: "told", what the sending tab knows of the saving; "asked", a press made in another. */
export type Said = "told" | "asked";

/**
 * The device's records, for the saving half. Every write is read back and compared before it counts as made, and
 * every call that changes several records changes all of them or none. Where the device will not keep a change, every
 * record of the plan's is this tab's from then on, as they stand at that moment and the bridge's own with them, and a
 * look says so: a copy in a tab is never judged by what another tab has recorded since. No call throws and no promise
 * of these rejects: what could not be done is an answer.
 */
export interface DeviceRecords {
  known(ref: string): KnownPlan | null;
  remember(plan: KnownPlan): void;
  /** The plans that this person, or nobody, began here, the newest first. */
  begun(person: string): readonly BegunPlan[];
  /** These are all of them from now on. False when the device did not keep it. */
  begunAre(person: string, plans: readonly BegunPlan[]): boolean;
  /** The last person the sign-in library named here who has not signed out since; null for nobody (3.5). */
  lastPerson(): string | null;
  rememberPerson(person: string | null): void;

  /** Whether Studio's own reading takes the document as a room record. */
  shows(document: PlanDocumentV1, studio: Pick<StudioPort, "decode">): Shown;
  look(scope: Scope): DeviceLook;
  /** The bridge's own record, and nothing of Studio's. False when the device did not give it back; it is this tab's then, unless `orInTab` is false. */
  write(scope: Scope, record: BridgeRecordV1, orInTab?: boolean): boolean;
  /** Only before Studio starts, or just before a reload the bridge makes (3.7). The tab's undo records go with it. */
  place(placing: Placing): "placed" | "moved" | "refused";
  /**
   * Some texts of the copy reworded, with the bridge's record made from what the copy then is: the same two moments,
   * the same three answers, and the same rule for this tab's memory. The tab's undo records go with it. With no edits the
   * copy stays as it is, also one that cannot be read or is not there, and only the record is written.
   */
  rewrite(scope: Scope, over: string, edits: readonly TextEdit[], record: (copy: ComposeResult) => BridgeRecordV1, orInTab: boolean): "placed" | "moved" | "refused";
  /** The plan's guests, as this device has them. `slot`: Studio's number for the room. */
  guests(scope: Scope, slot: string): GuestsLook;
  /** Never in this tab's memory alone while the plan's copy is the device's: names are no reason to take that from it. Every open page is told, as of another tab's change. */
  placeGuests(placing: PlacingGuests): "placed" | "moved" | "refused";
  /** The copy with every id renewed, written under a new plan's scope: all of it on the device, or none of it anywhere. This scope is left as it was. */
  renewInto(from: Scope, to: Scope, record: BridgeRecordV1, newId: () => string): boolean;
  /**
   * A copy of what stands under one scope put under another of the same plan, as long as both are as they were looked at
   * (`over`, their marks). `plan`: the plan's own records and the bridge's with them, in place of what is there. Without it,
   * the notes of the versions set aside, and of the records that are never sent each that the other scope has none of.
   * Nothing leaves the first scope; false when nothing was brought.
   */
  bringInto(from: Scope, to: Scope, brings: Brings, over: readonly [string, string]): boolean;
  /** What a scope holds beside its plan, the records that are never sent and the versions set aside, by a digest that lasts. Null where it holds neither. */
  restOf(scope: Scope): string | null;
  /** Every record under the scope of a plan that was to be made, and was not. */
  drop(scope: Scope): void;
  /** The named ids renewed where they stand, in one transaction, or none of them. The tab's undo records go with it. */
  renew(scope: Scope, ids: readonly string[], newId: () => string): boolean;

  /** The copy as it stands, or a version of the server's. Kept and read back, or the answer is null and nothing was kept. */
  setAside(scope: Scope, note: SetAsideNote, version: { readonly kind: "copy" } | { readonly kind: "server"; readonly document: PlanDocumentV1; readonly record: BridgeRecordV1 }): Promise<{ readonly mark: string } | null>;
  versionsAside(scope: Scope): Promise<readonly VersionAside[]>;
  /** Every version of one scope under another of the plan's as well, until the day it is promised to. False when one could not be kept there: what was kept by then stays until its day, because another tab may have put it there. */
  copyAside(from: Scope, to: Scope, ids: readonly string[]): Promise<boolean>;
  rewriteAside(scope: Scope, id: string, edits: readonly TextEdit[], record: BridgeRecordV1): Promise<boolean>;
  /** Once a version has been brought back it is the working copy, and is no longer aside. */
  forgetAside(scope: Scope, id: string): Promise<void>;

  /** Whether this device holds the older planner's draft of the plan, and a draft of Studio's own. Presence only: neither is read. */
  beside(planId: string, person: string): Beside;
  say(scope: Scope, what: Said, text: string): void;
  said(scope: Scope, what: Said): string | null;
  /** `catchUp`: whatever other tabs have written that this page has not been told of, it is told now. True where Studio had shown an older plan than the one on this device. */
  openStore(options: StoreOptions): { readonly store: PlanStore; readonly tab: PlanStore; catchUp(): boolean; end(): void };
}

export interface StoreOptions {
  readonly scope: Scope;
  readonly held: { readonly token: string; readonly ids: readonly string[] };
  /** Whether nothing may be written now, or not under this name of Studio's. */
  readonly readOnly: (name?: string) => boolean;
  /** Once for each committed change of this page's Studio code: never for one rolled back, never when every record is as it was. */
  readonly onCommit: (names: readonly string[]) => void;
  readonly onKeptOn: (keptOn: "device" | "tab") => void;
  /** Another tab wrote these of Studio's records, or one of the bridge's own: that of the plan ("bridge"), that of its guests ("guests"). "taken": names were taken out of them for good. Or everything went. */
  readonly onOtherTab: (names: readonly string[], cleared: boolean) => void;
  readonly onSaid: (what: Said, text: string) => void;
}
