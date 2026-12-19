import type {
  Constraint,
  EventResponse,
  EventSnapshot,
  Hall,
  Party,
  Plan,
  SolveJob,
  Table,
} from "@/types/contracts";

export const TEST_TABLES: Table[] = [
  {
    id: "T01",
    label: "Table 01",
    x: 135,
    y: 140,
    capacity: 10,
    accessible: true,
    wheelchair_capacity: 2,
    comfort: 85,
  },
  {
    id: "T02",
    label: "Table 02",
    x: 270,
    y: 140,
    capacity: 10,
    accessible: false,
    wheelchair_capacity: 0,
    comfort: 35,
  },
  {
    id: "T03",
    label: "Table 03",
    x: 405,
    y: 140,
    capacity: 12,
    accessible: false,
    wheelchair_capacity: 0,
    comfort: 60,
  },
];

export const TEST_HALL: Hall = {
  width: 1200,
  height: 900,
  tables: TEST_TABLES,
  heaters: [{ id: "H01", label: "Heater 01", x: 300, y: 215, power: 100 }],
  entrances: [
    { id: "E01", label: "Lawn entrance", x: 600, y: 805, draught_power: 125 },
  ],
};

export const TEST_PARTIES: Party[] = [
  {
    id: "P01",
    name: "Aarav's Family",
    size: 4,
    wheelchair_count: 1,
    comfort_priority: 3,
    draught_sensitive: true,
    side: "bride",
    tags: ["elder"],
    is_late_arrival: false,
  },
  {
    id: "P02",
    name: "Meera's Family",
    size: 3,
    wheelchair_count: 0,
    comfort_priority: 2,
    draught_sensitive: false,
    side: "groom",
    tags: ["friend"],
    is_late_arrival: false,
  },
  {
    id: "P03",
    name: "Late Guests",
    size: 2,
    wheelchair_count: 0,
    comfort_priority: 1,
    draught_sensitive: true,
    side: "bride",
    tags: [],
    is_late_arrival: true,
  },
];

export const TEST_LATE_PARTY: Party = {
  id: "P111",
  name: "Mishra Late Family",
  size: 6,
  wheelchair_count: 0,
  comfort_priority: 4,
  draught_sensitive: false,
  side: "bride",
  tags: ["late-arrival", "family"],
  is_late_arrival: true,
};

export const TEST_CONSTRAINTS: Constraint[] = [
  {
    id: "C001",
    kind: "separate",
    parties: ["P01", "P02"],
    strength: "hard",
    weight: 1,
    table_id: null,
    min_comfort: null,
    label: "Keep the two families apart",
    source_text: null,
  },
  {
    id: "C002",
    kind: "min_comfort",
    parties: ["P01"],
    strength: "hard",
    weight: 1,
    table_id: null,
    min_comfort: 70,
    label: "Elders sit somewhere warm",
    source_text: null,
  },
  {
    id: "C003",
    kind: "lock_table",
    parties: ["P02"],
    strength: "hard",
    weight: 1,
    table_id: "T02",
    min_comfort: null,
    label: "Meera's family stays at Table 02",
    source_text: null,
  },
  {
    id: "C004",
    kind: "prefer_warm",
    parties: ["P03"],
    strength: "soft",
    weight: 3,
    table_id: null,
    min_comfort: null,
    label: "Late guests near the heaters",
    source_text: null,
  },
];

export const TEST_ASSIGNMENTS: Record<string, string> = {
  P01: "T01",
  P02: "T02",
};

export function makeEventSnapshot(overrides: Partial<EventSnapshot> = {}): EventSnapshot {
  return {
    event_id: "evt-test",
    event_version: 3,
    event_seed: 42,
    title: "Aarav & Meera's Winter Shaadi",
    hall: {
      ...TEST_HALL,
      tables: TEST_TABLES.map((table) => ({ ...table })),
      heaters: TEST_HALL.heaters.map((heater) => ({ ...heater })),
      entrances: TEST_HALL.entrances.map((entrance) => ({ ...entrance })),
    },
    parties: TEST_PARTIES.map((party) => ({ ...party, tags: [...party.tags] })),
    constraints: TEST_CONSTRAINTS.map((constraint) => ({
      ...constraint,
      parties: [...constraint.parties],
    })),
    ...overrides,
  };
}

export function makePlan(
  assignments: Record<string, string> = TEST_ASSIGNMENTS,
  planVersion = 2,
  eventVersion = 3,
): Plan {
  return {
    event_id: "evt-test",
    plan_version: planVersion,
    event_version: eventVersion,
    base_plan_version: null,
    assignments: { ...assignments },
    status: "ACTIVE",
    solver_status: "OPTIMAL",
    objective_value: 2500,
    metrics: {
      attendee_count: 9,
      seated_guest_count: 7,
      average_comfort: 63.571,
      priority_weighted_comfort: 72,
      minimum_party_comfort: 35,
      moved_existing_guests: 0,
      moved_existing_parties: 0,
      solver_time_ms: 1250,
    },
    created_at: "2026-12-19T09:00:00Z",
  };
}

export function makeEventResponse(options: { withPlan?: boolean; planVersion?: number } = {}): EventResponse {
  const withPlan = options.withPlan ?? true;
  const planVersion = options.planVersion ?? 2;
  const plan = withPlan ? makePlan(TEST_ASSIGNMENTS, planVersion) : null;
  return {
    meta: {
      event_version: 3,
      active_plan_version: plan?.plan_version ?? null,
      latest_plan_version: plan?.plan_version ?? 0,
    },
    event: makeEventSnapshot(),
    active_plan: plan,
    candidate_plan: null,
    late_party: { ...TEST_LATE_PARTY, tags: [...TEST_LATE_PARTY.tags] },
  };
}

export function makeJob(status: SolveJob["status"] = "SUCCEEDED"): SolveJob {
  return {
    job_id: "job-42",
    event_version: 3,
    base_plan_version: null,
    chaos_cap: null,
    request_id: "request-42",
    status,
    plan_version: status === "SUCCEEDED" ? 2 : null,
    solve_ms: status === "SUCCEEDED" ? 900 : null,
    workflow_ms: status === "SUCCEEDED" ? 1200 : null,
    error_code: status === "INFEASIBLE" ? "NO_ELIGIBLE_TABLE" : null,
    error_message:
      status === "INFEASIBLE" ? "No eligible table for party P03" : null,
    created_at: "2026-12-19T09:00:00Z",
    updated_at: "2026-12-19T09:00:01Z",
  };
}
