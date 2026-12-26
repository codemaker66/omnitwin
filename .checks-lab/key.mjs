// Prints the site's own publishable key, which every visitor's browser is sent, so that a build of ours can show the real sign-in form.
const site = "https://venviewer.com";
const text = async (path) => (await fetch(new URL(path, site))).text();
const find = (source) => /pk_live_[A-Za-z0-9+/=$]{12,}/u.exec(source)?.[0];
const page = await text("/");
const entries = [...page.matchAll(/\/assets\/[\w.-]+\.js/gu)].map((match) => match[0]);
let key;
for (const entry of new Set(entries)) {
  const source = await text(entry); key ??= find(source);
  const provider = /ClerkRouteProvider-[\w-]+\.js/u.exec(source)?.[0];
  if (key === undefined && provider !== undefined) key = find(await text(`/assets/${provider}`));
}
if (key === undefined) throw new Error("no key found on the site");
console.log(key);
