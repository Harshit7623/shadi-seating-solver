from __future__ import annotations

import json

import pytest
from pydantic import ValidationError

from backend.api_lambda import handler as api_handler
from backend.api_lambda import service as service_module
from backend.api_lambda.service import SeatingService
from backend.domain.models import (
    Entrance,
    EventMeta,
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
from backend.domain.seed import LATE_PARTY_ID, generate_seed_fixture
from backend.domain.verifier import verify_plan
from backend.solver_lambda.solver import solve_event
from backend.tests.conftest import make_plan


class InMemoryRepository:
    event_id = "default"

    def __init__(self) -> None:
        self.meta: EventMeta | None = None
        self.snapshots: dict[int, EventSnapshot] = {}
        self.jobs: dict[str, object] = {}
        self.plans: dict[int, Plan] = {}

    def get_meta(self) -> EventMeta | None:
        return self.meta.model_copy() if self.meta is not None else None

    def initialize_event(self, snapshot: EventSnapshot) -> None:
        if self.meta is not None:
            from backend.api_lambda.repo import RepoConflict

            raise RepoConflict("initialize_event")
        self.meta = EventMeta(
            event_version=snapshot.event_version,
            active_plan_version=None,
            latest_plan_version=0,
        )
        self.snapshots[snapshot.event_version] = snapshot

    def replace_event(
        self,
        snapshot: EventSnapshot,
        expected_event_version: int,
        clear_active_plan: bool,
    ) -> None:
        from backend.api_lambda.repo import RepoConflict

        if self.meta is None or self.meta.event_version != expected_event_version:
            raise RepoConflict("replace_event")
        self.meta = EventMeta(
            event_version=snapshot.event_version,
            active_plan_version=(
                None if clear_active_plan else self.meta.active_plan_version
            ),
            latest_plan_version=0 if clear_active_plan else self.meta.latest_plan_version,
        )
        self.snapshots[snapshot.event_version] = snapshot

    def get_snapshot(self, event_version: int) -> EventSnapshot | None:
        return self.snapshots.get(event_version)

    def get_plan(self, plan_version: int) -> Plan | None:
        return self.plans.get(plan_version)

    def put_job(self, job) -> None:
        self.jobs[job.job_id] = job

    def get_job(self, job_id: str):
        return self.jobs.get(job_id)


def make_service(monkeypatch: pytest.MonkeyPatch):
    repo = InMemoryRepository()
    service = SeatingService(repo, state_machine_arn="arn:test:stateMachine")
    monkeypatch.setattr(api_handler, "_service", service)
    return repo, service


def call(
    method: str,
    path: str,
    body: dict | None = None,
) -> tuple[int, dict]:
    event: dict = {
        "rawPath": path,
        "requestContext": {"http": {"method": method}},
    }
    if body is not None:
        event["body"] = json.dumps(body)
    response = api_handler.handler(event, None)
    return response["statusCode"], json.loads(response["body"])


def test_late_gupta_family_requires_moves_and_solves_with_cap_twenty(seeded_flow):
    fixture, _, initial_plan, late_event = seeded_flow
    late = late_event.parties[-1]
    assert late.id == LATE_PARTY_ID == "P111"
    assert late.name == "Gupta Late Family"
    assert late.size == 6
    assert late.wheelchair_count == 1
    assert late.comfort_priority == 5
    assert late.draught_sensitive is True
    assert late.is_late_arrival is True
    assert any(
        constraint.parties == [late.id] and constraint.min_comfort == 80
        for constraint in late_event.constraints
    )
    assert fixture.late_party.name == "Gupta Late Family"

    zero = solve_event(
        late_event,
        SolveOptions(time_limit_seconds=5.0, chaos_cap=0, num_search_workers=1),
        previous_plan=initial_plan,
        job_id="late-zero",
    )
    assert zero.solver_status == SolverStatus.INFEASIBLE
    assert zero.error_code == "INFEASIBLE_WITH_CHAOS_CAP"
    assert zero.chaos_cap == 0

    allowed = solve_event(
        late_event,
        SolveOptions(time_limit_seconds=10.0, chaos_cap=20, num_search_workers=1),
        previous_plan=initial_plan,
        job_id="late-twenty",
    )
    assert allowed.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    assert allowed.chaos_cap == 20
    candidate = make_plan(allowed, plan_version=2, status=PlanStatus.CANDIDATE)
    verification = verify_plan(late_event, candidate, initial_plan, chaos_cap=20)
    assert verification.valid, verification.issues
    assert candidate.metrics.moved_existing_guests > 0
    assert candidate.metrics.moved_existing_parties > 0
    assert candidate.metrics.moved_existing_guests <= 20
    assert candidate.metrics.attendee_count == 396


def test_reset_blank_blocks_zero_party_solve_and_custom_families_work(monkeypatch):
    repo, _ = make_service(monkeypatch)

    status, initial = call("GET", "/event")
    assert status == 200
    assert len(initial["event"]["parties"]) == 110
    assert initial["late_party"]["name"] == "Gupta Late Family"

    status, blank = call("POST", "/event/reset", {"mode": "blank"})
    assert status == 200
    assert blank["event"]["parties"] == []
    assert blank["event"]["constraints"] == []
    assert blank["meta"]["event_version"] == 2
    assert blank["active_plan"] is None
    assert blank["candidate_plan"] is None
    assert sum(table["capacity"] for table in blank["event"]["hall"]["tables"]) == 440

    status, error = call("POST", "/solves", {"chaos_cap": 0})
    assert status == 422
    assert error["code"] == "EMPTY_EVENT"
    assert repo.jobs == {}

    status, added = call(
        "POST",
        "/event/parties",
        {
            "name": "  Sharma Family  ",
            "size": 4,
            "wheelchair_count": 1,
            "elderly": True,
            "draught_sensitive": True,
            "infant": False,
        },
    )
    assert status == 200
    first = added["event"]["parties"][0]
    assert first["id"] == "P001"
    assert first["name"] == "Sharma Family"
    assert first["wheelchair_count"] == 1
    assert first["draught_sensitive"] is True
    assert "elder" in first["tags"] and "wheelchair" in first["tags"]

    status, added = call(
        "POST",
        "/event/parties",
        {"name": "Iyer Family", "size": 2, "infant": True},
    )
    assert status == 200
    assert [party["id"] for party in added["event"]["parties"]] == ["P001", "P002"]

    snapshot = repo.get_snapshot(added["meta"]["event_version"])
    assert snapshot is not None
    result = solve_event(
        snapshot,
        SolveOptions(time_limit_seconds=2, num_search_workers=1),
        job_id="blank-custom",
    )
    assert result.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    candidate = make_plan(result, status=PlanStatus.CANDIDATE)
    assert verify_plan(snapshot, candidate).valid

    status, error = call(
        "POST",
        "/event/parties",
        {"name": "Too Many Wheelchairs", "size": 2, "wheelchair_count": 3},
    )
    assert status == 422
    assert error["code"] == "VALIDATION_ERROR"

    status, reset_sample = call("POST", "/event/reset", {"mode": "sample"})
    assert status == 200
    assert len(reset_sample["event"]["parties"]) == 110
    assert reset_sample["event"]["constraints"]
    assert reset_sample["meta"]["event_version"] == added["meta"]["event_version"] + 1

    status, reset_again = call("POST", "/event/reset")
    assert status == 200
    assert len(reset_again["event"]["parties"]) == 110

    status, invalid_mode = call("POST", "/event/reset", {"mode": "unknown"})
    assert status == 422
    assert invalid_mode["code"] == "VALIDATION_ERROR"


def test_import_append_replace_validation_and_capacity(monkeypatch):
    repo, _ = make_service(monkeypatch)
    call("POST", "/event/reset", {"mode": "blank"})

    status, imported = call(
        "POST",
        "/event/parties/import",
        {
            "mode": "replace",
            "parties": [
                {"name": "Rao Family", "size": 3, "wheelchair_count": 1},
                {"name": "Khan Family", "size": 2},
            ],
        },
    )
    assert status == 200
    assert [party["id"] for party in imported["event"]["parties"]] == ["P001", "P002"]
    assert sum(party["size"] for party in imported["event"]["parties"]) == 5
    version_after_replace = imported["meta"]["event_version"]

    status, updated = call(
        "PUT",
        "/event/constraints",
        {
            "constraints": [
                {
                    "id": "C001",
                    "kind": "separate",
                    "parties": ["P001", "P002"],
                    "strength": "hard",
                    "label": "Keep Rao and Khan apart",
                }
            ]
        },
    )
    assert status == 200
    assert len(updated["event"]["constraints"]) == 1

    status, appended = call(
        "POST",
        "/event/parties/import",
        {
            "mode": "append",
            "parties": [{"name": "Bose Family", "size": 4}],
        },
    )
    assert status == 200
    assert [party["id"] for party in appended["event"]["parties"]] == [
        "P001",
        "P002",
        "P003",
    ]
    assert len(appended["event"]["constraints"]) == 1
    assert sum(party["size"] for party in appended["event"]["parties"]) == 9

    status, error = call(
        "POST",
        "/event/parties/import",
        {
            "mode": "append",
            "parties": [
                {"name": "Valid Family", "size": 2},
                {"name": "Bad Size", "size": 0},
            ],
        },
    )
    assert status == 422
    assert error["code"] == "INVALID_IMPORT_ROWS"
    assert error["details"]["rows"][0]["row"] == 2
    assert error["details"]["rows"][0]["errors"][0]["field"] == "size"
    assert repo.get_meta().event_version == appended["meta"]["event_version"]

    many_rows = [
        {"name": f"Family {index}", "size": 12} for index in range(1, 38)
    ]
    status, error = call(
        "POST",
        "/event/parties/import",
        {"mode": "replace", "parties": many_rows},
    )
    assert status == 422
    assert error["code"] == "IMPORT_CAPACITY_EXCEEDED"
    assert error["details"]["capacity"] == 440
    assert error["details"]["total_guests"] == 444

    status, empty = call(
        "POST",
        "/event/parties/import",
        {"mode": "replace", "parties": []},
    )
    assert status == 422
    assert empty["code"] == "EMPTY_IMPORT"

    status, replaced = call(
        "POST",
        "/event/parties/import",
        {
            "mode": "replace",
            "parties": [{"name": "New Family", "size": 2}],
        },
    )
    assert status == 200
    assert [party["name"] for party in replaced["event"]["parties"]] == [
        "New Family"
    ]
    assert replaced["event"]["constraints"] == []
    assert version_after_replace < replaced["meta"]["event_version"]


def test_import_generated_ids_skip_reserved_late_party(monkeypatch):
    repo, _ = make_service(monkeypatch)
    call("POST", "/event/reset", {"mode": "blank"})
    rows = [{"name": f"Family {index:03d}", "size": 1} for index in range(1, 113)]
    status, imported = call(
        "POST", "/event/parties/import", {"mode": "replace", "parties": rows}
    )
    assert status == 200
    ids = [party["id"] for party in imported["event"]["parties"]]
    assert len(ids) == 112
    assert len(set(ids)) == 112
    assert LATE_PARTY_ID not in ids
    assert ids[0] == "P001"
    assert ids[109] == "P110"
    assert ids[110] == "P112"
    assert ids[111] == "P113"
    assert repo.get_snapshot(imported["meta"]["event_version"]).total_guests == 112


def test_delete_party_removes_constraints_and_reports_missing(monkeypatch):
    repo, _ = make_service(monkeypatch)
    call("POST", "/event/reset", {"mode": "blank"})
    call(
        "POST",
        "/event/parties/import",
        {
            "mode": "replace",
            "parties": [
                {"name": "A Family", "size": 2},
                {"name": "B Family", "size": 3},
            ],
        },
    )
    call(
        "PUT",
        "/event/constraints",
        {
            "constraints": [
                {
                    "id": "C001",
                    "kind": "separate",
                    "parties": ["P001", "P002"],
                    "strength": "hard",
                    "label": "Separate A B",
                },
                {
                    "id": "C002",
                    "kind": "prefer_warm",
                    "parties": ["P002"],
                    "strength": "soft",
                    "weight": 5,
                    "label": "B prefers warmth",
                },
            ]
        },
    )
    before = repo.get_meta().event_version
    status, deleted = call("DELETE", "/event/parties/P001")
    assert status == 200
    assert [party["id"] for party in deleted["event"]["parties"]] == ["P002"]
    assert [constraint["id"] for constraint in deleted["event"]["constraints"]] == [
        "C002"
    ]
    assert deleted["meta"]["event_version"] == before + 1

    status, error = call("DELETE", "/event/parties/P999")
    assert status == 404
    assert error["code"] == "PARTY_NOT_FOUND"

    status, deleted = call("DELETE", "/event/parties/P002")
    assert status == 200
    assert deleted["event"]["parties"] == []
    assert deleted["event"]["constraints"] == []
    assert sum(party["size"] for party in deleted["event"]["parties"]) == 0


def test_mutations_hide_open_candidate_as_stale(monkeypatch):
    repo, _ = make_service(monkeypatch)
    fixture = generate_seed_fixture()
    repo.initialize_event(fixture.event)
    result = solve_event(
        fixture.event,
        SolveOptions(time_limit_seconds=5, num_search_workers=1),
        job_id="candidate",
    )
    assert result.assignments is not None and result.metrics is not None
    plan = Plan(
        plan_version=1,
        event_version=1,
        base_plan_version=None,
        assignments=result.assignments,
        status=PlanStatus.CANDIDATE,
        solver_status=result.solver_status,
        objective_value=result.objective_value,
        metrics=result.metrics,
    )
    repo.plans[1] = plan
    repo.meta = EventMeta(
        event_version=1, active_plan_version=None, latest_plan_version=1
    )

    status, before = call("GET", "/event")
    assert status == 200
    assert before["candidate_plan"]["plan_version"] == 1

    status, after = call(
        "POST",
        "/event/parties",
        {"name": "Late Add", "size": 2},
    )
    assert status == 200
    assert after["candidate_plan"] is None
    assert after["event"]["event_version"] == 2


def test_solve_endpoint_preserves_falsy_zero_chaos_cap(monkeypatch):
    repo, _ = make_service(monkeypatch)
    executions: list[dict] = []

    class FakeStepFunctions:
        def start_execution(self, **kwargs):
            executions.append(kwargs)
            return {"executionArn": "arn:test:execution"}

    monkeypatch.setattr(
        service_module.boto3,
        "client",
        lambda service_name: FakeStepFunctions(),
    )
    status, response = call("POST", "/solves", {"chaos_cap": 0})
    assert status == 202
    job = repo.jobs[response["jobId"]]
    assert job.chaos_cap == 0
    workflow_input = json.loads(executions[0]["input"])
    assert workflow_input["chaosCap"] == 0


@pytest.mark.parametrize("party_count", [1, 2, 3, 4, 5])
def test_solver_and_verifier_are_safe_for_small_zero_wheelchair_events(party_count):
    tables = [
        Table(
            id=f"T{index:02d}",
            label=f"Table {index}",
            x=100.0 + index * 100,
            y=100.0,
            capacity=8,
            comfort=40 + index * 7,
        )
        for index in range(1, party_count + 2)
    ]
    parties = [
        Party(
            id=f"P{index:03d}",
            name=f"Family {index}",
            size=2 + (index % 3),
            wheelchair_count=0,
            comfort_priority=2 + (index % 3),
        )
        for index in range(1, party_count + 1)
    ]
    small_event = EventSnapshot(
        event_version=1,
        event_seed=7,
        title="Small Wedding",
        hall=Hall(
            width=1000,
            height=700,
            tables=tables,
            heaters=[Heater(id="H1", label="Heater", x=100, y=100, power=50)],
            entrances=[Entrance(id="E1", label="Door", x=900, y=600, draught_power=50)],
        ),
        parties=parties,
        constraints=[],
    )
    result = solve_event(
        small_event,
        SolveOptions(time_limit_seconds=2, num_search_workers=1),
        job_id=f"small-{party_count}",
    )
    assert result.solver_status in (SolverStatus.OPTIMAL, SolverStatus.FEASIBLE)
    assert result.assignments is not None
    assert set(result.assignments) == {party.id for party in parties}
    candidate = make_plan(result, status=PlanStatus.CANDIDATE)
    assert verify_plan(small_event, candidate).valid
    assert candidate.metrics.attendee_count == sum(party.size for party in parties)
    assert candidate.metrics.seated_guest_count == candidate.metrics.attendee_count


def test_blank_snapshot_model_allows_zero_parties_and_rejects_bad_inputs():
    fixture = generate_seed_fixture()
    payload = fixture.event.model_dump()
    payload["parties"] = []
    payload["constraints"] = []
    blank = EventSnapshot.model_validate(payload)
    assert blank.parties == []
    assert blank.total_guests == 0

    from backend.domain.models import CustomPartyRequest

    with pytest.raises(ValidationError):
        CustomPartyRequest(name="   ", size=2)
    with pytest.raises(ValidationError):
        CustomPartyRequest(name="Too Big", size=13)
    with pytest.raises(ValidationError):
        CustomPartyRequest(name="Bad Wheelchair", size=1, wheelchair_count=2)
    with pytest.raises(ValidationError):
        CustomPartyRequest(name="Extra", size=2, unknown_field=True)


def test_add_late_party_avoids_custom_c007_id_collision():
    from backend.domain.models import Constraint, ConstraintKind, ConstraintStrength
    from backend.domain.seed import add_late_party

    fixture = generate_seed_fixture()
    event = fixture.event.model_copy(deep=True)
    event.constraints.append(
        Constraint(
            id="C007",
            kind=ConstraintKind.SEPARATE,
            parties=["P001", "P004"],
            strength=ConstraintStrength.HARD,
            label="Custom user rule",
        )
    )

    updated = add_late_party(event)
    p111_rules = [
        constraint
        for constraint in updated.constraints
        if constraint.kind == ConstraintKind.MIN_COMFORT
        and LATE_PARTY_ID in constraint.parties
    ]
    assert len(p111_rules) == 1
    assert p111_rules[0].id == "C008"
    assert p111_rules[0].min_comfort == 80
    assert any(
        constraint.id == "C007" and constraint.label == "Custom user rule"
        for constraint in updated.constraints
    )


def test_capacity_wheelchair_and_blank_late_rsvp_guards(monkeypatch):
    repo, _ = make_service(monkeypatch)
    call("POST", "/event/reset", {"mode": "blank"})

    status, err = call("POST", "/late-rsvp")
    assert status == 422
    assert err["code"] == "EMPTY_EVENT"

    full_rows = [{"name": f"Family {index}", "size": 11} for index in range(40)]
    status, _ = call("POST", "/event/parties/import", {"mode": "replace", "parties": full_rows})
    assert status == 200

    status, err = call("POST", "/event/parties", {"name": "Overflow", "size": 1})
    assert status == 422
    assert err["code"] == "CAPACITY_EXCEEDED"

    status, err = call("POST", "/late-rsvp")
    assert status == 422
    assert err["code"] == "CAPACITY_EXCEEDED"

    wc_rows = [
        {"name": f"WC {index}", "size": 2, "wheelchair_count": 2}
        for index in range(9)
    ]
    status, err = call("POST", "/event/parties/import", {"mode": "replace", "parties": wc_rows})
    assert status == 422
    assert err["code"] == "IMPORT_WHEELCHAIR_CAPACITY_EXCEEDED"

    wc_exact = [
        {"name": f"WC {index}", "size": 2, "wheelchair_count": 2}
        for index in range(8)
    ]
    status, _ = call("POST", "/event/parties/import", {"mode": "replace", "parties": wc_exact})
    assert status == 200

    status, err = call(
        "POST",
        "/event/parties",
        {"name": "WC Overflow", "size": 2, "wheelchair_count": 1},
    )
    assert status == 422
    assert err["code"] == "WHEELCHAIR_CAPACITY_EXCEEDED"


def test_add_late_rsvp_retries_on_repo_conflict(monkeypatch):
    repo, _ = make_service(monkeypatch)
    call("GET", "/event")
    original_replace = repo.replace_event
    attempts = {"count": 0}

    def flaky_replace(*args, **kwargs):
        from backend.api_lambda.repo import RepoConflict

        attempts["count"] += 1
        if attempts["count"] == 1:
            raise RepoConflict("replace_event")
        return original_replace(*args, **kwargs)

    monkeypatch.setattr(repo, "replace_event", flaky_replace)
    status, body = call("POST", "/late-rsvp")
    assert status == 200
    assert attempts["count"] == 2
    assert any(party["id"] == LATE_PARTY_ID for party in body["event"]["parties"])


def test_strict_int_rejects_booleans_and_soft_separate_requires_positive_weight():
    from backend.domain.models import (
        Constraint,
        ConstraintKind,
        ConstraintStrength,
        CustomPartyRequest,
        SolveRequest,
    )

    with pytest.raises(ValidationError):
        SolveRequest.model_validate({"chaos_cap": True})
    with pytest.raises(ValidationError):
        SolveRequest.model_validate({"chaos_cap": False})
    with pytest.raises(ValidationError):
        CustomPartyRequest.model_validate({"name": "Bool Size", "size": True})
    with pytest.raises(ValidationError):
        Constraint(
            id="CS0",
            kind=ConstraintKind.SEPARATE,
            parties=["P001", "P002"],
            strength=ConstraintStrength.SOFT,
            weight=0,
            label="Zero soft weight",
        )
