import json
from pathlib import Path
from types import SimpleNamespace

from backend.api_lambda.repo import SeatingRepository
from backend.api_lambda.service import SeatingService
from backend.domain.models import (
    JobStatus,
    Plan,
    PlanMetrics,
    PlanStatus,
    SolveJob,
    SolverStatus,
    utc_now,
)
from backend.domain.seed import generate_seed_fixture


class RecordingTransactionClient:
    def __init__(self) -> None:
        self.calls: list[dict] = []

    def transact_write_items(self, **kwargs):
        self.calls.append(kwargs)


class TwoPageTable:
    def __init__(self) -> None:
        self.calls: list[dict] = []

    def query(self, **kwargs):
        self.calls.append(kwargs)
        if "ExclusiveStartKey" not in kwargs:
            return {
                "Items": [{"SK": "PLAN#1"}],
                "LastEvaluatedKey": {"PK": "EVENT#default", "SK": "PLAN#1"},
            }
        return {"Items": [{"SK": "PLAN#2"}]}


def bare_repository() -> SeatingRepository:
    repo = object.__new__(SeatingRepository)
    repo.table_name = "test-table"
    repo.event_id = "default"
    repo.pk = "EVENT#default"
    return repo


def test_transactions_use_native_python_values_not_double_serialized_items():
    repo = bare_repository()
    repo.client = RecordingTransactionClient()

    repo.initialize_event(generate_seed_fixture().event)

    transaction = repo.client.calls[0]["TransactItems"]
    for operation in transaction:
        item = operation["Put"]["Item"]
        assert item["PK"] == "EVENT#default"
        assert isinstance(item["event_version"], int)
        assert item["payload" if "payload" in item else "item_type"]


def test_query_all_follows_last_evaluated_key_until_exhausted():
    repo = bare_repository()
    repo.table = TwoPageTable()

    items = list(repo._query_all("PLAN#"))

    assert [item["SK"] for item in items] == ["PLAN#1", "PLAN#2"]
    assert len(repo.table.calls) == 2
    assert repo.table.calls[1]["ExclusiveStartKey"] == {
        "PK": "EVENT#default",
        "SK": "PLAN#1",
    }


def test_verify_and_persist_idempotent_retry_preserves_solve_ms():
    now = utc_now()
    job = SolveJob(
        job_id="job-1",
        event_version=2,
        base_plan_version=None,
        chaos_cap=None,
        request_id="request-1",
        status=JobStatus.SUCCEEDED,
        plan_version=3,
        solve_ms=1234,
        created_at=now,
        updated_at=now,
    )
    repo = SimpleNamespace(event_id="default", get_job=lambda job_id: job)
    service = SeatingService(repo, state_machine_arn="arn:test")

    result = service.verify_and_persist(
        {
            "eventId": "default",
            "eventVersion": 2,
            "jobId": "job-1",
            "basePlanVersion": None,
            "chaosCap": None,
            "requestId": "request-1",
        }
    )

    assert result["persisted"] is True
    assert result["stale"] is False
    assert result["planVersion"] == 3
    assert result["solveMs"] == 1234


def test_workflow_failure_and_stale_routes_have_required_inputs():
    states = json.loads(Path("infra/state_machine.asl.json").read_text())["States"]

    assert states["RouteBySolverStatus"]["Default"] == "UnexpectedSolverStatus"
    assert states["UnexpectedSolverStatus"]["ResultPath"] == "$.errorInfo"
    assert states["UnexpectedSolverStatus"]["Next"] == "MarkFailed"
    assert states["VerifyAndPersist"]["Next"] == "RouteByPersistResult"
    assert states["RouteByPersistResult"]["Default"] == "FinishStale"
    assert states["FinishStale"]["Type"] == "Succeed"
    assert states["MarkSucceeded"]["Parameters"]["solveMs.$"] == "$.solveMs"
    for terminal_state in ("MarkInfeasible", "MarkTimedOut", "MarkFailed"):
        assert states[terminal_state]["Retry"], f"{terminal_state} missing Retry policy"


def test_create_plan_persists_solve_ms_and_job_from_item_overlays_it():
    repo = bare_repository()
    repo.client = RecordingTransactionClient()
    now = utc_now()
    job = SolveJob(
        job_id="job-ms",
        event_version=1,
        base_plan_version=None,
        chaos_cap=None,
        request_id="request-ms",
        status=JobStatus.RUNNING,
        created_at=now,
        updated_at=now,
    )
    plan = Plan(
        plan_version=1,
        event_version=1,
        base_plan_version=None,
        assignments={"A": "T1"},
        status=PlanStatus.ACTIVE,
        solver_status=SolverStatus.OPTIMAL,
        objective_value=100,
        metrics=PlanMetrics(
            attendee_count=1,
            seated_guest_count=1,
            average_comfort=80,
            priority_weighted_comfort=80,
            minimum_party_comfort=80,
        ),
    )
    repo.create_plan(
        plan,
        expected_event_version=1,
        expected_latest_plan_version=0,
        initial_activation=True,
        job_id=job.job_id,
        solve_ms=432,
    )

    job_update = repo.client.calls[0]["TransactItems"][2]["Update"]
    assert "solve_ms = :solve_ms" in job_update["UpdateExpression"]
    assert job_update["ExpressionAttributeValues"][":solve_ms"] == 432

    item = {
        "status": JobStatus.RUNNING.value,
        "plan_version": 1,
        "solve_ms": 432,
        "payload": job.model_dump_json(),
    }
    loaded = repo._job_from_item(item)
    assert loaded.plan_version == 1
    assert loaded.solve_ms == 432


def test_new_job_item_omits_unset_plan_version_and_create_plan_guards_job():
    repo = bare_repository()
    repo.client = RecordingTransactionClient()
    now = utc_now()
    job = SolveJob(
        job_id="job-guard",
        event_version=1,
        base_plan_version=None,
        chaos_cap=None,
        request_id="request-guard",
        status=JobStatus.RUNNING,
        created_at=now,
        updated_at=now,
    )

    assert "plan_version" not in repo._job_item(job)

    plan = Plan(
        plan_version=1,
        event_version=1,
        base_plan_version=None,
        assignments={"A": "T1"},
        status=PlanStatus.ACTIVE,
        solver_status=SolverStatus.OPTIMAL,
        objective_value=100,
        metrics=PlanMetrics(
            attendee_count=1,
            seated_guest_count=1,
            average_comfort=80,
            priority_weighted_comfort=80,
            minimum_party_comfort=80,
        ),
    )
    repo.create_plan(
        plan,
        expected_event_version=1,
        expected_latest_plan_version=0,
        initial_activation=True,
        job_id=job.job_id,
    )

    job_update = repo.client.calls[0]["TransactItems"][2]["Update"]
    assert "attribute_not_exists(plan_version)" in job_update["ConditionExpression"]


def test_list_jobs_overlays_top_level_status_and_plan_version():
    repo = bare_repository()
    now = utc_now()
    job = SolveJob(
        job_id="job-list",
        event_version=1,
        base_plan_version=None,
        chaos_cap=None,
        request_id="request-list",
        status=JobStatus.RUNNING,
        created_at=now,
        updated_at=now,
    )
    item = {
        "status": JobStatus.SUCCEEDED.value,
        "plan_version": 4,
        "payload": job.model_dump_json(),
    }
    repo._query_all = lambda prefix: iter([item])

    listed = repo.list_jobs()

    assert len(listed) == 1
    assert listed[0].status == JobStatus.SUCCEEDED
    assert listed[0].plan_version == 4


def test_template_has_single_log_group_suffix_and_narrow_iam():
    template = Path("template.yaml").read_text()

    assert '"Resource": "${WorkflowLogGroup.Arn}"' in template
    assert "${WorkflowLogGroup.Arn}:*" not in template
    assert "logs:*" not in template
    assert "dynamodb:Scan" not in template
    assert "dynamodb:DescribeTable" not in template
    assert "dynamodb:BatchWriteItem" not in template
    assert template.count("dynamodb:UpdateItem") == 1
