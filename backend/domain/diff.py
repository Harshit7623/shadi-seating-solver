from __future__ import annotations

from backend.domain.models import (
    AddedParty,
    EventSnapshot,
    MovedParty,
    Plan,
    PlanDiff,
    PlanMetrics,
)


def movement_summary(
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


def calculate_metrics(
    event: EventSnapshot,
    assignments: dict[str, str],
    previous_plan: Plan | None = None,
    solver_time_ms: int = 0,
) -> PlanMetrics:
    parties = {party.id: party for party in event.parties}
    tables = {table.id: table for table in event.hall.tables}
    seated = [
        (parties[party_id], tables[table_id])
        for party_id, table_id in assignments.items()
        if party_id in parties and table_id in tables
    ]
    seated_guests = sum(party.size for party, _ in seated)
    priority_weight = sum(party.size * party.comfort_priority for party, _ in seated)
    average_comfort = (
        sum(party.size * table.comfort for party, table in seated) / seated_guests
        if seated_guests
        else 0.0
    )
    priority_comfort = (
        sum(party.size * party.comfort_priority * table.comfort for party, table in seated)
        / priority_weight
        if priority_weight
        else 0.0
    )
    moved_guests, moved_parties, _ = movement_summary(event, assignments, previous_plan)

    return PlanMetrics(
        attendee_count=event.total_guests,
        seated_guest_count=seated_guests,
        average_comfort=round(average_comfort, 2),
        priority_weighted_comfort=round(priority_comfort, 2),
        minimum_party_comfort=min((table.comfort for _, table in seated), default=0),
        moved_existing_guests=moved_guests,
        moved_existing_parties=moved_parties,
        solver_time_ms=max(0, solver_time_ms),
    )


def calculate_diff(
    event: EventSnapshot,
    assignments: dict[str, str],
    previous_plan: Plan | None,
) -> PlanDiff:
    if previous_plan is None:
        return PlanDiff(has_previous=False)

    parties = {party.id: party for party in event.parties}
    previous_assignments = previous_plan.assignments
    added: list[AddedParty] = []
    moved: list[MovedParty] = []
    affected_tables: set[str] = set()
    added_guests = 0
    unchanged_guests = 0
    unchanged_parties = 0

    for party_id, table_id in sorted(assignments.items()):
        party = parties.get(party_id)
        if party is None:
            continue
        if party_id not in previous_assignments:
            added.append(
                AddedParty(
                    party_id=party.id,
                    name=party.name,
                    size=party.size,
                    table_id=table_id,
                )
            )
            added_guests += party.size
            affected_tables.add(table_id)
            continue
        previous_table = previous_assignments[party_id]
        if previous_table != table_id:
            moved.append(
                MovedParty(
                    party_id=party.id,
                    name=party.name,
                    size=party.size,
                    from_table=previous_table,
                    to_table=table_id,
                )
            )
            affected_tables.add(previous_table)
            affected_tables.add(table_id)
        else:
            unchanged_parties += 1
            unchanged_guests += party.size

    removed_ids = sorted(set(previous_assignments) - set(assignments))
    for party_id in removed_ids:
        affected_tables.add(previous_assignments[party_id])

    return PlanDiff(
        has_previous=True,
        added_parties=added,
        moved_parties=moved,
        removed_party_ids=removed_ids,
        unchanged_existing_parties=unchanged_parties,
        moved_existing_parties=len(moved),
        moved_existing_guests=sum(party.size for party in moved),
        added_guests=added_guests,
        unchanged_existing_guests=unchanged_guests,
        affected_tables=sorted(affected_tables),
    )
