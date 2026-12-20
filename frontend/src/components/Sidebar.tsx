import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Download,
  Flame,
  Heart,
  LockKeyhole,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TriangleAlert,
  Upload,
  Users,
} from "lucide-react";
import { ConstraintEditor } from "@/components/ConstraintEditor";
import type { StaleCandidate } from "@/hooks/useEventFlow";
import type { Constraint } from "@/types/contracts";
import type { RuleView, VenueModel } from "@/venue/adapter";
import {
  parseRuleSuggestion,
  quickRulePrompts,
  type RuleDraftInput,
} from "@/venue/ruleSuggestions";

type RuleIcon = typeof Users;

const RULE_ICONS: Record<Constraint["kind"], RuleIcon> = {
  separate: Users,
  min_comfort: Flame,
  lock_table: LockKeyhole,
  prefer_warm: Heart,
};

interface SidebarProps {
  model: VenueModel;
  constraints: Constraint[];
  activeRuleId: string | null;
  onChangeRule: (id: string | null) => void;
  selectedTableId: string | null;
  onSelectTable: (id: string) => void;
  onFocusTables: (ids: string[]) => void;
  staleCandidate: StaleCandidate | null;
  isUpdatingConstraints: boolean;
  serverError?: string | null;
  onUpdateConstraints: (constraints: Constraint[]) => Promise<boolean>;
  onAddFamily: () => void;
  onImportCsv: () => void;
  onDownloadTemplate: () => void;
  isMutatingParties: boolean;
  onDeleteParty: (partyId: string) => Promise<boolean>;
}

type EditorTarget =
  | { mode: "add"; draft?: RuleDraftInput | null }
  | { mode: "edit"; id: string };

export function Sidebar({
  model,
  constraints,
  activeRuleId,
  onChangeRule,
  selectedTableId,
  onSelectTable,
  onFocusTables,
  staleCandidate,
  isUpdatingConstraints,
  serverError = null,
  onUpdateConstraints,
  onAddFamily,
  onImportCsv,
  onDownloadTemplate,
  isMutatingParties,
  onDeleteParty,
}: SidebarProps) {
  const [tab, setTab] = useState<"rules" | "guests">("rules");
  const [query, setQuery] = useState("");
  const [quickText, setQuickText] = useState("");
  const [quickHint, setQuickHint] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [ruleListHasMore, setRuleListHasMore] = useState(false);
  const ruleListRef = useRef<HTMLDivElement | null>(null);
  const quickPrompts = useMemo(() => quickRulePrompts(model), [model]);

  const updateRuleListOverflow = useCallback(() => {
    const list = ruleListRef.current;
    if (!list) {
      setRuleListHasMore(false);
      return;
    }
    setRuleListHasMore(list.scrollHeight - list.scrollTop - list.clientHeight > 12);
  }, []);

  useEffect(() => {
    if (tab !== "rules") {
      setRuleListHasMore(false);
      return;
    }
    const list = ruleListRef.current;
    if (!list) return;
    updateRuleListOverflow();
    list.addEventListener("scroll", updateRuleListOverflow, { passive: true });
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(updateRuleListOverflow);
      observer.observe(list);
    }
    window.addEventListener("resize", updateRuleListOverflow);
    return () => {
      list.removeEventListener("scroll", updateRuleListOverflow);
      observer?.disconnect();
      window.removeEventListener("resize", updateRuleListOverflow);
    };
  }, [tab, model.rules.length, updateRuleListOverflow]);

  const openQuickSuggestion = (text: string) => {
    const result = parseRuleSuggestion(text, model);
    setQuickHint(result.hint);
    if (result.draft) {
      setEditor({ mode: "add", draft: result.draft });
    }
  };

  const deleteRule = async (ruleId: string, label: string) => {
    if (!window.confirm(`Delete "${label}"? The next solve will no longer use this rule.`)) return;
    const saved = await onUpdateConstraints(
      constraints.filter((constraint) => constraint.id !== ruleId),
    );
    if (saved && activeRuleId === ruleId) onChangeRule(null);
  };

  const filteredParties = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return model.parties;
    return model.parties.filter((party) =>
      [party.id, party.name, party.tag, party.side, party.tableId ?? "", party.tableLabel ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [model.parties, query]);

  return (
    <aside className="sidebar" aria-label="Rules and guests">
      <div className="sidebar-tabs" role="tablist" aria-label="Event details">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "rules"}
          className={tab === "rules" ? "active" : ""}
          onClick={() => setTab("rules")}
        >
          <span className="tab-label">
            <SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
            Rules
          </span>
          <span className="tab-count">{model.rules.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "guests"}
          className={tab === "guests" ? "active" : ""}
          onClick={() => setTab("guests")}
        >
          <span className="tab-label">
            <Users size={14} strokeWidth={1.75} aria-hidden="true" />
            Guests
          </span>
          <span className="tab-count">{model.attendeeCount}</span>
        </button>
      </div>

      {tab === "rules" ? (
        <div className="sidebar-panel" role="tabpanel" aria-label="Wedding rules">
          {staleCandidate ? (
            <div
              className="stale-candidate-note"
              role="status"
              data-testid="sidebar-stale-candidate"
            >
              <TriangleAlert size={14} />
              <span>
                <b>Candidate v{staleCandidate.planVersion} is outdated</b>
                <small>
                  Because {staleCandidate.reason} after it was solved. Re-solve to review a fresh
                  candidate.
                </small>
              </span>
            </div>
          ) : null}
          <div className="sidebar-heading">
            <div className="sidebar-heading-copy">
              <span className="eyebrow">HOUSE RULES</span>
              <h2>Made to feel right</h2>
            </div>
            <div className="sidebar-heading-actions">
              <button
                type="button"
                className="rule-inline-add"
                onClick={() => setEditor({ mode: "add" })}
                disabled={isUpdatingConstraints}
                data-testid="add-rule"
                aria-label="Add rule"
              >
                <Plus size={11} />
                Add
              </button>
            </div>
          </div>
          <p className="sidebar-description">
            A few gentle wishes and firm must-haves, translated into rules the solver can honor.
          </p>
          <div className="quick-rule" data-testid="quick-rule">
            <label className="quick-rule-field">
              <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />
              <input
                type="text"
                value={quickText}
                onChange={(event) => {
                  setQuickText(event.target.value);
                  if (quickHint) setQuickHint(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    openQuickSuggestion(quickText);
                  }
                }}
                placeholder="e.g. 'Keep Verma & Sharma apart'"
                aria-label="Quick rule in English or Hinglish"
                maxLength={160}
                disabled={isUpdatingConstraints}
                data-testid="quick-rule-input"
              />
              <button
                type="button"
                onClick={() => openQuickSuggestion(quickText)}
                disabled={isUpdatingConstraints || quickText.trim().length === 0}
                aria-label="Open suggested rule draft"
                title="Open a reviewable draft"
                data-testid="quick-rule-submit"
              >
                <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </label>
            <div className="quick-rule-prompts" aria-label="Quick rule ideas">
              <span className="quick-rule-prompts-label">Try:</span>
              {quickPrompts.map((prompt, index) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => {
                    setQuickText(prompt);
                    openQuickSuggestion(prompt);
                  }}
                  disabled={isUpdatingConstraints}
                  data-testid={`quick-rule-prompt-${index}`}
                >
                  {prompt}
                </button>
              ))}
            </div>
            {quickHint ? (
              <p className="quick-rule-hint" role="status" data-testid="quick-rule-hint">
                {quickHint}
              </p>
            ) : null}
          </div>
          <div
            className={`rule-list${ruleListHasMore ? " has-more" : ""}`}
            ref={ruleListRef}
          >
            {model.rules.length === 0 ? (
              <div className="empty-state-box" data-testid="rules-empty-state">
                <Sparkles size={18} strokeWidth={1.75} aria-hidden="true" />
                <p>No rules yet. Add a typed rule to guide the next solve.</p>
                <button
                  type="button"
                  className="empty-state-action"
                  onClick={() => setEditor({ mode: "add" })}
                  disabled={isUpdatingConstraints}
                  data-testid="empty-add-rule"
                >
                  <Plus size={12} strokeWidth={1.75} aria-hidden="true" />
                  Add Rule
                </button>
              </div>
            ) : (
              model.rules.map((rule) => {
                const Icon = RULE_ICONS[rule.kind];
                const chosen = activeRuleId === rule.id;
                return (
                  <div
                    key={rule.id}
                    className={`rule-card${chosen ? " chosen" : ""}`}
                    data-testid={`rule-card-${rule.id}`}
                  >
                    <button
                      type="button"
                      className="rule-main"
                      onClick={() => {
                        onChangeRule(chosen ? null : rule.id);
                        if (!chosen && rule.tableIds.length > 0) onFocusTables(rule.tableIds);
                      }}
                      aria-pressed={chosen}
                      data-testid={`rule-${rule.id}`}
                      title={`${rule.meta}${rule.tableIds.length > 0 ? " · Click to focus in 3D" : ""}`}
                    >
                      <span className="rule-icon">
                        <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                      </span>
                      <span className="rule-content">
                        <b>{rule.label}</b>
                        <small>{rule.meta}</small>
                        <span className={`rule-type ${rule.strength}`}>
                          <span />
                          {rule.strength === "hard" ? "Hard constraint" : "Soft constraint"}
                        </span>
                      </span>
                      <Check size={12} strokeWidth={1.75} className="rule-check" aria-hidden="true" />
                    </button>
                    <div className="rule-actions">
                      <button
                        type="button"
                        className="rule-action-button"
                        onClick={() => setEditor({ mode: "edit", id: rule.id })}
                        disabled={isUpdatingConstraints}
                        aria-label={`Edit ${rule.label}`}
                        title="Edit rule"
                        data-testid={`edit-rule-${rule.id}`}
                      >
                        <Pencil size={11} />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        className="rule-action-button rule-delete-button"
                        onClick={() => void deleteRule(rule.id, rule.label)}
                        disabled={isUpdatingConstraints}
                        aria-label={`Delete ${rule.label}`}
                        title="Delete rule"
                        data-testid={`delete-rule-${rule.id}`}
                      >
                        <Trash2 size={11} />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="sidebar-panel guest-panel" role="tabpanel" aria-label="Guest roster">
          <div className="guest-panel-head">
            <div className="sidebar-heading-copy">
              <span className="eyebrow">GUEST LIST</span>
              <h2>Families</h2>
            </div>
            <div className="guest-head-actions">
              <button
                type="button"
                className="rule-inline-add guest-add-button"
                onClick={onAddFamily}
                disabled={isMutatingParties}
                data-testid="add-family-button"
                aria-label="Add Family"
              >
                <Plus size={11} />
                Add Family
              </button>
            </div>
          </div>
          <div className="guest-list-tools">
            <button
              type="button"
              className="text-link-button"
              onClick={onImportCsv}
              disabled={isMutatingParties}
              data-testid="import-csv-button"
            >
              <Upload size={11} />
              Import CSV
            </button>
            <button
              type="button"
              className="text-link-button subtle"
              onClick={onDownloadTemplate}
              disabled={isMutatingParties}
              data-testid="download-csv-template-button"
            >
              <Download size={11} />
              Download CSV Template
            </button>
          </div>
          <label className="search-field">
            <Search size={13} />
            <input
              aria-label="Search families or tables"
              placeholder="Search family, tag, or table…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              data-testid="guest-search"
            />
          </label>
          <div className="guest-list" data-testid="guest-list">
            {filteredParties.length === 0 ? (
              model.parties.length === 0 ? (
                <div className="empty-state-box" data-testid="guests-empty-state">
                  <Users size={18} strokeWidth={1.75} aria-hidden="true" />
                  <p>No families yet. Add a family or import a CSV to begin.</p>
                  <button
                    type="button"
                    className="empty-state-action"
                    onClick={onAddFamily}
                    disabled={isMutatingParties}
                    data-testid="empty-add-family"
                  >
                    <Plus size={12} strokeWidth={1.75} aria-hidden="true" />
                    Add Family
                  </button>
                </div>
              ) : (
                <p className="sidebar-description">No families match “{query}”.</p>
              )
            ) : (
              filteredParties.map((party) => {
                const canSelect = party.tableId !== null;
                const active = canSelect && party.tableId === selectedTableId;
                return (
                  <div
                    key={party.id}
                    className={`guest-row${active ? " active" : ""}`}
                    data-testid={`guest-row-${party.id}`}
                  >
                    <button
                      type="button"
                      className={`guest-row-main${active ? " active" : ""}`}
                      disabled={!canSelect}
                      onClick={() => {
                        if (party.tableId) {
                          onSelectTable(party.tableId);
                          onFocusTables([party.tableId]);
                        }
                      }}
                      aria-label={
                        canSelect
                          ? `${party.name}, ${party.size} guests at ${party.tableLabel}`
                          : `${party.name}, ${party.size} guests, unassigned`
                      }
                      data-testid={`guest-${party.id}`}
                    >
                      <span>{party.size}</span>
                      <div>
                        <b>{party.name}</b>
                        <small>
                          {party.tag} · {party.tableLabel ?? "Unassigned"}
                        </small>
                      </div>
                      {canSelect ? <ArrowRight size={12} /> : null}
                    </button>
                    <button
                      type="button"
                      className="guest-delete-button"
                      onClick={() => void onDeleteParty(party.id)}
                      disabled={isMutatingParties}
                      aria-label={`Delete ${party.name}`}
                      title={`Delete ${party.name}`}
                      data-testid={`delete-party-${party.id}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {editor ? (
        <ConstraintEditor
          key={editor.mode === "edit" ? `edit-${editor.id}` : `add-${editor.draft?.sourceText ?? ""}`}
          mode={editor.mode}
          constraint={
            editor.mode === "edit"
              ? (constraints.find((constraint) => constraint.id === editor.id) ?? null)
              : null
          }
          draft={editor.mode === "add" ? editor.draft ?? null : null}
          constraints={constraints}
          model={model}
          isSaving={isUpdatingConstraints}
          serverError={serverError}
          onClose={() => setEditor(null)}
          onSave={onUpdateConstraints}
        />
      ) : null}
    </aside>
  );
}

export function activeRule(model: VenueModel, id: string | null): RuleView | null {
  return model.rules.find((rule) => rule.id === id) ?? null;
}
