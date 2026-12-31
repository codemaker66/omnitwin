import { act, cleanup, render, screen, waitFor, within, fireEvent, type BoundFunctions, type RenderResult, type queries } from "@testing-library/react";
import { expect, vi } from "vitest";
import type { ProposalEmail, ProposalEmails, ProposalStatus, SendProposalEmail, SentEmail } from "@omnitwin/types";
import { ProposalsDesk } from "../components/dashboard/ProposalsDesk.js";
import { forgetEmailWaits } from "../components/dashboard/enquiries/email-later.js";
import { forgetProposalMemory } from "../components/dashboard/proposals/proposal-memory.js";
import { resetTradesHallVenueReads } from "../hooks/use-trades-hall-venue.js";
import { useAuthStore } from "../stores/auth-store.js";
import { useToastStore } from "../stores/toast-store.js";

// ---------------------------------------------------------------------------
// The Proposals desk against the API's own answers, given where the browser
// asks for them, so that a suite runs the page's client and its schemas too.
// The letters are kept as the routes keep them: one for each press's key.
// ---------------------------------------------------------------------------

/** 11:00 in Glasgow on Friday 2 October 2026. */
export const NOW = "2026-10-02T10:00:00.000Z";
export const GALA = "00000000-0000-4000-8000-0000000000a1";
export const DINNER = "00000000-0000-4000-8000-0000000000a2";
export const DEAL = "00000000-0000-4000-8000-0000000000d1";
export const CATHERINE = { id: "00000000-0000-4000-8000-0000000000b1", name: "Catherine Tait" };
export const MOIRA = { id: "00000000-0000-4000-8000-0000000000b2", name: "Moira Reid" };
export const FIONA = "fiona@example.test";

export const SENT: SentEmail = { state: "sent", sentAt: NOW, why: null, canSendAgain: false };
export const GOING: SentEmail = { state: "going", sentAt: null, why: null, canSendAgain: false };
export const NOT_SENT: SentEmail = { state: "not_sent", sentAt: null, why: "service_busy", canSendAgain: true };
export const UNKNOWN: SentEmail = { state: "unknown", sentAt: null, why: null, canSendAgain: true };

type Row = Record<string, unknown>;
export type Panel = BoundFunctions<typeof queries>;
export interface Asked { readonly method: string; readonly url: string; readonly headers: Record<string, string>; readonly body: unknown }

export const answer = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** What the API answers to a route it does not have. */
export const noRoute = (): Response => answer({ error: "Route GET /proposals/emails not found.", code: "NOT_FOUND" }, 404);

export function proposal(over: Row = {}): Row {
  return {
    id: GALA, venueId: "v1", opportunityId: DEAL, enquiryId: null, configurationId: null, title: "Autumn gala", status: "draft",
    currentVersion: 2, shareCode: null, sentAt: null, createdBy: CATHERINE.id, createdAt: "2026-09-20T09:00:00.000Z",
    updatedAt: "2026-09-30T09:00:00.000Z", deletedAt: null, dealTitle: null, clientName: "Fiona Baird", eventDate: "2026-11-20",
    guestCount: 120, eventType: "wedding", latestTotalMinor: null, latestCurrency: null, sentVersion: null, lastSentAt: null,
    linkOpenedAt: null, hasLink: false, linkOpen: false, ...over,
  };
}
/** The same, with the client since yesterday. */
export function withClient(over: Row = {}): Row {
  const at = "2026-10-01T09:00:00.000Z";
  return proposal({ status: "sent", sentVersion: 2, sentAt: at, lastSentAt: at, hasLink: true, linkOpen: true, ...over });
}

export function letter(over: Partial<ProposalEmail> = {}): ProposalEmail {
  return { id: "00000000-0000-4000-8000-0000000000e1", version: 2, to: FIONA, sentBy: CATHERINE, writtenAt: NOW, email: SENT, openedAt: null, ...over };
}

export class DeskApi {
  proposals: Row[] = [proposal(), proposal({ id: DINNER, title: "Winter dinner", clientName: "Hamish Orr" })];
  /** The team's own message in the latest version. */
  message: string | null = "Thank you for coming to see us.";
  letters = new Map<string, ProposalEmail[]>();
  sending: Partial<ProposalEmails["sending"]> = {};
  /** What becomes of a letter handed over now. */
  becomes: SentEmail = SENT;
  /** Everything the page asked, in its order. */
  asked: Asked[] = [];
  /** The presses the API got, as it read them. */
  presses: SendProposalEmail[] = [];
  /** How the two routes answer instead, for a suite that needs it. */
  readsEmails: ((id: string) => Response | Promise<Response>) | null = null;
  takesPress: ((id: string, press: SendProposalEmail) => Response | Promise<Response>) | null = null;
  private readonly made = new Map<string, string>();

  find(id: string): Row {
    const row = this.proposals.find((one) => one["id"] === id);
    if (row === undefined) throw new Error(`no proposal ${id}`);
    return row;
  }
  change(id: string, to: Row): Row {
    this.proposals = this.proposals.map((row) => row["id"] === id ? { ...row, updatedAt: NOW, ...to } : row);
    return this.find(id);
  }
  status(id: string): ProposalStatus { return this.find(id)["status"] as ProposalStatus; }
  of(id: string): ProposalEmail[] { return this.letters.get(id) ?? []; }
  seen(id: string): string[] { return this.of(id).filter(({ email }) => email.state !== "not_sent").map((one) => one.id); }

  emails(id: string): ProposalEmails {
    const row = this.find(id);
    const version = Number(row["currentVersion"]);
    const name = row["clientName"] as string | null;
    const updated = row["sentVersion"] !== null && Number(row["sentVersion"]) < version;
    return {
      proposalId: id, status: this.status(id), emails: this.of(id), seen: this.seen(id),
      sending: {
        refusal: null, name, to: FIONA, answersTo: "events@venue.test", testVenue: false, version,
        letter: {
          subject: `Your ${updated ? "updated " : ""}proposal from Trades Hall Glasgow: ${String(row["title"])}`,
          paragraphs: [name === null ? "Hello," : `Dear ${name.split(" ")[0] ?? name},`, this.message ?? "Here is our proposal for Autumn gala.", "Read your proposal", "You can also reply to this email. It reaches Trades Hall Glasgow."],
        },
        ...this.sending,
      },
    };
  }

  /** One letter for one key, with what became of it; the proposal is sent once it went. */
  keep(id: string, press: SendProposalEmail, email: SentEmail = this.becomes): Response {
    const before = this.made.get(press.clientKey);
    const letterId = before ?? `00000000-0000-4000-8000-0000000001${String(this.made.size).padStart(2, "0")}`;
    this.made.set(press.clientKey, letterId);
    const kept = letter({ id: letterId, version: press.version, to: this.sending.testVenue === true ? "venue@example.test" : press.to, email });
    this.letters.set(id, [kept, ...this.of(id).filter((one) => one.id !== letterId)]);
    if (email.state === "sent") this.wentOut(id, press.version);
    return answer({ data: { email: kept, replay: before !== undefined, status: this.status(id), seen: this.seen(id) } }, before === undefined ? 201 : 200);
  }
  wentOut(id: string, version: number): void {
    this.change(id, { status: "sent", sentVersion: version, sentAt: NOW, lastSentAt: NOW, hasLink: true, linkOpen: true });
  }

  protected route(method: string, path: string, query: URLSearchParams, body: unknown): Response | Promise<Response> {
    if (path === "/proposals/desk") {
      const rows = this.proposals.slice(Number(query.get("offset")), Number(query.get("offset")) + Number(query.get("limit")));
      const statusCounts: Record<string, number> = {};
      for (const row of this.proposals) statusCounts[String(row["status"])] = (statusCounts[String(row["status"])] ?? 0) + 1;
      return answer({ data: rows, meta: { total: this.proposals.length }, statusCounts });
    }
    const [, id = "", rest = ""] = /^\/proposals\/([0-9a-f-]{36})(\/.*)?$/u.exec(path) ?? [];
    if (id === "") return path.endsWith("/spaces") ? answer({ data: [] }) : answer({ error: "not here", code: "NOT_FOUND" }, 404);
    const row = this.proposals.find((one) => one["id"] === id);
    if (row === undefined) return answer({ error: "Proposal not found", code: "NOT_FOUND" }, 404);
    if (rest === "") return answer({ data: row });
    if (rest === "/history" || rest === "/comments") return answer({ data: [] });
    if (rest === "/versions/latest") return answer({ data: {
      id: "version", proposalId: id, version: row["currentVersion"], sourceHash: "a".repeat(64), createdBy: CATHERINE.id, createdAt: "2026-09-30T09:00:00.000Z",
      payload: {
        schemaVersion: "venviewer.proposal-version.v1", title: row["title"], clientMessage: this.message, configurationId: null, layoutRevision: null, capacityNote: null, quote: null,
      },
    } });
    if (rest === "/share-token") {
      this.wentOut(id, Number(row["currentVersion"]));
      return answer({ data: { token: "made", shareUrl: "/proposal-share/made-by-hand", tokenPrefix: "made", proposal: this.find(id) } }, 201);
    }
    if (rest === "/emails" && method === "GET") return this.readsEmails?.(id) ?? answer({ data: this.emails(id) });
    if (rest === "/emails") {
      const press = body as SendProposalEmail;
      this.presses.push(press);
      return this.takesPress?.(id, press) ?? this.keep(id, press);
    }
    return answer({ error: "not here", code: "NOT_FOUND" }, 404);
  }

  readonly fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? "GET";
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    this.asked.push({ method, url: url.href, headers: { ...init?.headers as Record<string, string> }, body });
    if (init?.signal?.aborted === true) return Promise.reject(new DOMException("Stopped", "AbortError"));
    return Promise.resolve(this.route(method, url.pathname, url.searchParams, body));
  };
  times(method: string, end: string): number {
    return this.asked.filter((one) => one.method === method && new URL(one.url).pathname.endsWith(end)).length;
  }
}

/** Signs somebody of the venue in, as the page itself does. */
export function signIn(person: { readonly id: string; readonly name: string } = CATHERINE): void {
  act(() => {
    useAuthStore.getState().setUser({ ...person, email: `${person.name.split(" ")[0]?.toLowerCase() ?? ""}@venue.test`, role: "staff", platformRole: "none", venueId: "v1" });
  });
}

/** A page of its own for each case, at NOW. */
export function freshPage(): DeskApi {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const api = new DeskApi();
  useToastStore.setState({ toasts: [] });
  forgetProposalMemory();
  forgetEmailWaits();
  resetTradesHallVenueReads();
  vi.stubGlobal("fetch", api.fetch);
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)" || query === "(pointer: fine)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
  }));
  signIn();
  return api;
}

/** The page goes, and what it had begun to read is answered before the API does. */
export async function closePage(): Promise<void> {
  cleanup();
  vi.useRealTimers();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}

export const desk = (onOpenDeal?: (id: string) => void): RenderResult => render(<ProposalsDesk onOpenDeal={onOpenDeal} />);

/** Opens a proposal from its row, as a person does. */
export async function open(title = "Autumn gala"): Promise<Panel> {
  const id = title === "Autumn gala" ? GALA : DINNER;
  fireEvent.click(await screen.findByTestId(`proposal-row-${id}`));
  const heading = await screen.findByRole("heading", { level: 2, name: title });
  await waitFor(() => { expect(document.activeElement).toBe(heading); });
  const panel = heading.closest("section");
  if (panel === null) throw new Error("No panel");
  return within(panel);
}

/** A press as a person makes it: the button has the keyboard, then it is pressed. */
export function press(where: Panel, name: string): void {
  const button = where.getByRole("button", { name });
  act(() => { button.focus(); });
  fireEvent.click(button);
}

export const notices = (): readonly { readonly message: string; readonly type: string; readonly stays: boolean }[] =>
  useToastStore.getState().toasts.map(({ message, type, stays }) => ({ message, type, stays: stays === true }));

export interface Deferred { readonly answers: () => Promise<Response>; readonly settle: (answered: Response | Error) => Promise<void> }
/** An answer that comes when the case says so. */
export function later(): Deferred {
  let resolve: (value: Response) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  const promise = new Promise<Response>((yes, no) => { resolve = yes; reject = no; });
  return {
    answers: () => promise,
    settle: async (answered) => {
      await act(async () => {
        if (answered instanceof Error) reject(answered);
        else resolve(answered);
        await promise.catch(() => undefined);
      });
    },
  };
}
