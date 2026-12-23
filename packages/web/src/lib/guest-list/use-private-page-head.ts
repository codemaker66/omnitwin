import { useEffect } from "react";

/** What the site asks for on every other page (vercel.json, Referrer-Policy). */
const SITE_REFERRER_POLICY = "strict-origin-when-cross-origin";

function referrerPolicy(content: string): HTMLMetaElement {
  const meta = document.createElement("meta");
  meta.name = "referrer";
  meta.content = content;
  return meta;
}

/**
 * A private page: it has a title, is never indexed, and its address is never
 * sent on as a referrer. As the page is left, all three are as they were: a
 * browser keeps the last policy a tag gave after that tag has gone, so the
 * site's own is given again.
 */
export function usePrivatePageHead(title: string): void {
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => { document.title = before; };
  }, [title]);
  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex, nofollow";
    const referrer = referrerPolicy("no-referrer");
    document.head.append(robots, referrer);
    return () => {
      robots.remove();
      referrer.remove();
      const site = referrerPolicy(SITE_REFERRER_POLICY);
      document.head.append(site);
      site.remove();
    };
  }, []);
}
