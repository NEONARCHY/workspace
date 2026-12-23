import type { ApprovalRequestLink, ApprovalRequestSummary, TripRequest } from "@yuksalish/contracts";

export const isArchivedPayment = (request: Pick<ApprovalRequestSummary, "status">) => ["approved", "rejected", "cancelled"].includes(request.status);
export const isArchivedTrip = (request: Pick<TripRequest, "status" | "orderRevisionStage">) => !request.orderRevisionStage && ["approved", "rejected", "annulled"].includes(request.status);

export function mergeActiveApprovalRequests<T extends Pick<ApprovalRequestSummary, "id" | "status">>(items: readonly T[], request: T) {
  const remaining = items.filter(item => item.id !== request.id && !isArchivedPayment(item));
  return isArchivedPayment(request) ? remaining : [request, ...remaining];
}

export function mergeActiveTripRequests<T extends Pick<TripRequest, "id" | "status" | "orderRevisionStage">>(items: readonly T[], request: T) {
  const remaining = items.filter(item => item.id !== request.id && !isArchivedTrip(item));
  return isArchivedTrip(request) ? remaining : [request, ...remaining];
}

/** References for calendars/projects deliberately omit route history and documents. */
export function approvalRequestLink(request: ApprovalRequestSummary): ApprovalRequestLink {
  return { id: request.id, title: request.title, number: request.number, statusLabel: request.statusLabel,
    stageLabel: request.stageLabel, calendarEventId: request.calendarEventId,
    details: { projectId: request.details.projectId, workstreamId: request.details.workstreamId, projectItemId: request.details.projectItemId } };
}
