import type { ClerkProviderProps } from "@clerk/react";

type ClerkAppearance = NonNullable<ClerkProviderProps["appearance"]>;

export function isClerkGoogleSignInEnabled(): boolean {
  // Named outright: read through a variable, the build writes every setting it has into the script.
  return import.meta.env.VITE_CLERK_GOOGLE_SIGN_IN_ENABLED === "true";
}

export const VENVIEWER_CLERK_APPEARANCE = {
  variables: {
    colorPrimary: "#c98a5b",
    colorBackground: "#08100f",
    colorDanger: "#ff6f59",
    borderRadius: "8px",
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
  },
  elements: {
    card: {
      width: "100%",
      border: "1px solid rgba(201, 138, 91, 0.28)",
      background: "linear-gradient(180deg, rgba(13, 25, 24, 0.98), rgba(4, 9, 9, 0.98))",
      boxShadow: "none",
    },
    headerTitle: {
      color: "#fff7e8",
      fontWeight: "700",
    },
    headerSubtitle: {
      color: "rgba(246, 239, 224, 0.72)",
    },
    formFieldLabel: {
      color: "rgba(246, 239, 224, 0.82)",
      fontWeight: "700",
    },
    formFieldInput: {
      minHeight: "44px",
      borderColor: "rgba(82, 230, 224, 0.32)",
      background: "rgba(3, 9, 9, 0.88)",
      color: "#fff7e8",
    },
    formButtonPrimary: {
      minHeight: "44px",
      background: "linear-gradient(135deg, #dca475, #bd8430)",
      color: "#120e08",
      fontWeight: "700",
      boxShadow: "0 12px 28px rgba(189, 132, 48, 0.22)",
    },
    footer: {
      background: "rgba(255, 255, 255, 0.035)",
      color: "rgba(246, 239, 224, 0.72)",
    },
    footerActionLink: {
      color: "#dca475",
      fontWeight: "700",
    },
    dividerText: {
      color: "rgba(246, 239, 224, 0.6)",
    },
    socialButtonsBlockButton: {
      display: isClerkGoogleSignInEnabled() ? "flex" : "none",
      minHeight: "44px",
      border: "1px solid rgba(82, 230, 224, 0.32)",
      borderRadius: "8px",
      background: "linear-gradient(180deg, rgba(7, 19, 19, 0.96), rgba(4, 11, 11, 0.98))",
      color: "#fff7e8",
      boxShadow: "inset 0 0 0 1px rgba(255, 255, 255, 0.05)",
      fontWeight: "700",
    },
    socialButtonsBlockButtonText: {
      color: "#fff7e8",
      fontWeight: "700",
    },
    dividerRow: {
      display: isClerkGoogleSignInEnabled() ? "flex" : "none",
    },
  },
} satisfies ClerkAppearance;

/** Account pages use the current ivory and forest venue-workspace palette. */
export const VENVIEWER_ACCOUNT_APPEARANCE = {
  variables: {
    colorPrimary: "#24493e", colorBackground: "#fbf8f0", colorForeground: "#24493e",
    colorMutedForeground: "#526657", colorInputForeground: "#24493e", colorInput: "#fffdf8",
    colorDanger: "#9b3a2b", borderRadius: "10px", fontFamily: "Inter, system-ui, sans-serif",
  },
  elements: {
    card: { width: "100%", background: "#fbf8f0", boxShadow: "none" },
    formFieldInput: { minHeight: "44px", color: "#24493e", background: "#fffdf8" },
    formButtonPrimary: { minHeight: "44px", color: "#fffdf8", background: "#24493e" },
    socialButtonsBlockButton: { display: isClerkGoogleSignInEnabled() ? "flex" : "none", minHeight: "44px" },
    dividerRow: { display: isClerkGoogleSignInEnabled() ? "flex" : "none" },
  },
} satisfies ClerkAppearance;
