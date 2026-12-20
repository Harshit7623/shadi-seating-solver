import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  CircleHelp,
  Flower2,
  LoaderCircle,
  Plus,
  RotateCcw,
  UserPlus,
} from "lucide-react";
import type { ResetMode } from "@/types/contracts";
import { CHAOS_CAPS, chaosCapLabel } from "@/venue/chaos";

interface TopbarProps {
  title: string;
  eventVersion: number | null;
  activePlanVersion: number | null;
  tableCount: number | null;
  totalSeats: number | null;
  isSolving: boolean;
  isResetting: boolean;
  isAddingLateRsvp?: boolean;
  canExport: boolean;
  onExport: () => void;
  onReset: (mode: ResetMode) => void;
  onHelp: () => void;
  chaosCap?: number | null;
  lateName?: string;
  lateSize?: number;
  lateAdded?: boolean;
  onAddLateRsvp?: () => void;
  onChangeChaosCap?: (cap: number | null) => void;
}

export function Topbar({
  title,
  eventVersion,
  activePlanVersion,
  tableCount,
  totalSeats,
  isSolving,
  isResetting,
  isAddingLateRsvp = false,
  canExport,
  onExport,
  onReset,
  onHelp,
  chaosCap = 20,
  lateName = "Late family",
  lateSize = 6,
  lateAdded = false,
  onAddLateRsvp,
  onChangeChaosCap,
}: TopbarProps) {
  const busy = isSolving || isResetting || isAddingLateRsvp;
  const [resetOpen, setResetOpen] = useState(false);
  const resetMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!resetOpen) return;
    const handlePointer = (event: MouseEvent) => {
      if (!resetMenuRef.current?.contains(event.target as Node)) setResetOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setResetOpen(false);
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [resetOpen]);

  useEffect(() => {
    if (busy) setResetOpen(false);
  }, [busy]);

  const chooseReset = (mode: ResetMode) => {
    setResetOpen(false);
    onReset(mode);
  };

  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3.5C14 6.2 14 10.2 12 13C10 10.2 10 6.2 12 3.5Z" />
            <path d="M12 13C8.8 12.6 6.2 10.2 5.8 7C8.8 7.4 11.2 9.6 12 13Z" />
            <path d="M12 13C15.2 12.6 17.8 10.2 18.2 7C15.2 7.4 12.8 9.6 12 13Z" />
            <path d="M12 13V20.5" />
            <path d="M12 18.5C9.4 18.5 7.4 17.2 6.8 15.2C9.2 15.2 11.2 16.4 12 18.5Z" />
            <path d="M12 18.5C14.6 18.5 16.6 17.2 17.2 15.2C14.8 15.2 12.8 16.4 12 18.5Z" />
          </svg>
        </div>
        <div className="brand-line">
          <strong>
            shaadi<span>.</span>
          </strong>
          <span className="brand-divider" aria-hidden="true" />
          <span className="brand-subtitle">
            <span className="brand-tagline">A place for everyone.</span>
            {tableCount !== null ? (
              <span className="brand-meta">
                {tableCount} Tables · {totalSeats ?? 0} Seats
              </span>
            ) : null}
          </span>
          <span className="sr-only">{title}</span>
        </div>
      </div>

      <span
        className="sync-status"
        role="status"
        aria-live="polite"
        title={eventVersion !== null ? `Event v${eventVersion}` : undefined}
      >
        <i className={busy ? "live-dot busy" : "live-dot"} />
        {isAddingLateRsvp
          ? "Adding late RSVP"
          : isSolving
            ? "Solver running"
            : isResetting
              ? "Resetting event"
              : activePlanVersion !== null
                ? `Plan v${activePlanVersion} verified`
                : "Ready to generate"}
      </span>

      <div className="header-actions">
        <label className="topbar-cap-select">
          <span>Cap</span>
          <select
            value={chaosCap === null ? "unlimited" : String(chaosCap)}
            onChange={(event) =>
              onChangeChaosCap?.(
                event.target.value === "unlimited" ? null : Number(event.target.value),
              )
            }
            disabled={busy || lateAdded || !onChangeChaosCap}
            aria-label="Chaos Cap"
            data-testid="chaos-cap-select"
          >
            {CHAOS_CAPS.map((cap) => (
              <option key={chaosCapLabel(cap)} value={cap === null ? "unlimited" : String(cap)}>
                {chaosCapLabel(cap)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="button secondary"
          onClick={onExport}
          disabled={!canExport}
          aria-label="Export active seating plan as CSV"
        >
          <ArrowDownToLine size={14} strokeWidth={1.75} />
          <span className="button-text">Export CSV</span>
        </button>
        <div className="reset-menu-wrap" ref={resetMenuRef}>
          <button
            type="button"
            className="button secondary reset-menu-trigger"
            onClick={() => setResetOpen((open) => !open)}
            disabled={eventVersion === null || busy}
            aria-label="Reset event"
            aria-haspopup="menu"
            aria-expanded={resetOpen}
            data-testid="reset-menu-trigger"
          >
            {isResetting ? (
              <LoaderCircle size={14} strokeWidth={1.75} className="spin" />
            ) : (
              <RotateCcw size={14} strokeWidth={1.75} />
            )}
            <span className="button-text">Reset</span>
          </button>
          {resetOpen ? (
            <div className="reset-popover" role="menu" aria-label="Reset event options" data-testid="reset-popover">
              <button
                type="button"
                role="menuitem"
                className="reset-option"
                onClick={() => chooseReset("blank")}
                disabled={busy}
                data-testid="reset-blank-option"
              >
                <span className="reset-option-icon blank">
                  <Plus size={14} strokeWidth={1.75} />
                </span>
                <span>
                  <b>Start Blank Wedding (0 guests)</b>
                  <small>A quiet empty pavilion. Add or import your own families.</small>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="reset-option"
                onClick={() => chooseReset("sample")}
                disabled={busy}
                data-testid="reset-sample-option"
              >
                <span className="reset-option-icon sample">
                  <Flower2 size={14} strokeWidth={1.75} />
                </span>
                <span>
                  <b>Load 390-Guest Sample (Unseated)</b>
                  <small>Restore the 110-family winter wedding, ready to seat fresh.</small>
                </span>
              </button>
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className="button late-rsvp-button"
          onClick={onAddLateRsvp}
          disabled={busy || lateAdded || !onAddLateRsvp}
          title={
            lateAdded
              ? `${lateName} is already on the guest list`
              : `Add ${lateName} (+${lateSize} guests) and solve a new candidate`
          }
          data-testid="add-late-rsvp"
        >
          {isAddingLateRsvp ? (
            <LoaderCircle size={14} strokeWidth={1.75} className="spin" />
          ) : (
            <UserPlus size={14} strokeWidth={1.75} />
          )}
          <span className="button-text">
            {isAddingLateRsvp
              ? "Adding late RSVP…"
              : lateAdded
                ? "Late RSVP added"
                : `Add Late RSVP (+${lateSize})`}
          </span>
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Show seating help"
          onClick={onHelp}
        >
          <CircleHelp size={16} strokeWidth={1.75} />
        </button>
      </div>
    </header>
  );
}
