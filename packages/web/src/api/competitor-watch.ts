import { z } from "zod";
import {
  COMPETITOR_CHANGED_SINCE_SEEN,
  COMPETITOR_SEEN_FIELDS,
  CompetitorNamesSchema,
  CompetitorWatchSchema,
  MarketContextSchema,
  PageCheckRunSchema,
  type CaptureCreateInput,
  type CompetitorCreate,
  type CompetitorNames,
  type CompetitorSeenField,
  type CompetitorUpdate,
  type CompetitorWatch,
  type MarketContext,
  type PageCheckPermission,
  type PageCheckRun,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// The competitor watch (routes/competitor-watch.ts): the venue's comp set,
// dated price captures, who won lost deals and the page-change check. Every
// write answers with the watch as it now stands, so the desk shows what is
// true after one round trip.
// ---------------------------------------------------------------------------

export type {
  CaptureCreateInput,
  Competitor,
  CompetitorCapture,
  CompetitorCreate,
  CompetitorNames,
  CompetitorUpdate,
  CompetitorWatch,
  MarketContext,
  MarketContextLine,
  PageCheckRun,
} from "@omnitwin/types";

const AfterWrite = z.object({ watch: CompetitorWatchSchema });
const AfterAdd = AfterWrite.extend({ id: z.uuid() });
const AfterChange = AfterWrite.extend({ checkReset: z.boolean() });
const AfterRun = AfterWrite.extend({ run: PageCheckRunSchema });

function base(venueId: string): string {
  return `/venues/${encodeURIComponent(venueId)}/competitor-watch`;
}

export async function getCompetitorWatch(venueId: string, signal?: AbortSignal): Promise<CompetitorWatch> {
  return api.get(base(venueId), CompetitorWatchSchema, signal);
}

/** The set by name, for "who won" when a deal is marked lost. */
export async function getCompetitorNames(venueId: string, signal?: AbortSignal): Promise<CompetitorNames> {
  return api.get(`${base(venueId)}/names`, CompetitorNamesSchema, signal);
}

/** Current figures for one year, beside a suggestion. */
export async function getMarketContext(venueId: string, year: number, signal?: AbortSignal): Promise<MarketContext> {
  return api.get(`${base(venueId)}/context?year=${String(year)}`, MarketContextSchema, signal);
}

export async function startSuggestedSet(venueId: string): Promise<CompetitorWatch> {
  return (await api.post(`${base(venueId)}/suggested`, {}, undefined, AfterWrite)).watch;
}

export async function addCompetitor(venueId: string, body: CompetitorCreate): Promise<{ readonly id: string; readonly watch: CompetitorWatch }> {
  return api.post(base(venueId), body, undefined, AfterAdd);
}

export async function changeCompetitor(venueId: string, competitorId: string, body: CompetitorUpdate): Promise<{ readonly checkReset: boolean; readonly watch: CompetitorWatch }> {
  return api.patch(`${base(venueId)}/${encodeURIComponent(competitorId)}`, body, AfterChange);
}

/** An API from before `seen` answers it with a 400 naming it as a key it does
 *  not know (its update schema is strict). Only that answer: any other 400 is
 *  a refusal like any other. */
function refusedSeenAsUnknownField(caught: unknown): boolean {
  if (!(caught instanceof ApiError) || caught.status !== 400 || caught.code !== "VALIDATION_ERROR") return false;
  const issues: unknown = caught.details;
  return Array.isArray(issues) && issues.some((issue: unknown) => typeof issue === "object" && issue !== null
    && "code" in issue && issue.code === "unrecognized_keys"
    && "keys" in issue && Array.isArray(issue.keys) && issue.keys.includes("seen"));
}

/**
 * Saves a change that says what the person saw (`body.seen`). The web and the
 * API go live minutes apart, in either order: an API from before refuses the
 * word it does not know, and the change is sent once more without it, as it
 * used to be judged. It still sends only the fields the person changed.
 */
export async function changeCompetitorAsSeen(venueId: string, competitorId: string, body: CompetitorUpdate): Promise<{ readonly checkReset: boolean; readonly watch: CompetitorWatch }> {
  try {
    return await changeCompetitor(venueId, competitorId, body);
  } catch (caught) {
    if (body.seen === undefined || !refusedSeenAsUnknownField(caught)) throw caught;
    const { seen: _unknownToTheOlderApi, ...asBefore } = body;
    return changeCompetitor(venueId, competitorId, asBefore);
  }
}

/** A change refused because someone else changed one of its fields after the
 *  form read it: which fields, when, and the watch as it stands. */
export interface CompetitorChangedSinceSeen {
  readonly fields: readonly CompetitorSeenField[];
  readonly changedAt: string;
  readonly watch: CompetitorWatch;
}

const CompetitorChangedSinceSeenSchema = z.object({
  fields: z.array(z.enum(COMPETITOR_SEEN_FIELDS)),
  changedAt: z.string(),
  watch: CompetitorWatchSchema,
});

/** What such a refusal says, or null for any other failure. One whose
 *  details cannot be read is said without the fields, with the watch read
 *  again. */
export async function competitorChangedSinceSeen(
  caught: unknown,
  venueId: string,
  read: (venueId: string) => Promise<CompetitorWatch> = getCompetitorWatch,
): Promise<CompetitorChangedSinceSeen | null> {
  if (!(caught instanceof ApiError) || caught.code !== COMPETITOR_CHANGED_SINCE_SEEN) return null;
  const told = CompetitorChangedSinceSeenSchema.safeParse(caught.details);
  if (told.success) return told.data;
  return { fields: [], changedAt: "", watch: await read(venueId) };
}

export async function removeCompetitor(venueId: string, competitorId: string): Promise<CompetitorWatch> {
  return (await api.delete(`${base(venueId)}/${encodeURIComponent(competitorId)}`, AfterWrite)).watch;
}

export async function markReviewed(venueId: string, competitorId: string): Promise<CompetitorWatch> {
  return (await api.post(`${base(venueId)}/${encodeURIComponent(competitorId)}/reviewed`, {}, undefined, AfterWrite)).watch;
}

/**
 * Allows the weekly check, naming the website and page the person read the
 * terms and robots.txt of. An address changed since is refused, with the
 * watch as it stands (competitorChangedSinceSeen). An API from before
 * refuses the word it does not know, and the permission is sent once more
 * without it, judged as it used to be: on the address as it stands.
 */
export async function allowPageCheck(venueId: string, competitorId: string, seen?: PageCheckPermission["seen"]): Promise<CompetitorWatch> {
  const allow = async (body: PageCheckPermission): Promise<CompetitorWatch> =>
    (await api.put(`${base(venueId)}/${encodeURIComponent(competitorId)}/page-check`, body, AfterWrite)).watch;
  if (seen === undefined) return allow({ termsRead: true, robotsRead: true });
  try {
    return await allow({ termsRead: true, robotsRead: true, seen });
  } catch (caught) {
    if (!refusedSeenAsUnknownField(caught)) throw caught;
    return allow({ termsRead: true, robotsRead: true });
  }
}

export async function stopPageCheck(venueId: string, competitorId: string): Promise<CompetitorWatch> {
  return (await api.delete(`${base(venueId)}/${encodeURIComponent(competitorId)}/page-check`, AfterWrite)).watch;
}

export async function dismissPageChange(venueId: string, competitorId: string): Promise<CompetitorWatch> {
  return (await api.post(`${base(venueId)}/${encodeURIComponent(competitorId)}/page-change/dismissal`, {}, undefined, AfterWrite)).watch;
}

export async function recordCapture(venueId: string, competitorId: string, body: CaptureCreateInput): Promise<{ readonly id: string; readonly watch: CompetitorWatch }> {
  return api.post(`${base(venueId)}/${encodeURIComponent(competitorId)}/captures`, body, undefined, AfterAdd);
}

export async function markSourceGone(venueId: string, competitorId: string, captureId: string): Promise<CompetitorWatch> {
  return (await api.post(`${base(venueId)}/${encodeURIComponent(competitorId)}/captures/${encodeURIComponent(captureId)}/source-gone`, {}, undefined, AfterWrite)).watch;
}

export async function checkPagesNow(venueId: string): Promise<{ readonly run: PageCheckRun; readonly watch: CompetitorWatch }> {
  return api.post(`${base(venueId)}/page-checks`, {}, undefined, AfterRun);
}

const KeptFilesSchema = z.array(z.object({ id: z.string(), readUrl: z.string().nullable() }));

/** Short-lived links to the screenshots kept with a competitor's figures,
 *  by file, through the existing upload listing; a file with no link is
 *  kept but cannot be opened here (storage not configured). */
export async function getEvidenceLinks(competitorId: string, signal?: AbortSignal): Promise<ReadonlyMap<string, string | null>> {
  const files = await api.get(`/uploads/competitor_watch/${encodeURIComponent(competitorId)}`, KeptFilesSchema, signal);
  return new Map(files.map((file) => [file.id, file.readUrl]));
}
