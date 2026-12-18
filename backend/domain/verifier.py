from __future__ import annotations

from dataclasses import dataclass

from backend.domain.models import (
    Constraint,
    ConstraintKind,
    ConstraintStrength,
    EventSnapshot,
    Plan,
)

CHAOS_CAP_MESSAGE = "No room without moving existing guests under this Chaos Cap"


@dataclass(frozen=True)
class VerificationIssue:
    code: str
    message: str
    party_id: str | None = None
    table_id: str | None = None


@dataclass(frozen=True)
class VerificationResult:
    issues: tuple[VerificationIssue, ...]
    moved_existing_guests: int
    moved_existing_parties: int

    @property
    def valid(self) -> bool:
        return not self.issues

    def codes(self) -> set[str]:
        return {issue.code for issue in self.issues}


def verify_assignment(
    event: EventSnapshot,
    assignments: dict[str, str],
    previous_plan: Plan | None = None,
    chaos_cap: int | None = None,
) -> VerificationResult:
    issues: list[VerificationIssue] = []
    parties = {party.id: party for party in event.parties}
    tables = {table.id: table for table in event.hall.tables}

    unknown_party_ids = sorted(set(assignments) - set(parties))
    for party_id in unknown_party_ids:
        issues.append(
            VerificationIssue(
                code="UNKNOWN_PARTY",
                message=f"Assignment contains unknown party {party_id}",
                party_id=party_id,
            )
        )

    missing_party_ids = sorted(set(parties) - set(assignments))
    for party_id in missing_party_ids:
        issues.append(
            VerificationIssue(
                code="MISSING_PARTY",
                message=f"Party {party_id} has no table assignment",
                party_id=party_id,
            )
        )

    seat_totals = {table.id: 0 for table in event.hall.tables}
    wheelchair_totals = {table.id: 0 for table in event.hall.tables}

    for party_id, table_id in sorted(assignments.items()):
        party = parties.get(party_id)
        if party is None:
            continue
        table = tables.get(table_id)
        if table is None:
            issues.append(
                VerificationIssue(
                    code="UNKNOWN_TABLE",
                    message=f"Party {party_id} is assigned to unknown table {table_id}",
                    party_id=party_id,
                    table_id=table_id,
                )
            )
            continue

        seat_totals[table.id] += party.size
        wheelchair_totals[table.id] += party.wheelchair_count

        if party.wheelchair_count > 0 and not table.accessible:
            issues.append(
                VerificationIssue(
                    code="INACCESSIBLE_TABLE",
                    message=f"Party {party_id} requires an accessible table but is at {table_id}",
                    party_id=party_id,
                    table_id=table_id,
                )
            )

    for table in event.hall.tables:
        seats = seat_totals[table.id]
        wheelchair_users = wheelchair_totals[table.id]
        if seats > table.capacity:
            issues.append(
                VerificationIssue(
                    code="SEAT_CAPACITY",
                    message=f"{table.id} seats {seats} guests but capacity is {table.capacity}",
                    table_id=table.id,
                )
            )
        if wheelchair_users > table.wheelchair_capacity:
            issues.append(
                VerificationIssue(
                    code="WHEELCHAIR_CAPACITY",
                    message=(
                        f"{table.id} holds {wheelchair_users} wheelchair users but capacity is "
                        f"{table.wheelchair_capacity}"
                    ),
                    table_id=table.id,
                )
            )

    for constraint in event.constraints:
        if constraint.strength != ConstraintStrength.HARD:
            continue
        _check_hard_constraint(constraint, assignments, parties, tables, issues)

    moved_guests, moved_parties, _ = calculate_movement(event, assignments, previous_plan)
    if previous_plan is not None and chaos_cap is not None and moved_guests > chaos_cap:
        issues.append(
            VerificationIssue(
                code="CHAOS_CAP",
                message=(
                    f"{CHAOS_CAP_MESSAGE}: {moved_guests} existing guests moved, cap is {chaos_cap}"
                ),
            )
        )

    return VerificationResult(
        issues=tuple(issues),
        moved_existing_guests=moved_guests,
        moved_existing_parties=moved_parties,
    )


def verify_plan(
    event: EventSnapshot,
    plan: Plan,
    previous_plan: Plan | None = None,
    chaos_cap: int | None = None,
) -> VerificationResult:
    issues = list(
        verify_assignment(
            event=event,
            assignments=plan.assignments,
            previous_plan=previous_plan,
            chaos_cap=chaos_cap,
        ).issues
    )
    if plan.event_version != event.event_version:
        issues.append(
            VerificationIssue(
                code="EVENT_VERSION_MISMATCH",
                message=(
                    f"Plan targets event version {plan.event_version} but snapshot is "
                    f"{event.event_version}"
                ),
            )
        )
    expected_base_plan_version = previous_plan.plan_version if previous_plan is not None else None
    if plan.base_plan_version != expected_base_plan_version:
        issues.append(
            VerificationIssue(
                code="BASE_PLAN_MISMATCH",
                message=(
                    f"Plan is based on plan version {plan.base_plan_version} but expected "
                    f"{expected_base_plan_version}"
                ),
            )
        )

    parties = {party.id: party for party in event.parties}
    tables = {table.id: table for table in event.hall.tables}
    assigned_parties = [
        (parties[party_id], tables[table_id])
        for party_id, table_id in plan.assignments.items()
        if party_id in parties and table_id in tables
    ]
    attendee_count = event.total_guests
    seated_guest_count = sum(party.size for party, _ in assigned_parties)
    priority_weight = sum(party.size * party.comfort_priority for party, _ in assigned_parties)
    average_comfort = (
        sum(party.size * table.comfort for party, table in assigned_parties) / seated_guest_count
        if seated_guest_count
        else 0.0
    )
    priority_comfort = (
        sum(
            party.size * party.comfort_priority * table.comfort
            for party, table in assigned_parties
        )
        / priority_weight
        if priority_weight
        else 0.0
    )
    minimum_comfort = min(
        (table.comfort for _, table in assigned_parties),
        default=0,
    )
    moved_guests, moved_parties, _ = calculate_movement(event, plan.assignments, previous_plan)

    expected_metrics = {
        "attendee_count": attendee_count,
        "seated_guest_count": seated_guest_count,
        "moved_existing_guests": moved_guests,
        "moved_existing_parties": moved_parties,
        "minimum_party_comfort": minimum_comfort,
    }
    actual_metrics = plan.metrics.model_dump()
    for field, expected in expected_metrics.items():
        if actual_metrics[field] != expected:
            issues.append(
                VerificationIssue(
                    code="METRIC_MISMATCH",
                    message=f"{field} is {actual_metrics[field]} but verified value is {expected}",
                )
            )
    for field, expected in (
        ("average_comfort", average_comfort),
        ("priority_weighted_comfort", priority_comfort),
    ):
        if abs(actual_metrics[field] - expected) > 0.05:
            issues.append(
                VerificationIssue(
                    code="METRIC_MISMATCH",
                    message=f"{field} is {actual_metrics[field]} but verified value is {expected:.2f}",
                )
            )

    return VerificationResult(
        issues=tuple(issues),
        moved_existing_guests=moved_guests,
        moved_existing_parties=moved_parties,
    )


def calculate_movement(
    event: EventSnapshot,
    assignments: dict[str, str],
    previous_plan: Plan | None,
) -> tuple[int, int, list[str]]:
    if previous_plan is None:
        return 0, 0, []
    parties = {party.id: party for party in event.parties}
    moved_guests = 0
    moved_parties = 0
    moved_ids: list[str] = []
    for party_id, previous_table in sorted(previous_plan.assignments.items()):
        if party_id not in assignments or party_id not in parties:
            continue
        if assignments[party_id] != previous_table:
            moved_guests += parties[party_id].size
            moved_parties += 1
            moved_ids.append(party_id)
    return moved_guests, moved_parties, moved_ids


def _check_hard_constraint(
    constraint: Constraint,
    assignments: dict[str, str],
    parties: dict,
    tables: dict,
    issues: list[VerificationIssue],
) -> None:
    if constraint.kind == ConstraintKind.SEPARATE:
        for index, first in enumerate(constraint.parties):
            for second in constraint.parties[index + 1 :]:
                first_table = assignments.get(first)
                second_table = assignments.get(second)
                if first_table is not None and first_table == second_table:
                    issues.append(
                        VerificationIssue(
                            code="KEEP_APART",
                            message=(
                                f"Constraint {constraint.id} requires {first} and {second} "
                                f"to be apart, but both are at {first_table}"
                            ),
                            party_id=first,
                            table_id=first_table,
                        )
                    )
    elif constraint.kind == ConstraintKind.MIN_COMFORT:
        party_id = constraint.parties[0]
        table_id = assignments.get(party_id)
        table = tables.get(table_id) if table_id is not None else None
        if table is not None and constraint.min_comfort is not None:
            if table.comfort < constraint.min_comfort:
                issues.append(
                    VerificationIssue(
                        code="MIN_COMFORT",
                        message=(
                            f"Constraint {constraint.id} requires {party_id} comfort at least "
                            f"{constraint.min_comfort}, but {table.id} is {table.comfort}"
                        ),
                        party_id=party_id,
                        table_id=table.id,
                    )
                )
    elif constraint.kind == ConstraintKind.LOCK_TABLE:
        party_id = constraint.parties[0]
        assigned_table = assignments.get(party_id)
        if assigned_table is not None and assigned_table != constraint.table_id:
            issues.append(
                VerificationIssue(
                    code="LOCKED_TABLE",
                    message=(
                        f"Constraint {constraint.id} locks {party_id} to {constraint.table_id}, "
                        f"but the assignment is {assigned_table}"
                    ),
                    party_id=party_id,
                    table_id=assigned_table,
                )
            )
