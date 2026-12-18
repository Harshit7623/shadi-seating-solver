from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from backend.domain.models import (
    Constraint,
    ConstraintKind,
    ConstraintStrength,
    EventSnapshot,
)
from backend.domain.seed import (
    ACCESSIBLE_TABLE_NUMBERS,
    DEFAULT_EVENT_SEED,
    LATE_PARTY_ID,
    add_late_party,
    generate_seed_fixture,
)


def test_seeded_counts_capacities_and_unique_ids() -> None:
    fixture = generate_seed_fixture()
    event = fixture.event

    assert event.event_version == 1
    assert len(event.parties) == 110
    assert sum(party.size for party in event.parties) == 390
    assert len(event.hall.tables) == 40
    assert sum(table.capacity for table in event.hall.tables) == 440
    assert sum(table.accessible for table in event.hall.tables) == len(ACCESSIBLE_TABLE_NUMBERS)
    assert sum(party.wheelchair_count for party in event.parties) == 3
    assert len({party.id for party in event.parties}) == 110
    assert len({table.id for table in event.hall.tables}) == 40
    assert len({constraint.id for constraint in event.constraints}) == len(event.constraints)
    assert all(1 <= party.size <= 12 for party in event.parties)
    assert all(party.wheelchair_count <= party.size for party in event.parties)


def test_required_personas_and_constraints_exist() -> None:
    fixture = generate_seed_fixture()
    event = fixture.event
    parties = {party.id: party for party in event.parties}
    constraints = {constraint.id: constraint for constraint in event.constraints}

    dadi = parties["P001"]
    assert dadi.wheelchair_count == 1
    assert dadi.comfort_priority == 5
    assert dadi.draught_sensitive is True
    assert constraints["C002"].kind == ConstraintKind.MIN_COMFORT
    assert constraints["C002"].parties == ["P001"]
    assert constraints["C002"].min_comfort == 60

    separate = constraints["C001"]
    assert separate.kind == ConstraintKind.SEPARATE
    assert separate.parties == ["P002", "P003"]
    assert separate.strength == ConstraintStrength.HARD

    lock = constraints["C004"]
    assert lock.kind == ConstraintKind.LOCK_TABLE
    assert lock.table_id == "T34"

    assert any("elder" in party.tags for party in event.parties)
    assert any("infant" in party.tags for party in event.parties)
    assert any(party.draught_sensitive for party in event.parties)


def test_thermal_comfort_has_distinct_zones_and_scarcity() -> None:
    fixture = generate_seed_fixture()
    tables = fixture.event.hall.tables
    scores = [table.comfort for table in tables]
    warm_tables = [table for table in tables if table.comfort >= 70]
    cold_tables = [table for table in tables if table.comfort < 40]
    accessible_scores = [table.comfort for table in tables if table.accessible]

    assert min(scores) >= 0 and max(scores) <= 100
    assert len(set(scores)) > 8
    assert 4 <= len(warm_tables) <= 20
    assert len(cold_tables) >= 2
    assert max(accessible_scores) >= 60


def test_seed_is_deterministic() -> None:
    first = generate_seed_fixture(DEFAULT_EVENT_SEED)
    second = generate_seed_fixture(DEFAULT_EVENT_SEED)
    assert first.model_dump(mode="json") == second.model_dump(mode="json")
    third = generate_seed_fixture(DEFAULT_EVENT_SEED + 1)
    assert first.model_dump(mode="json") != third.model_dump(mode="json")


def test_snapshot_serialization_is_below_dynamodb_item_limit() -> None:
    fixture = generate_seed_fixture()
    encoded = json.dumps(
        fixture.event.model_dump(mode="json"),
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")
    assert len(encoded) < 400 * 1024
    assert len(encoded) < 100 * 1024


def test_exported_fixture_matches_generator() -> None:
    root = Path(__file__).resolve().parents[2]
    fixture_path = root / "shared" / "fixtures" / "demo_seed.json"
    if not fixture_path.exists():
        pytest.skip("fixture has not been exported yet")
    loaded = json.loads(fixture_path.read_text(encoding="utf-8"))
    assert loaded == generate_seed_fixture().model_dump(mode="json")


def test_late_family_adds_six_guests_without_mutating_initial_snapshot() -> None:
    fixture = generate_seed_fixture()
    original_dump = fixture.event.model_dump(mode="json")
    updated = add_late_party(fixture.event)

    assert fixture.event.model_dump(mode="json") == original_dump
    assert updated.event_version == 2
    assert len(updated.parties) == 111
    assert updated.total_guests == 396
    assert updated.total_seats == 440
    assert updated.parties[-1].id == LATE_PARTY_ID
    assert updated.parties[-1].size == 6
    assert updated.parties[-1].is_late_arrival is True
    assert fixture.late_party.size == 6
    assert fixture.late_party.id not in {party.id for party in fixture.event.parties}

    with pytest.raises(ValueError, match="already exists"):
        add_late_party(updated)


def test_pydantic_rejects_dangling_constraint_references() -> None:
    fixture = generate_seed_fixture()
    bad_constraint = Constraint(
        id="BAD",
        kind=ConstraintKind.SEPARATE,
        parties=["P001", "DOES_NOT_EXIST"],
        strength=ConstraintStrength.HARD,
        label="Invalid reference",
    )
    payload = fixture.event.model_dump()
    payload["constraints"].append(bad_constraint.model_dump())
    with pytest.raises(ValidationError, match="unknown parties"):
        EventSnapshot.model_validate(payload)


@pytest.mark.parametrize(
    ("kind", "kwargs"),
    [
        (
            ConstraintKind.SEPARATE,
            {"parties": ["P001"], "strength": ConstraintStrength.HARD},
        ),
        (
            ConstraintKind.MIN_COMFORT,
            {"parties": ["P001"], "strength": ConstraintStrength.HARD},
        ),
        (
            ConstraintKind.LOCK_TABLE,
            {"parties": ["P001"], "strength": ConstraintStrength.SOFT, "table_id": "T01"},
        ),
        (
            ConstraintKind.PREFER_WARM,
            {"parties": ["P001"], "strength": ConstraintStrength.SOFT, "weight": 0},
        ),
    ],
)
def test_constraint_kind_validation(kind: ConstraintKind, kwargs: dict) -> None:
    with pytest.raises(ValidationError):
        Constraint(id="BAD", kind=kind, label="Invalid", **kwargs)
