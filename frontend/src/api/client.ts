import type {
  ApiError,
  Constraint,
  CurrentPlanResponse,
  EventResponse,
  ImportPartiesRequest,
  JobResponse,
  PartyInput,
  PlanResponse,
  ResetMode,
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
  resetEvent(mode?: ResetMode, signal?: AbortSignal): Promise<EventResponse>;
  addParty(input: PartyInput, signal?: AbortSignal): Promise<EventResponse>;
  importParties(input: ImportPartiesRequest, signal?: AbortSignal): Promise<EventResponse>;
  deleteParty(partyId: string, signal?: AbortSignal): Promise<EventResponse>;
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

export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

export function createApiClient(
  baseUrl = import.meta.env.VITE_API_BASE_URL ?? "",
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): SeatingApi {
  const base = normalizeBaseUrl(baseUrl);

  async function request<T>(
    path: string,
    init: RequestInit = {},
    signal?: AbortSignal,
  ): Promise<T> {
    const controller = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => controller.abort();
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    signal?.addEventListener("abort", onCallerAbort, { once: true });
    const timer =
      timeoutMs > 0
        ? globalThis.setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : null;

    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
      });
    } catch (error) {
      if (timedOut) {
        throw new ApiClientError(
          0,
          "TIMEOUT_ERROR",
          "The seating service took too long to respond. Please try again.",
        );
      }
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error;
      }
      throw new ApiClientError(
        0,
        "NETWORK_ERROR",
        "Could not reach the seating service. Check your connection and try again.",
      );
    } finally {
      if (timer !== null) globalThis.clearTimeout(timer);
      signal?.removeEventListener("abort", onCallerAbort);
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
    resetEvent: (mode = "sample", signal) =>
      request<EventResponse>(
        "/event/reset",
        {
          method: "POST",
          body: JSON.stringify({ mode }),
        },
        signal,
      ),
    addParty: (input, signal) =>
      request<EventResponse>(
        "/event/parties",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
        signal,
      ),
    importParties: (input, signal) =>
      request<EventResponse>(
        "/event/parties/import",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
        signal,
      ),
    deleteParty: (partyId, signal) =>
      request<EventResponse>(
        `/event/parties/${encodeURIComponent(partyId)}`,
        { method: "DELETE" },
        signal,
      ),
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
