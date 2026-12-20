from __future__ import annotations

import base64
import json
import logging
import re
from typing import Any
from urllib.parse import unquote

from pydantic import BaseModel, ValidationError

from backend.api_lambda.repo import RepoConflict, SeatingRepository
from backend.api_lambda.service import SeatingService, ServiceError
from backend.domain.models import (
    ConstraintUpdateRequest,
    CustomPartyRequest,
    ResetEventRequest,
    SolveRequest,
)

logger = logging.getLogger()
logger.setLevel(logging.INFO)

_service: SeatingService | None = None
_JOB_ROUTE = re.compile(r"^/jobs/([A-Za-z0-9-]+)$")
_PLAN_ACTION_ROUTE = re.compile(r"^/plans/(\d+)/(accept|discard)$")
_PARTY_DELETE_ROUTE = re.compile(r"^/event/parties/([^/]+)$")


def get_service() -> SeatingService:
    global _service
    if _service is None:
        _service = SeatingService(SeatingRepository())
    return _service


def _dump(value: Any) -> Any:
    if isinstance(value, BaseModel):
        return value.model_dump(mode="json")
    if isinstance(value, dict):
        return {key: _dump(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_dump(item) for item in value]
    return value


def _json_response(status_code: int, payload: Any) -> dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
        },
        "body": json.dumps(_dump(payload), separators=(",", ":")),
    }


def _error_response(
    status_code: int,
    code: str,
    message: str,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return _json_response(
        status_code,
        {"code": code, "message": message, "details": details or {}},
    )


def _parse_body(event: dict[str, Any]) -> dict[str, Any]:
    raw = event.get("body")
    if raw is None:
        return {}
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8")
    if isinstance(raw, str):
        stripped = raw.strip()
        if not stripped:
            return {}
        try:
            parsed = json.loads(stripped)
        except json.JSONDecodeError as error:
            raise ServiceError(400, "INVALID_JSON", "Request body is not valid JSON") from error
    else:
        parsed = raw
    if not isinstance(parsed, dict):
        raise ServiceError(400, "INVALID_JSON", "Request body must be a JSON object")
    return parsed


def _validation_details(error: ValidationError) -> dict[str, Any]:
    return {
        "errors": [
            {
                "location": ".".join(str(part) for part in issue.get("loc", ())),
                "message": issue.get("msg", "Invalid value"),
                "type": issue.get("type", "validation_error"),
            }
            for issue in error.errors(include_url=False, include_context=False, include_input=False)
        ]
    }


def _route_http(event: dict[str, Any], service: SeatingService) -> dict[str, Any]:
    method = (
        event.get("requestContext", {}).get("http", {}).get("method")
        or event.get("httpMethod")
        or ""
    ).upper()
    path = event.get("rawPath") or event.get("path") or "/"
    if len(path) > 1:
        path = path.rstrip("/")

    if method == "GET" and path == "/event":
        return _json_response(200, service.event_bundle())
    if method == "POST" and path == "/event/reset":
        body = _parse_body(event)
        request = ResetEventRequest.model_validate(body) if body else ResetEventRequest()
        return _json_response(200, service.reset_event(request.mode))
    if method == "POST" and path == "/event/parties":
        body = _parse_body(event)
        request = CustomPartyRequest.model_validate(body)
        return _json_response(200, service.add_party(request))
    if method == "POST" and path == "/event/parties/import":
        body = _parse_body(event)
        return _json_response(200, service.import_parties(body))
    if method == "PUT" and path == "/event/constraints":
        body = _parse_body(event)
        request = ConstraintUpdateRequest.model_validate(body)
        return _json_response(200, service.update_constraints(request.constraints))
    if method == "POST" and path == "/late-rsvp":
        return _json_response(200, service.add_late_rsvp())
    if method == "POST" and path == "/solves":
        body = _parse_body(event)
        request = SolveRequest.model_validate(body)
        job = service.start_solve(request.chaos_cap)
        return _json_response(202, {"jobId": job.job_id})
    if method == "GET" and path == "/plans/current":
        return _json_response(200, service.current_plan_bundle())

    job_match = _JOB_ROUTE.match(path)
    if method == "GET" and job_match:
        return _json_response(200, service.get_job_response(job_match.group(1)))

    party_delete_match = _PARTY_DELETE_ROUTE.match(path)
    if method == "DELETE" and party_delete_match:
        return _json_response(
            200, service.delete_party(unquote(party_delete_match.group(1)))
        )

    plan_match = _PLAN_ACTION_ROUTE.match(path)
    if method == "POST" and plan_match:
        plan_version = int(plan_match.group(1))
        action = plan_match.group(2)
        body = _parse_body(event)
        if action == "accept":
            return _json_response(200, service.accept_plan(plan_version, body))
        return _json_response(200, service.discard_plan(plan_version, body))

    return _error_response(404, "ROUTE_NOT_FOUND", "Route not found")


def _handle_task(event: dict[str, Any], service: SeatingService) -> dict[str, Any]:
    task = event.get("task")
    if task == "prepare":
        return service.prepare_solve(event)
    if task == "verify_and_persist":
        return service.verify_and_persist(event)
    if task == "mark_succeeded":
        return service.mark_succeeded(event)
    if task == "mark_infeasible":
        return service.mark_infeasible(event)
    if task == "mark_timed_out":
        return service.mark_timed_out(event)
    if task == "mark_failed":
        return service.mark_failed(event)
    raise ValueError(f"Unknown workflow task: {task!r}")


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    service = get_service()
    if "rawPath" in event or "routeKey" in event or "requestContext" in event:
        try:
            return _route_http(event, service)
        except ServiceError as error:
            return _error_response(
                error.status_code, error.code, error.message, error.details
            )
        except ValidationError as error:
            return _error_response(
                422,
                "VALIDATION_ERROR",
                "Request validation failed",
                _validation_details(error),
            )
        except RepoConflict as error:
            return _error_response(
                409,
                "CONCURRENT_MODIFICATION",
                "The resource changed concurrently; retry the request",
            )
        except Exception:
            logger.exception("Unhandled API error")
            return _error_response(
                500, "INTERNAL_ERROR", "Unexpected server error"
            )
    try:
        return _handle_task(event, service)
    except Exception:
        logger.exception("Workflow task failed", extra={"task": event.get("task")})
        raise
