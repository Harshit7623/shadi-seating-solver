import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Flower2,
  LoaderCircle,
  RotateCcw,
  TriangleAlert,
  X,
} from "lucide-react";
import { seatingApi } from "@/api/client";
import { CandidateReview } from "@/components/CandidateReview";
import { Modal } from "@/components/Modal";
import { Sidebar } from "@/components/Sidebar";
import { Topbar } from "@/components/Topbar";
import { VenuePanel } from "@/components/VenuePanel";
import { useEventFlow } from "@/hooks/useEventFlow";
import { projectVenue } from "@/venue/adapter";
import { buildPlanCsv, downloadCsv } from "@/venue/csv";

export default function App() {
  const flow = useEventFlow(seatingApi);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [activeRuleId, setActiveRuleId] = useState<string | null>(null);
  const [showReset, setShowReset] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [chaosCap, setChaosCap] = useState<number | null>(20);
  const [focusRequest, setFocusRequest] = useState<{ ids: string[]; nonce: number } | null>(null);
  const focusNonce = useRef(0);

  const snapshot = flow.snapshot;
  const activePlan = snapshot?.active_plan ?? null;
  const validCandidate =
    snapshot?.candidate_plan && !flow.staleCandidate && !flow.reviewFailure
      ? snapshot.candidate_plan
      : null;
  const activeModel = useMemo(
    () => (snapshot ? projectVenue(snapshot.event, activePlan) : null),
    [snapshot, activePlan],
  );
  const displayModel = useMemo(
    () => (snapshot ? projectVenue(snapshot.event, validCandidate ?? activePlan) : null),
    [snapshot, validCandidate, activePlan],
  );
  const lateAdded =
    snapshot?.event.parties.some((party) => party.id === snapshot.late_party.id) ?? false;
  const addedLateParty =
    snapshot?.event.parties.find((party) => party.id === snapshot.late_party.id) ?? null;

  useEffect(() => {
    if (!displayModel) return;
    setSelectedTableId((current) => {
      if (current && displayModel.tables.some((table) => table.id === current)) return current;
      return displayModel.tables[0]?.id ?? null;
    });
  }, [displayModel]);

  useEffect(() => {
    if (!flow.notice) return;
    const timer = window.setTimeout(flow.clearNotice, 5500);
    return () => window.clearTimeout(timer);
  }, [flow.notice, flow.clearNotice]);

  useEffect(() => {
    if (!localNotice) return;
    const timer = window.setTimeout(() => setLocalNotice(null), 5500);
    return () => window.clearTimeout(timer);
  }, [localNotice]);

  const eventVersion = snapshot?.event.event_version ?? null;
  const activePlanVersion = snapshot?.meta.active_plan_version ?? null;

  const focusTables = useCallback((ids: string[]) => {
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) return;
    focusNonce.current += 1;
    setFocusRequest({ ids: unique, nonce: focusNonce.current });
  }, []);

  const exportPlan = useCallback(() => {
    if (!activeModel || !activePlan) return;
    const csv = buildPlanCsv(activeModel);
    downloadCsv(
      `shaadi-seating-event${activePlan.event_version}-plan${activePlan.plan_version}.csv`,
      csv,
    );
    setLocalNotice(
      `CSV exported for active plan v${activePlan.plan_version} with ${activePlan.metrics.seated_guest_count} seated guests.`,
    );
  }, [activeModel, activePlan]);

  const confirmReset = async () => {
    setShowReset(false);
    setChaosCap(20);
    await flow.resetEvent();
  };

  const handleAddLateRsvp = () => {
    if (lateAdded) return;
    void flow.addLateRsvpAndSolve({ chaosCap });
  };

  const handleSelectCap = (cap: number | null) => {
    if (cap === chaosCap) return;
    setChaosCap(cap);
    if (validCandidate) {
      void flow.generatePlan({ chaosCap: cap });
    }
  };

  const handleSolveCap = (cap: number | null) => {
    setChaosCap(cap);
    void flow.generatePlan({ chaosCap: cap });
  };

  if (flow.isLoading && !snapshot) {
    return (
      <div className="app-shell">
        <Topbar
          title="Winter Shaadi"
          eventVersion={null}
          activePlanVersion={null}
          tableCount={null}
          totalSeats={null}
          isSolving={false}
          isResetting={false}
          canExport={false}
          onExport={exportPlan}
          onReset={() => undefined}
          onHelp={() => setShowHelp(true)}
        />
        <div className="app-loading" role="status">
          <Flower2 size={34} />
          <p>Preparing your winter pavilion…</p>
        </div>
      </div>
    );
  }

  if (!snapshot || !displayModel || !activeModel) {
    return (
      <div className="app-shell">
        <Topbar
          title="Winter Shaadi"
          eventVersion={null}
          activePlanVersion={null}
          tableCount={null}
          totalSeats={null}
          isSolving={false}
          isResetting={false}
          canExport={false}
          onExport={exportPlan}
          onReset={() => undefined}
          onHelp={() => setShowHelp(true)}
        />
        <main className="app-error-panel" role="alert" data-testid="load-error">
          <AlertCircle size={34} />
          <h2>We couldn&apos;t open the celebration.</h2>
          <p>{flow.error ?? "The seating service did not respond."}</p>
          <button type="button" className="button primary" onClick={() => void flow.refreshEvent()}>
            <RotateCcw size={15} />
            Try again
          </button>
        </main>
      </div>
    );
  }

  const displayNotice = localNotice ?? flow.notice;
  const showCandidateReview =
    flow.staleCandidate !== null ||
    flow.reviewFailure !== null ||
    validCandidate !== null ||
    (flow.isSolving && lateAdded && snapshot.candidate_plan === null);

  return (
    <div className="app-shell">
      <Topbar
        title={snapshot.event.title}
        eventVersion={eventVersion}
        activePlanVersion={activePlanVersion}
        tableCount={displayModel.tables.length}
        totalSeats={displayModel.totalSeats}
        isSolving={flow.isSolving}
        isResetting={flow.isResetting}
        isAddingLateRsvp={flow.isAddingLateRsvp}
        canExport={activePlan !== null && !flow.isSolving && !flow.isAddingLateRsvp}
        onExport={exportPlan}
        onReset={() => setShowReset(true)}
        onHelp={() => setShowHelp(true)}
        chaosCap={chaosCap}
        lateName={snapshot.late_party.name}
        lateSize={snapshot.late_party.size}
        lateAdded={lateAdded}
        onAddLateRsvp={handleAddLateRsvp}
        onChangeChaosCap={setChaosCap}
      />

      <div
        className={`workspace${showCandidateReview ? " has-candidate" : ""}`}
        data-testid="workspace"
      >
        <Sidebar
          model={displayModel}
          constraints={snapshot.event.constraints}
          activeRuleId={activeRuleId}
          onChangeRule={setActiveRuleId}
          selectedTableId={selectedTableId}
          onSelectTable={(id) => setSelectedTableId(id)}
          onFocusTables={focusTables}
          staleCandidate={flow.staleCandidate}
          isUpdatingConstraints={flow.isUpdatingConstraints}
          onUpdateConstraints={flow.updateConstraints}
        />
        <VenuePanel
          model={displayModel}
          activePlan={activePlan}
          candidatePlan={validCandidate}
          planDiff={validCandidate ? flow.candidateDiff : null}
          selectedTableId={selectedTableId}
          onSelectTable={(id) => setSelectedTableId(id)}
          activeRuleId={activeRuleId}
          isSolving={flow.isSolving}
          job={flow.job}
          focusRequest={focusRequest}
          onGenerate={() => void flow.generatePlan({ chaosCap: null })}
        />
        {showCandidateReview ? (
          <CandidateReview
            activePlan={activePlan}
            event={snapshot.event}
            lateParty={addedLateParty ?? snapshot.late_party}
            candidatePlan={validCandidate}
            candidateDiff={flow.candidateDiff}
            chaosCap={chaosCap}
            staleCandidate={flow.staleCandidate}
            reviewFailure={flow.reviewFailure}
            isSolving={flow.isSolving}
            isApplying={flow.isApplyingCandidate}
            onSelectCap={handleSelectCap}
            onSolveCap={handleSolveCap}
            onAccept={(plan) => void flow.acceptCandidate(plan)}
            onDiscard={(plan) => void flow.discardCandidate(plan)}
            onDismissStale={flow.dismissStaleCandidate}
            onFocusTables={focusTables}
          />
        ) : null}
      </div>

      {flow.error ? (
        <div className="error-banner" role="alert" data-testid="flow-error">
          <TriangleAlert size={17} />
          <div>
            <b>We need your attention.</b>
            <span>{flow.error}</span>
          </div>
          <button type="button" aria-label="Dismiss error" onClick={flow.clearError}>
            <X size={14} />
          </button>
        </div>
      ) : null}

      {displayNotice ? (
        <div className="notice" role="status" data-testid="flow-notice">
          <Check size={16} />
          <span>{displayNotice}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => {
              if (localNotice) setLocalNotice(null);
              if (flow.notice) flow.clearNotice();
            }}
          >
            <X size={13} />
          </button>
        </div>
      ) : null}

      <Modal
        open={showReset}
        title="Start the event afresh?"
        description="This clears the active plan and restores the original 390-guest guest list and 40 tables."
        onClose={() => setShowReset(false)}
      >
        <div className="modal-actions">
          <button
            type="button"
            className="button secondary"
            onClick={() => setShowReset(false)}
            disabled={flow.isResetting}
          >
            Keep current plan
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => void confirmReset()}
            disabled={flow.isResetting}
            data-testid="confirm-reset"
          >
            {flow.isResetting ? (
              <LoaderCircle size={14} className="spin" />
            ) : (
              <RotateCcw size={14} />
            )}
            {flow.isResetting ? "Resetting…" : "Reset event"}
          </button>
        </div>
      </Modal>

      <Modal
        open={showHelp}
        title="Make yourself at home."
        description="Explore the winter pavilion, inspect any table, and trust the verified plan."
        onClose={() => setShowHelp(false)}
      >
        <div className="help-content">
          <p>
            <b>3D view:</b> drag to orbit, scroll or pinch to zoom, right-drag to pan, and click a
            table or its tag to inspect it. Double-click a table—or use the Focus button—to frame
            it. The Aisle preset shows the entrance path, and Reset restores the current view.
          </p>
          <p>
            <b>2D plan:</b> switch to the Plan view for a crisp SVG floorplan with thermal,
            occupancy and accessibility markers. It works even without WebGL.
          </p>
          <p>
            <b>Rules:</b> select a rule to highlight its tables and focus them in 3D. Hard
            constraints are always enforced by the solver. Quick rule ideas run locally and open
            a draft in the rule editor for your review before anything is saved.
          </p>
          <p>
            <b>Generate:</b> the AWS solver runs in Step Functions, verifies every assignment, and
            saves the plan before it appears here. Export the active plan as CSV at any time.
          </p>
          <p>
            <b>Reset:</b> clears the active plan and starts again from the original guest list.
          </p>
        </div>
      </Modal>
    </div>
  );
}
