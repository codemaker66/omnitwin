import { ClerkProvider } from "@clerk/react";
import type { ReactElement, ReactNode } from "react";
import { ClerkAuthBridge } from "./ClerkAuthBridge.js";
import { WorkspaceAccessGate } from "./WorkspaceAccessGate.js";
import { isE2EAuthBypassEnabled } from "../../lib/e2e-auth-bypass.js";
import { VENVIEWER_CLERK_APPEARANCE } from "./clerk-appearance.js";
import { VENVIEWER_CLERK_LOCALIZATION } from "./clerk-localization.js";
import { requestClerkScripts } from "./clerk-scripts.js";

interface ClerkRouteProviderProps {
  readonly children: ReactNode;
}

declare const __VENVIEWER_CLERK_PUBLISHABLE_KEY__: string | undefined;

function injectedClerkPublishableKey(): string | undefined {
  if (typeof __VENVIEWER_CLERK_PUBLISHABLE_KEY__ === "string") {
    const trimmed = __VENVIEWER_CLERK_PUBLISHABLE_KEY__.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return undefined;
}

function clerkPublishableKey(): string {
  const key = injectedClerkPublishableKey() ?? import.meta.env["VITE_CLERK_PUBLISHABLE_KEY"];
  if ((key === undefined || key === "") && import.meta.env.PROD) {
    throw new Error(
      "VITE_CLERK_PUBLISHABLE_KEY is required in production builds. " +
      "Set it in your .env or deployment environment.",
    );
  }
  return key ?? "";
}

/** Asks for the sign-in form's scripts before the page that shows it mounts the provider. */
export function requestSignInForm(): void {
  if (!isE2EAuthBypassEnabled()) requestClerkScripts(clerkPublishableKey());
}

function Clerk({ children }: { readonly children?: ReactNode }): ReactElement {
  return (
    <ClerkProvider
      publishableKey={clerkPublishableKey()}
      afterSignOutUrl="/"
      appearance={VENVIEWER_CLERK_APPEARANCE}
      localization={VENVIEWER_CLERK_LOCALIZATION}
    >
      {children}
    </ClerkProvider>
  );
}

/**
 * Clerk at work behind a public page, for a browser that has been to sign-in
 * before (the router asks, lib/clerk-session-hint.ts): by the press on "Log in"
 * it has loaded and knows whether anyone is signed in, and only the form is
 * still to be drawn. Nothing on the screen, and nothing asked of our own API.
 * Clerk itself stays loaded when this page is left, and whatever failed here
 * is tried again by the provider of the page that opens.
 */
export function SignInAhead(): ReactElement | null {
  return isE2EAuthBypassEnabled() ? null : <Clerk />;
}

export function ClerkRouteProvider({ children }: ClerkRouteProviderProps): ReactElement {
  if (isE2EAuthBypassEnabled()) return <>{children}</>;

  return (
    <Clerk>
      <ClerkAuthBridge />
      <WorkspaceAccessGate>{children}</WorkspaceAccessGate>
    </Clerk>
  );
}
