from __future__ import annotations

import logging
import os
from typing import Any

from backend.api_lambda.repo import SeatingRepository
from backend.domain.models import JobStatus, SolveOptions, SolverResult, SolverStatus
from backend.solver_lambda.solver import solve_event

logger = logging.getLogger()
logger.setLevel(logging.INFO)


def _summary(
    job_id: str,
    event_version: int,
    base_plan_version: int | None,
    chaos_cap: int | None,
    request_id: str,
    solver_status: SolverStatus,
    solve_ms: int,
    error_code: str | None = None,
    error_message: str | None = None,
) -> dict[str, Any]:
    return {
        "eventId": "default",
        "eventVersion": event_version,
        "jobId": job_id,
        "basePlanVersion": base_plan_version,
        "chaosCap": chaos_cap,
        "requestId": request_id,
        "solverStatus": solver_status.value,
        "solveMs": solve_ms,
        "errorCode": error_code,
        "errorMessage": error_message,
    }


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    job_id = str(event["jobId"])
    repo = SeatingRepository(table_name=os.environ.get("TABLE_NAME"))
    job = repo.get_job(job_id)
    if job is None:
        raise RuntimeError(f"Job {job_id} was not found")

    if job.status == JobStatus.STALE:
        return _summary(
            job.job_id,
            job.event_version,
            job.base_plan_version,
            job.chaos_cap,
            job.request_id,
            SolverStatus.UNKNOWN,
            0,
            "JOB_STALE",
            "Job became stale before solving started",
        )

    snapshot = repo.get_snapshot(job.event_version)
    if snapshot is None:
        raise RuntimeError(f"Snapshot for event version {job.event_version} is missing")
    previous_plan = (
        repo.get_plan(job.base_plan_version)
        if job.base_plan_version is not None
        else None
    )
    if job.base_plan_version is not None and previous_plan is None:
        raise RuntimeError(f"Base plan {job.base_plan_version} is missing")

    logger.info(
        "StrictSolve starting",
        extra={
            "job_id": job.job_id,
            "event_version": job.event_version,
            "base_plan_version": job.base_plan_version,
            "chaos_cap": job.chaos_cap,
        },
    )
    result: SolverResult = solve_event(
        snapshot,
        SolveOptions(
            chaos_cap=job.chaos_cap,
            time_limit_seconds=5.0,
            num_search_workers=2,
        ),
        previous_plan=previous_plan,
        job_id=job.job_id,
    )
    repo.put_result(result)
    logger.info(
        "StrictSolve finished",
        extra={
            "job_id": job.job_id,
            "solver_status": result.solver_status.value,
            "solve_ms": result.solve_ms,
            "error_code": result.error_code,
        },
    )
    return _summary(
        job.job_id,
        job.event_version,
        job.base_plan_version,
        job.chaos_cap,
        job.request_id,
        result.solver_status,
        result.solve_ms,
        result.error_code,
        result.error_message,
    )
