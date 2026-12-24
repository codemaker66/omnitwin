// A made-up sign-in token for a stack started with --clerk. It is worth something only to that stack: the key was made for it.
//   import { tokenFor } from "<bench>/token.mjs";  tokenFor(3623, 1, 17)  -> venue 1, team member 17
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { HOME } from "./home.mjs";

const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const keys = new Map();

/** `email: true` puts the confirmed e-mail in the token itself, as a customised session token would. */
export function tokenFor(port, venue, member, { seconds = 60, email = false, kid = "made-up-kid" } = {}) {
  if (!keys.has(port)) keys.set(port, readFileSync(`${HOME}/bench/made-up-signing-key-${port}.pem`, "utf8"));
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    sub: `user_made_up_${venue}_${member}`, iss: "https://clerk.made-up.test", sid: `sess_made_up_${member}`, iat: now - 5, nbf: now - 5, exp: now + seconds,
    ...(email ? { email: `team${venue}.${member}@example.test`, email_verified: true } : {}),
  };
  const words = `${b64({ alg: "RS256", kid, typ: "JWT" })}.${b64(claims)}`;
  return `${words}.${createSign("RSA-SHA256").update(words).sign(keys.get(port), "base64url")}`;
}

if (process.argv[2] !== undefined) process.stdout.write(tokenFor(Number(process.argv[2]), Number(process.argv[3] ?? 1), Number(process.argv[4] ?? 1), { seconds: 3000 }));
