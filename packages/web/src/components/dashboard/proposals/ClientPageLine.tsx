import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import type { DeskProposal } from "../../../api/proposals.js";
import { EVENT_WRITE_ROLES, hasRole } from "../../../lib/role-capabilities.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { clientPageHref } from "../../shared/client-page/client-page-link.js";

/**
 * On an accepted proposal, the way to its event's "The client's own page",
 * where the client is let in and where it is read who can open it. It stands
 * for whoever may let somebody in, and does nothing here itself.
 */
export function ClientPageLine({ proposal }: { readonly proposal: DeskProposal }): ReactElement | null {
  const user = useAuthStore((state) => state.user);
  const lets = user !== null && (user.platformRole === "admin" || (user.venueId === proposal.venueId && hasRole(EVENT_WRITE_ROLES, user.role)));
  const eventId = proposal.eventId ?? null;
  if (!lets || proposal.status !== "accepted" || eventId === null) return null;
  return (
    <p className="pr-client-page">
      <span>The client can open their event’s page once you let them in.</span>
      <Link className="enq-quiet" to={clientPageHref(eventId)}>Let them in, or see who can open it <ArrowUpRight size={14} aria-hidden="true" /></Link>
    </p>
  );
}
