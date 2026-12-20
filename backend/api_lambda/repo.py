from __future__ import annotations

import json
import os
from collections.abc import Iterator
from typing import Any

import boto3
from botocore.exceptions import ClientError

from backend.domain.models import (
    EventMeta,
    EventSnapshot,
    JobStatus,
    Plan,
    PlanStatus,
    SolveJob,
    SolverResult,
)

EVENT_ID = "default"
META_PK = f"EVENT#{EVENT_ID}"
META_SK = "META"


class RepositoryError(Exception):
    pass


class RepoConflict(RepositoryError):
    def __init__(self, operation: str, reasons: list[str] | None = None) -> None:
        self.operation = operation
        self.reasons = reasons or []
        super().__init__(f"{operation} conflicted with current DynamoDB state: {self.reasons}")


class RepoNotFound(RepositoryError):
    pass


def _int(value: Any) -> int:
    return int(value)


def _cancellation_reasons(error: ClientError) -> list[str]:
    response = error.response
    if response.get("Error", {}).get("Code") == "TransactionCanceledException":
        reasons = response.get("CancellationReasons", [])
        return [
            str(reason.get("Code", "Unknown"))
            for reason in reasons
            if reason.get("Code", "None") != "None"
        ]
    return [str(response.get("Error", {}).get("Code", "Unknown"))]


class SeatingRepository:
    def __init__(self, table_name: str | None = None, event_id: str = EVENT_ID) -> None:
        resolved_name = table_name or os.environ.get("TABLE_NAME")
        if not resolved_name:
            raise RepositoryError("TABLE_NAME is not configured")
        self.table_name = resolved_name
        self.event_id = event_id
        self.pk = f"EVENT#{event_id}"
        resource = boto3.resource("dynamodb")
        self.table = resource.Table(resolved_name)
        self.client = self.table.meta.client

    def _key(self, sk: str) -> dict[str, str]:
        return {"PK": self.pk, "SK": sk}

    def _transact(self, operation: str, items: list[dict[str, Any]]) -> None:
        try:
            self.client.transact_write_items(TransactItems=items)
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") in {
                "TransactionCanceledException",
                "ConditionalCheckFailedException",
            }:
                raise RepoConflict(operation, _cancellation_reasons(error)) from error
            raise

    def _get(self, sk: str) -> dict[str, Any] | None:
        response = self.table.get_item(Key=self._key(sk), ConsistentRead=True)
        return response.get("Item")

    def get_meta(self) -> EventMeta | None:
        item = self._get(META_SK)
        if item is None:
            return None
        active = item.get("active_plan_version")
        return EventMeta(
            event_version=_int(item["event_version"]),
            active_plan_version=_int(active) if active is not None else None,
            latest_plan_version=_int(item.get("latest_plan_version", 0)),
        )

    def initialize_event(self, snapshot: EventSnapshot) -> None:
        meta_item = {
            "PK": self.pk,
            "SK": META_SK,
            "item_type": "META",
            "event_version": snapshot.event_version,
            "latest_plan_version": 0,
        }
        snapshot_item = self._snapshot_item(snapshot)
        self._transact(
            "initialize_event",
            [
                {
                    "Put": {
                        "TableName": self.table_name,
                        "Item": meta_item,
                        "ConditionExpression": "attribute_not_exists(PK)",
                    }
                },
                {
                    "Put": {
                        "TableName": self.table_name,
                        "Item": snapshot_item,
                        "ConditionExpression": "attribute_not_exists(PK)",
                    }
                },
            ],
        )

    def replace_event(
        self,
        snapshot: EventSnapshot,
        expected_event_version: int,
        clear_active_plan: bool,
    ) -> None:
        meta_update: dict[str, Any] = {
            "TableName": self.table_name,
            "Key": self._key(META_SK),
            "UpdateExpression": "SET event_version = :next",
            "ConditionExpression": "event_version = :expected",
            "ExpressionAttributeValues": {
                ":next": snapshot.event_version,
                ":expected": expected_event_version,
            },
        }
        if clear_active_plan:
            meta_update["UpdateExpression"] = (
                "SET event_version = :next REMOVE active_plan_version"
            )
        self._transact(
            "replace_event",
            [
                {
                    "Put": {
                        "TableName": self.table_name,
                        "Item": self._snapshot_item(snapshot),
                        "ConditionExpression": "attribute_not_exists(PK)",
                    }
                },
                {"Update": meta_update},
            ],
        )

    def _snapshot_item(self, snapshot: EventSnapshot) -> dict[str, Any]:
        return {
            "PK": self.pk,
            "SK": f"SNAPSHOT#v{snapshot.event_version}",
            "item_type": "SNAPSHOT",
            "event_version": snapshot.event_version,
            "payload": snapshot.model_dump_json(),
        }

    def get_snapshot(self, event_version: int) -> EventSnapshot | None:
        item = self._get(f"SNAPSHOT#v{event_version}")
        if item is None:
            return None
        return EventSnapshot.model_validate_json(item["payload"])

    def _plan_item(self, plan: Plan) -> dict[str, Any]:
        return {
            "PK": self.pk,
            "SK": f"PLAN#{plan.plan_version}",
            "item_type": "PLAN",
            "plan_version": plan.plan_version,
            "event_version": plan.event_version,
            "base_plan_version": plan.base_plan_version,
            "status": plan.status.value,
            "payload": plan.model_dump_json(),
        }

    def get_plan(self, plan_version: int) -> Plan | None:
        item = self._get(f"PLAN#{plan_version}")
        if item is None:
            return None
        plan = Plan.model_validate_json(item["payload"])
        return plan.model_copy(update={"status": PlanStatus(item["status"])})

    def create_plan(
        self,
        plan: Plan,
        expected_event_version: int,
        expected_latest_plan_version: int,
        initial_activation: bool,
        job_id: str | None = None,
        solve_ms: int | None = None,
    ) -> None:
        if plan.plan_version != expected_latest_plan_version + 1:
            raise RepositoryError("plan_version must be the next monotonic version")
        if initial_activation:
            if plan.base_plan_version is not None or plan.status != PlanStatus.ACTIVE:
                raise RepositoryError("initial activation requires an ACTIVE base-less plan")
            update_expression = (
                "SET latest_plan_version = :next, active_plan_version = :next"
            )
            condition_expression = (
                "event_version = :event_version "
                "AND latest_plan_version = :latest AND attribute_not_exists(active_plan_version)"
            )
            values: dict[str, Any] = {
                ":next": plan.plan_version,
                ":event_version": expected_event_version,
                ":latest": expected_latest_plan_version,
            }
        else:
            if plan.base_plan_version is None or plan.status != PlanStatus.CANDIDATE:
                raise RepositoryError("candidate persistence requires a base plan and CANDIDATE status")
            update_expression = "SET latest_plan_version = :next"
            condition_expression = (
                "event_version = :event_version AND latest_plan_version = :latest "
                "AND active_plan_version = :base"
            )
            values = {
                ":next": plan.plan_version,
                ":event_version": expected_event_version,
                ":latest": expected_latest_plan_version,
                ":base": plan.base_plan_version,
            }
        plan_item = self._plan_item(plan)
        plan_item["status"] = plan.status.value
        transaction_items: list[dict[str, Any]] = [
            {
                "Put": {
                    "TableName": self.table_name,
                    "Item": plan_item,
                    "ConditionExpression": "attribute_not_exists(PK)",
                }
            },
            {
                "Update": {
                    "TableName": self.table_name,
                    "Key": self._key(META_SK),
                    "UpdateExpression": update_expression,
                    "ConditionExpression": condition_expression,
                    "ExpressionAttributeValues": values,
                }
            },
        ]
        if job_id is not None:
            job_values: dict[str, Any] = {
                ":plan_version": plan.plan_version,
                ":running": JobStatus.RUNNING.value,
                ":event_version": expected_event_version,
            }
            job_update_expr = "SET plan_version = :plan_version"
            if solve_ms is not None:
                job_update_expr += ", solve_ms = :solve_ms"
                job_values[":solve_ms"] = solve_ms
            transaction_items.append(
                {
                    "Update": {
                        "TableName": self.table_name,
                        "Key": self._key(f"JOB#{job_id}"),
                        "UpdateExpression": job_update_expr,
                        "ConditionExpression": (
                            "#status = :running AND event_version = :event_version "
                            "AND attribute_not_exists(plan_version)"
                        ),
                        "ExpressionAttributeNames": {"#status": "status"},
                        "ExpressionAttributeValues": job_values,
                    }
                }
            )
        self._transact("create_plan", transaction_items)

    def set_plan_status(
        self,
        plan_version: int,
        new_status: PlanStatus,
        expected_event_version: int,
        expected_base_plan_version: int,
        update_active_plan: bool,
    ) -> None:
        plan_key = self._key(f"PLAN#{plan_version}")
        plan_update = {
            "TableName": self.table_name,
            "Key": plan_key,
            "UpdateExpression": "SET #status = :new_status",
            "ConditionExpression": (
                "#status = :candidate AND event_version = :event_version "
                "AND base_plan_version = :base"
            ),
            "ExpressionAttributeNames": {"#status": "status"},
            "ExpressionAttributeValues": {
                ":new_status": new_status.value,
                ":candidate": PlanStatus.CANDIDATE.value,
                ":event_version": expected_event_version,
                ":base": expected_base_plan_version,
            },
        }
        if update_active_plan:
            meta_write: dict[str, Any] = {
                "Update": {
                    "TableName": self.table_name,
                    "Key": self._key(META_SK),
                    "UpdateExpression": "SET active_plan_version = :plan_version",
                    "ConditionExpression": (
                        "event_version = :event_version AND active_plan_version = :base"
                    ),
                    "ExpressionAttributeValues": {
                        ":plan_version": plan_version,
                        ":event_version": expected_event_version,
                        ":base": expected_base_plan_version,
                    },
                }
            }
        else:
            meta_write = {
                "ConditionCheck": {
                    "TableName": self.table_name,
                    "Key": self._key(META_SK),
                    "ConditionExpression": (
                        "event_version = :event_version AND active_plan_version = :base"
                    ),
                    "ExpressionAttributeValues": {
                        ":event_version": expected_event_version,
                        ":base": expected_base_plan_version,
                    },
                }
            }
        self._transact(
            "set_plan_status",
            [{"Update": plan_update}, meta_write],
        )

    def put_job(self, job: SolveJob) -> None:
        item = self._job_item(job)
        try:
            self.table.put_item(
                Item=item,
                ConditionExpression="attribute_not_exists(PK)",
            )
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise RepoConflict("put_job") from error
            raise

    def _job_item(self, job: SolveJob) -> dict[str, Any]:
        item: dict[str, Any] = {
            "PK": self.pk,
            "SK": f"JOB#{job.job_id}",
            "item_type": "JOB",
            "job_id": job.job_id,
            "event_version": job.event_version,
            "status": job.status.value,
            "payload": job.model_dump_json(),
        }
        if job.plan_version is not None:
            item["plan_version"] = job.plan_version
        return item

    def _job_from_item(self, item: dict[str, Any]) -> SolveJob:
        job = SolveJob.model_validate_json(item["payload"])
        updates: dict[str, Any] = {"status": JobStatus(item["status"])}
        plan_version = item.get("plan_version")
        if plan_version is not None:
            updates["plan_version"] = _int(plan_version)
        solve_ms = item.get("solve_ms")
        if solve_ms is not None:
            updates["solve_ms"] = _int(solve_ms)
        return job.model_copy(update=updates)

    def get_job(self, job_id: str) -> SolveJob | None:
        item = self._get(f"JOB#{job_id}")
        if item is None:
            return None
        return self._job_from_item(item)

    def update_job(
        self,
        job: SolveJob,
        expected_statuses: tuple[JobStatus, ...],
    ) -> None:
        expected_values = [status.value for status in expected_statuses]
        placeholders = ", ".join(f":status_{index}" for index in range(len(expected_values)))
        expression_names = {"#status": "status"}
        expression_values: dict[str, Any] = {
            f":status_{index}": value for index, value in enumerate(expected_values)
        }
        expression_values[":new_status"] = job.status.value
        expression_values[":payload"] = job.model_dump_json()
        try:
            self.table.update_item(
                Key=self._key(f"JOB#{job.job_id}"),
                UpdateExpression="SET #status = :new_status, payload = :payload",
                ConditionExpression=f"attribute_exists(PK) AND #status IN ({placeholders})",
                ExpressionAttributeNames=expression_names,
                ExpressionAttributeValues=expression_values,
            )
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise RepoConflict("update_job") from error
            raise

    def put_result(self, result: SolverResult) -> None:
        item = {
            "PK": self.pk,
            "SK": f"RESULT#{result.job_id}",
            "item_type": "RESULT",
            "job_id": result.job_id,
            "event_version": result.event_version,
            "payload": result.model_dump_json(),
        }
        try:
            self.table.put_item(
                Item=item,
                ConditionExpression="attribute_not_exists(PK)",
            )
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                return
            raise

    def get_result(self, job_id: str) -> SolverResult | None:
        item = self._get(f"RESULT#{job_id}")
        if item is None:
            return None
        return SolverResult.model_validate_json(item["payload"])

    def _query_all(self, prefix: str) -> Iterator[dict[str, Any]]:
        kwargs: dict[str, Any] = {
            "KeyConditionExpression": "PK = :pk AND begins_with(SK, :prefix)",
            "ExpressionAttributeValues": {":pk": self.pk, ":prefix": prefix},
            "ConsistentRead": True,
        }
        while True:
            response = self.table.query(**kwargs)
            yield from response.get("Items", [])
            last_key = response.get("LastEvaluatedKey")
            if not last_key:
                break
            kwargs["ExclusiveStartKey"] = last_key

    def list_plans(self) -> list[Plan]:
        plans: list[Plan] = []
        for item in self._query_all("PLAN#"):
            plan = Plan.model_validate_json(item["payload"])
            plans.append(plan.model_copy(update={"status": PlanStatus(item["status"])}))
        return sorted(plans, key=lambda plan: plan.plan_version)

    def list_jobs(self) -> list[SolveJob]:
        jobs = [self._job_from_item(item) for item in self._query_all("JOB#")]
        return sorted(jobs, key=lambda job: job.created_at)

    def list_snapshots(self) -> list[EventSnapshot]:
        snapshots = [
            EventSnapshot.model_validate_json(item["payload"])
            for item in self._query_all("SNAPSHOT#")
        ]
        return sorted(snapshots, key=lambda snapshot: snapshot.event_version)

    def debug_item_json(self, item: dict[str, Any]) -> str:
        return json.dumps(item, default=str)
