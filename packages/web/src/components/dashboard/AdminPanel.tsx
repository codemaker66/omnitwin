import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { floorPlanOutlineFault, PRICING_RULE_SEEN_FIELDS, type FloorPlanPoint } from "@omnitwin/types";
import * as spacesApi from "../../api/spaces.js";
import { ApiError } from "../../api/client.js";
import * as pricingApi from "../../api/pricing.js";
import type { Venue, VenueDetail, Space } from "../../api/spaces.js";
import type { PricingRule, RateAsItStands } from "../../api/pricing.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { useFocusTrap } from "../../lib/use-focus-trap.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { ConfirmModal } from "../shared/ConfirmModal.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { PolygonEditor } from "./PolygonEditor.js";
import { SavedOrYours } from "./SavedOrYours.js";
import { notSavedNowWords } from "./changed-elsewhere.js";
import { madeForItWords, otherRatesLines, priceWords, putThereByOwn, roomName, seenOf, specificityOf, spoken, type RateLine } from "./pricing/pricing-desk-format.js";
import { leavesAskingLines, madeFor, offMeanwhile } from "./pricing/rate-replaces-format.js";
import { SpokenLines } from "./pricing/SpokenLines.js";
import {
  changedRoomFields, outlineWords, LEFT_BEFORE_ANSWER, pickRoomFields, roomStanding, sameRoomField, storedRoom, UNCONFIRMED,
  type RoomField, type RoomFormValues,
} from "./registry-lost-answer.js";
import { clockFace, describeWindow, readWindowDraft, ruleSaveError, WINDOW_COPY } from "./pricing-rule-window.js";
import "./AdminPanel.css";
import { useFigureFault } from "../../hooks/use-figure-fault.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";
import { venueToday } from "../../hooks/use-venue-today.js";
import { parsePoundsToMinor, poundsRefusal } from "../../lib/money-input.js";

function slugify(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function actionError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

/** A new rule whose answer never came back, came back broken, or was a
 *  failure of the server's own: it may have been created, so it is not said
 *  that it was not. A refusal (4xx) created nothing. */
function createMayHaveSaved(error: unknown): boolean {
  const status: unknown = typeof error === "object" && error !== null ? Reflect.get(error, "status") : undefined;
  return !(typeof status === "number" && status >= 400 && status < 500);
}

/** A press in one of the registry's dialogs that could not be confirmed. */
interface Doubt {
  readonly about: Exclude<keyof typeof UNCONFIRMED, "restoreSpace" | "editRule">;
  readonly words: string;
}

const isMissing = (error: unknown): boolean => error instanceof ApiError && error.status === 404;
const isSlugTaken = (error: unknown): boolean => error instanceof ApiError && error.code === "SLUG_EXISTS";

const SPACE_CHANGED_ELSEWHERE = "Someone changed this space while you had it open, so yours is not saved yet. Choose what each is to say, then save.";
const ROOM_FIELD_LABELS: Readonly<Record<RoomField, string>> = { name: "Space name", heightM: "Height", floorPlanOutline: "Floor plan" };

function roomFieldWords(field: RoomField, values: RoomFormValues): string {
  if (field === "name") return values.name;
  if (field === "floorPlanOutline") return outlineWords(values.floorPlanOutline);
  return Number.isFinite(values.heightM) ? `${String(values.heightM)} m` : "Nothing typed";
}

/** What a new rule was sent as, to find it in the venue's rules read again. */
interface SentRule {
  readonly name: string;
  readonly type: PricingRule["type"];
  readonly amount: number;
  readonly spaceId: string | null;
  readonly appliesFrom: string | null;
  readonly appliesUntil: string | null;
}

/** A new rule whose answer was lost, and what the venue's rules, read again,
 *  say of it. Create Rule is held until a read answers, and held for good
 *  once the rule is found; the doubt is said in the form while it is open. */
type RuleCheck =
  | { readonly kind: "reading"; readonly sent: SentRule; readonly known: ReadonlySet<string> }
  | { readonly kind: "found"; readonly sent: SentRule; readonly known: ReadonlySet<string>; readonly name: string }
  | { readonly kind: "absent"; readonly sent: SentRule; readonly known: ReadonlySet<string> }
  | { readonly kind: "unread"; readonly sent: SentRule; readonly known: ReadonlySet<string> };

const RULE_UNCONFIRMED = "We could not confirm whether the pricing rule was created.";

/** Who can say what a rate for particular dates is for, where a line says that
 *  somebody has to: it is not asked here, and the Pricing desk shows a person
 *  their own venue alone. */
const SAID_BY_THE_VENUE = "Only the venue's own managers and administrators can say which charge a rate is for, on their Pricing desk.";
const PRICING_DESK_HREF = "/dashboard?view=pricing";
const PRICING_DESK_LINK = "Open this venue's Pricing desk in a new tab";

function clockOrNull(time: string | null | undefined): string | null {
  return time === null || time === undefined ? null : clockFace(time);
}

/** A rule read back that was not in the list at the press and says what was sent. */
function isSentRule(rule: PricingRule, sent: SentRule, known: ReadonlySet<string>): boolean {
  return !known.has(rule.id) && rule.name === sent.name && rule.type === sent.type
    && Number.parseFloat(rule.amount) === sent.amount && (rule.spaceId ?? null) === sent.spaceId
    && clockOrNull(rule.appliesFrom) === sent.appliesFrom && clockOrNull(rule.appliesUntil) === sent.appliesUntil;
}

/** An amount in the currency it is held in: pounds as £, any other by its
 *  code, never labelled as pounds. */
function formatCurrency(amount: string, currency: string): string {
  const parsed = Number.parseFloat(amount);
  if (!Number.isFinite(parsed)) return amount;
  return currency === "GBP" ? `£${parsed.toFixed(2)}` : `${currency} ${parsed.toFixed(2)}`;
}

/** A tiered rate's guest bands, lowest first, as the estimate charges them:
 *  the band a party's size falls in, and the last band above it. */
function tierBandsWords(rule: Pick<PricingRule, "tiers" | "currency">): string {
  if (rule.tiers === null || rule.tiers === undefined || rule.tiers.length === 0) return "Its guest bands could not be read.";
  const bands = [...rule.tiers].sort((a, b) => a.upTo - b.upTo)
    .map((tier, index) => `${index === 0 ? "Up" : "up"} to ${String(tier.upTo)} guests: ${formatCurrency(String(tier.amount), rule.currency)}`);
  return `${bands.join("; ")}. More guests pay the last band.`;
}

function labelize(value: string): string {
  return value.replace(/_/g, " ");
}

function counted(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/** The rule form is open for a new rule, or on a rule being changed. */
type RuleForm = { readonly mode: "create" } | { readonly mode: "edit"; readonly rule: PricingRule };

/** What the rule form's inputs say, as strings, for the dirty check. */
interface RuleFormFields {
  readonly name: string;
  readonly type: PricingRule["type"];
  readonly amount: string;
  readonly spaceId: string;
  readonly from: string;
  readonly until: string;
}

const EMPTY_RULE_FIELDS: RuleFormFields = { name: "", type: "flat_rate", amount: "", spaceId: "", from: "", until: "" };

function ruleFormButtonLabel(form: RuleForm, saving: boolean): string {
  if (form.mode === "edit") return saving ? "Saving Changes" : "Save Changes";
  return saving ? "Creating Rule" : "Create Rule";
}

/** A rule as the form shows it: Postgres's "HH:MM:SS" on the clock face. */
function ruleFormFieldsOf(rule: PricingRule): RuleFormFields {
  return {
    name: rule.name,
    type: rule.type,
    amount: rule.amount,
    spaceId: rule.spaceId ?? "",
    from: rule.appliesFrom === null || rule.appliesFrom === undefined ? "" : clockFace(rule.appliesFrom),
    until: rule.appliesUntil === null || rule.appliesUntil === undefined ? "" : clockFace(rule.appliesUntil),
  };
}

interface FormModalProps {
  readonly title: string;
  readonly description?: string;
  readonly onClose: () => void;
  /** Something is entered: a click beside the form then leaves it open.
   *  Cancel and Escape still close it on purpose. */
  readonly dirty?: boolean;
  readonly children: ReactNode;
  readonly footer: ReactNode;
  readonly wide?: boolean;
}

function FormModal({ title, description, onClose, dirty = false, children, footer, wide = false }: FormModalProps): ReactElement {
  const trapRef = useFocusTrap<HTMLDivElement>();
  const titleId = `${slugify(title)}-modal-title`;
  const descriptionId = `${slugify(title)}-modal-description`;

  return (
    <div
      className="admin-panel-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description === undefined ? undefined : descriptionId}
      tabIndex={-1}
      onClick={() => { if (!dirty) onClose(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <section
        ref={trapRef}
        className={`admin-panel-modal${wide ? " admin-panel-modal--wide" : ""}`}
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <header className="admin-panel-modal-header">
          <h3 id={titleId}>{title}</h3>
          {description !== undefined ? <p id={descriptionId}>{description}</p> : null}
        </header>
        <div className="admin-panel-form-grid">{children}</div>
        <footer className="admin-panel-modal-footer">{footer}</footer>
      </section>
    </div>
  );
}

function ruleAmountRefusal(typed: string): string {
  return poundsRefusal(typed, "Enter the amount in pounds, like 500 or 2,800.50.");
}

interface TextFieldProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onLeave?: () => void;
  readonly inputMode?: "decimal";
  /** Whether the clock or number is only partly typed (the browser's
   *  `badInput`): its value reads as empty while it is. Told on every change
   *  and on blur, since an empty value that stays empty raises no change. */
  readonly onPartial?: (partial: boolean) => void;
  readonly placeholder?: string;
  readonly type?: "text" | "number" | "time";
  readonly step?: string;
  readonly min?: string;
  readonly describedBy?: string;
  readonly invalid?: boolean;
  readonly disabled?: boolean;
}

function TextField({
  label,
  value,
  onChange,
  onLeave,
  inputMode,
  onPartial,
  placeholder,
  type = "text",
  step,
  min,
  describedBy,
  invalid = false,
  disabled = false,
}: TextFieldProps): ReactElement {
  return (
    <label className="admin-panel-field">
      <span>{label}</span>
      <input
        type={type}
        inputMode={inputMode}
        value={value}
        placeholder={placeholder}
        step={step}
        min={min}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          onPartial?.(event.target.validity.badInput);
        }}
        onBlur={(event) => {
          onPartial?.(event.target.validity.badInput);
          onLeave?.();
        }}
      />
    </label>
  );
}

interface SelectFieldProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly children: ReactNode;
  readonly disabled?: boolean;
}

function SelectField({ label, value, onChange, children, disabled = false }: SelectFieldProps): ReactElement {
  return (
    <label className="admin-panel-field">
      <span>{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {children}
      </select>
    </label>
  );
}

interface StatusPanelProps {
  readonly title: string;
  readonly body?: string;
  readonly active?: boolean;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}

function StatusPanel({ title, body, active = false, actionLabel, onAction }: StatusPanelProps): ReactElement {
  return (
    <section className="admin-panel-state" role={onAction === undefined ? "status" : "alert"}>
      <h2>{active && <ActivityIndicator size={28} />} {title}</h2>
      {body !== undefined ? <p>{body}</p> : null}
      {actionLabel !== undefined && onAction !== undefined ? (
        <button type="button" className="admin-panel-button admin-panel-button--primary" onClick={onAction}>
          {actionLabel}
        </button>
      ) : null}
    </section>
  );
}

export function AdminPanel(): ReactElement {
  const addToast = useToastStore((state) => state.addToast);
  const viewerId = useAuthStore((state) => state.user?.id ?? null);
  const viewerVenueId = useAuthStore((state) => state.user?.venueId ?? null);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedVenue, setSelectedVenue] = useState<VenueDetail | null>(null);
  const [loadingVenueId, setLoadingVenueId] = useState<string | null>(null);
  const [venueDetailError, setVenueDetailError] = useState<string | null>(null);

  const [showCreateVenue, setShowCreateVenue] = useState(false);
  const [creatingVenue, setCreatingVenue] = useState(false);
  const [venueName, setVenueName] = useState("");
  const [venueAddress, setVenueAddress] = useState("");

  const [showCreateSpace, setShowCreateSpace] = useState(false);
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [spaceName, setSpaceName] = useState("");
  const [spaceHeight, setSpaceHeight] = useState("");
  const [spaceOutline, setSpaceOutline] = useState<readonly FloorPlanPoint[]>([]);

  const [showDeleteVenue, setShowDeleteVenue] = useState(false);
  const [deletingVenue, setDeletingVenue] = useState(false);

  const [editingSpace, setEditingSpace] = useState<Space | null>(null);
  const [updatingSpace, setUpdatingSpace] = useState(false);
  const [editSpaceName, setEditSpaceName] = useState("");
  const [editSpaceHeight, setEditSpaceHeight] = useState("");
  const [editSpaceOutline, setEditSpaceOutline] = useState<readonly FloorPlanPoint[]>([]);
  const [deletingSpaceId, setDeletingSpaceId] = useState<string | null>(null);
  const [deletingSpace, setDeletingSpace] = useState(false);
  // A deleted room that can be brought back: the one just deleted, or the
  // one whose address a new room asked for.
  const [deletedSpace, setDeletedSpace] = useState<{ readonly id: string; readonly name: string; readonly venueId: string } | null>(null);
  const [slugHolder, setSlugHolder] = useState<{ readonly id: string; readonly name: string } | null>(null);
  const [restoringSpace, setRestoringSpace] = useState(false);
  // A corner's distance that cannot be read, in the room form that is open:
  // the plan does not hold it, and the save waits for it.
  const [outlinePartial, setOutlinePartial] = useState(false);
  // A press whose answer never came, said in the dialog it was made in.
  const [doubt, setDoubt] = useState<Doubt | null>(null);
  /** False once the registry has been left: nobody would read what is said in its dialogs. */
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => { onScreen.current = false; };
  }, []);
  // Fields of the room being edited that someone else changed too, waiting
  // to be settled; and what this dialog has sent without an answer.
  const [editSpaceAsked, setEditSpaceAsked] = useState<readonly RoomField[]>([]);
  const editSpaceUnanswered = useRef<readonly Partial<RoomFormValues>[]>([]);
  const editSpaceSettled = useRef(false);
  const editSpaceSaveRef = useRef<HTMLButtonElement>(null);
  const editSpaceCancelRef = useRef<HTMLButtonElement>(null);

  const [pricingRules, setPricingRules] = useState<PricingRule[]>([]);
  const [pricingRequests, setPricingRequests] = useState(0);
  const [pricingError, setPricingError] = useState<string | null>(null);
  // Whether the rules in hand are this venue's as last read: a form or a question that
  // says what a rule does beside the others waits for it.
  const [pricingRead, setPricingRead] = useState(false);
  // The rule form: open for a new rule, open on a rule being changed, or shut.
  const [ruleForm, setRuleForm] = useState<RuleForm | null>(null);
  const [savingRule, setSavingRule] = useState(false);
  // What this form has sent of the rate it is open on without an answer.
  const ruleUnanswered = useRef<readonly pricingApi.UpdatePricingRuleInput[]>([]);
  // The rule that Delete was pressed on, until the question is answered.
  const [askDeleteRule, setAskDeleteRule] = useState<PricingRule | null>(null);
  const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null);
  // The rule just deleted, offered back until the next delete or venue.
  const [deletedRule, setDeletedRule] = useState<PricingRule | null>(null);
  const [restoringRule, setRestoringRule] = useState(false);
  const [ruleName, setRuleName] = useState("");
  const [ruleType, setRuleType] = useState<PricingRule["type"]>("flat_rate");
  const [ruleAmount, setRuleAmount] = useState("");
  const [ruleSpaceId, setRuleSpaceId] = useState("");
  // The time of day the rule is for, "HH:MM" each or both empty for any time.
  const [ruleFrom, setRuleFrom] = useState("");
  const [ruleUntil, setRuleUntil] = useState("");
  // A clock only partly typed reads as empty; the save waits for it.
  const [ruleFromPartial, setRuleFromPartial] = useState(false);
  const [ruleUntilPartial, setRuleUntilPartial] = useState(false);
  // What the form said when it opened, so a stray click only closes an
  // untouched form.
  const [ruleFormOpened, setRuleFormOpened] = useState<RuleFormFields>(EMPTY_RULE_FIELDS);
  // A new rule whose answer was lost, while its form is open; each opening
  // and closing of the form is a turn, so a late read speaks to no other.
  const [ruleCheck, setRuleCheck] = useState<RuleCheck | null>(null);
  const ruleFormTurn = useRef(0);

  const generatedVenueSlug = useMemo(() => slugify(venueName), [venueName]);
  const createVenueDisabled = creatingVenue || venueName.trim() === "" || venueAddress.trim() === "";
  const createSpaceDisabled = creatingSpace ||
    spaceName.trim() === "" ||
    spaceHeight.trim() === "" ||
    outlinePartial ||
    floorPlanOutlineFault(spaceOutline) !== null;
  const editSpaceTyped: RoomFormValues = {
    name: editSpaceName.trim(), heightM: Number.parseFloat(editSpaceHeight), floorPlanOutline: editSpaceOutline,
  };
  // Compared as they are kept, so "7.00" over a stored 7 is no change.
  const editSpaceChanges = editingSpace === null ? [] : changedRoomFields(editSpaceTyped, storedRoom(editingSpace));
  const editSpaceDisabled = updatingSpace ||
    editSpaceChanges.length === 0 ||
    editSpaceAsked.length > 0 ||
    editSpaceName.trim() === "" ||
    editSpaceHeight.trim() === "" ||
    outlinePartial ||
    // An old room's own shape never holds back another change to it.
    (editSpaceChanges.includes("floorPlanOutline") && floorPlanOutlineFault(editSpaceOutline) !== null);
  const ruleWindow = readWindowDraft({ from: ruleFrom, until: ruleUntil });
  const ruleWindowNote = ruleFromPartial || ruleUntilPartial
    ? WINDOW_COPY.clockNeeded
    : ruleWindow.kind === "half" || ruleWindow.kind === "invalid" ? ruleWindow.message : null;
  // Read as text: a number field drops a comma as it is typed, and "42,50" became £4,250.
  const ruleFigure = useFigureFault(ruleAmount, parsePoundsToMinor, ruleAmountRefusal);
  const ruleFormFields: RuleFormFields = { name: ruleName, type: ruleType, amount: ruleAmount, spaceId: ruleSpaceId, from: ruleFrom, until: ruleUntil };
  const ruleFormDirty = (Object.keys(ruleFormFields) as (keyof RuleFormFields)[]).some((key) => ruleFormFields[key] !== ruleFormOpened[key]);
  const saveRuleDisabled = savingRule || ruleName.trim() === "" || ruleAmount.trim() === "" || ruleWindowNote !== null
    || (ruleForm?.mode === "edit" && !ruleFormDirty)
    || (ruleCheck !== null && ruleCheck.kind !== "absent")
    || !pricingRead;
  const rulesReading = !pricingRead && (pricingRequests > 0 || loadingVenueId !== null);
  // Rates are kept in pounds only: one held in another currency is shown in
  // it, and its amount is not changed here, where the figure would be read
  // as pounds.
  // An old tiered rate is priced by its guest bands, which cannot be entered
  // here: the bands are shown, and its amount and type are held, since either
  // changed would charge a figure no one set.
  const ruleCurrency = ruleForm?.mode === "edit" ? ruleForm.rule.currency : "GBP";
  const ruleTiered = ruleForm?.mode === "edit" && ruleForm.rule.type === "tiered";
  const ruleAmountNote = ruleForm?.mode === "edit" && ruleCurrency !== "GBP"
    ? `This rate is held in ${ruleCurrency}. Rates are kept in pounds only, so its amount cannot be changed here. Its name, room and hours can.`
    : ruleForm?.mode === "edit" && ruleTiered
      ? `This rate charges by its guest bands, not this amount: ${tierBandsWords(ruleForm.rule)} The bands, its amount and its type cannot be changed here. Its name, room and hours can.`
      : null;
  // What saving the rule does beside the venue's others: the lines that the
  // Pricing desk says of the same change before it is saved there.
  const ruleLines = ((): readonly RateLine[] => {
    if (ruleForm === null || !pricingRead || (ruleWindow.kind !== "any" && ruleWindow.kind !== "set")) return [];
    const rule = ruleForm.mode === "edit" ? ruleForm.rule : null;
    if (rule !== null && !ruleFormDirty) return [];
    const typed = { name: ruleName, type: ruleType, amount: 0, spaceId: ruleSpaceId === "" ? null : ruleSpaceId, appliesFrom: ruleWindow.appliesFrom, appliesUntil: ruleWindow.appliesUntil };
    const body = rule === null ? typed
      : { ...specificityOf(rule), isActive: rule.isActive, dayOfWeekModifiers: rule.dayOfWeekModifiers, seasonalModifiers: rule.seasonalModifiers, ...typed };
    const others = pricingRules.filter(({ id }) => id !== rule?.id);
    const today = venueToday(selectedVenue?.timezone);
    return [...otherRatesLines(body, others, today, rule?.id), ...(rule === null ? [] : leavesAskingLines(rule, body, others, today))];
  })();
  const madeForDeleted = askDeleteRule === null ? [] : madeFor(askDeleteRule, pricingRules, venueToday(selectedVenue?.timezone));
  const ownVenue = selectedVenue !== null && selectedVenue.id === viewerVenueId;
  // A rule's room may have left the venue since; it is named so the office
  // can keep it or move the rule, instead of reading as venue-wide.
  const ruleRoomMissing = ruleForm?.mode === "edit" && ruleFormOpened.spaceId !== ""
    && selectedVenue?.spaces.every((space) => space.id !== ruleFormOpened.spaceId) === true;
  const venueMutationPending = creatingSpace || updatingSpace || deletingSpace || restoringSpace
    || deletingVenue || savingRule || deletingRuleId !== null || restoringRule;

  const loadVenues = useCallback((): void => {
    setLoading(true);
    setLoadError(null);
    void spacesApi.listVenues()
      .then((nextVenues) => {
        setVenues(nextVenues);
      })
      .catch((error: unknown) => {
        const message = actionError(error, "Failed to load venues");
        setLoadError(message);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  const pricingRequest = useLatestRequest();
  const venueRequest = useLatestRequest();
  const loadPricingRules = useCallback((venueId: string): void => {
    const ownsRequest = pricingRequest.begin();
    setPricingError(null);
    setPricingRequests(1);
    setPricingRead(false);
    void pricingApi.listPricingRules(venueId)
      .then((rules) => {
        if (!ownsRequest()) return;
        setPricingRules(rules);
        setPricingRead(true);
      })
      .catch((error: unknown) => {
        if (!ownsRequest()) return;
        setPricingError(actionError(error, "Pricing rules could not be loaded."));
      })
      .finally(() => { if (ownsRequest()) setPricingRequests(0); });
  }, [pricingRequest]);

  useEffect(() => {
    loadVenues();
  }, [loadVenues]);

  // Once the last field is settled its buttons are gone: on to Save, or to
  // Cancel when nothing is left to save.
  useEffect(() => {
    if (!editSpaceSettled.current || editSpaceAsked.length > 0) return;
    editSpaceSettled.current = false;
    if (editSpaceSaveRef.current !== null && !editSpaceSaveRef.current.disabled) editSpaceSaveRef.current.focus();
    else editSpaceCancelRef.current?.focus();
  });

  const handleSelectVenue = useCallback((venueId: string): void => {
    const ownsRequest = venueRequest.begin();
    pricingRequest.invalidate();
    setPricingRequests(0);
    setVenueDetailError(null);
    setLoadingVenueId(venueId);
    setPricingRules([]);
    setPricingRead(false);
    setPricingError(null);
    setDeletedRule(null);
    setAskDeleteRule(null);
    void spacesApi.getVenue(venueId)
      .then((venue) => {
        if (!ownsRequest()) return;
        setSelectedVenue(venue);
        loadPricingRules(venue.id);
      })
      .catch((error: unknown) => {
        if (!ownsRequest()) return;
        const message = actionError(error, "Failed to load venue");
        setVenueDetailError(message);
        addToast(message, "error");
      })
      .finally(() => {
        if (ownsRequest()) setLoadingVenueId(null);
      });
  }, [addToast, loadPricingRules, pricingRequest, venueRequest]);

  /** What a press came to when it did not simply go through: in its own dialog,
   *  or, once the registry has been left, in a notice for the person who
   *  pressed. It stays until it is read: work of theirs may not be saved. */
  const tell = (person: string | null, about: Doubt["about"], words: string, left: string = words): void => {
    if (onScreen.current) setDoubt({ about, words });
    else addToast(left, "error", { person, stay: true });
  };

  const handleCreateVenue = async (): Promise<void> => {
    if (createVenueDisabled) return;
    const person = viewerId;
    const sent = { name: venueName.trim(), slug: generatedVenueSlug, address: venueAddress.trim() };
    // The venues as they stood at the press, so one read back can be told apart.
    const known = new Set(venues.map((venue) => venue.id));
    const unsureBefore = doubt?.about === "createVenue";
    const created = (): void => {
      addToast("Venue created", "success");
      setShowCreateVenue(false);
      setVenueName("");
      setVenueAddress("");
      loadVenues();
    };
    setCreatingVenue(true);
    setDoubt(null);
    try {
      await spacesApi.createVenue(sent);
      created();
    } catch (error: unknown) {
      // A slug already taken, after a press that was never answered, may be that press's own venue.
      if (!saveMayHaveLanded(error) && !(unsureBefore && isSlugTaken(error))) {
        addToast(actionError(error, "Failed to create venue"), "error");
        return;
      }
      const now = await spacesApi.listVenues().catch(() => null);
      if (now?.some((venue) => !known.has(venue.id) && venue.slug === sent.slug && venue.name === sent.name && venue.address === sent.address) === true) {
        created();
      } else if (isSlugTaken(error)) {
        addToast(actionError(error, "Failed to create venue"), "error");
      } else {
        tell(person, "createVenue", UNCONFIRMED.createVenue[now === null ? "unread" : "missing"], LEFT_BEFORE_ANSWER.createVenue);
      }
    } finally {
      setCreatingVenue(false);
    }
  };

  const handleCreateSpace = async (): Promise<void> => {
    if (selectedVenue === null || createSpaceDisabled) return;
    const heightM = Number.parseFloat(spaceHeight);
    if (!Number.isFinite(heightM) || heightM <= 0) {
      addToast("Height must be a positive number", "error");
      return;
    }
    const person = viewerId;
    const sent = { name: spaceName.trim(), slug: slugify(spaceName), heightM, floorPlanOutline: spaceOutline };
    const known = new Set(selectedVenue.spaces.map((space) => space.id));
    const unsureBefore = doubt?.about === "createSpace";
    const created = (): void => {
      addToast("Space created", "success");
      setShowCreateSpace(false);
      setSpaceName("");
      setSpaceHeight("");
      setSpaceOutline([]);
      handleSelectVenue(selectedVenue.id);
    };
    const refused = (error: unknown): void => {
      setSlugHolder(spacesApi.deletedRoomHoldingSlug(error));
      addToast(actionError(error, "Failed to create space"), "error", { person });
    };
    setCreatingSpace(true);
    setDoubt(null);
    try {
      await spacesApi.createSpace(selectedVenue.id, sent);
      created();
    } catch (error: unknown) {
      if (!saveMayHaveLanded(error) && !(unsureBefore && isSlugTaken(error))) {
        refused(error);
        return;
      }
      const now = await spacesApi.getVenue(selectedVenue.id).catch(() => null);
      if (now?.spaces.some((space) => !known.has(space.id) && space.slug === sent.slug && changedRoomFields(sent, storedRoom(space)).length === 0) === true) {
        created();
      } else if (isSlugTaken(error)) {
        refused(error);
      } else {
        tell(person, "createSpace", UNCONFIRMED.createSpace[now === null ? "unread" : "missing"], LEFT_BEFORE_ANSWER.createSpace);
      }
    } finally {
      setCreatingSpace(false);
    }
  };

  const handleRestoreSpace = async (room: { readonly id: string; readonly name: string }): Promise<void> => {
    if (selectedVenue === null || restoringSpace) return;
    // The person bringing it back, taken now: the notice naming the room is
    // shown to them alone. So is a refusal of any change to a room, which
    // repeats the server's words, and those name the room.
    const person = viewerId;
    const back = (): void => {
      addToast(`"${room.name}" is back`, "success", { person });
      setDeletedSpace(null);
      if (slugHolder?.id === room.id) {
        setSlugHolder(null);
        setShowCreateSpace(false);
        setSpaceName("");
        setSpaceHeight("");
        setSpaceOutline([]);
      }
      handleSelectVenue(selectedVenue.id);
    };
    setRestoringSpace(true);
    try {
      await spacesApi.restoreSpace(selectedVenue.id, room.id);
      back();
    } catch (error: unknown) {
      // "No deleted room with that id" may mean that it is back already.
      if (!saveMayHaveLanded(error) && !isMissing(error)) {
        addToast(actionError(error, "Could not bring the space back. It is still deleted."), "error", { person });
        return;
      }
      const now = await spacesApi.getVenue(selectedVenue.id).catch(() => null);
      if (now?.spaces.some((space) => space.id === room.id) === true) back();
      else if (isMissing(error)) addToast(actionError(error, "Could not bring the space back."), "error", { person });
      else addToast(UNCONFIRMED.restoreSpace[now === null ? "unread" : "missing"], "error", { person });
    } finally {
      setRestoringSpace(false);
    }
  };

  const handleDeleteVenue = async (): Promise<void> => {
    if (selectedVenue === null || deletingVenue) return;
    const person = viewerId;
    const deleted = (): void => {
      venueRequest.invalidate();
      pricingRequest.invalidate();
      setLoadingVenueId(null);
      setPricingRequests(0);
      setPricingRules([]);
      setPricingError(null);
      addToast("Venue deleted", "success");
      setSelectedVenue(null);
      setShowDeleteVenue(false);
      loadVenues();
    };
    setDeletingVenue(true);
    setDoubt(null);
    try {
      await spacesApi.deleteVenue(selectedVenue.id);
      deleted();
    } catch (error: unknown) {
      // Not found is gone already, by this person's own unanswered press or someone else's.
      if (isMissing(error)) {
        deleted();
      } else if (!saveMayHaveLanded(error)) {
        // Said in the question itself: a notice would be gone before what still holds the venue is read.
        tell(person, "deleteVenue", actionError(error, "The venue could not be deleted."));
      } else {
        const now = await spacesApi.getVenue(selectedVenue.id).then(() => "there" as const, (failure: unknown) => isMissing(failure) ? "gone" as const : "unread" as const);
        if (now === "gone") deleted();
        else tell(person, "deleteVenue", UNCONFIRMED.deleteVenue[now === "there" ? "missing" : "unread"], LEFT_BEFORE_ANSWER.deleteVenue);
      }
    } finally {
      setDeletingVenue(false);
    }
  };

  const openEditSpace = (space: Space): void => {
    setDoubt(null);
    setEditSpaceAsked([]);
    editSpaceUnanswered.current = [];
    setEditingSpace(space);
    setEditSpaceName(space.name);
    setEditSpaceHeight(space.heightM);
    setEditSpaceOutline(space.floorPlanOutline);
  };

  /** Puts what is stored now in a box of the room form. */
  const showStoredRoomField = (field: RoomField, stored: Pick<Space, "name" | "heightM" | "floorPlanOutline">): void => {
    if (field === "name") setEditSpaceName(stored.name);
    else if (field === "heightM") setEditSpaceHeight(stored.heightM);
    else setEditSpaceOutline(stored.floorPlanOutline);
  };

  const handleEditSpace = async (): Promise<void> => {
    if (selectedVenue === null || editingSpace === null || editSpaceDisabled) return;
    const heightM = Number.parseFloat(editSpaceHeight);
    if (!Number.isFinite(heightM) || heightM <= 0) {
      addToast("Name and positive height required", "error");
      return;
    }
    const person = viewerId;
    const typed = editSpaceTyped;
    const shown = storedRoom(editingSpace);
    // Only what this person changed goes, with what the form showed for it.
    const changes = pickRoomFields(typed, editSpaceChanges);
    const expected = pickRoomFields(shown, editSpaceChanges);
    const saved = (): void => {
      addToast("Space updated", "success");
      setEditingSpace(null);
      handleSelectVenue(selectedVenue.id);
    };
    /** The room as it is stored now, under the form. Its boxes are held while
     *  a save is on its way, so they still say what they said at the press. */
    const meet = (now: Pick<Space, "name" | "heightM" | "floorPlanOutline">): readonly RoomField[] => {
      const standing = roomStanding(shown, storedRoom(now), typed);
      setEditingSpace({ ...editingSpace, name: now.name, heightM: now.heightM, floorPlanOutline: now.floorPlanOutline });
      for (const field of standing.take) showStoredRoomField(field, now);
      setEditSpaceAsked(standing.ask);
      return standing.ask;
    };
    const send = async (): Promise<void> => {
      try {
        await spacesApi.updateSpace(selectedVenue.id, editingSpace.id, { ...changes, expected });
      } catch (error: unknown) {
        // What stands there instead may be this dialog's own earlier press,
        // whose answer never came: the save then goes once more, over it.
        const now = spacesApi.spaceFromRefusal(error);
        if (now === null) throw error;
        const stored = storedRoom(now);
        const ownEarlier = now.changed.every((field) => editSpaceUnanswered.current.some((earlier) => earlier[field] !== undefined && sameRoomField(field, { ...stored, ...earlier }, stored)));
        if (!ownEarlier) throw error;
        await spacesApi.updateSpace(selectedVenue.id, editingSpace.id, { ...changes, expected: { ...expected, ...pickRoomFields(stored, now.changed) } });
      }
    };
    setUpdatingSpace(true);
    setDoubt(null);
    try {
      await send();
      saved();
    } catch (error: unknown) {
      const changed = spacesApi.spaceFromRefusal(error);
      if (changed !== null) {
        if (onScreen.current) meet(changed);
        else addToast(LEFT_BEFORE_ANSWER.editSpaceChanged, "error", { person, stay: true });
      } else if (isMissing(error)) {
        tell(person, "editSpace", UNCONFIRMED.editSpace.gone);
      } else if (!saveMayHaveLanded(error)) {
        addToast(actionError(error, "Failed to update space"), "error", { person });
      } else {
        editSpaceUnanswered.current = [...editSpaceUnanswered.current, changes];
        const now = await spacesApi.getVenue(selectedVenue.id).catch(() => null);
        const room = now?.spaces.find((space) => space.id === editingSpace.id);
        if (now === null) {
          tell(person, "editSpace", UNCONFIRMED.editSpace.unread, LEFT_BEFORE_ANSWER.editSpace);
        } else if (room === undefined) {
          tell(person, "editSpace", UNCONFIRMED.editSpace.gone);
        } else if (editSpaceChanges.every((field) => sameRoomField(field, storedRoom(room), typed))) {
          saved();
        } else if (!onScreen.current || meet(room).length === 0) {
          tell(person, "editSpace", UNCONFIRMED.editSpace.missing, LEFT_BEFORE_ANSWER.editSpace);
        }
      }
    } finally {
      setUpdatingSpace(false);
    }
  };

  const handleDeleteSpace = async (spaceId: string): Promise<void> => {
    if (selectedVenue === null || deletingSpace) return;
    const person = viewerId;
    const deleted = (): void => {
      addToast("Space deleted", "success");
      setDeletedSpace({ id: spaceId, name: selectedVenue.spaces.find((space) => space.id === spaceId)?.name ?? "the space", venueId: selectedVenue.id });
      setDeletingSpaceId(null);
      handleSelectVenue(selectedVenue.id);
    };
    setDeletingSpace(true);
    setDoubt(null);
    try {
      await spacesApi.deleteSpace(selectedVenue.id, spaceId);
      deleted();
    } catch (error: unknown) {
      if (isMissing(error)) {
        deleted();
      } else if (!saveMayHaveLanded(error)) {
        // In the question itself, as for a venue, and only to the person who pressed: the server's words name the room.
        if ((useAuthStore.getState().user?.id ?? null) === person) tell(person, "deleteSpace", actionError(error, "The space could not be deleted."));
      } else {
        const now = await spacesApi.getVenue(selectedVenue.id).catch(() => null);
        if (now !== null && now.spaces.every((space) => space.id !== spaceId)) deleted();
        else tell(person, "deleteSpace", UNCONFIRMED.deleteSpace[now === null ? "unread" : "missing"], LEFT_BEFORE_ANSWER.deleteSpace);
      }
    } finally {
      setDeletingSpace(false);
    }
  };

  const openRuleForm = (form: RuleForm): void => {
    const fields = form.mode === "edit" ? ruleFormFieldsOf(form.rule) : EMPTY_RULE_FIELDS;
    setRuleName(fields.name);
    setRuleType(fields.type);
    setRuleAmount(fields.amount);
    setRuleSpaceId(fields.spaceId);
    setRuleFrom(fields.from);
    setRuleUntil(fields.until);
    setRuleFromPartial(false);
    setRuleUntilPartial(false);
    setRuleFormOpened(fields);
    ruleFormTurn.current += 1;
    ruleUnanswered.current = [];
    setRuleCheck(null);
    setRuleForm(form);
  };

  const closeRuleForm = (): void => {
    setRuleForm(null);
    ruleFormTurn.current += 1;
    setRuleCheck(null);
    setRuleName("");
    setRuleType("flat_rate");
    setRuleAmount("");
    setRuleSpaceId("");
    setRuleFrom("");
    setRuleUntil("");
    setRuleFromPartial(false);
    setRuleUntilPartial(false);
    setRuleFormOpened(EMPTY_RULE_FIELDS);
  };

  /** Reads the venue's rules again after a new rule's answer was lost, and
   *  says in the form whether the rule is among them. Create Rule waits. */
  const checkLostCreate = async (venueId: string, sent: SentRule, known: ReadonlySet<string>): Promise<void> => {
    const turn = ruleFormTurn.current;
    const say = (check: RuleCheck): void => { if (ruleFormTurn.current === turn) setRuleCheck(check); };
    say({ kind: "reading", sent, known });
    const ownsRequest = pricingRequest.begin();
    setPricingError(null);
    setPricingRequests(1);
    setPricingRead(false);
    try {
      const rules = await pricingApi.listPricingRules(venueId);
      if (!ownsRequest()) {
        say({ kind: "unread", sent, known });
        return;
      }
      setPricingRules(rules);
      setPricingRead(true);
      const made = rules.find((rule) => isSentRule(rule, sent, known));
      say(made === undefined ? { kind: "absent", sent, known } : { kind: "found", sent, known, name: made.name });
    } catch (error: unknown) {
      if (ownsRequest()) setPricingError(actionError(error, "Pricing rules could not be loaded."));
      say({ kind: "unread", sent, known });
    } finally {
      if (ownsRequest()) setPricingRequests(0);
    }
  };

  /** A colleague changed the rule while it was open here, so nothing was
   *  saved: the form goes on over the rule as it stands, with theirs in every
   *  field left alone and what was typed kept, and the saved rule is said. One
   *  that goes by guest bands now has theirs in its type and amount as well:
   *  the form holds both, and neither may be sent over the bands. */
  const keepTypedOver = (rule: RateAsItStands, rooms: readonly Space[]): void => {
    const theirs = ruleFormFieldsOf(rule);
    const banded = rule.type === "tiered";
    const letGo = !banded ? [] : [
      ...(ruleAmount !== ruleFormOpened.amount ? ["the price you typed"] : []),
      ...(ruleType !== ruleFormOpened.type ? ["the way of charging you chose"] : []),
    ];
    if (ruleName === ruleFormOpened.name) setRuleName(theirs.name);
    if (banded || ruleType === ruleFormOpened.type) setRuleType(theirs.type);
    if (banded || ruleAmount === ruleFormOpened.amount) setRuleAmount(theirs.amount);
    if (ruleSpaceId === ruleFormOpened.spaceId) setRuleSpaceId(theirs.spaceId);
    if (ruleFrom === ruleFormOpened.from) setRuleFrom(theirs.from);
    if (ruleUntil === ruleFormOpened.until) setRuleUntil(theirs.until);
    setRuleFormOpened(theirs);
    setRuleForm({ mode: "edit", rule });
    const saved = `“${rule.name}”, ${priceWords(rule)}, ${roomName(rule.spaceId, rooms)}, ${describeWindow(rule)}`;
    const typed = letGo.length === 0 ? "What you typed is still in the form."
      : `It goes by guest numbers now, so ${letGo.join(" and ")} ${letGo.length === 1 ? "is" : "are"} left out. Anything else you typed is still in the form.`;
    addToast(notSavedNowWords("rate", rule.updatedAt, Date.now(), `The saved rate is ${saved}. ${typed}`), "error", { person: viewerId, stay: true });
  };

  const handleSaveRule = async (): Promise<void> => {
    if (selectedVenue === null || ruleForm === null || saveRuleDisabled) return;
    const amountMinor = parsePoundsToMinor(ruleAmount);
    // An amount that is held is never sent, so it need not be read.
    if (amountMinor === null && ruleAmountNote === null) {
      ruleFigure.refuse();
      return;
    }
    // Both times or neither, as the API insists; the button is held while
    // the form says otherwise, so this only guards the type.
    if (ruleWindow.kind !== "any" && ruleWindow.kind !== "set") return;
    const body = {
      name: ruleName.trim(),
      type: ruleType,
      amount: (amountMinor ?? 0) / 100,
      spaceId: ruleSpaceId !== "" ? ruleSpaceId : null,
      appliesFrom: ruleWindow.appliesFrom,
      appliesUntil: ruleWindow.appliesUntil,
    };
    // The rules as they stood at the press, so one read back can be told apart.
    const known: ReadonlySet<string> = new Set(pricingRules.map((rule) => rule.id));
    const person = viewerId;
    // Only what changed goes: a field left as it was is not re-sent,
    // so a rule whose room has since left the venue can still be renamed.
    // Each end of the window goes alone; the API keeps the stored other
    // end under the rule's lock and judges the pair as it will be stored.
    const opened = ruleFormOpened;
    const change: pricingApi.UpdatePricingRuleInput = {
      ...(ruleName !== opened.name ? { name: body.name } : {}),
      ...(ruleType !== opened.type ? { type: body.type } : {}),
      ...(ruleAmount !== opened.amount ? { amount: body.amount } : {}),
      ...(ruleSpaceId !== opened.spaceId ? { spaceId: body.spaceId } : {}),
      ...(ruleFrom !== opened.from ? { appliesFrom: body.appliesFrom } : {}),
      ...(ruleUntil !== opened.until ? { appliesUntil: body.appliesUntil } : {}),
    };
    const send = async (rule: PricingRule): Promise<void> => {
      try {
        await pricingApi.updatePricingRule(selectedVenue.id, rule.id, { ...change, seen: seenOf(rule, change) });
      } catch (error: unknown) {
        // What stands there instead may be this form's own earlier press,
        // whose answer never came: the save then goes once more, over it.
        const refused = pricingApi.rateChangedSinceSeen(error);
        if (refused === null || refused.rule === null || !putThereByOwn(refused.rule, refused.fields, ruleUnanswered.current)) throw error;
        await pricingApi.updatePricingRule(selectedVenue.id, rule.id, { ...change, seen: seenOf(refused.rule, change) });
      }
    };
    /** A change whose answer was lost: the rates are read again, and it is
     *  saved when the rate says what was sent. Else the form stays as it is. */
    const settleLostChange = async (ruleId: string): Promise<void> => {
      ruleUnanswered.current = [...ruleUnanswered.current, change];
      const rules = await pricingApi.listPricingRules(selectedVenue.id).catch(() => null);
      if (!onScreen.current) {
        addToast(LEFT_BEFORE_ANSWER.editRule, "error", { person, stay: true });
        return;
      }
      if (rules !== null) {
        pricingRequest.invalidate();
        setPricingRequests(0);
        setPricingRules(rules);
        setPricingRead(true);
      }
      const now = rules?.find((rule) => rule.id === ruleId);
      if (now !== undefined && putThereByOwn(now, PRICING_RULE_SEEN_FIELDS.filter((field) => change[field] !== undefined), [change])) {
        addToast("Pricing rule saved", "success");
        closeRuleForm();
        return;
      }
      addToast(UNCONFIRMED.editRule[rules === null ? "unread" : now === undefined ? "gone" : "missing"], "error", { person, stay: true });
    };
    setSavingRule(true);
    try {
      if (ruleForm.mode === "edit") {
        await send(ruleForm.rule);
        addToast("Pricing rule saved", "success");
      } else {
        await pricingApi.createPricingRule(selectedVenue.id, body);
        addToast("Pricing rule created", "success");
      }
      closeRuleForm();
      loadPricingRules(selectedVenue.id);
    } catch (error: unknown) {
      if (ruleForm.mode === "create" && createMayHaveSaved(error)) {
        // The create carries no key the API could answer a repeat with, so a
        // second press could add the rule twice: the list is read again
        // first, and the form says what it found.
        void checkLostCreate(selectedVenue.id, body, known);
        return;
      }
      if (ruleForm.mode === "edit" && saveMayHaveLanded(error)) {
        await settleLostChange(ruleForm.rule.id);
        return;
      }
      const refused = pricingApi.rateChangedSinceSeen(error);
      if (refused !== null && !onScreen.current) {
        addToast(LEFT_BEFORE_ANSWER.editRuleChanged, "error", { person, stay: true });
        return;
      }
      if (refused !== null || isMissing(error)) loadPricingRules(selectedVenue.id);
      if (refused !== null && refused.rule !== null) {
        keepTypedOver(refused.rule, selectedVenue.spaces);
        return;
      }
      addToast(ruleSaveError(error, ruleForm.mode === "edit" ? "Failed to save pricing rule" : "Failed to create pricing rule"), "error");
    } finally {
      setSavingRule(false);
    }
  };

  const handleDeleteRule = async (rule: PricingRule): Promise<void> => {
    if (selectedVenue === null || deletingRuleId !== null) return;
    setDeletingRuleId(rule.id);
    try {
      await pricingApi.deletePricingRule(selectedVenue.id, rule.id);
      setDeletedRule(rule);
      loadPricingRules(selectedVenue.id);
    } catch (error: unknown) {
      addToast(actionError(error, "Failed to delete pricing rule"), "error");
    } finally {
      setDeletingRuleId(null);
      setAskDeleteRule(null);
    }
  };

  const handleRestoreRule = async (): Promise<void> => {
    if (selectedVenue === null || deletedRule === null || restoringRule) return;
    // The person bringing it back, taken now: the notice naming the rule is shown to them alone.
    const person = viewerId;
    setRestoringRule(true);
    try {
      await pricingApi.restorePricingRule(selectedVenue.id, deletedRule.id, deletedRule.isActive);
      addToast(`Pricing rule "${deletedRule.name}" is back`, "success", { person });
      setDeletedRule(null);
      loadPricingRules(selectedVenue.id);
    } catch (error: unknown) {
      addToast(actionError(error, "Could not bring the pricing rule back. It is still deleted."), "error");
    } finally {
      setRestoringRule(false);
    }
  };

  if (loading) {
    return <StatusPanel active title="Loading venues" />;
  }

  if (loadError !== null) {
    return (
      <StatusPanel
        title="Venue registry unavailable"
        body={loadError}
        actionLabel="Retry"
        onAction={loadVenues}
      />
    );
  }

  if (selectedVenue !== null) {
    return (
      <section className="admin-panel-shell" aria-labelledby="admin-panel-venue-title">
        <button
          type="button"
          className="admin-panel-link"
          disabled={venueMutationPending}
          onClick={() => {
            venueRequest.invalidate();
            pricingRequest.invalidate();
            setLoadingVenueId(null);
            setPricingRequests(0);
            setSelectedVenue(null);
          }}
        >
          Back to venues
        </button>

        <header className="admin-panel-header">
          <div>
            <h2 id="admin-panel-venue-title">{selectedVenue.name}</h2>
            <p>{selectedVenue.address}</p>
          </div>
          <button
            type="button"
            className="admin-panel-button admin-panel-button--danger"
            onClick={() => {
              setDoubt(null);
              setShowDeleteVenue(true);
            }}
          >
            Delete Venue
          </button>
        </header>

        {loadingVenueId === selectedVenue.id && <ActivityStatus>Refreshing venue details…</ActivityStatus>}

        <div className="admin-panel-metrics" aria-label="Venue registry summary">
          <article>
            <span>{selectedVenue.spaces.length.toLocaleString("en-GB")}</span>
            <p>spaces registered</p>
          </article>
          <article>
            <span>{pricingRules.length.toLocaleString("en-GB")}</span>
            <p>pricing rules</p>
          </article>
          <article>
            <span>{selectedVenue.slug}</span>
            <p>public slug</p>
          </article>
        </div>

        <section className="admin-panel-section" aria-labelledby="admin-panel-spaces-title">
          <div className="admin-panel-section-header">
            <div>
              <h3 id="admin-panel-spaces-title">Spaces</h3>
            </div>
            <button
              type="button"
              className="admin-panel-button admin-panel-button--primary"
              onClick={() => {
                setDoubt(null);
                setShowCreateSpace(true);
              }}
            >
              New Space
            </button>
          </div>

          {deletedSpace !== null && deletedSpace.venueId === selectedVenue.id && (
            <div className="admin-panel-undo" role="status">
              <span>Deleted &ldquo;{deletedSpace.name}&rdquo;.</span>
              <button
                type="button"
                className="admin-panel-button admin-panel-button--secondary"
                disabled={restoringSpace}
                aria-busy={restoringSpace}
                aria-label={`Undo: bring back ${deletedSpace.name}`}
                onClick={() => {
                  void handleRestoreSpace(deletedSpace);
                }}
              >
                {restoringSpace && <ActivityIndicator size={16} />} Undo
              </button>
            </div>
          )}

          {selectedVenue.spaces.length === 0 ? (
            <div className="admin-panel-empty">No spaces yet. Create one before layout planning, pricing, or loadout work can be trusted.</div>
          ) : (
            <div className="admin-panel-list">
              {selectedVenue.spaces.map((space) => (
                <article key={space.id} className="admin-panel-record">
                  <div>
                    <h4>{space.name}</h4>
                    <p>{space.widthM}m x {space.lengthM}m x {space.heightM}m</p>
                    <small>slug: {space.slug}</small>
                  </div>
                  <div className="admin-panel-actions">
                    <button
                      type="button"
                      className="admin-panel-button admin-panel-button--secondary"
                      aria-label={`Edit space ${space.name}`}
                      onClick={() => {
                        openEditSpace(space);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="admin-panel-button admin-panel-button--danger-subtle"
                      aria-label={`Delete space ${space.name}`}
                      onClick={() => {
                        setDoubt(null);
                        setDeletingSpaceId(space.id);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="admin-panel-section" aria-labelledby="admin-panel-pricing-title">
          <div className="admin-panel-section-header">
            <div>
              <h3 id="admin-panel-pricing-title">Room Hire Pricing</h3>
            </div>
            <button
              type="button"
              className="admin-panel-button admin-panel-button--primary"
              onClick={() => {
                openRuleForm({ mode: "create" });
              }}
            >
              New Rule
            </button>
          </div>

          {pricingError !== null ? (
            <div className="admin-panel-inline-error" role="alert">
              <span>{pricingError}</span>
              <button
                type="button"
                className="admin-panel-link"
                onClick={() => {
                  loadPricingRules(selectedVenue.id);
                }}
              >
                Retry pricing
              </button>
            </div>
          ) : null}

          {deletedRule !== null && (
            <div className="admin-panel-undo" role="status">
              <span>Deleted &ldquo;{deletedRule.name}&rdquo;.</span>
              <button
                type="button"
                className="admin-panel-button admin-panel-button--secondary"
                disabled={restoringRule}
                aria-busy={restoringRule}
                aria-label={`Undo: bring back ${deletedRule.name}`}
                onClick={() => {
                  void handleRestoreRule();
                }}
              >
                {restoringRule && <ActivityIndicator size={16} />} Undo
              </button>
            </div>
          )}
          {pricingRequests > 0 && <ActivityStatus>Loading pricing rules…</ActivityStatus>}
          {pricingRules.length === 0 ? (
            // Said only when the rules were read: a failed read knows nothing.
            pricingRequests === 0 && pricingError === null && <div className="admin-panel-empty">No pricing rules configured.</div>
          ) : (
            <div className="admin-panel-table-wrap">
              <table className="admin-panel-table">
                <thead>
                  <tr>
                    <th>Rule</th>
                    <th>Amount</th>
                    <th>Type</th>
                    <th>Hours</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pricingRules.map((rule) => (
                    <tr key={rule.id}>
                      <td>{rule.name}</td>
                      <td>{rule.type === "tiered" ? tierBandsWords(rule) : formatCurrency(rule.amount, rule.currency)}</td>
                      <td>{labelize(rule.type)}</td>
                      <td className="admin-panel-hours">{describeWindow(rule)}</td>
                      <td>
                        <span className={`admin-panel-chip ${rule.isActive ? "admin-panel-chip--ready" : "admin-panel-chip--blocked"}`}>
                          {rule.isActive ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="admin-panel-row-actions">
                        <button
                          type="button"
                          className="admin-panel-button admin-panel-button--secondary"
                          aria-label={`Edit pricing rule ${rule.name}`}
                          disabled={venueMutationPending}
                          onClick={() => {
                            openRuleForm({ mode: "edit", rule });
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="admin-panel-button admin-panel-button--danger-subtle"
                          aria-label={`Delete pricing rule ${rule.name}`}
                          disabled={deletingRuleId !== null}
                          aria-busy={deletingRuleId === rule.id}
                          onClick={() => {
                            setAskDeleteRule(rule);
                          }}
                        >
                          {deletingRuleId === rule.id && <ActivityIndicator size={16} />} {deletingRuleId === rule.id ? "Deleting" : "Delete"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {showCreateSpace ? (
          <FormModal
            title="New Space"
            description="Use the room’s actual floor outline."
            wide
            dirty={spaceName !== "" || spaceHeight !== "" || spaceOutline.length > 0}
            onClose={() => {
              if (creatingSpace) return;
              setShowCreateSpace(false);
              setSpaceOutline([]);
              setSlugHolder(null);
            }}
            footer={(
              <>
                <button
                  type="button"
                  className="admin-panel-button admin-panel-button--secondary"
                  disabled={creatingSpace}
                  onClick={() => {
                    setShowCreateSpace(false);
                    setSpaceOutline([]);
                    setSlugHolder(null);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="admin-panel-button admin-panel-button--primary"
                  disabled={createSpaceDisabled}
                  onClick={() => {
                    void handleCreateSpace();
                  }}
                >
                  {creatingSpace && <ActivityIndicator size={18} />} {creatingSpace ? "Creating Space" : "Create Space"}
                </button>
              </>
            )}
          >
            {doubt?.about === "createSpace" ? <div className="admin-panel-inline-error" role="alert"><p>{doubt.words}</p></div> : null}
            {/* Held while the save is on its way: the form closes once it lands,
                so words typed meanwhile would go with it. */}
            <TextField label="Space Name" value={spaceName} onChange={(name) => { setSpaceName(name); setSlugHolder(null); }} placeholder="Grand Hall" disabled={creatingSpace} />
            {slugHolder !== null && (
              <div className="admin-panel-undo" role="status">
                <span>&ldquo;{slugHolder.name}&rdquo; was deleted and still has this name. Bring it back as it was, or choose another name.</span>
                <button
                  type="button"
                  className="admin-panel-button admin-panel-button--secondary"
                  disabled={restoringSpace}
                  aria-busy={restoringSpace}
                  aria-label={`Bring back ${slugHolder.name}`}
                  onClick={() => {
                    void handleRestoreSpace(slugHolder);
                  }}
                >
                  {restoringSpace && <ActivityIndicator size={16} />} Bring it back
                </button>
              </div>
            )}
            <div className="admin-panel-field admin-panel-field--wide">
              <span>Floor plan</span>
              <PolygonEditor value={spaceOutline} onChange={setSpaceOutline} onPartial={setOutlinePartial} disabled={creatingSpace} />
            </div>
            <TextField label="Height (m)" value={spaceHeight} onChange={setSpaceHeight} type="number" step="0.1" min="0" placeholder="7" disabled={creatingSpace} />
          </FormModal>
        ) : null}

        {ruleForm !== null ? (
          <FormModal
            title={ruleForm.mode === "edit" ? "Edit Pricing Rule" : "New Pricing Rule"}
            dirty={ruleFormDirty}
            onClose={() => {
              if (!savingRule) closeRuleForm();
            }}
            footer={(
              <>
                <button
                  type="button"
                  className="admin-panel-button admin-panel-button--secondary"
                  disabled={savingRule}
                  onClick={closeRuleForm}
                >
                  {ruleCheck?.kind === "found" ? "Close" : "Cancel"}
                </button>
                <button
                  type="button"
                  className="admin-panel-button admin-panel-button--primary"
                  disabled={saveRuleDisabled}
                  onClick={() => {
                    void handleSaveRule();
                  }}
                >
                  {savingRule && <ActivityIndicator size={18} />} {ruleFormButtonLabel(ruleForm, savingRule)}
                </button>
              </>
            )}
          >
            {ruleCheck !== null ? (
              <div className="admin-panel-inline-error" role="alert" data-testid="rule-create-unconfirmed">
                <div>
                  {ruleCheck.kind === "found" ? (
                    <p>A rule with these details, &ldquo;{ruleCheck.name}&rdquo;, is now in the venue's rules, so it is not created again here.</p>
                  ) : <p>{RULE_UNCONFIRMED}</p>}
                  {ruleCheck.kind === "reading" ? <ActivityStatus>Reading the venue's rules again…</ActivityStatus> : null}
                  {ruleCheck.kind === "absent" ? (
                    <p>The venue's rules, read again just now, do not hold it. Create Rule sends it again; check the list once it has.</p>
                  ) : null}
                  {ruleCheck.kind === "unread" ? (
                    <p>Create Rule waits, because the venue's rules could not be read again: it may already be among them.</p>
                  ) : null}
                </div>
                {ruleCheck.kind === "unread" ? (
                  <button
                    type="button"
                    className="admin-panel-link"
                    onClick={() => {
                      void checkLostCreate(selectedVenue.id, ruleCheck.sent, ruleCheck.known);
                    }}
                  >
                    Read the rules again
                  </button>
                ) : null}
              </div>
            ) : null}
            {/* Every field is held while a save is on its way: the form closes once
                it lands, so words typed meanwhile would go with it. */}
            <TextField label="Rule Name" value={ruleName} onChange={setRuleName} placeholder="Grand Hall Half Day" disabled={savingRule} />
            <SelectField label="Space (optional)" value={ruleSpaceId} onChange={setRuleSpaceId} disabled={savingRule}>
              <option value="">Venue-wide</option>
              {ruleRoomMissing ? <option value={ruleFormOpened.spaceId}>Room no longer listed (as entered)</option> : null}
              {selectedVenue.spaces.map((space) => (
                <option key={space.id} value={space.id}>{space.name}</option>
              ))}
            </SelectField>
            <SelectField
              label="Type"
              value={ruleType}
              disabled={savingRule || ruleTiered}
              onChange={(value) => {
                setRuleType(value as PricingRule["type"]);
              }}
            >
              <option value="flat_rate">Flat Rate</option>
              <option value="per_hour">Per Hour</option>
              <option value="per_head">Per Head</option>
              {/* No Tiered for a new rule: tiers cannot be entered here, and a
                  tiered rule without them prices at nothing
                  (services/price-calculator.ts). A tiered rule being changed
                  keeps its type. */}
              {ruleForm.mode === "edit" && ruleForm.rule.type === "tiered" ? <option value="tiered">Tiered (as entered)</option> : null}
            </SelectField>
            <TextField
              label={`Amount (${ruleCurrency})`}
              value={ruleAmount}
              onChange={setRuleAmount}
              onLeave={ruleFigure.leave}
              inputMode="decimal"
              placeholder="500"
              invalid={ruleAmountNote === null && ruleFigure.fault !== null}
              describedBy={ruleAmountNote !== null ? "pricing-rule-amount-note" : ruleFigure.fault === null ? undefined : ruleFigure.faultId}
              disabled={savingRule || ruleAmountNote !== null}
            />
            {ruleAmountNote === null && ruleFigure.fault !== null ? (
              <p id={ruleFigure.faultId} className="admin-panel-field-note admin-panel-field-note--hold" role="alert">{ruleFigure.fault}</p>
            ) : null}
            {ruleAmountNote !== null ? (
              <p id="pricing-rule-amount-note" className="admin-panel-field-note admin-panel-field-note--hold">{ruleAmountNote}</p>
            ) : null}
            <fieldset className="admin-panel-fieldset">
              <legend>Time of day</legend>
              <div className="admin-panel-field-row">
                <TextField
                  label="Applies from"
                  value={ruleFrom}
                  type="time"
                  describedBy="pricing-rule-window-note"
                  invalid={ruleWindowNote !== null}
                  disabled={savingRule}
                  onChange={setRuleFrom}
                  onPartial={setRuleFromPartial}
                />
                <TextField
                  label="Applies until"
                  value={ruleUntil}
                  type="time"
                  describedBy="pricing-rule-window-note"
                  invalid={ruleWindowNote !== null}
                  disabled={savingRule}
                  onChange={setRuleUntil}
                  onPartial={setRuleUntilPartial}
                />
              </div>
              {/* One live region, always mounted, so a change of words is
                  read out; the inputs point at it. */}
              <p
                id="pricing-rule-window-note"
                role="status"
                className={`admin-panel-field-note${ruleWindowNote !== null ? " admin-panel-field-note--hold" : ""}`}
              >
                {ruleWindowNote ?? WINDOW_COPY.hint}
              </p>
            </fieldset>
            {ruleCheck !== null && ruleCheck.kind !== "absent" ? null : rulesReading ? (
              <ActivityStatus>Reading the venue's rules, to say what this one does beside them. Saving waits for them…</ActivityStatus>
            ) : !pricingRead ? (
              <div className="admin-panel-inline-error" role="alert">
                <span>The venue's rules could not be read, so this form cannot say what the rule does beside them. Saving waits until they are.</span>
                <button
                  type="button"
                  className="admin-panel-link"
                  onClick={() => {
                    loadPricingRules(selectedVenue.id);
                  }}
                >
                  Read the rules again
                </button>
              </div>
            ) : null}
            <SpokenLines lines={spoken(ruleLines)}>
              {(lines) => (
                <>
                  {lines.map((line) => <p key={line} className="admin-panel-field-note">{line}</p>)}
                  {ruleLines.some(({ asks }) => asks) ? (
                    <p className="admin-panel-field-note">
                      {SAID_BY_THE_VENUE}
                      {ownVenue ? <> <a className="admin-panel-note-link" href={PRICING_DESK_HREF} target="_blank" rel="noreferrer">{PRICING_DESK_LINK}</a></> : null}
                    </p>
                  ) : null}
                </>
              )}
            </SpokenLines>
          </FormModal>
        ) : null}

        {askDeleteRule !== null ? (
          <ConfirmModal
            title="Delete Pricing Rule"
            message={[
              `Delete “${askDeleteRule.name}”? Quotes made from now cannot use it; quotes already made keep it. You can undo it straight after.`,
              ...(madeForDeleted.length === 0 ? [] : [madeForItWords(madeForDeleted, offMeanwhile(madeForDeleted, pricingRules.filter(({ id }) => id !== askDeleteRule.id), venueToday(selectedVenue?.timezone))), SAID_BY_THE_VENUE]),
            ].join("\n")}
            ways={madeForDeleted.length > 0 && ownVenue ? [{ key: "pricing-desk", label: PRICING_DESK_LINK, onPress: () => { window.open(PRICING_DESK_HREF, "_blank", "noopener"); } }] : []}
            errorMessage={pricingRead || rulesReading ? null : "The venue's rules could not be read again, so this cannot say which of them were made for it. Deleting waits until they are."}
            waitingMessage={rulesReading ? "Reading the venue's rules…" : null}
            confirmLabel={pricingRead || rulesReading ? "Delete" : "Read the rules again"}
            confirmColor={pricingRead || rulesReading ? undefined : "var(--vv-forest)"}
            inFlight={deletingRuleId !== null}
            onConfirm={() => {
              if (pricingRead) void handleDeleteRule(askDeleteRule);
              else loadPricingRules(selectedVenue.id);
            }}
            onCancel={() => {
              if (deletingRuleId === null) setAskDeleteRule(null);
            }}
          />
        ) : null}

        {showDeleteVenue ? (
          <ConfirmModal
            title="Delete Venue"
            message={`Delete "${selectedVenue.name}"? It stops showing in Venviewer. Its ${counted(selectedVenue.spaces.length, "space")}, ${counted(pricingRules.length, "pricing rule")} and saved layouts are kept, not erased. A venue with bookings still to come cannot be deleted.`}
            errorMessage={doubt?.about === "deleteVenue" ? doubt.words : null}
            confirmLabel={deletingVenue ? "Deleting" : "Delete"}
            inFlight={deletingVenue}
            onConfirm={() => {
              void handleDeleteVenue();
            }}
            onCancel={() => {
              if (!deletingVenue) setShowDeleteVenue(false);
            }}
          />
        ) : null}

        {deletingSpaceId !== null ? (
          <ConfirmModal
            title="Delete Space"
            message={`Delete "${selectedVenue.spaces.find((space) => space.id === deletingSpaceId)?.name ?? "this space"}"? It stops showing in Venviewer, and its past bookings leave the Diary with it. Its saved layouts and loadouts are kept, not erased, and it can be brought back. A space with bookings still to come cannot be deleted.`}
            errorMessage={doubt?.about === "deleteSpace" ? doubt.words : null}
            confirmLabel={deletingSpace ? "Deleting" : "Delete"}
            inFlight={deletingSpace}
            onConfirm={() => {
              void handleDeleteSpace(deletingSpaceId);
            }}
            onCancel={() => {
              if (!deletingSpace) setDeletingSpaceId(null);
            }}
          />
        ) : null}

        {editingSpace !== null ? (
          <FormModal
            title="Edit Space"
            description="Match geometry to the reviewed floor plan."
            wide
            dirty={editSpaceChanges.length > 0 || editSpaceAsked.length > 0 || outlinePartial}
            onClose={() => {
              if (!updatingSpace) setEditingSpace(null);
            }}
            footer={(
              <>
                <button
                  ref={editSpaceCancelRef}
                  type="button"
                  className="admin-panel-button admin-panel-button--secondary"
                  disabled={updatingSpace}
                  onClick={() => {
                    setEditingSpace(null);
                  }}
                >
                  Cancel
                </button>
                <button
                  ref={editSpaceSaveRef}
                  type="button"
                  className="admin-panel-button admin-panel-button--primary"
                  disabled={editSpaceDisabled}
                  onClick={() => {
                    void handleEditSpace();
                  }}
                >
                  {updatingSpace && <ActivityIndicator size={18} />} {updatingSpace ? "Saving Changes" : "Save Changes"}
                </button>
              </>
            )}
          >
            {doubt?.about === "editSpace" ? <div className="admin-panel-inline-error" role="alert"><p>{doubt.words}</p></div> : null}
            {editSpaceAsked.length > 0 ? (
              <SavedOrYours
                words={SPACE_CHANGED_ELSEWHERE}
                fields={editSpaceAsked.map((field) => ({
                  field, label: ROOM_FIELD_LABELS[field],
                  saved: roomFieldWords(field, storedRoom(editingSpace)), yours: roomFieldWords(field, editSpaceTyped),
                }))}
                onChoose={(field, choice) => {
                  editSpaceSettled.current = true;
                  if (choice === "saved") showStoredRoomField(field, editingSpace);
                  setEditSpaceAsked((asked) => asked.filter((one) => one !== field));
                }}
              />
            ) : null}
            <TextField label="Space Name" value={editSpaceName} onChange={setEditSpaceName} disabled={updatingSpace} />
            <div className="admin-panel-field admin-panel-field--wide">
              <span>Floor plan</span>
              <PolygonEditor value={editSpaceOutline} onChange={setEditSpaceOutline} onPartial={setOutlinePartial} disabled={updatingSpace} />
            </div>
            <TextField label="Height (m)" value={editSpaceHeight} onChange={setEditSpaceHeight} type="number" step="0.1" min="0" disabled={updatingSpace} />
          </FormModal>
        ) : null}
      </section>
    );
  }

  return (
    <section className="admin-panel-shell" aria-labelledby="admin-panel-title">
      <header className="admin-panel-header">
        <div>
          <p className="admin-panel-kicker">Platform admin</p>
          <h2 id="admin-panel-title">Venue Registry</h2>
        </div>
        <button
          type="button"
          className="admin-panel-button admin-panel-button--primary"
          onClick={() => {
            setDoubt(null);
            setShowCreateVenue(true);
          }}
        >
          New Venue
        </button>
      </header>

      {venueDetailError !== null ? (
        <div className="admin-panel-inline-error" role="alert">
          <span>{venueDetailError}</span>
        </div>
      ) : null}

      {venues.length === 0 ? (
        <div className="admin-panel-empty">No venues found.</div>
      ) : (
        <div className="admin-panel-venue-grid">
          {venues.map((venue) => (
            <button
              key={venue.id}
              type="button"
              className="admin-panel-venue-card"
              disabled={loadingVenueId !== null}
              onClick={() => {
                handleSelectVenue(venue.id);
              }}
            >
              <span className="admin-panel-venue-name">{venue.name}</span>
              <span className="admin-panel-venue-meta">{venue.address}</span>
              <span className="admin-panel-venue-slug">/{venue.slug}</span>
              <span className="admin-panel-venue-action">
                {loadingVenueId === venue.id && <ActivityIndicator size={18} />} {loadingVenueId === venue.id ? "Loading" : "Open venue"}
              </span>
            </button>
          ))}
        </div>
      )}

      {showCreateVenue ? (
        <FormModal
          title="New Venue"
          dirty={venueName !== "" || venueAddress !== ""}
          onClose={() => {
            if (!creatingVenue) setShowCreateVenue(false);
          }}
          footer={(
            <>
              <button
                type="button"
                className="admin-panel-button admin-panel-button--secondary"
                disabled={creatingVenue}
                onClick={() => {
                  setShowCreateVenue(false);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="admin-panel-button admin-panel-button--primary"
                disabled={createVenueDisabled}
                onClick={() => {
                  void handleCreateVenue();
                }}
              >
                {creatingVenue && <ActivityIndicator size={18} />} {creatingVenue ? "Creating Venue" : "Create Venue"}
              </button>
            </>
          )}
        >
          {doubt?.about === "createVenue" ? <div className="admin-panel-inline-error" role="alert"><p>{doubt.words}</p></div> : null}
          <TextField label="Venue Name" value={venueName} onChange={setVenueName} placeholder="Trades Hall Glasgow" disabled={creatingVenue} />
          <TextField label="Address" value={venueAddress} onChange={setVenueAddress} placeholder="85 Glassford Street, Glasgow G1 1UH" disabled={creatingVenue} />
          <div className="admin-panel-slug-preview" aria-live="polite">
            Slug: {generatedVenueSlug !== "" ? generatedVenueSlug : "auto-generated from name"}
          </div>
        </FormModal>
      ) : null}
    </section>
  );
}
