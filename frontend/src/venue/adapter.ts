import type {
  Constraint,
  EventSnapshot,
  Party,
  Plan,
  PlanMetrics,
  Table,
} from "@/types/contracts";

export type ComfortZone = "Warm" | "Neutral" | "Draught";

export interface VenueParty extends Party {
  tag: string;
  tableId: string | null;
  tableLabel: string | null;
}

export interface VenueTable extends Table {
  sourceX: number;
  sourceY: number;
  displaySourceX: number;
  x: number;
  z: number;
  seated: number;
  zone: ComfortZone;
  openSeats: number;
  locked: boolean;
  wheelchairUsed: number;
  parties: VenueParty[];
}

export interface VenueHeater {
  id: string;
  label: string;
  sourceX: number;
  sourceY: number;
  displaySourceX: number;
  x: number;
  z: number;
  power: number;
}

export interface VenueEntrance {
  id: string;
  label: string;
  sourceX: number;
  sourceY: number;
  x: number;
  z: number;
  draughtPower: number;
}

export interface RuleView {
  id: string;
  kind: Constraint["kind"];
  label: string;
  strength: Constraint["strength"];
  weight: number;
  minComfort: number | null;
  tableId: string | null;
  partyIds: string[];
  partyNames: string[];
  tableIds: string[];
  meta: string;
  pairArc: [string, string] | null;
}

export interface VenueModel {
  eventId: string;
  title: string;
  eventVersion: number;
  eventSeed: number;
  hallWidth: number;
  hallHeight: number;
  tables: VenueTable[];
  heaters: VenueHeater[];
  entrances: VenueEntrance[];
  parties: VenueParty[];
  rules: RuleView[];
  metrics: PlanMetrics;
  totalSeats: number;
  seatedGuests: number;
  unassignedGuests: number;
  attendeeCount: number;
  averageComfort: number;
  openSeats: number;
}

export const SCENE_X_SPAN = 28;
export const SCENE_Z_START = -6.7;
export const SCENE_Z_SPAN = 18.7;
export const CENTRAL_AISLE_SHIFT = 1.35;
export const CENTRAL_AISLE_RUNNER_WIDTH = 2.4;

export function aisleSide(sourceX: number, hallWidth: number): -1 | 0 | 1 {
  const delta = sourceX - hallWidth / 2;
  if (Math.abs(delta) < 0.001) return 0;
  return delta < 0 ? -1 : 1;
}

export function hallAisleOffset(sourceX: number, hallWidth: number): number {
  return (aisleSide(sourceX, hallWidth) * CENTRAL_AISLE_SHIFT * hallWidth) / SCENE_X_SPAN;
}

export function sceneAisleOffset(sourceX: number, hallWidth: number): number {
  return aisleSide(sourceX, hallWidth) * CENTRAL_AISLE_SHIFT;
}

export function mapHallToScene(
  x: number,
  y: number,
  hallWidth: number,
  hallHeight: number,
): { x: number; z: number } {
  return {
    x: -SCENE_X_SPAN / 2 + (x / hallWidth) * SCENE_X_SPAN,
    z: SCENE_Z_START + (y / hallHeight) * SCENE_Z_SPAN,
  };
}

export function comfortZone(comfort: number): ComfortZone {
  if (comfort >= 76) return "Warm";
  if (comfort <= 42) return "Draught";
  return "Neutral";
}

function humanize(value: string): string {
  return value
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word[0]?.toUpperCase() + word.slice(1))
    .join(" ");
}

function partyTag(party: Party): string {
  if (party.is_late_arrival) return "Late arrival";
  if (party.wheelchair_count > 0) return "Wheelchair access";
  if (party.tags.includes("elder")) return "Elder";
  if (party.tags.includes("infant")) return "Infant";
  if (party.tags.includes("friend") || party.tags.includes("friends")) return "Friends";
  return party.tags.length > 0 ? humanize(party.tags[0] ?? "family") : humanize(party.side);
}

function fallbackMetrics(
  parties: Party[],
  tables: Table[],
  assignments: Record<string, string>,
): PlanMetrics {
  const tableById = new Map(tables.map((table) => [table.id, table]));
  let attendeeCount = 0;
  let seatedGuestCount = 0;
  let comfortTotal = 0;
  let weightedComfortTotal = 0;
  let weightedTotal = 0;
  let minimumPartyComfort = 100;

  for (const party of parties) {
    attendeeCount += party.size;
    const table = tableById.get(assignments[party.id] ?? "");
    if (!table) continue;
    seatedGuestCount += party.size;
    comfortTotal += table.comfort * party.size;
    weightedComfortTotal += table.comfort * party.size * party.comfort_priority;
    weightedTotal += party.size * party.comfort_priority;
    minimumPartyComfort = Math.min(minimumPartyComfort, table.comfort);
  }

  return {
    attendee_count: attendeeCount,
    seated_guest_count: seatedGuestCount,
    average_comfort: seatedGuestCount > 0 ? comfortTotal / seatedGuestCount : 0,
    priority_weighted_comfort: weightedTotal > 0 ? weightedComfortTotal / weightedTotal : 0,
    minimum_party_comfort: seatedGuestCount > 0 ? minimumPartyComfort : 0,
    moved_existing_guests: 0,
    moved_existing_parties: 0,
    solver_time_ms: 0,
  };
}

export function projectVenue(event: EventSnapshot, plan: Plan | null): VenueModel {
  const assignments = plan?.assignments ?? {};
  const tableById = new Map(event.hall.tables.map((table) => [table.id, table]));
  const tableHasLockedParty = new Set<string>();

  for (const constraint of event.constraints) {
    if (constraint.kind !== "lock_table" || !constraint.table_id) continue;
    for (const partyId of constraint.parties) {
      if (assignments[partyId] === constraint.table_id) {
        tableHasLockedParty.add(constraint.table_id);
      }
    }
  }

  const parties: VenueParty[] = event.parties.map((party) => {
    const tableId = assignments[party.id] ?? null;
    const table = tableId ? tableById.get(tableId) : undefined;
    return {
      ...party,
      tag: partyTag(party),
      tableId: table && tableId ? tableId : null,
      tableLabel: table?.label ?? null,
    };
  });
  const partyById = new Map(parties.map((party) => [party.id, party]));
  const partiesByTable = new Map<string, VenueParty[]>();
  for (const party of parties) {
    if (!party.tableId) continue;
    const bucket = partiesByTable.get(party.tableId) ?? [];
    bucket.push(party);
    partiesByTable.set(party.tableId, bucket);
  }

  const tables: VenueTable[] = event.hall.tables.map((table) => {
    const tableParties = partiesByTable.get(table.id) ?? [];
    const seated = tableParties.reduce((total, party) => total + party.size, 0);
    const wheelchairUsed = tableParties.reduce(
      (total, party) => total + party.wheelchair_count,
      0,
    );
    const scene = mapHallToScene(table.x, table.y, event.hall.width, event.hall.height);
    return {
      ...table,
      sourceX: table.x,
      sourceY: table.y,
      displaySourceX: table.x + hallAisleOffset(table.x, event.hall.width),
      x: scene.x + sceneAisleOffset(table.x, event.hall.width),
      z: scene.z,
      seated,
      zone: comfortZone(table.comfort),
      openSeats: Math.max(0, table.capacity - seated),
      locked: tableHasLockedParty.has(table.id),
      wheelchairUsed,
      parties: tableParties,
    };
  });
  const tableByIdWithState = new Map(tables.map((table) => [table.id, table]));

  const heaters: VenueHeater[] = event.hall.heaters.map((heater) => {
    const scene = mapHallToScene(heater.x, heater.y, event.hall.width, event.hall.height);
    return {
      ...heater,
      sourceX: heater.x,
      sourceY: heater.y,
      displaySourceX: heater.x + hallAisleOffset(heater.x, event.hall.width),
      x: scene.x + sceneAisleOffset(heater.x, event.hall.width),
      z: scene.z,
    };
  });

  const entrances: VenueEntrance[] = event.hall.entrances.map((entrance) => {
    const scene = mapHallToScene(entrance.x, entrance.y, event.hall.width, event.hall.height);
    return {
      ...entrance,
      sourceX: entrance.x,
      sourceY: entrance.y,
      x: scene.x,
      z: scene.z,
      draughtPower: entrance.draught_power,
    };
  });

  const rules: RuleView[] = event.constraints.map((constraint) => {
    const ruleParties = constraint.parties.map((partyId) => partyById.get(partyId)).filter(Boolean);
    const partyNames = ruleParties.map((party) => party?.name ?? "");
    let tableIds: string[] = [];

    if (constraint.kind === "lock_table") {
      if (constraint.table_id) tableIds = [constraint.table_id];
    } else if (constraint.kind === "prefer_warm" && constraint.parties.every((id) => !assignments[id])) {
      tableIds = tables.filter((table) => table.comfort >= 76).map((table) => table.id);
    } else {
      tableIds = Array.from(
        new Set(
          constraint.parties
            .map((partyId) => assignments[partyId])
            .filter((tableId): tableId is string => Boolean(tableId && tableByIdWithState.has(tableId))),
        ),
      );
    }

    let meta = "";
    if (constraint.kind === "separate") {
      const placed = constraint.parties
        .map((partyId) => {
          const tableId = assignments[partyId];
          if (!tableId) return null;
          return `${partyById.get(partyId)?.name ?? partyId} at ${tableByIdWithState.get(tableId)?.label ?? tableId}`;
        })
        .filter(Boolean)
        .join(" · ");
      meta = `Keep apart${placed ? ` · ${placed}` : ""}`;
    } else if (constraint.kind === "min_comfort") {
      const placed = tableIds[0] ? ` · ${tableByIdWithState.get(tableIds[0])?.label ?? tableIds[0]}` : "";
      meta = `Comfort ≥ ${constraint.min_comfort}${placed}`;
    } else if (constraint.kind === "lock_table") {
      const label = constraint.table_id
        ? (tableByIdWithState.get(constraint.table_id)?.label ?? constraint.table_id)
        : "a table";
      meta = `Locked to ${label}`;
    } else {
      const placed = tableIds
        .map((tableId) => tableByIdWithState.get(tableId)?.label ?? tableId)
        .join(", ");
      meta = `Weight ${constraint.weight}${placed ? ` · ${placed}` : ""}`;
    }

    let pairArc: [string, string] | null = null;
    if (constraint.kind === "separate" && constraint.parties.length >= 2) {
      const first = assignments[constraint.parties[0] ?? ""];
      const second = assignments[constraint.parties[1] ?? ""];
      if (first && second && first !== second) pairArc = [first, second];
    }

    return {
      id: constraint.id,
      kind: constraint.kind,
      label: constraint.label,
      strength: constraint.strength,
      weight: constraint.weight,
      minComfort: constraint.min_comfort,
      tableId: constraint.table_id,
      partyIds: constraint.parties,
      partyNames,
      tableIds,
      meta,
      pairArc,
    };
  });

  const totalSeats = tables.reduce((total, table) => total + table.capacity, 0);
  const seatedGuests = tables.reduce((total, table) => total + table.seated, 0);
  const attendeeCount = parties.reduce((total, party) => total + party.size, 0);
  const unassignedGuests = parties
    .filter((party) => !party.tableId)
    .reduce((total, party) => total + party.size, 0);
  const metrics = plan?.metrics ?? fallbackMetrics(event.parties, event.hall.tables, assignments);
  const avgComfort =
    seatedGuests > 0
      ? tables.reduce((total, table) => total + table.comfort * table.seated, 0) / seatedGuests
      : 0;

  return {
    eventId: event.event_id,
    title: event.title,
    eventVersion: event.event_version,
    eventSeed: event.event_seed,
    hallWidth: event.hall.width,
    hallHeight: event.hall.height,
    tables,
    heaters,
    entrances,
    parties,
    rules,
    metrics,
    totalSeats,
    seatedGuests,
    unassignedGuests,
    attendeeCount,
    averageComfort: avgComfort,
    openSeats: Math.max(0, totalSeats - seatedGuests),
  };
}
