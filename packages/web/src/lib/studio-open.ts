import { z } from "zod";

// ---------------------------------------------------------------------------
// Whether Studio's pages are open on this site, for anything that would lead
// somebody there.
//
// From the release that puts Studio's pages on this site, every build writes
// /studio/state.json with the state it left /studio/ in: {"studio":"open"} only
// when Studio's page, its pictures and the bridge are all there, else
// {"studio":"closed"}. The app was bundled before that is known, and an older
// page of the app may ask a newer site, so the answer is read when it is needed
// and is never built in.
//
// Only that one answer means open. A missing file, the app's own page in its
// place, an answer that is cut short, no connection and no answer in time all
// mean that nobody is led there: the planner they are in goes on as it is.
// ---------------------------------------------------------------------------

export const STUDIO_STATE_ADDRESS = "/studio/state.json";

/** How long somebody waits for the answer before the page they are on goes on without it. */
export const STUDIO_ANSWER_LIMIT_MS = 3_000;

const openAnswer = z.object({ studio: z.literal("open") });

/**
 * Asks once, and answers within the limit. It never throws. It is one small request, so ask it only for a plan that
 * belongs in Studio:
 *
 *   if (plan.openIn === "studio" && !keptOnThisDevice && await isStudioOpen()) window.location.replace(studioPlanAddress(plan.id));
 */
export async function isStudioOpen(limitMs: number = STUDIO_ANSWER_LIMIT_MS): Promise<boolean> {
  const limit = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<false>((resolve) => {
    timer = setTimeout(() => { limit.abort(); resolve(false); }, limitMs);
  });
  const asked = async (): Promise<boolean> => {
    // The site's own answer now: not a kept copy of an earlier one, and not where a redirect leads.
    const response = await fetch(STUDIO_STATE_ADDRESS, { cache: "no-cache", redirect: "error", signal: limit.signal });
    if (!response.ok) return false;
    const answer: unknown = await response.json();
    return openAnswer.safeParse(answer).success;
  };
  try {
    return await Promise.race([asked().catch(() => false), tooLate]);
  } finally {
    clearTimeout(timer);
  }
}

/** A plan's own address in Studio. It is a page of its own, not a route of this app: leave for it with a page load. */
export function studioPlanAddress(planId: string): string {
  return `/studio/index.html?${new URLSearchParams({ plan: planId }).toString()}`;
}
