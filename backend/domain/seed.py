from __future__ import annotations

import math
import random

from backend.domain.models import (
    Constraint,
    ConstraintKind,
    ConstraintStrength,
    Entrance,
    EventSnapshot,
    Hall,
    Heater,
    Party,
    SeedFixture,
    Table,
)

DEFAULT_EVENT_SEED = 42
DEFAULT_EVENT_VERSION = 1
INITIAL_GUEST_COUNT = 390
PARTY_COUNT = 110
TABLE_COUNT = 40
TOTAL_SEATS = 440
LATE_PARTY_ID = "P111"

SURNAMES = [
    "Agarwal",
    "Bansal",
    "Chopra",
    "Desai",
    "Dubey",
    "Gandhi",
    "Gupta",
    "Jain",
    "Kapoor",
    "Khanna",
    "Kulkarni",
    "Malhotra",
    "Mehra",
    "Mishra",
    "Nair",
    "Patel",
    "Pillai",
    "Rao",
    "Reddy",
    "Saxena",
    "Shah",
    "Sinha",
    "Sood",
    "Tiwari",
    "Trivedi",
    "Verma",
    "Yadav",
]

ACCESSIBLE_TABLE_NUMBERS = {2, 7, 12, 17, 22, 28, 34, 39}
LOCKED_TABLE_ID = "T34"


def compute_comfort(
    x: float,
    y: float,
    heaters: list[Heater],
    entrances: list[Entrance],
) -> int:
    comfort = 50.0
    for heater in heaters:
        distance_sq = (x - heater.x) ** 2 + (y - heater.y) ** 2
        comfort += heater.power * 4000.0 / (distance_sq + 1600.0)
    for entrance in entrances:
        distance_sq = (x - entrance.x) ** 2 + (y - entrance.y) ** 2
        comfort -= entrance.draught_power * 4000.0 / (distance_sq + 1600.0)
    return max(0, min(100, round(comfort)))


def _build_hall() -> Hall:
    heaters = [
        Heater(id="H01", label="Heater North-West", x=300, y=215, power=100),
        Heater(id="H02", label="Heater North-East", x=900, y=250, power=95),
    ]
    entrances = [
        Entrance(id="E01", label="Open Lawn Entrance", x=600, y=805, draught_power=125)
    ]

    tables: list[Table] = []
    for table_number in range(1, TABLE_COUNT + 1):
        row = (table_number - 1) // 8
        col = (table_number - 1) % 8
        x = 135.0 + col * 135.0
        y = 140.0 + row * 135.0
        accessible = table_number in ACCESSIBLE_TABLE_NUMBERS
        tables.append(
            Table(
                id=f"T{table_number:02d}",
                label=f"Table {table_number}",
                x=x,
                y=y,
                capacity=10 if table_number <= 20 else 12,
                accessible=accessible,
                wheelchair_capacity=2 if accessible else 0,
                comfort=compute_comfort(x, y, heaters, entrances),
            )
        )

    return Hall(
        width=1200,
        height=840,
        tables=tables,
        heaters=heaters,
        entrances=entrances,
    )


def _fixed_parties() -> list[Party]:
    return [
        Party(
            id="P001",
            name="Dadi Gupta & Family",
            size=4,
            wheelchair_count=1,
            comfort_priority=5,
            draught_sensitive=True,
            side="bride",
            tags=["elder", "wheelchair", "draught-sensitive"],
        ),
        Party(
            id="P002",
            name="Verma Uncle Ji",
            size=1,
            comfort_priority=4,
            side="bride",
            tags=["uncle"],
        ),
        Party(
            id="P003",
            name="Sharma Uncle Ji",
            size=1,
            comfort_priority=4,
            side="groom",
            tags=["uncle"],
        ),
        Party(
            id="P004",
            name="Nani & Nana Iyer",
            size=2,
            comfort_priority=5,
            draught_sensitive=True,
            side="bride",
            tags=["elder", "draught-sensitive"],
        ),
        Party(
            id="P005",
            name="Iyer Infant Family",
            size=4,
            comfort_priority=5,
            side="bride",
            tags=["infant"],
        ),
        Party(
            id="P006",
            name="Khan Wheelchair Family",
            size=3,
            wheelchair_count=1,
            comfort_priority=4,
            side="groom",
            tags=["wheelchair"],
        ),
        Party(
            id="P007",
            name="Joshi Family with Wheelchair",
            size=2,
            wheelchair_count=1,
            comfort_priority=4,
            draught_sensitive=True,
            side="groom",
            tags=["wheelchair", "draught-sensitive"],
        ),
        Party(
            id="P008",
            name="Bride's College Friends",
            size=6,
            comfort_priority=2,
            side="bride",
            tags=["friends"],
        ),
        Party(
            id="P009",
            name="Groom's College Friends",
            size=6,
            comfort_priority=2,
            side="groom",
            tags=["friends"],
        ),
        Party(
            id="P010",
            name="Mehta Grandparents",
            size=2,
            comfort_priority=5,
            draught_sensitive=True,
            side="groom",
            tags=["elder", "draught-sensitive"],
        ),
        Party(
            id="P011",
            name="Rao Family with Twins",
            size=5,
            comfort_priority=5,
            side="bride",
            tags=["infant"],
        ),
    ]


def _generated_party_sizes(rng: random.Random, party_count: int, guest_total: int) -> list[int]:
    sizes: list[int] = []
    remaining = guest_total
    for index in range(party_count):
        later_count = party_count - index - 1
        minimum = max(1, remaining - later_count * 6)
        maximum = min(6, remaining - later_count)
        size = rng.randint(minimum, maximum)
        sizes.append(size)
        remaining -= size
    return sizes


def _generate_parties(rng: random.Random) -> tuple[list[Party], int]:
    fixed = _fixed_parties()
    target_remaining_count = PARTY_COUNT - len(fixed)
    target_remaining_guests = INITIAL_GUEST_COUNT - sum(party.size for party in fixed)
    sizes = _generated_party_sizes(rng, target_remaining_count, target_remaining_guests)

    surname_counts: dict[str, int] = {}
    parties = list(fixed)

    for index, size in enumerate(sizes, start=len(fixed) + 1):
        surname = SURNAMES[(index * 7 + rng.randrange(len(SURNAMES))) % len(SURNAMES)]
        surname_counts[surname] = surname_counts.get(surname, 0) + 1
        occurrence = surname_counts[surname]
        name = f"{surname} Family" if occurrence == 1 else f"{surname} Family {occurrence}"

        elder_roll = rng.random()
        infant_roll = rng.random()
        draught_roll = rng.random()
        tags: list[str] = []
        priority = rng.choice([2, 3, 3, 4])
        draught_sensitive = False

        if elder_roll < 0.12:
            tags.append("elder")
            priority = 5
            draught_sensitive = True
        if infant_roll < 0.05:
            tags.append("infant")
            priority = 5
        if draught_roll < 0.14:
            draught_sensitive = True
            priority = max(priority, 4)
            if "draught-sensitive" not in tags:
                tags.append("draught-sensitive")
        tags.append("family")

        parties.append(
            Party(
                id=f"P{index:03d}",
                name=name,
                size=size,
                comfort_priority=priority,
                draught_sensitive=draught_sensitive,
                side=rng.choice(["bride", "groom"]),
                tags=tags,
            )
        )

    return parties, sizes[0] if sizes else 1


def late_party() -> Party:
    return Party(
        id=LATE_PARTY_ID,
        name="Gupta Late Family",
        size=6,
        wheelchair_count=1,
        comfort_priority=5,
        draught_sensitive=True,
        side="bride",
        tags=["late-arrival", "family", "elder", "wheelchair", "draught-sensitive"],
        is_late_arrival=True,
    )


def late_party_constraint(
    party: Party | None = None,
    constraint_id: str = "C007",
) -> Constraint:
    late = party or late_party()
    return Constraint(
        id=constraint_id,
        kind=ConstraintKind.MIN_COMFORT,
        parties=[late.id],
        strength=ConstraintStrength.HARD,
        min_comfort=80,
        label=f"Keep {late.name} warm and accessible",
    )


def _next_late_constraint_id(existing_ids: set[str]) -> str:
    if "C007" not in existing_ids:
        return "C007"
    highest = 7
    for constraint_id in existing_ids:
        if constraint_id.startswith("C") and constraint_id[1:].isdigit():
            highest = max(highest, int(constraint_id[1:]))
    candidate_num = highest + 1
    while f"C{candidate_num:03d}" in existing_ids:
        candidate_num += 1
    return f"C{candidate_num:03d}"


def generate_seed_fixture(seed: int = DEFAULT_EVENT_SEED) -> SeedFixture:
    rng = random.Random(seed)
    hall = _build_hall()
    parties, _ = _generate_parties(rng)
    constraints = [
        Constraint(
            id="C001",
            kind=ConstraintKind.SEPARATE,
            parties=["P002", "P003"],
            strength=ConstraintStrength.HARD,
            label="Keep Verma and Sharma uncles apart",
        ),
        Constraint(
            id="C002",
            kind=ConstraintKind.MIN_COMFORT,
            parties=["P001"],
            strength=ConstraintStrength.HARD,
            min_comfort=60,
            label="Keep Dadi Gupta away from the draught",
        ),
        Constraint(
            id="C003",
            kind=ConstraintKind.MIN_COMFORT,
            parties=["P004"],
            strength=ConstraintStrength.HARD,
            min_comfort=55,
            label="Keep Nani and Nana Iyer comfortable",
        ),
        Constraint(
            id="C004",
            kind=ConstraintKind.LOCK_TABLE,
            parties=["P005"],
            strength=ConstraintStrength.HARD,
            table_id=LOCKED_TABLE_ID,
            label="Keep the Iyer infant family at Table 34",
        ),
        Constraint(
            id="C005",
            kind=ConstraintKind.MIN_COMFORT,
            parties=["P007"],
            strength=ConstraintStrength.HARD,
            min_comfort=45,
            label="Keep the Joshi wheelchair party out of the coldest zone",
        ),
        Constraint(
            id="C006",
            kind=ConstraintKind.PREFER_WARM,
            parties=["P006", "P007"],
            strength=ConstraintStrength.SOFT,
            weight=15,
            label="Prefer warmer tables for wheelchair parties",
        ),
    ]
    event = EventSnapshot(
        event_id="default",
        event_version=DEFAULT_EVENT_VERSION,
        event_seed=seed,
        title="Winter Shaadi — Sharma & Verma",
        hall=hall,
        parties=parties,
        constraints=constraints,
    )
    return SeedFixture(seed=seed, event=event, late_party=late_party())


def add_late_party(
    event: EventSnapshot,
    party: Party | None = None,
) -> EventSnapshot:
    late = party or late_party()
    if any(existing.id == late.id for existing in event.parties):
        raise ValueError(f"party {late.id} already exists")
    updated = event.model_copy(deep=True)
    updated.event_version += 1
    updated.parties.append(late.model_copy(update={"is_late_arrival": True}))
    if not any(
        constraint.kind == ConstraintKind.MIN_COMFORT and late.id in constraint.parties
        for constraint in updated.constraints
    ):
        existing_ids = {constraint.id for constraint in updated.constraints}
        updated.constraints.append(
            late_party_constraint(late, constraint_id=_next_late_constraint_id(existing_ids))
        )
    return EventSnapshot.model_validate(updated.model_dump())
