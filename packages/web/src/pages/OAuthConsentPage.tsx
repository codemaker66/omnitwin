import { useEffect, type ReactElement } from "react";
import { OAuthConsent, Show } from "@clerk/react";
import { SignInPlace } from "../components/auth/SignInPlace.js";
import "./OAuthConsentPage.css";

const REFERRER_META_SELECTOR = 'meta[name="referrer"]';
const OAUTH_CONSENT_REFERRER_POLICY = "strict-origin-when-cross-origin";

const OAUTH_CONSENT_APPEARANCE = {
  variables: {
    colorPrimary: "#c98a5b",
    colorBackground: "#050807",
    colorText: "#fff7e8",
    colorTextSecondary: "rgba(246, 239, 224, 0.72)",
    colorDanger: "#ff6f59",
    borderRadius: "8px",
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
  },
  elements: {
    card: {
      border: "1px solid rgba(201, 138, 91, 0.28)",
      boxShadow: "none",
    },
  },
} as const;

function useStrictConsentReferrerPolicy(): void {
  useEffect(() => {
    document.title = "OAuth consent - Venviewer";

    const existing = document.head.querySelector<HTMLMetaElement>(REFERRER_META_SELECTOR);
    const previousContent = existing?.content ?? null;
    const meta = existing ?? document.createElement("meta");
    if (existing === null) {
      meta.name = "referrer";
      document.head.append(meta);
    }
    meta.content = OAUTH_CONSENT_REFERRER_POLICY;

    return () => {
      if (existing !== null && previousContent !== null) {
        existing.content = previousContent;
        return;
      }
      meta.remove();
    };
  }, []);
}

function SignedOutConsentState(): ReactElement {
  return (
    <div className="oauth-consent-page__status" role="status" aria-live="polite">
      <strong>Sign in required.</strong>
      <span>Sign in to Venviewer first, then return to the requesting application to review access.</span>
    </div>
  );
}

export function OAuthConsentPage(): ReactElement {
  useStrictConsentReferrerPolicy();

  return (
    <main className="oauth-consent-page" aria-label="Venviewer OAuth consent">
      <section className="oauth-consent-page__context" aria-label="Consent review context">
        <div className="oauth-consent-page__brand">Venviewer</div>
        <h1>Review access.</h1>
        <p>
          Check the application and requested access before approving.
        </p>
      </section>

      <section className="oauth-consent-page__shell" aria-label="OAuth consent decision">
        <SignInPlace loading="Loading secure consent." unavailable={<>
          <strong>Consent screen unavailable.</strong> Try again, or return to the requesting application.
        </>}>
          <Show when="signed-in" fallback={<SignedOutConsentState />}>
            <OAuthConsent appearance={OAUTH_CONSENT_APPEARANCE} />
          </Show>
        </SignInPlace>
      </section>
    </main>
  );
}
