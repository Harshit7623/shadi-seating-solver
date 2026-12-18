from __future__ import annotations

from backend.domain.diff import calculate_diff, calculate_metrics
from backend.domain.models import Plan, PlanMetrics, PlanStatus, SolverStatus
from backend.tests.test_solver_and_verifier import event, party, table


def _previous_plan() -> Plan:
    return Plan(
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


def test_diff_reports_exact_added_moved_unchanged_and_affected_tables() -> None:
    late_event = event(
        [party("A", 2), party("B", 2), party("D", 2), party("C", 3, priority=4)],
        [table("T1", 4), table("T2", 4), table("T3", 4)],
        version=2,
    )
    current = {"A": "T3", "B": "T2", "D": "T3", "C": "T1"}
    diff = calculate_diff(late_event, current, _previous_plan())

    assert diff.has_previous is True
    assert [(item.party_id, item.size, item.table_id) for item in diff.added_parties] == [
        ("C", 3, "T1")
    ]
    assert [
        (item.party_id, item.size, item.from_table, item.to_table)
        for item in diff.moved_parties
    ] == [("A", 2, "T1", "T3")]
    assert diff.removed_party_ids == []
    assert diff.unchanged_existing_parties == 2
    assert diff.unchanged_existing_guests == 4
    assert diff.moved_existing_parties == 1
    assert diff.moved_existing_guests == 2
    assert diff.added_guests == 3
    assert diff.affected_tables == ["T1", "T3"]


def test_diff_handles_no_previous_plan_and_removed_parties() -> None:
    test_event = event(
        [party("A", 2), party("B", 2)],
        [table("T1", 4), table("T2", 4)],
    )
    initial = calculate_diff(test_event, {"A": "T1", "B": "T2"}, None)
    assert initial.has_previous is False
    assert initial.added_parties == []
    assert initial.moved_parties == []

    removed = calculate_diff(test_event, {"A": "T1"}, _previous_plan())
    assert removed.removed_party_ids == ["B", "D"]
    assert "T2" in removed.affected_tables
    assert "T3" in removed.affected_tables


def test_metrics_match_the_assignment_map() -> None:
    test_event = event(
        [party("A", 2, priority=5), party("B", 1, priority=2)],
        [
            table("T1", 4, comfort=90),
            table("T2", 4, comfort=30),
        ],
    )
    assignments = {"A": "T1", "B": "T1"}
    previous = _previous_plan().model_copy(
        update={"assignments": {"A": "T2", "B": "T1"}}
    )
    metrics = calculate_metrics(test_event, assignments, previous, solver_time_ms=123)

    assert metrics.attendee_count == 3
    assert metrics.seated_guest_count == 3
    assert metrics.average_comfort == 90.0
    assert metrics.priority_weighted_comfort == 90.0
    assert metrics.minimum_party_comfort == 90
    assert metrics.moved_existing_guests == 2
    assert metrics.moved_existing_parties == 1
    assert metrics.solver_time_ms == 123
