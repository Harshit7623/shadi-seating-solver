export type ConstraintKind = "separate" | "min_comfort" | "lock_table" | "prefer_warm";
export type ConstraintStrength = "hard" | "soft";
export type PlanStatus = "ACTIVE" | "CANDIDATE" | "DISCARDED";
export type SolverStatus = "OPTIMAL" | "FEASIBLE" | "INFEASIBLE" | "UNKNOWN";
export type JobStatus =
  | "QUEUED"
  | "RUNNING"
  | "SUCCEEDED"
  | "INFEASIBLE"
  | "TIMED_OUT"
  | "STALE"
  | "FAILED";

export interface Party {
  id: string;
  name: string;
  size: number;
  wheelchair_count: number;
  comfort_priority: number;
  draught_sensitive: boolean;
  side: string;
  tags: string[];
  is_late_arrival: boolean;
}

export interface Table {
  id: string;
  label: string;
  x: number;
  y: number;
  capacity: number;
  accessible: boolean;
  wheelchair_capacity: number;
  comfort: number;
}

export interface Heater {
  id: string;
  label: string;
  x: number;
  y: number;
  power: number;
}

export interface Entrance {
  id: string;
  label: string;
  x: number;
  y: number;
  draught_power: number;
}

export interface Hall {
  width: number;
  height: number;
  tables: Table[];
  heaters: Heater[];
  entrances: Entrance[];
}

export type ResetMode = "sample" | "blank";

export type ImportMode = "replace" | "append";

export interface PartyInput {
  name: string;
  size: number;
  wheelchair_count: number;
  elderly: boolean;
  draught_sensitive: boolean;
  infant: boolean;
}

export interface ImportPartiesRequest {
  mode: ImportMode;
  parties: PartyInput[];
}

export interface Constraint {
  id: string;
  kind: ConstraintKind;
  parties: string[];
  strength: ConstraintStrength;
  weight: number;
  table_id: string | null;
  min_comfort: number | null;
  label: string;
  source_text: string | null;
}

export interface EventSnapshot {
  event_id: string;
  event_version: number;
  event_seed: number;
  title: string;
  hall: Hall;
  parties: Party[];
  constraints: Constraint[];
}

export interface SeedFixture {
  seed: number;
  event: EventSnapshot;
  late_party: Party;
}

export interface PlanMetrics {
  attendee_count: number;
  seated_guest_count: number;
  average_comfort: number;
  priority_weighted_comfort: number;
  minimum_party_comfort: number;
  moved_existing_guests: number;
  moved_existing_parties: number;
  solver_time_ms: number;
}

export interface Plan {
  event_id: string;
  plan_version: number;
  event_version: number;
  base_plan_version: number | null;
  assignments: Record<string, string>;
  status: PlanStatus;
  solver_status: SolverStatus;
  objective_value: number | null;
  metrics: PlanMetrics;
  created_at: string;
}

export interface SolveJob {
  job_id: string;
  event_version: number;
  base_plan_version: number | null;
  chaos_cap: number | null;
  request_id: string;
  status: JobStatus;
  plan_version: number | null;
  solve_ms: number | null;
  workflow_ms: number | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface AddedParty {
  party_id: string;
  name: string;
  size: number;
  table_id: string;
}

export interface MovedParty {
  party_id: string;
  name: string;
  size: number;
  from_table: string;
  to_table: string;
}

export interface PlanDiff {
  has_previous: boolean;
  added_parties: AddedParty[];
  moved_parties: MovedParty[];
  removed_party_ids: string[];
  unchanged_existing_parties: number;
  moved_existing_parties: number;
  moved_existing_guests: number;
  added_guests: number;
  unchanged_existing_guests: number;
  affected_tables: string[];
}

export interface SolveRequest {
  chaos_cap: number | null;
}

export interface ConstraintUpdateRequest {
  constraints: Constraint[];
}

export interface AcceptPlanRequest {
  event_version: number;
}

export interface ApiError {
  code: string;
  message: string;
  details: Record<string, unknown>;
}

export interface MetaView {
  event_version: number;
  active_plan_version: number | null;
  latest_plan_version: number;
}

export interface EventResponse {
  meta: MetaView;
  event: EventSnapshot;
  active_plan: Plan | null;
  candidate_plan: Plan | null;
  late_party: Party;
}

export interface PlanResponse {
  plan: Plan;
  diff: PlanDiff;
  event: EventSnapshot | null;
}

export interface JobResponse {
  job: SolveJob;
  plan: Plan | null;
  diff: PlanDiff | null;
}

export interface SolveStartResponse {
  jobId: string;
}

export interface CurrentPlanResponse {
  meta: MetaView;
  event: EventSnapshot;
  active_plan: Plan | null;
  candidate_plan: Plan | null;
  active_diff: PlanDiff | null;
  candidate_diff: PlanDiff | null;
}
