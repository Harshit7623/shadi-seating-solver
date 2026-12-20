import type { PlanDiff } from "@/types/contracts";
import { CENTRAL_AISLE_RUNNER_WIDTH } from "@/venue/adapter";
import type { VenueModel, VenueTable, RuleView } from "@/venue/adapter";

interface FloorplanSvgProps {
  model: VenueModel;
  selectedId: string | null;
  onSelect: (id: string) => void;
  activeRule: RuleView | null;
  planDiff?: PlanDiff | null;
}

const ZONE_FILL: Record<VenueTable["zone"], string> = {
  Warm: "#f6dcb8",
  Neutral: "#f4efe6",
  Draught: "#d9ebf5",
};

const ZONE_STROKE: Record<VenueTable["zone"], string> = {
  Warm: "#c98a45",
  Neutral: "#cdbfab",
  Draught: "#7fa8c4",
};

const VISUAL_HEATER_POSITIONS: Record<string, { x: number; y: number }> = {
  H01: { x: 360, y: 54 },
  H02: { x: 840, y: 54 },
};

const FLOORPLAN_VIEWBOX = { x: 20, y: 6, width: 1160, height: 830 };

function radiusFor(table: VenueTable): number {
  return table.capacity >= 12 ? 41 : 37;
}

export function FloorplanSvg({
  model,
  selectedId,
  onSelect,
  activeRule,
  planDiff = null,
}: FloorplanSvgProps) {
  const entrance = model.entrances[0];
  const mandapX = model.hallWidth / 2;
  const aisleX = model.hallWidth / 2;
  const aisleRunnerWidth = (CENTRAL_AISLE_RUNNER_WIDTH / 28) * model.hallWidth;
  const tableById = new Map(model.tables.map((table) => [table.id, table]));
  const addedTables = new Set(planDiff?.added_parties.map((party) => party.table_id) ?? []);
  const movedTables = new Set(
    planDiff?.moved_parties.flatMap((party) => [party.from_table, party.to_table]) ?? [],
  );
  const movedParties = planDiff?.moved_parties ?? [];

  return (
    <div className="floorplan-shell">
      <svg
        className="floorplan-svg"
        viewBox={`${FLOORPLAN_VIEWBOX.x} ${FLOORPLAN_VIEWBOX.y} ${FLOORPLAN_VIEWBOX.width} ${FLOORPLAN_VIEWBOX.height}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`${model.title} floorplan with ${model.tables.length} tables`}
        data-testid="floorplan-svg"
      >
        <defs>
          <linearGradient id="floorplan-bg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f4ede2" />
            <stop offset="100%" stopColor="#ebe0d1" />
          </linearGradient>
          <radialGradient id="heater-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#e8a85a" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#e8a85a" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="entrance-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#7ba9c7" stopOpacity="0.46" />
            <stop offset="100%" stopColor="#7ba9c7" stopOpacity="0" />
          </radialGradient>
          <marker
            id="fp-diff-arrow"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#b85535" />
          </marker>
        </defs>

        <rect width={model.hallWidth} height={model.hallHeight} fill="url(#floorplan-bg)" />
        <rect
          x="18"
          y="18"
          width={model.hallWidth - 36}
          height={model.hallHeight - 36}
          rx="18"
          fill="none"
          stroke="#d7c8b4"
          strokeWidth="2"
        />

        {entrance ? (
          <rect
            className="fp-aisle-mat"
            x={aisleX - aisleRunnerWidth / 2}
            y="102"
            width={aisleRunnerWidth}
            height={Math.max(40, entrance.sourceY - 113)}
            rx="12"
          />
        ) : null}

        <g className="fp-mandap" aria-label="Mandap and stage">
          <rect x={mandapX - 170} y="26" width="340" height="64" rx="16" className="fp-mandap-mat" />
          <rect x={mandapX - 120} y="16" width="240" height="40" rx="12" className="fp-mandap-stage" />
          <text x={mandapX} y="72" textAnchor="middle" className="fp-mandap-label">
            MANDAP · NORTH
          </text>
        </g>

        {entrance ? (
          <g aria-label={entrance.label}>
            <ellipse
              cx={entrance.sourceX}
              cy={entrance.sourceY}
              rx="185"
              ry="112"
              fill="url(#entrance-glow)"
            />
            <line
              x1={entrance.sourceX}
              y1={entrance.sourceY}
              x2={aisleX}
              y2="105"
              className="fp-aisle"
            />
            <rect
              x={entrance.sourceX - 58}
              y={entrance.sourceY - 12}
              width="116"
              height="24"
              rx="12"
              className="fp-entrance"
            />
            <text
              x={entrance.sourceX}
              y={Math.min(model.hallHeight - 12, entrance.sourceY + 28)}
              textAnchor="middle"
              className="fp-entrance-label"
            >
              LAWN ENTRANCE
            </text>
          </g>
        ) : null}

        {model.heaters.map((heater) => {
          const visual = VISUAL_HEATER_POSITIONS[heater.id];
          const heaterX = visual?.x ?? heater.displaySourceX;
          const heaterY = visual?.y ?? heater.sourceY;
          return (
            <g key={heater.id} aria-label={heater.label}>
              <circle
                cx={heaterX}
                cy={heaterY}
                r={Math.min(130, 72 + heater.power * 0.35)}
                fill="url(#heater-glow)"
              />
              <circle cx={heaterX} cy={heaterY} r="17" className="fp-heater" />
              <circle cx={heaterX} cy={heaterY} r="7" className="fp-heater-core" />
              <text
                x={heaterX}
                y={heaterY - 25}
                textAnchor="middle"
                className="fp-heater-label"
              >
                {heater.label.replace(/^Heater\s+/i, "")} heater
              </text>
            </g>
          );
        })}

        {movedParties.length > 0 ? (
          <g className="fp-diff-arcs" aria-label="Candidate plan existing guest moves">
            {movedParties.map((move, index) => {
              const from = tableById.get(move.from_table);
              const to = tableById.get(move.to_table);
              if (!from || !to) return null;
              const dx = to.displaySourceX - from.displaySourceX;
              const dy = to.sourceY - from.sourceY;
              const distance = Math.hypot(dx, dy);
              const bend = Math.min(130, Math.max(36, distance * 0.26)) * (index % 2 === 0 ? 1 : -1);
              const controlX = (from.displaySourceX + to.displaySourceX) / 2 - (dy / Math.max(1, distance)) * bend;
              const controlY = (from.sourceY + to.sourceY) / 2 + (dx / Math.max(1, distance)) * bend - 18;
              const path = `M ${from.displaySourceX} ${from.sourceY} Q ${controlX} ${controlY} ${to.displaySourceX} ${to.sourceY}`;
              return (
                <g
                  key={move.party_id}
                  className="fp-diff-arc"
                  data-testid={`diff-arc-${move.party_id}`}
                >
                  <title>
                    {move.name} ({move.size} guests): {from.label} to {to.label}
                  </title>
                  <path d={path} className="fp-diff-arc-glow" />
                  <path
                    d={path}
                    className="fp-diff-arc-line"
                    markerEnd="url(#fp-diff-arrow)"
                  />
                </g>
              );
            })}
          </g>
        ) : null}

        {model.tables.map((table) => {
          const selected = table.id === selectedId;
          const ruleHit = activeRule?.tableIds.includes(table.id) ?? false;
          const diffNew = addedTables.has(table.id);
          const diffMoved = !diffNew && movedTables.has(table.id);
          const radius = radiusFor(table);
          const x = table.displaySourceX;
          const occupiedRatio = table.seated / table.capacity;
          const diffLabel = diffNew
            ? ", new late RSVP table"
            : diffMoved
              ? ", changes in the candidate plan"
              : "";
          return (
            <g
              key={table.id}
              className={`fp-table${selected ? " selected" : ""}${ruleHit ? " rule-hit" : ""}${diffNew ? " fp-diff-new" : diffMoved ? " fp-diff-moved" : ""}`}
              data-testid={`table-${table.id}`}
              data-zone={table.zone.toLowerCase()}
              role="button"
              tabIndex={0}
              aria-label={`${table.label}, ${table.seated} of ${table.capacity} seats filled, ${table.zone} comfort zone${table.accessible ? ", wheelchair accessible" : ""}${diffLabel}`}
              aria-pressed={selected}
              onClick={() => onSelect(table.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(table.id);
                }
              }}
            >
              {diffNew ? (
                <circle
                  cx={x}
                  cy={table.sourceY}
                  r={radius + 13}
                  className="fp-diff-ring fp-diff-ring-new"
                />
              ) : diffMoved ? (
                <circle
                  cx={x}
                  cy={table.sourceY}
                  r={radius + 11}
                  className="fp-diff-ring fp-diff-ring-moved"
                />
              ) : null}
              {ruleHit ? (
                <circle cx={x} cy={table.sourceY} r={radius + 12} className="fp-rule-ring" />
              ) : null}
              <circle
                className="fp-table-base"
                cx={x}
                cy={table.sourceY}
                r={radius}
                fill={
                  diffNew
                    ? "#f7d89f"
                    : diffMoved
                      ? "#f1c0aa"
                      : ZONE_FILL[table.zone]
                }
                stroke={
                  selected
                    ? "#26201b"
                    : diffNew
                      ? "#c18a36"
                      : diffMoved
                        ? "#b85535"
                        : ZONE_STROKE[table.zone]
                }
                strokeWidth={selected ? 4 : diffNew || diffMoved ? 3.5 : 2.5}
              />
              <circle
                cx={x}
                cy={table.sourceY}
                r={radius - 8}
                fill="none"
                stroke={table.accessible ? "#327070" : ZONE_STROKE[table.zone]}
                strokeWidth={table.accessible ? 2 : 1}
                strokeDasharray={table.accessible ? "5 4" : undefined}
                opacity="0.75"
              />
              <text
                x={x}
                y={table.sourceY - 4}
                textAnchor="middle"
                className="fp-table-id"
              >
                {table.id}
              </text>
              <text
                x={x}
                y={table.sourceY + 15}
                textAnchor="middle"
                className="fp-table-seats"
              >
                {table.seated}/{table.capacity}
              </text>
              <text
                x={x}
                y={table.sourceY + 29}
                textAnchor="middle"
                className="fp-table-zone"
              >
                {table.zone.toUpperCase()}
              </text>
              {table.accessible ? (
                <text
                  x={x + radius - 4}
                  y={table.sourceY - radius + 16}
                  textAnchor="middle"
                  className="fp-accessible"
                  aria-hidden="true"
                >
                  ♿
                </text>
              ) : null}
              {table.locked ? (
                <text
                  x={x - radius + 4}
                  y={table.sourceY - radius + 12}
                  className="fp-locked"
                >
                  ●
                </text>
              ) : null}
              {occupiedRatio >= 0.9 ? (
                <title>{`${table.label}: ${table.seated} of ${table.capacity} guests seated`}</title>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
