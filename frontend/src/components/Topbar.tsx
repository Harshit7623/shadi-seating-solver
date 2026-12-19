import {
  ArrowDownToLine,
  CircleHelp,
  Flower2,
  LoaderCircle,
  RotateCcw,
  UserPlus,
} from "lucide-react";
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
  onReset: () => void;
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

  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          <Flower2 size={18} />
        </div>
        <div className="brand-line">
          <strong>
            shaadi<span>.</span>
          </strong>
          <span className="brand-subtitle">
            A place for everyone.
            {tableCount !== null ? ` · ${tableCount} Tables · ${totalSeats ?? 0} Seats` : ""}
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
          <ArrowDownToLine size={13} />
          <span className="button-text">Export CSV</span>
        </button>
        <button
          type="button"
          className="button secondary"
          onClick={onReset}
          disabled={eventVersion === null || busy}
          aria-label="Reset event"
        >
          {isResetting ? (
            <LoaderCircle size={13} className="spin" />
          ) : (
            <RotateCcw size={13} />
          )}
          <span className="button-text">Reset</span>
        </button>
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
            <LoaderCircle size={14} className="spin" />
          ) : (
            <UserPlus size={14} />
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
          <CircleHelp size={17} />
        </button>
      </div>
    </header>
  );
}
