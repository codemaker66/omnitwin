import {
  buildClerkJSScriptAttributes,
  buildClerkUIScriptAttributes,
  clerkJSScriptUrl,
  clerkUIScriptUrl,
} from "@clerk/react/internal";

// ---------------------------------------------------------------------------
// The sign-in form comes from Clerk's own host in steps: ClerkProvider mounts,
// asks for Clerk's script, then for its form's, then opens a second connection
// to ask who is signed in. One after the other, that is most of the second the
// form takes to appear. These are the same two scripts and the same connection,
// asked for together the moment the page is opened.
//
// Not before, for a browser that has never been to sign-in: asking for them
// tells Clerk the address of the visitor's device, and most of the front door's
// visitors only pass the "Log in" link. The privacy page says that Clerk has to
// do with people who sign in (LegalPage.tsx), so nobody else is sent there. The
// router keeps that rule (SignInForm, hasBeenToSignIn).
//
// The tags are the ones Clerk's server-side packages write: its loader looks
// for them before adding its own, and replaces one that failed. Its own carry
// no such mark, and it takes them away once they have run: what a script leaves
// on the window then says that it has been here. A second copy changes nothing,
// but a phone's processor would be busy with it just as the form is to appear.
// Running them signs nobody in and sends nothing: that starts with
// ClerkProvider, on the page itself.
// ---------------------------------------------------------------------------

function addScript(marker: string, leaves: string, src: string, attributes: Readonly<Record<string, string>>): void {
  if (leaves in window) return;
  if (Array.from(document.scripts).some((present) => present.src === src || present.hasAttribute(marker))) return;
  const script = document.createElement("script");
  script.async = true;
  script.crossOrigin = "anonymous";
  script.src = src;
  script.setAttribute(marker, "true");
  for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value);
  // One that did not come is no use to the page that opens minutes later:
  // without it, that page asks again.
  script.addEventListener("error", () => { script.remove(); }, { once: true });
  document.head.append(script);
}

/** Asks for Clerk's scripts, and for the connection its answers come over,
 *  before ClerkProvider mounts. Nothing for a key that names no Clerk host (a
 *  build with a stand-in key): the provider reports that one itself. */
export function requestClerkScripts(publishableKey: string): void {
  const options = { publishableKey };
  let clerk: string;
  let form: string;
  try {
    clerk = clerkJSScriptUrl(options);
    form = clerkUIScriptUrl(options);
  } catch {
    return;
  }
  // With no host in the key the address reads "https:///npm/…".
  if (!/^https:\/\/[^/]+\//u.test(clerk)) return;
  const { origin } = new URL(clerk);
  if (document.querySelector(`link[rel="preconnect"][href="${origin}"]`) === null) {
    // Its answers carry the session cookie, so they never share the scripts' connection.
    const link = document.createElement("link");
    link.rel = "preconnect";
    link.href = origin;
    link.crossOrigin = "use-credentials";
    document.head.append(link);
  }
  addScript("data-clerk-js-script", "Clerk", clerk, buildClerkJSScriptAttributes(options));
  addScript("data-clerk-ui-script", "__internal_ClerkUICtor", form, buildClerkUIScriptAttributes(options));
}
