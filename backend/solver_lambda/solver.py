from __future__ import annotations

import time

from ortools.sat.python import cp_model

from backend.domain.diff import calculate_metrics
from backend.domain.models import (
    Constraint,
    ConstraintKind,
    ConstraintStrength,
    EventSnapshot,
    Party,
    Plan,
    SolverResult,
    SolverStatus,
    SolveOptions,
    Table,
)

STAY_REWARD_PER_GUEST = 100
SOFT_SEPARATE_WEIGHT_SCALE = 1000
CP_SAT_RANDOM_SEED = 42


def solve_event(
    event: EventSnapshot,
    options: SolveOptions | None = None,
    previous_plan: Plan | None = None,
    job_id: str = "local-solve",
) -> SolverResult:
    resolved_options = options or SolveOptions()
    started = time.perf_counter()

    allowed = _eligible_tables(event)
    precheck_error = _precheck(event, allowed)
    if precheck_error is not None:
        error_code, error_message = precheck_error
        return _failure_result(
            event=event,
            previous_plan=previous_plan,
            options=resolved_options,
            job_id=job_id,
            status=SolverStatus.INFEASIBLE,
            error_code=error_code,
            error_message=error_message,
            elapsed_seconds=time.perf_counter() - started,
        )

    model = cp_model.CpModel()
    parties_by_id = {party.id: party for party in event.parties}
    objective_terms: list[cp_model.LinearExpr] = []
    penalty_terms: list[cp_model.LinearExpr] = []

    assignment_vars: dict[tuple[str, str], cp_model.IntVar] = {}
    for party in event.parties:
        party_vars: list[cp_model.IntVar] = []
        for table in allowed[party.id]:
            variable = model.NewBoolVar(f"x_{party.id}_{table.id}")
            assignment_vars[(party.id, table.id)] = variable
            party_vars.append(variable)
        model.AddExactlyOne(party_vars)

    for table in event.hall.tables:
        seat_terms: list[cp_model.LinearExpr] = []
        wheelchair_terms: list[cp_model.LinearExpr] = []
        for party in event.parties:
            variable = assignment_vars.get((party.id, table.id))
            if variable is None:
                continue
            seat_terms.append(party.size * variable)
            if party.wheelchair_count:
                wheelchair_terms.append(party.wheelchair_count * variable)
        if seat_terms:
            model.Add(sum(seat_terms) <= table.capacity)
        if wheelchair_terms:
            model.Add(sum(wheelchair_terms) <= table.wheelchair_capacity)

    for party in event.parties:
        priority_factor = party.comfort_priority * 10 + (3 if party.draught_sensitive else 0)
        for table in allowed[party.id]:
            variable = assignment_vars[(party.id, table.id)]
            objective_terms.append(party.size * priority_factor * table.comfort * variable)

    for constraint in event.constraints:
        if constraint.kind == ConstraintKind.SEPARATE:
            if constraint.strength == ConstraintStrength.HARD:
                _add_hard_separate(model, constraint, assignment_vars)
            else:
                penalty_terms.extend(
                    _soft_separate_terms(model, constraint, assignment_vars)
                )
        elif constraint.kind == ConstraintKind.PREFER_WARM:
            for party_id in constraint.parties:
                party = parties_by_id[party_id]
                for table in allowed[party_id]:
                    variable = assignment_vars[(party_id, table.id)]
                    objective_terms.append(
                        party.size * constraint.weight * table.comfort * variable
                    )

    stability_terms: list[cp_model.LinearExpr] = []
    moved_terms: list[cp_model.LinearExpr] = []
    if previous_plan is not None:
        for party_id, previous_table_id in sorted(previous_plan.assignments.items()):
            party = parties_by_id.get(party_id)
            if party is None:
                continue
            moved = model.NewBoolVar(f"moved_{party_id}")
            stay_variable = assignment_vars.get((party_id, previous_table_id))
            if stay_variable is None:
                model.Add(moved == 1)
            else:
                model.Add(moved + stay_variable == 1)
                model.AddHint(stay_variable, 1)
                stability_terms.append(
                    STAY_REWARD_PER_GUEST * party.size * stay_variable
                )
            moved_terms.append(party.size * moved)

        if resolved_options.chaos_cap is not None:
            model.Add(sum(moved_terms) <= resolved_options.chaos_cap)

    model.Maximize(sum(objective_terms) + sum(stability_terms) - sum(penalty_terms))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = resolved_options.time_limit_seconds
    solver.parameters.random_seed = CP_SAT_RANDOM_SEED
    solver.parameters.num_search_workers = resolved_options.num_search_workers
    status = solver.Solve(model)
    solve_ms = max(0, round((time.perf_counter() - started) * 1000))

    if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        assignments: dict[str, str] = {}
        for party in event.parties:
            selected = None
            for table in allowed[party.id]:
                if solver.Value(assignment_vars[(party.id, table.id)]) == 1:
                    selected = table.id
                    break
            if selected is None:
                raise RuntimeError(f"solver produced no table for party {party.id}")
            assignments[party.id] = selected
        metrics = calculate_metrics(
            event=event,
            assignments=assignments,
            previous_plan=previous_plan,
            solver_time_ms=solve_ms,
        )
        return SolverResult(
            job_id=job_id,
            event_version=event.event_version,
            base_plan_version=previous_plan.plan_version if previous_plan else None,
            chaos_cap=resolved_options.chaos_cap,
            solver_status=(
                SolverStatus.OPTIMAL if status == cp_model.OPTIMAL else SolverStatus.FEASIBLE
            ),
            assignments=assignments,
            metrics=metrics,
            objective_value=round(solver.ObjectiveValue(), 6),
            solve_ms=solve_ms,
        )

    if status == cp_model.INFEASIBLE:
        if resolved_options.chaos_cap is not None:
            message = (
                "No valid seating plan satisfies every hard rule within the "
                f"Chaos Cap of {resolved_options.chaos_cap} existing guests."
            )
            if resolved_options.chaos_cap == 0:
                message = (
                    "No room without moving existing guests under this Chaos Cap. "
                    "Allow some guests to move or keep more seats free."
                )
            code = "INFEASIBLE_WITH_CHAOS_CAP"
        else:
            message = "No valid seating plan satisfies all hard constraints."
            code = "INFEASIBLE"
        return _failure_result(
            event=event,
            previous_plan=previous_plan,
            options=resolved_options,
            job_id=job_id,
            status=SolverStatus.INFEASIBLE,
            error_code=code,
            error_message=message,
            elapsed_seconds=(time.perf_counter() - started),
        )

    return _failure_result(
        event=event,
        previous_plan=previous_plan,
        options=resolved_options,
        job_id=job_id,
        status=SolverStatus.UNKNOWN,
        error_code="SOLVER_TIMEOUT",
        error_message="The solver reached its time limit before finding a valid seating plan.",
        elapsed_seconds=(time.perf_counter() - started),
    )


def _eligible_tables(event: EventSnapshot) -> dict[str, list[Table]]:
    comfort_floors: dict[str, int] = {}
    locked_tables: dict[str, set[str]] = {}
    for constraint in event.constraints:
        if constraint.kind == ConstraintKind.MIN_COMFORT:
            party_id = constraint.parties[0]
            if constraint.min_comfort is not None:
                comfort_floors[party_id] = max(
                    comfort_floors.get(party_id, 0), constraint.min_comfort
                )
        elif constraint.kind == ConstraintKind.LOCK_TABLE and constraint.table_id is not None:
            locked_tables.setdefault(constraint.parties[0], set()).add(constraint.table_id)

    eligible: dict[str, list[Table]] = {}
    for party in event.parties:
        minimum_comfort = comfort_floors.get(party.id, 0)
        locked_tables_for_party = locked_tables.get(party.id, set())
        candidates: list[Table] = []
        for table in event.hall.tables:
            if party.size > table.capacity:
                continue
            if party.wheelchair_count > 0 and not table.accessible:
                continue
            if party.wheelchair_count > table.wheelchair_capacity:
                continue
            if table.comfort < minimum_comfort:
                continue
            if locked_tables_for_party and (
                len(locked_tables_for_party) != 1 or table.id not in locked_tables_for_party
            ):
                continue
            candidates.append(table)
        eligible[party.id] = candidates
    return eligible


def _precheck(
    event: EventSnapshot,
    allowed: dict[str, list[Table]],
) -> tuple[str, str] | None:
    if event.total_guests > event.total_seats:
        return (
            "CAPACITY_SHORTFALL",
            f"The event has {event.total_guests} guests but only {event.total_seats} seats.",
        )
    wheelchair_capacity = sum(
        table.wheelchair_capacity for table in event.hall.tables if table.accessible
    )
    if event.total_wheelchair_users > wheelchair_capacity:
        return (
            "WHEELCHAIR_CAPACITY_SHORTFALL",
            (
                f"The event needs {event.total_wheelchair_users} wheelchair spaces but only "
                f"{wheelchair_capacity} are configured."
            ),
        )
    for party in event.parties:
        if not allowed[party.id]:
            return (
                "NO_ELIGIBLE_TABLE",
                (
                    f"{party.name} ({party.id}) has no table satisfying size, wheelchair, "
                    "comfort, and locking requirements."
                ),
            )
    return None


def _add_hard_separate(
    model: cp_model.CpModel,
    constraint: Constraint,
    assignment_vars: dict[tuple[str, str], cp_model.IntVar],
) -> None:
    for index, first in enumerate(constraint.parties):
        for second in constraint.parties[index + 1 :]:
            for table_id in sorted(
                {
                    table_id
                    for party_id, table_id in assignment_vars
                    if party_id in (first, second)
                }
            ):
                first_var = assignment_vars.get((first, table_id))
                second_var = assignment_vars.get((second, table_id))
                if first_var is not None and second_var is not None:
                    model.Add(first_var + second_var <= 1)


def _soft_separate_terms(
    model: cp_model.CpModel,
    constraint: Constraint,
    assignment_vars: dict[tuple[str, str], cp_model.IntVar],
) -> list[cp_model.LinearExpr]:
    terms: list[cp_model.LinearExpr] = []
    for index, first in enumerate(constraint.parties):
        for second in constraint.parties[index + 1 :]:
            table_ids = sorted(
                {
                    table_id
                    for party_id, table_id in assignment_vars
                    if party_id in (first, second)
                }
            )
            for table_id in table_ids:
                first_var = assignment_vars.get((first, table_id))
                second_var = assignment_vars.get((second, table_id))
                if first_var is None or second_var is None:
                    continue
                same_table = model.NewBoolVar(f"same_{constraint.id}_{first}_{second}_{table_id}")
                model.AddBoolAnd([first_var, second_var]).OnlyEnforceIf(same_table)
                model.AddBoolOr([first_var.Not(), second_var.Not()]).OnlyEnforceIf(
                    same_table.Not()
                )
                terms.append(
                    max(1, constraint.weight) * SOFT_SEPARATE_WEIGHT_SCALE * same_table
                )
    return terms


def _failure_result(
    event: EventSnapshot,
    previous_plan: Plan | None,
    options: SolveOptions,
    job_id: str,
    status: SolverStatus,
    error_code: str,
    error_message: str,
    elapsed_seconds: float,
) -> SolverResult:
    return SolverResult(
        job_id=job_id,
        event_version=event.event_version,
        base_plan_version=previous_plan.plan_version if previous_plan else None,
        chaos_cap=options.chaos_cap,
        solver_status=status,
        assignments=None,
        metrics=None,
        objective_value=None,
        solve_ms=max(0, round(elapsed_seconds * 1000)),
        error_code=error_code,
        error_message=error_message,
    )
