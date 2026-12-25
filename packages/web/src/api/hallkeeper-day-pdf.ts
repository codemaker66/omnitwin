import { z } from "zod";
import { API_URL } from "../config/env.js";
import { getAuthToken } from "./client.js";

// ---------------------------------------------------------------------------
// The day's sheets as one PDF (T-696 F): the venue day's cover, then each
// event's setup sheet, from GET /hallkeeper/venues/:venueId/days/:date/sheet.
//
// A PDF is not JSON, so this bypasses the typed request helper and attaches
// the sign-in token itself, as the per-event sheet's download does
// (pages/HallkeeperPage.tsx). A refusal comes back as its status, code and
// words for the caller to say in its own words; a 200 that is not a PDF and a
// failed network both throw, so nothing is ever saved as a PDF that is not one.
// ---------------------------------------------------------------------------

export type DayPdfResult =
  | { readonly kind: "pdf"; readonly blob: Blob; readonly filename: string }
  | { readonly kind: "refused"; readonly status: number; readonly code: string | null; readonly message: string | null };

/** A refusal's body, as the API's error envelope sends it. A field of the
 *  wrong type reads as absent rather than failing the whole body. */
const RefusalBodySchema = z.object({
  error: z.string().trim().min(1).optional().catch(undefined),
  code: z.string().trim().min(1).optional().catch(undefined),
});

function dayPdfUrl(venueId: string, date: string): string {
  return `${API_URL}/hallkeeper/venues/${encodeURIComponent(venueId)}/days/${encodeURIComponent(date)}/sheet?download=true`;
}

/** The media type alone, lower case: "application/pdf" from "Application/PDF; x=y". */
function mediaType(header: string | null): string {
  return (header ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/** A name a browser may save under: the last path segment, without control
 *  characters; null when nothing is left. */
function savedName(raw: string): string | null {
  const name = Array.from(raw.split(/[\\/]/u).pop() ?? "").filter((char) => char >= " " && char !== "\u007f").join("").trim();
  return name === "" || name === "." || name === ".." ? null : name;
}

/** The server's filename from Content-Disposition (RFC 6266: `filename*` in
 *  UTF-8 first, then `filename`, quoted or bare), or the day's own name when
 *  the header is missing or names nothing. A cross-origin response shows the
 *  header only when the API exposes it, so the fallback is a real path. */
export function dayPdfFilename(header: string | null, date: string): string {
  const fallback = `the-day-${date}.pdf`;
  if (header === null) return fallback;
  const extended = /filename\*\s*=\s*utf-8''([^;\s]+)/iu.exec(header)?.[1];
  if (extended !== undefined) {
    try {
      const name = savedName(decodeURIComponent(extended));
      if (name !== null) return name;
    } catch {
      // A malformed escape names nothing; the plain filename may still.
    }
  }
  const plain = /(?:^|;)\s*filename\s*=\s*(?:"([^"]*)"|([^;\s"]+))/iu.exec(header);
  const name = savedName(plain?.[1] ?? plain?.[2] ?? "");
  return name ?? fallback;
}

async function refusalOf(res: Response): Promise<DayPdfResult> {
  let body: unknown = null;
  try {
    body = JSON.parse(await res.text());
  } catch {
    // Not JSON (a proxy's page, an empty body): no code and no words.
  }
  const parsed = RefusalBodySchema.safeParse(body);
  return {
    kind: "refused",
    status: res.status,
    code: parsed.success ? parsed.data.code ?? null : null,
    message: parsed.success ? parsed.data.error ?? null : null,
  };
}

/** Ask for the day's PDF. Aborting `signal` aborts the request and rejects. */
export async function fetchDayPdf(venueId: string, date: string, signal: AbortSignal): Promise<DayPdfResult> {
  const token = await getAuthToken();
  const headers: Record<string, string> = {};
  if (token !== null) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(dayPdfUrl(venueId, date), { headers, signal });
  if (!res.ok) return refusalOf(res);
  if (mediaType(res.headers.get("Content-Type")) !== "application/pdf") {
    throw new Error("The day's sheets response is not a PDF.");
  }
  const blob = await res.blob();
  return { kind: "pdf", blob, filename: dayPdfFilename(res.headers.get("Content-Disposition"), date) };
}
