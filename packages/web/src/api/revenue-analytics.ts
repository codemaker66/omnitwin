import {
  PipelineSummarySchema,
  VenueDashboardAnalyticsSchema,
  type PipelineSummary,
  type VenueDashboardAnalytics,
} from "@omnitwin/types";
import { api } from "./client.js";

export async function getVenueDashboardAnalytics(venueId?: string, signal?: AbortSignal): Promise<VenueDashboardAnalytics> {
  const query = venueId === undefined ? "" : `?venueId=${encodeURIComponent(venueId)}`;
  return api.get<VenueDashboardAnalytics>(`/analytics/venue-dashboard${query}`, VenueDashboardAnalyticsSchema, signal);
}

export async function getPipelineSummary(venueId?: string, signal?: AbortSignal): Promise<PipelineSummary> {
  const query = venueId === undefined ? "" : `?venueId=${encodeURIComponent(venueId)}`;
  return api.get<PipelineSummary>(`/analytics/pipeline-summary${query}`, PipelineSummarySchema, signal);
}
