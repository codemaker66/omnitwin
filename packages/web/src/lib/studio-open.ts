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
// An address that only Studio opens has no other planner to go on in, so it asks
// further: whether the site has said no, or has said nothing yet.
// ---------------------------------------------------------------------------

export const STUDIO_STATE_ADDRESS = "/studio/state.json";

/** How long somebody waits for the answer before the page they are on goes on without it. */
export const STUDIO_ANSWER_LIMIT_MS = 3_000;

const openAnswer = z.object({ studio: z.literal("open") });

/** "unknown": no answer, none in time, half of one, or a server that is in trouble. Asking again may give another. */
export type StudioState = "open" | "closed" | "unknown";

declare global {
  interface Window {
    /** What the page's first script has asked the site already (home-route-preload-plugin.ts), by the same rule as below. */
    __vvStudioAsked?: { readonly at: number; readonly answer: Promise<StudioState> };
  }
}
/** After this it is an earlier answer, and not the site's own now. */
const ASKED_JUST_NOW_MS = 30_000;

/** Whoever asks first takes it up. After that the site is asked anew. */
function askedAtTheStart(): Promise<StudioState> | null {
  const asked = window.__vvStudioAsked;
  delete window.__vvStudioAsked;
  return asked !== undefined && Date.now() - asked.at < ASKED_JUST_NOW_MS ? asked.answer : null;
}

/** Asks once, and answers within the limit. It never throws. */
export async function askStudio(limitMs: number = STUDIO_ANSWER_LIMIT_MS): Promise<StudioState> {
  const limit = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<"unknown">((resolve) => {
    timer = setTimeout(() => { limit.abort(); resolve("unknown"); }, limitMs);
  });
  const asked = async (): Promise<StudioState> => {
    // The site's own answer now: not a kept copy of an earlier one, and not where a redirect leads.
    const response = await fetch(STUDIO_STATE_ADDRESS, { cache: "no-cache", redirect: "error", signal: limit.signal });
    if (!response.ok) return response.status >= 500 || response.status === 429 ? "unknown" : "closed";
    const words = await response.text();
    // A site without Studio's pages gives the app's own page in the file's place.
    if (words.trimStart().startsWith("<")) return "closed";
    const answer: unknown = JSON.parse(words);
    return openAnswer.safeParse(answer).success ? "open" : "closed";
  };
  try {
    return await Promise.race([(askedAtTheStart() ?? asked()).catch((): StudioState => "unknown"), tooLate]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * It is one small request, so ask it only for a plan that belongs in Studio:
 *
 *   if (plan.openIn === "studio" && !keptOnThisDevice && await isStudioOpen()) window.location.replace(studioPlanAddress(plan.id));
 */
export async function isStudioOpen(limitMs: number = STUDIO_ANSWER_LIMIT_MS): Promise<boolean> {
  return await askStudio(limitMs) === "open";
}

/** A plan's own address in Studio. It is a page of its own, not a route of this app: leave for it with a page load. */
export function studioPlanAddress(planId: string): string {
  return `/studio/index.html?${new URLSearchParams({ plan: planId }).toString()}`;
}
