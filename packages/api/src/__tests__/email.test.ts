import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import Fastify from "fastify";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { apiLoggerOptions } from "../observability/health-redaction.js";
import { toPlainText } from "@react-email/render";
import type { EmailLogger } from "../services/email.js";
import {
  configApproved,
  configChangesRequested,
  configRejected,
  enquiryNobodyIsToldOf,
  newEnquiryNotification,
  enquiryApproved,
  enquiryRejected,
  formatCalendarDay,
} from "../services/email-templates.js";

// ---------------------------------------------------------------------------
// Email template tests
// ---------------------------------------------------------------------------

/** The words a reader sees: styles, tags and react-email's comment markers
 *  stripped (the hold-reminders precedent). */
function visibleText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gu, " ")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&nbsp;/gu, " ")
    .replace(/\s+/gu, " ");
}

describe("newEnquiryNotification", () => {
  const baseData = {
    roomName: "Grand Hall",
    source: "planner",
    eventType: "Wedding",
    contactName: "Jane Smith",
    contactEmail: "jane@example.com",
    contactPhone: "+441234567890",
    eventDate: "2026-06-15",
    guestCount: 120,
    message: "We'd love to host our reception here.",
    enquiryUrl: "http://localhost:5173/dashboard?view=enquiries&enquiry=6f1c2a4e-0000-4000-8000-000000000001",
    layoutSent: true,
  } as const;

  it("includes space name in subject", async () => {
    const { subject } = await newEnquiryNotification(baseData);
    expect(subject).toContain("Grand Hall");
  });

  it("includes event type in subject", async () => {
    const { subject } = await newEnquiryNotification(baseData);
    expect(subject).toContain("Wedding");
  });

  it("includes contact info in body", async () => {
    const { html } = await newEnquiryNotification(baseData);
    expect(html).toContain("jane@example.com");
    expect(html).toContain("Jane Smith");
    expect(html).toContain("+441234567890");
  });

  it("includes event details in body", async () => {
    const { html } = await newEnquiryNotification(baseData);
    expect(html).toContain("Monday 15 June 2026");
    // Never the stored ISO date.
    expect(html).not.toContain("2026-06-15");
    expect(html).toContain("120");
  });

  it("leaves the date out when there is none to say", async () => {
    // None was given; or one that is on no calendar.
    for (const eventDate of [null, "2026-02-31"]) {
      const text = visibleText((await newEnquiryNotification({ ...baseData, eventDate })).html);
      expect(text, String(eventDate)).toContain("Jane Smith");
      expect(text, String(eventDate)).not.toContain("Date");
      expect(text, String(eventDate)).not.toContain("2026-02-31");
    }
  });

  it("includes message in body", async () => {
    const { html } = await newEnquiryNotification(baseData);
    expect(html).toContain("reception here");
  });

  it("links the enquiry on the Enquiries desk, with its layout, behind the team's sign-in", async () => {
    const { html } = await newEnquiryNotification(baseData);
    expect(html).toContain('href="http://localhost:5173/dashboard?view=enquiries&amp;enquiry=6f1c2a4e-0000-4000-8000-000000000001"');
    expect(visibleText(html)).toContain("They sent their layout with it. It opens from the enquiry.");
    expect(visibleText(html)).toContain("Open the enquiry and layout");
    expect(visibleText(html)).toContain("Opens in Venviewer. Sign in if you are asked.");
  });

  it("offers the enquiry alone when no layout came with it", async () => {
    const { html } = await newEnquiryNotification({ ...baseData, source: "website", layoutSent: false });
    expect(visibleText(html)).toContain("Open the enquiry");
    expect(visibleText(html)).not.toContain("layout");
  });

  it("handles null event type gracefully", async () => {
    const { subject, html } = await newEnquiryNotification({ ...baseData, eventType: null });
    expect(subject).toBe("New enquiry for Grand Hall");
    expect(html).toContain("Grand Hall");
  });

  it("handles null message gracefully", async () => {
    const { html } = await newEnquiryNotification({ ...baseData, message: null });
    expect(html).not.toContain("reception here");
  });

  it("says no room was chosen, and where the enquiry came from, when the guest named none", async () => {
    const { subject, html } = await newEnquiryNotification({ ...baseData, roomName: null, source: "walkthrough" });
    expect(subject).toBe("New enquiry — Wedding");
    expect(html).toContain("Not chosen");
    expect(html).toContain("The walkthrough");
    expect(html).not.toContain("Grand Hall");
  });

  it("leaves the source out where it is not known", async () => {
    const { html } = await newEnquiryNotification({ ...baseData, source: null });
    expect(html).not.toContain("The planner");
    expect(html).toContain("Grand Hall");
  });
});

// Whoever types a note types it in lines, and the review writes a line for each gangway. An email is html alone here: the
// plain text beside it is made from that by the service that sends it, as toPlainText makes it.
describe("the lines of what somebody typed", () => {
  const review = { eventName: "Winter dinner", venueName: "Trades Hall Glasgow", spaceName: "Grand Hall", snapshotVersion: 3 };
  const editorUrl = "https://example.test/plan/1", LINES = ["1b, the middle (0.62 m): Bring it in a chair", "2, between the door wall and Table 4's chairs (0.90 m): Too tight", "", "<b>Call me</b> <script>alert(1)</script> & thanks"];
  const by: readonly (readonly [email: string, make: (note: string) => Promise<{ readonly html: string }>])[] = [
    ["asks for changes", (note) => configChangesRequested({ ...review, requestedByName: "Catherine Tait", editorUrl, note })],
    ["rejects a layout", (note) => configRejected({ ...review, rejectedByName: "Catherine Tait", editorUrl, note })],
    ["approves a layout", (note) => configApproved({ ...review, approvedByName: "Catherine Tait", approvedAt: "14 May 2027", hallkeeperUrl: "https://example.test/h", editorUrl, note })],
    ["turns an enquiry down", (note) => enquiryRejected({ venueName: "Trades Hall Glasgow", roomName: "Grand Hall", eventDate: null, note })],
    ["tells the team of an enquiry", (message) => newEnquiryNotification({
      roomName: "Grand Hall", source: "website", eventType: null, contactName: "Jane Smith", contactEmail: "jane@example.test", contactPhone: null, eventDate: null, guestCount: null, message, enquiryUrl: editorUrl, layoutSent: false,
    })],
  ];

  it.each(by.flatMap(([email, make]) => (["\n", "\r\n"] as const).map((ends) => [email, ends === "\n" ? "alone" : "with a return before it", make, ends] as const)))("stay lines in the email that %s, as html and as plain text, with a line's end %s", async (_email, _ends, make, ends) => {
    const { html } = await make(LINES.join(ends));
    const [first = "", second = "", , last = ""] = LINES;
    const text = toPlainText(html).split("\n").map((line) => line.trim());
    const at = text.indexOf(first);
    expect(at, text.join("\n")).toBeGreaterThan(-1);
    expect(text.slice(at, at + 4)).toEqual([first, second, "", last]);
    // In html the lines are parted by breaks: a mail program that keeps no newline shows them all the same.
    const paragraph = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gu)].map((match) => (match[1] ?? "").replaceAll(/<!--[\s\S]*?-->/gu, "")).find((words) => words.startsWith("1b, the middle")) ?? "";
    expect(paragraph.split(/<br\s*\/?>/gu).map((line) => line.trim())).toEqual([first, second.replace("'", "&#x27;"), "", "&lt;b&gt;Call me&lt;/b&gt; &lt;script&gt;alert(1)&lt;/script&gt; &amp; thanks"]);
    expect(html).not.toContain("<script");
  });
});

// The one address behind every venue whose team has nobody to email. Whoever
// reads it may work for another venue.
describe("enquiryNobodyIsToldOf", () => {
  it("names the venue, says what to do, and has no place for the guest", async () => {
    const { subject, html } = await enquiryNobodyIsToldOf({ venueName: "Trades Hall Glasgow", dashboardUrl: "https://example.test/dashboard" });
    expect(subject).toBe("An enquiry is waiting at Trades Hall Glasgow, and nobody there is emailed about it");
    expect(html).toContain("Nobody at Trades Hall Glasgow has an account that is emailed about new enquiries");
    expect(html).toContain("Their details are kept with the enquiry and left out of this email");
    expect(html).toContain("give someone at Trades Hall Glasgow a sales, manager or hallkeeper account");
    expect(html).toContain("https://example.test/dashboard");
    expect(html).not.toMatch(/mailto:|tel:/u);
  });
});

describe("enquiryApproved", () => {
  const baseData = {
    venueName: "Trades Hall Glasgow",
    roomName: "Grand Hall",
    eventDate: "2026-06-15",
    configUrl: "http://localhost:5173/plan/config-123",
  } as const;

  it("names the room, with its article, in the subject", async () => {
    const { subject } = await enquiryApproved(baseData);
    expect(subject).toBe("Your enquiry for the Grand Hall: next steps");
  });

  it("says the venue's answer in one paragraph: the room, the venue and the day as a person says it", async () => {
    const { html } = await enquiryApproved(baseData);
    expect(html).toContain(
      "Thank you for your enquiry for the Grand Hall at Trades Hall Glasgow on Monday 15 June 2026. We have reviewed it and would like to take it further with you.",
    );
    // Never the stored ISO date.
    expect(html).not.toContain("2026-06-15");
  });

  it("words 14 May 2027 as the Friday it is, with no comma after the day", async () => {
    const { html } = await enquiryApproved({ ...baseData, eventDate: "2027-05-14" });
    expect(html).toContain(
      "Thank you for your enquiry for the Grand Hall at Trades Hall Glasgow on Friday 14 May 2027. We have reviewed it and would like to take it further with you.",
    );
    expect(visibleText(html)).not.toContain("Friday,");
  });

  it("does not double an article the room's name already has", async () => {
    const { subject, html } = await enquiryApproved({ ...baseData, roomName: "The Saloon" });
    expect(subject).toBe("Your enquiry for The Saloon: next steps");
    expect(html).toContain("Thank you for your enquiry for The Saloon at Trades Hall Glasgow on Monday 15 June 2026. We have reviewed it and would like to take it further with you.");
    expect(html).not.toContain("the The Saloon");
  });

  // Saying yes to an enquiry holds nothing: a date is held or confirmed only
  // in the Diary. The email once said "has been approved", which a guest reads
  // as "booked", while the date stayed free for anyone else.
  it("never reads as a booking: no 'approved', no date held or confirmed, and says plainly that it is not one", async () => {
    for (const data of [baseData, { ...baseData, roomName: null, eventDate: null, configUrl: null }]) {
      const { subject, html } = await enquiryApproved(data);
      const text = `${subject} ${visibleText(html)}`;
      expect(text).not.toMatch(/approv/iu);
      // A claim, not the denial below: "your date is booked", "has been confirmed".
      expect(text).not.toMatch(/\byour (?:date|booking|room|event)\b[^.:]*\b(?:is|has been)\s+(?:now\s+)?(?:booked|confirmed|reserved|held|secured)\b/iu);
      expect(text).not.toMatch(/\b(?:has been|is now)\s+(?:booked|confirmed|reserved|held|secured)\b/iu);
      // True whatever the Diary holds: no date, a provisional hold or a
      // confirmed booking already made for this enquiry.
      expect(visibleText(html)).toContain("This email does not book or hold a date. A date is booked only when we confirm it to you in writing.");
      // "Go ahead" read as a promise of the room on the date; approval checks no availability.
      expect(text).not.toMatch(/go ahead/iu);
    }
  });

  it("includes config link", async () => {
    const { html } = await enquiryApproved(baseData);
    expect(html).toContain("plan/config-123");
    expect(html).toContain("View Your Layout");
  });

  it("handles null configUrl", async () => {
    const { html } = await enquiryApproved({ ...baseData, configUrl: null });
    expect(html).not.toContain("View Your Layout");
  });

  it("names the venue, not a room, for a guest who chose none", async () => {
    const { subject, html } = await enquiryApproved({ ...baseData, roomName: null, configUrl: null });
    expect(subject).toBe("Your enquiry at Trades Hall Glasgow: next steps");
    expect(html).toContain("Thank you for your enquiry at Trades Hall Glasgow on Monday 15 June 2026. We have reviewed it and would like to take it further with you.");
    expect(html).not.toContain("Grand Hall");
  });

  it("leaves the day out when there is none, or none that is a real date, and still renders", async () => {
    for (const eventDate of [null, "", "not-a-date", "15/06/2026", "2027-02-29", "2027-13-01"]) {
      const { html } = await enquiryApproved({ ...baseData, eventDate });
      expect(html, String(eventDate)).toContain("Thank you for your enquiry for the Grand Hall at Trades Hall Glasgow. We have reviewed it and would like to take it further with you.");
      if (eventDate !== null && eventDate !== "") expect(html, eventDate).not.toContain(eventDate);
    }
    const { html } = await enquiryApproved({ ...baseData, roomName: null, eventDate: null });
    expect(html).toContain("Thank you for your enquiry at Trades Hall Glasgow. We have reviewed it and would like to take it further with you.");
  });

  it("is plain: a sentence-case heading, no praise and no exclamation marks", async () => {
    for (const data of [baseData, { ...baseData, roomName: null, eventDate: null, configUrl: null }]) {
      const { subject, html } = await enquiryApproved(data);
      const text = `${subject} ${visibleText(html)}`;
      expect(html).toMatch(/<h\d[^>]*>Your enquiry<\/h\d>/u);
      expect(text).not.toContain("Your Enquiry");
      expect(text).not.toContain("!");
      for (const praise of [/great/iu, /congrat/iu, /delighted/iu, /pleased/iu, /amazing/iu, /awesome/iu]) {
        expect(text).not.toMatch(praise);
      }
    }
  });
});

describe("formatCalendarDay", () => {
  it("says a stored calendar date as a person does, with no comma and no zone", () => {
    expect(formatCalendarDay("2027-05-14")).toBe("Friday 14 May 2027");
    expect(formatCalendarDay("2026-06-15")).toBe("Monday 15 June 2026");
    // The first of the year never slips to the day before.
    expect(formatCalendarDay("2026-01-01")).toBe("Thursday 1 January 2026");
    expect(formatCalendarDay("2024-02-29")).toBe("Thursday 29 February 2024");
  });

  it("gives nothing, and never throws, for anything that is not a real calendar date", () => {
    for (const value of [
      null, "", "not-a-date", "2027-5-14", " 2027-05-14", "2027-05-14T00:00:00.000Z", "14/05/2027",
      "2027-02-29", "2027-04-31", "2027-13-01", "2027-00-10", "2027-05-00", "0099-05-14",
    ]) {
      expect(formatCalendarDay(value), String(value)).toBeNull();
    }
  });
});

describe("email preview URLs", () => {
  it("uses planner routes in local preview sample data", async () => {
    const sources = await Promise.all([
      readFile(resolve("emails/enquiry-approved.tsx"), "utf-8"),
      readFile(resolve("emails/config-approved.tsx"), "utf-8"),
      readFile(resolve("emails/config-changes-requested.tsx"), "utf-8"),
      readFile(resolve("emails/config-rejected.tsx"), "utf-8"),
    ]);
    const combined = sources.join("\n");

    expect(combined).toContain("/plan/");
    expect(combined).not.toContain("/editor/");
    // The approval sample passes the stored calendar date, as the route does,
    // so the preview shows the email's own wording of it.
    expect(sources[0]).toMatch(/eventDate: "\d{4}-\d{2}-\d{2}"/u);
  });
});

describe("enquiryRejected", () => {
  const baseData = {
    venueName: "Trades Hall Glasgow",
    roomName: "Grand Hall",
    eventDate: "2026-06-15",
    note: "Space is booked for that date",
  } as const;

  it("names the room, with its article, in the subject", async () => {
    const { subject } = await enquiryRejected(baseData);
    expect(subject).toBe("Update on your enquiry for the Grand Hall");
  });

  it("includes note when provided", async () => {
    const { html } = await enquiryRejected(baseData);
    expect(html).toContain("Space is booked for that date");
  });

  it("works without note", async () => {
    const { html } = await enquiryRejected({ ...baseData, note: null });
    expect(html).not.toContain("Note from the events team");
    expect(html).toContain("alternative");
  });

  it("includes venue name", async () => {
    const { html } = await enquiryRejected(baseData);
    expect(html).toContain("Trades Hall Glasgow");
  });

  it("names the venue, not a room, for a guest who chose none", async () => {
    const { subject, html } = await enquiryRejected({ ...baseData, roomName: null });
    expect(subject).toBe("Update on your enquiry at Trades Hall Glasgow");
    expect(html).not.toContain("Grand Hall");
  });
});

// ---------------------------------------------------------------------------
// sendEmail — pipeline behaviour (idempotency, retry, dev mode, logging)
//
// These tests use a hand-rolled in-memory fake of the Drizzle `db.insert
// (...).values(...)` and `db.update(...).set(...).where(...)` chains so
// we don't need a live Postgres. The Resend client is mocked at the
// package boundary.
// ---------------------------------------------------------------------------

interface FakeRow {
  idempotencyKey: string;
  recipient: string;
  subject: string;
  status: string;
  providerMessageId: string | null;
  lastError: string | null;
  attemptCount: number;
  sentAt: Date | null;
}

/** An UPDATE awaited directly, or finished with `.returning()`: the only
 *  UPDATE ... RETURNING in email.ts reclaims a row whose send failed. */
interface FakeUpdate extends PromiseLike<void> {
  returning: (_: unknown) => Promise<{ id: string }[]>;
}

interface FakeDb {
  rows: FakeRow[];
  insert: (_: unknown) => { values: (v: Partial<FakeRow>) => Promise<void> };
  update: (_: unknown) => {
    set: (patch: Partial<FakeRow>) => {
      where: (_: unknown) => FakeUpdate;
    };
  };
}

function makeFakeDb(): FakeDb & { __lastUpdateKey: string | null } {
  const rows: FakeRow[] = [];
  let lastUpdateKey: string | null = null;
  const fake = {
    rows,
    __lastUpdateKey: lastUpdateKey,
    insert: (_table: unknown) => ({
      values: (v: Partial<FakeRow>): Promise<void> => {
        const key = v.idempotencyKey ?? "";
        if (rows.some((r) => r.idempotencyKey === key)) {
          // Mimic Postgres error code 23505 (unique_violation) so the
          // email module's isUniqueViolation() helper catches it.
          const err = Object.assign(
            new Error("duplicate key value violates unique constraint"),
            { code: "23505" },
          );
          return Promise.reject(err);
        }
        rows.push({
          idempotencyKey: key,
          recipient: v.recipient ?? "",
          subject: v.subject ?? "",
          status: v.status ?? "pending",
          providerMessageId: null,
          lastError: null,
          attemptCount: 0,
          sentAt: null,
        });
        return Promise.resolve();
      },
    }),
    update: (_table: unknown) => ({
      set: (patch: Partial<FakeRow>) => ({
        where: (_cond: unknown): FakeUpdate => {
          // Every WHERE in email.ts keys on eq(emailSends.idempotencyKey, ...).
          // We pick the most-recent row — all the tests operate on a
          // single idempotency key at a time, so this is sufficient.
          const target = rows[rows.length - 1];
          const apply = (): void => {
            if (target === undefined) return;
            if (patch.status !== undefined) target.status = patch.status;
            if (patch.providerMessageId !== undefined) target.providerMessageId = patch.providerMessageId;
            if (patch.lastError !== undefined) target.lastError = patch.lastError;
            if (patch.attemptCount !== undefined) target.attemptCount = patch.attemptCount;
            if (patch.sentAt !== undefined) target.sentAt = patch.sentAt;
            lastUpdateKey = target.idempotencyKey;
          };
          return {
            then: (onFulfilled, onRejected) => {
              apply();
              return Promise.resolve().then(onFulfilled, onRejected);
            },
            // The reclaim's WHERE also requires status = 'failed'.
            returning: (_columns: unknown) => {
              if (target?.status !== "failed") return Promise.resolve([]);
              apply();
              return Promise.resolve([{ id: target.idempotencyKey }]);
            },
          };
        },
      }),
    }),
  };
  // Expose last-update tracker via getter so closures can observe it.
  Object.defineProperty(fake, "__lastUpdateKey", { get: () => lastUpdateKey });
  return fake as FakeDb & { __lastUpdateKey: string | null };
}

interface CapturedLog {
  level: "info" | "warn" | "error";
  obj: Record<string, unknown>;
  msg?: string;
}

function makeCaptureLogger(): { logs: CapturedLog[]; info: (o: Record<string, unknown>, m?: string) => void; warn: (o: Record<string, unknown>, m?: string) => void; error: (o: Record<string, unknown>, m?: string) => void } {
  const logs: CapturedLog[] = [];
  return {
    logs,
    info: (obj, msg) => { logs.push({ level: "info", obj, msg }); },
    warn: (obj, msg) => { logs.push({ level: "warn", obj, msg }); },
    error: (obj, msg) => { logs.push({ level: "error", obj, msg }); },
  };
}

// Mock the Resend SDK so we control every response shape.
const resendSendMock = vi.fn<(...args: unknown[]) => unknown>();
vi.mock("resend", () => ({
  Resend: class {
    emails = {
      send: (...args: unknown[]): unknown => resendSendMock(...args),
    };
  },
}));

// What error monitoring was handed, in place of the monitoring library.
const monitoring = vi.hoisted(() => ({ report: vi.fn<(error: unknown, tags: Readonly<Record<string, string>>) => void>() }));
vi.mock("../observability/sentry.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../observability/sentry.js")>(),
  captureBackgroundError: monitoring.report,
}));

// Import AFTER vi.mock so the mocked Resend is used.
const emailModule = await import("../services/email.js");
const { sendEmail, sendEmailAsync, __resetResendClientForTests } = emailModule;

describe("sendEmail — idempotency", () => {
  const basePayload = { to: "alice@example.com", subject: "Hello", html: "<p>Hi</p>" };

  beforeEach(() => {
    resendSendMock.mockReset();
    delete process.env["RESEND_API_KEY"];
    __resetResendClientForTests();
  });

  it("inserts an audit row on the first send and marks it dev_mode when RESEND_API_KEY is unset", async () => {
    const db = makeFakeDb();
    const logger = makeCaptureLogger();
    const ok = await sendEmail(basePayload, { db: db as never, idempotencyKey: "enquiry-approved:abc", logger });
    expect(ok).toBe(true);
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]?.status).toBe("dev_mode");
    expect(logger.logs.some((l) => l.obj["event"] === "email.dev_mode_skip")).toBe(true);
  });

  it("a second call with the same idempotency key is a no-op (dedup skip), not a double send", async () => {
    const db = makeFakeDb();
    const logger = makeCaptureLogger();
    const onSettledBefore = vi.fn();
    const opts = { db: db as never, idempotencyKey: "enquiry-approved:abc", logger, onSettledBefore };

    const first = await sendEmail(basePayload, opts);
    expect(onSettledBefore).not.toHaveBeenCalled();
    const second = await sendEmail(basePayload, opts);
    expect(onSettledBefore).toHaveBeenCalledTimes(1);

    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(db.rows).toHaveLength(1); // only one audit row exists
    expect(logger.logs.some((l) => l.obj["event"] === "email.dedup_skip")).toBe(true);
  });

  it("different idempotency keys produce independent audit rows", async () => {
    const db = makeFakeDb();
    const logger = makeCaptureLogger();
    await sendEmail(basePayload, { db: db as never, idempotencyKey: "k1", logger });
    await sendEmail(basePayload, { db: db as never, idempotencyKey: "k2", logger });
    expect(db.rows.map((r) => r.idempotencyKey)).toEqual(["k1", "k2"]);
  });
});

describe("sendEmail — retry behaviour", () => {
  const basePayload = { to: "bob@example.com", subject: "Hi", html: "<p>Hi</p>" };

  beforeEach(() => {
    resendSendMock.mockReset();
    process.env["RESEND_API_KEY"] = "re_test_key";
    __resetResendClientForTests();
  });

  it("a replay of a send that failed tries the provider again", async () => {
    // A permanent refusal first (no retries within the call), then success.
    resendSendMock
      .mockResolvedValueOnce({ error: { statusCode: 422, message: "Invalid recipient" } })
      .mockResolvedValueOnce({ data: { id: "msg-replayed" }, error: null });
    const db = makeFakeDb();
    const logger = makeCaptureLogger();
    const opts = { db: db as never, idempotencyKey: "hold-reminder:b1:2026-10-03:t-3", logger };

    expect(await sendEmail(basePayload, opts)).toBe(false);
    expect(db.rows[0]?.status).toBe("failed");
    expect(await sendEmail(basePayload, opts)).toBe(true);

    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({ status: "sent", providerMessageId: "msg-replayed" });
    expect(resendSendMock).toHaveBeenCalledTimes(2);
    expect(logger.logs.some((l) => l.obj["event"] === "email.retry_after_failure")).toBe(true);
  });

  it("a replay of an email that was sent stays a no-op", async () => {
    resendSendMock.mockResolvedValueOnce({ data: { id: "msg-once" }, error: null });
    const db = makeFakeDb();
    const logger = makeCaptureLogger();
    const opts = { db: db as never, idempotencyKey: "hold-reminder:b2:2026-10-03:t-1", logger };

    expect(await sendEmail(basePayload, opts)).toBe(true);
    expect(await sendEmail(basePayload, opts)).toBe(true);

    expect(resendSendMock).toHaveBeenCalledTimes(1);
    expect(db.rows[0]).toMatchObject({ status: "sent", providerMessageId: "msg-once" });
    expect(logger.logs.some((l) => l.obj["event"] === "email.dedup_skip")).toBe(true);
    expect(logger.logs.some((l) => l.obj["event"] === "email.retry_after_failure")).toBe(false);
  });

  it("retries transient failures and succeeds on a later attempt", async () => {
    // First two attempts return a 500; third succeeds.
    resendSendMock
      .mockResolvedValueOnce({ error: { statusCode: 500, message: "boom" } })
      .mockResolvedValueOnce({ error: { statusCode: 503, message: "boom again" } })
      .mockResolvedValueOnce({ data: { id: "msg-42" }, error: null });

    const db = makeFakeDb();
    const logger = makeCaptureLogger();
    const ok = await sendEmail(basePayload, {
      db: db as never,
      idempotencyKey: "k-retry",
      logger,
      sleep: () => Promise.resolve(), // zero-wait backoff for tests
    });

    expect(ok).toBe(true);
    expect(resendSendMock).toHaveBeenCalledTimes(3);
    expect(db.rows[0]?.status).toBe("sent");
    expect(db.rows[0]?.providerMessageId).toBe("msg-42");
    expect(db.rows[0]?.attemptCount).toBe(3);
    const sentEvent = logger.logs.find((l) => l.obj["event"] === "email.sent");
    expect(sentEvent).toBeDefined();
    expect(sentEvent?.obj["providerMessageId"]).toBe("msg-42");
  });

  it("asks before each retry whether the email is still to go, and stops, recorded as failed, when it is not", async () => {
    // A failure the provider may recover from, then one it would have taken.
    resendSendMock
      .mockResolvedValueOnce({ error: { statusCode: 503, message: "busy" } })
      .mockResolvedValueOnce({ data: { id: "msg-too-late" }, error: null });
    const db = makeFakeDb();
    const logger = makeCaptureLogger();
    // The recipient stopped being the one to tell during the pause.
    const stillWanted = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);
    const ok = await sendEmail(basePayload, {
      db: db as never, idempotencyKey: "k-no-longer", logger, sleep: () => Promise.resolve(), stillWanted,
    });

    expect(ok).toBe(false);
    expect(stillWanted).toHaveBeenCalledTimes(1);
    expect(resendSendMock).toHaveBeenCalledTimes(1);
    expect(db.rows[0]?.status).toBe("failed");
  });

  it("goes on retrying while the email is still to go", async () => {
    resendSendMock
      .mockResolvedValueOnce({ error: { statusCode: 503, message: "busy" } })
      .mockResolvedValueOnce({ data: { id: "msg-wanted" }, error: null });
    const db = makeFakeDb();
    const stillWanted = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const ok = await sendEmail(basePayload, {
      db: db as never, idempotencyKey: "k-still-wanted", logger: makeCaptureLogger(), sleep: () => Promise.resolve(), stillWanted,
    });
    expect(ok).toBe(true);
    expect(resendSendMock).toHaveBeenCalledTimes(2);
    expect(db.rows[0]).toMatchObject({ status: "sent", providerMessageId: "msg-wanted" });
  });

  it("does NOT retry a 4xx permanent failure — one attempt, row marked failed", async () => {
    resendSendMock.mockResolvedValueOnce({
      error: { statusCode: 400, message: "invalid address" },
    });

    const db = makeFakeDb();
    const logger = makeCaptureLogger();
    const ok = await sendEmail(basePayload, {
      db: db as never,
      idempotencyKey: "k-perm-fail",
      logger,
      sleep: () => Promise.resolve(),
    });

    expect(ok).toBe(false);
    expect(resendSendMock).toHaveBeenCalledTimes(1); // no retry on 4xx
    expect(db.rows[0]?.status).toBe("failed");
    expect(db.rows[0]?.lastError).toContain("invalid address");
    expect(logger.logs.some((l) => l.obj["event"] === "email.send_failed")).toBe(true);
  });

  it("retries on network exceptions (no statusCode) and fails after exhausting attempts", async () => {
    // 5 attempts total (initial + 4 retries). All throw network-like errors.
    resendSendMock.mockRejectedValue(new Error("ECONNRESET"));

    const db = makeFakeDb();
    const logger = makeCaptureLogger();
    const ok = await sendEmail(basePayload, {
      db: db as never,
      idempotencyKey: "k-net-fail",
      logger,
      sleep: () => Promise.resolve(),
    });

    expect(ok).toBe(false);
    expect(resendSendMock).toHaveBeenCalledTimes(5);
    expect(db.rows[0]?.status).toBe("failed");
    expect(db.rows[0]?.attemptCount).toBe(5);
    expect(db.rows[0]?.lastError).toContain("ECONNRESET");
  });

  // notify-jobs-3: the provider accepted the email; only recording it failed.
  // A database error carries no HTTP status, so it used to be taken for a
  // network failure of the provider and the email was sent again.
  function failingWhenRecording(status: "sent" | "failed"): ReturnType<typeof makeFakeDb> {
    const db = makeFakeDb();
    const update = db.update;
    db.update = (table: unknown) => {
      const chain = update(table);
      return {
        set: (patch: Partial<FakeRow>) => {
          if (patch.status !== status) return chain.set(patch);
          const failing: FakeUpdate = {
            then: (onFulfilled, onRejected) => Promise.reject(
              Object.assign(new Error("Connection terminated unexpectedly"), { code: "08006" }),
            ).then(onFulfilled, onRejected),
            returning: () => Promise.resolve([]),
          };
          return { where: () => failing };
        },
      };
    };
    return db;
  }

  it("sends once when the provider accepts but recording it as sent fails", async () => {
    resendSendMock.mockResolvedValue({ data: { id: "msg-delivered" }, error: null });
    const db = failingWhenRecording("sent");
    const logger = makeCaptureLogger();

    const ok = await sendEmail(basePayload, {
      db: db as never,
      idempotencyKey: "enquiry-approved:db-blip",
      logger,
      sleep: () => Promise.resolve(),
    });

    expect(resendSendMock).toHaveBeenCalledTimes(1);
    expect(ok).toBe(true);
    // The row is left pending for someone to reconcile, never marked failed:
    // a failed row is one a replay would send again.
    expect(db.rows[0]?.status).toBe("pending");
    const unrecorded = logger.logs.find((l) => l.obj["event"] === "email.sent_unrecorded");
    expect(unrecorded?.level).toBe("error");
    expect(unrecorded?.obj["providerMessageId"]).toBe("msg-delivered");
  });

  it("asks the provider once when it refuses and recording the refusal fails", async () => {
    resendSendMock.mockResolvedValue({ error: { statusCode: 422, message: "Invalid recipient" } });
    const db = failingWhenRecording("failed");
    const logger = makeCaptureLogger();

    const ok = await sendEmail(basePayload, {
      db: db as never,
      idempotencyKey: "enquiry-approved:refused-db-blip",
      logger,
      sleep: () => Promise.resolve(),
    });

    expect(ok).toBe(false);
    expect(resendSendMock).toHaveBeenCalledTimes(1);
    expect(logger.logs.some((l) => l.obj["event"] === "email.failure_unrecorded")).toBe(true);
  });

  it("retries a 429 rate-limit (transient) but not a 401 (permanent)", async () => {
    resendSendMock.mockResolvedValueOnce({ error: { statusCode: 429, message: "rate limited" } });
    resendSendMock.mockResolvedValueOnce({ data: { id: "msg-rl" }, error: null });

    const db1 = makeFakeDb();
    const ok1 = await sendEmail(basePayload, {
      db: db1 as never,
      idempotencyKey: "k-429",
      sleep: () => Promise.resolve(),
    });
    expect(ok1).toBe(true);
    expect(resendSendMock).toHaveBeenCalledTimes(2); // initial + 1 retry

    resendSendMock.mockReset();
    resendSendMock.mockResolvedValueOnce({ error: { statusCode: 401, message: "bad key" } });
    const db2 = makeFakeDb();
    const ok2 = await sendEmail(basePayload, {
      db: db2 as never,
      idempotencyKey: "k-401",
      sleep: () => Promise.resolve(),
    });
    expect(ok2).toBe(false);
    expect(resendSendMock).toHaveBeenCalledTimes(1); // no retry on 401
  });
});

describe("sendEmail — structured logging shape", () => {
  const basePayload = { to: "carol@example.com", subject: "Hi", html: "<p>Hi</p>" };

  beforeEach(() => {
    resendSendMock.mockReset();
    process.env["RESEND_API_KEY"] = "re_test_key";
    __resetResendClientForTests();
  });

  it("every log record includes event and idempotencyKey, never the recipient", async () => {
    resendSendMock.mockResolvedValueOnce({ data: { id: "msg-1" }, error: null });
    const db = makeFakeDb();
    const logger = makeCaptureLogger();
    await sendEmail(basePayload, {
      db: db as never,
      idempotencyKey: "k-log-shape",
      logger,
    });

    expect(logger.logs.length).toBeGreaterThan(0);
    for (const entry of logger.logs) {
      expect(entry.obj).toHaveProperty("event");
      expect(entry.obj).toHaveProperty("idempotencyKey", "k-log-shape");
      expect(entry.obj).not.toHaveProperty("recipient");
      expect(JSON.stringify(entry)).not.toContain("carol@example.com");
    }
  });

  it("success emits `email.sent` at info level with the provider message id", async () => {
    resendSendMock.mockResolvedValueOnce({ data: { id: "msg-xyz" }, error: null });
    const db = makeFakeDb();
    const logger = makeCaptureLogger();
    await sendEmail(basePayload, { db: db as never, idempotencyKey: "k-ok", logger });

    const sent = logger.logs.find((l) => l.obj["event"] === "email.sent");
    expect(sent).toBeDefined();
    expect(sent?.level).toBe("info");
    expect(sent?.obj["providerMessageId"]).toBe("msg-xyz");
  });
});

// ---------------------------------------------------------------------------
// The recipient's address never reaches the API's logs. Every path through
// sendEmail runs against the API's own production logger configuration
// (serializers and hooks), writing to a captured stream; the finished lines
// must not hold the address, its local part or its domain. The address is the
// audit row's (`email_sends.recipient`), keyed by the idempotencyKey a log
// line does carry.
// ---------------------------------------------------------------------------

describe("sendEmail — the recipient's address stays out of the API log", () => {
  const ADDRESS = "carol.hartley@hartley-family.example";
  const payload = { to: ADDRESS, subject: "Your enquiry", html: "<p>Hello</p>" };
  const noWait = (): Promise<void> => Promise.resolve();

  function apiLogger(): { lines: string[]; log: EmailLogger; close: () => Promise<void> } {
    const options = apiLoggerOptions("production");
    if (options === false) throw new Error("production logs");
    const lines: string[] = [];
    const server = Fastify({ logger: { ...options, stream: { write: (line: string) => { lines.push(line); } } } });
    return { lines, log: server.log, close: () => server.close() };
  }

  function expectNoAddress(lines: readonly string[]): void {
    const text = lines.join("");
    expect(text).not.toContain(ADDRESS);
    expect(text).not.toContain("carol.hartley");
    expect(text).not.toContain("hartley-family");
    for (const line of lines) expect(JSON.parse(line)).not.toHaveProperty("recipient");
  }

  function eventsOf(lines: readonly string[]): string[] {
    return lines.map((line) => String((JSON.parse(line) as { event?: unknown }).event));
  }

  beforeEach(() => {
    resendSendMock.mockReset();
    delete process.env["EMAIL_FROM"];
    __resetResendClientForTests();
  });

  afterEach(() => {
    delete process.env["RESEND_API_KEY"];
    __resetResendClientForTests();
  });

  it("with no provider configured (dev mode)", async () => {
    delete process.env["RESEND_API_KEY"];
    const logger = apiLogger();
    expect(await sendEmail(payload, { db: makeFakeDb() as never, idempotencyKey: "enquiry-acknowledged:e1", logger: logger.log })).toBe(true);
    await logger.close();

    expect(eventsOf(logger.lines)).toEqual(["email.dev_mode_skip"]);
    expectNoAddress(logger.lines);
  });

  it("on a send, from the platform's default sender, and on its replay", async () => {
    process.env["RESEND_API_KEY"] = "re_test_key";
    resendSendMock.mockResolvedValueOnce({ data: { id: "msg-1" }, error: null });
    const db = makeFakeDb();
    const logger = apiLogger();
    const options = { db: db as never, idempotencyKey: "enquiry-acknowledged:e2", logger: logger.log };
    expect(await sendEmail(payload, options)).toBe(true);
    expect(await sendEmail(payload, options)).toBe(true);
    await logger.close();

    expect(eventsOf(logger.lines)).toEqual(["email.default_sender", "email.sent", "email.dedup_skip"]);
    expectNoAddress(logger.lines);
    // The audit row still says who it went to.
    expect(db.rows[0]?.recipient).toBe(ADDRESS);
  });

  it("when the provider refuses the address and quotes it, and on the replay that follows", async () => {
    process.env["RESEND_API_KEY"] = "re_test_key";
    resendSendMock
      .mockResolvedValueOnce({ error: { statusCode: 422, message: `Invalid \`to\` field: ${ADDRESS} is not deliverable` } })
      .mockResolvedValueOnce({ data: { id: "msg-2" }, error: null });
    const db = makeFakeDb();
    const logger = apiLogger();
    const options = { db: db as never, idempotencyKey: "hold-reminder:b1:2026-10-03:t-3", logger: logger.log, sleep: noWait };
    expect(await sendEmail(payload, options)).toBe(false);
    expect(await sendEmail(payload, options)).toBe(true);
    await logger.close();

    expect(eventsOf(logger.lines)).toEqual([
      "email.default_sender", "email.send_attempt_failed", "email.send_failed",
      "email.retry_after_failure", "email.default_sender", "email.sent",
    ]);
    expectNoAddress(logger.lines);
    expect(logger.lines.join("")).toContain("[email address] is not deliverable");
  });

  it("nor does what opens a link in the letter, when the provider quotes that: neither a line nor the audit row keeps it", async () => {
    process.env["RESEND_API_KEY"] = "re_test_key";
    resendSendMock.mockResolvedValueOnce({
      error: { statusCode: 422, message: 'Blocked: <a href="https://pages.example.test/proposal-share/test-only-secret">Read it</a>' },
    });
    const db = makeFakeDb();
    const logger = apiLogger();
    expect(await sendEmail(payload, { db: db as never, idempotencyKey: "enquiry-acknowledged:e5", logger: logger.log })).toBe(false);
    await logger.close();

    expect(logger.lines.join("")).not.toContain("test-only-secret");
    expect(db.rows[0]?.lastError).toBe('Blocked: <a href="https://pages.example.test/proposal-share/:token">Read it</a>');
  });

  it("when the network fails on every attempt with the address in the error", async () => {
    process.env["RESEND_API_KEY"] = "re_test_key";
    process.env["EMAIL_FROM"] = "Trades Hall Glasgow <events@venue.example>";
    resendSendMock.mockRejectedValue(new Error(`socket hang up while sending to ${ADDRESS}`));
    const logger = apiLogger();
    expect(await sendEmail(payload, { db: makeFakeDb() as never, idempotencyKey: "venue-team-invitation:i1", logger: logger.log, sleep: noWait })).toBe(false);
    await logger.close();

    expect(eventsOf(logger.lines)).toEqual([...Array<string>(5).fill("email.send_exception"), "email.send_failed"]);
    expectNoAddress(logger.lines);
  });

  it("when the audit row cannot be written and the database quotes its parameters", async () => {
    process.env["RESEND_API_KEY"] = "re_test_key";
    const failingDb = {
      insert: () => ({
        values: () => Promise.reject(new Error(
          `Failed query: insert into "email_sends" ("idempotency_key", "recipient") values ($1, $2)\nparams: k,${ADDRESS}`,
        )),
      }),
    };
    const logger = apiLogger();
    expect(await sendEmail(payload, { db: failingDb as never, idempotencyKey: "request-escalation:r1:a1", logger: logger.log })).toBe(false);
    await logger.close();

    expect(eventsOf(logger.lines)).toEqual(["email.audit_insert_failed"]);
    expectNoAddress(logger.lines);
  });

  // Whole-repository audit, December 2026: sendEmailAsync's catch was empty on
  // the word that sendEmail logs every failure, but a send that rejects is one
  // it did not log (here the dev-mode record), and it vanished without a line.
  // It is logged, and reported to error monitoring by its event and key.
  it("when a fire-and-forget send fails where sendEmail logs nothing, it is logged and reported by its key, not swallowed", async () => {
    monitoring.report.mockClear();
    delete process.env["RESEND_API_KEY"];
    const failingDb = {
      insert: () => ({ values: () => Promise.resolve() }),
      update: () => ({
        set: () => ({
          where: () => Promise.reject(new Error(
            `Failed query: update "email_sends" set "status" = $1 where "idempotency_key" = $2\nparams: dev_mode,${ADDRESS}`,
          )),
        }),
      }),
    };
    const logger = apiLogger();
    sendEmailAsync(payload, { db: failingDb as never, idempotencyKey: "enquiry-acknowledged:e3", logger: logger.log });
    await expect.poll(() => eventsOf(logger.lines)).toEqual(["email.dev_mode_skip", "email.send_threw"]);
    await logger.close();

    const threw = JSON.parse(logger.lines[1] ?? "{}") as { level?: number; idempotencyKey?: string; error?: string };
    expect(threw).toMatchObject({ level: 50, idempotencyKey: "enquiry-acknowledged:e3" });
    expect(threw.error).toContain("params: [redacted]");
    expectNoAddress(logger.lines);
    expect(monitoring.report.mock.calls.map(([error, tags]) => ({ failed: error instanceof Error, tags })),
      "the failure is reported to error monitoring once, by its event and key")
      .toEqual([{ failed: true, tags: { "email.event": "email.send_threw", "email.key": "enquiry-acknowledged:e3" } }]);
  });

  // A logger that throws is one reason a send rejects at all, and the same
  // logger then throws again on the failure's own line. That second throw is
  // caught: nothing is left as a rejection nobody catches (by Node's default
  // the end of the process), and the report, made first, still goes.
  it("when a fire-and-forget send fails and the logger throws on its line too, it is reported once and nothing is left unhandled", async () => {
    monitoring.report.mockClear();
    delete process.env["RESEND_API_KEY"];
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);
    try {
      const failingDb = {
        insert: () => ({ values: () => Promise.resolve() }),
        update: () => ({ set: () => ({ where: () => Promise.reject(new Error("TEST ONLY: the dev-mode record could not be written")) }) }),
      };
      const brokenLogger: EmailLogger = {
        info: () => undefined,
        warn: () => undefined,
        error: () => { throw new Error("TEST ONLY: the log line could not be written"); },
      };
      sendEmailAsync(payload, { db: failingDb as never, idempotencyKey: "enquiry-acknowledged:e4", logger: brokenLogger });
      await expect.poll(() => monitoring.report.mock.calls.length).toBe(1);
      // Long enough for a rejection nobody catches to be seen: it is announced
      // after the microtasks that follow it have run.
      await new Promise((resolve) => { setTimeout(resolve, 100); });

      expect(unhandled, "the logger's second throw was left as a rejection nobody caught").toEqual([]);
      expect(monitoring.report.mock.calls.map(([, tags]) => tags))
        .toEqual([{ "email.event": "email.send_threw", "email.key": "enquiry-acknowledged:e4" }]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
