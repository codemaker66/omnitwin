import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { isAPageOfItsOwn } from "../lib/auth-return.js";
import { getDefaultRoute } from "../lib/role-routing.js";
import { useAuthStore } from "../stores/auth-store.js";

/**
 * Once somebody is signed in, they go to the page they were on their way to, or to the first page of their role.
 * Gives the address while that page is being loaded: it takes a moment, or longer on a slow line, and the screen says so.
 */
export function useReturnOnceSignedIn(returnTo: string | null): string | null {
  const navigate = useNavigate();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const loading = isAuthenticated && user !== null && returnTo !== null && isAPageOfItsOwn(returnTo) ? returnTo : null;
  // Asked for once: the account is read more than once around a sign-in, and a second request would begin the load afresh.
  const asked = useRef<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated || user === null) return;
    if (loading === null) {
      void navigate(returnTo ?? getDefaultRoute(user.role, user.platformRole), { replace: true });
      return;
    }
    if (asked.current === loading) return;
    asked.current = loading;
    window.location.replace(loading);
  }, [isAuthenticated, user, navigate, returnTo, loading]);

  return loading;
}
