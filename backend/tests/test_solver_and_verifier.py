from __future__ import annotations

from backend.domain.models import (
    Constraint,
    ConstraintKind,
    ConstraintStrength,
    Entrance,
    EventSnapshot,
    Hall,
    Heater,
    Party,
    Plan,
    PlanMetrics,
    PlanStatus,
    SolverStatus,
    SolveOptions,
    Table,
)
from backend.domain.seed import add_late_party
from backend.domain.verifier import verify_assignment, verify_plan
from backend.solver_lambda.solver import solve_event
from backend.tests.conftest import make_plan


def party(
    party_id: str,
    size: int = 1,
    *,
    wheelchairs: int = 0,
    priority: int = 3,
    draught_sensitive: bool = False,
) -> Party:
    return Party(
        id=party_id,
        name=f"Party {party_id}",
        size=size,
        wheelchair_count=wheelchairs,
        comfort_priority=priority,
        draught_sensitive=draught_sensitive,
    )


def table(
    table_id: str,
    capacity: int = 4,
    *,
    comfort: int = 50,
    accessible: bool = False,
    wheelchair_capacity: int = 0,
) -> Table:
    number = int(table_id.removeprefix("T"))
    return Table(
        id=table_id,
        label=f"Table {table_id}",
        x=100.0 + number * 100.0,
        y=100.0,
        capacity=capacity,
        comfort=comfort,
        accessible=accessible,
        wheelchair_capacity=wheelchair_capacity,
    )


def event(
    parties: list[Party],
    tables: list[Table],
    constraints: list[Constraint] | None = None,
    *,
    version: int = 1,
) -> EventSnapshot:
    return EventSnapshot(
        event_version=version,
        event_seed=1,
        title="Tiny Test Wedding",
        hall=Hall(
            width=800,
            height=600,
            tables=tables,
            heaters=[Heater(id="H1", label="Heater", x=200, y=200, power=100)],
            entrances=[Entrance(id="E1", label="Door", x=700, y=500, draught_power=100)],
        ),
        parties=parties,
        constraints=constraints or [],
    )


def test_full_seed_initial_plan_passes_independent_verification(seeded_flow) -> None:
    fixture, result, initial_plan, _ = seeded_flow
    verification = verify_plan(fixture.event, initial_plan)

    assert verification.valid, verification.issues
    assert initial_plan.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    assert initial_plan.metrics.attendee_count == 390
    assert initial_plan.metrics.seated_guest_count == 390
    assert set(initial_plan.assignments) == {p.id for p in fixture.event.parties}
    assert result.solve_ms >= 0


def test_full_seed_replans_respect_caps_and_exclude_late_party(seeded_flow) -> None:
    fixture, _, initial_plan, late_event = seeded_flow
    outcomes = {}

    for cap in (0, 10, 20, 50, None):
        outcomes[cap] = solve_event(
            late_event,
            SolveOptions(time_limit_seconds=5.0, chaos_cap=cap, num_search_workers=1),
            previous_plan=initial_plan,
            job_id=f"full-cap-{cap}",
        )

    zero = outcomes[0]
    if zero.solver_status == SolverStatus.INFEASIBLE:
        assert zero.error_code == "INFEASIBLE_WITH_CHAOS_CAP"
        assert zero.assignments is None
        assert "No room without moving existing guests" in (zero.error_message or "")
    else:
        assert zero.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
        zero_plan = make_plan(
            zero,
            plan_version=2,
            status=PlanStatus.CANDIDATE,
        )
        zero_verification = verify_plan(
            late_event,
            zero_plan,
            previous_plan=initial_plan,
            chaos_cap=0,
        )
        assert zero_verification.valid, zero_verification.issues
        assert zero_plan.metrics.moved_existing_guests == 0
        assert zero_plan.metrics.moved_existing_parties == 0

    for cap in (10, 20, 50, None):
        result = outcomes[cap]
        assert result.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE), (
            cap,
            result.solver_status,
            result.error_code,
        )
        candidate = make_plan(
            result,
            plan_version=2,
            status=PlanStatus.CANDIDATE,
        )
        verification = verify_plan(
            late_event,
            candidate,
            previous_plan=initial_plan,
            chaos_cap=cap,
        )
        assert verification.valid, (cap, verification.issues)
        assert candidate.metrics.attendee_count == 396
        assert candidate.metrics.seated_guest_count == 396
        assert candidate.assignments["P111"]
        moved_guest_ids = {
            party_id
            for party_id, table_id in initial_plan.assignments.items()
            if candidate.assignments[party_id] != table_id
        }
        expected_moved_guests = sum(
            p.size for p in late_event.parties if p.id in moved_guest_ids
        )
        assert candidate.metrics.moved_existing_guests == expected_moved_guests
        assert candidate.metrics.moved_existing_parties == len(moved_guest_ids)
        assert "P111" not in moved_guest_ids
        if cap is not None:
            assert candidate.metrics.moved_existing_guests <= cap


def test_solver_respects_seat_capacity() -> None:
    parties = [party("A", 2), party("B", 2), party("C", 2)]
    tables = [table("T1", 3), table("T2", 3)]
    test_event = event(parties, tables)
    result = solve_event(test_event, SolveOptions(time_limit_seconds=2))

    assert result.solver_status == SolverStatus.INFEASIBLE
    assert result.assignments is None


def test_precheck_reports_total_capacity_shortfall() -> None:
    test_event = event([party("A", 3), party("B", 3)], [table("T1", 5)])
    result = solve_event(test_event)
    assert result.solver_status == SolverStatus.INFEASIBLE
    assert result.error_code == "CAPACITY_SHORTFALL"


def test_accessibility_and_wheelchair_capacity_are_enforced() -> None:
    parties = [party("A", 2, wheelchairs=1), party("B", 2, wheelchairs=1)]
    tables = [
        table("T1", 4, accessible=True, wheelchair_capacity=1, comfort=80),
        table("T2", 4, accessible=False, comfort=90),
    ]
    test_event = event(parties, tables)
    result = solve_event(test_event)
    assert result.solver_status == SolverStatus.INFEASIBLE
    assert result.error_code == "WHEELCHAIR_CAPACITY_SHORTFALL"

    feasible = event(
        [party("A", 2, wheelchairs=1)],
        [
            table("T1", 4, accessible=True, wheelchair_capacity=1, comfort=60),
            table("T2", 4, accessible=False, comfort=100),
            table("T3", 4, accessible=True, wheelchair_capacity=0, comfort=100),
        ],
    )
    result = solve_event(feasible)
    assert result.assignments == {"A": "T1"}
    assert verify_assignment(feasible, result.assignments).valid


def test_minimum_comfort_filter_and_lock_table() -> None:
    constraints = [
        Constraint(
            id="M1",
            kind=ConstraintKind.MIN_COMFORT,
            parties=["A"],
            strength=ConstraintStrength.HARD,
            min_comfort=80,
            label="Comfort minimum",
        ),
        Constraint(
            id="L1",
            kind=ConstraintKind.LOCK_TABLE,
            parties=["B"],
            strength=ConstraintStrength.HARD,
            table_id="T1",
            label="Lock B",
        ),
    ]
    test_event = event(
        [party("A", 1), party("B", 1)],
        [table("T1", 2, comfort=90), table("T2", 2, comfort=65)],
        constraints,
    )
    result = solve_event(test_event)
    assert result.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    assert result.assignments["A"] == "T1"
    assert result.assignments["B"] == "T1"

    impossible = event(
        [party("A", 1)],
        [table("T1", 2, comfort=79)],
        [
            Constraint(
                id="M1",
                kind=ConstraintKind.MIN_COMFORT,
                parties=["A"],
                strength=ConstraintStrength.HARD,
                min_comfort=80,
                label="Comfort minimum",
            )
        ],
    )
    impossible_result = solve_event(impossible)
    assert impossible_result.solver_status == SolverStatus.INFEASIBLE
    assert impossible_result.error_code == "NO_ELIGIBLE_TABLE"


def test_conflicting_lock_table_constraints_are_infeasible() -> None:
    test_event = event(
        [party("A", 1)],
        [table("T1", 2, comfort=90), table("T2", 2, comfort=90)],
        [
            Constraint(
                id="L1",
                kind=ConstraintKind.LOCK_TABLE,
                parties=["A"],
                strength=ConstraintStrength.HARD,
                table_id="T1",
                label="Lock A to T1",
            ),
            Constraint(
                id="L2",
                kind=ConstraintKind.LOCK_TABLE,
                parties=["A"],
                strength=ConstraintStrength.HARD,
                table_id="T2",
                label="Lock A to T2",
            ),
        ],
    )
    result = solve_event(test_event)
    assert result.solver_status == SolverStatus.INFEASIBLE
    assert result.error_code == "NO_ELIGIBLE_TABLE"


def test_duplicate_lock_table_constraints_remain_feasible() -> None:
    test_event = event(
        [party("A", 1)],
        [table("T1", 2, comfort=90), table("T2", 2, comfort=90)],
        [
            Constraint(
                id="L1",
                kind=ConstraintKind.LOCK_TABLE,
                parties=["A"],
                strength=ConstraintStrength.HARD,
                table_id="T1",
                label="Lock A to T1",
            ),
            Constraint(
                id="L2",
                kind=ConstraintKind.LOCK_TABLE,
                parties=["A"],
                strength=ConstraintStrength.HARD,
                table_id="T1",
                label="Lock A to T1 again",
            ),
        ],
    )
    result = solve_event(test_event)
    assert result.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    assert result.assignments == {"A": "T1"}


def test_soft_separate_penalty_is_scaled_against_comfort() -> None:
    test_event = event(
        [party("A", 1), party("B", 1)],
        [table("T1", 2, comfort=100), table("T2", 2, comfort=1)],
        [
            Constraint(
                id="S1",
                kind=ConstraintKind.SEPARATE,
                parties=["A", "B"],
                strength=ConstraintStrength.SOFT,
                weight=10,
                label="Prefer A and B apart",
            )
        ],
    )
    result = solve_event(test_event)
    assert result.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    assert result.assignments is not None
    assert result.assignments["A"] != result.assignments["B"]


def test_keep_apart_is_hard_and_solver_infeasible_is_not_timeout() -> None:
    constraint = Constraint(
        id="S1",
        kind=ConstraintKind.SEPARATE,
        parties=["A", "B"],
        strength=ConstraintStrength.HARD,
        label="Keep A and B apart",
    )
    two_tables = event(
        [party("A", 1), party("B", 1)],
        [table("T1", 2), table("T2", 2)],
        [constraint],
    )
    result = solve_event(two_tables)
    assert result.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    assert result.assignments["A"] != result.assignments["B"]

    one_table = event([party("A", 1), party("B", 1)], [table("T1", 2)], [constraint])
    infeasible = solve_event(one_table)
    assert infeasible.solver_status == SolverStatus.INFEASIBLE
    assert infeasible.error_code == "INFEASIBLE"


def test_soft_preferences_are_rewarded_without_violating_hard_constraints() -> None:
    test_event = event(
        [party("A", 2, priority=4)],
        [table("T1", 2, comfort=95), table("T2", 2, comfort=40)],
        [
            Constraint(
                id="P1",
                kind=ConstraintKind.PREFER_WARM,
                parties=["A"],
                strength=ConstraintStrength.SOFT,
                weight=20,
                label="Prefer warmth",
            )
        ],
    )
    result = solve_event(test_event)
    assert result.assignments == {"A": "T1"}
    metrics = result.metrics
    assert metrics is not None
    assert metrics.priority_weighted_comfort == 95.0


def test_precheck_timeout_is_not_reported_as_infeasible(seeded_flow) -> None:
    fixture, _, _, _ = seeded_flow
    result = solve_event(
        fixture.event,
        SolveOptions(time_limit_seconds=0.000001, num_search_workers=1),
        job_id="timeout",
    )
    assert result.solver_status == SolverStatus.UNKNOWN
    assert result.error_code == "SOLVER_TIMEOUT"
    assert result.assignments is None


def test_k0_feasible_when_late_party_fits_existing_gap() -> None:
    initial_event = event([party("A", 2), party("B", 2)], [table("T1", 4), table("T2", 4)])
    initial_result = solve_event(initial_event)
    previous = make_plan(initial_result)
    late_event = event(
        [party("A", 2), party("B", 2), party("C", 2, priority=4)],
        [table("T1", 4), table("T2", 4)],
        version=2,
    )
    result = solve_event(
        late_event,
        SolveOptions(time_limit_seconds=2, chaos_cap=0),
        previous_plan=previous,
        job_id="k0-gap",
    )
    assert result.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    candidate = make_plan(result, plan_version=2, status=PlanStatus.CANDIDATE)
    verification = verify_plan(late_event, candidate, previous, chaos_cap=0)
    assert verification.valid, verification.issues
    assert candidate.metrics.moved_existing_guests == 0
    assert candidate.metrics.moved_existing_parties == 0


def test_k0_infeasible_then_consolidation_works_and_late_party_not_counted() -> None:
    previous = Plan(
        plan_version=1,
        event_version=1,
        base_plan_version=None,
        assignments={"A": "T1", "B": "T2", "D": "T3"},
        status=PlanStatus.ACTIVE,
        solver_status=SolverStatus.FEASIBLE,
        objective_value=0,
        metrics=PlanMetrics(
            attendee_count=6,
            seated_guest_count=6,
            average_comfort=50,
            priority_weighted_comfort=50,
            minimum_party_comfort=50,
        ),
    )
    late_event = event(
        [party("A", 2), party("B", 2), party("D", 2), party("C", 3, priority=4)],
        [table("T1", 4), table("T2", 4), table("T3", 4)],
        version=2,
    )

    zero = solve_event(
        late_event,
        SolveOptions(time_limit_seconds=2, chaos_cap=0),
        previous_plan=previous,
        job_id="tiny-zero",
    )
    assert zero.solver_status == SolverStatus.INFEASIBLE
    assert "No room without moving existing guests" in (zero.error_message or "")

    allowed = solve_event(
        late_event,
        SolveOptions(time_limit_seconds=2, chaos_cap=2),
        previous_plan=previous,
        job_id="tiny-two",
    )
    assert allowed.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    candidate = make_plan(allowed, plan_version=2, status=PlanStatus.CANDIDATE)
    verification = verify_plan(late_event, candidate, previous, chaos_cap=2)
    assert verification.valid, verification.issues
    assert candidate.metrics.moved_existing_guests <= 2
    assert verify_assignment(
        late_event,
        candidate.assignments,
        previous_plan=previous,
        chaos_cap=2,
    ).valid


def test_verifier_detects_each_hard_constraint_violation_independently() -> None:
    constraints = [
        Constraint(
            id="S1",
            kind=ConstraintKind.SEPARATE,
            parties=["A", "B"],
            strength=ConstraintStrength.HARD,
            label="Separate A B",
        ),
        Constraint(
            id="M1",
            kind=ConstraintKind.MIN_COMFORT,
            parties=["A"],
            strength=ConstraintStrength.HARD,
            min_comfort=80,
            label="A warm",
        ),
        Constraint(
            id="L1",
            kind=ConstraintKind.LOCK_TABLE,
            parties=["B"],
            strength=ConstraintStrength.HARD,
            table_id="T2",
            label="B at T2",
        ),
    ]
    test_event = event(
        [party("A", 2, wheelchairs=1), party("B", 2)],
        [
            table("T1", 2, comfort=50, accessible=True, wheelchair_capacity=1),
            table("T2", 2, comfort=90),
            table("T3", 1, comfort=90, accessible=True, wheelchair_capacity=1),
        ],
        constraints,
    )

    bad = verify_assignment(test_event, {"A": "T1", "B": "T1"})
    codes = bad.codes()
    assert {"SEAT_CAPACITY", "KEEP_APART", "MIN_COMFORT", "LOCKED_TABLE"} <= codes

    inaccessible = verify_assignment(test_event, {"A": "T2", "B": "T3"})
    assert "INACCESSIBLE_TABLE" in inaccessible.codes()

    missing = verify_assignment(test_event, {"A": "T1"})
    assert "MISSING_PARTY" in missing.codes()

    unknown = verify_assignment(test_event, {"A": "T1", "B": "T2", "Z": "T3"})
    assert "UNKNOWN_PARTY" in unknown.codes()


def test_verifier_rejects_tampered_metrics() -> None:
    test_event = event([party("A", 2)], [table("T1", 4, comfort=80)])
    result = solve_event(test_event)
    plan = make_plan(result)
    tampered = plan.model_copy(
        update={"metrics": plan.metrics.model_copy(update={"average_comfort": 10.0})}
    )
    verification = verify_plan(test_event, tampered)
    assert "METRIC_MISMATCH" in verification.codes()


def test_verifier_detects_base_plan_mismatch() -> None:
    test_event = event([party("A", 2)], [table("T1", 4, comfort=80)])
    result = solve_event(test_event)
    initial = make_plan(result, plan_version=1)
    candidate = make_plan(result, plan_version=2, status=PlanStatus.CANDIDATE)

    missing_base = verify_plan(test_event, candidate, previous_plan=initial)
    assert "BASE_PLAN_MISMATCH" in missing_base.codes()

    candidate_with_base = candidate.model_copy(update={"base_plan_version": 1})
    unexpected_base = verify_plan(test_event, candidate_with_base)
    assert "BASE_PLAN_MISMATCH" in unexpected_base.codes()
