from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_validator, model_validator


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class DomainModel(BaseModel):
    model_config = ConfigDict(extra="forbid", use_enum_values=False)


class ConstraintKind(str, Enum):
    SEPARATE = "separate"
    MIN_COMFORT = "min_comfort"
    LOCK_TABLE = "lock_table"
    PREFER_WARM = "prefer_warm"


class ConstraintStrength(str, Enum):
    HARD = "hard"
    SOFT = "soft"


class PlanStatus(str, Enum):
    ACTIVE = "ACTIVE"
    CANDIDATE = "CANDIDATE"
    DISCARDED = "DISCARDED"


class SolverStatus(str, Enum):
    OPTIMAL = "OPTIMAL"
    FEASIBLE = "FEASIBLE"
    INFEASIBLE = "INFEASIBLE"
    UNKNOWN = "UNKNOWN"


class JobStatus(str, Enum):
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"
    INFEASIBLE = "INFEASIBLE"
    TIMED_OUT = "TIMED_OUT"
    STALE = "STALE"
    FAILED = "FAILED"


class Party(DomainModel):
    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    size: int = Field(ge=1)
    wheelchair_count: int = Field(default=0, ge=0)
    comfort_priority: int = Field(default=3, ge=1, le=5)
    draught_sensitive: bool = False
    side: str = "family"
    tags: list[str] = Field(default_factory=list)
    is_late_arrival: bool = False

    @model_validator(mode="after")
    def validate_wheelchairs(self) -> Party:
        if self.wheelchair_count > self.size:
            raise ValueError("wheelchair_count cannot exceed party size")
        return self


class Table(DomainModel):
    id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    x: float
    y: float
    capacity: int = Field(ge=1)
    accessible: bool = False
    wheelchair_capacity: int = Field(default=0, ge=0)
    comfort: int = Field(ge=0, le=100)

    @model_validator(mode="after")
    def validate_accessibility(self) -> Table:
        if self.wheelchair_capacity > self.capacity:
            raise ValueError("wheelchair_capacity cannot exceed capacity")
        if not self.accessible and self.wheelchair_capacity > 0:
            raise ValueError("non-accessible table cannot have wheelchair_capacity")
        return self


class Heater(DomainModel):
    id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    x: float
    y: float
    power: int = Field(ge=1)


class Entrance(DomainModel):
    id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    x: float
    y: float
    draught_power: int = Field(ge=1)


class Hall(DomainModel):
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    tables: list[Table] = Field(min_length=1)
    heaters: list[Heater] = Field(default_factory=list)
    entrances: list[Entrance] = Field(default_factory=list)


class Constraint(DomainModel):
    id: str = Field(min_length=1)
    kind: ConstraintKind
    parties: list[str] = Field(default_factory=list)
    strength: ConstraintStrength = ConstraintStrength.HARD
    weight: int = Field(default=10, ge=0)
    table_id: str | None = None
    min_comfort: int | None = Field(default=None, ge=0, le=100)
    label: str = Field(min_length=1)
    source_text: str | None = None

    @model_validator(mode="after")
    def validate_kind_fields(self) -> Constraint:
        if len(self.parties) != len(set(self.parties)):
            raise ValueError("constraint parties must be unique")
        if self.kind == ConstraintKind.SEPARATE:
            if len(self.parties) < 2:
                raise ValueError("separate requires at least two parties")
            if self.strength == ConstraintStrength.SOFT and self.weight <= 0:
                raise ValueError("soft separate weight must be positive")
        elif self.kind == ConstraintKind.MIN_COMFORT:
            if len(self.parties) != 1 or self.min_comfort is None:
                raise ValueError("min_comfort requires one party and a threshold")
            if self.strength != ConstraintStrength.HARD:
                raise ValueError("min_comfort must be a hard constraint")
        elif self.kind == ConstraintKind.LOCK_TABLE:
            if len(self.parties) != 1 or self.table_id is None:
                raise ValueError("lock_table requires one party and a table_id")
            if self.strength != ConstraintStrength.HARD:
                raise ValueError("lock_table must be a hard constraint")
        elif self.kind == ConstraintKind.PREFER_WARM:
            if not self.parties:
                raise ValueError("prefer_warm requires at least one party")
            if self.strength != ConstraintStrength.SOFT:
                raise ValueError("prefer_warm must be a soft constraint")
            if self.weight <= 0:
                raise ValueError("prefer_warm weight must be positive")
        return self


class EventSnapshot(DomainModel):
    event_id: str = Field(default="default", min_length=1)
    event_version: int = Field(ge=1)
    event_seed: int
    title: str = Field(min_length=1)
    hall: Hall
    parties: list[Party] = Field(default_factory=list)
    constraints: list[Constraint] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_references(self) -> EventSnapshot:
        table_ids = [table.id for table in self.hall.tables]
        party_ids = [party.id for party in self.parties]
        constraint_ids = [constraint.id for constraint in self.constraints]
        if len(table_ids) != len(set(table_ids)):
            raise ValueError("table IDs must be unique")
        if len(party_ids) != len(set(party_ids)):
            raise ValueError("party IDs must be unique")
        if len(constraint_ids) != len(set(constraint_ids)):
            raise ValueError("constraint IDs must be unique")
        known_tables = set(table_ids)
        known_parties = set(party_ids)
        for constraint in self.constraints:
            missing_parties = set(constraint.parties) - known_parties
            if missing_parties:
                raise ValueError(
                    f"constraint {constraint.id} references unknown parties: {sorted(missing_parties)}"
                )
            if constraint.kind == ConstraintKind.LOCK_TABLE and constraint.table_id not in known_tables:
                raise ValueError(
                    f"constraint {constraint.id} references unknown table: {constraint.table_id}"
                )
        return self

    @property
    def total_seats(self) -> int:
        return sum(table.capacity for table in self.hall.tables)

    @property
    def total_guests(self) -> int:
        return sum(party.size for party in self.parties)

    @property
    def total_wheelchair_users(self) -> int:
        return sum(party.wheelchair_count for party in self.parties)


class SeedFixture(DomainModel):
    seed: int
    event: EventSnapshot
    late_party: Party


class EventMeta(DomainModel):
    event_version: int = Field(ge=0)
    active_plan_version: int | None = Field(default=None, ge=1)
    latest_plan_version: int = Field(default=0, ge=0)


class SolveOptions(DomainModel):
    chaos_cap: int | None = Field(default=None, ge=0)
    time_limit_seconds: float = Field(default=5.0, gt=0, le=25)
    num_search_workers: int = Field(default=2, ge=1, le=8)


class ResetEventRequest(DomainModel):
    mode: Literal["blank", "sample"] = "sample"


class CustomPartyRequest(DomainModel):
    name: str = Field(min_length=1, max_length=120)
    size: StrictInt = Field(ge=1, le=12)
    wheelchair_count: StrictInt = Field(default=0, ge=0, le=2)
    elderly: bool = False
    draught_sensitive: bool = False
    infant: bool = False

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("family name cannot be blank")
        return stripped

    @model_validator(mode="after")
    def validate_wheelchair_count(self) -> CustomPartyRequest:
        if self.wheelchair_count > self.size:
            raise ValueError("wheelchair_count cannot exceed party size")
        return self


class ImportPartiesRequest(DomainModel):
    mode: Literal["replace", "append"]
    parties: list[dict[str, Any]] = Field(default_factory=list)


class SolveRequest(DomainModel):
    chaos_cap: StrictInt | None = Field(default=None, ge=0)


class ConstraintUpdateRequest(DomainModel):
    constraints: list[Constraint] = Field(max_length=200)


class AcceptPlanRequest(DomainModel):
    event_version: StrictInt = Field(ge=1)


class PlanMetrics(DomainModel):
    attendee_count: int = Field(ge=0)
    seated_guest_count: int = Field(ge=0)
    average_comfort: float = Field(ge=0, le=100)
    priority_weighted_comfort: float = Field(ge=0, le=100)
    minimum_party_comfort: int = Field(ge=0, le=100)
    moved_existing_guests: int = Field(default=0, ge=0)
    moved_existing_parties: int = Field(default=0, ge=0)
    solver_time_ms: int = Field(default=0, ge=0)


class Plan(DomainModel):
    event_id: str = Field(default="default", min_length=1)
    plan_version: int = Field(ge=1)
    event_version: int = Field(ge=1)
    base_plan_version: int | None = Field(default=None, ge=1)
    assignments: dict[str, str]
    status: PlanStatus = PlanStatus.CANDIDATE
    solver_status: SolverStatus = SolverStatus.FEASIBLE
    objective_value: float | int | None = None
    metrics: PlanMetrics
    created_at: datetime = Field(default_factory=utc_now)

    @model_validator(mode="after")
    def validate_solver_status(self) -> Plan:
        if self.solver_status not in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE):
            raise ValueError("persisted plans require an optimal or feasible solver status")
        return self


class SolverResult(DomainModel):
    job_id: str = Field(min_length=1)
    event_version: int = Field(ge=1)
    base_plan_version: int | None = Field(default=None, ge=1)
    chaos_cap: int | None = Field(default=None, ge=0)
    solver_status: SolverStatus
    assignments: dict[str, str] | None = None
    metrics: PlanMetrics | None = None
    objective_value: float | int | None = None
    solve_ms: int = Field(ge=0)
    error_code: str | None = None
    error_message: str | None = None
    created_at: datetime = Field(default_factory=utc_now)

    @model_validator(mode="after")
    def validate_solution_shape(self) -> SolverResult:
        successful = self.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
        if successful and (self.assignments is None or self.metrics is None):
            raise ValueError("successful solver result requires assignments and metrics")
        if not successful and self.assignments is not None:
            raise ValueError("unsuccessful solver result cannot include assignments")
        return self


class SolveJob(DomainModel):
    job_id: str = Field(min_length=1)
    event_version: int = Field(ge=1)
    base_plan_version: int | None = Field(default=None, ge=1)
    chaos_cap: int | None = Field(default=None, ge=0)
    request_id: str = Field(min_length=1)
    status: JobStatus = JobStatus.QUEUED
    plan_version: int | None = Field(default=None, ge=1)
    solve_ms: int | None = Field(default=None, ge=0)
    workflow_ms: int | None = Field(default=None, ge=0)
    error_code: str | None = None
    error_message: str | None = None
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)


class AddedParty(DomainModel):
    party_id: str
    name: str
    size: int = Field(ge=1)
    table_id: str


class MovedParty(DomainModel):
    party_id: str
    name: str
    size: int = Field(ge=1)
    from_table: str
    to_table: str


class PlanDiff(DomainModel):
    has_previous: bool
    added_parties: list[AddedParty] = Field(default_factory=list)
    moved_parties: list[MovedParty] = Field(default_factory=list)
    removed_party_ids: list[str] = Field(default_factory=list)
    unchanged_existing_parties: int = Field(default=0, ge=0)
    moved_existing_parties: int = Field(default=0, ge=0)
    moved_existing_guests: int = Field(default=0, ge=0)
    added_guests: int = Field(default=0, ge=0)
    unchanged_existing_guests: int = Field(default=0, ge=0)
    affected_tables: list[str] = Field(default_factory=list)


class ApiError(DomainModel):
    code: str
    message: str
    details: dict[str, Any] = Field(default_factory=dict)
