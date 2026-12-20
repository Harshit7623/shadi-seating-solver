import { useMemo, useState, type FormEvent } from "react";
import { Check, LoaderCircle, Save, Search, Trash2 } from "lucide-react";
import { Modal } from "@/components/Modal";
import type {
  Constraint,
  ConstraintKind,
  ConstraintStrength,
} from "@/types/contracts";
import type { VenueModel } from "@/venue/adapter";
import type { RuleDraftInput } from "@/venue/ruleSuggestions";

export const CONSTRAINT_KIND_LABELS: Record<ConstraintKind, string> = {
  separate: "Keep Apart",
  min_comfort: "Min Comfort",
  prefer_warm: "Prefer Warm",
  lock_table: "Lock Table",
};

interface ConstraintEditorProps {
  mode: "add" | "edit";
  constraint: Constraint | null;
  draft?: RuleDraftInput | null;
  constraints: Constraint[];
  model: VenueModel;
  isSaving: boolean;
  serverError?: string | null;
  onClose: () => void;
  onSave: (constraints: Constraint[]) => Promise<boolean>;
}

function nextConstraintId(constraints: Constraint[]): string {
  let highest = 0;
  for (const constraint of constraints) {
    const match = /^C(\d+)$/i.exec(constraint.id);
    if (match?.[1]) highest = Math.max(highest, Number(match[1]));
  }
  let next = highest + 1;
  let candidate = `C${String(next).padStart(3, "0")}`;
  const used = new Set(constraints.map((constraint) => constraint.id));
  while (used.has(candidate)) {
    next += 1;
    candidate = `C${String(next).padStart(3, "0")}`;
  }
  return candidate;
}

export function ConstraintEditor({
  mode,
  constraint,
  draft = null,
  constraints,
  model,
  isSaving,
  serverError = null,
  onClose,
  onSave,
}: ConstraintEditorProps) {
  const [kind, setKind] = useState<ConstraintKind>(
    constraint?.kind ?? draft?.kind ?? "separate",
  );
  const [label, setLabel] = useState(constraint?.label ?? draft?.label ?? "");
  const [strength, setStrength] = useState<ConstraintStrength>(
    constraint?.strength ?? draft?.strength ?? "hard",
  );
  const [parties, setParties] = useState<string[]>(
    constraint?.parties ?? draft?.parties ?? [],
  );
  const [minComfort, setMinComfort] = useState(
    String(constraint?.min_comfort ?? draft?.minComfort ?? 60),
  );
  const [tableId, setTableId] = useState(
    constraint?.table_id ?? draft?.tableId ?? model.tables[0]?.id ?? "",
  );
  const [weight, setWeight] = useState(
    String(
      constraint?.kind === "prefer_warm"
        ? constraint.weight
        : draft?.weight ?? 10,
    ),
  );
  const [partyFilter, setPartyFilter] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitFailed, setSubmitFailed] = useState<"save" | "delete" | null>(null);
  const keepApartAvailable = model.parties.length >= 2;

  const visibleParties = useMemo(() => {
    const needle = partyFilter.trim().toLowerCase();
    if (!needle) return model.parties;
    return model.parties.filter((party) =>
      [party.id, party.name, party.tag, party.tableLabel ?? "unassigned"]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [model.parties, partyFilter]);

  const changeKind = (nextKind: ConstraintKind) => {
    setKind(nextKind);
    setFormError(
      nextKind === "separate" && !keepApartAvailable
        ? "Keep Apart needs at least two families. Add another family first."
        : null,
    );
    if (nextKind === "prefer_warm") {
      setStrength("soft");
      setParties((current) => current.slice(0, Math.max(1, current.length)));
    } else {
      setStrength("hard");
      if (nextKind === "separate") {
        setParties((current) => current);
      } else {
        setParties((current) => current.slice(0, 1));
      }
    }
    if (nextKind === "lock_table" && !tableId) {
      setTableId(model.tables[0]?.id ?? "");
    }
  };

  const toggleParty = (partyId: string) => {
    setFormError(null);
    setParties((current) => {
      const selected = current.includes(partyId);
      if (kind === "separate" || kind === "prefer_warm") {
        return selected
          ? current.filter((id) => id !== partyId)
          : [...current, partyId];
      }
      return selected ? [] : [partyId];
    });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setSubmitFailed(null);
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setFormError("Give this rule a short label.");
      return;
    }
    if (kind === "separate" && parties.length < 2) {
      setFormError("Choose at least two families to keep apart.");
      return;
    }
    if (
      (kind === "min_comfort" || kind === "lock_table") &&
      parties.length !== 1
    ) {
      setFormError(`Choose exactly one family for ${CONSTRAINT_KIND_LABELS[kind]}.`);
      return;
    }
    if (kind === "prefer_warm" && parties.length < 1) {
      setFormError("Choose at least one family to prefer warmer tables for.");
      return;
    }

    let minComfortValue: number | null = null;
    if (kind === "min_comfort") {
      minComfortValue = Number(minComfort);
      if (!Number.isInteger(minComfortValue) || minComfortValue < 0 || minComfortValue > 100) {
        setFormError("Minimum comfort must be a whole number from 0 to 100.");
        return;
      }
    }

    let weightValue = constraint?.weight ?? 10;
    if (kind === "prefer_warm") {
      weightValue = Number(weight);
      if (!Number.isInteger(weightValue) || weightValue < 1) {
        setFormError("Preference weight must be a whole number of at least 1.");
        return;
      }
    }

    if (kind === "lock_table" && !model.tables.some((table) => table.id === tableId)) {
      setFormError("Choose a table for the locked family.");
      return;
    }

    const normalized: Constraint = {
      id: constraint?.id ?? nextConstraintId(constraints),
      kind,
      parties,
      strength:
        kind === "prefer_warm" ? "soft" : kind === "separate" ? strength : "hard",
      weight: weightValue,
      table_id: kind === "lock_table" ? tableId : null,
      min_comfort: kind === "min_comfort" ? minComfortValue : null,
      label: trimmedLabel,
      source_text: constraint?.source_text ?? draft?.sourceText ?? null,
    };
    const nextConstraints = constraint
      ? constraints.map((item) => (item.id === constraint.id ? normalized : item))
      : [...constraints, normalized];
    const saved = await onSave(nextConstraints);
    if (saved) {
      onClose();
    } else {
      setSubmitFailed("save");
    }
  };

  const remove = async () => {
    if (!constraint) return;
    setFormError(null);
    setSubmitFailed(null);
    const nextConstraints = constraints.filter((item) => item.id !== constraint.id);
    const saved = await onSave(nextConstraints);
    if (saved) {
      onClose();
    } else {
      setSubmitFailed("delete");
    }
  };

  const displayedError =
    formError ??
    (submitFailed === "save"
      ? (serverError || "The rule could not be saved. Check your connection and try again.")
      : submitFailed === "delete"
        ? (serverError || "The rule could not be deleted. Check your connection and try again.")
        : null);

  const partyHint =
    kind === "separate"
      ? keepApartAvailable
        ? "Select two or more families who should sit at different tables."
        : "Add at least two families to use Keep Apart."
      : kind === "prefer_warm"
        ? "Select one or more families who should be steered toward warmer tables."
        : "Select exactly one family.";

  return (
    <Modal
      open
      title={mode === "edit" ? "Edit rule" : "Add a rule"}
      description={
        draft
          ? "Review this locally suggested draft. Nothing is saved until you choose Save rule."
          : "Changes create a new event version. An existing candidate plan cannot be accepted after the rules change."
      }
      onClose={onClose}
      className="constraint-modal"
    >
      <form className="constraint-form" onSubmit={submit} data-testid="constraint-form">
        <div className="constraint-form-row">
          <label>
            <span>Rule type</span>
            <select
              value={kind}
              onChange={(event) => changeKind(event.target.value as ConstraintKind)}
              data-testid="constraint-kind"
              disabled={isSaving}
            >
              {(Object.keys(CONSTRAINT_KIND_LABELS) as ConstraintKind[]).map((value) => (
                <option
                  key={value}
                  value={value}
                  disabled={value === "separate" && !keepApartAvailable}
                >
                  {CONSTRAINT_KIND_LABELS[value]}
                  {value === "separate" && !keepApartAvailable
                    ? " (needs 2+ families)"
                    : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Enforcement</span>
            {kind === "separate" ? (
              <select
                value={strength}
                onChange={(event) =>
                  setStrength(event.target.value as ConstraintStrength)
                }
                data-testid="constraint-strength"
                disabled={isSaving}
              >
                <option value="hard">Hard constraint</option>
                <option value="soft">Soft preference</option>
              </select>
            ) : (
              <div className="constraint-fixed-strength">
                {kind === "prefer_warm" ? "Soft preference" : "Hard constraint"}
              </div>
            )}
          </label>
        </div>

        <label>
          <span>Rule label</span>
          <input
            type="text"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="e.g. Keep the Sharma cousins apart"
            maxLength={140}
            required
            data-testid="constraint-label"
            disabled={isSaving}
          />
        </label>

        <div className="constraint-party-block">
          <div className="constraint-field-head">
            <span>Families · {parties.length} selected</span>
            <small>{partyHint}</small>
          </div>
          <label className="search-field constraint-party-search">
            <Search size={13} />
            <input
              type="search"
              value={partyFilter}
              onChange={(event) => setPartyFilter(event.target.value)}
              placeholder="Search families"
              aria-label="Search families for rule"
              disabled={isSaving}
            />
          </label>
          <div className="constraint-party-list" data-testid="constraint-party-list">
            {visibleParties.length === 0 ? (
              <p className="empty-copy">No families match that search.</p>
            ) : (
              visibleParties.map((party) => {
                const checked = parties.includes(party.id);
                return (
                  <label
                    key={party.id}
                    className={`constraint-party-option${checked ? " selected" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleParty(party.id)}
                      disabled={isSaving}
                      data-testid={`constraint-party-${party.id}`}
                    />
                    <span>
                      <b>{party.name}</b>
                      <small>
                        {party.size} guests · {party.tag} · {party.tableLabel ?? "Unassigned"}
                      </small>
                    </span>
                    {checked ? <Check size={12} /> : null}
                  </label>
                );
              })
            )}
          </div>
        </div>

        {kind === "min_comfort" ? (
          <label>
            <span>Minimum winter comfort · 0–100</span>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={minComfort}
              onChange={(event) => setMinComfort(event.target.value)}
              data-testid="constraint-min-comfort"
              disabled={isSaving}
            />
          </label>
        ) : null}

        {kind === "lock_table" ? (
          <label>
            <span>Locked table</span>
            <select
              value={tableId}
              onChange={(event) => setTableId(event.target.value)}
              data-testid="constraint-table"
              disabled={isSaving}
            >
              {model.tables.map((table) => (
                <option key={table.id} value={table.id}>
                  {table.label} · {table.zone} · {table.capacity} seats
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {kind === "prefer_warm" ? (
          <label>
            <span>Preference weight</span>
            <input
              type="number"
              min={1}
              step={1}
              value={weight}
              onChange={(event) => setWeight(event.target.value)}
              data-testid="constraint-weight"
              disabled={isSaving}
            />
          </label>
        ) : null}

        {kind === "separate" && !keepApartAvailable ? (
          <p className="form-hint" role="status" data-testid="keep-apart-unavailable">
            Keep Apart is unavailable with fewer than 2 families. Add another family first.
          </p>
        ) : null}

        {displayedError ? (
          <p className="form-error" role="alert" data-testid="constraint-error">
            {displayedError}
          </p>
        ) : null}

        <div className="constraint-form-actions">
          {constraint ? (
            <button
              type="button"
              className="button danger"
              onClick={() => void remove()}
              disabled={isSaving}
              data-testid="delete-constraint"
            >
              <Trash2 size={13} />
              Delete rule
            </button>
          ) : (
            <span />
          )}
          <div>
            <button
              type="button"
              className="button secondary"
              onClick={onClose}
              disabled={isSaving}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="button primary"
              disabled={isSaving || (kind === "separate" && !keepApartAvailable)}
              data-testid="save-constraint"
            >
              {isSaving ? (
                <LoaderCircle size={13} className="spin" />
              ) : (
                <Save size={13} />
              )}
              {isSaving ? "Saving…" : "Save rule"}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
