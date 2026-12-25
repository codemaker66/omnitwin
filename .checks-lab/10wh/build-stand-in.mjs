// Builds the site of one checkout as the live one is built, with a stand-in for the sign-in provider's browser library: somebody made up is signed in, and their token
// comes from the measuring script. Everything of ours is the real code. Run from packages/web:  node build-stand-in.mjs --out=<folder>
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
for (const name of Object.keys(process.env)) if (/^(VITE_|SENTRY|VERCEL|CLERK|DATABASE|RAILWAY)/u.test(name)) Reflect.deleteProperty(process.env, name);
Object.assign(process.env, { VITE_CLERK_PUBLISHABLE_KEY: "pk_live_localbuildcheck", VITE_API_URL: "https://api.localhost:5612" });
const need = createRequire(join(process.cwd(), "package.json"));
const vite = await import(pathToFileURL(join(dirname(need.resolve("vite/package.json")), "dist/node/index.js")).href);
const STAND_IN = `
import { Fragment, createElement } from "react";
const user = { id: "user_made_up_1_7", primaryEmailAddress: { emailAddress: "team1.7@example.test", verification: { status: "verified" } }, emailAddresses: [], publicMetadata: {}, fullName: "Team 7", firstName: "Team" };
const getToken = () => window.__madeUpToken();
const clerk = { status: "ready", loaded: true, user, session: { id: "sess_made_up_7", getToken }, client: { signedInSessions: [], removeSessions: async () => {} }, setActive: async () => {}, signOut: async () => {}, openUserProfile() {}, addListener: () => () => {} };
export const ClerkProvider = ({ children }) => createElement(Fragment, null, children);
export const ClerkLoaded = ClerkProvider, Show = ClerkProvider;
export const ClerkLoading = () => null, ClerkFailed = () => null, SignIn = () => null, SignUp = () => null, OAuthConsent = () => null;
export const useUser = () => ({ isLoaded: true, isSignedIn: true, user });
export const useAuth = () => ({ isLoaded: true, isSignedIn: true, userId: user.id, getToken });
export const useClerk = () => clerk;
`;
await vite.build({ root: process.cwd(), envDir: join(process.cwd(), "no-such-folder"), logLevel: "warn", build: { outDir: args.out, emptyOutDir: true, copyPublicDir: false },
  plugins: [{ name: "sign-in-stand-in", enforce: "pre", resolveId: (id) => id === "@clerk/react" ? "\0sign-in-stand-in" : undefined, load: (id) => id === "\0sign-in-stand-in" ? STAND_IN : undefined }] });
console.log(`built ${args.out}`);
