import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Accessibility,
  Armchair,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Flame,
  Focus,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  Map,
  Minus,
  MousePointer2,
  Plus,
  RotateCcw,
  Sparkles,
  Sun,
  TriangleAlert,
  Upload,
  UserPlus,
  Wind,
} from "lucide-react";
import { PlanProof } from "@/components/PlanProof";
import type { Plan, PlanDiff, SolveJob } from "@/types/contracts";
import type { VenueModel } from "@/venue/adapter";
import { candidateScenePlan } from "@/venue/diff";
import { FloorplanSvg } from "@/venue/FloorplanSvg";
import { SceneView, type SceneViewHandle } from "@/venue/SceneView";

interface VenuePanelProps {
  model: VenueModel;
  activePlan: Plan | null;
  candidatePlan: Plan | null;
  planDiff: PlanDiff | null;
  selectedTableId: string | null;
  onSelectTable: (id: string) => void;
  activeRuleId: string | null;
  isSolving: boolean;
  job: SolveJob | null;
  focusRequest?: { ids: string[]; nonce: number } | null;
  showInspector?: boolean;
  onCollapseInspector?: () => void;
  onGenerate: () => void;
  onAddFamily: () => void;
  onLoadSample: () => void;
  onImportCsv: () => void;
  onDownloadTemplate: () => void;
  isMutatingParties: boolean;
}

const VIEW_OPTIONS = [
  { id: "glasshouse", label: "3D View" },
  { id: "aisle", label: "Aisle" },
  { id: "top", label: "Top View" },
  { id: "mandap", label: "Mandap" },
  { id: "svg", label: "2D SVG" },
] as const;

const LABEL_MODES: Array<"minimal" | "compact" | "off"> = ["minimal", "compact", "off"];
const LABEL_LABELS: Record<"minimal" | "compact" | "off", string> = {
  minimal: "Minimal",
  compact: "Detailed",
  off: "Off",
};

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function jobProgress(job: SolveJob | null, isSolving: boolean): string {
  if (!isSolving) return "Starting the solver…";
  if (!job) return "Starting the solver…";
  if (job.status === "QUEUED") return "Queued in AWS Step Functions…";
  if (job.status === "RUNNING") return "Arranging guests and checking every rule…";
  if (job.status === "SUCCEEDED") return "Saving the verified plan…";
  return "Finishing up…";
}

export function VenuePanel({
  model,
  activePlan,
  candidatePlan,
  planDiff,
  selectedTableId,
  onSelectTable,
  activeRuleId,
  isSolving,
  job,
  focusRequest = null,
  showInspector = true,
  onCollapseInspector,
  onGenerate,
  onAddFamily,
  onLoadSample,
  onImportCsv,
  onDownloadTemplate,
  isMutatingParties,
}: VenuePanelProps) {
  const sceneRef = useRef<SceneViewHandle>(null);
  const [viewMode, setViewMode] = useState<"3d" | "svg">("3d");
  const [viewPreset, setViewPreset] = useState("glasshouse");
  const [mood, setMood] = useState<"morning" | "dusk">("morning");
  const [halos, setHalos] = useState(true);
  const [labelMode, setLabelMode] = useState<"minimal" | "compact" | "off">("minimal");
  const [sceneAttempt, setSceneAttempt] = useState(0);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);

  const selectedTable =
    model.tables.find((table) => table.id === selectedTableId) ?? model.tables[0] ?? null;
  const activeRule = model.rules.find((rule) => rule.id === activeRuleId) ?? null;
  const isBlankWedding = model.parties.length === 0;
  const displayPlan = isBlankWedding ? null : (candidatePlan ?? activePlan);
  const hasFreshMetrics =
    displayPlan !== null && displayPlan.event_version === model.eventVersion;
  const metrics = hasFreshMetrics ? displayPlan.metrics : null;
  const seatedGuests = isBlankWedding ? 0 : (metrics?.seated_guest_count ?? model.seatedGuests);
  const openSeats = Math.max(0, model.totalSeats - seatedGuests);
  const averageComfort = isBlankWedding ? 0 : (metrics?.average_comfort ?? model.averageComfort);
  const movedGuests = isBlankWedding ? 0 : (metrics?.moved_existing_guests ?? 0);
  const hasActivePlan = displayPlan !== null;
  const sceneCandidate = useMemo(() => candidateScenePlan(planDiff), [planDiff]);

  useLayoutEffect(() => {
    document.body.classList.toggle("theme-dusk", mood === "dusk");
    return () => document.body.classList.remove("theme-dusk");
  }, [mood]);

  useEffect(() => {
    if (!focusRequest || viewMode !== "3d") return;
    sceneRef.current?.focusTables(focusRequest.ids);
  }, [focusRequest, viewMode]);

  const selectView = (option: string) => {
    if (option === "svg") {
      setViewMode("svg");
      return;
    }
    if (viewMode === "3d" && viewPreset === option) {
      sceneRef.current?.resetCamera(option);
      return;
    }
    if (sceneAttempt > 0) {
      setSceneAttempt((attempt) => attempt + 1);
    }
    setFallbackReason(null);
    setViewMode("3d");
    setViewPreset(option);
  };

  const handleSceneFallback = (reason: string) => {
    setFallbackReason(reason);
    setViewMode("svg");
  };

  const moveSelection = (direction: -1 | 1) => {
    if (!selectedTable || model.tables.length === 0) return;
    const index = model.tables.findIndex((table) => table.id === selectedTable.id);
    const nextIndex = (index + direction + model.tables.length) % model.tables.length;
    const next = model.tables[nextIndex];
    if (next) onSelectTable(next.id);
  };

  return (
    <main className="venue-workspace">
      <div className="venue-toolbar">
        <div className="view-controls glass-panel" role="group" aria-label="Venue view">
          {VIEW_OPTIONS.map((view) => {
            const active =
              view.id === "svg" ? viewMode === "svg" : viewMode === "3d" && viewPreset === view.id;
            return (
              <button
                key={view.id}
                type="button"
                className={active ? "active" : ""}
                aria-pressed={active}
                onClick={() => selectView(view.id)}
              >
                {view.label}
              </button>
            );
          })}
        </div>

        <div className="mood-toggle glass-panel" role="group" aria-label="Lighting mood">
          <button
            type="button"
            className={mood === "morning" ? "active" : ""}
            aria-pressed={mood === "morning"}
            onClick={() => setMood("morning")}
          >
            <span aria-hidden="true">☀</span> Daylight
          </button>
          <button
            type="button"
            className={mood === "dusk" ? "active" : ""}
            aria-pressed={mood === "dusk"}
            onClick={() => setMood("dusk")}
          >
            <span aria-hidden="true">✨</span> Golden Dusk
          </button>
        </div>

      </div>

      <div className="venue-stage" data-venue-mode={viewMode}>
        {viewMode === "3d" ? (
          <SceneView
            key={`${model.eventId}-${model.eventVersion}-${sceneAttempt}`}
            ref={sceneRef}
            model={model}
            selectedId={selectedTable?.id ?? null}
            viewPreset={viewPreset}
            mood={mood}
            halos={halos}
            labelMode={labelMode}
            activeRuleId={activeRuleId}
            candidatePlan={sceneCandidate}
            onSelect={onSelectTable}
            onFallback={handleSceneFallback}
          />
        ) : (
          <FloorplanSvg
            model={model}
            selectedId={selectedTable?.id ?? null}
            onSelect={onSelectTable}
            activeRule={activeRule}
            planDiff={planDiff}
          />
        )}

        {viewMode === "3d" ? (
          <div className="zoom-controls">
            <button
              type="button"
              aria-label="Zoom in"
              title="Zoom in"
              onClick={() => sceneRef.current?.zoom(0.9)}
            >
              <Plus size={16} />
            </button>
            <button
              type="button"
              aria-label="Zoom out"
              title="Zoom out"
              onClick={() => sceneRef.current?.zoom(1.1)}
            >
              <Minus size={16} />
            </button>
            <span />
            <button
              type="button"
              aria-label="Focus selected table"
              title="Focus selected table"
              disabled={!selectedTable}
              onClick={() => selectedTable && sceneRef.current?.focusTable(selectedTable.id)}
            >
              <Focus size={16} />
            </button>
            <button
              type="button"
              aria-label="Reset camera"
              title={`Reset ${viewPreset === "glasshouse" ? "3D" : viewPreset} view`}
              onClick={() => sceneRef.current?.resetCamera(viewPreset)}
            >
              <RotateCcw size={16} />
            </button>
          </div>
        ) : null}

        <div className="stage-display-controls glass-panel" role="group" aria-label="Canvas display">
          <button
            type="button"
            className="toolbar-toggle thermal-toggle"
            role="switch"
            aria-checked={halos}
            aria-label="Thermal zones"
            onClick={() => setHalos((value) => !value)}
          >
            <span className={`switch-track${halos ? " on" : ""}`} aria-hidden="true">
              <span />
            </span>
            Thermal zones
          </button>
          <button
            type="button"
            className="toolbar-toggle"
            aria-label={`Table tags: ${LABEL_LABELS[labelMode]}. Change table tags mode`}
            onClick={() => {
              const index = LABEL_MODES.indexOf(labelMode);
              setLabelMode(LABEL_MODES[(index + 1) % LABEL_MODES.length] ?? "minimal");
            }}
          >
            <Layers3 size={12} />
            Table tags: {LABEL_LABELS[labelMode]}
          </button>
          <div className="stage-highlight-legend" aria-label="Canvas highlight legend">
            <span><i className="legend-selected" />Selected</span>
            <span><i className="legend-access" />Accessible</span>
            <span><i className="legend-rule" />Rule highlight</span>
          </div>
        </div>

        {fallbackReason ? (
          <div className="scene-fallback-note" role="status" title={fallbackReason}>
            <TriangleAlert size={13} />
            Showing the 2D floorplan because 3D could not start.
          </div>
        ) : null}

        {isSolving ? (
          <div className="solving-pill" role="status" aria-live="polite">
            <LoaderCircle size={14} className="spin" />
            {jobProgress(job, isSolving)}
          </div>
        ) : null}

        {isBlankWedding ? (
          <section className="empty-plan-card blank-wedding-card" data-testid="blank-wedding-empty">
            <span className="eyebrow">
              <span />
              A FRESH MANDAP
            </span>
            <h2>Your guest list is a blank page</h2>
            <p>
              Add your first family or bring a CSV list to start shaping the seating for this
              wedding. You can add rules, import more families, and generate a verified plan once
              your guests are in.
            </p>
            <div className="blank-card-actions">
              <button
                type="button"
                className="button primary"
                onClick={onAddFamily}
                disabled={isMutatingParties}
                data-testid="blank-add-first-family"
              >
                <UserPlus size={14} />
                Add Your First Family
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={onLoadSample}
                disabled={isMutatingParties}
                data-testid="blank-load-sample"
              >
                <Sparkles size={13} />
                Load 390-Guest Sample
              </button>
            </div>
            <div className="blank-card-tools">
              <button
                type="button"
                className="text-link-button"
                onClick={onImportCsv}
                disabled={isMutatingParties}
                data-testid="blank-import-csv"
              >
                <Upload size={12} />
                <FileSpreadsheet size={12} />
                Import CSV
              </button>
              <button
                type="button"
                className="text-link-button subtle"
                onClick={onDownloadTemplate}
                disabled={isMutatingParties}
                data-testid="blank-download-template"
              >
                <Download size={12} />
                Download CSV Template
              </button>
            </div>
            <div className="blank-card-footer">
              <button
                type="button"
                className="button primary"
                disabled
                data-testid="generate-plan"
                title="Add at least one family before generating a plan"
              >
                <Sparkles size={14} />
                Generate Plan
              </button>
              <small>Add a family to unlock the verified solver.</small>
            </div>
          </section>
        ) : null}

        {!isBlankWedding && !hasActivePlan ? (
          <section className="empty-plan-card" data-testid="empty-plan">
            <span className="eyebrow">
              <span />
              READY WHEN YOU ARE
            </span>
            <h2>Pavilion ready for seating</h2>
            <p>
              All {model.tables.length} tables ({model.totalSeats} seats) are cleared. The solver
              seats {model.attendeeCount} guests across {model.parties.length} families while
              honoring {model.rules.length} rules and verifying every hard constraint.
            </p>
            <button
              type="button"
              className="button primary"
              onClick={onGenerate}
              disabled={isSolving}
              data-testid="generate-plan"
            >
              {isSolving ? (
                <LoaderCircle size={14} className="spin" />
              ) : (
                <Sparkles size={14} />
              )}
              {isSolving ? "Generating verified plan…" : "Generate Initial Plan"}
            </button>
            <small>
              {model.attendeeCount} guests · {model.totalSeats} seats · verified in AWS
            </small>
          </section>
        ) : null}

        {viewMode === "svg" ? (
          <div className="scene-hint">
            <Map size={12} />
            <span>Select any table to inspect its guests and comfort.</span>
          </div>
        ) : (
          <div className="scene-hint">
            <MousePointer2 size={12} />
            <span>
              <span className="hint-part">Drag to orbit</span>
              <span className="hint-divider">·</span>
              <span className="hint-part">Scroll to zoom</span>
              <span className="hint-divider">·</span>
              <span className="hint-part">Right-drag to pan</span>
              <span className="hint-divider">·</span>
              <span className="hint-part">Double-click a table to focus</span>
            </span>
          </div>
        )}

        {viewMode === "svg" ? (
          <div className="thermal-legend">
            <span>
              <i className="warm-dot" />
              Warm zone
            </span>
            <span>
              <i className="cold-dot" />
              Draught
            </span>
            <span>
              <i className="access-dot" />
              Accessible
            </span>
          </div>
        ) : null}
      </div>

      {showInspector && selectedTable ? (
        <section
          className="table-inspector glass-panel"
          aria-label="Selected table details"
          data-testid="table-inspector"
        >
          <div className="inspector-top">
            <span className="eyebrow">Selected table</span>
            <div className="inspector-top-actions">
              <div className="table-navigation">
                <button type="button" aria-label="Previous table" onClick={() => moveSelection(-1)}>
                  <ArrowLeft size={13} />
                </button>
                <button type="button" aria-label="Next table" onClick={() => moveSelection(1)}>
                  <ArrowRight size={13} />
                </button>
              </div>
              {onCollapseInspector ? (
                <button
                  type="button"
                  className="inspector-collapse-button"
                  aria-label="Collapse Inspector"
                  aria-expanded="true"
                  title="Collapse Inspector"
                  onClick={onCollapseInspector}
                  data-testid="collapse-inspector"
                >
                  <ChevronRight size={14} />
                </button>
              ) : null}
            </div>
          </div>
          {activeRule ? (
            <div className="inspector-rule-note" role="note">
              <span>Rule highlight</span>
              <b>
                {activeRule.label}: {activeRule.tableIds.length}{" "}
                {activeRule.tableIds.length === 1 ? "table" : "tables"}
              </b>
            </div>
          ) : null}
          <div className="table-title">
            <div className="table-title-copy">
              <h3>{selectedTable.label}</h3>
              <span className="table-code-pill" data-testid="inspector-table-code">
                {selectedTable.id}
              </span>
            </div>
            <span className={`zone-tag ${selectedTable.zone.toLowerCase()}`}>
              {selectedTable.zone === "Warm" ? (
                <Flame size={11} />
              ) : selectedTable.zone === "Draught" ? (
                <Wind size={11} />
              ) : (
                <Sun size={11} />
              )}
              {selectedTable.zone}
            </span>
          </div>
          <div className="seat-summary">
            <b>
              {selectedTable.seated}
              <span> / {selectedTable.capacity}</span>
            </b>{" "}
            <span>guests seated</span>
            {selectedTable.locked ? (
              <LockKeyhole size={13} aria-label="Locked assignment" />
            ) : null}
            {viewMode === "3d" ? (
              <button
                type="button"
                className="inspector-focus"
                onClick={() => sceneRef.current?.focusTable(selectedTable.id)}
                title="Focus this table in 3D"
              >
                <Focus size={11} />
                Focus
              </button>
            ) : null}
          </div>
          <div className="seat-dots" aria-hidden="true">
            {Array.from({ length: selectedTable.capacity }, (_, index) => (
              <Armchair
                key={index}
                size={14}
                className={index < selectedTable.seated ? "occupied" : "empty"}
              />
            ))}
          </div>
          <div className="table-comfort">
            <div>
              <Flame size={13} />
              <span>Winter comfort</span>
              <b>
                {selectedTable.comfort}
                <small>/100</small>
              </b>
            </div>
            <div className="comfort-track">
              <span style={{ width: `${selectedTable.comfort}%` }} />
            </div>
          </div>
          {selectedTable.accessible ? (
            <div className="accessible-note">
              <Accessibility size={13} />
              Wheelchair-friendly · {selectedTable.wheelchair_capacity} spaces
              {selectedTable.wheelchairUsed > 0
                ? ` · ${selectedTable.wheelchairUsed} in use`
                : ""}
            </div>
          ) : null}
          {selectedTable.locked ? (
            <div className="accessible-note locked-note">
              <LockKeyhole size={12} />
              Locked party assignment stays fixed
            </div>
          ) : null}
          <div className="party-list-label">Assigned families</div>
          <div className="party-list">
            {selectedTable.parties.length === 0 ? (
              <p className="empty-copy">No families assigned to this table yet.</p>
            ) : (
              selectedTable.parties.map((party, index) => (
                <div key={party.id} data-testid={`inspector-party-${party.id}`}>
                  <span className={`party-avatar tone-${index % 2}`}>
                    {initials(party.name)}
                  </span>
                  <div>
                    <b>{party.name}</b>
                    <small>
                      {party.tag} · {party.id}
                    </small>
                  </div>
                  <span>{party.size}</span>
                </div>
              ))
            )}
          </div>
        </section>
      ) : null}

      <div className="plan-summary glass-panel">
        <PlanProof
          activePlan={isBlankWedding ? null : activePlan}
          eventVersion={model.eventVersion}
          job={job}
          compact
        />
        <div className="summary-stats">
          <div className="summary-stat">
            <span>Seated</span>
            <b>
              {seatedGuests}
              <small> / {model.totalSeats}</small>
            </b>
          </div>
          <div className="summary-stat">
            <span>Open Seats</span>
            <b>{openSeats}</b>
          </div>
          <div className="summary-stat">
            <span>Avg Comfort</span>
            <b>{averageComfort.toFixed(1)}</b>
          </div>
          <div className="summary-stat">
            <span>Existing Moved</span>
            <b>
              {movedGuests}
              <small> guests</small>
            </b>
          </div>
        </div>
      </div>
    </main>
  );
}
