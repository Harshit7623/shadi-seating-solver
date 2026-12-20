import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  Flower2,
  RotateCcw,
  TriangleAlert,
  X,
} from "lucide-react";
import { seatingApi } from "@/api/client";
import { AddFamilyModal } from "@/components/AddFamilyModal";
import { CandidateReview } from "@/components/CandidateReview";
import { ImportCsvModal } from "@/components/ImportCsvModal";
import { Modal } from "@/components/Modal";
import { Sidebar } from "@/components/Sidebar";
import { Topbar } from "@/components/Topbar";
import { VenuePanel } from "@/components/VenuePanel";
import { useEventFlow, type SolveOptions } from "@/hooks/useEventFlow";
import type {
  ImportPartiesRequest,
  PartyInput,
  ResetMode,
} from "@/types/contracts";
import { projectVenue } from "@/venue/adapter";
import { buildPlanCsv, downloadCsv } from "@/venue/csv";
import { downloadPartyCsvTemplate } from "@/venue/partyCsv";

export default function App() {
  const flow = useEventFlow(seatingApi);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [activeRuleId, setActiveRuleId] = useState<string | null>(null);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showAddFamily, setShowAddFamily] = useState(false);
  const [showImportCsv, setShowImportCsv] = useState(false);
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
  const hasParties = (snapshot?.event.parties.length ?? 0) > 0;
  const lateAdded =
    snapshot?.event.parties.some((party) => party.id === snapshot.late_party.id) ?? false;
  const addedLateParty =
    snapshot?.event.parties.find((party) => party.id === snapshot.late_party.id) ?? null;
  const showCandidateReview =
    hasParties &&
    (flow.staleCandidate !== null ||
      flow.reviewFailure !== null ||
      validCandidate !== null ||
      (flow.isSolving && lateAdded && snapshot?.candidate_plan === null));

  useEffect(() => {
    if (!displayModel) return;
    setSelectedTableId((current) => {
      if (current && displayModel.tables.some((table) => table.id === current)) return current;
      return displayModel.tables[0]?.id ?? null;
    });
  }, [displayModel]);

  useEffect(() => {
    if (showCandidateReview) setInspectorCollapsed(false);
  }, [showCandidateReview]);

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

  const selectTable = useCallback((id: string) => {
    setSelectedTableId(id);
    setInspectorCollapsed(false);
  }, []);

  const changeRule = useCallback((id: string | null) => {
    setActiveRuleId(id);
    if (id) setInspectorCollapsed(false);
  }, []);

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

  useEffect(() => {
    if (!activeRuleId) return;
    if (!snapshot?.event.constraints.some((rule) => rule.id === activeRuleId)) {
      setActiveRuleId(null);
    }
  }, [snapshot, activeRuleId]);

  const isMutatingParties =
    flow.isAddingParty || flow.isImportingParties || flow.isDeletingParty;

  const handleReset = useCallback(
    async (mode: ResetMode) => {
      setChaosCap(20);
      setActiveRuleId(null);
      setFocusRequest(null);
      setInspectorCollapsed(false);
      setLocalNotice(null);
      setShowAddFamily(false);
      setShowImportCsv(false);
      await flow.resetEvent(mode);
    },
    [flow],
  );

  const openAddFamily = () => {
    if (isMutatingParties) return;
    setShowImportCsv(false);
    setShowAddFamily(true);
  };

  const openImportCsv = () => {
    if (isMutatingParties) return;
    setShowAddFamily(false);
    setShowImportCsv(true);
  };

  const handleAddParty = async (input: PartyInput): Promise<boolean> => {
    const saved = await flow.addParty(input);
    if (saved) setLocalNotice(null);
    return saved;
  };

  const handleImportParties = async (request: ImportPartiesRequest): Promise<boolean> => {
    const saved = await flow.importParties(request);
    if (saved) {
      setActiveRuleId(null);
      setLocalNotice(null);
    }
    return saved;
  };

  const handleDeleteParty = async (partyId: string): Promise<boolean> => {
    const saved = await flow.deleteParty(partyId);
    if (saved) setLocalNotice(null);
    return saved;
  };

  const generatePlan = useCallback(
    (options?: SolveOptions) => {
      if (!hasParties || isMutatingParties) return;
      void flow.generatePlan(options);
    },
    [flow, hasParties, isMutatingParties],
  );

  const handleAddLateRsvp = () => {
    if (lateAdded || !hasParties || isMutatingParties) return;
    void flow.addLateRsvpAndSolve({ chaosCap });
  };

  const handleSelectCap = (cap: number | null) => {
    if (cap === chaosCap) return;
    setChaosCap(cap);
    if (validCandidate && hasParties) {
      generatePlan({ chaosCap: cap });
    }
  };

  const handleSolveCap = (cap: number | null) => {
    setChaosCap(cap);
    generatePlan({ chaosCap: cap });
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
        canExport={
          activePlan !== null &&
          hasParties &&
          activeModel.seatedGuests > 0 &&
          !flow.isSolving &&
          !flow.isAddingLateRsvp
        }
        onExport={exportPlan}
        onReset={(mode) => void handleReset(mode)}
        onHelp={() => setShowHelp(true)}
        chaosCap={chaosCap}
        lateName={snapshot.late_party.name}
        lateSize={snapshot.late_party.size}
        lateAdded={lateAdded}
        onAddLateRsvp={handleAddLateRsvp}
        onChangeChaosCap={handleSelectCap}
      />

      <div
        className={`workspace${showCandidateReview ? " has-candidate" : ""}${inspectorCollapsed ? " inspector-collapsed" : ""}`}
        data-testid="workspace"
      >
        <Sidebar
          model={displayModel}
          constraints={snapshot.event.constraints}
          activeRuleId={activeRuleId}
          onChangeRule={changeRule}
          selectedTableId={selectedTableId}
          onSelectTable={selectTable}
          onFocusTables={focusTables}
          staleCandidate={flow.staleCandidate}
          isUpdatingConstraints={flow.isUpdatingConstraints}
          serverError={flow.error}
          onUpdateConstraints={flow.updateConstraints}
          onAddFamily={openAddFamily}
          onImportCsv={openImportCsv}
          onDownloadTemplate={downloadPartyCsvTemplate}
          isMutatingParties={isMutatingParties}
          onDeleteParty={handleDeleteParty}
        />
        <VenuePanel
          model={displayModel}
          activePlan={activePlan}
          candidatePlan={validCandidate}
          planDiff={validCandidate ? flow.candidateDiff : null}
          selectedTableId={selectedTableId}
          onSelectTable={selectTable}
          activeRuleId={activeRuleId}
          showInspector={!inspectorCollapsed && !showCandidateReview}
          onCollapseInspector={() => setInspectorCollapsed(true)}
          isSolving={flow.isSolving}
          job={flow.job}
          focusRequest={focusRequest}
          onGenerate={() => generatePlan({ chaosCap: null })}
          onAddFamily={openAddFamily}
          onLoadSample={() => void handleReset("sample")}
          onImportCsv={openImportCsv}
          onDownloadTemplate={downloadPartyCsvTemplate}
          isMutatingParties={isMutatingParties}
        />
        {showCandidateReview && !inspectorCollapsed ? (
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
            onCollapseInspector={() => setInspectorCollapsed(true)}
          />
        ) : null}
        {inspectorCollapsed ? (
          <button
            type="button"
            className="inspector-rail-toggle glass-panel"
            aria-label="Expand Inspector"
            aria-expanded="false"
            onClick={() => setInspectorCollapsed(false)}
            data-testid="expand-inspector"
          >
            <ChevronLeft size={13} />
            <span>Inspector</span>
          </button>
        ) : null}
      </div>

      <div className="flow-banner-layer">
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
      </div>

      <AddFamilyModal
        open={showAddFamily}
        isSaving={flow.isAddingParty}
        serverError={flow.error}
        onClose={() => setShowAddFamily(false)}
        onSubmit={handleAddParty}
      />

      <ImportCsvModal
        open={showImportCsv}
        isImporting={flow.isImportingParties}
        serverError={flow.error}
        onClose={() => setShowImportCsv(false)}
        onImport={handleImportParties}
        onDownloadTemplate={downloadPartyCsvTemplate}
      />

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
            <b>Families:</b> add a household, import a CSV to replace or append the roster, or
            remove a family from the Guest List tab. Removing a family also clears rules that
            mention it.
          </p>
          <p>
            <b>Reset:</b> choose a blank wedding (0 guests) or reload the 390-guest sample
            unseated. Both clear the active plan and any pending candidate.
          </p>
        </div>
      </Modal>
    </div>
  );
}
