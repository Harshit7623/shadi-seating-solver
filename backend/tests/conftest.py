from __future__ import annotations

import pytest

from backend.domain.models import (
    Plan,
    PlanMetrics,
    PlanStatus,
    SolverResult,
    SolverStatus,
    SolveOptions,
)
from backend.domain.seed import add_late_party, generate_seed_fixture
from backend.solver_lambda.solver import solve_event


def make_plan(
    result: SolverResult,
    *,
    plan_version: int = 1,
    status: PlanStatus = PlanStatus.ACTIVE,
) -> Plan:
    assert result.assignments is not None
    assert result.metrics is not None
    return Plan(
        plan_version=plan_version,
        event_version=result.event_version,
        base_plan_version=result.base_plan_version,
        assignments=result.assignments,
        status=status,
        solver_status=result.solver_status,
        objective_value=result.objective_value,
        metrics=result.metrics,
    )


@pytest.fixture(scope="module")
def seeded_flow():
    fixture = generate_seed_fixture()
    result = solve_event(
        fixture.event,
        SolveOptions(time_limit_seconds=5.0, num_search_workers=1),
        job_id="full-initial",
    )
    assert result.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    initial_plan = make_plan(result)
    late_event = add_late_party(fixture.event)
    return fixture, result, initial_plan, late_event
