import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { SignUp } from "@clerk/react";
import { isClerkGoogleSignInEnabled, VENVIEWER_ACCOUNT_APPEARANCE as VENVIEWER_CLERK_APPEARANCE } from "../components/auth/clerk-appearance.js";
import { useAuthStore } from "../stores/auth-store.js";
import { getDefaultRoute } from "../lib/role-routing.js";
import { SignInPlace } from "../components/auth/SignInPlace.js";
import { authRouteWithReturnTo, getAuthReturnTo } from "../lib/auth-return.js";
import "./AuthPage.css";

export function RegisterPage(): React.ReactElement {
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = getAuthReturnTo(location.search);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const authPageClassName = isClerkGoogleSignInEnabled()
    ? "auth-page auth-page--social-enabled"
    : "auth-page auth-page--social-disabled";

  useEffect(() => {
    document.title = "Create account - Venviewer";
  }, []);

  useEffect(() => {
    if (isAuthenticated && user !== null) {
      void navigate(returnTo ?? getDefaultRoute(user.role, user.platformRole), { replace: true });
    }
  }, [isAuthenticated, user, navigate, returnTo]);

  return (
    <main className={authPageClassName} aria-label="Account access">
      <section className="auth-page__context" aria-label="Venviewer account context">
        <div className="auth-page__brand">
          Venviewer
        </div>
        <h1 className="auth-page__title">
          Create an account.
        </h1>
        <p className="auth-page__copy">
          Use the email address your venue invited.
        </p>
      </section>
      <section className="auth-page__form-shell" aria-label="Secure account creation form">
        <SignInPlace loading="Loading secure account creation." unavailable="Secure account creation is unavailable.">
          <SignUp appearance={VENVIEWER_CLERK_APPEARANCE} routing="hash"
            signInUrl={returnTo === null ? "/login" : authRouteWithReturnTo("/login", returnTo)}
            fallbackRedirectUrl={returnTo ?? "/app"} />
        </SignInPlace>
      </section>
    </main>
  );
}
