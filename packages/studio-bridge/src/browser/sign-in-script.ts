import type { SignInLibrary } from "./sign-in.js";

// ---------------------------------------------------------------------------
// The sign-in library, brought into a page that has nothing of the web
// application's: the same script, from the same address, as the web
// application's own provider loads (@clerk/shared, loadClerkJsScript).
// ---------------------------------------------------------------------------

/** The library's version that @clerk/react 6 asks for. */
const MAJOR = "6";

/** The host the library is served from, which the public key names: base64 of the host and a dollar sign, after "pk_live_" or "pk_test_". Null for a key that is none. */
export function signInHost(publicKey: string): string | null {
  const coded = /^pk_(?:live|test)_([A-Za-z0-9+/_=-]+)$/u.exec(publicKey)?.[1];
  if (coded === undefined) return null;
  try {
    const host = atob(coded.replaceAll("-", "+").replaceAll("_", "/"));
    return /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\$$/iu.test(host) ? host.slice(0, -1) : null;
  } catch {
    return null;
  }
}

export interface ScriptPage {
  readonly document: Pick<Document, "createElement"> & { readonly head: Pick<HTMLHeadElement, "append"> };
  /** Where the script leaves its object. */
  readonly library: () => SignInLibrary | undefined;
}

/** Null for a key that names no host: such a page can only be one where nobody is signed in. */
export function signInScript(publicKey: string, page: ScriptPage): (() => Promise<SignInLibrary>) | null {
  const host = signInHost(publicKey);
  if (host === null) return null;
  let tries = 0;
  return () => new Promise<SignInLibrary>((resolve, reject) => {
    const there = page.library();
    if (there !== undefined) {
      resolve(there);
      return;
    }
    const script = page.document.createElement("script");
    const failed = (): void => {
      script.remove();
      reject(new Error("The sign-in library did not load"));
    };
    // Safari keeps a script that broke off half way for as long as the tab lives, and asks for it no more: each later try
    // has an address of its own.
    script.src = `https://${host}/npm/@clerk/clerk-js@${MAJOR}/dist/clerk.browser.js${tries === 0 ? "" : `?again=${String(tries)}`}`;
    tries += 1;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.setAttribute("data-clerk-publishable-key", publicKey);
    script.addEventListener("error", failed);
    script.addEventListener("load", () => {
      const library = page.library();
      if (library === undefined) failed();
      else resolve(library);
    });
    page.document.head.append(script);
  });
}
