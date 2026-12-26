import {
  BOARD_EVERY_ROOM,
  BOARD_ROOMS_HEADER,
  CreateEventDayIssueInputSchema,
  EventDayChangesSinceLastHandoffSchema,
  EventDayIssueSchema,
  EventDayOpsBoardSchema,
  OpsTaskSchema,
  STAFF_WORDS_AS_WRITTEN,
  STAFF_WORDS_HEADER,
  UpdateEventDayIssueInputSchema,
  UpdateOpsTaskStatusInputSchema,
  type CreateEventDayIssueInput,
  type EventDayChangesSinceLastHandoff,
  type EventDayIssue,
  type EventDayOpsBoard,
  type OpsTask,
  type UpdateEventDayIssueInput,
  type UpdateOpsTaskStatusInput,
} from "@omnitwin/types";
import { api } from "./client.js";

/** Staff's own words (an issue's detail, the escalation notes) are served as
 *  written only to a page that asks for them so; any other reader gets them
 *  with each phrase the public-wording rule refuses held together, which a
 *  page from before them can read (EventDayStaffTextSchema). This page reads
 *  them, so it asks wherever it is answered with the board or a new issue. An
 *  issue change (updateEventDayIssue) does not ask: the page keeps the words
 *  it holds for the issue (EventDayOpsPage, changeIssue). */
const AS_WRITTEN = { headers: { [STAFF_WORDS_HEADER]: STAFF_WORDS_AS_WRITTEN } };

/** The event's board with the tasks of every room, each named by its room; or,
 *  `forLayout`, with the handoff of that layout's own room, which is what its
 *  setup sheet reads. Asked for in a header, as a page from before it refuses
 *  such a board. An API from before it ignores the header and answers with the
 *  event's newest handoff alone, which reads as it always did. */
export async function getEventDayOpsBoard(eventId: string, forLayout?: string): Promise<EventDayOpsBoard> {
  return api.get(`/events/${eventId}/ops-board`, EventDayOpsBoardSchema, undefined,
    { headers: { ...AS_WRITTEN.headers, [BOARD_ROOMS_HEADER]: forLayout ?? BOARD_EVERY_ROOM } });
}

export async function getChangesSinceLastHandoff(eventId: string): Promise<EventDayChangesSinceLastHandoff> {
  return api.get(`/events/${eventId}/changes-since-last-handoff`, EventDayChangesSinceLastHandoffSchema);
}

export async function updateOpsTaskStatus(
  opsTaskId: string,
  input: UpdateOpsTaskStatusInput,
): Promise<OpsTask> {
  const payload = UpdateOpsTaskStatusInputSchema.parse(input);
  // The answer takes the row's place on the board, so it is asked for with the room's name, as the board lists it.
  return api.patch(`/ops-tasks/${opsTaskId}/status`, payload, OpsTaskSchema, { headers: { [BOARD_ROOMS_HEADER]: BOARD_EVERY_ROOM } });
}

export async function createEventDayIssue(
  eventId: string,
  input: CreateEventDayIssueInput,
): Promise<EventDayIssue> {
  const payload = CreateEventDayIssueInputSchema.parse(input);
  return api.post(`/events/${eventId}/issues`, payload, false, EventDayIssueSchema, AS_WRITTEN);
}

export async function updateEventDayIssue(
  eventId: string,
  issueId: string,
  input: UpdateEventDayIssueInput,
): Promise<EventDayIssue> {
  const payload = UpdateEventDayIssueInputSchema.parse(input);
  return api.patch(`/events/${eventId}/issues/${issueId}`, payload, EventDayIssueSchema);
}
