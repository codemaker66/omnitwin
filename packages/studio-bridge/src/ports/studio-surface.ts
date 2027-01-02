import type { PlanReader, PlanWithheldSection } from "@omnitwin/types";
import type { Decision } from "../core/records/types.js";

// ---------------------------------------------------------------------------
// What Studio is handed, and nothing more of the bridge than this. Studio is
// plain JavaScript: these are the shapes its builder codes against, written
// out for him in the interface the two sides keep. The words of a status and
// of an outcome are the bridge's; Studio prints them as they are.
// ---------------------------------------------------------------------------

export type OutcomeKind = "plan" | "empty" | "refused" | "no-access" | "not-found" | "unreachable" | "newer" | "other-planner" | "not-begun" | "begun-before";
/**
 * "device": what the server gave could not be kept and read back here, so Studio is not started on it.
 * "sign-in-unchecked": nobody could say who asks, neither the sign-in library here nor the platform.
 * "too-many": the platform gives out no more plans to this network for a minute, or makes no more for it for a while.
 * "closed": plans cannot be made now, by anybody.
 */
export type OutcomeCode = "" | "device" | "sign-in-unchecked" | "not-yours" | "sign-in" | "not-found" | "sign-in-or-not-found" | "offline" | "server" | "too-many" | "unsupported" | "room-not-furnished" | "closed";

/** The twenty-four things a person can be offered: a closed list. */
export const ACTION_IDS = [
  "mine", "theirs", "restore", "open-saved-version", "reload", "retry", "sign-in", "open-without-sign-in",
  "keep-as-new-plan", "withdraw-and-keep", "withdraw", "show-sent-plan", "words-stay", "words-go", "open-device-draft",
  "open-earlier-planner", "continue-here", "bring-along", "to-account", "go-home", "reply", "new-plan", "open-begun",
  "see-what-went",
] as const;
export type ActionId = (typeof ACTION_IDS)[number];
export interface Action { readonly id: ActionId; readonly label: string }

/** A row and a reason, never a value. */
export interface Issue {
  /** Studio's own zero-based row; -1 for the room. */
  readonly index: number;
  readonly id: string | null;
  readonly memberOf: string | null;
  /** Studio's reading refused it, or the platform's read had to replace a stored number. */
  readonly source: "studio" | "bridge";
  readonly reason: string;
  readonly field: string | null;
}

export type ReadOnlyReason =
  | "sent" | "in-review" | "approved" | "archived" | "snapshot" | "saving-not-open"
  | "refused-layout" | "newer-document" | "too-many-pieces" | "older-table-numbers" | "words-in-doubt";

export interface Status {
  readonly state: "opening" | "saved" | "saving" | "not-saved" | "changed-elsewhere" | "view-only";
  readonly cause: string | null;
  readonly words: string;
  readonly detail: string | null;
  readonly keptOn: "device" | "tab";
  /** Standing lines, one for each kind of record that stays on this device. */
  readonly deviceOnly: readonly string[];
  /** For as long as two versions wait for the person's choice: the one thing on the page that cannot wait. `detail` says the same, for a page that has no other place for it. */
  readonly asks: { readonly words: string; readonly lines: readonly string[] } | null;
  readonly actions: readonly Action[];
  readonly readOnly: { readonly reason: ReadOnlyReason; readonly words: string } | null;
  readonly reloadOffered: boolean;
  readonly since: string;
}

/** Sending the plan to its venue, as it stands. Studio draws it as it is, and never names the way a plan is sent. */
export interface Sending {
  /** The button's words; null when no button stands. */
  readonly button: string | null;
  /** The venue has what is on the screen already: the button is there for whoever wants it, and asks nobody to press it. */
  readonly isThere: boolean;
  /** Null while the form is shut. The bridge opens it again by itself when there is something to read. */
  readonly form: SendingForm | null;
  /** What the venue has answered, for as long as the plan stands so; null when it has not. */
  readonly answer: VenueAnswered | null;
}
/** Shown at the plan's line, and again after every reload, until the plan is sent once more or taken back. */
export interface VenueAnswered {
  readonly words: string;
  /** What the venue wrote, as it wrote it: text and nothing else, with line breaks, and up to 2,000 characters long. */
  readonly note: string | null;
  /** In its place while it has not been read here. */
  readonly missing: string | null;
  /** They have approved it, and nobody has saved a change since: what is on the page is what they approved. */
  readonly approved: boolean;
  /** They approved it, and it was changed after that. Stands with `words`, as loud as they do. */
  readonly changed: string | null;
  /** To the version that they have approved, by `choose`. Null where there is no other, or it cannot be shown. */
  readonly see: Action | null;
}
/** The button and the sheet of "Earlier versions", as they are shown. */
export interface History {
  /** The button's words; null when no button stands. */
  readonly button: string | null;
  /** Null while it is shut. */
  readonly sheet: HistorySheet | null;
}
export interface HistorySheet {
  readonly title: string;
  readonly lines: readonly string[];
  /** The newest first; null while nobody has read them here. */
  readonly entries: readonly HistoryLine[] | null;
  /** Beneath the last of them, once it is the last: where the list begins, and what is not in it. */
  readonly ends: string | null;
  /** On a button that calls `more`; null when there are none further back. */
  readonly moreWords: string | null;
  /** The version they look at, in place of the list. */
  readonly version: HistoryVersion | null;
  /** What is under way, beside the sign of something that works. */
  readonly working: string | null;
  /** To be heard as well as seen. */
  readonly problem: string | null;
  /** On a button that calls `open` once more; null when there is nothing to read again. */
  readonly againWords: string | null;
  readonly closeWords: string;
  /** Carried out by `choose`. */
  readonly actions: readonly Action[];
}
export interface HistoryLine {
  readonly revision: number;
  readonly when: string;
  readonly who: string;
  /** What stood in the room. */
  readonly holds: string;
  /** Whether it is how the plan stands now, was sent, approved or brought back. */
  readonly marks: readonly string[];
  /** Between this one and the next below it: that versions are missing there. */
  readonly gap: string | null;
  /** On a button that shows each save of this sitting, or puts them away again; null where there was one. */
  readonly savesWords: string | null;
  /** Those saves, newest first, while they are shown. */
  readonly saves: readonly HistoryLine[] | null;
}
export interface HistoryVersion {
  readonly revision: number;
  readonly title: string;
  readonly lines: readonly string[];
  /** The room as Studio keeps one, to be drawn from. Studio writes it down nowhere. */
  readonly room: string;
  readonly backWords: string;
  /** Null when it cannot be brought back now; `lines` then say why. */
  readonly bringWords: string | null;
  /** Asked before `bringBack`. */
  readonly bringAsks: string;
}
/** The button and the sheet of "Share this plan", as they are shown (6.5). */
export interface Sharing {
  /** The button's words; null when no button stands. */
  readonly button: string | null;
  /** Null while it is shut. */
  readonly sheet: SharingSheet | null;
}
export interface SharingSheet {
  readonly title: string;
  readonly lines: readonly string[];
  /** The ones that work, newest first; null while nobody has read them here. */
  readonly links: readonly SharedLink[] | null;
  /** What is under way, beside the sign of something that works. */
  readonly working: string | null;
  /** What the last press came to, when it came to what they wanted. To be heard as well as seen, and `problem` too. */
  readonly news: string | null;
  readonly problem: string | null;
  /** Null when no link can be made now. */
  readonly makeWords: string | null;
  /** On a button that calls `open` once more; null when there is nothing to read again. */
  readonly againWords: string | null;
  /** The plan on paper, below the links; null once the plan is not theirs to share. */
  readonly paper: SharingPaper | null;
  /** The plan itself on another device, below the paper; null once the plan is not theirs to share. */
  readonly address: SharingAddress | null;
  readonly closeWords: string;
  /** Carried out by `choose`. */
  readonly actions: readonly Action[];
}
/** The plan's own address (6.5). Unlike a link that only shows the plan, it opens the plan itself. */
export interface SharingAddress {
  readonly title: string;
  /** What whoever hands it on has to know first; null where the address lets nobody in who could not open the plan without it. */
  readonly first: string | null;
  /** Whom it opens for, and what they may do there. */
  readonly line: string;
  /** To be read out or typed, where the plan has a short code. */
  readonly words: string;
  /** To be copied. */
  readonly whole: string;
  readonly copyWords: string;
}
/** The plan as a PDF (6.7). */
export interface SharingPaper {
  readonly title: string;
  readonly line: string;
  /** What is under way, beside the sign of something that works. */
  readonly working: string | null;
  /** To be heard as well as seen. */
  readonly problem: string | null;
  /** The file, once it is made. To be heard as well as seen. */
  readonly file: {
    readonly name: string;
    readonly words: string;
    /** On a button that calls `savePaper`. */
    readonly saveWords: string;
    /** On one that calls `sendPaper`; null where this device has no way of its own to send a file on. */
    readonly sendWords: string | null;
  } | null;
  /** On a button that calls `makePaper`; null while one is being made, or stands there. */
  readonly makeWords: string | null;
}
export interface SharedLink {
  readonly id: string;
  /** The whole address, to be copied or handed on. Studio writes it down nowhere. Null for one whose address this page has not got. */
  readonly address: string | null;
  readonly words: string;
  /** That its address is to be copied now; null where this page has none. */
  readonly copyWords: string | null;
  /** Null when it cannot be pressed. */
  readonly stopWords: string | null;
  /** Asked before `stop`. */
  readonly stopAsks: string;
}
/** What a visitor types with the plan they send. "message" is the one with more than a line. */
export type EnquiryField = "email" | "name" | "phone" | "message";
export interface SendingField {
  readonly field: EnquiryField;
  readonly label: string;
  readonly value: string;
  /** In characters. */
  readonly maxLength: number;
  readonly isNeeded: boolean;
  /** Said beside the field, and to be heard as well as seen. */
  readonly problem: string | null;
}
export interface SendingForm {
  readonly title: string;
  readonly lines: readonly string[];
  /** What the first of the lines is: why it has stopped, or news of the plan, and no fault. Somebody who meant it to go has to see that one before the others. */
  readonly first: "stopped" | "news" | null;
  /** The plan's name, to look over; null when it cannot be given another now. */
  readonly name: { readonly label: string; readonly value: string; readonly maxLength: number; readonly problem: string | null } | null;
  /** What somebody with no account is asked beside the plan, in this order; null where nothing is. Studio keeps none of it. */
  readonly ask: readonly SendingField[] | null;
  /** What is under way, beside the sign of something that works. */
  readonly working: string | null;
  /** Null when it cannot be pressed. */
  readonly sendWords: string | null;
  /** They were asked to wait, and the time has not come. The press does what it says, and is not what the form asks for. */
  readonly isEarly: boolean;
  /** Nothing can be sent from here for now. Their venue can be called, and the page knows its number. */
  readonly isForACall: boolean;
  /** Whether what is on the screen is looked over before that press. Else what Studio says of it has no place here: one before this did not go, or the press asks after a version that has gone. */
  readonly sendsNow: boolean;
  /** Back to what they wrote, with `putRight()`: the address that they read here may be a wrong one. */
  readonly putRight: string | null;
  readonly closeWords: string;
  /** Carried out by `choose`. */
  readonly actions: readonly Action[];
}

export type StoreRefusalReason =
  | "read-only" | "scope-ended" | "stale-sidecar" | "held-piece-removed" | "room-not-placed" | "unknown-name"
  | "changed-in-another-tab" | "rolled-back" | "not-rolled-back" | "store-closed";
export interface Receipt { readonly durable: boolean; readonly names: readonly string[]; readonly joined: boolean }
export interface StoreChange { readonly names: readonly string[]; readonly origin: "other-tab" | "bridge"; readonly cleared: boolean }
export interface StoreCalls {
  read(name: string): string | null;
  write(name: string, text: string, options?: { readonly expires?: number }): Receipt;
  remove(name: string): Receipt;
  names(prefix?: string): readonly string[];
}
export interface PlanStore extends StoreCalls {
  /** Whole, or not at all. `work` that answers exactly false rolls it back, and the answer is null. */
  transaction(label: string, work: (tx: StoreCalls) => unknown): Receipt | null;
  subscribe(listener: (change: StoreChange) => void): () => void;
  readonly keptOn: "device" | "tab";
  onKeptOn(listener: (keptOn: "device" | "tab") => void): () => void;
  readonly lastRefusal: Error | null;
}

/**
 * A dining table, and what the older planner wrote on its sign. `place` counts from 1 in the document's order. "sign": it wore the number that stands
 * here. "words": it wore words of its own, which are the piece's label. "unknown": nobody can know what stood on it.
 */
export interface OlderTableNumber { readonly id: string; readonly place: number; readonly number: number | null; readonly from: "sign" | "words" | "unknown" }
/** What Studio's own sign says of a dining table: "Table 3", "Top table". */
export interface TableSign { readonly id: string; readonly sign: string }

/** The pieces whose note this reader was not given, by id. */
export interface HeldSet {
  readonly token: string;
  has(id: string): boolean;
  reason(id: string): "withheld" | "unreadable" | null;
  count(ids: Iterable<string>): number;
  ids(): readonly string[];
}

export interface Plan {
  readonly ref: string;
  readonly scope: {
    readonly id: string; readonly person: "account" | "anonymous"; readonly venue: string; readonly event: string; readonly layout: string;
    lockName(name: string): string;
  };
  readonly store: PlanStore;
  /** This tab only; never sent. */
  readonly tab: PlanStore;
  /** As the platform last said it: read again each time it is asked for. `removals` rises whenever it has taken words out of the plan. */
  readonly about: { readonly id: string; readonly code: string | null; readonly name: string; readonly format: 1 | 2; readonly guestCount: number; readonly removals: number };
  readonly reader: PlanReader;
  readonly withheld: readonly PlanWithheldSection[];
  readonly room: {
    readonly venueSlug: string; readonly spaceSlug: string; readonly name: string;
    /** Studio's own name and number for the room, or null for one that it does not draw. */
    readonly key: string | null; readonly slot: string | null;
    readonly widthM: number; readonly lengthM: number; readonly heightM: number; readonly outline: unknown;
    /** How far from the middle of the floor the middle of a piece may stand, along each side. */
    readonly readLimit: { readonly x: number; readonly z: number };
  };
  readonly limits: { readonly pieces: number };
  readonly held: HeldSet;
  readonly decisions: readonly Decision[];
  /** Every dining table of the version that this work was made from. Another tab may bring in a later one: read it again each time, as `tableNumbering`. */
  readonly olderTableNumbers: readonly OlderTableNumber[];
  readonly tableNumbering: "agrees" | "differs" | "none";
  readonly status: { get(): Status; subscribe(listener: (status: Status) => void): () => void };
  choose(actionId: string): Promise<void>;
  /** Studio says what its signs say: before anything is drawn, and again whenever the room it draws is another one. Where a number would change, the plan is View only. */
  signs(signs: readonly TableSign[]): void;
  readonly sending: {
    get(): Sending;
    subscribe(listener: (sending: Sending) => void): () => void;
    /** The button was pressed. `questions`: what they have noted for the venue, for a form that has a message to begin with it. */
    open(questions?: string): void;
    /** A field of `ask` holds something else now. The bridge keeps it in this tab alone, and only until it has gone. */
    keep(ask: Readonly<Record<EnquiryField, string>>): void;
    /** From the page that says that it went, back to the fields as they were. */
    putRight(): void;
    /**
     * "Send it now", with the name as it stands in the field: the bridge knows whether it was changed. With what stands in
     * the fields of `ask`, where the form has them, and in the one beside them that nobody is shown.
     */
    send(input: { readonly name?: string; readonly ask?: Readonly<Record<EnquiryField, string>>; readonly trap?: string }): Promise<void>;
    /** Shuts the form. It stops nothing that has left. */
    close(): void;
  };
  /** Links that only show the plan. A press comes back as a new `Sharing`, and never as an error. */
  readonly sharing: {
    get(): Sharing;
    subscribe(listener: (sharing: Sharing) => void): () => void;
    /** The button was pressed, or they want their links read again. */
    open(): void;
    make(): void;
    /** After `stopAsks` was answered with yes. */
    stop(id: string): void;
    makePaper(): void;
    /** From the press itself: a browser takes no file from a page that was not pressed. */
    savePaper(): void;
    sendPaper(): void;
    /** Shuts the sheet. It stops nothing that has left. */
    close(): void;
  };
  /** What the room held at earlier times. A press comes back as a new `History`, and never as an error. */
  readonly history: {
    get(): History;
    subscribe(listener: (history: History) => void): () => void;
    /** The button was pressed, or `againWords`. */
    open(): void;
    /** `moreWords`, of the list or of the sitting whose saves are shown. */
    more(): void;
    /** `savesWords` of a line; null puts its saves away. */
    saves(revision: number | null): void;
    /** A line was pressed; null is `backWords`. */
    look(revision: number | null): void;
    /** After `bringAsks` was answered with yes. The page is loaded again on the plan as it then stands. */
    bringBack(): void;
    /** Shuts the sheet. It stops nothing that has left. */
    close(): void;
  };
  /** What the venue's diary says of the plan's event. Null until it has been read, and for whoever is told nothing of it: then nothing is drawn. */
  readonly diary: {
    get(): Diary | null;
    subscribe(listener: (diary: Diary | null) => void): () => void;
    /** `use` of an act was pressed: from now on that part of the day goes by this plan as it stands here. */
    use(eventId: string, actId: string): void;
    /** "Earlier versions" opens at the version that an act goes by: `see` was pressed, or the page's address names the act. For the venue's people alone. */
    see(actId: string): void;
  };
  /** Null until the platform has said whether names are kept with this plan, and where they are not: then they stay on the device, as they always did. */
  readonly guests: {
    get(): Guests | null;
    subscribe(listener: (guests: Guests | null) => void): () => void;
    /** "keep": the yes of `offer.notice`. "remove-all": the yes of `remove.asks`, and answers what has become of it, for Studio to say. Null where there is nothing to say. */
    use(what: "keep" | "remove-all"): string | null;
    /** The yes of `day.asks`, with the day as YYYY-MM-DD. Answers what is wrong with what was given, or why it cannot be given here any more, and then nothing was sent. Null: `dayTold` says what becomes of it. */
    movedTo(day: string): string | null;
  };
  /** The pages of the web application that belong to this plan. Null for whoever none is open to: then nothing is drawn. */
  readonly pages: { get(): PlanPages | null; subscribe(listener: (pages: PlanPages | null) => void): () => void };
  /** Who else has this plan open. Only the venue's own people are told, and only of each other. */
  readonly company: { get(): Company; subscribe(listener: (company: Company) => void): () => void };
  registerBusy(busy: () => boolean): void;
  /** Nothing is under way in Studio any more: a reload that waits for this can go ahead at once. */
  atRest(): void;
  /** Another tab may have written since this page last heard of it: the device is read again now. */
  look(): void;
  onRestart(callback: () => void): () => void;
}

/** Somebody else who has this plan open: their name as the platform has it, and the two letters that stand for it. */
export interface Companion { readonly name: string; readonly initials: string }
/** Who else has this plan open, whoever came first first, and one sentence that names them. Nobody: an empty list and null, and then nothing is drawn. It is for the eye of whoever sits here and is kept nowhere. */
export interface Company { readonly people: readonly Companion[]; readonly line: string | null }

/** Links that leave this page. Each goes on only once the plan is saved, or the person presses again. */
export interface PlanPages {
  /** Where the venue is told what the room does not show. `holds` stands beside it where the plan is about to be sent. Null for a plan in no account. */
  readonly details: { readonly address: string; readonly words: string; readonly holds: string } | null;
  /** What the venue's crew works from: for the venue's own people, else null. */
  readonly sheet: { readonly address: string; readonly words: string } | null;
  /** Where another plan is begun. This one stays as it is, at its own address. Null for whoever only looks at somebody else's. */
  readonly anew: { readonly address: string; readonly words: string } | null;
}

/** Guests' names and needs, as the plan keeps them or this device alone does. The guests themselves stand in Studio's own records. */
export interface Guests {
  /** "device": nowhere else. "plan": with the plan, where others may see them. "seats": whoever is here is told which seats are taken, and by nobody's name; there nothing is written down. */
  readonly where: "device" | "plan" | "seats";
  /** Guests can be written down here. They can while the venue has the plan, whose room stands still then, and never by somebody who is only told of taken seats. */
  readonly canWrite: boolean;
  /** Where they are, who can see them and until when. Null while nobody is written down and there is nothing to say. */
  readonly line: string | null;
  /** What stands in the way of keeping them, or what has become of some of them. To be heard as well as seen. */
  readonly detail: string | null;
  /** With "seats" alone. */
  readonly taken: readonly { readonly tableId: string; readonly seatId: string }[] | null;
  /** What has become of somebody because somebody else was writing too, a sentence to each: who had a seat here that another guest had been given first, and is among those without one now; and who was taken out here and has stayed. */
  readonly moved: readonly string[];
  /** The day on which all of it is taken away, where it is kept with the plan: Studio goes by it, and not by its own reckoning from the plan's date. The venue may have moved the event. */
  readonly until: string | null;
  /** On a button, and what is read before it counts. Null where there is nothing to say yes to. */
  readonly offer: { readonly label: string; readonly notice: GuestsNotice } | null;
  /** On a button, and what is asked before it is carried out. */
  readonly remove: { readonly label: string; readonly asks: { readonly title: string; readonly text: string; readonly yes: string; readonly no: string } } | null;
  /** On a button, and what is asked at a press: a day, and nothing else. Only while the plan's own date cannot be changed and the venue's diary has no day for it. */
  readonly day: { readonly label: string; readonly asks: { readonly title: string; readonly text: string; readonly field: string; readonly value: string | null; readonly yes: string; readonly no: string } } | null;
  /** What has become of the day that was given. `stays`: until something newer is said, and otherwise for a moment. To be heard as well as seen. */
  readonly dayTold: { readonly text: string; readonly stays: boolean } | null;
  /** Rises when names were taken away for good: Studio lets go of what it could bring one back with, and of a name that is half typed. */
  readonly gone: number;
}
export interface GuestsNotice {
  readonly title: string;
  /** `lead` stands out at the head of its line. */
  readonly lines: readonly { readonly lead: string | null; readonly text: string }[];
  /** Small, beneath the two buttons. */
  readonly small: string;
  readonly yes: string;
  /** As good an answer as the other. To shut the notice without one is none. */
  readonly no: string;
}

/** The event in the venue's diary that a plan is linked to, beside the event that the plan tells of itself. Nothing here can be changed. */
export interface Diary {
  readonly events: readonly DiaryEvent[];
  /** Where the diary has the plan for more events than are told here: one sentence, after them. */
  readonly further: string | null;
  /** What the plan has more of than the hall can use, a sentence to each. Only for the venue's people. */
  readonly short: readonly string[];
}
export interface DiaryEvent {
  readonly id: string;
  readonly name: string;
  /** For an event that no longer goes ahead: one sentence that says so, and what to do about it. It stands before everything else on the page. */
  readonly over: string | null;
  readonly overAsks: string | null;
  readonly booked: readonly DiaryBooked[];
  /** Where the plan's own day and times are not those that are kept for it, a sentence to each. They follow what is on the screen. */
  readonly clashes: readonly string[];
  readonly layouts: readonly DiaryLayout[];
  /** The parts of the day that have a room, and the layout that each goes by. Null for whoever is told nothing of them. */
  readonly day: { readonly title: string; readonly acts: readonly DiaryAct[] } | null;
}
/** One part of an event's day. */
export interface DiaryAct {
  readonly id: string;
  readonly name: string;
  /** When, and where. */
  readonly when: string;
  /** What it goes by, in a sentence. Where that is another plan, `layout` is named after it. */
  readonly stands: string;
  readonly layout: { readonly name: string; readonly address: string; /** What to know before going there, under its name. */ readonly detail: string | null } | null;
  /** The words of its two buttons, each null where there is nothing to press. */
  readonly see: string | null;
  readonly use: string | null;
  /** While it is being chosen, in place of `use`. */
  readonly working: string | null;
  /** What became of the last press, where it was not carried out. */
  readonly problem: string | null;
}
export interface DiaryBooked {
  readonly room: string;
  readonly when: string;
  /** For a time that is only held. */
  readonly held: string | null;
  readonly isThisRoom: boolean;
}
/** Another plan of the event. `address` opens it, as any address of a page does. */
export interface DiaryLayout { readonly id: string; readonly name: string; readonly detail: string; readonly address: string }

export interface Outcome {
  readonly kind: OutcomeKind;
  readonly code: OutcomeCode;
  /** What has happened, and what can be done about it. Both are shown as they are. */
  readonly words: string;
  readonly detail: string | null;
  readonly actions: readonly Action[];
  /** Carries one of `actions` out. Most of them leave the page. */
  act(id: string): Promise<void>;
  readonly issues: readonly Issue[];
  /** For "plan", "empty" and "refused"; for "newer" only when this device holds a copy. */
  readonly plan: Plan | null;
}
