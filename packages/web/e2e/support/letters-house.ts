import type { Page, Route } from "@playwright/test";
import {
  SendEnquiryReplySchema,
  type AnsweredSinceRefusal, type CalendarBookingEntry, type CalendarResponse, type DecisionEmail, type EnquiryReplies, type EnquiryReply,
  type RepliesSeen, type ReplyKeyReused, type SendEnquiryReply, type SentEmail, type SentEnquiryReply,
} from "@omnitwin/types";
import type { Enquiry } from "../../src/api/enquiries.js";

// ---------------------------------------------------------------------------
// The venue in memory, for the browser stories of a reply sent from the
// Enquiries desk (T-1025): two enquiries, the Diary of their days, the letters
// it has kept and the emails that have gone.
//
// It keeps the promises that the page counts on: a press sent twice under one
// key is one letter and one email, other words under that key are refused, and
// a letter written before somebody answered is held back until its writer has
// been told. Every letter is read by the same schema as the real API's. That
// the real one keeps those promises is its own suites' proof; what is proved
// here is what the page sends, and what it says.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const VENUE_ID = uuid(8301);
const VENUE_NAME = "Trades Hall Glasgow";
const HALL = { id: uuid(8302), name: "Grand Hall", slug: "grand-hall", sortOrder: 0 } as const;
const SALOON = { id: uuid(8303), name: "Saloon", slug: "saloon", sortOrder: 1 } as const;

interface Writer { readonly id: string; readonly name: string }
/** Elaine is at the desk; Isla is a colleague at another. */
export const ELAINE: Writer = { id: uuid(8391), name: "Elaine MacGregor" };
export const ISLA: Writer = { id: uuid(8392), name: "Isla Munro" };

/** Three in the afternoon in Glasgow. */
export const NOW = "2026-09-24T14:00:00.000Z";

export const FIONA: Enquiry = {
  id: uuid(8310), venueId: VENUE_ID, spaceId: HALL.id, configurationId: null, userId: null, guestEmail: "fiona@example.test", guestPhone: "07700 900123",
  guestName: "Fiona Baird", state: "submitted", name: "Fiona Baird", email: "fiona@example.test", preferredDate: "2027-05-14", eventType: "wedding",
  estimatedGuests: 120, message: "We would love the big room, with a ceilidh after dinner. Is there a place for a band of five to set up?",
  source: "website", roomChosen: true, firstResponseAt: null, firstResponseBy: null, firstResponseChannel: null,
  createdAt: "2026-09-24T08:00:00.000Z", updatedAt: "2026-09-24T08:00:00.000Z",
};
export const HAMISH: Enquiry = {
  ...FIONA, id: uuid(8311), guestEmail: "hamish@example.test", guestPhone: null, guestName: "Hamish Orr", name: "Hamish Orr", email: "hamish@example.test",
  preferredDate: "2027-05-15", eventType: "dinner", estimatedGuests: 80, message: null,
  createdAt: "2026-09-24T07:00:00.000Z", updatedAt: "2026-09-24T07:00:00.000Z",
};

/** The letter that Fiona's enquiry opens with while the Grand Hall is free. */
export const FIONAS_LETTER = [
  "Dear Fiona,",
  "Thank you for your enquiry about a wedding at Trades Hall Glasgow on Friday 14 May 2027, for 120 guests in the Grand Hall.",
  "As I write, the Grand Hall is free that day. I have not held it for you: tell me if you would like me to.",
  "Would you like to come and see the Grand Hall? If so, tell me a day that would suit you.",
  "Kind regards,",
  "Elaine MacGregor\nTrades Hall Glasgow",
].join("\n\n");

/** What an email service says of a message: it takes it, takes no more for now, or never answers. */
export type EmailService = "takes" | "busy" | "never answers";
/** What the page asks for, where a story makes it wait or fail. */
export type Asked = "letters" | "diary" | "press" | "decision email";

interface KeptLetter { readonly clientKey: string; readonly reply: EnquiryReply }
interface Answer { readonly status: number; readonly body: unknown }
const ok = (data: unknown, status = 200): Answer => ({ status, body: { data } });

const EMAIL: Readonly<Record<Exclude<EmailService, "takes">, SentEmail>> = {
  busy: { state: "not_sent", sentAt: null, why: "service_busy", canSendAgain: true },
  "never answers": { state: "unknown", sentAt: null, why: null, canSendAgain: true },
};

export class LettersHouse {
  /** The venue's own time. */
  now = NOW;
  /** While true, nothing gets to the venue, as with no connection. */
  cut = false;
  /** The next press gets there, and the line drops before its answer: from then on nothing gets through. */
  dropsAtThePress = false;
  emailService: EmailService = "takes";
  sending: EnquiryReplies["sending"] = { refusal: null, to: FIONA.email, answersTo: "events@venue.test", testVenue: false };
  enquiries: readonly Enquiry[] = [FIONA, HAMISH];
  /** What became of the email that told a client of their decision, by enquiry. */
  readonly decisionEmails = new Map<string, SentEmail | null>();
  /** What answers with its own failure. */
  readonly fails = new Set<Asked>();

  /** The enquiries whose letters were asked for while nothing got through, in turn. */
  readonly unheard: string[] = [];
  /** Every letter that was pressed and got there, as it was sent. */
  readonly presses: SendEnquiryReply[] = [];
  /** Every email that a client was sent. */
  readonly emails: { readonly to: string; readonly subject: string; readonly body: string }[] = [];

  private readonly entries: CalendarBookingEntry[] = [];
  private readonly letters: KeptLetter[] = [];
  private readonly held = new Map<Asked, { readonly until: Promise<void>; readonly open: () => void }>();
  private made = 9000;

  private newId(): string {
    this.made += 1;
    return uuid(this.made);
  }

  /** What is asked for from now on waits for its answer, until it is let go. */
  hold(what: Asked): void {
    let open: () => void = () => undefined;
    const until = new Promise<void>((resolve) => { open = resolve; });
    this.held.set(what, { until, open });
  }

  letGo(what: Asked): void {
    this.held.get(what)?.open();
    this.held.delete(what);
  }

  /** Somebody at another desk confirms a booking in the Grand Hall for all of a day. */
  books(day: string): void {
    this.entries.push({
      entryType: "booking", id: this.newId(), spaceId: HALL.id, kind: "ink", status: "active", state: "ink", title: "Law Society dinner", eventType: "dinner",
      startsAt: `${day}T08:00:00.000Z`, endsAt: `${day}T22:00:00.000Z`, rank: null, jointFlag: false, decisionAt: null, ownerUserId: null,
      nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
    });
  }

  /** Somebody at another desk answers an enquiry, and the email goes. */
  answers(who: Writer, enquiry: Enquiry): void {
    this.keep(who, enquiry, { clientKey: this.newId(), subject: "Your enquiry", body: "Dear Fiona,\n\nThe Grand Hall is yours to see any afternoon.", seen: this.seen(enquiry) });
  }

  private of(enquiry: Enquiry): readonly EnquiryReply[] {
    return this.letters.map(({ reply }) => reply).filter(({ enquiryId }) => enquiryId === enquiry.id);
  }

  private first(enquiry: Enquiry): SentEnquiryReply["firstResponse"] {
    const reply = this.of(enquiry).find(({ email }) => email.state === "sent");
    const at = reply?.email.sentAt ?? null;
    return reply === undefined || at === null ? null : { at, byUserId: reply.sentBy?.id ?? null, channel: "email", recordedAt: at };
  }

  private seen(enquiry: Enquiry): RepliesSeen {
    return {
      replyIds: this.of(enquiry).filter(({ email }) => email.state !== "not_sent").map(({ id }) => id), firstResponseAt: this.first(enquiry)?.at ?? null, proposalSentAt: null,
      status: enquiry.state === "approved" ? "approved" : enquiry.state === "rejected" ? "rejected" : "submitted",
    };
  }

  /** The enquiry as the desk's lists give it. */
  private row(enquiry: Enquiry): Enquiry {
    const first = this.first(enquiry);
    return first === null ? enquiry
      : { ...enquiry, firstResponseAt: first.at, firstResponseBy: first.byUserId, firstResponseChannel: first.channel, updatedAt: first.at };
  }

  private toldOfTheEmail(): SentEmail {
    return this.emailService === "takes" ? { state: "sent", sentAt: this.now, why: null, canSendAgain: false } : EMAIL[this.emailService];
  }

  /** Keeps a letter, or what is now known of the email of one it has, and sends it where the service takes it. */
  private keep(who: Writer, enquiry: Enquiry, letter: SendEnquiryReply): EnquiryReply {
    const at = this.letters.findIndex(({ clientKey }) => clientKey === letter.clientKey);
    const to = enquiry.email ?? "";
    const email = this.toldOfTheEmail();
    const reply: EnquiryReply = {
      id: this.letters[at]?.reply.id ?? this.newId(), enquiryId: enquiry.id, sentBy: { id: who.id, name: who.name }, to, subject: letter.subject, body: letter.body,
      writtenAt: this.letters[at]?.reply.writtenAt ?? this.now, email,
    };
    if (at < 0) this.letters.push({ clientKey: letter.clientKey, reply });
    else this.letters[at] = { clientKey: letter.clientKey, reply };
    if (email.state === "sent") this.emails.push({ to, subject: letter.subject, body: letter.body });
    return reply;
  }

  private pressed(enquiry: Enquiry, body: unknown): Answer {
    const read = SendEnquiryReplySchema.safeParse(body);
    if (!read.success) return { status: 400, body: { error: "That letter could not be read.", code: "VALIDATION_ERROR" } };
    const letter = read.data;
    this.presses.push(letter);
    const own = this.letters.find(({ clientKey }) => clientKey === letter.clientKey)?.reply;
    const told = (reply: EnquiryReply, replay: boolean): Answer => {
      const sent: SentEnquiryReply = { reply, replay, firstResponse: this.first(enquiry), seen: this.seen(enquiry) };
      return ok(sent, replay ? 200 : 201);
    };
    if (own !== undefined && (own.subject !== letter.subject || own.body !== letter.body)) {
      const refusal: ReplyKeyReused = { error: "This letter was already sent with other words, so these have not gone.", code: "IDEMPOTENCY_KEY_REUSED", reply: own };
      return { status: 409, body: refusal };
    }
    if (own?.email.state === "sent") return told(own, true);
    const since = this.of(enquiry).filter(({ id, email }) => id !== own?.id && email.state !== "not_sent" && !letter.seen.replyIds.includes(id)).at(-1);
    if (since !== undefined) {
      const mayHaveGone = own?.email.state === "unknown";
      const refusal: AnsweredSinceRefusal = {
        error: "They have been sent a reply since you opened this.", code: "ENQUIRY_ANSWERED_SINCE", mayHaveGone, seen: this.seen(enquiry),
        since: { what: since.email.state === "sent" ? "replied" : "written", at: since.email.sentAt ?? since.writtenAt, byName: since.sentBy?.name ?? null, channel: "email" },
      };
      return { status: 409, body: refusal };
    }
    return told(this.keep(ELAINE, enquiry, letter), own !== undefined);
  }

  private day(url: URL): CalendarResponse {
    const [from, to] = [url.searchParams.get("from") ?? "", url.searchParams.get("to") ?? ""];
    return {
      venueId: VENUE_ID, range: { from, to }, rooms: [HALL, SALOON],
      entries: this.entries.filter((entry) => Date.parse(entry.startsAt) < Date.parse(to) && Date.parse(entry.endsAt) > Date.parse(from)),
      conflicts: { conflicts: [], checks: {
        inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Every gap is covered." },
      } },
    };
  }

  /** What is asked for, where a story can make it wait or fail. */
  private static asked(method: string, pathname: string): Asked | null {
    if (pathname === "/calendar") return "diary";
    if (pathname.endsWith("/replies")) return method === "POST" ? "press" : "letters";
    return pathname.endsWith("/decision-email") ? "decision email" : null;
  }

  private answer(method: string, url: URL, body: () => unknown): Answer {
    const { pathname } = url;
    const [, id, part] = /^\/enquiries\/([^/]+)(?:\/([a-z-]+))?$/u.exec(pathname) ?? [];
    const enquiry = this.enquiries.find((each) => each.id === id);
    if (pathname === "/enquiries") {
      const rows = this.enquiries.map((each) => this.row(each));
      return { status: 200, body: { data: rows, meta: { total: rows.length, limit: 20, offset: 0, order: "created_desc" } } };
    }
    if (enquiry !== undefined && part === undefined) return ok(this.row(enquiry));
    if (enquiry !== undefined && part === "history") return ok([]);
    if (enquiry !== undefined && part === "replies") {
      if (method === "POST") return this.pressed(enquiry, body());
      const replies: EnquiryReplies = {
        enquiryId: enquiry.id, replies: [...this.of(enquiry)], seen: this.seen(enquiry),
        sending: { ...this.sending, to: this.sending.to === null ? null : enquiry.email },
      };
      return ok(replies);
    }
    if (enquiry !== undefined && part === "decision-email") {
      if (method === "POST") this.decisionEmails.set(enquiry.id, this.toldOfTheEmail());
      const decided = enquiry.state === "approved" || enquiry.state === "rejected";
      // A letter that went tells them too.
      const letter = this.of(enquiry).find(({ email }) => email.state === "sent");
      const told: DecisionEmail = {
        enquiryId: enquiry.id, decision: decided ? (enquiry.state === "approved" ? "approved" : "rejected") : null, email: this.decisionEmails.get(enquiry.id) ?? null,
        toldSince: !decided || letter === undefined ? null : { at: letter.email.sentAt ?? letter.writtenAt, channel: "email", by: letter.sentBy },
      };
      return ok(told);
    }
    if (pathname === "/calendar") return ok(this.day(url));
    if (pathname === `/venues/${VENUE_ID}` || pathname === "/venues") {
      const space = ({ id: spaceId, name, slug, sortOrder }: typeof HALL | typeof SALOON): Record<string, unknown> =>
        ({ id: spaceId, venueId: VENUE_ID, name, slug, sortOrder, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] });
      const venue = { id: VENUE_ID, name: VENUE_NAME, slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, spaces: [HALL, SALOON].map(space) };
      return ok(pathname === "/venues" ? [venue] : venue);
    }
    if (pathname === "/notifications/unread-count") return ok({ unread: 0 });
    if (pathname === "/bookings" || pathname.startsWith("/notifications")) return ok([]);
    return { status: 404, body: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } };
  }

  private async serveOne(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const what = LettersHouse.asked(request.method(), url.pathname);
    // One the page has given up on may be gone by the time it is answered.
    const gone = (): undefined => undefined;
    if (what !== null) await this.held.get(what)?.until;
    if (this.cut) {
      if (what === "letters") this.unheard.push(url.pathname.split("/").at(-2) ?? "");
      await route.abort("internetdisconnected").catch(gone);
      return;
    }
    if (what !== null && this.fails.has(what)) {
      await route.fulfill({ status: 500, json: { error: "Unavailable", code: "INTERNAL_ERROR" } }).catch(gone);
      return;
    }
    const { status, body } = this.answer(request.method(), url, () => request.postDataJSON() as unknown);
    if (what === "press" && this.dropsAtThePress) {
      this.dropsAtThePress = false;
      this.cut = true;
      await route.abort("connectionreset").catch(gone);
      return;
    }
    await route.fulfill({ status, json: body }).catch(gone);
  }

  /** Answers for the venue, with Elaine signed in, and stops the page's clock at the venue's. */
  async serve(page: Page): Promise<void> {
    await page.addInitScript(({ id, name, venueId }) => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
        value: { id, email: "elaine@venue.test", role: "sales", platformRole: "none", venueId, name }, writable: false,
      });
    }, { ...ELAINE, venueId: VENUE_ID });
    await page.route(`${API}/**`, (route) => this.serveOne(route));
    await page.clock.setFixedTime(new Date(this.now));
  }

  /** The venue's clock and the page's go on to a time. */
  async clockSays(page: Page, moment: string): Promise<void> {
    this.now = moment;
    await page.clock.setFixedTime(new Date(moment));
  }
}
