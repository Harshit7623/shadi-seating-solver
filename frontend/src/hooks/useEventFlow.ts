import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError, type SeatingApi } from "@/api/client";
import type {
  Constraint,
  EventResponse,
  ImportPartiesRequest,
  JobStatus,
  PartyInput,
  Party,
  Plan,
  PlanDiff,
  ResetMode,
  SolveJob,
} from "@/types/contracts";

export const TERMINAL_JOB_STATUSES = new Set<JobStatus>([
  "SUCCEEDED",
  "INFEASIBLE",
  "TIMED_OUT",
  "STALE",
  "FAILED",
]);

export const POLL_INTERVAL_MS = 1000;

export interface SolveOptions {
  chaosCap?: number | null;
}

export interface StaleCandidate {
  planVersion: number;
  eventVersion: number;
  reason: string;
}

export interface ReviewFailure {
  job: SolveJob;
  chaosCap: number | null;
}

export interface EventFlowState {
  snapshot: EventResponse | null;
  isLoading: boolean;
  isSolving: boolean;
  isResetting: boolean;
  isUpdatingConstraints: boolean;
  isAddingLateRsvp: boolean;
  isApplyingCandidate: boolean;
  isAddingParty: boolean;
  isImportingParties: boolean;
  isDeletingParty: boolean;
  job: SolveJob | null;
  error: string | null;
  notice: string | null;
  candidateDiff: PlanDiff | null;
  staleCandidate: StaleCandidate | null;
  reviewFailure: ReviewFailure | null;
}

export interface EventFlowActions {
  refreshEvent: () => Promise<void>;
  generatePlan: (options?: SolveOptions) => Promise<void>;
  resetEvent: (mode?: ResetMode) => Promise<void>;
  applySnapshot: (next: EventResponse) => void;
  clearNotice: () => void;
  clearError: () => void;
  cancelSolve: () => void;
  updateConstraints: (constraints: Constraint[]) => Promise<boolean>;
  addParty: (input: PartyInput) => Promise<boolean>;
  importParties: (request: ImportPartiesRequest) => Promise<boolean>;
  deleteParty: (partyId: string) => Promise<boolean>;
  addLateRsvpAndSolve: (options?: SolveOptions) => Promise<void>;
  acceptCandidate: (plan: Plan) => Promise<void>;
  discardCandidate: (plan: Plan | null) => Promise<void>;
  dismissStaleCandidate: () => void;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function describeError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.status === 0) {
      return error.message;
    }
    return error.message || `Request failed (${error.status}).`;
  }
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

export function describeJobFailure(job: SolveJob): string {
  const detail = job.error_message?.trim();
  switch (job.status) {
    case "INFEASIBLE":
      if (job.error_code === "NO_ELIGIBLE_TABLE") {
        return "No table can seat this party together under the current hard rules. Try a smaller party or adjust the constraints.";
      }
      if (job.error_code === "INFEASIBLE_WITH_CHAOS_CAP") {
        return detail
          ? `${detail} Raise the Chaos Cap and try again.`
          : `No plan fits within a Chaos Cap of ${job.chaos_cap ?? 0}. Raise the Chaos Cap and try again.`;
      }
      return detail
        ? `No feasible seating plan was found: ${detail}`
        : "No feasible seating plan satisfies all hard rules.";
    case "TIMED_OUT":
      return "The solver timed out before finding a verified plan. Try generating again.";
    case "STALE":
      return "The event changed while the solver was running, so this stale result was not saved. Generate again to use the latest event.";
    case "FAILED":
      return detail
        ? `The solver failed${job.error_code ? ` (${job.error_code})` : ""}: ${detail}`
        : "The solver failed before producing a plan. Try again.";
    default:
      return "The solver did not produce a plan. Try again.";
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function latePartyEligibleForCleanup(snapshot: EventResponse): Party | null {
  const party = snapshot.event.parties.find(
    (candidate) =>
      candidate.id === snapshot.late_party.id && candidate.is_late_arrival,
  );
  if (!party) return null;
  const assignments = snapshot.active_plan?.assignments ?? {};
  if (Object.prototype.hasOwnProperty.call(assignments, party.id)) return null;
  return party;
}

async function loadCurrentCandidateDiff(
  api: SeatingApi,
  snapshot: EventResponse,
  signal: AbortSignal,
): Promise<PlanDiff | null> {
  if (!snapshot.candidate_plan) return null;
  try {
    const current = await api.getCurrentPlan(signal);
    if (!current) return null;
    if (current.candidate_plan?.plan_version === snapshot.candidate_plan.plan_version) {
      return current.candidate_diff;
    }
    return null;
  } catch (error) {
    if (isAbortError(error)) throw error;
    return null;
  }
}

export function useEventFlow(api: SeatingApi): EventFlowState & EventFlowActions {
  const [snapshot, setSnapshot] = useState<EventResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSolving, setIsSolving] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isUpdatingConstraints, setIsUpdatingConstraints] = useState(false);
  const [isAddingLateRsvp, setIsAddingLateRsvp] = useState(false);
  const [isApplyingCandidate, setIsApplyingCandidate] = useState(false);
  const [isAddingParty, setIsAddingParty] = useState(false);
  const [isImportingParties, setIsImportingParties] = useState(false);
  const [isDeletingParty, setIsDeletingParty] = useState(false);
  const [job, setJob] = useState<SolveJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [candidateDiff, setCandidateDiff] = useState<PlanDiff | null>(null);
  const [staleCandidate, setStaleCandidate] = useState<StaleCandidate | null>(null);
  const [reviewFailure, setReviewFailure] = useState<ReviewFailure | null>(null);

  const mountedRef = useRef(true);
  const apiRef = useRef(api);
  apiRef.current = api;
  const snapshotRef = useRef<EventResponse | null>(snapshot);
  snapshotRef.current = snapshot;
  const busyRef = useRef(false);
  const resettingRef = useRef(false);
  const mutationRef = useRef(false);
  const loadAbortRef = useRef<AbortController | null>(null);
  const solveAbortRef = useRef<AbortController | null>(null);
  const resetAbortRef = useRef<AbortController | null>(null);
  const mutationAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadAbortRef.current?.abort();
      solveAbortRef.current?.abort();
      resetAbortRef.current?.abort();
      mutationAbortRef.current?.abort();
      solveAbortRef.current = null;
      resetAbortRef.current = null;
      mutationAbortRef.current = null;
      busyRef.current = false;
      resettingRef.current = false;
      mutationRef.current = false;
    };
  }, []);

  const refreshEvent = useCallback(async () => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setIsLoading(true);
    setError(null);
    setStaleCandidate(null);
    setReviewFailure(null);
    try {
      const next = await apiRef.current.getEvent(controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      const diff = await loadCurrentCandidateDiff(apiRef.current, next, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      setSnapshot(next);
      setCandidateDiff(diff);
    } catch (caught) {
      if (isAbortError(caught) || controller.signal.aborted || !mountedRef.current) return;
      setError(describeError(caught));
    } finally {
      if (loadAbortRef.current === controller && !controller.signal.aborted && mountedRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void refreshEvent();
  }, [refreshEvent]);

  const cancelSolve = useCallback(() => {
    solveAbortRef.current?.abort();
    solveAbortRef.current = null;
    busyRef.current = false;
    if (mountedRef.current) setIsSolving(false);
  }, []);

  const runSolve = useCallback(async (options: SolveOptions = {}) => {
    if (busyRef.current || resettingRef.current) return;
    solveAbortRef.current?.abort();
    const controller = new AbortController();
    solveAbortRef.current = controller;
    busyRef.current = true;
    setIsSolving(true);
    setError(null);
    setNotice(null);
    setJob(null);
    setReviewFailure(null);
    setStaleCandidate(null);

    try {
      const started = await apiRef.current.startSolve(
        { chaosCap: options.chaosCap ?? null },
        controller.signal,
      );
      let terminalJob: SolveJob | null = null;
      let terminalResponse: Awaited<ReturnType<SeatingApi["getJob"]>> | null = null;

      while (!controller.signal.aborted) {
        const response = await apiRef.current.getJob(started.jobId, controller.signal);
        if (controller.signal.aborted) return;
        setJob(response.job);
        if (TERMINAL_JOB_STATUSES.has(response.job.status)) {
          terminalJob = response.job;
          terminalResponse = response;
          break;
        }
        await wait(POLL_INTERVAL_MS, controller.signal);
      }

      if (!terminalJob || controller.signal.aborted) return;

      if (terminalJob.status === "SUCCEEDED") {
        const next = await apiRef.current.getEvent(controller.signal);
        if (controller.signal.aborted || !mountedRef.current) return;

        let diff: PlanDiff | null = null;
        const solvedPlan = terminalResponse?.plan ?? next.candidate_plan ?? next.active_plan;
        if (
          terminalResponse?.diff &&
          solvedPlan &&
          terminalResponse.plan?.plan_version === solvedPlan.plan_version
        ) {
          diff = terminalResponse.diff;
        }

        if (next.candidate_plan) {
          const currentDiff = await loadCurrentCandidateDiff(
            apiRef.current,
            next,
            controller.signal,
          );
          if (controller.signal.aborted || !mountedRef.current) return;
          if (currentDiff) diff = currentDiff;
          setCandidateDiff(diff);
        } else {
          setCandidateDiff(null);
        }

        setSnapshot(next);
        setStaleCandidate(null);
        setReviewFailure(null);
        if (next.candidate_plan) {
          setNotice(
            `Candidate plan v${next.candidate_plan.plan_version} is ready for review.`,
          );
        } else {
          const version = next.active_plan?.plan_version ?? terminalJob.plan_version;
          setNotice(
            version
              ? `Verified plan v${version} is active and saved.`
              : "Verified plan is active and saved.",
          );
        }
      } else {
        setError(describeJobFailure(terminalJob));
        setReviewFailure({ job: terminalJob, chaosCap: terminalJob.chaos_cap });
        if (terminalJob.status === "STALE") {
          const next = await apiRef.current.getEvent(controller.signal);
          if (!controller.signal.aborted && mountedRef.current) {
            setSnapshot(next);
            const diff = await loadCurrentCandidateDiff(
              apiRef.current,
              next,
              controller.signal,
            );
            if (!controller.signal.aborted && mountedRef.current) setCandidateDiff(diff);
          }
        }
      }
    } catch (caught) {
      if (isAbortError(caught) || controller.signal.aborted || !mountedRef.current) return;
      setError(describeError(caught));
    } finally {
      if (solveAbortRef.current === controller) {
        solveAbortRef.current = null;
        busyRef.current = false;
        if (mountedRef.current) setIsSolving(false);
      }
    }
  }, []);

  const generatePlan = useCallback(
    async (options: SolveOptions = {}) => {
      if (busyRef.current || resettingRef.current || mutationRef.current) return;
      await runSolve(options);
    },
    [runSolve],
  );

  const addLateRsvpAndSolve = useCallback(
    async (options: SolveOptions = {}) => {
      if (busyRef.current || resettingRef.current || mutationRef.current) return;
      mutationAbortRef.current?.abort();
      const controller = new AbortController();
      mutationAbortRef.current = controller;
      mutationRef.current = true;
      setIsAddingLateRsvp(true);
      setError(null);
      setNotice(null);

      let added = false;
      try {
        const previous = snapshotRef.current;
        const next = await apiRef.current.addLateRsvp(controller.signal);
        if (controller.signal.aborted || !mountedRef.current) return;

        if (previous?.candidate_plan) {
          setStaleCandidate({
            planVersion: previous.candidate_plan.plan_version,
            eventVersion: previous.candidate_plan.event_version,
            reason: "a late RSVP changed the event",
          });
        }
        setSnapshot(next);
        snapshotRef.current = next;
        setCandidateDiff(null);
        setReviewFailure(null);
        added = true;
      } catch (caught) {
        if (isAbortError(caught) || controller.signal.aborted || !mountedRef.current) return;
        setError(describeError(caught));
      } finally {
        if (mutationAbortRef.current === controller) {
          mutationAbortRef.current = null;
          mutationRef.current = false;
          if (mountedRef.current) setIsAddingLateRsvp(false);
        }
      }

      if (added) {
        await runSolve({ chaosCap: options.chaosCap ?? null });
      }
    },
    [runSolve],
  );

  const updateConstraints = useCallback(async (constraints: Constraint[]) => {
    if (busyRef.current || resettingRef.current || mutationRef.current) return false;
    mutationAbortRef.current?.abort();
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    mutationRef.current = true;
    setIsUpdatingConstraints(true);
    setError(null);
    setNotice(null);

    try {
      const previous = snapshotRef.current;
      const hadCandidate = previous?.candidate_plan ?? null;
      const next = await apiRef.current.updateConstraints(constraints, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return false;

      const candidateStillPresent =
        next.candidate_plan !== null &&
        hadCandidate !== null &&
        next.candidate_plan.plan_version === hadCandidate.plan_version;
      if (hadCandidate && !candidateStillPresent) {
        setStaleCandidate({
          planVersion: hadCandidate.plan_version,
          eventVersion: hadCandidate.event_version,
          reason: "the rules were edited",
        });
      }
      setSnapshot(next);
      snapshotRef.current = next;
      if (!candidateStillPresent) setCandidateDiff(null);
      setReviewFailure(null);
      setNotice(
        `Rules updated for event v${next.event.event_version}.${
          hadCandidate && !candidateStillPresent
            ? " The previous candidate plan is now outdated."
            : ""
        }`,
      );
      return true;
    } catch (caught) {
      if (isAbortError(caught) || controller.signal.aborted || !mountedRef.current) {
        return false;
      }
      setError(describeError(caught));
      return false;
    } finally {
      if (mutationAbortRef.current === controller) {
        mutationAbortRef.current = null;
        mutationRef.current = false;
        if (mountedRef.current) setIsUpdatingConstraints(false);
      }
    }
  }, []);

  const runEventMutation = useCallback(
    async (
      operation: (signal: AbortSignal) => Promise<EventResponse>,
      config: {
        staleReason: string;
        notice: (next: EventResponse, previous: EventResponse | null) => string;
      },
    ): Promise<boolean> => {
      if (busyRef.current || resettingRef.current || mutationRef.current) return false;
      mutationAbortRef.current?.abort();
      const controller = new AbortController();
      mutationAbortRef.current = controller;
      mutationRef.current = true;
      setError(null);
      setNotice(null);

      try {
        const previous = snapshotRef.current;
        const next = await operation(controller.signal);
        if (controller.signal.aborted || !mountedRef.current) return false;
        const hadCandidate = previous?.candidate_plan ?? null;
        const candidateStillPresent =
          next.candidate_plan !== null &&
          hadCandidate !== null &&
          next.candidate_plan.plan_version === hadCandidate.plan_version;
        if (hadCandidate && !candidateStillPresent) {
          setStaleCandidate({
            planVersion: hadCandidate.plan_version,
            eventVersion: hadCandidate.event_version,
            reason: config.staleReason,
          });
        }
        setSnapshot(next);
        snapshotRef.current = next;
        if (!candidateStillPresent) setCandidateDiff(null);
        setReviewFailure(null);
        setNotice(config.notice(next, previous));
        return true;
      } catch (caught) {
        if (isAbortError(caught) || controller.signal.aborted || !mountedRef.current) {
          return false;
        }
        setError(describeError(caught));
        return false;
      } finally {
        if (mutationAbortRef.current === controller) {
          mutationAbortRef.current = null;
          mutationRef.current = false;
          if (mountedRef.current) {
            setIsAddingParty(false);
            setIsImportingParties(false);
            setIsDeletingParty(false);
          }
        }
      }
    },
    [],
  );

  const addParty = useCallback(
    async (input: PartyInput): Promise<boolean> => {
      if (busyRef.current || resettingRef.current || mutationRef.current) return false;
      setIsAddingParty(true);
      return runEventMutation(
        (signal) => apiRef.current.addParty(input, signal),
        {
          staleReason: "a family was added",
          notice: (next, previous) => {
            const previousIds = new Set(previous?.event.parties.map((party) => party.id) ?? []);
            const added = [...next.event.parties]
              .reverse()
              .find((party) => !previousIds.has(party.id));
            return added
              ? `Added ${added.name} (${added.size} guests) to the guest list.`
              : "Family added to the guest list.";
          },
        },
      );
    },
    [runEventMutation],
  );

  const importParties = useCallback(
    async (request: ImportPartiesRequest): Promise<boolean> => {
      if (busyRef.current || resettingRef.current || mutationRef.current) return false;
      setIsImportingParties(true);
      return runEventMutation(
        (signal) => apiRef.current.importParties(request, signal),
        {
          staleReason: "the guest list was replaced",
          notice: (next) => {
            const guestCount = next.event.parties.reduce(
              (total, party) => total + party.size,
              0,
            );
            if (request.mode === "replace") {
              return `Replaced the guest list with ${request.parties.length} ${
                request.parties.length === 1 ? "family" : "families"
              } (${guestCount} guests). Generate a fresh plan when ready.`;
            }
            return `Imported ${request.parties.length} ${
              request.parties.length === 1 ? "family" : "families"
            } (${request.parties.reduce((total, party) => total + party.size, 0)} guests).`;
          },
        },
      );
    },
    [runEventMutation],
  );

  const deleteParty = useCallback(
    async (partyId: string): Promise<boolean> => {
      if (busyRef.current || resettingRef.current || mutationRef.current) return false;
      setIsDeletingParty(true);
      const name = snapshotRef.current?.event.parties.find((party) => party.id === partyId)?.name;
      return runEventMutation(
        (signal) => apiRef.current.deleteParty(partyId, signal),
        {
          staleReason: "a family was removed",
          notice: () => (name ? `Removed ${name} from the guest list.` : "Family removed from the guest list."),
        },
      );
    },
    [runEventMutation],
  );

  const removeUnassignedLateParty = useCallback(
    async (source: EventResponse, signal: AbortSignal) => {
      const party = latePartyEligibleForCleanup(source);
      if (!party) return { response: null, removedName: null, warning: null };

      let deleted: EventResponse | null = null;
      let warning: string | null = null;
      try {
        deleted = await apiRef.current.deleteParty(party.id, signal);
      } catch (caught) {
        if (isAbortError(caught) || signal.aborted) throw caught;
        if (!(caught instanceof ApiClientError && caught.status === 404)) {
          warning = describeError(caught);
        }
      }

      let refreshed: EventResponse | null = null;
      try {
        refreshed = await apiRef.current.getEvent(signal);
      } catch (caught) {
        if (isAbortError(caught) || signal.aborted) throw caught;
        if (!warning) warning = describeError(caught);
      }

      return {
        response: refreshed ?? deleted,
        removedName: deleted ? party.name : null,
        warning,
      };
    },
    [],
  );

  const applyCandidate = useCallback(
    async (plan: Plan, action: "accept" | "discard") => {
      if (busyRef.current || resettingRef.current || mutationRef.current) return;
      const previous = snapshotRef.current;
      if (!previous) return;
      mutationAbortRef.current?.abort();
      const controller = new AbortController();
      mutationAbortRef.current = controller;
      mutationRef.current = true;
      setIsApplyingCandidate(true);
      setError(null);
      setNotice(null);

      try {
        const result =
          action === "accept"
            ? await apiRef.current.acceptPlan(
                plan.plan_version,
                previous.event.event_version,
                controller.signal,
              )
            : await apiRef.current.discardPlan(
                plan.plan_version,
                previous.event.event_version,
                controller.signal,
              );
        if (controller.signal.aborted || !mountedRef.current) return;

        if (action === "accept") {
          const nextEvent = result.event ?? previous.event;
          const next: EventResponse = {
            ...previous,
            meta: {
              ...previous.meta,
              event_version: nextEvent.event_version,
              active_plan_version: result.plan.plan_version,
              latest_plan_version: Math.max(
                previous.meta.latest_plan_version,
                result.plan.plan_version,
              ),
            },
            event: nextEvent,
            active_plan: result.plan,
            candidate_plan: null,
          };
          setSnapshot(next);
          snapshotRef.current = next;
          setCandidateDiff(null);
          setStaleCandidate(null);
          setReviewFailure(null);
          setNotice(
            `Plan v${result.plan.plan_version} is now active. ${result.plan.metrics.seated_guest_count} guests are seated.`,
          );
        } else {
          const cleanup = await removeUnassignedLateParty(previous, controller.signal);
          if (controller.signal.aborted || !mountedRef.current) return;
          const refreshed = cleanup.response;
          const nextEvent = refreshed?.event ?? result.event ?? previous.event;
          const next: EventResponse = {
            ...previous,
            meta: refreshed
              ? {
                  ...previous.meta,
                  event_version: refreshed.meta.event_version,
                  active_plan_version: refreshed.meta.active_plan_version,
                  latest_plan_version: refreshed.meta.latest_plan_version,
                }
              : {
                  ...previous.meta,
                  event_version: nextEvent.event_version,
                },
            event: nextEvent,
            active_plan: refreshed?.active_plan ?? previous.active_plan,
            candidate_plan: null,
          };
          setSnapshot(next);
          snapshotRef.current = next;
          setCandidateDiff(null);
          setStaleCandidate(null);
          setReviewFailure(null);
          setNotice(
            cleanup.removedName
              ? `Candidate plan v${result.plan.plan_version} discarded. Removed ${cleanup.removedName} from the guest list. Your active plan is unchanged.`
              : `Candidate plan v${result.plan.plan_version} discarded. Your active plan is unchanged.`,
          );
          if (cleanup.warning) {
            setError(`The candidate was discarded, but the late RSVP cleanup needs attention: ${cleanup.warning}`);
          }
        }
      } catch (caught) {
        if (isAbortError(caught) || controller.signal.aborted || !mountedRef.current) return;
        if (caught instanceof ApiClientError && caught.status === 409) {
          const oldCandidate = snapshotRef.current?.candidate_plan ?? plan;
          setCandidateDiff(null);
          setReviewFailure(null);
          setStaleCandidate({
            planVersion: oldCandidate.plan_version,
            eventVersion: oldCandidate.event_version,
            reason:
              caught.code === "STALE_EVENT_VERSION"
                ? "the event version changed"
                : "the candidate changed",
          });
          let refreshed = false;
          try {
            const next = await apiRef.current.getEvent(controller.signal);
            if (!controller.signal.aborted && mountedRef.current) {
              setSnapshot(next);
              snapshotRef.current = next;
              if (next.candidate_plan) {
                const diff = await loadCurrentCandidateDiff(
                  apiRef.current,
                  next,
                  controller.signal,
                );
                if (!controller.signal.aborted && mountedRef.current) {
                  setCandidateDiff(diff);
                  setStaleCandidate(null);
                }
              }
              refreshed = true;
            }
          } catch (refreshError) {
            if (isAbortError(refreshError)) return;
          }
          setError(
            `${caught.message} ${
              refreshed
                ? "We refreshed the latest event; review or re-solve before trying again."
                : "Refresh the event before trying again."
            }`,
          );
        } else {
          setError(describeError(caught));
        }
      } finally {
        if (mutationAbortRef.current === controller) {
          mutationAbortRef.current = null;
          mutationRef.current = false;
          if (mountedRef.current) setIsApplyingCandidate(false);
        }
      }
    },
    [removeUnassignedLateParty],
  );

  const acceptCandidate = useCallback(
    (plan: Plan) => applyCandidate(plan, "accept"),
    [applyCandidate],
  );
  const cancelCandidateReview = useCallback(async () => {
    if (busyRef.current || resettingRef.current || mutationRef.current) return;
    const previous = snapshotRef.current;
    if (!previous) return;
    mutationAbortRef.current?.abort();
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    mutationRef.current = true;
    setIsApplyingCandidate(true);
    setError(null);
    setNotice(null);

    try {
      const cleanup = await removeUnassignedLateParty(previous, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      if (cleanup.response) {
        setSnapshot(cleanup.response);
        snapshotRef.current = cleanup.response;
      }
      setCandidateDiff(null);
      setStaleCandidate(null);
      setReviewFailure(null);
      setNotice(
        cleanup.removedName
          ? `Review cancelled. Removed ${cleanup.removedName} from the guest list. Your active plan is unchanged.`
          : "Review cancelled. Your active plan is unchanged.",
      );
      if (cleanup.warning) {
        setError(`The review was cancelled, but the late RSVP cleanup needs attention: ${cleanup.warning}`);
      }
    } catch (caught) {
      if (isAbortError(caught) || controller.signal.aborted || !mountedRef.current) return;
      setError(describeError(caught));
    } finally {
      if (mutationAbortRef.current === controller) {
        mutationAbortRef.current = null;
        mutationRef.current = false;
        if (mountedRef.current) setIsApplyingCandidate(false);
      }
    }
  }, [removeUnassignedLateParty]);

  const discardCandidate = useCallback(
    (plan: Plan | null) => {
      if (plan) return applyCandidate(plan, "discard");
      return cancelCandidateReview();
    },
    [applyCandidate, cancelCandidateReview],
  );

  const resetEvent = useCallback(async (mode: ResetMode = "sample") => {
    if (resettingRef.current) return;
    cancelSolve();
    mutationAbortRef.current?.abort();
    mutationAbortRef.current = null;
    mutationRef.current = false;
    setIsUpdatingConstraints(false);
    setIsApplyingCandidate(false);
    setIsAddingLateRsvp(false);
    setIsAddingParty(false);
    setIsImportingParties(false);
    setIsDeletingParty(false);
    resetAbortRef.current?.abort();
    const controller = new AbortController();
    resetAbortRef.current = controller;
    resettingRef.current = true;
    setIsResetting(true);
    setError(null);
    setNotice(null);
    setJob(null);
    setCandidateDiff(null);
    setStaleCandidate(null);
    setReviewFailure(null);

    try {
      const next = await apiRef.current.resetEvent(mode, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      setSnapshot(next);
      snapshotRef.current = next;
      setNotice(
        mode === "blank"
          ? "Started a blank wedding — add families to begin"
          : "Loaded 390-guest winter wedding sample (unseated)",
      );
    } catch (caught) {
      if (isAbortError(caught) || controller.signal.aborted || !mountedRef.current) return;
      setError(describeError(caught));
    } finally {
      if (resetAbortRef.current === controller) {
        resetAbortRef.current = null;
        resettingRef.current = false;
        if (mountedRef.current) setIsResetting(false);
      }
    }
  }, [cancelSolve]);

  const applySnapshot = useCallback((next: EventResponse) => {
    setSnapshot(next);
    snapshotRef.current = next;
  }, []);

  return {
    snapshot,
    isLoading,
    isSolving,
    isResetting,
    isUpdatingConstraints,
    isAddingLateRsvp,
    isApplyingCandidate,
    isAddingParty,
    isImportingParties,
    isDeletingParty,
    job,
    error,
    notice,
    candidateDiff,
    staleCandidate,
    reviewFailure,
    refreshEvent,
    generatePlan,
    resetEvent,
    applySnapshot,
    clearNotice: () => setNotice(null),
    clearError: () => setError(null),
    cancelSolve,
    updateConstraints,
    addParty,
    importParties,
    deleteParty,
    addLateRsvpAndSolve,
    acceptCandidate,
    discardCandidate,
    dismissStaleCandidate: () => setStaleCandidate(null),
  };
}
