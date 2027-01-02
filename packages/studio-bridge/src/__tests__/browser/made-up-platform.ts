import type { MakePlanLink } from "@omnitwin/types";
import type { PlanGuestsSaveRequest } from "@omnitwin/types/plan-guests";
import type { Asked } from "../../model/protocol/server.js";

/** One request as it left the page. */
export interface Sent { readonly method: string; readonly path: string; readonly headers: Headers; readonly init: RequestInit; readonly at: number }

/** What the platform is asked for, from the request alone. */
export function askedBy({ method, path, headers, init }: Sent): Asked {
  const auth = { token: headers.get("authorization")?.replace(/^Bearer /u, "") ?? null, claimSecret: headers.get("x-plan-claim-secret") };
  const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
  const [, root, ref = "", what] = path.split("/").map(decodeURIComponent);
  if (`${method} ${path}` === "GET /plans/new") return { what: "new-open" };
  if (`${method} ${path}` === "POST /plans") return { what: "make", auth, body: body as { id: string; venueSlug: string; spaceSlug: string } };
  if (root === "plans" && method === "PUT" && what === "guests") return { what: "guests", ref, auth, body: body as PlanGuestsSaveRequest };
  if (root === "plans" && method === "PUT" && what === "document") return { what: "save", ref, auth, saveId: headers.get("idempotency-key") ?? "", body };
  if (path === `/configurations/${encodeURIComponent(ref)}/review/withdraw`) return { what: "withdraw", ref, auth };
  if (path === `/configurations/${encodeURIComponent(ref)}/claim`) return { what: "claim", ref, auth: { ...auth, claimSecret: (body as { readonly claimSecret: string | null }).claimSecret } };
  if (path === `/configurations/${encodeURIComponent(ref)}/review/submit`) return { what: "send", ref, auth, key: headers.get("idempotency-key") ?? "", body };
  if (root === "plans" && what === "links") {
    const link = path.split("/")[4];
    return { what: "links", ref, auth, does: method === "GET" ? { what: "read" } : link === undefined ? { what: "make", body: body as MakePlanLink } : { what: "stop", link: decodeURIComponent(link) } };
  }
  if (root === "plans" && what?.startsWith("history") === true) {
    const revision = Number(path.split("/")[4]), { expectedRevision = 0 } = (body ?? {}) as { readonly expectedRevision?: number };
    if (path.endsWith("/bring-back")) return { what: "history", ref, auth, does: { what: "bring-back", revision, expectedRevision } };
    if (!Number.isNaN(revision)) return { what: "history", ref, auth, does: { what: "version", revision } };
    const query = new URLSearchParams(what.split("?")[1]);
    return { what: "history", ref, auth, does: { what: "list", before: query.has("before") ? Number(query.get("before")) : null, each: query.get("each") === "save" } };
  }
  if (root === "plans" && method === "GET") return { what: what === "state" || what === "paper" ? what : "load", ref, auth };
  throw new Error(`Nothing answers ${method} ${path}`);
}
