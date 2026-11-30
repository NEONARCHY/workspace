import { describe, expect, it } from "vitest";
import type { ApprovalRequestSummary, TripRequest } from "@yuksalish/contracts";
import { mergeActiveApprovalRequests, mergeActiveTripRequests } from "./approval-archive-state";

describe("active workspace after archive mutations", () => {
  it("removes a completed payment and does not reinsert an archived detail", () => {
    const active: Pick<ApprovalRequestSummary, "id" | "status">[] = [{ id: "first", status: "running" }, { id: "second", status: "running" }];
    expect(mergeActiveApprovalRequests(active, { id: "first", status: "approved" })).toEqual([active[1]]);
    expect(mergeActiveApprovalRequests(active, { id: "archived", status: "cancelled" })).toEqual(active);
  });
  it("can return a payment to the active workspace without duplicating it", () => {
    const active: Pick<ApprovalRequestSummary, "id" | "status">[] = [{ id: "first", status: "running" }];
    const returned = { id: "first", status: "needs_revision" as const };
    expect(mergeActiveApprovalRequests(active, returned)).toEqual([returned]);
  });
  it("keeps order revisions active and releases the trip when the revision ends", () => {
    const active: Pick<TripRequest, "id" | "status" | "orderRevisionStage">[] = [];
    const revision = { id: "trip", status: "approved" as const, orderRevisionStage: "hr" as const };
    expect(mergeActiveTripRequests(active, revision)).toEqual([revision]);
    const revising: Pick<TripRequest, "id" | "status" | "orderRevisionStage">[] = [revision];
    expect(mergeActiveTripRequests(revising, { ...revision, orderRevisionStage: null })).toEqual([]);
  });
});
