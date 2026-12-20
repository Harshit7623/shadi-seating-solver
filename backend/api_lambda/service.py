from __future__ import annotations

import json
import os
import uuid
from typing import Any

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from pydantic import ValidationError

from backend.api_lambda.repo import RepoConflict, SeatingRepository
from backend.domain.diff import calculate_diff
from backend.domain.models import (
    AcceptPlanRequest,
    CustomPartyRequest,
    EventMeta,
    EventSnapshot,
    ImportPartiesRequest,
    JobStatus,
    Party,
    Plan,
    PlanStatus,
    SolveJob,
    utc_now,
)
from backend.domain.seed import LATE_PARTY_ID, add_late_party, generate_seed_fixture
from backend.domain.verifier import verify_plan


class ServiceError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or {}
        super().__init__(message)

    def to_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "message": self.message,
            "details": self.details,
        }


class InvalidSolutionError(ServiceError):
    def __init__(self, issues: list[dict[str, str]]) -> None:
        super().__init__(
            422,
            "SOLUTION_VERIFICATION_FAILED",
            "Solver output failed independent verification",
            {"issues": issues},
        )


def _seed_event(event_version: int) -> EventSnapshot:
    fixture = generate_seed_fixture()
    return EventSnapshot.model_validate(
        {**fixture.event.model_dump(mode="json"), "event_version": event_version}
    )


def _blank_event(event_version: int) -> EventSnapshot:
    fixture = generate_seed_fixture()
    return EventSnapshot.model_validate(
        {
            **fixture.event.model_dump(mode="json"),
            "event_version": event_version,
            "parties": [],
            "constraints": [],
        }
    )


def _wheelchair_capacity(snapshot: EventSnapshot) -> int:
    return sum(
        table.wheelchair_capacity for table in snapshot.hall.tables if table.accessible
    )


def _next_party_id(existing_ids: set[str]) -> str:
    numeric_ids = [
        int(party_id[1:])
        for party_id in existing_ids
        if party_id.startswith("P") and party_id[1:].isdigit()
    ]
    next_number = max(numeric_ids, default=0) + 1
    while True:
        candidate = f"P{next_number:03d}"
        if candidate != LATE_PARTY_ID and candidate not in existing_ids:
            return candidate
        next_number += 1


def _party_from_input(party_id: str, request: CustomPartyRequest, source: str) -> Party:
    tags = ["family", source]
    if request.elderly:
        tags.append("elder")
    if request.wheelchair_count > 0:
        tags.append("wheelchair")
    if request.infant:
        tags.append("infant")
    if request.draught_sensitive:
        tags.append("draught-sensitive")
    priority = (
        5
        if request.elderly or request.infant
        else 4
        if request.wheelchair_count > 0 or request.draught_sensitive
        else 3
    )
    return Party(
        id=party_id,
        name=request.name,
        size=request.size,
        wheelchair_count=request.wheelchair_count,
        comfort_priority=priority,
        draught_sensitive=request.draught_sensitive,
        side="family",
        tags=tags,
        is_late_arrival=False,
    )


def _row_errors(error: ValidationError) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    for issue in error.errors(include_url=False, include_context=False, include_input=False):
        field = ".".join(str(part) for part in issue.get("loc", ())) or "row"
        rows.append({"field": field, "message": issue.get("msg", "Invalid value")})
    return rows


def _identifiers(flow: dict[str, Any]) -> dict[str, Any]:
    base = flow.get("basePlanVersion")
    return {
        "eventId": flow.get("eventId", "default"),
        "eventVersion": int(flow["eventVersion"]),
        "jobId": str(flow["jobId"]),
        "basePlanVersion": int(base) if base is not None else None,
        "chaosCap": flow.get("chaosCap"),
        "requestId": flow.get("requestId"),
    }


class SeatingService:
    def __init__(
        self,
        repo: SeatingRepository,
        state_machine_arn: str | None = None,
    ) -> None:
        self.repo = repo
        self.state_machine_arn = state_machine_arn or os.environ.get(
            "STATE_MACHINE_ARN"
        )

    def ensure_event(self) -> tuple[EventMeta, EventSnapshot]:
        for _ in range(4):
            meta = self.repo.get_meta()
            if meta is None:
                snapshot = _seed_event(1)
                try:
                    self.repo.initialize_event(snapshot)
                except RepoConflict:
                    continue
                return self.repo.get_meta() or EventMeta(
                    event_version=1, active_plan_version=None, latest_plan_version=0
                ), snapshot
            snapshot = self.repo.get_snapshot(meta.event_version)
            if snapshot is None:
                raise ServiceError(
                    500,
                    "EVENT_SNAPSHOT_MISSING",
                    f"Snapshot for event version {meta.event_version} is missing",
                )
            return meta, snapshot
        raise ServiceError(
            409, "INITIALIZATION_CONFLICT", "Could not initialize event after retries"
        )

    def _candidate_plan(
        self, meta: EventMeta, active_plan: Plan | None
    ) -> Plan | None:
        if meta.latest_plan_version <= 0:
            return None
        latest = self.repo.get_plan(meta.latest_plan_version)
        if latest is None:
            return None
        if (
            latest.status == PlanStatus.CANDIDATE
            and latest.event_version == meta.event_version
            and latest.base_plan_version == meta.active_plan_version
        ):
            return latest
        return None

    def event_bundle(self) -> dict[str, Any]:
        meta, snapshot = self.ensure_event()
        active_plan = (
            self.repo.get_plan(meta.active_plan_version)
            if meta.active_plan_version is not None
            else None
        )
        candidate_plan = self._candidate_plan(meta, active_plan)
        return {
            "meta": meta,
            "event": snapshot,
            "active_plan": active_plan,
            "candidate_plan": candidate_plan,
            "late_party": generate_seed_fixture().late_party,
        }

    def reset_event(self, mode: str = "sample") -> dict[str, Any]:
        if mode not in ("blank", "sample"):
            raise ServiceError(
                422,
                "INVALID_RESET_MODE",
                "Reset mode must be either 'blank' or 'sample'",
                {"mode": mode},
            )
        for _ in range(4):
            meta = self.repo.get_meta()
            if meta is None:
                snapshot = _blank_event(1) if mode == "blank" else _seed_event(1)
                try:
                    self.repo.initialize_event(snapshot)
                except RepoConflict:
                    continue
                return self.event_bundle()
            snapshot = (
                _blank_event(meta.event_version + 1)
                if mode == "blank"
                else _seed_event(meta.event_version + 1)
            )
            try:
                self.repo.replace_event(
                    snapshot,
                    expected_event_version=meta.event_version,
                    clear_active_plan=True,
                )
            except RepoConflict:
                continue
            return self.event_bundle()
        raise ServiceError(
            409, "RESET_CONFLICT", "Could not reset event after concurrent updates"
        )

    def add_party(
        self, payload: CustomPartyRequest | dict[str, Any]
    ) -> dict[str, Any]:
        request = (
            payload
            if isinstance(payload, CustomPartyRequest)
            else CustomPartyRequest.model_validate(payload)
        )
        for _ in range(4):
            meta, snapshot = self.ensure_event()
            resulting_guests = snapshot.total_guests + request.size
            if resulting_guests > snapshot.total_seats:
                raise ServiceError(
                    422,
                    "CAPACITY_EXCEEDED",
                    (
                        f"Adding {request.name} ({request.size} guests) would seat "
                        f"{resulting_guests} guests, exceeding the hall capacity of "
                        f"{snapshot.total_seats} seats."
                    ),
                    {
                        "existing_guests": snapshot.total_guests,
                        "party_size": request.size,
                        "total_guests": resulting_guests,
                        "capacity": snapshot.total_seats,
                    },
                )
            wheelchair_capacity = _wheelchair_capacity(snapshot)
            resulting_wheelchairs = snapshot.total_wheelchair_users + request.wheelchair_count
            if resulting_wheelchairs > wheelchair_capacity:
                raise ServiceError(
                    422,
                    "WHEELCHAIR_CAPACITY_EXCEEDED",
                    (
                        f"Adding {request.name} would require {resulting_wheelchairs} wheelchair "
                        f"spaces, exceeding the hall capacity of {wheelchair_capacity} spaces."
                    ),
                    {
                        "existing_wheelchairs": snapshot.total_wheelchair_users,
                        "party_wheelchairs": request.wheelchair_count,
                        "total_wheelchairs": resulting_wheelchairs,
                        "wheelchair_capacity": wheelchair_capacity,
                    },
                )
            existing_ids = {party.id for party in snapshot.parties}
            party_id = _next_party_id(existing_ids)
            updated = EventSnapshot.model_validate(
                {
                    **snapshot.model_dump(mode="json"),
                    "event_version": meta.event_version + 1,
                    "parties": [
                        *snapshot.model_dump(mode="json")["parties"],
                        _party_from_input(party_id, request, "custom").model_dump(mode="json"),
                    ],
                }
            )
            try:
                self.repo.replace_event(
                    updated,
                    expected_event_version=meta.event_version,
                    clear_active_plan=False,
                )
            except RepoConflict:
                continue
            return self.event_bundle()
        raise ServiceError(
            409,
            "CONCURRENT_MODIFICATION",
            "Event changed concurrently; refresh and try again",
        )

    def import_parties(self, body: dict[str, Any]) -> dict[str, Any]:
        request = ImportPartiesRequest.model_validate(body)
        if not request.parties:
            raise ServiceError(
                422,
                "EMPTY_IMPORT",
                "Add at least one family row to import.",
            )
        validated_rows: list[CustomPartyRequest] = []
        row_errors: list[dict[str, Any]] = []
        for index, raw_row in enumerate(request.parties, start=1):
            try:
                validated_rows.append(CustomPartyRequest.model_validate(raw_row))
            except ValidationError as error:
                row_errors.append({"row": index, "errors": _row_errors(error)})
        if row_errors:
            raise ServiceError(
                422,
                "INVALID_IMPORT_ROWS",
                f"Fix {len(row_errors)} invalid family row(s) before importing.",
                {"rows": row_errors},
            )
        imported_guests = sum(row.size for row in validated_rows)
        for _ in range(4):
            meta, snapshot = self.ensure_event()
            existing = (
                [] if request.mode == "replace" else list(snapshot.parties)
            )
            existing_guests = sum(party.size for party in existing)
            resulting_guests = existing_guests + imported_guests
            if resulting_guests > snapshot.total_seats:
                raise ServiceError(
                    422,
                    "IMPORT_CAPACITY_EXCEEDED",
                    (
                        f"Importing these rows would seat {resulting_guests} guests, "
                        f"exceeding the hall capacity of {snapshot.total_seats} seats."
                    ),
                    {
                        "existing_guests": existing_guests,
                        "import_guests": imported_guests,
                        "total_guests": resulting_guests,
                        "capacity": snapshot.total_seats,
                    },
                )
            existing_wheelchairs = sum(party.wheelchair_count for party in existing)
            imported_wheelchairs = sum(row.wheelchair_count for row in validated_rows)
            resulting_wheelchairs = existing_wheelchairs + imported_wheelchairs
            wheelchair_capacity = _wheelchair_capacity(snapshot)
            if resulting_wheelchairs > wheelchair_capacity:
                raise ServiceError(
                    422,
                    "IMPORT_WHEELCHAIR_CAPACITY_EXCEEDED",
                    (
                        f"Importing these rows would require {resulting_wheelchairs} wheelchair "
                        f"spaces, exceeding the hall capacity of {wheelchair_capacity} spaces."
                    ),
                    {
                        "existing_wheelchairs": existing_wheelchairs,
                        "import_wheelchairs": imported_wheelchairs,
                        "total_wheelchairs": resulting_wheelchairs,
                        "wheelchair_capacity": wheelchair_capacity,
                    },
                )
            existing_ids = {party.id for party in existing}
            new_parties: list[Party] = []
            for row in validated_rows:
                party_id = _next_party_id(existing_ids)
                existing_ids.add(party_id)
                new_parties.append(_party_from_input(party_id, row, "imported"))
            constraints = (
                []
                if request.mode == "replace"
                else [
                    constraint.model_dump(mode="json")
                    for constraint in snapshot.constraints
                ]
            )
            updated = EventSnapshot.model_validate(
                {
                    **snapshot.model_dump(mode="json"),
                    "event_version": meta.event_version + 1,
                    "parties": [
                        *[party.model_dump(mode="json") for party in existing],
                        *[party.model_dump(mode="json") for party in new_parties],
                    ],
                    "constraints": constraints,
                }
            )
            try:
                self.repo.replace_event(
                    updated,
                    expected_event_version=meta.event_version,
                    clear_active_plan=request.mode == "replace",
                )
            except RepoConflict:
                continue
            return self.event_bundle()
        raise ServiceError(
            409,
            "CONCURRENT_MODIFICATION",
            "Event changed concurrently; refresh and try again",
        )

    def delete_party(self, party_id: str) -> dict[str, Any]:
        for _ in range(4):
            meta, snapshot = self.ensure_event()
            if not any(party.id == party_id for party in snapshot.parties):
                raise ServiceError(
                    404,
                    "PARTY_NOT_FOUND",
                    f"Family {party_id} was not found",
                )
            remaining_parties = [
                party.model_dump(mode="json")
                for party in snapshot.parties
                if party.id != party_id
            ]
            remaining_constraints = [
                constraint.model_dump(mode="json")
                for constraint in snapshot.constraints
                if party_id not in constraint.parties
            ]
            updated = EventSnapshot.model_validate(
                {
                    **snapshot.model_dump(mode="json"),
                    "event_version": meta.event_version + 1,
                    "parties": remaining_parties,
                    "constraints": remaining_constraints,
                }
            )
            try:
                self.repo.replace_event(
                    updated,
                    expected_event_version=meta.event_version,
                    clear_active_plan=False,
                )
            except RepoConflict:
                continue
            return self.event_bundle()
        raise ServiceError(
            409,
            "CONCURRENT_MODIFICATION",
            "Event changed concurrently; refresh and try again",
        )

    def add_late_rsvp(self) -> dict[str, Any]:
        for _ in range(4):
            meta, snapshot = self.ensure_event()
            if not snapshot.parties:
                raise ServiceError(
                    422,
                    "EMPTY_EVENT",
                    "Add at least one family before adding a late RSVP.",
                )
            if any(party.id == LATE_PARTY_ID for party in snapshot.parties):
                raise ServiceError(
                    409,
                    "LATE_RSVP_ALREADY_ADDED",
                    "The late RSVP family has already been added to this event version",
                )
            late = generate_seed_fixture().late_party
            resulting_guests = snapshot.total_guests + late.size
            if resulting_guests > snapshot.total_seats:
                raise ServiceError(
                    422,
                    "CAPACITY_EXCEEDED",
                    (
                        f"Adding {late.name} ({late.size} guests) would seat "
                        f"{resulting_guests} guests, exceeding the hall capacity of "
                        f"{snapshot.total_seats} seats."
                    ),
                    {
                        "existing_guests": snapshot.total_guests,
                        "party_size": late.size,
                        "total_guests": resulting_guests,
                        "capacity": snapshot.total_seats,
                    },
                )
            wheelchair_capacity = _wheelchair_capacity(snapshot)
            resulting_wheelchairs = snapshot.total_wheelchair_users + late.wheelchair_count
            if resulting_wheelchairs > wheelchair_capacity:
                raise ServiceError(
                    422,
                    "WHEELCHAIR_CAPACITY_EXCEEDED",
                    (
                        f"Adding {late.name} would require {resulting_wheelchairs} wheelchair "
                        f"spaces, exceeding the hall capacity of {wheelchair_capacity} spaces."
                    ),
                    {
                        "existing_wheelchairs": snapshot.total_wheelchair_users,
                        "party_wheelchairs": late.wheelchair_count,
                        "total_wheelchairs": resulting_wheelchairs,
                        "wheelchair_capacity": wheelchair_capacity,
                    },
                )
            try:
                updated = add_late_party(snapshot, party=late)
                updated = EventSnapshot.model_validate(
                    {
                        **updated.model_dump(mode="json"),
                        "event_version": meta.event_version + 1,
                    }
                )
                self.repo.replace_event(
                    updated,
                    expected_event_version=meta.event_version,
                    clear_active_plan=False,
                )
            except ValueError as error:
                raise ServiceError(409, "LATE_RSVP_CONFLICT", str(error)) from error
            except RepoConflict:
                continue
            return self.event_bundle()
        raise ServiceError(
            409,
            "CONCURRENT_MODIFICATION",
            "Event changed concurrently; refresh and try again",
        )

    def update_constraints(self, constraints: list[Any]) -> dict[str, Any]:
        for _ in range(3):
            meta, snapshot = self.ensure_event()
            try:
                updated = EventSnapshot.model_validate(
                    {
                        **snapshot.model_dump(mode="json"),
                        "event_version": meta.event_version + 1,
                        "constraints": [
                            item.model_dump(mode="json") for item in constraints
                        ],
                    }
                )
                self.repo.replace_event(
                    updated,
                    expected_event_version=meta.event_version,
                    clear_active_plan=False,
                )
            except RepoConflict:
                continue
            except ValueError as error:
                raise ServiceError(422, "INVALID_CONSTRAINTS", str(error)) from error
            return self.event_bundle()
        raise ServiceError(
            409,
            "CONCURRENT_MODIFICATION",
            "Event changed concurrently; refresh and try again",
        )

    def _plan_response(
        self, plan: Plan, event: EventSnapshot | None = None
    ) -> dict[str, Any]:
        base_plan = (
            self.repo.get_plan(plan.base_plan_version)
            if plan.base_plan_version is not None
            else None
        )
        event_for_diff = event or self.repo.get_snapshot(plan.event_version)
        if event_for_diff is None:
            event_for_diff = self.ensure_event()[1]
        diff = calculate_diff(event_for_diff, plan.assignments, base_plan)
        return {"plan": plan, "diff": diff, "event": event_for_diff}

    def current_plan_bundle(self) -> dict[str, Any]:
        meta, snapshot = self.ensure_event()
        active_plan = (
            self.repo.get_plan(meta.active_plan_version)
            if meta.active_plan_version is not None
            else None
        )
        candidate_plan = self._candidate_plan(meta, active_plan)
        active_diff = None
        candidate_diff = None
        if active_plan is not None:
            active_event = self.repo.get_snapshot(active_plan.event_version) or snapshot
            active_base = (
                self.repo.get_plan(active_plan.base_plan_version)
                if active_plan.base_plan_version is not None
                else None
            )
            active_diff = calculate_diff(
                active_event, active_plan.assignments, active_base
            )
        if candidate_plan is not None:
            candidate_base = (
                self.repo.get_plan(candidate_plan.base_plan_version)
                if candidate_plan.base_plan_version is not None
                else None
            )
            candidate_diff = calculate_diff(
                snapshot, candidate_plan.assignments, candidate_base
            )
        return {
            "meta": meta,
            "event": snapshot,
            "active_plan": active_plan,
            "candidate_plan": candidate_plan,
            "active_diff": active_diff,
            "candidate_diff": candidate_diff,
        }

    def _workflow_input(self, job: SolveJob) -> dict[str, Any]:
        return {
            "eventId": self.repo.event_id,
            "eventVersion": job.event_version,
            "jobId": job.job_id,
            "basePlanVersion": job.base_plan_version,
            "chaosCap": job.chaos_cap,
            "requestId": job.request_id,
        }

    def start_solve(self, chaos_cap: int | None) -> SolveJob:
        meta, snapshot = self.ensure_event()
        if not snapshot.parties:
            raise ServiceError(
                422,
                "EMPTY_EVENT",
                "Add at least one family before generating a plan.",
            )
        now = utc_now()
        job = SolveJob(
            job_id=str(uuid.uuid4()),
            event_version=meta.event_version,
            base_plan_version=meta.active_plan_version,
            chaos_cap=chaos_cap,
            request_id=str(uuid.uuid4()),
            status=JobStatus.QUEUED,
            created_at=now,
            updated_at=now,
        )
        try:
            self.repo.put_job(job)
        except RepoConflict as error:
            raise ServiceError(
                409, "JOB_CREATION_CONFLICT", "Job already exists"
            ) from error
        if not self.state_machine_arn:
            job = self._mark_failure(
                job.job_id,
                JobStatus.FAILED,
                "WORKFLOW_NOT_CONFIGURED",
                "STATE_MACHINE_ARN is not configured",
            )
            raise ServiceError(
                500, "WORKFLOW_NOT_CONFIGURED", "State machine ARN is not configured"
            )
        try:
            client = boto3.client("stepfunctions")
            client.start_execution(
                stateMachineArn=self.state_machine_arn,
                name=job.job_id,
                input=json.dumps(self._workflow_input(job)),
            )
        except (ClientError, BotoCoreError) as error:
            self._mark_failure(
                job.job_id,
                JobStatus.FAILED,
                "WORKFLOW_START_FAILED",
                "Could not start solve workflow",
            )
            aws_error = (
                error.response.get("Error", {}).get("Code", "Unknown")
                if isinstance(error, ClientError)
                else type(error).__name__
            )
            raise ServiceError(
                502,
                "WORKFLOW_START_FAILED",
                "Could not start solve workflow",
                {"aws_error": aws_error},
            ) from error
        return job

    def get_job_response(self, job_id: str) -> dict[str, Any]:
        job = self.repo.get_job(job_id)
        if job is None:
            raise ServiceError(404, "JOB_NOT_FOUND", f"Job {job_id} was not found")
        plan = (
            self.repo.get_plan(job.plan_version)
            if job.plan_version is not None
            else None
        )
        diff = None
        if plan is not None:
            event = self.repo.get_snapshot(plan.event_version)
            base_plan = (
                self.repo.get_plan(plan.base_plan_version)
                if plan.base_plan_version is not None
                else None
            )
            if event is not None:
                diff = calculate_diff(event, plan.assignments, base_plan)
        return {"job": job, "plan": plan, "diff": diff}

    def _mark_failure(
        self,
        job_id: str,
        status: JobStatus,
        error_code: str,
        error_message: str,
        solve_ms: int | None = None,
    ) -> SolveJob | None:
        job = self.repo.get_job(job_id)
        if job is None:
            return None
        if job.status not in (JobStatus.QUEUED, JobStatus.RUNNING):
            return job
        updated = job.model_copy(
            update={
                "status": status,
                "error_code": error_code,
                "error_message": error_message[:1000] if error_message else None,
                "solve_ms": solve_ms if solve_ms is not None else job.solve_ms,
                "updated_at": utc_now(),
            }
        )
        try:
            self.repo.update_job(updated, (JobStatus.QUEUED, JobStatus.RUNNING))
        except RepoConflict:
            return self.repo.get_job(job_id)
        return updated

    def _mark_stale_by_id(self, job_id: str) -> SolveJob | None:
        job = self.repo.get_job(job_id)
        if job is None or job.status == JobStatus.STALE:
            return job
        if job.status != JobStatus.RUNNING:
            return job
        updated = job.model_copy(
            update={
                "status": JobStatus.STALE,
                "error_code": "STALE_EVENT_VERSION",
                "error_message": "Event changed before this plan could be persisted",
                "updated_at": utc_now(),
            }
        )
        try:
            self.repo.update_job(updated, (JobStatus.RUNNING,))
        except RepoConflict:
            return self.repo.get_job(job_id)
        return updated

    def prepare_solve(self, flow: dict[str, Any]) -> dict[str, Any]:
        identifiers = _identifiers(flow)
        job = self.repo.get_job(identifiers["jobId"])
        if job is None:
            raise ServiceError(404, "JOB_NOT_FOUND", "Job was not found")
        if job.status == JobStatus.QUEUED:
            updated = job.model_copy(
                update={"status": JobStatus.RUNNING, "updated_at": utc_now()}
            )
            try:
                self.repo.update_job(updated, (JobStatus.QUEUED,))
            except RepoConflict:
                pass
        return identifiers

    def verify_and_persist(self, flow: dict[str, Any]) -> dict[str, Any]:
        identifiers = _identifiers(flow)
        job_id = identifiers["jobId"]
        last_conflict: RepoConflict | None = None
        for _ in range(4):
            job = self.repo.get_job(job_id)
            if job is None:
                raise ServiceError(404, "JOB_NOT_FOUND", "Job was not found")
            if job.plan_version is not None:
                return {
                    **self._workflow_input(job),
                    "solveMs": job.solve_ms,
                    "planVersion": job.plan_version,
                    "persisted": True,
                    "stale": False,
                }
            if job.status == JobStatus.STALE:
                return {
                    **self._workflow_input(job),
                    "planVersion": None,
                    "persisted": False,
                    "stale": True,
                }
            if job.status != JobStatus.RUNNING:
                raise ServiceError(
                    409,
                    "JOB_NOT_RUNNING",
                    f"Job is {job.status.value}, expected RUNNING",
                )
            meta = self.repo.get_meta()
            if meta is None or meta.event_version != job.event_version:
                self._mark_stale_by_id(job_id)
                return {
                    **self._workflow_input(job),
                    "planVersion": None,
                    "persisted": False,
                    "stale": True,
                }
            if job.base_plan_version is None:
                if meta.active_plan_version is not None:
                    self._mark_stale_by_id(job_id)
                    return {
                        **self._workflow_input(job),
                        "planVersion": None,
                        "persisted": False,
                        "stale": True,
                    }
            elif meta.active_plan_version != job.base_plan_version:
                self._mark_stale_by_id(job_id)
                return {
                    **self._workflow_input(job),
                    "planVersion": None,
                    "persisted": False,
                    "stale": True,
                }
            snapshot = self.repo.get_snapshot(meta.event_version)
            if snapshot is None:
                raise ServiceError(500, "SNAPSHOT_MISSING", "Event snapshot is missing")
            base_plan = (
                self.repo.get_plan(job.base_plan_version)
                if job.base_plan_version is not None
                else None
            )
            if job.base_plan_version is not None and base_plan is None:
                raise ServiceError(500, "BASE_PLAN_MISSING", "Base plan is missing")
            result = self.repo.get_result(job_id)
            if result is None:
                raise ServiceError(500, "RESULT_MISSING", "Solver result is missing")
            if (
                result.event_version != job.event_version
                or result.base_plan_version != job.base_plan_version
                or result.chaos_cap != job.chaos_cap
            ):
                raise ServiceError(
                    500, "RESULT_JOB_MISMATCH", "Solver result does not match the job"
                )
            if result.assignments is None or result.metrics is None:
                raise ServiceError(
                    500, "RESULT_INCOMPLETE", "Successful result is missing assignments"
                )
            initial_activation = job.base_plan_version is None
            plan = Plan(
                event_id=self.repo.event_id,
                plan_version=meta.latest_plan_version + 1,
                event_version=job.event_version,
                base_plan_version=job.base_plan_version,
                assignments=result.assignments,
                status=PlanStatus.ACTIVE if initial_activation else PlanStatus.CANDIDATE,
                solver_status=result.solver_status,
                objective_value=result.objective_value,
                metrics=result.metrics,
                created_at=utc_now(),
            )
            verification = verify_plan(
                snapshot,
                plan,
                previous_plan=base_plan,
                chaos_cap=job.chaos_cap,
            )
            if not verification.valid:
                raise InvalidSolutionError(
                    [
                        {
                            "code": issue.code,
                            "message": issue.message,
                            "party_id": issue.party_id or "",
                            "table_id": issue.table_id or "",
                        }
                        for issue in verification.issues
                    ]
                )
            try:
                self.repo.create_plan(
                    plan,
                    expected_event_version=meta.event_version,
                    expected_latest_plan_version=meta.latest_plan_version,
                    initial_activation=initial_activation,
                    job_id=job_id,
                    solve_ms=result.solve_ms,
                )
            except RepoConflict as error:
                last_conflict = error
                continue
            return {
                "eventId": self.repo.event_id,
                "eventVersion": job.event_version,
                "jobId": job.job_id,
                "basePlanVersion": job.base_plan_version,
                "chaosCap": job.chaos_cap,
                "requestId": job.request_id,
                "solverStatus": result.solver_status.value,
                "solveMs": result.solve_ms,
                "planVersion": plan.plan_version,
                "persisted": True,
                "stale": False,
            }
        raise ServiceError(
            409,
            "PERSISTENCE_CONFLICT",
            "Could not persist plan after concurrent state changes",
            {"reasons": last_conflict.reasons if last_conflict else []},
        )

    def mark_succeeded(self, flow: dict[str, Any]) -> dict[str, Any]:
        job_id = str(flow["jobId"])
        job = self.repo.get_job(job_id)
        if job is None:
            raise ServiceError(404, "JOB_NOT_FOUND", "Job was not found")
        if job.status == JobStatus.SUCCEEDED:
            return {
                "jobId": job.job_id,
                "eventId": self.repo.event_id,
                "status": job.status.value,
                "planVersion": job.plan_version,
            }
        if job.status != JobStatus.RUNNING:
            return {
                "jobId": job.job_id,
                "eventId": self.repo.event_id,
                "status": job.status.value,
                "planVersion": job.plan_version,
            }
        plan_version = flow.get("planVersion")
        if plan_version is None:
            raise ServiceError(500, "PLAN_VERSION_MISSING", "planVersion is required")
        now = utc_now()
        workflow_ms = max(0, int((now - job.created_at).total_seconds() * 1000))
        solve_ms = flow.get("solveMs")
        updated = job.model_copy(
            update={
                "status": JobStatus.SUCCEEDED,
                "plan_version": int(plan_version),
                "solve_ms": int(solve_ms) if solve_ms is not None else job.solve_ms,
                "workflow_ms": workflow_ms,
                "updated_at": now,
            }
        )
        try:
            self.repo.update_job(updated, (JobStatus.RUNNING,))
        except RepoConflict:
            current = self.repo.get_job(job_id)
            return {
                "jobId": job_id,
                "eventId": self.repo.event_id,
                "status": current.status.value if current else JobStatus.FAILED.value,
                "planVersion": current.plan_version if current else None,
            }
        return {
            "jobId": updated.job_id,
            "eventId": self.repo.event_id,
            "status": updated.status.value,
            "planVersion": updated.plan_version,
        }

    def mark_infeasible(self, flow: dict[str, Any]) -> dict[str, Any]:
        job = self._mark_failure(
            str(flow["jobId"]),
            JobStatus.INFEASIBLE,
            flow.get("errorCode") or "INFEASIBLE",
            flow.get("errorMessage") or "No feasible seating plan exists",
            flow.get("solveMs"),
        )
        return self._job_status_summary(job, str(flow["jobId"]))

    def mark_timed_out(self, flow: dict[str, Any]) -> dict[str, Any]:
        job = self._mark_failure(
            str(flow["jobId"]),
            JobStatus.TIMED_OUT,
            flow.get("errorCode") or "SOLVER_TIMEOUT",
            flow.get("errorMessage") or "Solver timed out before finding a seating plan",
            flow.get("solveMs"),
        )
        return self._job_status_summary(job, str(flow["jobId"]))

    def mark_failed(self, flow: dict[str, Any]) -> dict[str, Any]:
        error_info = flow.get("errorInfo") or {}
        cause = str(error_info.get("Cause") or "")
        if len(cause) > 600:
            cause = cause[:600]
        error_code = str(error_info.get("Error") or "WORKFLOW_FAILED")
        job = self._mark_failure(
            str(flow["jobId"]),
            JobStatus.FAILED,
            "WORKFLOW_FAILED",
            f"{error_code}: {cause}" if cause else error_code,
        )
        return self._job_status_summary(job, str(flow["jobId"]))

    def _job_status_summary(
        self, job: SolveJob | None, job_id: str
    ) -> dict[str, Any]:
        if job is None:
            return {"jobId": job_id, "status": JobStatus.FAILED.value}
        return {
            "jobId": job.job_id,
            "status": job.status.value,
            "errorCode": job.error_code,
        }

    def accept_plan(self, plan_version: int, body: dict[str, Any]) -> dict[str, Any]:
        request = AcceptPlanRequest.model_validate(body)
        meta, snapshot = self.ensure_event()
        candidate = self.repo.get_plan(plan_version)
        if candidate is None:
            raise ServiceError(
                404, "PLAN_NOT_FOUND", f"Plan {plan_version} was not found"
            )
        if meta.event_version != request.event_version:
            raise ServiceError(
                409,
                "STALE_EVENT_VERSION",
                "Event version has changed; refresh before accepting a plan",
                {
                    "current_event_version": meta.event_version,
                    "expected_event_version": request.event_version,
                },
            )
        if (
            candidate.status != PlanStatus.CANDIDATE
            or candidate.event_version != meta.event_version
            or candidate.base_plan_version is None
            or candidate.base_plan_version != meta.active_plan_version
        ):
            raise ServiceError(
                409,
                "STALE_PLAN",
                "This plan is no longer the pending candidate for the active plan",
                {
                    "current_event_version": meta.event_version,
                    "active_plan_version": meta.active_plan_version,
                    "plan_version": plan_version,
                    "plan_status": candidate.status.value,
                },
            )
        try:
            self.repo.set_plan_status(
                plan_version,
                PlanStatus.ACTIVE,
                meta.event_version,
                candidate.base_plan_version,
                update_active_plan=True,
            )
        except RepoConflict as error:
            raise ServiceError(
                409,
                "STALE_PLAN",
                "This plan changed concurrently and can no longer be accepted",
            ) from error
        accepted = self.repo.get_plan(plan_version)
        if accepted is None:
            raise ServiceError(500, "PLAN_MISSING", "Accepted plan disappeared")
        return self._plan_response(accepted, snapshot)

    def discard_plan(self, plan_version: int, body: dict[str, Any]) -> dict[str, Any]:
        request = AcceptPlanRequest.model_validate(body)
        meta, snapshot = self.ensure_event()
        candidate = self.repo.get_plan(plan_version)
        if candidate is None:
            raise ServiceError(
                404, "PLAN_NOT_FOUND", f"Plan {plan_version} was not found"
            )
        if meta.event_version != request.event_version:
            raise ServiceError(
                409,
                "STALE_EVENT_VERSION",
                "Event version has changed; refresh before discarding a plan",
                {
                    "current_event_version": meta.event_version,
                    "expected_event_version": request.event_version,
                },
            )
        if (
            candidate.status != PlanStatus.CANDIDATE
            or candidate.event_version != meta.event_version
            or candidate.base_plan_version is None
            or candidate.base_plan_version != meta.active_plan_version
        ):
            raise ServiceError(
                409,
                "STALE_PLAN",
                "This plan is no longer the pending candidate for the active plan",
                {
                    "current_event_version": meta.event_version,
                    "active_plan_version": meta.active_plan_version,
                    "plan_version": plan_version,
                    "plan_status": candidate.status.value,
                },
            )
        try:
            self.repo.set_plan_status(
                plan_version,
                PlanStatus.DISCARDED,
                meta.event_version,
                candidate.base_plan_version,
                update_active_plan=False,
            )
        except RepoConflict as error:
            raise ServiceError(
                409,
                "STALE_PLAN",
                "This plan changed concurrently and can no longer be discarded",
            ) from error
        discarded = self.repo.get_plan(plan_version)
        if discarded is None:
            raise ServiceError(500, "PLAN_MISSING", "Discarded plan disappeared")
        return self._plan_response(discarded, snapshot)
