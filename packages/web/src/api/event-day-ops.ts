import {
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

export async function getEventDayOpsBoard(eventId: string): Promise<EventDayOpsBoard> {
  return api.get(`/events/${eventId}/ops-board`, EventDayOpsBoardSchema, undefined, AS_WRITTEN);
}

export async function getChangesSinceLastHandoff(eventId: string): Promise<EventDayChangesSinceLastHandoff> {
  return api.get(`/events/${eventId}/changes-since-last-handoff`, EventDayChangesSinceLastHandoffSchema);
}

export async function updateOpsTaskStatus(
  opsTaskId: string,
  input: UpdateOpsTaskStatusInput,
): Promise<OpsTask> {
  const payload = UpdateOpsTaskStatusInputSchema.parse(input);
  return api.patch(`/ops-tasks/${opsTaskId}/status`, payload, OpsTaskSchema);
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
