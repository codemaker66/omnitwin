import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { SignIn } from "@clerk/react";
import { isClerkGoogleSignInEnabled, VENVIEWER_ACCOUNT_APPEARANCE as VENVIEWER_CLERK_APPEARANCE } from "../components/auth/clerk-appearance.js";
import { OpeningThePlanner } from "../components/auth/OpeningThePlanner.js";
import { SignInPlace } from "../components/auth/SignInPlace.js";
import { useReturnOnceSignedIn } from "../hooks/use-return-once-signed-in.js";
import { authRouteWithReturnTo, getAuthReturnTo } from "../lib/auth-return.js";
import "./AuthPage.css";

export function LoginPage(): React.ReactElement {
  const location = useLocation();
  const returnTo = getAuthReturnTo(location.search);
  const opening = useReturnOnceSignedIn(returnTo);
  const authPageClassName = isClerkGoogleSignInEnabled()
    ? "auth-page auth-page--social-enabled"
    : "auth-page auth-page--social-disabled";

  useEffect(() => {
    document.title = "Sign in - Venviewer";
  }, []);

  return (
    <main className={authPageClassName} aria-label="Account access">
      <section className="auth-page__context" aria-label="Venviewer sign in context">
        <div className="auth-page__brand">
          Venviewer
        </div>
        <h1 className="auth-page__title">
          Sign in.
        </h1>
      </section>
      <section className="auth-page__form-shell" aria-label="Secure sign in form">
        {opening !== null ? <OpeningThePlanner address={opening} /> : (
          <SignInPlace loading="Loading secure sign-in." unavailable="Secure sign-in is unavailable.">
            <SignIn appearance={VENVIEWER_CLERK_APPEARANCE} routing="hash"
              signUpUrl={returnTo === null ? "/register" : authRouteWithReturnTo("/register", returnTo)}
              fallbackRedirectUrl={returnTo ?? "/app"} />
          </SignInPlace>
        )}
      </section>
    </main>
  );
}
