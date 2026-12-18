from __future__ import annotations

import json

from backend.domain.models import SolveOptions
from backend.domain.seed import add_late_party, generate_seed_fixture
from backend.domain.verifier import verify_assignment
from backend.solver_lambda.solver import solve_event


def main() -> None:
    fixture = generate_seed_fixture()
    late_event = add_late_party(fixture.event)
    report = []

    for workers in (1, 2):
        initial = solve_event(
            fixture.event,
            SolveOptions(time_limit_seconds=5.0, num_search_workers=workers),
            job_id=f"bench-initial-{workers}",
        )
        if initial.assignments is None or initial.metrics is None:
            report.append(
                {
                    "workers": workers,
                    "initial": {
                        "status": initial.solver_status.value,
                        "solve_ms": initial.solve_ms,
                        "error": initial.error_message,
                    },
                }
            )
            continue
        initial_verified = verify_assignment(fixture.event, initial.assignments)
        from backend.domain.models import Plan, PlanStatus

        previous_plan = Plan(
            plan_version=1,
            event_version=fixture.event.event_version,
            base_plan_version=None,
            assignments=initial.assignments,
            status=PlanStatus.ACTIVE,
            solver_status=initial.solver_status,
            objective_value=initial.objective_value,
            metrics=initial.metrics,
        )
        entry = {
            "workers": workers,
            "initial": {
                "status": initial.solver_status.value,
                "solve_ms": initial.solve_ms,
                "average_comfort": initial.metrics.average_comfort,
                "priority_weighted_comfort": initial.metrics.priority_weighted_comfort,
                "verified": initial_verified.valid,
            },
            "caps": [],
        }
        for cap in (0, 10, 20, 50, None):
            result = solve_event(
                late_event,
                SolveOptions(
                    time_limit_seconds=5.0,
                    chaos_cap=cap,
                    num_search_workers=workers,
                ),
                previous_plan=previous_plan,
                job_id=f"bench-cap-{workers}-{cap}",
            )
            row = {
                "cap": cap,
                "status": result.solver_status.value,
                "solve_ms": result.solve_ms,
                "error": result.error_message,
            }
            if result.assignments is not None and result.metrics is not None:
                verification = verify_assignment(
                    late_event,
                    result.assignments,
                    previous_plan=previous_plan,
                    chaos_cap=cap,
                )
                late_table_id = result.assignments["P111"]
                late_table = next(
                    table for table in late_event.hall.tables if table.id == late_table_id
                )
                row.update(
                    {
                        "moved_existing_guests": result.metrics.moved_existing_guests,
                        "priority_weighted_comfort": result.metrics.priority_weighted_comfort,
                        "average_comfort": result.metrics.average_comfort,
                        "late_table": late_table_id,
                        "late_table_comfort": late_table.comfort,
                        "verified": verification.valid,
                    }
                )
            entry["caps"].append(row)
        report.append(entry)

    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
