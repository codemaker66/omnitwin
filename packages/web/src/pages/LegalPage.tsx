// ---------------------------------------------------------------------------
// LegalPage — the three public legal documents: privacy, terms, accessibility.
//
// NOT LEGAL ADVICE. These documents were drafted by the engineering team, not
// by a solicitor. They are honest, standard-shaped and grounded in what the
// code actually does — every factual claim here was read out of the enquiry
// schema, the public enquiry route, or the site's own markup — but they have
// NOT been reviewed by a qualified lawyer. The Trades House of Glasgow should
// have its own solicitor review this copy before, or very shortly after,
// public launch. Do not add a certification, an insurance position, a
// registration number, an ICO registration or a Data Protection Officer to
// this file unless someone has confirmed it exists.
//
// Copy rules that keep this file safe:
//   - No forward-looking placeholders ("will be updated", "before launch").
//     A legal page that promises a future legal page is worse than none.
//   - No conformance claim the site has not been audited against.
//   - Every processor named below is one actually in use.
// ---------------------------------------------------------------------------

import { Fragment, useEffect, useSyncExternalStore, type ReactElement } from "react";
import { Link } from "react-router-dom";
import {
  CONTRACT_CONSENT_STATEMENT,
  DIETARY_MEMORY_CONSENT,
  DIETARY_MEMORY_MONTHS_UNUSED,
  DIETARY_NOTE_RETENTION,
  SUPPLIER_ARRIVAL_RETENTION,
} from "@omnitwin/types";
import { REMEMBERED_NOTES_PATH } from "../lib/dietary-memory.js";
import { ROUTE_DOCUMENTS } from "../lib/route-documents.js";
import {
  measurementChoiceState,
  setMeasurementDeclined,
  subscribeMeasurementChoice,
  type MeasurementChoiceState,
} from "../observability/measurement-choice.js";
import "./LegalPage.css";

interface LegalPageProps {
  readonly type: "accessibility" | "privacy" | "terms";
}

// ---------------------------------------------------------------------------
// Document model — content is data so the three documents share one renderer,
// one set of anchors, and one table-of-contents implementation.
// ---------------------------------------------------------------------------

interface LegalDefinition {
  readonly term: string;
  readonly detail: string;
  /** A second paragraph, where the entry has two things to say. */
  readonly more?: string;
}

interface LegalLink {
  readonly label: string;
  readonly text: string;
  readonly href: string;
  readonly external: boolean;
}

type LegalBlock =
  | { readonly kind: "p"; readonly text: string }
  | { readonly kind: "list"; readonly items: readonly string[] }
  | { readonly kind: "defs"; readonly items: readonly LegalDefinition[] }
  | { readonly kind: "links"; readonly items: readonly LegalLink[] }
  /** The "Don't measure my visits" switch the page-speed paragraph promises. */
  | { readonly kind: "measurement-choice" };

interface LegalSection {
  readonly id: string;
  readonly heading: string;
  readonly blocks: readonly LegalBlock[];
}

interface LegalDocument {
  readonly title: string;
  readonly standfirst: string;
  /** When this document last changed: each document carries its own, so a
   *  change to one does not re-date the others. */
  readonly updated: { readonly text: string; readonly iso: string };
  readonly sections: readonly LegalSection[];
}

// ---------------------------------------------------------------------------
// Venue facts. One source for the controller's identity across all three
// documents so a change of address or number cannot land in two of three.
// ---------------------------------------------------------------------------

const VENUE_NAME = "The Trades House of Glasgow";
const VENUE_ADDRESS = "85 Glassford Street, Glasgow, G1 1UH";
const VENUE_EMAIL = "info@tradeshallglasgow.co.uk";
const VENUE_PHONE = "+44 141 552 2418";
const VENUE_PHONE_HREF = "tel:+441415522418";

/** The date the terms and the accessibility statement were written. The
 *  accessibility statement says it was written then; each document carries
 *  its own date for when it last changed. */
const FIRST_WRITTEN = "15 August 2026";

/** The terms' own date: it changed on 11 November, when the Grand Hall's
 *  dimensions became the ones measured from its laser scan, so "Capacities,
 *  dimensions and rates" stopped calling every room dimension the venue's own
 *  published figure (Blake's decision, 11 November 2026: the measured size).
 *  And on 27 December, when "An enquiry is not a booking" stopped saying that
 *  the date a visitor asks about is free until the venue confirms it: it may be
 *  taken or closed already. */
const TERMS_UPDATED = { text: "27 December 2026", iso: "2026-12-27" } as const;

/** The accessibility statement's own date: it changed on 8 November, when it
 *  listed the planner's single-key shortcuts and the hints cut off in its
 *  "More planner tools" panel (v1.0 final review), and on 18 November, when
 *  those hints were drawn outside the panel, read in full, and left the list
 *  (planner lane E, E23); and on 27 December, when it said that a single piece
 *  of furniture cannot be added to a plan with a keyboard, and on which pages a
 *  theme can be chosen. */
const ACCESSIBILITY_UPDATED = { text: "27 December 2026", iso: "2026-12-27" } as const;

/** The privacy policy's own date: it changed when the dietary note gained its
 *  retention rule (fix-first item 18) and, the same day, the choice to have
 *  it remembered ("ask once, then remember"); on 26 October, when it said
 *  how long deleted data stays in the database's backups (T-068); and on 27
 *  October, when it named Anthropic, which writes the events team's AI
 *  drafts (release audit ai-1), before AI drafting is switched on, and Stripe
 *  for deposits, and said what a contract's signature record keeps (Plan 19 L5);
 *  and on 8 November, when it said that clients and planners sign in as well as
 *  venue staff, that the site serves its own typefaces, and that Resend also
 *  carries the acknowledgement sent to the guest (v1.0 final review); and on
 *  20 November, the day it went live (written from 12 November, planned for
 *  18 November), when it described the page-speed measurements, their lawful
 *  basis, how long they are kept and why they need no consent, added the
 *  "Don't measure my visits" switch, narrowed "What we do not do" to
 *  third-party analytics, and said what the error monitor's timing records
 *  carry (T-685); and, the same day, said "internet address" for the address
 *  those records leave out, as the page also calls a page's URL its address
 *  (Blake, 20 November 2026: "Say "internet address""). And on 22
 *  November, when it said what the Day Board keeps of suppliers coming to an
 *  event, for how long and on what basis (T-692; Blake, 12 November 2026),
 *  and what the opening and lock-up checks keep of the staff who tick them,
 *  on what basis and for how long (T-693; Blake, 12 November 2026).
 *  And on 23 December, when it gave the enquiry form's limits as they are
 *  now, one for a sender and one for an internet address (T-963). And on 27
 *  December, when it said what the venue's team writes down of a call or a
 *  conversation, and how long that is kept (T-1024), of a payment made
 *  another way than by card on Stripe's page (T-943), and at the end of a
 *  night, with photographs of damage (T-1087; agreed by the owner on
 *  26 December 2026); and, the same day, that a booked person's contact record
 *  is kept with the booking, that Stripe also acts on its own account, on what
 *  basis clients and planners have an account, and who writes the enquiry's
 *  message; and listed what the browser keeps of an enquiry, a plan, a
 *  deposit's payment and the venue's own work.
 *  Re-date it, and the sitemap's /privacy date, to the day a change goes
 *  live. */
const PRIVACY_UPDATED = { text: "27 December 2026", iso: "2026-12-27" } as const;

/** The allergy note's keeping period, from the one definition the API's
 *  retention pass and the planner also read. */
const NOTE_DAYS_AFTER_EVENT = DIETARY_NOTE_RETENTION.daysAfterEvent;
const NOTE_MONTHS_WITHOUT_EVENT = Math.round(DIETARY_NOTE_RETENTION.daysWithoutEvent / 30.4);

/** How long a supplier's contact and note for the day are kept, from the one
 *  definition the API's nightly pass also reads. */
const SUPPLIER_CONTACT_DAYS = SUPPLIER_ARRIVAL_RETENTION.daysAfterBooking;

/** The box beside the note, word for word as the planner shows it. Both
 *  paths are described; the lawful condition for health information is the
 *  venue's adviser's to confirm, so none is named for it here. */
const REMEMBER_QUESTION = DIETARY_MEMORY_CONSENT.question;

// T-616 / gate line 4 replaced every "Enquire" mailto on the public site with
// the composer, because a mailto leaves no row in `enquiries` and the events
// team cannot answer what it never received. This one stays, deliberately.
//
// It is not an Enquire. It is the data controller's contact, which UK GDPR
// Article 13(1)(a)–(b) requires these documents to publish so a data subject
// can exercise their rights — and an access, rectification or erasure request
// is not a venue enquiry: routing it into the booking queue would misfile a
// statutory request and start its one-month clock in the wrong place. The
// composer link beside it is the booking route, so a reader who came here
// wanting a date still reaches the form, without the two being confused.
const CONTACT_LINKS: readonly LegalLink[] = [
  { label: "Email", text: VENUE_EMAIL, href: `mailto:${VENUE_EMAIL}`, external: false },
  { label: "Phone", text: VENUE_PHONE, href: VENUE_PHONE_HREF, external: false },
  { label: "Asking about a date", text: "Send an enquiry", href: "/#enquire", external: false },
];

const POSTAL_ADDRESS_DEFS: readonly LegalDefinition[] = [
  { term: "By post", detail: `${VENUE_NAME}, ${VENUE_ADDRESS}.` },
];

// ---------------------------------------------------------------------------
// Privacy Policy
//
// Data categories are taken field-for-field from GuestEnquirySchema in
// @omnitwin/types (the schema the public POST /public/enquiries endpoint
// validates against), plus the records that route writes: the enquiry row, its
// status history, and the guest contact record.
// ---------------------------------------------------------------------------

const PRIVACY: LegalDocument = {
  title: "Privacy Policy",
  standfirst:
    "How the Trades House of Glasgow handles the personal information you send through this site, why we hold it, how long we keep it, and what you can ask us to do with it.",
  updated: PRIVACY_UPDATED,
  sections: [
    {
      id: "who-we-are",
      heading: "Who we are",
      blocks: [
        {
          kind: "p",
          text: `${VENUE_NAME} is the data controller for the personal information collected through this site. That means the Trades House decides why your information is held and what happens to it, and is answerable for it under the UK General Data Protection Regulation and the Data Protection Act 2018.`,
        },
        {
          kind: "defs",
          items: [
            {
              term: "Data controller",
              detail: `${VENUE_NAME}, ${VENUE_ADDRESS}.`,
            },
            {
              term: "The platform",
              detail:
                "Venviewer is the venue planning platform that runs this site for the Trades House. Venviewer processes enquiry information on the venue's instructions, to operate the service, and for no other purpose.",
            },
            {
              term: "Data Protection Officer",
              detail:
                "No Data Protection Officer has been appointed. Data protection questions are handled by the venue's events team, using the contact details at the end of this policy.",
            },
          ],
        },
      ],
    },
    {
      id: "what-we-collect",
      heading: "What we collect when you send an enquiry",
      blocks: [
        {
          kind: "p",
          text: "Everything below comes from the enquiry form on this site. Only your email address is required. Every other field is optional and is stored only if you choose to fill it in.",
        },
        {
          kind: "defs",
          items: [
            {
              term: "Email address (required)",
              detail:
                "How the events team replies to you. It is the only field you have to give us.",
            },
            {
              term: "Your name (optional)",
              detail: "So the team can address you properly rather than by email address.",
            },
            {
              term: "Phone number (optional)",
              detail:
                "Used only to reach you about your enquiry — for example if a date needs a quick conversation rather than a chain of emails.",
            },
            {
              term: "Event date (optional)",
              detail: "The date you are asking about, so the team can check availability.",
            },
            {
              term: "Event type (optional)",
              detail:
                "For example a wedding, a dinner, a conference. It tells the team which rooms and which arrangements are worth suggesting.",
            },
            {
              term: "Guest count (optional)",
              detail:
                "Your estimate of how many people you expect, so the team can tell you which rooms fit.",
            },
            {
              term: "Message (optional)",
              detail:
                "The enquiry form on the home page writes the message for you, from what you choose there, and you read it before it is sent. In the planner and the virtual walkthrough you can add a note of your own, up to 2,000 characters. Whatever you write here is stored and read by the events team.",
            },
            {
              term: "What you were looking at",
              detail:
                "The identifier of the saved layout you had open, or a note that the enquiry came from the venue's virtual walkthrough. This tells the team which room and which arrangement you are asking about.",
            },
            {
              term: "Enquiry record",
              detail:
                "The date and time you sent the enquiry, and the status the events team gives it as they work through it (received, under review, and so on), with a note of when each change happened.",
            },
          ],
        },
        {
          kind: "p",
          text: "If you send more than one enquiry, we keep a single contact record — your email address, plus your name and phone number if you gave them — so the team can see that they have spoken to you before and does not ask you the same questions twice.",
        },
        {
          kind: "p",
          text: "Please do not put health information, financial details, or other sensitive personal information into the message field. It is there for event details, and we do not need anything more than that to answer you. If your event has requirements you would rather discuss privately, say so in the message, or by phone or email, and the team will call you.",
        },
      ],
    },
    {
      // The Enquiries desk's "Log a call" (T-1024) and the notes on an enquiry,
      // a deal, an event and a booking (T-1023): table activities. What goes
      // after 24 months and what stays with the event: people-erasure.ts.
      id: "what-we-write-down",
      heading: "What we write down when you ring us or speak to us",
      blocks: [
        {
          kind: "p",
          text: "When you phone or speak to us about an event, the member of staff who talks to you may write down your name, your phone number or email address, the date, how many guests you expect, the kind of event, the room you asked about, and a short note of what was said. We keep the name of the member of staff who wrote each note, and when. While we plan your event with you, we also keep short notes of what we agreed.",
        },
        {
          kind: "p",
          text: "Notes about you or your enquiry are deleted on the same 24-month rule as the enquiry itself. Notes about an event stay with the venue's record of it, with your full name and email address taken out. You can ask to see what we wrote, correct it or have it removed, as with everything else on this page.",
        },
      ],
    },
    {
      id: "the-end-of-a-night",
      heading: "The end of a night",
      blocks: [
        {
          kind: "p",
          text: "When the building is shut after an event, the venue's staff may write down when the last guest left, what was used, anything that was damaged, with photographs of it, and notes about the building. Photographs are of the damage and not of people, but somebody may be seen in one. Before a photograph is sent, the place and the camera's details that a phone writes into the file are taken out; the rare file that the browser cannot open is sent as it was taken. We keep the name of the member of staff who wrote each thing, and who closed and who looked through the night. These are seen by the venue's staff and by the people at Venviewer who run the service.",
        },
      ],
    },
    {
      id: "other-information",
      heading: "Other information we hold",
      blocks: [
        {
          kind: "defs",
          items: [
            {
              term: "Server and request logs",
              detail:
                "Our hosting providers record standard technical logs of requests to the site. These can include your network (IP) address, your browser's user-agent string, and which pages were requested. They are used to keep the service running, to diagnose faults, and to spot abuse.",
            },
            {
              term: "Error diagnostics",
              detail:
                "When something goes wrong in the browser or on the server, our error-monitoring service records technical details about the failure. That can include the page you were on and the technical state of the application at the time. "
                + "Our server also sends it a timing record for about one request in ten, saying which kind of request it was and how long it took, with no internet address, identifier or browser details.",
            },
            {
              term: "How fast our pages are",
              detail:
                "When you open one of our pages, your browser may measure how quickly it loaded and responded, and how much its content shifted while it was open (four measurements, each rated good, needs improvement or poor), and send them to us with the kind of page (for example \"a proposal\") and whether it was opened on a phone, tablet or computer. "
                + "It does not send the address of the page you opened, anything you typed, or any identifier, and nothing is stored on your device for it. Like any request, it reaches us from your internet address. We do not keep that with the measurements, and our own server does not log it; our hosting provider's standard request logs record it, as they do for every request (see \"Server and request logs\"). "
                + "We keep each measurement with only the kind of page, the kind of device and the day it arrived (not the time). We use them only to make the site faster, and delete them after 90 days. "
                + "If your browser sends Global Privacy Control or Do Not Track, your visit is not measured, and anything that arrives with either signal is discarded. On any browser you can also turn it off with the \"Don't measure my visits\" switch on this page. That choice is kept in this browser on this device until the browser clears our site's data (Safari does this after about a week without a visit), so you may need to set it again.",
            },
          ],
        },
        { kind: "measurement-choice" },
        {
          kind: "defs",
          items: [
            {
              term: "Dietary and allergy notes for an event",
              detail:
                "When an event is planned with the venue, its layout can record how many guests need each kind of meal (vegetarian, vegan, gluten-free, nut-free, halal, kosher) and a short note about other allergies. The note is health information. It is read by the venue's events team and the staff preparing the room, and it is printed on the event sheets they work from. Please give allergens and numbers, not guests' names. The note is kept out of our server logs and error reports. "
                + `Beside the note, the person planning the event is asked "${REMEMBER_QUESTION}" The box starts unticked. Left unticked, the note stays with that event only. Ticked, we also keep a copy with that person's account, shown to them alone, and fill it in on their next layout with us; we record who ticked the box, when, and the words beside it. They can see and remove that copy at any time.`,
            },
            {
              // The Day Board's supplier arrivals (T-692): @omnitwin/types
              // supplier-arrivals.ts and api migration booking_supplier_arrivals.
              // The wall screen reads none of them (DayBoardPage).
              term: "Suppliers coming to an event",
              detail:
                "When the venue expects a supplier for an event, such as a florist, a band or a caterer, its office records the supplier's name, what they do, when they are due and by which door, and, where the office adds them, a contact for the day and a short note. "
                // A supplier's page sent by email: @omnitwin/types supplier-pass-sending.ts.
                + "When the venue makes a supplier a page with their part in the event, we keep the contact's name, address and phone number with it and, where it is emailed, the address it went to, when it was sent, and which member of staff sent it. "
                + "The venue's staff record when each supplier arrives and leaves, with the name of the person who marked it, and keep a history of those marks, of any mark taken back, and of who removed a supplier from the list. These are seen by the venue's staff and by the people at Venviewer who run the service.",
            },
            {
              // The Day Board's opening and lock-up checks (T-693): @omnitwin/types
              // building-checks.ts and api migration venue_building_checks, the general
              // audit log for a list put in a new order.
              term: "Opening and lock-up checks",
              detail:
                "The venue keeps its own lists of checks for opening the building and locking it up. When a member of its staff ticks a check, or takes a tick back, we record their name, their staff account and the time with it. "
                + "We also keep which staff account wrote each check, took one off the list, or put the list in a new order. These are seen by the venue's staff and by the people at Venviewer who run the service.",
            },
            {
              // enquiry_replies: the row goes with its enquiry (ON DELETE CASCADE).
              term: "Replies from the venue",
              detail:
                "When the venue answers you from its enquiries desk, we keep the answer: the address it went to, its subject, its words, when it went and who sent it. It is deleted with your enquiry.",
            },
            {
              // email_sends: what every email leaves (services/email.ts), never its words. An
              // erasure and the 24 months' rule take it by the enquiry's or the proposal's id.
              term: "Emails about your event",
              detail:
                "When the venue emails you from here about your enquiry, a proposal, a deposit or your booking, we keep the address it went to, its subject, when it went and whether it was sent. This is seen by the venue's staff and by the people at Venviewer who run the service. It is deleted with your enquiry, unless there is a booking, a contract or a deposit: then it is kept with those records, for the same time.",
            },
            {
              term: "When your proposal's link is opened",
              detail:
                "We record when the link to your proposal is first opened, when it was last opened and how many times, not by whom.",
            },
            {
              term: "Your signature on a contract",
              detail:
                "When you accept a proposal, the venue's contract for your event is prepared from what you accepted and the venue's own terms, either at that moment or by its office afterwards. It names you, and your email address where the venue has one. You can sign it on your proposal link. You sign by typing your name and ticking the statement \"" + CONTRACT_CONSENT_STATEMENT + "\" "
                + "We keep a record of that signature: the name you typed; the email address of the client the venue addressed the proposal to, which the contract itself names; the date and time; a fingerprint (a SHA-256 hash) of the exact version of the contract you signed; the statement you agreed to, word for word; the description your browser gives of itself (its user-agent string); and which of the proposal's links you signed through, by its first characters. "
                + "We do not keep your network (IP) address with it. The record cannot be changed after you sign. If the contract changes, you are asked to sign the new version, and your earlier signature stays with the version you signed.",
              more:
                "If you sign another way, on paper, by email or by saying yes on the phone, the venue's office writes that down: the name of the person who signed, how and on which day, a short note where it helps, and the name of the member of staff who wrote it and when. Your proposal link then shows that the venue has the contract on record as signed, with that name, the way and the day. If that is not right, please tell the venue: a record that is wrong is marked as taken back, with the reason and the name of whoever took it back, and no longer counts. We do not keep a scan of what you signed.",
            },
            {
              term: "Deposit payments",
              detail:
                "If the venue asks for a deposit, you can pay it by card on Stripe's own payment page, not on ours. Your card or bank details go to Stripe and never reach us. From Stripe we keep the amount, Stripe's reference for the payment, and what Stripe reports: paid, still settling, declined (with Stripe's own words for why), refunded, or not the amount asked for. While the venue uses Stripe's test mode, no real money is taken.",
              more:
                "If you pay the venue another way, by bank transfer, by card over the phone or at the desk, in cash or by cheque, its office writes down the amount, the day and the way, and where it needs to a reference (such as your bank's own, a cheque's number or the last four digits of a card) and a short note, with the name of the member of staff who wrote it. Money given back to you is written down the same way. We do not ask for or keep whole card numbers. Your proposal link shows you the amount, the day and the way. The reference and the note are seen by the venue's events team and by the people at Venviewer who run the service.",
            },
            {
              // booking_confirmations and venue_confirm_rules; what an erasure takes out: people-erasure.ts.
              term: "When a booking is confirmed",
              detail:
                "Where the venue has set what it needs before it confirms a booking, we keep what was on record at that moment (your acceptance, your signed contract, your deposit), who at the venue confirmed it and when. If the venue confirmed it without one of these, we keep the reason its staff wrote. If you ask us to delete your details, that reason is deleted where it is about a booking made from your enquiry, or gives your full name or your address.",
              more:
                "When a member of the venue's staff confirms a booking, or sets what the venue needs first, we record their staff account and the time with it. It stays with the booking's records after they have left the venue's team.",
            },
            {
              term: "What you ask for on your event page",
              detail:
                "When you ask the venue for something for your event, on your event page or by phone, we keep what you asked for, what you and the venue's staff write to each other about it, who wrote it and when, and how it was finished. The venue's staff, anyone else linked to your event and the people at Venviewer who run the service can read it. We use it to do what you ask, as part of the contract for your event, and keep it with your booking's records.",
            },
            {
              // Who signs in: /login and /register are public (router.tsx), a
              // new account's default role is planner (@omnitwin/types user.ts),
              // and the Clerk webhook copies name, phone and username into the
              // account (api routes/webhooks.ts profileUpdate).
              term: "Accounts",
              detail:
                "Clients, planners and people who work for the venue can have an account on the planning tools. For each account we hold a name, an email address and a role, and a phone number and a username where the account has them. You do not need an account to send an enquiry.",
            },
            {
              // event_participants and the letter's line in email_sends; when they go: people-retention.ts.
              term: "Who can open an event's page",
              detail:
                "When the venue lets somebody open an event's page, we keep the email address the venue gave for them, the name it gave with it if it did, who let them in and when, and when they first came. We send that address one email that says so, and keep a note of whether it went. Only an account that has shown the address to be its own can open the page, and the venue can end it at any time. If the person has no account yet, signing in with that address makes them one. We keep this with the event's records. It goes when you ask us to delete your information, or 24 months after our last contact with you. If we have no other record of you, it goes 24 months after the event.",
            },
            {
              term: "Preferences kept in your browser",
              detail:
                "The site remembers small preferences on your own device — for example whether you chose the light or the dark theme. These stay in your browser's local storage and are not sent to us.",
            },
          ],
        },
      ],
    },
    {
      id: "why-we-use-it",
      heading: "Why we use it, and our lawful basis",
      blocks: [
        {
          kind: "p",
          text: `UK GDPR requires a lawful basis for every use of personal information. Ours are set out below. We do not rely on consent for any of them, so nothing here hides behind a consent box. The one thing on this site that waits for a tick is keeping an allergy note for your next event ("${REMEMBER_QUESTION}", described under "Dietary and allergy notes for an event"): it happens only if you ask for it.`,
        },
        {
          kind: "defs",
          items: [
            {
              term: "Answering your enquiry",
              detail:
                "Article 6(1)(b): steps taken at your request before entering into a contract. You asked us about hiring a room, so we use what you sent to answer you and to work out whether we can host your event. Where you are only asking a question and have no intention of hiring, we rely instead on Article 6(1)(f), our legitimate interest in answering people who ask us about the venue.",
            },
            {
              term: "Keeping a record of enquiries and contacts",
              detail:
                "Article 6(1)(f), legitimate interests: running an events business properly, giving consistent answers, and being able to show what was said and when. We have weighed this against your interests; the information involved is ordinary business contact information, and you can object at any time.",
            },
            {
              term: "Contracts, signatures and deposits",
              detail:
                "Article 6(1)(b): entering into and performing the contract for your event. Keeping the signature record and the payment records afterwards is Article 6(1)(c), the venue's legal obligation to keep accounting records, and Article 6(1)(f), our legitimate interest in being able to show what was agreed, by whom and when.",
            },
            {
              // The Day Board's supplier arrivals (T-692; Blake, 12 November 2026).
              term: "Receiving suppliers at the door",
              detail:
                "Article 6(1)(f), legitimate interests: receiving each supplier at the right door and time, with a supplier's contact and note for the day to reach them by, sending them their part in the event, and keeping the venue's record of who was in the building, with the names of the staff who marked them in and out. "
                + `We have weighed this against the interests of the people named: the contact and note, and the address a supplier's page was sent to, are ordinary business details, removed ${String(SUPPLIER_CONTACT_DAYS)} days after the booking ends, and the names on the door are the venue's safety record, kept after a member of staff's account is deleted.`,
            },
            {
              term: "Keeping the service secure and working",
              detail:
                "Article 6(1)(f), legitimate interests: protecting the site from abuse, spam and bulk harvesting, and diagnosing faults so that the service stays available.",
            },
            {
              term: "Measuring how fast our pages are",
              detail:
                "Article 6(1)(f): our legitimate interest in a fast, working site. You can object at any time with the \"Don't measure my visits\" switch (see \"How fast our pages are\").",
            },
            {
              term: "Opening and lock-up checks",
              detail:
                "Article 6(1)(f), legitimate interests: keeping the building safe and secure, and keeping the venue's record of who did each opening and lock-up check, and when. We have weighed this against the interests of the staff concerned: the record holds their name, their staff account and the time, and it is kept after their account is deleted because it must still show who did each check.",
            },
            {
              term: "The end of a night",
              detail:
                "Article 6(1)(f), legitimate interests: looking after the building, and settling fairly what was used or damaged. We have weighed this against the interests of the people concerned: photographs are kept for twelve months only, and the names of staff show who recorded what.",
            },
            {
              term: "Client and planner accounts",
              detail:
                "Article 6(1)(b) where the account is used to plan an event with the venue or to read what it sent, and Article 6(1)(f), legitimate interests, where somebody only tries the planning tools.",
            },
            {
              term: "Venue staff accounts",
              detail:
                "Article 6(1)(b) where an account is part of someone's contract with the venue, and Article 6(1)(f) — our legitimate interest in controlling who can see enquiry records — otherwise.",
            },
          ],
        },
      ],
    },
    {
      id: "what-we-do-not-do",
      heading: "What we do not do",
      blocks: [
        {
          kind: "list",
          items: [
            "We do not sell, rent or trade personal information.",
            "We do not use your enquiry to add you to a marketing list, and this service sends no marketing email. If that ever changes we would ask for your consent first, and you could withdraw it at any time.",
            "We run no third-party analytics product and set no advertising or tracking cookies. There are no advertising networks in this site.",
            "We make no decisions about you by automated means that produce legal effects or similarly significant effects, and we do not profile you.",
          ],
        },
      ],
    },
    {
      id: "cookies",
      heading: "Cookies, browser storage and third-party requests",
      blocks: [
        {
          kind: "p",
          text: "There is no cookie consent banner on this site, because there is nothing here to consent to: we set no analytics cookies and no advertising cookies. Under the Privacy and Electronic Communications Regulations, consent is not required for storage that is strictly necessary to provide the service you asked for. Nor is consent required for measuring how fast our pages are: the same Regulations allow it when it is done only to collect statistics about how the site is used so that we can improve it, the information is shared with no one except to help us improve the site, you are given clear and comprehensive information about its purpose, and you have a simple, free way to object and have not used it, such as the \"Don't measure my visits\" switch (see \"How fast our pages are\"). The main things that it does use are listed below.",
        },
        {
          kind: "defs",
          items: [
            {
              term: "Authentication cookies",
              detail:
                "Our authentication provider sets strictly necessary cookies so that clients, planners and venue staff with an account stay signed in to the planning tools. They exist to hold a session together, not to follow anybody around the web.",
            },
            {
              term: "Local storage preferences",
              detail:
                "Your light or dark theme choice, and similar view preferences, are stored by your browser on your own device. They are not transmitted to us and are not used to identify you.",
            },
            {
              term: "Your page-speed choice",
              detail:
                "If you use the \"Don't measure my visits\" switch, your browser keeps that choice on your device so we can respect it on later visits (see \"How fast our pages are\"). It is never sent to us.",
            },
            // What the browser keeps of a person's own work, each read from the
            // code that keeps it, with where it goes. An entry changes with
            // its code; the case that holds this list names every entry.
            {
              // sessionStorage: api/enquiry-send-key.ts (a key and a digest of
              // the words), and the planner form's own record of its Sends
              // (GuestEnquiryModal.tsx).
              term: "An enquiry you sent",
              detail:
                "If the connection drops after you press Send, your browser remembers, until you close the tab, that this enquiry was sent, so that sending it again does not make two. It keeps a code made from your words, not the words themselves. The planner's enquiry form also remembers, for as long, whether an enquiry about your plan has arrived.",
            },
            {
              // localStorage: lib/tracked-claim-secret.ts (the key),
              // lib/planner-draft-storage.ts (changes not saved),
              // components/MarkupPersistence.tsx (notes drawn on the floor).
              // sessionStorage: the half-written enquiry (GuestEnquiryModal.tsx).
              term: "Your plan and what you were typing",
              detail:
                "A room plan you draw without an account is tied to your browser by a key kept on your device until the plan is taken into an account or you clear our site's data. An enquiry you have begun to write in the planner is kept until you send it or close the tab. "
                + "Changes to a plan that are not saved yet are kept on your device, with or without an account, until they are saved. If the plan has not been opened for 30 days, they are removed soon after you next open our site, and signing out of an account removes the changes made in it. "
                + "Notes you draw on the floor of a plan stay on your device until you clear them, or our site's data.",
            },
            {
              // localStorage: lib/event-layout-starts.ts.
              term: "A layout you start for an event",
              detail:
                "When you start a layout for one of the venue's events, your browser keeps which event and room it is for, and its name, until the layout is made, so that pressing again does not make two. Signing out removes it. Otherwise, once a day has passed, it goes soon after you next open our site.",
            },
            {
              // sessionStorage: components/proposal/deposit-return.ts.
              term: "Your way back from the payment page",
              detail:
                "While you pay a deposit on Stripe's page, the key of your own proposal link is kept in that tab, to bring you back to your proposal. It is removed when Stripe's page brings you back here, or when you close the tab.",
            },
            {
              // IndexedDB: the queues (lib/event-day-offline-queue.ts, a setup
              // sheet's ticks in lib/progress-sync-queue.ts, and what is pressed on
              // a night in lib/night-kept.ts), what the server
              // refused (lib/refused-work.ts), what a colleague logged for
              // somebody (lib/taken-issues.ts), and whose each is and who may
              // remove it (lib/kept-work.ts). No setup sheet itself is kept.
              term: "Work on the venue's own devices",
              detail:
                "When a member of the venue's staff records something where there is no signal, the device keeps it, with their name, until it can be sent or until somebody removes it. A colleague who uses the same device next is told whose work waits there. Work that is a day old can be removed by whoever is signed in, after a question.",
            },
            {
              // Self-hosted since 777e3985 (index.html, src/styles/fonts). The
              // two pages named here are standalone HTML in public/ that still
              // link Google's hosted font stylesheet. (startup-guardrails.test.ts
              // bans the hostname anywhere under src/, comments included.)
              term: "Web fonts",
              detail:
                "The typefaces used by this site are served by the site itself, not by Google. Two standalone pages, The Amissing Book (/amissing-book/) and the visitor leaflet (/trades-house/leaflet, and its printable copy at /trades-house-media/leaflet.html), still load their typefaces from Google Fonts. Opening either page means Google receives the network address of the device making the request. No advertising or analytics identifier is involved, but the request does leave our own servers, and we would rather say so than imply those pages are self-contained.",
            },
          ],
        },
      ],
    },
    {
      id: "who-else",
      heading: "Who else processes your information",
      blocks: [
        {
          kind: "p",
          text: "We use a small number of service providers to run the site. Each acts on our instructions under a contract, and, apart from Stripe, none of them is permitted to use your information for its own purposes. What Stripe does on its own account is said beside its name. These are the ones actually in use:",
        },
        {
          kind: "defs",
          items: [
            {
              term: "Neon",
              detail:
                "Hosted PostgreSQL database. Your enquiry record and the venue's contact record are stored here.",
            },
            {
              term: "Railway",
              detail:
                "Hosting for the application interface that receives your enquiry and serves the venue's planning tools.",
            },
            {
              term: "Vercel",
              detail:
                "Hosting and content delivery for the website you are reading. It serves the pages and the images.",
            },
            {
              term: "Resend",
              detail:
                "Transactional email delivery. It carries the notification of your enquiry to the venue's events team, the acknowledgement of your enquiry that is sent to you, and the service's other emails, such as replies to enquiries, layout reviews, date-hold reminders, escalated requests and team invitations.",
            },
            {
              term: "Clerk",
              detail:
                "Authentication for accounts. It handles sign-in for clients, planners and venue staff; it does not sign in visitors sending enquiries.",
            },
            {
              term: "Sentry",
              detail:
                "Error monitoring. It records technical diagnostics when something in the site fails, so that we can fix it, and a timing record for about one request in ten, with no internet address, identifier or browser details.",
            },
            {
              term: "Cloudflare R2",
              detail:
                "Object storage for the venue's imagery, for the 3D capture of its rooms, and for photographs of damage.",
            },
            // What is sent is read from the code that builds it:
            // services/enquiry-summary-draft.ts, proposal-message-draft.ts
            // and event-brief-draft.ts (the planner's brief reader, T-650).
            {
              term: "Anthropic",
              detail:
                "AI help for the venue's events team, used only when a member of the team asks for it: a summary of your enquiry, the wording of a message to you about a proposal, or reading a description of your event that the team has typed into the planner. Anthropic's Claude is sent what that piece of work needs: the details of your event (such as the occasion, date, guest count and room), where your enquiry stands and the day it arrived, and the words of your enquiry and of your messages about the proposal, or the team's own description of your event. Email addresses and phone numbers it can recognise in those words are taken out first; anything else written there, such as a name, is sent as written. A message to you is also sent your name, so that it can address you. The email address and phone number you gave in the enquiry form's own fields are not sent. A member of the events team reads everything it writes and decides what to use; nothing it writes is sent to you without a person choosing to send it.",
            },
            {
              term: "Stripe",
              detail:
                "Payment processing for deposits, when the venue asks for one. You pay on Stripe's own page; Stripe receives your card or bank details, the amount, the title of the proposal the deposit is for (often your event's name), our references for it, and the email address the venue holds for you (for Stripe's receipt), and tells us whether the payment succeeded. For its own fraud prevention and legal duties Stripe also acts on its own account, under its own privacy policy.",
            },
          ],
        },
        {
          kind: "p",
          text: "We may also share information where the law requires it — with a regulator, or in response to a valid legal request — and with the venue's professional advisers where that is necessary to deal with a dispute or a claim.",
        },
      ],
    },
    {
      id: "where-processed",
      heading: "Where your information is processed",
      blocks: [
        {
          kind: "p",
          text: "The providers listed above are internationally operated services, and several of them are established in the United States. Some processing of your information may therefore take place outside the United Kingdom and the European Economic Area.",
        },
        {
          kind: "p",
          text: "Where that happens, the transfer is made under one of the safeguards UK law allows: the UK International Data Transfer Agreement, the UK Addendum to the European Commission's Standard Contractual Clauses, or the UK Extension to the EU–US Data Privacy Framework where the provider takes part in it. If you want to know which safeguard applies to a particular provider, ask us and we will tell you.",
        },
      ],
    },
    {
      id: "how-long",
      heading: "How long we keep it",
      blocks: [
        {
          kind: "defs",
          items: [
            {
              term: "Enquiries that do not become bookings",
              detail:
                "Deleted 24 months after our last contact with you. Event planning runs on long lead times, and people come back a year later about the same wedding, which is why the period is not shorter.",
              // The nightly pass and an erasure keep a person with a payment (api services/people-retention.ts, people-erasure.ts).
              more:
                "Where a payment is on record, we keep your name and contact details, the proposal and the event it belongs to for as long as the payment, also if you ask us to delete your details (see \"Signed contracts, deposits and payments\"). If the venue has let you in to an event's page, the 24 months count from the day of that event where that is later.",
            },
            {
              term: "Enquiries that become bookings",
              detail:
                "Kept for the life of the booking and for six years after the end of the financial year in which the event took place, so that the venue can meet its accounting obligations and answer any claim arising from the event.",
            },
            {
              // The nightly pass keeps a person with a booking or a contract
              // (api services/people-retention.ts).
              term: "The contact record",
              detail:
                "Your email address, name and phone number, held as a single contact record: deleted on the same 24-month rule, counted from our last contact with you. If you have a booking or a contract with the venue, the record is kept with it, for as long as the booking's own records (see \"Enquiries that become bookings\").",
            },
            {
              term: "The allergy note on an event's layout",
              detail:
                `Removed from the layout, and from the event sheets and their stored copies, ${String(NOTE_DAYS_AFTER_EVENT)} days after the event. A layout with no event date loses the note ${String(NOTE_MONTHS_WITHOUT_EVENT)} months after it last changed. The counts per meal, which do not identify anyone, stay with the layout and its event sheets.`,
            },
            {
              term: "An allergy note you asked us to remember",
              detail:
                `Kept with your account until you remove it, which you can do at any time. If ${String(DIETARY_MEMORY_MONTHS_UNUSED)} months pass without it being saved with a layout, we remove it. Once it is removed, we keep only the record that you agreed, when, the words you agreed to, and when it ended, without the note itself.`,
            },
            {
              term: "Suppliers coming to an event",
              detail:
                `A supplier's contact for the day and the note about them are removed ${String(SUPPLIER_CONTACT_DAYS)} days after the booking ends. `
                + "So are the contact's name, address and phone number kept with a page made for a supplier, and the address it was sent to, counted from the end of the event's last booking; without a booking, from the event's own time or else the page's last day. That the page was sent, when and by which member of staff stays with the event's records. "
                + "The supplier's name, when they were due, and when they arrived and left stay with the booking's records, with the names of the staff who marked them in and out: they are the venue's record of who was in the building, and are kept after a member of staff's account is deleted.",
            },
            {
              term: "Opening and lock-up checks",
              detail:
                "Each tick, and each tick taken back, is kept with the name and staff account of the member of staff who made it and the time, for as long as the venue keeps its records on this service: it is the venue's record of who did each check, so it is kept after a member of staff's account is deleted.",
            },
            {
              term: "The end of a night",
              detail:
                "Photographs are deleted twelve months after the night. What was written stays with the venue's records, with the names of the staff who wrote it, also after their account is deleted. If you ask us to remove your information, we take your full name and email address out of the words, and delete the photographs that belong to your own event.",
            },
            {
              term: "Signed contracts, deposits and payments",
              detail:
                "Kept with the booking's records: for the life of the booking and for six years after the end of the financial year in which the event took place, the same period as a booking, because they are the record of what was agreed and paid. A contract you did not sign is kept on the same rule. So is a signature that the venue wrote down, and one it has taken back.",
            },
            {
              term: "Page-speed measurements",
              detail: "Deleted 90 days after the day they arrived.",
            },
            {
              term: "Logs and error diagnostics",
              detail:
                "Kept only for as long as our hosting and error-monitoring providers retain them under their standard settings. We do not take separate copies of them.",
            },
            {
              term: "Backups",
              detail:
                "The database keeps a seven-day history it can be restored from and a daily copy that is kept for 14 days, so that a mistake or a failure does not lose anyone's booking. Something deleted under these rules is gone from the backups 14 days later. If the service is ever restored from a backup, anything deleted since that backup is deleted again before the service reopens.",
            },
          ],
        },
        {
          kind: "p",
          text: "You can ask us to delete your enquiry sooner. We will do that unless we still need it for a live booking or to meet a legal obligation, and if we cannot delete something we will tell you why.",
        },
        {
          kind: "links",
          items: [
            { label: "Allergy notes you asked us to remember", text: "See or remove them (sign in first)", href: REMEMBERED_NOTES_PATH, external: false },
          ],
        },
      ],
    },
    {
      id: "security",
      heading: "How we protect it",
      blocks: [
        {
          kind: "list",
          items: [
            "Everything you send travels over an encrypted connection (HTTPS).",
            "Enquiry records are visible only to signed-in members of the venue's team who work its enquiries, to a client who made the enquiry from their own account, and to the people at Venviewer who run the service. They are not public, and they are not reachable without an account.",
            // The numbers are the route's own (ENQUIRY_LIMITS in the API's
            // services/enquiry-limits.ts); this page's tests hold them to it.
            "The public enquiry form is rate-limited to ten enquiries an hour from one sender and sixty an hour from one internet address, which limits both abuse and bulk harvesting.",
            "Database access is restricted to the application itself and to the people who maintain it.",
            "No system is perfectly secure. If we become aware of a breach of your personal information that is likely to put you at risk, we will tell you, and we will report it to the Information Commissioner's Office where the law requires.",
          ],
        },
      ],
    },
    {
      id: "your-rights",
      heading: "Your rights",
      blocks: [
        {
          kind: "p",
          text: "UK GDPR gives you the following rights over the information we hold about you. They are free to exercise.",
        },
        {
          kind: "defs",
          items: [
            {
              term: "Access",
              detail:
                "Ask for a copy of the personal information we hold about you, and for an explanation of what we do with it.",
            },
            {
              term: "Rectification",
              detail:
                "Ask us to correct anything inaccurate, or to complete anything incomplete — a mistyped date, a wrong phone number.",
            },
            {
              term: "Erasure",
              detail:
                "Ask us to delete your information. This applies where we no longer need it, or where you object and we have no overriding reason to keep it.",
            },
            {
              term: "Restriction",
              detail:
                "Ask us to stop using your information while a question about its accuracy, or about our right to hold it, is being resolved.",
            },
            {
              term: "Portability",
              detail:
                "Ask for the information you gave us in a structured, commonly used, machine-readable format, or ask us to send it to someone else.",
            },
            {
              term: "Objection",
              detail:
                "Object to our using your information where we rely on legitimate interests. If you object, we stop unless we can show compelling grounds that override your interests.",
            },
            {
              term: "Withdrawing consent",
              detail:
                `If you ticked "${REMEMBER_QUESTION}" beside an allergy note, you can take that back at any time: remove the note on your remembered notes page, or untick the box and save. The copy kept with your account is removed at once, and that does not undo anything done before. Nothing else on this site waits for a tick, so there is nothing else to withdraw.`,
            },
          ],
        },
        {
          kind: "p",
          text: "To exercise any of these, contact the events team using the details at the end of this policy and say what you want. We will reply within one month. If your request is complex, or you have made several, we may take up to two further months — we will tell you within the first month if that happens, and why. We may ask you to confirm your identity before we release information, so that we do not hand your details to somebody else.",
        },
      ],
    },
    {
      id: "complaints",
      heading: "Complaints",
      blocks: [
        {
          kind: "p",
          text: "If you are unhappy with how we have handled your information, please tell us first. We would rather put it right ourselves.",
        },
        {
          kind: "p",
          text: "You also have the right to complain to the Information Commissioner's Office (the ICO), the UK's data protection regulator. You can do that whether or not you have raised it with us.",
        },
        {
          kind: "links",
          items: [
            { label: "ICO website", text: "ico.org.uk", href: "https://ico.org.uk", external: true },
            { label: "ICO helpline", text: "0303 123 1113", href: "tel:03031231113", external: false },
          ],
        },
      ],
    },
    {
      id: "children",
      heading: "Children",
      blocks: [
        {
          kind: "p",
          text: "This service is not directed at children. The enquiry form is intended for adults arranging an event. If you believe a child has sent us personal information through this site, contact us and we will delete it.",
        },
      ],
    },
    {
      id: "changes",
      heading: "Changes to this policy",
      blocks: [
        {
          kind: "p",
          text: `The version in force is the one on this page, dated ${PRIVACY_UPDATED.text}. If we change it, that date changes with it, and where a change directly affects people who have already sent us an enquiry we will tell them.`,
        },
      ],
    },
    {
      id: "contact",
      heading: "Contact us",
      blocks: [
        {
          kind: "p",
          text: "For anything in this policy — a request, a question, or a complaint — contact the events team:",
        },
        { kind: "links", items: CONTACT_LINKS },
        { kind: "defs", items: POSTAL_ADDRESS_DEFS },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Terms of Service
// ---------------------------------------------------------------------------

const TERMS: LegalDocument = {
  title: "Terms of Service",
  standfirst:
    "The terms on which you may use this site and the planning tools on it — what the service is, what it is not, and what happens when you send an enquiry.",
  updated: TERMS_UPDATED,
  sections: [
    {
      id: "these-terms",
      heading: "These terms",
      blocks: [
        {
          kind: "p",
          text: `These terms are between you and ${VENUE_NAME}, which operates this site with the Venviewer planning platform. By using the site you accept them. If you do not accept them, please do not use the site.`,
        },
        {
          kind: "p",
          text: "If you are a consumer, nothing in these terms takes away rights the law gives you.",
        },
      ],
    },
    {
      id: "what-this-is",
      heading: "What this service is",
      blocks: [
        {
          kind: "p",
          text: "This site lets you look at the rooms of the Trades House, arrange furniture within a plan of them, and send an enquiry to the events team. It is a planning and visualisation aid, and it should be treated as one.",
        },
        {
          kind: "list",
          items: [
            "The 3D views are a representation of the building, built from photography and capture of the rooms. They are close, not exact, and they are not measured drawings.",
            "A layout you build shows one way a room could be arranged. It is not a safety, fire or licensing document, and it is not a statement of what the venue will agree to on the day.",
            "Figures the tool produces — guest counts, spacing, circulation — come from its planning model, not from an inspection of the room as it will be set on the day of your event.",
          ],
        },
      ],
    },
    {
      id: "not-a-booking",
      heading: "An enquiry is not a booking",
      blocks: [
        {
          kind: "p",
          text: "Sending an enquiry does not reserve a date, hold a room, or create any right to either. It is a request for a conversation, and nothing more.",
        },
        {
          kind: "p",
          text: "A booking exists only when the Trades House confirms it to you in writing, under its own hire terms. Until that happens nothing is kept for you: the venue may give the date to somebody else, however far your plan has progressed on this site, and it may already be taken or closed when you ask. There is one exception: if the events team has told you in writing that it is holding the date for you, it is held until the day it gave you. If it gave no day, it is held until the team writes to you that it no longer is.",
        },
        {
          kind: "p",
          text: "The events team may not be able to accommodate what you have planned. Rooms, dates, layouts, catering and any other service are all subject to confirmation by the venue.",
        },
      ],
    },
    {
      id: "capacities-and-rates",
      heading: "Capacities, dimensions and rates",
      blocks: [
        {
          kind: "p",
          text: "The room capacities and rates shown on this site are the venue's own published figures. So are the room dimensions, except the Grand Hall's, which were measured from a laser scan of the hall.",
        },
        {
          kind: "p",
          text: "They are shown for guidance and are subject to confirmation. How many people a room will actually hold on a given day depends on the layout, on what your event needs, and on the venue's own operating rules. A number the planner shows you is a planning figure, not a permission.",
        },
        {
          kind: "p",
          text: "Rates can change, and a figure shown here does not include anything it does not say it includes. A price becomes fixed only in a written quotation or contract issued by the venue.",
        },
      ],
    },
    {
      id: "acceptable-use",
      heading: "Acceptable use",
      blocks: [
        { kind: "p", text: "When you use this site, please do not:" },
        {
          kind: "list",
          items: [
            "Submit anything unlawful, abusive, discriminatory, or deliberately false.",
            "Impersonate anyone, or send an enquiry using another person's contact details without their permission.",
            "Use automated tools to submit enquiries, to harvest content from the site, or to work around the limits on the enquiry form.",
            "Try to reach plans, accounts or records that are not yours, or probe or test the security of the service without our written permission.",
            "Copy, redistribute or republish the venue's photography or the 3D capture of its rooms, or use either to build a derivative model or dataset, without written permission.",
          ],
        },
        {
          kind: "p",
          text: "We may suspend access, remove content, or decline to act on enquiries where these rules are broken.",
        },
      ],
    },
    {
      id: "what-you-send",
      heading: "What you send us",
      blocks: [
        {
          kind: "p",
          text: "You keep ownership of what you send. You give the Trades House permission to store and use your enquiry, your layout and your message for the purpose of answering you and, if the event goes ahead, arranging it. How that information is handled is set out in the Privacy Policy.",
        },
        {
          kind: "p",
          text: "You confirm that you are entitled to send us what you send, and that it does not infringe anyone else's rights.",
        },
      ],
    },
    {
      id: "intellectual-property",
      heading: "Intellectual property",
      blocks: [
        {
          kind: "p",
          text: "The photography of the building, the 3D capture of its rooms, the venue's name and arms, and the text on this site belong to the Trades House of Glasgow or to those it licenses them from. The planning platform, its software and its design belong to Venviewer.",
        },
        {
          kind: "p",
          text: "You may view them, and use the planner to plan an event at the venue. Any other use — copying, redistribution, commercial reuse, or use as training material for a model or a dataset — needs written permission first.",
        },
        {
          kind: "p",
          text: "The city drawn round the Grand Hall in the planner, and the rooftop heights used to work out when the sun reaches its windows, are made from the Scottish Government's open LiDAR survey. Contains LiDAR data: Crown copyright Scottish Government and Fugro (2020), OGL v3.0. That data is published under the Open Government Licence v3.0, and its reuse is governed by that licence, not by these terms.",
        },
        {
          kind: "p",
          text: "The street lamps drawn round the hall at night stand where Glasgow City Council's open street lighting data places them. Contains public sector information licensed under the Open Government Licence v3.0. Street lighting: Glasgow City Council. Contains OS data © Crown copyright and database right 2026.",
        },
        {
          kind: "links",
          items: [
            {
              label: "Licence",
              text: "Open Government Licence v3.0",
              href: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
              external: true,
            },
          ],
        },
      ],
    },
    {
      id: "availability",
      heading: "Availability",
      blocks: [
        {
          kind: "p",
          text: "The site is provided as it is and as available. We do not promise that it will be uninterrupted or free of faults, and we may change, suspend or withdraw any part of it. Devices differ: parts of the 3D experience need hardware graphics support and will not run everywhere.",
        },
      ],
    },
    {
      id: "liability",
      heading: "Liability",
      blocks: [
        {
          kind: "p",
          text: "Nothing in these terms limits liability for death or personal injury caused by negligence, for fraud or fraudulent misrepresentation, or for anything else that cannot lawfully be limited.",
        },
        {
          kind: "p",
          text: "Subject to that, neither the Trades House nor Venviewer is liable for loss that follows from relying on the planning output of this site — for example a layout that turns out not to suit the room on the day, a capacity figure the events team revises, or a date that is no longer available. The planner is a guide; decisions about your event should be confirmed with the events team.",
        },
        {
          kind: "p",
          text: "We are not liable for indirect or consequential loss, or for loss of profit, revenue, or opportunity.",
        },
        {
          kind: "p",
          text: "If your event is booked, the venue's own hire contract governs that booking, and where it conflicts with these terms in relation to the booking, the hire contract prevails.",
        },
      ],
    },
    {
      id: "changes-to-terms",
      heading: "Changes to these terms",
      blocks: [
        {
          kind: "p",
          text: `We may change these terms. The version in force is the one on this page, dated ${TERMS_UPDATED.text}. Continuing to use the site after a change means you accept the version then published.`,
        },
      ],
    },
    {
      id: "governing-law",
      heading: "Governing law",
      blocks: [
        {
          kind: "p",
          text: "These terms, and any dispute or claim arising from them or from your use of this site, are governed by the law of Scotland. The Scottish courts have jurisdiction.",
        },
      ],
    },
    {
      id: "contact",
      heading: "Contact",
      blocks: [
        { kind: "p", text: "Questions about these terms go to the events team:" },
        { kind: "links", items: CONTACT_LINKS },
        { kind: "defs", items: POSTAL_ADDRESS_DEFS },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Accessibility Statement
//
// Honest by construction: it lists the problems we know of, and it makes NO
// conformance claim, because no third-party audit has been done.
// ---------------------------------------------------------------------------

const ACCESSIBILITY: LegalDocument = {
  title: "Accessibility Statement",
  standfirst:
    "What we have done to make this site usable, what we know is still wrong with it, and how to reach a person if something here blocks you.",
  updated: ACCESSIBILITY_UPDATED,
  sections: [
    {
      id: "scope",
      heading: "What this statement covers",
      blocks: [
        {
          kind: "p",
          text: `This statement covers the public pages of the Trades House of Glasgow's Venviewer site: the room pages, the enquiry form, the virtual walkthrough and the planning tools reached from them. It was written on ${FIRST_WRITTEN} by the team that builds the site, and it reflects our own testing.`,
        },
      ],
    },
    {
      id: "standard",
      heading: "The standard we work to, and what we do not claim",
      blocks: [
        {
          kind: "p",
          text: "We aim to meet the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA. That is the target we design and build against.",
        },
        {
          kind: "p",
          text: "No third-party accessibility audit of this site has been carried out, and we have not completed a full assessment against WCAG 2.2 AA ourselves. We therefore make no claim that the site conforms to that standard. We would rather say that plainly than publish a conformance claim we cannot evidence — and there are known failures, listed below.",
        },
      ],
    },
    {
      id: "what-has-been-done",
      heading: "What has been done",
      blocks: [
        {
          kind: "list",
          items: [
            "Most of the site can be operated with a keyboard, and a skip link takes you straight to the main content of a page. Adding furniture to a room plan is the exception (see Known problems).",
            "Headings and landmarks are used in order, so that a screen reader can navigate the structure of a page rather than reading it as one block.",
            "Images that carry meaning have text alternatives; images that are purely decorative are hidden from assistive technology.",
            // The control is on /fresh alone (pages/fresh/FreshPage.tsx).
            "The page \"About the venue\", linked at the foot of the home page, has a light theme and a dark theme. It follows the setting your device already uses, and you can choose either one there. The privacy policy, the terms and this statement follow your choice, or your device's setting where you have made none. The home page and the other pages look the same whichever you use.",
            "Motion is functional rather than decorative, and animated reveals are switched off entirely when your device asks for reduced motion.",
            "Pages are laid out to work at phone widths, and text can be enlarged with your browser's own zoom.",
            "Room dimensions, capacities, prices and contact details are given as text on the page, not only inside the 3D view.",
          ],
        },
      ],
    },
    {
      id: "known-problems",
      heading: "Known problems",
      blocks: [
        {
          kind: "p",
          text: "These are the accessibility problems we currently know about. Listing them is not an excuse for them.",
        },
        {
          kind: "defs",
          items: [
            {
              term: "The 3D walkthrough and the planner",
              detail:
                "These are visual by nature. There is no equivalent non-visual experience of the 3D view itself, and the planner's drag-and-drop arrangement has not been tested with assistive technology. A piece of furniture can be chosen with a keyboard, but it can be put into the room only with a mouse, a pen or a finger. Drawing on the floor and measuring need one of these too. Tables and chairs, or rows of chairs, for a number of guests can be laid out in an empty room with a keyboard, with \"Lay out\". Everything those views convey — room sizes, capacities, layouts, photographs and prices — is available as text and photography elsewhere on the site, and the events team will talk any of it through with you.",
            },
            // lib/planner-keymap.ts binds bare letters (A, F, M, D, V, Q, E, R)
            // and nothing turns them off.
            {
              term: "Single-key shortcuts in the planner",
              detail:
                "With a keyboard, the planner acts on single letter keys pressed on their own, such as V to select and A to open the furniture list. There is no way to turn these shortcuts off, which fails WCAG success criterion 2.1.4, Character Key Shortcuts. That can get in the way of people who use speech input, or who press keys by accident.",
            },
            {
              term: "Untested areas",
              detail:
                "We have not tested the site with people who use screen readers, magnifiers or voice control, and we have not checked every page against every assistive technology. Where we have not tested, we do not claim.",
            },
          ],
        },
      ],
    },
    {
      id: "if-something-blocks-you",
      heading: "If something on this site blocks you",
      blocks: [
        {
          kind: "p",
          text: "Tell us, and we will help you directly. You should not have to fight the website: the events team can give you room dimensions, capacities, photographs, prices and availability by phone or by email, and can arrange for you to see the rooms in person.",
        },
        {
          kind: "p",
          text: "We aim to reply within five working days. If we cannot fix the underlying problem quickly, we will tell you what we are doing about it and give you the information another way in the meantime.",
        },
        { kind: "links", items: CONTACT_LINKS },
      ],
    },
    {
      id: "how-we-test",
      heading: "How we test",
      blocks: [
        {
          kind: "p",
          text: "The site is checked by the team that builds it: keyboard navigation, heading structure, text alternatives, contrast measured against the WCAG formula, reduced-motion behaviour, and layout at phone widths. Some of those checks — heading structure and the skip link among them — run automatically with our test suite on every change. This is our own testing, not an independent assessment.",
        },
      ],
    },
    {
      id: "not-satisfied",
      heading: "If you are not satisfied with our response",
      blocks: [
        {
          kind: "p",
          text: "Come back to us first, and say so plainly — a second look by a person is usually faster than anything else. If you remain unhappy, the Equality Advisory and Support Service gives free, independent advice on disability discrimination in England, Scotland and Wales.",
        },
        {
          kind: "links",
          items: [
            {
              label: "Equality Advisory and Support Service",
              text: "equalityadvisoryservice.com",
              href: "https://www.equalityadvisoryservice.com",
              external: true,
            },
          ],
        },
      ],
    },
    {
      id: "contact",
      heading: "Contact",
      blocks: [
        { kind: "p", text: "Accessibility questions and problems go to the events team:" },
        { kind: "links", items: CONTACT_LINKS },
        { kind: "defs", items: POSTAL_ADDRESS_DEFS },
      ],
    },
  ],
};

const DOCUMENTS: Readonly<Record<LegalPageProps["type"], LegalDocument>> = {
  accessibility: ACCESSIBILITY,
  privacy: PRIVACY,
  terms: TERMS,
};

interface SiblingLink {
  readonly href: string;
  readonly label: string;
}

/** Sibling documents, so each page is one click from the other two. */
const SIBLINGS: Readonly<Record<LegalPageProps["type"], SiblingLink>> = {
  accessibility: { href: "/accessibility", label: "Accessibility Statement" },
  privacy: { href: "/privacy", label: "Privacy Policy" },
  terms: { href: "/terms", label: "Terms of Service" },
};

const SIBLING_ORDER: readonly LegalPageProps["type"][] = ["privacy", "terms", "accessibility"];

// ---------------------------------------------------------------------------
// Theme — these pages carry no toggle of their own, but they honour the choice
// made on "About the venue" (/fresh), so a reader who chose dark there is not
// handed a sheet of white paper here. Read once at render: the preference can
// only change on a page that owns the control.
// ---------------------------------------------------------------------------

const THEME_KEY = "fresh-theme.v1";

function storedTheme(): "dark" | "light" | undefined {
  try {
    const raw = window.localStorage.getItem(THEME_KEY);
    return raw === "light" || raw === "dark" ? raw : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** The switch's status line for each state of the choice. */
const MEASUREMENT_CHOICE_STATUS: Readonly<Record<MeasurementChoiceState, string>> = {
  "browser-asks": "Your browser asks sites not to measure you, so your visits are not measured.",
  measured: "Your visits may be measured, as described above.",
  declined: "Your visits in this browser are not measured.",
  "declined-this-tab": "This browser would not let us keep your choice, so it holds only in this tab, until you close it.",
  "declined-this-page": "This browser would not let us keep your choice, so it holds only until you leave this page.",
  "storage-refused": "This browser blocks our site's storage, so your visits in this browser are never measured.",
};

/** The switch's id, which the sentences that send a visitor to it link to,
 *  and its status line's (#355's review, WZ9, 18 November 2026). */
const MEASUREMENT_SWITCH_ID = "dont-measure-my-visits";
const MEASUREMENT_STATUS_ID = "dont-measure-my-visits-status";

/** How the documents name the switch. */
const MEASUREMENT_SWITCH_NAME = "\"Don't measure my visits\" switch";

/** "Don't measure my visits" (observability/measurement-choice.ts). It shows
 *  the choice as it stands, read from the choice itself: on a return to this
 *  page, and when another tab of this browser changes it. */
function MeasurementChoice(): ReactElement {
  const state = useSyncExternalStore(subscribeMeasurementChoice, measurementChoiceState);
  const declined = state !== "measured";
  // Where the browser asks sites not to measure, or refuses its storage, the
  // visitor is not measured whatever they press, so the switch says it is
  // unavailable and why, the status line being its description: a press that
  // changed nothing said nothing to a screen reader. Nor does a press then
  // touch the choice kept from before, which holds again once the browser no
  // longer asks.
  const unavailable = state === "browser-asks" || state === "storage-refused";
  const toggle = (): void => {
    if (!unavailable) setMeasurementDeclined(!declined);
  };
  return (
    <p className="lg-p lg-choice">
      <button
        type="button"
        id={MEASUREMENT_SWITCH_ID}
        className="lg-choice-button"
        aria-pressed={declined}
        aria-disabled={unavailable ? true : undefined}
        aria-describedby={unavailable ? MEASUREMENT_STATUS_ID : undefined}
        onClick={toggle}
      >
        {"Don't measure my visits"}
      </button>
      <span id={MEASUREMENT_STATUS_ID} className="lg-choice-state" role="status">{MEASUREMENT_CHOICE_STATUS[state]}</span>
    </p>
  );
}

/** A document's text, where each mention of the switch links to it: the
 *  sentences that say to use it take the visitor there, and following the
 *  link focuses it. Only the privacy policy names it, and shows it. */
function LegalText({ text }: { readonly text: string }): ReactElement {
  const [first, ...rest] = text.split(MEASUREMENT_SWITCH_NAME);
  return (
    <>
      {first}
      {rest.map((after, index) => (
        <Fragment key={index}>
          <a href={`#${MEASUREMENT_SWITCH_ID}`}>{MEASUREMENT_SWITCH_NAME}</a>
          {after}
        </Fragment>
      ))}
    </>
  );
}

function LegalBlockView({ block }: { readonly block: LegalBlock }): ReactElement {
  switch (block.kind) {
    case "measurement-choice":
      return <MeasurementChoice />;
    case "p":
      return <p className="lg-p"><LegalText text={block.text} /></p>;
    case "list":
      return (
        <ul className="lg-list">
          {block.items.map((item) => (
            <li key={item}><LegalText text={item} /></li>
          ))}
        </ul>
      );
    case "defs":
      return (
        <dl className="lg-defs">
          {block.items.map((item) => (
            <div className="lg-def" key={item.term}>
              <dt>{item.term}</dt>
              <dd><LegalText text={item.detail} /></dd>
              {item.more !== undefined && <dd><LegalText text={item.more} /></dd>}
            </div>
          ))}
        </dl>
      );
    case "links":
      return (
        <ul className="lg-links">
          {block.items.map((item) => (
            <li key={item.href}>
              <span className="lg-link-label">{item.label}</span>
              {item.external ? (
                <a href={item.href} target="_blank" rel="noreferrer noopener">
                  {item.text}
                </a>
              ) : item.href.startsWith("/") ? (
                <Link to={item.href}>{item.text}</Link>
              ) : (
                <a href={item.href}>{item.text}</a>
              )}
            </li>
          ))}
        </ul>
      );
  }
}

export function LegalPage({ type }: LegalPageProps): ReactElement {
  const doc = DOCUMENTS[type];
  // The same title the crawler-readable copy of index.html carries for this
  // address (lib/route-documents.ts), kept when moving here inside the app.
  const title = ROUTE_DOCUMENTS.find((entry) => entry.name === type)?.title ?? doc.title;
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => { document.title = previous; };
  }, [title]);
  const theme = storedTheme();
  const others = SIBLING_ORDER.filter((key) => key !== type);

  return (
    <div className="lg-root" {...(theme === undefined ? {} : { "data-theme": theme })}>
      <a className="lg-skip" href="#lg-main">
        Skip to the document
      </a>

      <header className="lg-header">
        <Link className="lg-home" to="/">
          <span className="lg-home-arrow" aria-hidden="true">
            &larr;
          </span>
          {VENUE_NAME}
        </Link>
      </header>

      <main className="lg-main" id="lg-main">
        <article className="lg-doc">
          <h1 className="lg-title">{doc.title}</h1>
          <p className="lg-standfirst">{doc.standfirst}</p>
          <p className="lg-updated">
            <span className="lg-updated-label">Last updated</span>
            <time dateTime={doc.updated.iso}>{doc.updated.text}</time>
          </p>

          <nav className="lg-toc" aria-labelledby="lg-toc-heading">
            <h2 className="lg-toc-heading" id="lg-toc-heading">
              Contents
            </h2>
            <ol className="lg-toc-list">
              {doc.sections.map((section) => (
                <li key={section.id}>
                  <a href={`#${section.id}`}>{section.heading}</a>
                </li>
              ))}
            </ol>
          </nav>

          {doc.sections.map((section) => (
            <section
              className="lg-section"
              key={section.id}
              id={section.id}
              aria-labelledby={`${section.id}-heading`}
            >
              <h2 className="lg-heading" id={`${section.id}-heading`}>
                {section.heading}
              </h2>
              {section.blocks.map((block, index) => (
                <LegalBlockView block={block} key={`${section.id}-${String(index)}`} />
              ))}
            </section>
          ))}
        </article>
      </main>

      <footer className="lg-footer">
        <p className="lg-footer-note">
          {VENUE_NAME}, {VENUE_ADDRESS}
        </p>
        <ul className="lg-footer-links">
          <li>
            <Link to="/">Home</Link>
          </li>
          {others.map((key) => (
            <li key={key}>
              <Link to={SIBLINGS[key].href}>{SIBLINGS[key].label}</Link>
            </li>
          ))}
        </ul>
      </footer>
    </div>
  );
}
