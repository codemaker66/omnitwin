import { readyToConfirmPath } from "../api/confirm-rule.js";
import { calendarPath } from "../api/diary.js";
import { countPaths, enquiryListPath } from "../api/enquiries.js";
import { askPageAhead } from "../api/client.js";
import { forgetAnswersAhead, peekAhead } from "../api/answers-ahead.js";
import { operatingSettingsPath } from "../api/operating-settings.js";
import { firstPageWindow } from "../components/dashboard/enquiry-list-paging.js";
import { boardRange } from "../pages/diary/lib/board-time.js";
import { TRAY_FIRST_PAGE } from "../pages/diary/lib/open-enquiries.js";
import { boardDayAnchorMs, boardDayRange } from "../pages/hallkeeper/lib/board-day.js";
import { firstBoundaryHour, forgetBoundaryHours, noteBoundaryHour } from "../pages/hallkeeper/lib/boundary-hours.js";
import { useAuthStore, type AuthUser } from "../stores/auth-store.js";
import { correctedNowMs } from "./clock-offset.js";
import { listPendingProgress } from "./progress-sync-queue.js";
import { DIARY_WRITE_ROLES, hasRole } from "./role-capabilities.js";
import { progressPath, setupSheetPath } from "./sheet-progress.js";

// ---------------------------------------------------------------------------
// What each staff page asks first when it opens plainly, asked as its link
// goes down (api/answers-ahead.ts keeps the answers for it). Only the pages of
// the header and its More menu, as those links open them, and a layout's setup
// sheet: any other address that names a day, a filter or a record is left to
// its page.
//
// The page still asks everything itself. A line here that no longer matches
// what the page asks costs a request and gains nothing, so
// __tests__/staff-questions-ahead.test.tsx opens each page and compares.
// ---------------------------------------------------------------------------

/** Who asks, and as what: an answer is theirs, for that venue and that role. */
function asker(user: AuthUser | null): string {
  return user === null ? "" : [user.id, user.venueId, user.role, user.platformRole].join("|");
}
// Signed out, someone else signed in, or moved to another venue: what was asked
// before goes at once. (Each answer is also held to the sign-in it was given to,
// but a person keeps theirs when their venue changes.)
useAuthStore.subscribe((now, before) => {
  if (asker(now.user) === asker(before.user)) return;
  forgetAnswersAhead();
  forgetBoundaryHours();
});

function dayBoardCalendar(venueId: string, boundaryHour: number): string {
  const range = boardDayRange(boardDayAnchorMs(correctedNowMs(), boundaryHour), boundaryHour);
  return calendarPath(venueId, new Date(range.fromMs).toISOString(), new Date(range.toMs).toISOString());
}

/** The hour in an answer about the venue's settings; 0 for a venue with none. */
function boundaryHourIn(answer: unknown): number | null {
  if (typeof answer !== "object" || answer === null || !("data" in answer)) return null;
  const { data } = answer;
  if (data === null) return 0;
  return typeof data === "object" && "dayBoundaryHour" in data && typeof data.dayBoundaryHour === "number" ? data.dayBoundaryHour : null;
}

/** The hour the venue's day runs to places the Day Board's range. Not known
 *  yet, it is the one that a board begins with too, which therefore asks for
 *  the same range and finds it answered (with an hour of its own it asked twice
 *  more: 0.1 s on a phone); if the settings then say another, that range is
 *  asked for as well. The page of a venue outside this time zone asks for its
 *  own day itself. */
function askDayBoard(venueId: string): void {
  const settings = operatingSettingsPath(venueId);
  const hour = firstBoundaryHour(venueId);
  const askMore = askPageAhead([`/venues/${venueId}`, settings, dayBoardCalendar(venueId, hour)]);
  void peekAhead(settings).then((answer) => {
    const read = boundaryHourIn(answer);
    if (read === null) return;
    noteBoundaryHour(venueId, read);
    if (hour !== read) askMore([dayBoardCalendar(venueId, read)]);
  });
}

/** A layout's setup sheet (pages/HallkeeperPage.tsx). */
const SETUP_SHEET = /^\/hallkeeper\/([0-9a-f-]{36})$/iu;

/** The sheet, and its shared checks once this device has said that none of its
 *  own wait here to be sent. Where some do, the page asks for the shared ones
 *  itself, after it has read the device's: one that is sent in between would
 *  be in neither. */
function askSetupSheet(configId: string, eventId: string | null): void {
  const askMore = askPageAhead([setupSheetPath(configId, eventId)]);
  void listPendingProgress().then((waiting) => {
    if (waiting.every((tick) => tick.configId !== configId)) askMore([progressPath(configId, eventId)]);
  }, () => undefined);
}

function diaryQuestions(venueId: string): readonly string[] {
  const week = boardRange(correctedNowMs(), "week");
  return [
    calendarPath(venueId, new Date(week.fromMs).toISOString(), new Date(week.toMs).toISOString()),
    enquiryListPath({ ...TRAY_FIRST_PAGE, venueId }),
  ];
}

/** The desk that an address of the dashboard opens, by its name there (?view=). */
const deskAt = (query: URLSearchParams): string => query.get("view") ?? "enquiries";

/** By that name. */
const DESK_QUESTIONS: Readonly<Record<string, (venueId: string, role: string | undefined) => readonly string[]>> = {
  // Whoever confirms bookings is shown the one that is ready with the list, so
  // that it does not come after it and have to wait for a press (T-1116).
  enquiries: (venueId, role) => [
    enquiryListPath({ order: "created_desc", ...firstPageWindow() }), ...countPaths(),
    ...(hasRole(DIARY_WRITE_ROLES, role) ? [readyToConfirmPath(venueId)] : []),
  ],
  search: () => ["/clients/upcoming", "/clients/recent"],
  proposals: () => ["/proposals/desk?limit=50&offset=0"],
  pipeline: () => ["/crm/pipeline?limit=50&order=due"],
  settings: (venueId) => [`/venues/${venueId}`],
};

/** Asks what the page at this address will ask first, if it is one of these. */
export function askStaffPageAhead(address: URL): void {
  const user = useAuthStore.getState().user;
  const venueId = user?.venueId ?? null;
  if (venueId === null) return;
  const layout = SETUP_SHEET.exec(address.pathname)?.[1];
  if (layout !== undefined) askSetupSheet(layout, address.searchParams.get("eventId"));
  const query = [...address.searchParams.keys()];
  if (query.length === 0) {
    if (address.pathname === "/hallkeeper" || address.pathname === "/hallkeeper/today") askDayBoard(venueId);
    if (address.pathname === "/diary") askPageAhead(diaryQuestions(venueId));
  }
  if (address.pathname !== "/dashboard" || query.some((key) => key !== "view")) return;
  const desk = deskAt(address.searchParams);
  // The one on the screen stays as it is, and asks nothing: the header's own name leads to it, and so does putting a record away.
  if (window.location.pathname === "/dashboard" && deskAt(new URLSearchParams(window.location.search)) === desk) return;
  const questions = DESK_QUESTIONS[desk];
  if (questions !== undefined) askPageAhead(questions(venueId, user?.role));
}
