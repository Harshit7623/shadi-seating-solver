import { useEffect, useState, type FormEvent } from "react";
import { Accessibility, Check, LoaderCircle, Minus, Plus, UserPlus } from "lucide-react";
import { Modal } from "@/components/Modal";
import type { PartyInput } from "@/types/contracts";

interface AddFamilyModalProps {
  open: boolean;
  isSaving: boolean;
  serverError?: string | null;
  onClose: () => void;
  onSubmit: (input: PartyInput) => Promise<boolean>;
}

function clampGuestCount(value: number): number {
  return Math.max(1, Math.min(12, value));
}

export function AddFamilyModal({
  open,
  isSaving,
  serverError = null,
  onClose,
  onSubmit,
}: AddFamilyModalProps) {
  const [name, setName] = useState("");
  const [sizeText, setSizeText] = useState("4");
  const [wheelchairSeats, setWheelchairSeats] = useState("0");
  const [elderly, setElderly] = useState(false);
  const [draughtSensitive, setDraughtSensitive] = useState(false);
  const [infant, setInfant] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitFailed, setSubmitFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName("");
    setSizeText("4");
    setWheelchairSeats("0");
    setElderly(false);
    setDraughtSensitive(false);
    setInfant(false);
    setFormError(null);
    setSubmitFailed(false);
  }, [open]);

  const adjustSize = (delta: number) => {
    const current = Number(sizeText);
    const next = clampGuestCount((Number.isFinite(current) ? current : 1) + delta);
    setSizeText(String(next));
    const seats = Number(wheelchairSeats);
    if (Number.isFinite(seats) && seats > next) setWheelchairSeats(String(next));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setSubmitFailed(false);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError("Family name is required.");
      return;
    }
    if (trimmedName.length > 120) {
      setFormError("Family name must be 120 characters or fewer.");
      return;
    }
    const size = Number(sizeText);
    if (!Number.isInteger(size) || size < 1 || size > 12) {
      setFormError("Guest count must be a whole number from 1 to 12.");
      return;
    }
    const wheelchairCount = Number(wheelchairSeats);
    if (!Number.isInteger(wheelchairCount) || wheelchairCount < 0 || wheelchairCount > 2) {
      setFormError("Wheelchair seats must be 0, 1, or 2.");
      return;
    }
    if (wheelchairCount > size) {
      setFormError("Wheelchair seats cannot exceed the guest count.");
      return;
    }
    const saved = await onSubmit({
      name: trimmedName,
      size,
      wheelchair_count: wheelchairCount,
      elderly,
      draught_sensitive: draughtSensitive,
      infant,
    });
    if (saved) {
      onClose();
    } else {
      setSubmitFailed(true);
    }
  };

  const displayedError =
    formError ??
    (submitFailed
      ? (serverError || "The family could not be added. Check your connection and try again.")
      : null);

  return (
    <Modal
      open={open}
      title="Add a family"
      description="Add a household to the live guest list. You can refine rules and generate a plan once everyone is in."
      onClose={onClose}
      className="family-modal"
    >
      <form className="family-form" onSubmit={submit} data-testid="add-family-form">
        <label className="family-field">
          <span>Family Name</span>
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Sharma Family"
            maxLength={120}
            required
            autoFocus
            disabled={isSaving}
            data-testid="family-name"
          />
        </label>

        <div className="family-form-row">
          <div className="family-field">
            <span>Guest Count (1–12)</span>
            <div className="family-stepper">
              <button
                type="button"
                aria-label="Decrease guest count"
                onClick={() => adjustSize(-1)}
                disabled={isSaving || Number(sizeText) <= 1}
                data-testid="family-size-decrease"
              >
                <Minus size={13} />
              </button>
              <input
                type="number"
                min={1}
                max={12}
                step={1}
                value={sizeText}
                onChange={(event) => {
                  setSizeText(event.target.value);
                  const seats = Number(wheelchairSeats);
                  const nextSize = Number(event.target.value);
                  if (Number.isFinite(nextSize) && Number.isFinite(seats) && seats > nextSize) {
                    setWheelchairSeats(String(Math.max(0, nextSize)));
                  }
                }}
                aria-label="Guest Count"
                disabled={isSaving}
                data-testid="family-size"
              />
              <button
                type="button"
                aria-label="Increase guest count"
                onClick={() => adjustSize(1)}
                disabled={isSaving || Number(sizeText) >= 12}
                data-testid="family-size-increase"
              >
                <Plus size={13} />
              </button>
            </div>
          </div>

          <label className="family-field">
            <span>Wheelchair seats (0–2)</span>
            <div className="family-wheelchair-field">
              <Accessibility size={14} />
              <select
                value={wheelchairSeats}
                onChange={(event) => setWheelchairSeats(event.target.value)}
                aria-label="Wheelchair seats (0–2)"
                disabled={isSaving}
                data-testid="family-wheelchair"
              >
                {[0, 1, 2].map((count) => (
                  <option key={count} value={String(count)}>
                    {count} {count === 1 ? "seat" : "seats"}
                  </option>
                ))}
              </select>
            </div>
          </label>
        </div>

        <div className="family-needs">
          <span className="family-needs-label">Needs</span>
          <div className="family-toggle-grid">
            <label className={`family-toggle${elderly ? " selected" : ""}`}>
              <input
                type="checkbox"
                checked={elderly}
                onChange={(event) => setElderly(event.target.checked)}
                disabled={isSaving}
                data-testid="family-elderly"
              />
              <span>
                <b>Elderly</b>
                <small>Prioritize warmth and easy access</small>
              </span>
              {elderly ? <Check size={13} /> : null}
            </label>
            <label className={`family-toggle${draughtSensitive ? " selected" : ""}`}>
              <input
                type="checkbox"
                checked={draughtSensitive}
                onChange={(event) => setDraughtSensitive(event.target.checked)}
                disabled={isSaving}
                data-testid="family-draught"
              />
              <span>
                <b>Draught-sensitive</b>
                <small>Keep away from cold doorways</small>
              </span>
              {draughtSensitive ? <Check size={13} /> : null}
            </label>
            <label className={`family-toggle${infant ? " selected" : ""}`}>
              <input
                type="checkbox"
                checked={infant}
                onChange={(event) => setInfant(event.target.checked)}
                disabled={isSaving}
                data-testid="family-infant"
              />
              <span>
                <b>Infant / Family</b>
                <small>Mark a family with little ones</small>
              </span>
              {infant ? <Check size={13} /> : null}
            </label>
          </div>
        </div>

        {displayedError ? (
          <p className="form-error" role="alert" data-testid="add-family-error">
            {displayedError}
          </p>
        ) : null}

        <div className="family-form-actions">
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
            disabled={isSaving}
            data-testid="add-family-submit"
          >
            {isSaving ? <LoaderCircle size={13} className="spin" /> : <UserPlus size={13} />}
            {isSaving ? "Adding family…" : "Add family"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
