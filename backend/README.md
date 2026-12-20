# Backend — Shaadi Seating Solver

Serverless Python 3.12 backend powering deterministic seeding, Google OR-Tools CP-SAT optimization, independent constraint verification, plan diffing, and optimistic-concurrency DynamoDB persistence.

## Package Layout

```text
backend/
├── domain/                   # Pure Pydantic + stdlib core (zero OR-Tools or boto3 imports)
│   ├── models.py             # Strict domain & API contracts (extra="forbid")
│   ├── seed.py               # Deterministic winter wedding fixture & comfort physics
│   ├── verifier.py           # Independent post-solve constraint & metric auditor
│   └── diff.py               # Plan diff & metric calculation (excludes newly added parties)
├── solver_lambda/            # Containerized AWS Lambda (2048 MB, OR-Tools 9.15)
│   ├── solver.py             # CP-SAT formulation, prechecks & Chaos Cap enforcement
│   └── handler.py            # Step Functions StrictSolve task entrypoint
├── api_lambda/               # Zip-packaged AWS Lambda (512 MB, Makefile build)
│   ├── handler.py            # Dual dispatcher: HTTP API routes + Step Functions tasks
│   ├── service.py            # Use-case orchestration, retries & staleness guards
│   └── repo.py               # Single-table DynamoDB repository with TransactWriteItems
├── scripts/
│   ├── export_fixture.py     # Exports deterministic seed to shared/fixtures/demo_seed.json
│   └── benchmark_solver.py   # Runs 1-worker & 2-worker benchmarks across Chaos Caps
└── tests/                    # 59 pytest tests (domain, solver, verifier, API, IAM audit)
```

## Architectural Boundary: Domain Isolation

`backend/domain/` is strictly isolated from `ortools` and `boto3`:

- `backend/api_lambda/` packages **only** `backend/domain/` and `backend/api_lambda/` (see [`Makefile`](../Makefile)) — keeping the HTTP API Lambda lightweight and fast to cold-start.
- `backend/solver_lambda/` runs inside the container image ([`Dockerfile`](../Dockerfile)) with `ortools==9.15.6755`.
- This boundary is enforced automatically by [`tests/test_domain_isolation.py`](tests/test_domain_isolation.py), which parses every domain module AST and imports all domain modules with `ortools` blocked via a custom `MetaPathFinder`.

## CP-SAT Optimization Model (`solver_lambda/solver.py`)

Before building the model, `_precheck()` runs fast deterministic checks:
- `CAPACITY_SHORTFALL` — total guests exceed total seats.
- `WHEELCHAIR_CAPACITY_SHORTFALL` — total wheelchair users exceed total accessible wheelchair spaces.
- `NO_ELIGIBLE_TABLE` — at least one party has zero tables matching its size, wheelchair requirement, `min_comfort` floor, and `lock_table` rules (including conflicting locks on the same party).

### Variables & Hard Constraints

- Binary assignment variables $x_{p,t} \in \{0, 1\}$ created only for eligible `(party, table)` pairs.
- **Exactly one table per party:** $\sum_{t \in E(p)} x_{p,t} = 1$.
- **Table seat capacity:** $\sum_p \text{size}(p) \cdot x_{p,t} \le \text{capacity}(t)$.
- **Wheelchair capacity:** $\sum_p \text{wc}(p) \cdot x_{p,t} \le \text{wc\_capacity}(t)$ (with non-accessible tables excluded from $E(p)$ when $\text{wc}(p) > 0$).
- **Hard separation (`separate`):** $x_{p_1,t} + x_{p_2,t} \le 1$ for every shared eligible table $t$.
- **Table lock (`lock_table`) & minimum comfort (`min_comfort`):** enforced by pruning ineligible tables from $E(p)$.
- **Chaos Cap (`chaos_cap`):** when replanning from `previous_plan`, introduces binary $m_p \in \{0, 1\}$ only for parties present in `previous_plan` (newly added late RSVPs are excluded) and enforces:
  $$\sum_{p \in \text{previous}} \text{size}(p) \cdot m_p \le K$$
  Previous assignments are also passed via `model.AddHint(stay_var, 1)` to warm-start search.

### Objective Function

$$\max \sum_{p,t} \text{size}(p) \cdot \big(10 \cdot \text{priority}(p) + 3 \cdot \mathbb{1}_{\text{draught}}(p)\big) \cdot \text{comfort}(t) \cdot x_{p,t} + \sum_{\text{prefer\_warm}} \text{size}(p) \cdot w_c \cdot \text{comfort}(t) \cdot x_{p,t} + \sum_{p \in \text{previous}} 100 \cdot \text{size}(p) \cdot (1 - m_p) - \sum_{\text{soft separate}} 1000 \cdot \max(1, w_c) \cdot s_{p_1,p_2,t}$$

Key constants:
- `STAY_REWARD_PER_GUEST = 100`
- `SOFT_SEPARATE_WEIGHT_SCALE = 1000`
- `CP_SAT_RANDOM_SEED = 42`
- Lambda solver settings: `time_limit_seconds=5.0`, `num_search_workers=2`.

### Solver Outcomes

| Solver Status | Returned `error_code` examples | Notes |
| --- | --- | --- |
| `OPTIMAL` / `FEASIBLE` | `None` | Persisted to `RESULT#<jobId>` for independent verification |
| `INFEASIBLE` | `CAPACITY_SHORTFALL`, `WHEELCHAIR_CAPACITY_SHORTFALL`, `NO_ELIGIBLE_TABLE`, `INFEASIBLE`, `INFEASIBLE_WITH_CHAOS_CAP` | Never confused with timeouts; `chaos_cap=0` emits user-friendly guidance |
| `UNKNOWN` | `SOLVER_TIMEOUT`, `JOB_STALE` | Search limit reached or job became stale before solving |

## Independent Verification (`domain/verifier.py`)

The API Lambda never trusts solver output blindly. Before persisting any plan, `verify_plan()` re-checks every rule and metric independently:

| Issue Code | Meaning |
| --- | --- |
| `UNKNOWN_PARTY` / `MISSING_PARTY` | Assignment map does not cover the exact event roster |
| `UNKNOWN_TABLE` | Assignment targets a non-existent table ID |
| `INACCESSIBLE_TABLE` | Wheelchair party seated at a non-accessible table |
| `SEAT_CAPACITY` / `WHEELCHAIR_CAPACITY` | Table seat or wheelchair limit exceeded |
| `KEEP_APART` / `MIN_COMFORT` / `LOCKED_TABLE` | Hard constraint violated |
| `CHAOS_CAP` | Moved existing guests exceed the requested Chaos Cap |
| `EVENT_VERSION_MISMATCH` / `BASE_PLAN_MISMATCH` | Plan metadata does not match the snapshot or base plan |
| `METRIC_MISMATCH` | Reported metrics drift from recomputed values (tolerance `0.05` for floats) |

## Single-Table DynamoDB Design (`api_lambda/repo.py`)

All records share partition key `PK = EVENT#default` (currently single-event):

| Sort Key (`SK`) | `item_type` | Purpose |
| --- | --- | --- |
| `META` | `META` | Monotonic pointers: `event_version`, `active_plan_version`, `latest_plan_version` |
| `SNAPSHOT#v<n>` | `SNAPSHOT` | Immutable versioned `EventSnapshot` JSON payload |
| `PLAN#<n>` | `PLAN` | Persisted `Plan` with top-level `status` (`ACTIVE`, `CANDIDATE`, `DISCARDED`) |
| `JOB#<jobId>` | `JOB` | `SolveJob` lifecycle record with top-level `status` and optional `plan_version` |
| `RESULT#<jobId>` | `RESULT` | Immutable `SolverResult` written by `SolverFunction` (conditional insert) |

Consistency is enforced with `ConsistentRead=True` and `transact_write_items`:
- **Initial plan** (`base_plan_version=None`) activates directly as `ACTIVE` only if `active_plan_version` does not exist.
- **Replan** (`base_plan_version=v`) stores as `CANDIDATE` only if `event_version` and `active_plan_version` still match, and atomically attaches `plan_version` onto the `RUNNING` job (`attribute_not_exists(plan_version)`).
- **Accept / Discard** validates `status = CANDIDATE`, `event_version`, and `base_plan_version` against `META` inside a transaction.

## Local Development & Commands

Run from the repository root (Python 3.12 with `.venv`):

```bash
# Run all 59 backend tests
.venv/bin/pytest -v

# Run solver benchmark (1 & 2 workers across Chaos Caps 0, 10, 20, 50, Unlimited)
.venv/bin/python -m backend.scripts.benchmark_solver

# Regenerate shared/fixtures/demo_seed.json
.venv/bin/python -m backend.scripts.export_fixture
```

## Notes on Input Validation

- `domain/models.py` enforces `ConfigDict(extra="forbid")` across all models.
- Party imports allow `size` 1–12, `wheelchair_count` 0–2 (`<= size`), blank-trimmed names up to 120 chars, and reject rows exceeding hall capacity (440 seats).
- Auto-generated party IDs (`P001`, `P002`, …) intentionally skip reserved `LATE_PARTY_ID` (`P111`).
- Deleting a party automatically strips any constraints referencing that party and increments `event_version`.
