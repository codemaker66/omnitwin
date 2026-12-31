import { useId, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { resolveRotaTimeZone, type NextSetupSheets } from "@omnitwin/types";
import { sheetHref } from "../../../pages/hallkeeper/lib/day-board-sheet.js";
import { nearDayWords } from "./enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// The setup sheets of the venue's next seven days, on the first screen after
// signing in (T-1159): whoever is rung about Saturday's wedding has its sheet
// one press away. A short way and not a duty: with none to name, none read,
// or a read that failed there is nothing here, and the Day Board is in the
// header as ever.
// ---------------------------------------------------------------------------

/** "And 3 more on the Day Board"; null with no more. */
function restWords(more: number | null): string | null {
  if (more === 0) return null;
  return more === null ? "The Day Board has the rest" : `And ${more.toLocaleString("en-GB")} more on the Day Board`;
}

export function NextSheets({ answer, nowMs }: { readonly answer: NextSetupSheets; readonly nowMs: number }): ReactElement | null {
  const headingId = useId();
  const zone = resolveRotaTimeZone(answer.timeZone);
  const rows = answer.sheets.flatMap((sheet) => {
    const when = nearDayWords(sheet.startsAt, nowMs, zone);
    // Over since it was read: the desk may stand open all day.
    if (when === null || Date.parse(sheet.endsAt) <= nowMs) return [];
    const place = sheet.layout === null ? [sheet.room] : [sheet.room, sheet.layout];
    return [{
      key: `${sheet.configurationId} ${sheet.eventId}`,
      href: sheetHref(sheet.configurationId, sheet.eventId),
      where: [when.short, ...place].join(" · "),
      title: sheet.title,
      spoken: `Setup sheet: ${[sheet.title, when.spoken, ...place].join(", ")}`,
    }];
  });
  if (rows.length === 0) return null;
  const rest = restWords(answer.more);
  return (
    <section className="enq-section enq-sheets" aria-labelledby={headingId}>
      <h3 id={headingId}>Setup sheets, next seven days</h3>
      <ul>
        {rows.map(({ key, href, where, title, spoken }) => (
          <li key={key}>
            <Link to={href} aria-label={spoken}>
              <span>{where}</span>
              <strong>{title}</strong>
            </Link>
          </li>
        ))}
      </ul>
      {rest !== null && <Link className="enq-sheets__rest" to="/hallkeeper/today">{rest}</Link>}
    </section>
  );
}
