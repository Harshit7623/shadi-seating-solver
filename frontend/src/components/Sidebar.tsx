import { useMemo, useState } from "react";
import {
  ArrowRight,
  Check,
  Flame,
  Heart,
  LockKeyhole,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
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
  onUpdateConstraints: (constraints: Constraint[]) => Promise<boolean>;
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
  onUpdateConstraints,
}: SidebarProps) {
  const [tab, setTab] = useState<"rules" | "guests">("rules");
  const [query, setQuery] = useState("");
  const [quickText, setQuickText] = useState("");
  const [quickHint, setQuickHint] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const quickPrompts = useMemo(() => quickRulePrompts(model), [model]);

  const openQuickSuggestion = (text: string) => {
    const result = parseRuleSuggestion(text, model);
    setQuickHint(result.hint);
    if (result.draft) {
      setEditor({ mode: "add", draft: result.draft });
    }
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
          <ShieldCheck size={14} />
          Rules <span>({model.rules.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "guests"}
          className={tab === "guests" ? "active" : ""}
          onClick={() => setTab("guests")}
        >
          <Users size={14} />
          Guests <span>({model.attendeeCount})</span>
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
          <div className="quick-rule" data-testid="quick-rule">
            <label className="quick-rule-field">
              <Sparkles size={12} />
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
                placeholder="Ask in English or Hinglish… e.g. 'Verma aur Sharma ko alag rakhna'"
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
                <ArrowRight size={12} />
              </button>
            </label>
            <div className="quick-rule-prompts" aria-label="Quick rule ideas">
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
            <small>Local helper · opens a draft to review; nothing saves automatically.</small>
          </div>
          <button
            type="button"
            className="rule-add-button"
            onClick={() => setEditor({ mode: "add" })}
            disabled={isUpdatingConstraints}
            data-testid="add-rule"
            aria-label="Add rule"
          >
            <Plus size={11} />
            Add Rule Manually
          </button>
          <div className="rule-list">
            {model.rules.length === 0 ? (
              <p className="empty-copy">
                No rules yet. Add a typed rule to guide the next solve.
              </p>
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
                        <Icon size={17} />
                      </span>
                      <span className="rule-content">
                        <b>{rule.label}</b>
                        <small>{rule.meta}</small>
                        <span className={`rule-type ${rule.strength}`}>
                          <span />
                          {rule.strength === "hard" ? "Hard constraint" : "Soft preference"}
                        </span>
                      </span>
                      {chosen ? <Check size={12} className="rule-check" /> : null}
                    </button>
                    <button
                      type="button"
                      className="rule-edit-button"
                      onClick={() => setEditor({ mode: "edit", id: rule.id })}
                      disabled={isUpdatingConstraints}
                      aria-label={`Edit ${rule.label}`}
                      title="Edit rule"
                      data-testid={`edit-rule-${rule.id}`}
                    >
                      <Pencil size={11} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="sidebar-panel" role="tabpanel" aria-label="Guest roster">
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
              <p className="sidebar-description">No families match “{query}”.</p>
            ) : (
              filteredParties.map((party) => {
                const canSelect = party.tableId !== null;
                const active = canSelect && party.tableId === selectedTableId;
                return (
                  <button
                    key={party.id}
                    type="button"
                    className={active ? "active" : ""}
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
