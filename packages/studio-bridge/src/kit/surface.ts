import type { PlanDecision, PlanDocumentV1, PlanReader } from "@omnitwin/types";
import type { PlanGuestSet } from "@omnitwin/types/plan-guests";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import type { Issue, OutcomeCode, OutcomeKind, ReadOnlyReason, Sending, SendingField, Status, StoreRefusalReason } from "../ports/studio-surface.js";

// ---------------------------------------------------------------------------
// The conformance kit (the interface, section 13.1): what Studio's builder is
// given to try Studio's side of the bridge with, and the shapes of it.
// ---------------------------------------------------------------------------

/** What a plan must come to on Studio's page, written from the plan's own description. */
export interface Expected {
  readonly outcome: OutcomeKind;
  /** Once saving is open. Until then every plan is view only. */
  readonly readOnly: ReadOnlyReason | null;
  readonly issues: readonly Pick<Issue, "index" | "reason">[];
  /** For a plan that is refused: what its inspection drawing holds. */
  readonly draw: {
    /** Pieces that stand on the floor, chairs at tables among them. */
    readonly topLevel: number;
    readonly diningTables: number;
    readonly chairsAtTables: number;
    /** How many pieces stand in each stack, its base among them. */
    readonly stacks: readonly number[];
    /** The number Studio gives each dining table, by its id. */
    readonly tableNumbers: Readonly<Record<string, number>>;
  };
  /** How many rows the older planner's desks would read of it. */
  readonly rows: number;
}

/** A plan the kit can serve. The platform's own fixtures have this shape too. */
export interface ServedPlan {
  readonly about: string;
  readonly room: { readonly venueSlug: string; readonly spaceSlug: string };
  readonly plan: { readonly id?: string; readonly name: string; readonly guestCount: number };
  readonly document: PlanDocumentV1;
  /** 1 for a plan the older planner keeps as rows, 2 for one saved as a document. */
  readonly format?: 1 | 2;
  readonly decisions?: readonly PlanDecision[];
  readonly expect?: Expected;
}

/** One piece or stack member as the room's record holds it. */
export interface Standing {
  readonly id: string;
  /** The piece it is stacked on, or null for one that stands on the floor. */
  readonly base: string | null;
  readonly positionX: number;
  readonly positionZ: number;
  readonly rotationY: number;
}

export interface Call { readonly name: string; readonly call: "read" | "write" | "remove" | "names"; readonly refused: StoreRefusalReason | null }

/** One committed change, by its names and by counts. */
export interface Notice {
  readonly label: string;
  readonly names: readonly string[];
  readonly room: {
    readonly rev: number | null;
    /** Stack members counted. */
    readonly pieces: number;
    /** How many pieces stand in each stack, tallest first. */
    readonly stacks: readonly number[];
    /** Objects that carry a mark of the platform's own. None may. */
    readonly marked: number;
    /** A chair and a table that one group held together before this change, both still in the room, and in one group no more. */
    readonly tiesLost: number;
    /** Rows of the layout before that this change dropped from the groups that move as one. */
    readonly priorLost: number;
  };
}

/** What the page has done since it opened, or since `forget`. It holds names, counts and places, and no word a person wrote. */
export interface Report {
  readonly ref: string | null;
  readonly expect: Expected | null;
  readonly outcome: { readonly kind: OutcomeKind; readonly code: OutcomeCode; readonly issues: readonly Issue[]; readonly hasPlan: boolean } | null;
  readonly calls: readonly Call[];
  readonly notices: readonly Notice[];
  /** Calls on the browser's own storage for a record of a plan's. */
  readonly rawStorage: readonly { readonly key: string; readonly call: string }[];
  /** One of those two came before `open` had answered. */
  readonly entryBeforeOpen: boolean;
  /** Each record of the plan's: whether it is letter for letter what it was. */
  readonly records: readonly { readonly name: string; readonly same: boolean }[];
  /** The room as it stood then, piece by piece. */
  readonly pieces: readonly Standing[];
  readonly held: readonly string[];
  /** Notes in the room, the held among them. */
  readonly notes: number;
  readonly limit: number;
  readonly olderTableNumbers: readonly { readonly id: string; readonly number: number }[];
  readonly status: Status | null;
  /** The button and the form of a send as they stand. The name in its field is left out: a person wrote it. */
  readonly sending: FormShown | null;
  /** Whether a text is what the bridge has put in that field. */
  readonly isNameGiven: (text: string) => boolean;
  /** The same of what a visitor is asked, by the words that stand at the field. */
  readonly isAnswerGiven: (label: string, text: string) => boolean;
  /** What Studio has passed on from the button and the form, in turn. */
  readonly sendCalls: readonly ("open" | "send" | "close")[];
  /** Every line the bridge has given this page to print, a button's words among them. */
  readonly said: readonly string[];
  /** The number on each sign that Studio last said with `plan.signs`, or null for one that bears none; null while it has said nothing. */
  readonly signs: readonly { readonly id: string; readonly number: number | null }[] | null;
  /** Changes that another tab made to the plan, by `device("other-tab-commit")` or by the same while this tab slept. */
  readonly changedElsewhere: number;
  /** Those of them that nobody has told this tab of. */
  readonly changedUnheard: number;
  /** Changes Studio tried while the plan was view only. */
  readonly triedWhileViewOnly: number;
  /** What Studio's registered function answers now; null while none is registered. */
  readonly busy: boolean | null;
  /** The buttons that were passed on with `choose` or `act`. */
  readonly chosen: readonly string[];
  /** Where the page went when it was left: "again" for this page once more. */
  readonly left: readonly string[];
  /** How many of the faults planted with `device` have been met. */
  readonly faultsMet: number;
  /** Whether a text holds any note, label or name the plan has. The report itself never gives one. */
  readonly holdsWords: (text: string) => boolean;
}

type Form = NonNullable<Sending["form"]>;
/** As `plan.sending` gives it, without the name in the field, and without what a visitor has typed. */
export interface FormShown {
  readonly button: string | null;
  readonly isThere: boolean;
  readonly answer: Sending["answer"];
  readonly form: (Omit<Form, "name" | "ask"> & { readonly name: Omit<NonNullable<Form["name"]>, "value"> | null; readonly ask: readonly Omit<SendingField, "value">[] | null }) | null;
}

export type DeviceFault = "refuse" | "drop-next-write" | "full" | "clear" | "other-tab-commit" | "other-tab-commit-asleep" | "other-tab-load";

export interface FakeControl {
  /** What the next `open` answers, and to whom. Without one the platform has no such plan. */
  serve(plan: ServedPlan, as?: PlanReader): void;
  /** The next `open` comes to this instead. */
  answer(kind: OutcomeKind, code?: OutcomeCode): void;
  /**
   * How many plans with something in them were begun in this browser before the page opens, by whoever it is for: the one
   * that is served, and another. None until it is said, but that "last" in the place of a plan opens the one served.
   */
  begun(plans: 0 | 1 | 2): void;
  /** Null for a plan that can be changed, which no real platform gives before saving is open. */
  readOnly(reason: ReadOnlyReason | null): void;
  /** `write` is which one of the device's coming writes meets it, for a fault at one write. One change is several. */
  device(fault: DeviceFault, write?: number): void;
  /**
   * Somebody else of the plan's saves a newer version from a device of their own, and this page asks how the plan stands. The
   * first piece stands 5 cm further on in it, unless `change` says what does.
   */
  colleague(change?: (document: PlanSentDocumentV1) => PlanSentDocumentV1): void;
  /** These people have the plan open too from now on, whoever came first first. Only a page that was served to the venue's own people is told: `serve(plan, "venue")`. */
  company(names: readonly string[]): void;
  /** Time goes by for the bridge, and for nothing else. */
  tick(ms: number): Promise<void>;
  /** The status is this row of the interface's table from now on; with nothing, it is the bridge's own again. */
  status(state?: Status["state"], cause?: string): void;
  /**
   * Whether the platform takes a send of this plan. It takes none until this is "open", and a page learns of it as it
   * opens. "answer-lost": it takes them, and the answer to the next one is lost on the way back.
   */
  sending(how: "closed" | "open" | "answer-lost"): void;
  /**
   * Whether the platform keeps guests with a plan. It keeps none until this is "open", and a page learns of it as it opens.
   * `kept` are those that it has of this plan by then. "closed": they stay there, and nobody is told of them or can change them.
   */
  guests(how: "none" | "open" | "closed", kept?: PlanGuestSet): void;
  /** The button and the form of a send are in this state from now on, by the names in `forms`; with nothing, they are the bridge's own again. */
  form(name?: string): void;
  report(): Report;
  /** What was done until now is left out of the next report. */
  forget(): void;
  /** The page is loaded again, on the same device: `open` may be called once more. */
  reload(): void;
  /** A storage that is watched as the page's own is, for a module that is handed one. */
  watch(storage: Storage): Storage;
}

export interface Checked { readonly ok: boolean; readonly lines: readonly string[] }
/** `seen` is what only Studio's own test can know. A check that is not given what it asks for fails, and says what it wants. */
export type Check = (report: Report, seen?: Readonly<Record<string, unknown>>) => Checked;
