import {
  SheetPaperCheckResultSchema,
  isIssuedPaperQuery,
  type SheetPaperCheckQuery,
  type SheetPaperCheckResult,
} from "@omnitwin/types";
import { api } from "./client.js";

/**
 * Ask whether a printed hallkeeper sheet is current. Public: no sign-in, and
 * the answer is version state, and whether a copy's lines and hours still stand,
 * only (packages/api/src/routes/public-sheet-check.ts). Only the link's own
 * identifiers are sent, with the marks of the printed hours and lines when it
 * carries them; the paper's printed time stays here.
 */
export function checkSheetPaper(query: SheetPaperCheckQuery, signal?: AbortSignal): Promise<SheetPaperCheckResult> {
  const params = new URLSearchParams(isIssuedPaperQuery(query)
    ? { s: query.s, v: String(query.v), h: query.h, ...(query.t === undefined ? {} : { t: query.t }), ...(query.l === undefined ? {} : { l: query.l }) }
    : { c: query.c });
  return api.get(`/public/sheet-check?${params.toString()}`, SheetPaperCheckResultSchema, signal);
}
