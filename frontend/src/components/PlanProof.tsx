import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronUp, ShieldCheck } from "lucide-react";
import type { Plan, SolveJob } from "@/types/contracts";

interface PlanProofProps {
  activePlan: Plan | null;
  eventVersion: number | null;
  job: SolveJob | null;
  compact?: boolean;
}

function formatMs(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${value} ms`;
}

export function PlanProof({ activePlan, eventVersion, job, compact = false }: PlanProofProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; bottom: number; width: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const planVersion = activePlan?.plan_version ?? null;
  const solverTime = activePlan?.metrics.solver_time_ms ?? null;

  const openPopover = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(286, Math.max(230, window.innerWidth - 24));
    const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12));
    setPosition({
      left,
      bottom: Math.max(12, window.innerHeight - rect.top + 8),
      width,
    });
    setOpen((value) => !value);
  };

  useEffect(() => {
    if (!open) return;
    const closeOnPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", closeOnPointer);
    document.addEventListener("keydown", closeOnKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointer);
      document.removeEventListener("keydown", closeOnKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  return (
    <div className="plan-proof">
      <button
        ref={triggerRef}
        type="button"
        className="proof-trigger"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={openPopover}
        data-testid="proof-trigger"
      >
        {compact ? (
          <span className="proof-dot" aria-hidden="true" />
        ) : (
          <ShieldCheck size={16} />
        )}
        {compact ? (
          <>
            <span className="proof-compact-label">
              {planVersion !== null ? "Verified · PASS" : "Waiting for a plan"}
            </span>
            {planVersion !== null ? <span className="proof-compact-aws">▴ AWS</span> : null}
            <span className="sr-only">
              {planVersion !== null ? "Verified by AWS solver" : "Waiting for a verified plan"}
              {planVersion !== null
                ? ` Plan v${planVersion} · Event v${eventVersion ?? activePlan?.event_version ?? "—"}.`
                : ""}
            </span>
          </>
        ) : (
          <>
            <span>
              {planVersion !== null ? "Verified by AWS solver" : "Waiting for a verified plan"}
              <small>
                {planVersion !== null
                  ? `Plan v${planVersion} · Event v${eventVersion ?? activePlan?.event_version ?? "—"}`
                  : `Event v${eventVersion ?? "—"} · Tap for snapshot details`}
              </small>
            </span>
            <ChevronUp size={12} className={open ? "proof-chevron open" : "proof-chevron"} />
          </>
        )}
      </button>

      {open && position
        ? createPortal(
            <div
              ref={popoverRef}
              id={popoverId}
              className="proof-popover"
              role="dialog"
              aria-label="Plan verification details"
              style={{
                left: position.left,
                bottom: position.bottom,
                width: position.width,
              }}
              data-testid="proof-popover"
            >
              <div className="proof-head">
                <span className="eyebrow">{activePlan ? "VERIFIED & PERSISTED" : "VENUE SNAPSHOT"}</span>
                <button type="button" aria-label="Close plan proof" onClick={() => setOpen(false)}>
                  ×
                </button>
              </div>
              <h3>{activePlan ? `Plan v${activePlan.plan_version} is live.` : "No plan saved yet."}</h3>
              <dl className="proof-rows">
                <div>
                  <dt>Event snapshot</dt>
                  <dd>v{eventVersion ?? activePlan?.event_version ?? "—"}</dd>
                </div>
                {activePlan ? (
                  <>
                    <div>
                      <dt>Solver result</dt>
                      <dd>{activePlan.solver_status}</dd>
                    </div>
                    <div>
                      <dt>Verified &amp; saved</dt>
                      <dd>{activePlan.status === "ACTIVE" ? "Active plan" : activePlan.status}</dd>
                    </div>
                    {solverTime !== null ? (
                      <div>
                        <dt>Solver time</dt>
                        <dd>{formatMs(solverTime)}</dd>
                      </div>
                    ) : null}
                  </>
                ) : null}
                {job ? (
                  <>
                    <div>
                      <dt>Solver job</dt>
                      <dd title={job.job_id}>{job.job_id}</dd>
                    </div>
                    <div>
                      <dt>Job status</dt>
                      <dd>{job.status}</dd>
                    </div>
                    {job.solve_ms !== null ? (
                      <div>
                        <dt>Job solve time</dt>
                        <dd>{formatMs(job.solve_ms)}</dd>
                      </div>
                    ) : null}
                    {job.workflow_ms !== null ? (
                      <div>
                        <dt>Workflow time</dt>
                        <dd>{formatMs(job.workflow_ms)}</dd>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </dl>
              <p className="proof-note">
                {job
                  ? "Values come directly from the current API response."
                  : "Job details are omitted after a refresh because no active job is in memory. Only persisted snapshot values are shown."}
              </p>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
