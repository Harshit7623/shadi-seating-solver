import type {
  ApiError,
  Constraint,
  CurrentPlanResponse,
  EventResponse,
  JobResponse,
  PlanResponse,
  SolveStartResponse,
} from "@/types/contracts";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface SeatingApi {
  getEvent(signal?: AbortSignal): Promise<EventResponse>;
  resetEvent(signal?: AbortSignal): Promise<EventResponse>;
  startSolve(options?: { chaosCap?: number | null }, signal?: AbortSignal): Promise<SolveStartResponse>;
  getJob(jobId: string, signal?: AbortSignal): Promise<JobResponse>;
  getCurrentPlan(signal?: AbortSignal): Promise<CurrentPlanResponse>;
  updateConstraints(constraints: Constraint[], signal?: AbortSignal): Promise<EventResponse>;
  addLateRsvp(signal?: AbortSignal): Promise<EventResponse>;
  acceptPlan(planVersion: number, eventVersion: number, signal?: AbortSignal): Promise<PlanResponse>;
  discardPlan(planVersion: number, eventVersion: number, signal?: AbortSignal): Promise<PlanResponse>;
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export function createApiClient(baseUrl = import.meta.env.VITE_API_BASE_URL ?? ""): SeatingApi {
  const base = normalizeBaseUrl(baseUrl);

  async function request<T>(
    path: string,
    init: RequestInit = {},
    signal?: AbortSignal,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        ...init,
        signal,
        headers: {
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error;
      }
      throw new ApiClientError(
        0,
        "NETWORK_ERROR",
        "Could not reach the seating service. Check your connection and try again.",
      );
    }

    let payload: unknown = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        throw new ApiClientError(
          response.status,
          "INVALID_RESPONSE",
          "The seating service returned an unreadable response.",
        );
      }
    }

    if (!response.ok) {
      const error = payload as Partial<ApiError> | null;
      throw new ApiClientError(
        response.status,
        typeof error?.code === "string" ? error.code : "REQUEST_FAILED",
        typeof error?.message === "string" ? error.message : "The request could not be completed.",
        error?.details && typeof error.details === "object" ? error.details : {},
      );
    }

    return payload as T;
  }

  return {
    getEvent: (signal) => request<EventResponse>("/event", {}, signal),
    resetEvent: (signal) => request<EventResponse>("/event/reset", { method: "POST" }, signal),
    startSolve: (options = {}, signal) =>
      request<SolveStartResponse>(
        "/solves",
        {
          method: "POST",
          body: JSON.stringify({ chaos_cap: options.chaosCap ?? null }),
        },
        signal,
      ),
    getJob: (jobId, signal) =>
      request<JobResponse>(`/jobs/${encodeURIComponent(jobId)}`, {}, signal),
    getCurrentPlan: (signal) => request<CurrentPlanResponse>("/plans/current", {}, signal),
    updateConstraints: (constraints, signal) =>
      request<EventResponse>(
        "/event/constraints",
        {
          method: "PUT",
          body: JSON.stringify({ constraints }),
        },
        signal,
      ),
    addLateRsvp: (signal) =>
      request<EventResponse>("/late-rsvp", { method: "POST" }, signal),
    acceptPlan: (planVersion, eventVersion, signal) =>
      request<PlanResponse>(
        `/plans/${encodeURIComponent(String(planVersion))}/accept`,
        {
          method: "POST",
          body: JSON.stringify({ event_version: eventVersion }),
        },
        signal,
      ),
    discardPlan: (planVersion, eventVersion, signal) =>
      request<PlanResponse>(
        `/plans/${encodeURIComponent(String(planVersion))}/discard`,
        {
          method: "POST",
          body: JSON.stringify({ event_version: eventVersion }),
        },
        signal,
      ),
  };
}

export const seatingApi: SeatingApi = createApiClient();
