import {
  ArrowRight,
  Check,
  ChevronRight,
  Focus,
  LoaderCircle,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  CHAOS_CAPS,
  chaosCapLabel,
  recoveryChaosCap,
} from "@/venue/chaos";
import type { StaleCandidate, ReviewFailure } from "@/hooks/useEventFlow";
import type {
  EventSnapshot,
  Party,
  Plan,
  PlanDiff,
} from "@/types/contracts";

interface CandidateReviewProps {
  activePlan: Plan | null;
  event: EventSnapshot;
  lateParty: Party | null;
  candidatePlan: Plan | null;
  candidateDiff: PlanDiff | null;
  chaosCap: number | null;
  staleCandidate: StaleCandidate | null;
  reviewFailure: ReviewFailure | null;
  isSolving: boolean;
  isApplying: boolean;
  onSelectCap: (cap: number | null) => void;
  onSolveCap: (cap: number | null) => void;
  onAccept: (plan: Plan) => void;
  onDiscard: (plan: Plan | null) => void;
  onDismissStale: () => void;
  onFocusTables: (ids: string[]) => void;
  onCollapseInspector?: () => void;
}

function formatSolveTime(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${ms} ms`;
}

function tableLabel(event: EventSnapshot, tableId: string): string {
  return event.hall.tables.find((table) => table.id === tableId)?.label ?? tableId;
}

function capBlockText(cap: number | null): string {
  if (cap === null) return "No limit on existing guests moving";
  if (cap === 0) return "No existing guest may move";
  return `Move up to ${cap} existing guests`;
}

function InspectorCollapseButton({ onCollapse }: { onCollapse?: () => void }) {
  if (!onCollapse) return null;
  return (
    <button
      type="button"
      className="inspector-collapse-button"
      aria-label="Collapse Inspector"
      aria-expanded="true"
      title="Collapse Inspector"
      onClick={onCollapse}
      data-testid="collapse-inspector"
    >
      <ChevronRight size={14} />
    </button>
  );
}

interface CapSelectorProps {
  chaosCap: number | null;
  disabled: boolean;
  onSelectCap: (cap: number | null) => void;
}

function CapSelector({ chaosCap, disabled, onSelectCap }: CapSelectorProps) {
  return (
    <div className="cap-block">
      <div className="cap-label">
        <b>Chaos Cap</b>
        <span>{capBlockText(chaosCap)}</span>
      </div>
      <div className="cap-pills" role="group" aria-label="Chaos Cap">
        {CHAOS_CAPS.map((cap) => (
          <button
            key={chaosCapLabel(cap)}
            type="button"
            className={chaosCap === cap ? "active" : ""}
            aria-pressed={chaosCap === cap}
            disabled={disabled}
            onClick={() => onSelectCap(cap)}
            data-testid={`cap-pill-${cap === null ? "unlimited" : cap}`}
          >
            {chaosCapLabel(cap)}
          </button>
        ))}
      </div>
      <small>New late guests never count toward moved existing guests.</small>
    </div>
  );
}

export function CandidateReview({
  activePlan,
  event,
  lateParty,
  candidatePlan,
  candidateDiff,
  chaosCap,
  staleCandidate,
  reviewFailure,
  isSolving,
  isApplying,
  onSelectCap,
  onSolveCap,
  onAccept,
  onDiscard,
  onDismissStale,
  onFocusTables,
  onCollapseInspector,
}: CandidateReviewProps) {
  const activeLabel = activePlan ? `Plan v${activePlan.plan_version}` : "Your active plan";

  if (staleCandidate) {
    return (
      <aside
        className="candidate-dock"
        aria-label="Candidate plan review"
        data-testid="candidate-review"
      >
        <div className="candidate-panel">
          <div className="candidate-head">
            <span className="eyebrow">CANDIDATE REVIEW</span>
            <div className="candidate-head-actions">
              <span className="status-pill blocked">Outdated</span>
              <InspectorCollapseButton onCollapse={onCollapseInspector} />
            </div>
          </div>
          <div className="stale-candidate-card" role="status" data-testid="stale-candidate-card">
            <TriangleAlert size={19} />
            <h2>Candidate v{staleCandidate.planVersion} is outdated.</h2>
            <p>
              Because {staleCandidate.reason} after candidate v{staleCandidate.planVersion} was
              solved, it can no longer be accepted. {activeLabel} is unchanged.
            </p>
          </div>
          <CapSelector
            chaosCap={chaosCap}
            disabled={isSolving || isApplying}
            onSelectCap={onSelectCap}
          />
          <div className="candidate-actions">
            <button
              type="button"
              className="button secondary"
              onClick={onDismissStale}
              disabled={isSolving || isApplying}
            >
              Dismiss
            </button>
            <button
              type="button"
              className="button primary"
              onClick={() => onSolveCap(chaosCap)}
              disabled={isSolving || isApplying}
              data-testid="resolve-stale"
            >
              <Sparkles size={14} />
              Re-solve
            </button>
          </div>
          <p className="candidate-foot">
            Re-solving uses {activeLabel.toLowerCase()} as the base. The floorplan stays live until
            you accept a fresh candidate.
          </p>
        </div>
      </aside>
    );
  }

  if (reviewFailure) {
    const job = reviewFailure.job;
    const failedCap = reviewFailure.chaosCap;
    const isChaosFailure =
      job.status === "INFEASIBLE" && job.error_code === "INFEASIBLE_WITH_CHAOS_CAP";
    const recovery = isChaosFailure ? recoveryChaosCap(failedCap) : null;
    const lateSize = lateParty?.size ?? 6;
    let title = "No feasible plan found.";
    let body = job.error_message?.trim() || "No arrangement satisfies every hard rule.";
    if (isChaosFailure) {
      if (failedCap === 0) {
        title = "No room without moving existing guests.";
        body = `With a Chaos Cap of 0, no table can fit the ${lateSize} late guests together without moving an existing guest. Try Cap 20 to allow up to 20 existing guests to move; your active floorplan stays live until you accept.`;
      } else if (failedCap !== null) {
        title = `A Chaos Cap of ${failedCap} is too tight.`;
        body =
          job.error_message?.trim() ||
          `No valid seating plan fits within a Chaos Cap of ${failedCap}. Raise the cap or adjust the rules.`;
      }
    } else if (job.status === "TIMED_OUT") {
      title = "The solver timed out.";
      body = "No verified candidate was saved. Your active plan is unchanged.";
    } else if (job.status === "FAILED") {
      title = "This solve didn’t finish.";
      body = job.error_message?.trim() || "Try again with the same cap.";
    } else if (job.status === "STALE") {
      title = "This solve became stale.";
      body = "The event changed before the candidate was saved. Solve again from the latest state.";
    } else if (failedCap === null && job.status === "INFEASIBLE") {
      title = "No feasible plan found with Unlimited.";
    }

    const hasRecovery = isChaosFailure && recovery !== null;
    const lastCap = failedCap === null ? null : failedCap;
    return (
      <aside
        className="candidate-dock"
        aria-label="Candidate plan review"
        data-testid="candidate-review"
      >
        <div className="candidate-panel">
          <div className="candidate-head">
            <span className="eyebrow">CANDIDATE REVIEW</span>
            <div className="candidate-head-actions">
              <span className="status-pill blocked">No room</span>
              <InspectorCollapseButton onCollapse={onCollapseInspector} />
            </div>
          </div>
          <div className="infeasible-card" role="alert" data-testid="candidate-infeasible">
            <TriangleAlert size={19} />
            <h2>{title}</h2>
            <p>{body}</p>
          </div>
          <CapSelector
            chaosCap={chaosCap}
            disabled={isSolving || isApplying}
            onSelectCap={onSelectCap}
          />
          {hasRecovery ? (
            <div className="candidate-actions triple">
              <button
                type="button"
                className="button secondary"
                onClick={() => onDiscard(null)}
                disabled={isSolving || isApplying}
                data-testid="discard-candidate"
              >
                <X size={13} />
                {isApplying ? "Cancelling…" : "Cancel review"}
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() => onSolveCap(chaosCap)}
                disabled={isSolving || isApplying}
                data-testid="retry-current-cap"
              >
                Retry {chaosCapLabel(chaosCap)}
              </button>
              <button
                type="button"
                className="button primary"
                onClick={() => onSolveCap(recovery)}
                disabled={isSolving || isApplying}
                data-testid={failedCap === 0 ? "try-cap-20" : "try-cap-recovery"}
              >
                <Sparkles size={14} />
                Try Cap {chaosCapLabel(recovery)}
              </button>
            </div>
          ) : (
            <div className="candidate-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => onDiscard(null)}
                disabled={isSolving || isApplying}
                data-testid="discard-candidate"
              >
                <X size={13} />
                {isApplying ? "Cancelling…" : "Cancel review"}
              </button>
              <button
                type="button"
                className="button primary"
                onClick={() => onSolveCap(isChaosFailure ? lastCap : (lastCap ?? chaosCap))}
                disabled={isSolving || isApplying}
                data-testid="retry-solve"
              >
                <Sparkles size={14} />
                {isChaosFailure ? `Retry ${chaosCapLabel(lastCap)}` : "Try again"}
              </button>
            </div>
          )}
          <p className="candidate-foot">
            A solve never changes {activeLabel.toLowerCase()}. Only accepting a fresh candidate can
            replace it.
          </p>
        </div>
      </aside>
    );
  }

  if (!candidatePlan) {
    return (
      <aside
        className="candidate-dock"
        aria-label="Candidate plan review"
        aria-busy="true"
        data-testid="candidate-review"
      >
        <div className="candidate-panel">
          <div className="candidate-head">
            <span className="eyebrow">CANDIDATE REVIEW</span>
            <div className="candidate-head-actions">
              <span className="status-pill busy">Solving</span>
              <InspectorCollapseButton onCollapse={onCollapseInspector} />
            </div>
          </div>
          <div className="candidate-wait" role="status">
            <LoaderCircle size={17} className="spin" />
            <span>Preparing a verified candidate plan…</span>
          </div>
          <CapSelector
            chaosCap={chaosCap}
            disabled
            onSelectCap={onSelectCap}
          />
          <p className="candidate-foot">
            {activeLabel} remains live while the AWS solver checks every hard rule.
          </p>
        </div>
      </aside>
    );
  }

  const metrics = candidatePlan.metrics;
  const diff = candidateDiff;
  const movedGuests = diff?.moved_existing_guests ?? metrics.moved_existing_guests;
  const movedFamilies = diff?.moved_existing_parties ?? metrics.moved_existing_parties;
  const addedGuests = diff?.added_guests ?? lateParty?.size ?? 0;
  const addedParties = diff?.added_parties ?? [];
  const movedParties = diff?.moved_parties ?? [];
  const capMax = chaosCap;
  const progress =
    capMax === null
      ? movedGuests > 0
        ? 100
        : 0
      : capMax === 0
        ? movedGuests > 0
          ? 100
          : 0
        : Math.min(100, (movedGuests / capMax) * 100);
  const busy = isSolving || isApplying;
  const lateName = lateParty?.name ?? "Late RSVP";
  const lateSize = lateParty?.size ?? addedGuests;

  return (
    <aside
      className="candidate-dock"
      aria-label="Candidate plan review"
      aria-busy={busy}
      data-testid="candidate-review"
    >
      <div className="candidate-panel">
        <div className="candidate-head">
          <span className="eyebrow">CANDIDATE REVIEW</span>
          <div className="candidate-head-actions">
            <span className={`status-pill ${busy ? "busy" : "ok"}`}>
              {isApplying ? "Applying" : isSolving ? "Solving" : "Ready"}
            </span>
            <InspectorCollapseButton onCollapse={onCollapseInspector} />
          </div>
        </div>
        <div className="candidate-title">
          <h2>{lateName}</h2>
          <span className="late-count">+{lateSize} late guests</span>
        </div>
        <p className="sidebar-description">
          Candidate v{candidatePlan.plan_version} is verified. {activeLabel} stays untouched until
          you accept.
        </p>

        <CapSelector
          chaosCap={chaosCap}
          disabled={busy}
          onSelectCap={onSelectCap}
        />

        <div className={`candidate-body${busy ? " stale" : ""}`}>
          <div className="movement-budget" data-testid="movement-progress">
            <div className="movement-head">
              <span>Existing guests moved</span>
              <b>
                {movedGuests}
                <small> / {capMax === null ? "Unlimited" : capMax}</small>
              </b>
            </div>
            <div
              className={`movement-track${capMax === null ? " unlimited" : ""}`}
              role="progressbar"
              aria-label="Moved existing guests within Chaos Cap"
              aria-valuemin={0}
              aria-valuemax={capMax ?? undefined}
              aria-valuenow={movedGuests}
              aria-valuetext={`${movedGuests} existing guests moved toward a cap of ${chaosCapLabel(capMax)}`}
            >
              <span style={{ width: `${progress}%` }} />
            </div>
            <small>
              {movedFamilies} existing {movedFamilies === 1 ? "family" : "families"} would change
              tables. New late guests are excluded.
            </small>
          </div>

          <div className="diff-section" data-testid="diff-added">
            <div className="diff-head">
              <span className="eyebrow">ADDED · LATE RSVP</span>
              <span className="diff-total">+{addedGuests} guests</span>
            </div>
            {addedParties.length > 0 ? (
              addedParties.map((party) => (
                <button
                  key={party.party_id}
                  type="button"
                  className="diff-row added diff-focusable"
                  data-testid={`diff-added-${party.party_id}`}
                  onClick={() => onFocusTables([party.table_id])}
                  title="Focus this table in 3D"
                  aria-label={`Focus ${party.name} at ${tableLabel(event, party.table_id)} in 3D`}
                >
                  <span className="diff-count">+{party.size}</span>
                  <div>
                    <b>{party.name}</b>
                    <small>Seated together at {tableLabel(event, party.table_id)}</small>
                  </div>
                  <Focus size={13} />
                </button>
              ))
            ) : (
              <div className="diff-row added">
                <span className="diff-count">+{lateSize}</span>
                <div>
                  <b>{lateName}</b>
                  <small>Included together in candidate v{candidatePlan.plan_version}</small>
                </div>
                <Check size={13} />
              </div>
            )}
          </div>

          <div className="diff-section" data-testid="diff-moved">
            <div className="diff-head">
              <span className="eyebrow">MOVED EXISTING FAMILIES</span>
              <span className="diff-total">
                {movedFamilies} {movedFamilies === 1 ? "family" : "families"} · {movedGuests}{" "}
                {movedGuests === 1 ? "guest" : "guests"}
              </span>
            </div>
            {movedParties.length === 0 ? (
              <p className="diff-empty">
                No existing family changes tables. Added late guests are not counted as moved.
              </p>
            ) : (
              movedParties.map((party) => (
                <button
                  key={party.party_id}
                  type="button"
                  className="diff-row diff-focusable"
                  data-testid={`diff-moved-${party.party_id}`}
                  onClick={() => onFocusTables([party.from_table, party.to_table])}
                  title="Focus both tables in 3D"
                  aria-label={`Focus ${party.name}: ${tableLabel(event, party.from_table)} to ${tableLabel(event, party.to_table)} in 3D`}
                >
                  <span className="diff-count">{party.size}</span>
                  <div>
                    <b>{party.name}</b>
                    <small>
                      {tableLabel(event, party.from_table)}
                      <ArrowRight size={9} />
                      {tableLabel(event, party.to_table)}
                    </small>
                  </div>
                  <Focus size={13} />
                </button>
              ))
            )}
          </div>

          <div className="metrics-card" data-testid="candidate-metrics">
            <div className="metrics-head">
              <span className="eyebrow">VERIFIED METRICS</span>
              <span className="verified-badge">
                <ShieldCheck size={11} />
                Checked
              </span>
            </div>
            <div className="metric-grid">
              <div>
                <span>Guests seated</span>
                <b>
                  {metrics.seated_guest_count}
                  <small> / {metrics.attendee_count}</small>
                </b>
              </div>
              <div>
                <span>Avg. comfort</span>
                <b>
                  {metrics.average_comfort.toFixed(1)}
                  <small> / 100</small>
                </b>
              </div>
              <div>
                <span>Priority comfort</span>
                <b>
                  {metrics.priority_weighted_comfort.toFixed(1)}
                  <small> / 100</small>
                </b>
              </div>
              <div>
                <span>Lowest table</span>
                <b>
                  {metrics.minimum_party_comfort}
                  <small> / 100</small>
                </b>
              </div>
              <div>
                <span>Moved existing</span>
                <b>
                  {metrics.moved_existing_guests}
                  <small> guests</small>
                </b>
              </div>
              <div>
                <span>Solver time</span>
                <b>{formatSolveTime(metrics.solver_time_ms)}</b>
              </div>
            </div>
          </div>
        </div>

        <div className="candidate-actions">
          <button
            type="button"
            className="button secondary"
            onClick={() => onDiscard(candidatePlan)}
            disabled={busy}
            data-testid="discard-candidate"
          >
            <X size={14} />
            {isApplying ? "Discarding…" : "Discard"}
          </button>
          <button
            type="button"
            className="button primary accept-plan-button"
            onClick={() => onAccept(candidatePlan)}
            disabled={busy}
            data-testid="accept-candidate"
          >
            {isApplying ? (
              <LoaderCircle size={14} className="spin" />
            ) : (
              <Check size={14} />
            )}
            {isApplying ? "Applying…" : "Accept plan"}
          </button>
        </div>
        <p className="candidate-foot">
          Accepting replaces {activeLabel.toLowerCase()} with candidate v
          {candidatePlan.plan_version}. Locked tables, accessible seating and hard rules are
          verified.
        </p>
      </div>
    </aside>
  );
}
