import { Fragment, useState, useCallback, useEffect, useMemo, useRef } from "react";
import { X } from "lucide-react";
import { GUEST_ENQUIRY_LATEST_EVENT_DATE, GUEST_ENQUIRY_LIMITS, TRADES_HALL_PUBLIC_PROFILE } from "@omnitwin/types";
import { ActivityIndicator } from "../shared/Activity.js";
import { EnquiryTrapField, useEnquiryTrap } from "../shared/EnquiryTrap.js";
import { ApiError } from "../../api/client.js";
import { submitGuestEnquiry } from "../../api/configurations.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { usePlannerVenueIdentity } from "../../hooks/use-planner-venue-identity.js";
import { usePlannerTruth } from "../../hooks/use-planner-truth.js";
import { useTradesHallVenueStatus } from "../../hooks/use-trades-hall-venue.js";
import { useVisitorPlanLinks } from "../../hooks/use-visitor-plan-links.js";
import { CATALOGUE_ITEMS } from "../../lib/catalogue.js";
import { useEventKindQuestion } from "../../lib/event-kind-record.js";
import {
  guestsAbovePublished,
  plannerLayoutStyle,
  publishedFiguresPhrase,
  publishedFormatForStyle,
} from "../../lib/planner-truth.js";
import { roomPhrase } from "../../lib/unrecorded-ask.js";
import { useFocusTrap } from "../../lib/use-focus-trap.js";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import { isValidEmail } from "../../lib/email-validation.js";
import { guestToday } from "../../lib/guest-today.js";
import { messageLengthProblem } from "../../lib/enquiry-message-length.js";
import { sceneFurniturePlacements } from "../../lib/table-dressing.js";
import { VisitorPlanLinkActions } from "./VisitorPlanLinkActions.js";

// ---------------------------------------------------------------------------
// GuestEnquiryModal — premium conversion moment
// ---------------------------------------------------------------------------

const GOLD = "#c98a5b";
const GOLD_LIGHT = "#dca475";
const CHARCOAL = "#111113";
const GLASS = "rgba(16,16,16,0.97)";
/** The form's small words: about 8:1 on the card. At 0.36 to 0.45 they were read at under 4.5:1. */
const QUIET = "rgba(255,255,255,0.64)";

// Inject animation keyframes once
const STYLE_ID = "omni-enquiry-modal";
if (typeof document !== "undefined" && document.getElementById(STYLE_ID) === null) {
  const s = document.createElement("style");
  s.id = STYLE_ID;
  s.textContent = `
    @keyframes omni-enq-overlay { 0% { opacity: 0; } 100% { opacity: 1; } }
    @keyframes omni-enq-in {
      0%   { opacity: 0; transform: scale(0.92) translateY(20px); filter: blur(8px); }
      100% { opacity: 1; transform: scale(1) translateY(0); filter: blur(0); }
    }
    @keyframes omni-enq-success {
      0%   { opacity: 0; transform: scale(0.8); }
      50%  { transform: scale(1.04); }
      100% { opacity: 1; transform: scale(1); }
    }
    @keyframes omni-enq-check {
      0%   { stroke-dashoffset: 24; }
      100% { stroke-dashoffset: 0; }
    }
    @keyframes omni-enq-glow {
      0%, 100% { box-shadow: 0 0 40px rgba(201, 138, 91,0.08), 0 24px 80px rgba(0,0,0,0.5); }
      50%      { box-shadow: 0 0 60px rgba(201, 138, 91,0.15), 0 28px 90px rgba(0,0,0,0.6); }
    }
    @media (prefers-reduced-motion: reduce) {
      @keyframes omni-enq-in {
        0%   { opacity: 0; }
        100% { opacity: 1; }
      }
      @keyframes omni-enq-success {
        0%   { opacity: 0; }
        100% { opacity: 1; }
      }
    }
    .omni-enq-input {
      width: 100%; min-height: 44px; padding: 11px 14px; font-size: 14px; font-family: 'Inter', system-ui, sans-serif;
      background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1);
      border-radius: 10px; color: #f0f0f0; outline: none;
      transition: border-color 0.2s, box-shadow 0.2s, background 0.2s;
    }
    /* iOS Safari zooms into any field set under 16px when it takes focus, and
       leaves the planner zoomed after the form closes (planner-qol E-X2). On
       a touch screen the fields are 16px; pinch zoom stays (no maximum-scale
       on the viewport, WCAG 1.4.4). */
    @media (pointer: coarse) {
      .omni-enq-input { font-size: 16px; }
    }
    .omni-enq-input::placeholder { color: rgba(255,255,255,0.5); }
    .omni-enq-input:focus {
      border-color: rgba(201, 138, 91,0.4); background: rgba(255,255,255,0.06);
      box-shadow: 0 0 0 3px rgba(201, 138, 91,0.08);
    }
    .omni-enq-input:hover:not(:focus, :disabled) { border-color: rgba(255,255,255,0.18); }
    /* A field Send held: its edge says so too, beside the sentence that says why. */
    .omni-enq-input[aria-invalid="true"] { border-color: rgba(248,113,113,0.45); }
    /* An address is drawn exactly as typed: Inter's alternates draw a digit, x and a digit as a times sign. */
    .omni-enq-exact { font-feature-settings: "calt" 0; }
    /* The venue's number, inside a sentence: the padding makes it a 44 px target without moving the lines. */
    .omni-enq-phone {
      display: inline-block; padding: 13px 4px; margin: -13px -4px; border-radius: 8px;
      color: ${GOLD_LIGHT}; text-decoration: underline; text-underline-offset: 2px; white-space: nowrap;
    }
    .omni-enq-phone:focus-visible { outline: 2px solid ${GOLD_LIGHT}; outline-offset: -6px; }
    /* Held while the enquiry is on its way: what was typed stays readable (a phone's own style fades it). */
    .omni-enq-input:disabled { opacity: 1; color: rgba(255,255,255,0.72); -webkit-text-fill-color: rgba(255,255,255,0.72); cursor: default; }
    .omni-enq-select { cursor: pointer; appearance: none;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23c98a5b' stroke-width='2'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
      background-repeat: no-repeat; background-position: right 12px center; padding-right: 32px;
    }
    .omni-enq-select option { background: #1a1a1a; color: #f0f0f0; }
    .omni-enq-fields { min-width: 0; margin: 0; padding: 0; border: 0; }
    .omni-enq-close {
      display: grid; place-items: center; flex: none; width: 44px; height: 44px; padding: 0;
      background: transparent; border: 0; border-radius: 12px; color: rgba(255,255,255,0.72); cursor: pointer;
      transition: background 0.2s, color 0.2s;
    }
    .omni-enq-close:hover:not(:disabled) { background: rgba(255,255,255,0.08); color: #f0f0f0; }
    .omni-enq-close:focus-visible { outline: 2px solid ${GOLD_LIGHT}; outline-offset: -2px; }
    .omni-enq-close:disabled { color: rgba(255,255,255,0.3); cursor: default; }
  `;
  document.head.appendChild(s);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a human-readable summary of the current layout. */
function getLayoutSummary(): string {
  const items = sceneFurniturePlacements(usePlacementStore.getState().placedItems);
  if (items.length === 0) return "Empty layout";
  const counts = new Map<string, number>();
  for (const item of items) {
    const cat = CATALOGUE_ITEMS.find((c) => c.id === item.catalogueItemId || c.slug === item.catalogueItemId);
    const label = cat?.name ?? item.catalogueItemId;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const parts: string[] = [];
  for (const [label, count] of counts) {
    parts.push(count > 1 ? `${String(count)}x ${label}` : label);
  }
  return parts.join(", ");
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface GuestEnquiryModalProps {
  readonly configId: string;
  /** The form is put away: after it was sent, or without sending. */
  readonly onClose: () => void;
  /** The enquiry reached the venue. Putting the form away is not that, so it is told on its own. */
  readonly onSubmitted?: () => void;
}

// The guest's draft, kept for this tab (planner-qol E-08): closing the form,
// on purpose or by a stray click, never loses what was typed, and the next
// send of the same plan starts from the name and email given last time. Kept
// under the plan's own id: the next plan in this tab can be another person's,
// who is never shown the last one's details. Session storage only, so nothing
// outlives the tab, and a failure to store changes nothing else.
interface EnquiryDraft {
  readonly email: string;
  readonly phone: string;
  readonly name: string;
  readonly eventDate: string;
  /** The type chosen in this form; null until one is, when the form follows the planner's own question. */
  readonly eventType: string | null;
  readonly guestCount: string;
  readonly message: string;
}

const EMPTY_DRAFT: EnquiryDraft = { email: "", phone: "", name: "", eventDate: "", eventType: null, guestCount: "", message: "" };
const DRAFT_KEY_PREFIX = "venviewer.enquiry-draft.";
const CONTACT_KEY_PREFIX = "venviewer.enquiry-contact.";
const SENDS_KEY_PREFIX = "venviewer.enquiry-sends.";
/** Where an earlier build kept the last sender's details for every plan in the tab. Nothing reads it now. */
const LEGACY_CONTACT_KEY = "venviewer.enquiry-contact";

function storedText(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function storedFields(key: string): Readonly<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(storedText(key) ?? "null");
    return typeof parsed === "object" && parsed !== null ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function readStored(key: string): Partial<Record<keyof EnquiryDraft, string>> {
  const stored = storedFields(key);
  const out: Partial<Record<keyof EnquiryDraft, string>> = {};
  // Each field comes back whole: a message over the API's limit is held at
  // Send with the reason, never cut short here (review of #405, F5).
  for (const field of Object.keys(EMPTY_DRAFT) as (keyof EnquiryDraft)[]) {
    const value = stored[field];
    if (typeof value === "string") out[field] = value;
  }
  return out;
}

function storeJson(key: string, value: object | null): void {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Best-effort: private browsing or a full store keeps the form working.
  }
}

/** The draft for this plan, over the contact details of its last send. */
function initialDraft(configId: string): EnquiryDraft {
  storeJson(LEGACY_CONTACT_KEY, null);
  const contact = readStored(CONTACT_KEY_PREFIX + configId);
  return { ...EMPTY_DRAFT, email: contact.email ?? "", phone: contact.phone ?? "", name: contact.name ?? "", ...readStored(DRAFT_KEY_PREFIX + configId) };
}

// ---------------------------------------------------------------------------
// Whether a Send arrived
//
// The API has no key that tells a second enquiry from the first, so a Send
// with no answer must never be repeated as if nothing had happened. The form
// stops waiting after ANSWER_LIMIT_MS, says the enquiry may have arrived and
// goes on listening: the request is never cancelled, and its answer, however
// late, still shows the sent screen. The person may have put the form away by
// then, so what this tab knows of a plan's Sends is kept beside the draft, and
// the form says it when it opens again.
// ---------------------------------------------------------------------------

/** How long the form is held for the answer to a Send. */
const ANSWER_LIMIT_MS = 15_000;

/** An enquiry as it was sent: the sent screen reads this, never the fields, which can be changed after Send. */
interface SentEnquiry {
  readonly email: string;
  readonly layout: string;
}

interface PlanSends {
  /** Sends with no answer. Any of them may have arrived. */
  readonly unanswered: number;
  /** The address given with an enquiry that arrived while the form was put away, until another is sent. */
  readonly arrivedFor: string | null;
  /** Why the venue refused a Send while the form was put away, until another is sent. */
  readonly refusedWith: string | null;
}

function readSends(configId: string): PlanSends {
  const { unanswered, arrivedFor, refusedWith } = storedFields(SENDS_KEY_PREFIX + configId);
  return {
    unanswered: typeof unanswered === "number" ? unanswered : 0,
    arrivedFor: typeof arrivedFor === "string" ? arrivedFor : null,
    refusedWith: typeof refusedWith === "string" ? refusedWith : null,
  };
}

function writeSends(configId: string, sends: PlanSends): void {
  const nothing = sends.unanswered === 0 && sends.arrivedFor === null && sends.refusedWith === null;
  storeJson(SENDS_KEY_PREFIX + configId, nothing ? null : sends);
}

/** A form open now. An answer can outlive the form that asked for it, so it goes to whichever form is open on that plan. */
interface OpenForm {
  readonly configId: string;
  /** An enquiry from this plan arrived. */
  readonly show: (sent: SentEnquiry) => void;
  /** A Send from this plan was refused, for this reason, so it never reached the venue. */
  readonly refuse: (reason: string) => void;
}
const openForms = new Set<OpenForm>();

/** An enquiry has arrived: the form open on its plan shows it, or the next one to open says so. */
function tellArrived(configId: string, sent: SentEnquiry): void {
  const open = [...openForms].filter((form) => form.configId === configId);
  writeSends(configId, { unanswered: 0, arrivedFor: open.length > 0 ? null : sent.email, refusedWith: null });
  for (const form of open) form.show(sent);
}

/**
 * A Send was refused, so it never reached the venue, and one fewer may have
 * arrived. Every form open on its plan says why, except the one that sent it,
 * which says so beside its own Send; with none open, the next one to open does.
 */
function tellRefused(configId: string, reason: string, sender: OpenForm | null): void {
  const sends = readSends(configId);
  const open = [...openForms].filter((form) => form.configId === configId);
  writeSends(configId, { ...sends, unanswered: Math.max(0, sends.unanswered - 1), refusedWith: open.length > 0 ? sends.refusedWith : reason });
  for (const form of open) if (form !== sender) form.refuse(reason);
}

/**
 * The venue's reason, when it refused a Send: an answer in the 400s, which the
 * API gives before it stores anything. Anything else may have reached the
 * venue all the same, and is not a refusal: no answer, an answer cut off part
 * way, or one that says nothing of the enquiry.
 */
function refusalOf(error: unknown): string | null {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 ? error.message : null;
}

/** What a form says of a refusal that came for a Send made before it was opened. */
function refusedBefore(reason: string): string {
  return `The layout you sent before did not reach the venue: ${reason}`;
}

// ---------------------------------------------------------------------------
// The guest count
// ---------------------------------------------------------------------------

/**
 * The guest count as typed: the number to send, or what to say beside the
 * field. Whole digits only: read by its first digits, "1e2" reached the venue
 * as 1. The field is a text field, because a number field answers nothing at
 * all for words it cannot read, and then there is nothing to say of them.
 */
function readGuestCount(typed: string): { readonly count: number | undefined; readonly problem: string | null } {
  const text = typed.trim();
  if (text === "") return { count: undefined, problem: null };
  if (!/^\d+$/u.test(text)) return { count: undefined, problem: "Enter a whole number, such as 120." };
  const count = Number(text);
  const most = GUEST_ENQUIRY_LIMITS.guestCount;
  return count <= most ? { count, problem: null } : { count: undefined, problem: `Enter a number up to ${most.toLocaleString("en-GB")}.` };
}

/** Send's words while the enquiry is on its way, on the button and in its status. */
const SENDING_WORDS = "Sending your layout…";

const VISUALLY_HIDDEN: React.CSSProperties = {
  position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap",
};
const NOTICE: React.CSSProperties = {
  padding: "10px 14px", borderRadius: 10, margin: "0 0 16px", outline: "none",
  background: "rgba(201, 138, 91,0.05)", border: "1px solid rgba(201, 138, 91,0.14)",
  fontSize: 13, color: "rgba(255,255,255,0.8)", lineHeight: 1.5,
};
const PROBLEM: React.CSSProperties = {
  padding: "10px 14px", borderRadius: 10,
  background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.2)",
  fontSize: 13, color: "#f87171", lineHeight: 1.4,
};
const OVERLAY: React.CSSProperties = {
  position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)",
  display: "flex", alignItems: "center", justifyContent: "center",
  zIndex: 200, fontFamily: "'Inter', system-ui, sans-serif",
  animation: "omni-enq-overlay 0.3s ease forwards",
};
/** The card of both screens. Its middle scrolls on a short window; its way out never scrolls away. */
const CARD: React.CSSProperties = {
  background: `linear-gradient(145deg, ${GLASS}, rgba(22,22,22,0.98))`,
  backdropFilter: "blur(24px)", WebkitBackdropFilter: "blur(24px)",
  borderRadius: 24, maxWidth: "90vw", maxHeight: "90vh", overflow: "hidden",
  display: "flex", flexDirection: "column",
  border: "1px solid rgba(201, 138, 91,0.15)",
};
/** The card's side margin: a phone keeps the width for the fields. */
const SIDE = "clamp(20px, 5vw, 36px)";

/** What is said of a Send with no answer. Pressing again can send a second enquiry, so it says that too. */
const UNANSWERED_WORDS = "We have not heard back, so your layout may or may not have arrived. Nothing you typed is lost. "
  + "Check your connection and send it again, and the team may then get it twice. Or ring the venue";

/** The venue's telephone as it publishes it, and the same number to dial. */
interface VenuePhone {
  readonly shown: string;
  readonly dial: string;
}

/** The words for a Send with no answer, with the venue's number where it publishes one. */
function Unanswered({ phone }: { readonly phone: VenuePhone | null }): React.ReactElement {
  return (
    <>
      {UNANSWERED_WORDS}
      {phone !== null && <>{" on "}<a href={phone.dial} className="omni-enq-phone">{phone.shown}</a></>}
      {"."}
    </>
  );
}

/**
 * The sent screen's view-only links, by the part the Share lens and the
 * phone's sheet use: it lists the plan's working links with a Stop beside
 * each, which the limit of five sends people to. Never the planner address.
 */
function ViewOnlyLinks({ configId }: { readonly configId: string }): React.ReactElement {
  // Mounted only on the sent screen, so the plan's links are read only after
  // the enquiry has gone, never each time the form opens.
  const links = useVisitorPlanLinks(configId);
  return (
    <div style={{ textAlign: "left" }} data-testid="enquiry-view-link">
      <VisitorPlanLinkActions links={links} tone="dock" unavailableReason={null} />
    </div>
  );
}

export function GuestEnquiryModal({ configId, onClose, onSubmitted }: GuestEnquiryModalProps): React.ReactElement {
  // The venue this layout belongs to, never a hard-coded one: another venue's
  // guest must not be told that Trades Hall will reply (T-635 N5, item 1).
  const venueId = useEditorStore((state) => state.venueId);
  const venue = usePlannerVenueIdentity(venueId);
  const venueName = venue.known ? venue.name : null;
  const [draft] = useState(() => initialDraft(configId));
  const [opened] = useState(() => readSends(configId));
  // Read once, as the form opens: the planner has just saved the plan, and
  // the sent screen must not describe what changed after it.
  const [layoutSummary] = useState(getLayoutSummary);
  // The hidden field no person reaches, and how long the form is open. A
  // form that opens with what this guest typed before in this tab (a kept
  // draft, or the contact details of their last send) may rightly be sent at
  // once, so it sends no time; the hidden field is sent all the same.
  const { inputRef: hiddenFieldRef, read: readHiddenTrap } = useEnquiryTrap(
    Object.values(draft).every((value) => value === "" || value === null),
  );
  const [email, setEmail] = useState(draft.email);
  const [phone, setPhone] = useState(draft.phone);
  const [name, setName] = useState(draft.name);
  const [eventDate, setEventDate] = useState(draft.eventDate);
  const [chosenType, setChosenType] = useState(draft.eventType);
  const [guestCount, setGuestCount] = useState(draft.guestCount);
  const [message, setMessage] = useState(draft.message);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sent, setSent] = useState<SentEnquiry | null>(null);
  const submitted = sent !== null;
  /** The venue's refusal of the last Send, in the API's words. */
  const [refusal, setRefusal] = useState<string | null>(null);
  const [unanswered, setUnanswered] = useState(opened.unanswered);
  /** Counts what became of Sends without the sent screen: each is said beside Send. */
  const [outcomes, setOutcomes] = useState(0);
  /** Whether what a Send came to takes the focus: only when holding the fields dropped it. Focus then reads the words;
   *  otherwise they are an alert. Either way they are said once. */
  const [outcomeTakesFocus, setOutcomeTakesFocus] = useState(false);
  const latestSendRef = useRef(0);
  const [emailTouched, setEmailTouched] = useState(false);
  /** Counts Sends; the alert below is a new one each Send (review of #405, F1). */
  const [sends, setSends] = useState(0);
  /** Whether a Send has held the message for its length; from then on the
   *  sentence beside it follows the message as the guest edits it. */
  const [messageChecked, setMessageChecked] = useState(false);
  /** Counts the Sends that held the message since the guest last edited it:
   *  each says the sentence again and takes focus there. */
  const [messageHolds, setMessageHolds] = useState(0);
  const messageProblemRef = useRef<HTMLParagraphElement>(null);
  /** The same two counts for the guest count's sentence. */
  const [guestsChecked, setGuestsChecked] = useState(false);
  const [guestHolds, setGuestHolds] = useState(0);
  /** Whether the guest count's sentence is an alert: when Send was pressed from the field itself, focus stays where it
   *  is and its description is not read again. Otherwise moving focus to the field reads it. */
  const [guestAlert, setGuestAlert] = useState(false);
  const guestsProblemRef = useRef<HTMLParagraphElement>(null);
  // A view-only link, never the planner address (planner-qol E-10): /plan/<id>
  // is an anonymous plan's edit capability, so whoever was sent it could
  // change the layout the venue is reading.
  const isPublicPreview = useEditorStore((s) => s.isPublicPreview);
  const emailRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const guestsRef = useRef<HTMLInputElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const successHeadingRef = useRef<HTMLHeadingElement>(null);
  const trapRef = useFocusTrap<HTMLDivElement>();
  const thisForm = useRef<OpenForm | null>(null);
  // The venue's own telephone, where it publishes one, for the person told
  // that a Send may not have arrived.
  const tradesHall = useTradesHallVenueStatus(venueId) === "trades-hall";
  const venuePhone: VenuePhone | null = tradesHall
    ? { shown: TRADES_HALL_PUBLIC_PROFILE.telephone, dial: `tel:${TRADES_HALL_PUBLIC_PROFILE.telephone.replace(/[^\d+]/gu, "")}` }
    : null;

  /** Says what a Send came to, beside Send. */
  const tellOutcome = useCallback((): void => {
    setOutcomeTakesFocus(trapRef.current?.contains(document.activeElement) !== true);
    setOutcomes((count) => count + 1);
  }, [trapRef]);

  // Every keystroke is kept for this plan until the enquiry is sent.
  useEffect(() => {
    if (submitted) return;
    storeJson(DRAFT_KEY_PREFIX + configId, { email, phone, name, eventDate, eventType: chosenType, guestCount, message });
  }, [configId, submitted, email, phone, name, eventDate, chosenType, guestCount, message]);

  // An answer can come after the form that asked for it was put away and
  // opened again (tellArrived, tellRefused).
  useEffect(() => {
    const form: OpenForm = {
      configId,
      show: setSent,
      refuse: (reason) => {
        setUnanswered((count) => Math.max(0, count - 1));
        setRefusal(refusedBefore(reason));
        tellOutcome();
      },
    };
    openForms.add(form);
    thisForm.current = form;
    return () => { openForms.delete(form); };
  }, [configId, tellOutcome]);

  // Sent: the reader is taken to the answer (planner-qol E-X6), which the
  // status region below also announces.
  useEffect(() => {
    if (submitted) successHeadingRef.current?.focus();
  }, [submitted]);

  // Auto-focus email on open, before the focus trap looks for the first
  // control, which is Close.
  useEffect(() => { emailRef.current?.focus(); }, []);

  // A held count: focus goes to the field, and the sentence under it is
  // brought into view, which on a short window sits below what scrolls.
  useEffect(() => {
    if (guestHolds === 0) return;
    guestsRef.current?.focus();
    guestsProblemRef.current?.scrollIntoView({ block: "nearest" });
  }, [guestHolds]);

  // Holding the fields while the enquiry is on its way drops the focus. What
  // became of it is brought into view, and takes the focus unless the person
  // had put it somewhere since.
  useEffect(() => {
    if (outcomes === 0) return;
    outcomeRef.current?.scrollIntoView({ block: "nearest" });
    if (outcomeTakesFocus) outcomeRef.current?.focus({ preventScroll: true });
  }, [outcomes, outcomeTakesFocus]);

  // A held message: focus goes to it once its sentence is drawn beside it,
  // and the sentence is brought into view with it (review of #405, Q1).
  useEffect(() => {
    if (messageHolds === 0) return;
    messageRef.current?.focus();
    messageProblemRef.current?.scrollIntoView({ block: "nearest" });
  }, [messageHolds]);

  const emailValid = isValidEmail(email);
  const showEmailHint = emailTouched && email.trim().length > 0 && !emailValid;
  // Recomputed as the guest edits, so the number is never one they have
  // already cut (review of #405, Q2).
  const messageProblem = messageChecked ? messageLengthProblem(message) : null;

  // The venue's published capacity for this room, keyed to the typed guest
  // count and read against the layout on the floor (standing poseurs are a
  // reception, rounds a dinner). It used to be floor area ÷ generic spacing,
  // which told a visitor 339 standing in a Grand Hall the venue publishes at
  // 250 (redteam fix-first 1). Nothing is shown where nothing is published.
  const { published, roomName } = usePlannerTruth();
  const placedItems = usePlacementStore((s) => s.placedItems);
  const guests = readGuestCount(guestCount);
  const guestCountNum = guests.count ?? 0;
  const guestsProblem = guestsChecked ? guests.problem : null;
  const publishedFormat = useMemo(() => publishedFormatForStyle(plannerLayoutStyle(placedItems)), [placedItems]);
  const capacityLine = published.kind === "published" && guestCountNum > 0
    ? {
        figures: `The venue publishes ${publishedFiguresPhrase(published.capacity, publishedFormat)} in ${roomPhrase(roomName)}.`,
        above: guestsAbovePublished(guestCountNum, published.capacity, publishedFormat),
        source: published.source,
      }
    : null;

  // The planner asked what the event is as the plan was started. Where that
  // answer is one of this form's it is filled in, to be changed here if it is
  // wrong; "Something else" is asked again, because this form can say what.
  const planned = useEventKindQuestion((state) => state.configId === configId ? state.answer : undefined);
  const eventType = chosenType ?? (planned === "wedding" || planned === "corporate" ? planned : "");

  /** Posts the enquiry. The form is held until the answer, or for ANSWER_LIMIT_MS; the answer is shown whenever it comes. */
  const send = async (): Promise<void> => {
    latestSendRef.current += 1;
    const thisSend = latestSendRef.current;
    const asSent: SentEnquiry = { email: email.trim(), layout: layoutSummary };
    const contact = { email: email.trim(), phone: phone.trim(), name: name.trim() };
    const draftAsSent = storedText(DRAFT_KEY_PREFIX + configId);
    const held = { now: true };
    const stopWaiting = (): void => {
      held.now = false;
      if (latestSendRef.current !== thisSend) return;
      setIsSubmitting(false);
      tellOutcome();
    };
    setIsSubmitting(true);
    // Before the answer: a page reloaded now knows no more than that it may
    // have arrived. What was known of earlier Sends is said no more.
    writeSends(configId, { unanswered: readSends(configId).unanswered + 1, arrivedFor: null, refusedWith: null });
    setUnanswered((count) => count + 1);
    const limit = setTimeout(stopWaiting, ANSWER_LIMIT_MS);
    try {
      await submitGuestEnquiry({
        configurationId: configId,
        email: contact.email,
        phone: contact.phone !== "" ? contact.phone : undefined,
        name: contact.name !== "" ? contact.name : undefined,
        eventDate: eventDate !== "" ? eventDate : undefined,
        eventType: eventType !== "" ? eventType : undefined,
        guestCount: guests.count,
        message: message.trim() !== "" ? message.trim() : undefined,
        ...readHiddenTrap(),
      });
    } catch (err) {
      clearTimeout(limit);
      const reason = refusalOf(err);
      if (reason === null) {
        // It may have arrived. Nothing new once the form has stopped waiting: it has said so.
        if (held.now) stopWaiting();
        return;
      }
      // Refused: told to the form open on this plan now, which may be another
      // one, or kept for the next to open.
      tellRefused(configId, reason, thisForm.current);
      setUnanswered((count) => Math.max(0, count - 1));
      if (latestSendRef.current === thisSend) setRefusal(reason);
      stopWaiting();
      return;
    }
    clearTimeout(limit);
    // What was changed since Send has not been sent, so it is kept.
    if (storedText(DRAFT_KEY_PREFIX + configId) === draftAsSent) storeJson(DRAFT_KEY_PREFIX + configId, null);
    storeJson(CONTACT_KEY_PREFIX + configId, contact);
    setIsSubmitting(false);
    tellArrived(configId, asSent);
    onSubmitted?.();
  };

  const handleSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    setError(null);
    setRefusal(null);
    setSends((count) => count + 1);

    if (!emailValid) {
      setEmailTouched(true);
      setError("We need a valid email so the events team can reach you");
      emailRef.current?.focus();
      return;
    }

    // A count that cannot be read is held here with the reason beside it,
    // never sent as whatever number it starts with.
    if (guests.problem !== null) {
      setGuestsChecked(true);
      setGuestAlert(document.activeElement === guestsRef.current);
      setGuestHolds((count) => count + 1);
      return;
    }

    // A message longer than the API takes is kept, never cut, and held here
    // with the reason beside it (review of #405, F5, Q1).
    if (messageLengthProblem(message) !== null) {
      setMessageChecked(true);
      setMessageHolds((count) => count + 1);
      return;
    }

    void send();
  };

  // Escape closes it wherever focus is, through the planner's one keyboard
  // owner, and while it is open the planner's shortcuts leave the room alone.
  // Not while the enquiry is on its way (planner-qol E-X1): closing then would
  // hide whether it arrived. That is ANSWER_LIMIT_MS at most, and the header
  // says so beside Close. The draft is kept either way.
  const close = useCallback((): void => { if (!isSubmitting || submitted) onClose(); }, [isSubmitting, submitted, onClose]);
  useEscapeLayer("modal", { open: true, onEscape: close });

  // -----------------------------------------------------------------------
  // Success state
  // -----------------------------------------------------------------------

  if (sent !== null) {
    return (
      <div
        style={OVERLAY}
        onClick={close}
        role="dialog"
        aria-modal="true"
        aria-labelledby="enquiry-success-title"
        tabIndex={-1}
      >
        <div
          ref={trapRef}
          style={{
            ...CARD, width: 460,
            animation: "omni-enq-success 0.5s cubic-bezier(0.16, 1, 0.3, 1) forwards",
          }}
          onClick={(e) => { e.stopPropagation(); }}
        >
          <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: `32px ${SIDE} 20px`, textAlign: "center" }}>
            {/* Animated check circle */}
            <div style={{ marginBottom: 12 }}>
              <svg width="56" height="56" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <circle cx="32" cy="32" r="30" stroke={GOLD} strokeWidth="2" opacity="0.2" />
                <circle cx="32" cy="32" r="30" stroke={GOLD} strokeWidth="2"
                  strokeDasharray="188" strokeDashoffset="0"
                  style={{ animation: "omni-enq-check 0.6s ease 0.2s both" }} />
                <polyline points="22,33 29,40 42,26" stroke={GOLD_LIGHT} strokeWidth="3"
                  strokeLinecap="round" strokeLinejoin="round" fill="none"
                  strokeDasharray="24" strokeDashoffset="0"
                  style={{ animation: "omni-enq-check 0.4s ease 0.5s both" }} />
              </svg>
            </div>

            <span role="status" aria-live="polite" aria-atomic="true" style={VISUALLY_HIDDEN}>
              {`Layout sent. ${venueName ?? "The venue's events team"} will reply to ${sent.email}.`}
            </span>
            <h2 id="enquiry-success-title" ref={successHeadingRef} tabIndex={-1} style={{ outline: "none",
              fontSize: 26, fontWeight: 700, color: "#f5f5f5",
              fontFamily: "'Playfair Display', serif", margin: "0 0 8px",
            }}>
              Layout sent
            </h2>

            <p style={{ fontSize: 14, color: QUIET, lineHeight: 1.6, margin: "0 0 4px" }}>
              {venueName === null ? "The venue's events team will reply to" : `${venueName} will reply to`}
            </p>
            <p className="omni-enq-exact" style={{ fontSize: 15, fontWeight: 600, color: GOLD, margin: "0 0 16px", overflowWrap: "anywhere" }}>
              {sent.email}
            </p>

            {/* What was sent, whole */}
            <p style={{
              display: "inline-block", padding: "8px 16px", borderRadius: 14, margin: "0 0 12px",
              background: "rgba(201, 138, 91,0.08)", border: "1px solid rgba(201, 138, 91,0.12)",
              fontSize: 12, color: QUIET, lineHeight: 1.5, maxWidth: "100%",
            }}>
              {sent.layout}
            </p>

            {/* An enquiry cannot be taken back or changed once it is sent. */}
            <p style={{ fontSize: 13, color: QUIET, lineHeight: 1.5, margin: "0 0 20px" }}>
              To change anything, send it again and say what is different.
            </p>

            {/* A view-only link to share the plan: it can only read */}
            {isPublicPreview && <ViewOnlyLinks configId={configId} />}
          </div>

          <div style={{ flex: "none", padding: `12px ${SIDE} 24px` }}>
            <button
              type="button"
              style={{
                width: "100%", minHeight: 44, padding: "13px 20px", fontSize: 14, fontWeight: 600,
                fontFamily: "'Inter', system-ui, sans-serif",
                background: `linear-gradient(135deg, ${GOLD}, #c98a5b)`,
                border: "none", borderRadius: 12, cursor: "pointer",
                color: CHARCOAL, letterSpacing: 0.3,
                boxShadow: `0 4px 20px rgba(201, 138, 91,0.25)`,
                transition: "transform 0.2s ease, box-shadow 0.2s ease",
              }}
              onClick={close}
              onMouseEnter={(e) => { e.currentTarget.style.boxShadow = `0 6px 28px rgba(201, 138, 91,0.4)`; }}
              onMouseLeave={(e) => { e.currentTarget.style.boxShadow = `0 4px 20px rgba(201, 138, 91,0.25)`; }}
            >
              Back to layout
            </button>
          </div>
        </div>
      </div>
    );
  }

  // -----------------------------------------------------------------------
  // Form state
  // -----------------------------------------------------------------------

  /** What this plan's earlier Sends came to, known before this form was opened: a refusal, drawn as one, and what
   *  may have arrived or did. */
  const refusedEarlier = opened.refusedWith === null ? null : refusedBefore(opened.refusedWith);
  const goneEarlier: { readonly key: string; readonly words: React.ReactNode }[] = [];
  if (opened.arrivedFor !== null) {
    goneEarlier.push({ key: "arrived", words: `The enquiry you sent before has arrived, and ${venueName ?? "the venue's events team"} will reply to ${opened.arrivedFor}. Sending now sends another.` });
  }
  if (opened.unanswered > 0) goneEarlier.push({ key: "unanswered", words: <Unanswered phone={venuePhone} /> });
  const beforeShown = (refusedEarlier !== null || goneEarlier.length > 0) && outcomes === 0;
  const beforeIds = [refusedEarlier !== null ? "enquiry-before-refused" : "", goneEarlier.length > 0 ? "enquiry-before-gone" : ""].filter((id) => id !== "").join(" ");
  const cameShown = outcomes > 0 && !isSubmitting && (refusal !== null || unanswered > 0);
  const cameIds = [refusal !== null ? "enquiry-refusal" : "", unanswered > 0 ? "enquiry-unanswered-words" : ""].filter((id) => id !== "").join(" ");
  // Send is described by whatever says what became of a Send, so a person who
  // reaches it by keyboard hears that before pressing it.
  const sendWarnings = [beforeShown ? beforeIds : "", cameShown ? cameIds : ""].filter((ids) => ids !== "").join(" ");

  return (
    <div
      style={OVERLAY}
      onClick={close}
      role="dialog"
      aria-modal="true"
      aria-labelledby="enquiry-form-title"
      aria-describedby={beforeShown ? beforeIds : undefined}
      tabIndex={-1}
    >
      <div
        ref={trapRef}
        style={{
          ...CARD, width: 480,
          boxShadow: "0 0 40px rgba(201, 138, 91,0.08), 0 24px 80px rgba(0,0,0,0.5)",
          animation: "omni-enq-in 0.45s cubic-bezier(0.16, 1, 0.3, 1) forwards",
        }}
        onClick={(e) => { e.stopPropagation(); }}
      >
        {/* Header: it stays while the fields scroll, so Close is always in reach */}
        <div style={{
          flex: "none", display: "flex", alignItems: "flex-start", gap: 12,
          padding: `24px ${SIDE} 14px`, borderBottom: "1px solid rgba(201, 138, 91,0.12)",
        }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* Gold accent bar */}
            <div style={{
              width: 40, height: 3, borderRadius: 2,
              background: `linear-gradient(90deg, ${GOLD}, rgba(201, 138, 91,0.3))`,
              marginBottom: 12,
            }} />
            <div style={{
              fontSize: 12, fontWeight: 600, textTransform: "uppercase" as const,
              letterSpacing: 2.5, color: GOLD, marginBottom: 4,
            }}>
              Almost there
            </div>
            <h2 id="enquiry-form-title" style={{
              fontSize: 24, fontWeight: 700, color: "#f5f5f5",
              fontFamily: "'Playfair Display', serif", margin: "0 0 4px",
              lineHeight: 1.2,
            }}>
              Send your layout
            </h2>
            <p id="enquiry-form-note" style={{ fontSize: 13, color: QUIET, lineHeight: 1.5, margin: 0 }}>
              {isSubmitting ? `Please wait, ${String(ANSWER_LIMIT_MS / 1000)} seconds at most.` : "No account needed."}
            </p>
          </div>
          <button
            type="button"
            className="omni-enq-close"
            aria-label="Close"
            aria-describedby={isSubmitting ? "enquiry-form-note" : undefined}
            disabled={isSubmitting}
            onClick={close}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} data-testid="guest-enquiry-form" style={{ flex: "1 1 auto", minHeight: 0, display: "flex", flexDirection: "column" }}>
          {/* The fields: the part that scrolls on a short window. */}
          <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: `18px ${SIDE} 8px` }}>
            {/* Layout summary */}
            <div style={{
              padding: "10px 14px", borderRadius: 10, marginBottom: 20,
              background: "rgba(201, 138, 91,0.05)", border: "1px solid rgba(201, 138, 91,0.1)",
              fontSize: 12, color: QUIET, lineHeight: 1.5,
            }}>
              <span style={{ color: GOLD, fontWeight: 600, marginRight: 6 }}>Your layout:</span>
              {layoutSummary}
            </div>

            {/* Above the fields, where it is read before Send or Enter can be
                pressed. It describes the dialog, so it is heard as the form
                opens, and Send, so it is heard there too. */}
            {beforeShown && (
              <div className="omni-enq-exact" style={{ margin: "0 0 16px" }} data-testid="enquiry-before">
                {refusedEarlier !== null && (
                  <p id="enquiry-before-refused" style={{ ...PROBLEM, margin: goneEarlier.length > 0 ? "0 0 8px" : 0 }}>{refusedEarlier}</p>
                )}
                {goneEarlier.length > 0 && (
                  <p id="enquiry-before-gone" style={{ ...NOTICE, margin: 0 }}>
                    {goneEarlier.map((part, index) => <Fragment key={part.key}>{index > 0 ? " " : null}{part.words}</Fragment>)}
                  </p>
                )}
              </div>
            )}

            {/* What Send found, spoken even when focus does not move (Enter in
                the email field). A new alert each Send, so the same problem
                found again is heard again (review of #405, F1). */}
            {error !== null && (
              <div key={sends} role="alert" style={{ ...PROBLEM, marginBottom: 16 }}>
                {error}
              </div>
            )}

            {/* Held while the enquiry is on its way, so the fields go on saying what was sent. */}
            <fieldset className="omni-enq-fields" disabled={isSubmitting}>
              {/* Email — required */}
              <div style={{ marginBottom: 16 }}>
                <label htmlFor="ge-email" style={{
                  display: "block", fontSize: 12, fontWeight: 600,
                  color: "rgba(255,255,255,0.5)", marginBottom: 6, letterSpacing: 0.3,
                }}>
                  Email <span style={{ color: GOLD }}>*</span>
                </label>
                <input
                  ref={emailRef}
                  id="ge-email"
                  type="email"
                  className="omni-enq-input omni-enq-exact"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); if (!emailTouched) setEmailTouched(true); }}
                  onBlur={() => { setEmailTouched(true); }}
                  placeholder="you@example.com"
                  required
                  autoComplete="email"
                  style={showEmailHint ? { borderColor: "rgba(201,138,91,0.4)" } : undefined}
                />
                {showEmailHint && (
                  <div style={{
                    fontSize: 12, color: "#c98a5b", marginTop: 5, lineHeight: 1.3,
                    transition: "opacity 0.2s",
                  }}>
                    Almost — just needs a valid email address
                  </div>
                )}
              </div>

              {/* Name + Phone side by side, one above the other on a narrow
                  card, where a name would be cut off half way. */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: "16px 12px", marginBottom: 16 }}>
                <div style={{ flex: "1 1 180px", minWidth: 0 }}>
                  <label htmlFor="ge-name" style={{
                    display: "block", fontSize: 12, fontWeight: 600,
                    color: "rgba(255,255,255,0.5)", marginBottom: 6, letterSpacing: 0.3,
                  }}>
                    Your name
                  </label>
                  <input
                    id="ge-name"
                    type="text"
                    className="omni-enq-input"
                    value={name}
                    onChange={(e) => { setName(e.target.value); }}
                    placeholder="Name or organisation"
                    autoComplete="name"
                    maxLength={GUEST_ENQUIRY_LIMITS.nameLength}
                  />
                </div>
                <div style={{ flex: "1 1 180px", minWidth: 0 }}>
                  <label htmlFor="ge-phone" style={{
                    display: "block", fontSize: 12, fontWeight: 600,
                    color: "rgba(255,255,255,0.5)", marginBottom: 6, letterSpacing: 0.3,
                  }}>
                    Phone <span style={{ fontSize: 12, fontWeight: 400 }}>recommended</span>
                  </label>
                  <input
                    id="ge-phone"
                    type="tel"
                    className="omni-enq-input"
                    value={phone}
                    onChange={(e) => { setPhone(e.target.value); }}
                    placeholder="+44 7700 900000"
                    autoComplete="tel"
                    maxLength={GUEST_ENQUIRY_LIMITS.phoneLength}
                  />
                </div>
              </div>

              {/* Event date + guest count */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: "16px 12px", marginBottom: 16 }}>
                <div style={{ flex: "1 1 130px", minWidth: 0 }}>
                  <label htmlFor="ge-date" style={{
                    display: "block", fontSize: 12, fontWeight: 600,
                    color: "rgba(255,255,255,0.5)", marginBottom: 6, letterSpacing: 0.3,
                  }}>
                    Event date
                  </label>
                  {/* No date before the guest's own today (Blake, 13 November
                      2026): the browser refuses one in its own words. */}
                  <input
                    ref={dateRef}
                    id="ge-date"
                    type="date"
                    min={guestToday()}
                    max={GUEST_ENQUIRY_LATEST_EVENT_DATE}
                    className="omni-enq-input"
                    value={eventDate}
                    onChange={(e) => { setEventDate(e.target.value); }}
                  />
                </div>
                <div style={{ flex: "1 1 130px", minWidth: 0 }}>
                  <label htmlFor="ge-guests" style={{
                    display: "block", fontSize: 12, fontWeight: 600,
                    color: "rgba(255,255,255,0.5)", marginBottom: 6, letterSpacing: 0.3,
                  }}>
                    Guest count
                  </label>
                  <input
                    ref={guestsRef}
                    id="ge-guests"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    className="omni-enq-input"
                    value={guestCount}
                    aria-invalid={guestsProblem !== null}
                    aria-describedby={guestsProblem !== null ? "ge-guests-problem" : undefined}
                    onChange={(e) => { setGuestCount(e.target.value); setGuestHolds(0); }}
                    placeholder="e.g. 120"
                  />
                  {/* Beside the field, and its description: focus on the field
                      reads it at each Send that holds it. An alert only when
                      focus was in the field already; a plain line once the
                      guest edits. */}
                  {guestsProblem !== null && (
                    <p key={guestHolds} ref={guestsProblemRef} id="ge-guests-problem" role={guestHolds > 0 && guestAlert ? "alert" : undefined}
                      style={{ fontSize: 13, color: "#f87171", lineHeight: 1.4, margin: "6px 0 0", scrollMarginBottom: 12 }}>
                      {guestsProblem}
                    </p>
                  )}
                </div>
              </div>

              {/* The venue's published figure for this room and layout, with who
                  stated it and when. Never floor area ÷ generic spacing. */}
              {capacityLine !== null && (
                <div
                  data-testid="enquiry-capacity-guidance"
                  style={{
                    padding: "10px 14px", borderRadius: 10, marginBottom: 16,
                    background: "rgba(201, 138, 91,0.05)", border: "1px solid rgba(201, 138, 91,0.14)",
                    fontSize: 13, color: "rgba(255,255,255,0.8)", lineHeight: 1.5,
                  }}
                >
                  {capacityLine.figures}
                  {capacityLine.above !== null && (
                    <> {capacityLine.above} The events team will say what is possible when they reply.</>
                  )}
                  <div data-testid="enquiry-capacity-source" style={{ marginTop: 4, fontSize: 12, color: "rgba(255,255,255,0.64)" }}>
                    {capacityLine.source}
                  </div>
                </div>
              )}

              {/* Event type */}
              <div style={{ marginBottom: 16 }}>
                <label htmlFor="ge-type" style={{
                  display: "block", fontSize: 12, fontWeight: 600,
                  color: "rgba(255,255,255,0.5)", marginBottom: 6, letterSpacing: 0.3,
                }}>
                  Event type
                </label>
                <select
                  id="ge-type"
                  className="omni-enq-input omni-enq-select"
                  value={eventType}
                  onChange={(e) => { setChosenType(e.target.value); }}
                >
                  <option value="">What are you planning?</option>
                  <option value="wedding">Wedding</option>
                  <option value="corporate">Corporate event</option>
                  <option value="ceremony">Ceremony</option>
                  <option value="concert">Concert or performance</option>
                  <option value="private">Private celebration</option>
                  <option value="other">Something else</option>
                </select>
              </div>

              {/* Message */}
              <div style={{ marginBottom: 24 }}>
                <label htmlFor="ge-message" style={{
                  display: "block", fontSize: 12, fontWeight: 600,
                  color: "rgba(255,255,255,0.5)", marginBottom: 6, letterSpacing: 0.3,
                }}>
                  Anything else?
                </label>
                {/* Beside the message, where focus lands, never only above the
                    form, which a phone has scrolled out of view (review of #405,
                    Q1). An alert at each Send that holds it; a plain line, its
                    number following the message, once the guest edits (Q2). */}
                {messageProblem !== null && (
                  <p
                    key={messageHolds}
                    ref={messageProblemRef}
                    id="ge-message-problem"
                    role={messageHolds > 0 ? "alert" : undefined}
                    style={{ ...PROBLEM, margin: "0 0 8px" }}
                  >
                    {messageProblem}
                  </p>
                )}
                <textarea
                  ref={messageRef}
                  id="ge-message"
                  className="omni-enq-input"
                  style={{ minHeight: 72, resize: "vertical" }}
                  value={message}
                  aria-invalid={messageProblem !== null}
                  aria-describedby={messageProblem !== null ? "ge-message-problem" : undefined}
                  onChange={(e) => { setMessage(e.target.value); setMessageHolds(0); }}
                  placeholder="Event details"
                />
              </div>

            </fieldset>

            <EnquiryTrapField inputRef={hiddenFieldRef} />

            {/* What became of the last Send, just above the button that was
                pressed. Said once: by focus, named by its words, when it takes
                the focus; as an alert when focus stays where the person put it. */}
            {cameShown && (
              <div
                key={outcomes}
                ref={outcomeRef}
                role={outcomeTakesFocus ? "group" : "alert"}
                aria-labelledby={outcomeTakesFocus ? cameIds : undefined}
                tabIndex={-1}
                style={{ outline: "none", marginBottom: 14, scrollMarginBottom: 14 }}
              >
                {refusal !== null && <p id="enquiry-refusal" style={{ ...PROBLEM, margin: 0 }}>{refusal}</p>}
                {unanswered > 0 && (
                  <p id="enquiry-unanswered-words" style={{ ...NOTICE, margin: refusal === null ? 0 : "8px 0 0" }} data-testid="enquiry-unanswered">
                    <Unanswered phone={venuePhone} />
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Send, and who it tells, never scroll away: on a phone the fields
              scroll and Send stays in reach, beside what Send last came to. */}
          <div style={{ flex: "none", padding: `12px ${SIDE} 22px`, borderTop: "1px solid rgba(201, 138, 91,0.12)" }}>
            {/* Who is told, before Send: the people ENQUIRY_EMAIL_ROLES names
                in the API's public-enquiries route, and the sender, who gets
                one acknowledgement in 24 hours however often they send. */}
            <p style={{ fontSize: 12, color: QUIET, margin: "0 0 10px", lineHeight: 1.5 }}>
              <span>
                {venueName === null
                  ? "Your details are shared only with this venue's events team."
                  : `Your details are shared only with the ${venueName} events team.`}
              </span>
              {" "}They get an email when you send. You get one too, to say it arrived, at most once a day.
            </p>

            <button
              type="submit"
              disabled={isSubmitting}
              onClick={() => {
                // Today is read as Send checks the form, never only when it was
                // drawn: a form left open past midnight takes the new day. The
                // click comes before the browser checks the fields (Enter in a
                // field clicks this button too).
                if (dateRef.current !== null) dateRef.current.min = guestToday();
              }}
              aria-busy={isSubmitting}
              aria-describedby={sendWarnings === "" ? undefined : sendWarnings}
              style={{
                width: "100%", padding: "14px 20px", fontSize: 15, fontWeight: 700,
                display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
                fontFamily: "'Inter', system-ui, sans-serif",
                // Solid while sending: half-transparent copper left the dark
                // words at about 2.5:1 on the card; this is about 6.5:1 (T-732).
                background: isSubmitting
                  ? GOLD
                  : `linear-gradient(135deg, ${GOLD}, #c98a5b)`,
                border: "none", borderRadius: 12, cursor: isSubmitting ? "wait" : "pointer",
                color: CHARCOAL, letterSpacing: 0.3,
                boxShadow: `0 4px 24px rgba(201, 138, 91,0.25)`,
                transition: "transform 0.2s ease, box-shadow 0.2s ease, background 0.2s ease",
              }}
              onMouseEnter={(e) => { if (!isSubmitting) { e.currentTarget.style.boxShadow = `0 6px 32px rgba(201, 138, 91,0.4)`; } }}
              onMouseLeave={(e) => { e.currentTarget.style.boxShadow = `0 4px 24px rgba(201, 138, 91,0.25)`; }}
            >
              {isSubmitting && <ActivityIndicator size={20} />}
              {isSubmitting ? SENDING_WORDS : unanswered > 0 || opened.arrivedFor !== null ? "Send it again" : "Send to Events Team"}
            </button>
            {/* A screen reader does not reliably read the button's new words once
                it is pressed and disabled, so the work is said in one polite status beside it,
                the one the activity convention asks for. Always mounted, so a
                screen reader hears the words arrive. */}
            <span role="status" aria-live="polite" aria-atomic="true" style={VISUALLY_HIDDEN}>
              {isSubmitting ? SENDING_WORDS : ""}
            </span>
          </div>
        </form>
      </div>
    </div>
  );
}
