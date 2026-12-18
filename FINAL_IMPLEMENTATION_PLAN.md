# Shaadi Seating Solver — Final Implementation Plan

This file records the final agreed implementation plan. `AGENT.md` remains the governing technical specification. Where this plan clarifies behavior not explicitly covered there, the clarification is listed in Section 6.

## 1. Outcome

Build and deploy a single-event winter wedding seating application for approximately 400 guests.

The working demonstration will:

1. Load a deterministic wedding with 390 guests, about 110 indivisible parties, and 40 tables totaling 440 seats.
2. Generate and independently verify a seating plan with OR-Tools CP-SAT.
3. Display the plan on a static winter-themed SVG floorplan.
4. Add a six-person late-RSVP family, bringing attendance to 396.
5. Replan with a guest-based Chaos Cap of `0`, `10`, `20`, `50`, or `Unlimited`.
6. Show the exact added parties, moved families, moved existing guests, and affected tables.
7. Accept or discard the immutable candidate plan.
8. Export the active plan as CSV.

## 2. Fixed Scope Decisions

### Committed

- Deterministic 390-guest seed plus a separate six-person late family
- 40 tables with mixed capacities totaling exactly 440 seats
- Party-level CP-SAT optimization
- Hard constraints: exactly one table per party, seat capacity, wheelchair capacity, accessible placement, minimum comfort, keep-apart, and locked tables
- Integer-weighted comfort and stability objectives
- Previous-plan hints and reward for remaining at the previous table
- Guest-based Chaos Cap
- Versioned event snapshots and immutable plans
- Exact diff and metrics calculated outside the solver
- AWS Amplify, API Gateway HTTP API, Lambda, Standard Step Functions, DynamoDB, ECR, CloudWatch, and SAM
- React, TypeScript, Vite, Tailwind, plain SVG, and Playwright

### Deferred

- Strands Agents, Amazon Bedrock, and natural-language rule parsing
- Drag-the-heater interaction and custom venue editing
- Automatic constraint relaxation and UNSAT negotiation
- Dynamic party splitting and drag-and-drop seating
- Authentication, multiple events, RSVP portal, PDF export, and undo UI
- Trace drawer unless all reliability checks pass

No deferred feature will be added before the complete committed flow passes on AWS.

## 3. Architecture

```text
Amplify React application
        |
        v
API Gateway HTTP API
        |
        v
API/workflow zip Lambda
        |
        +----> DynamoDB <---- Solver container Lambda
        |
        v
Standard Step Functions
PrepareSolve -> StrictSolve -> Choice -> VerifyAndPersist -> MarkSucceeded
                                  |-> MarkInfeasible
                                  |-> MarkTimedOut
                                  |-> MarkFailed
```

Exactly two Lambda artifacts are deployed:

1. `api_lambda`: Python 3.12 zip artifact containing API routes and Step Functions task handlers.
2. `solver_lambda`: Python 3.12 container image containing OR-Tools.

Both bundle the identical pure `backend/domain/` package. `backend/domain/` may use Pydantic and the standard library but must never import OR-Tools.

Full rosters, snapshots, plans, jobs, and solver results stay in DynamoDB. Step Functions transitions carry identifiers only.

## 4. Data and Consistency

DynamoDB single-table keys:

| PK | SK | Content |
|---|---|---|
| `EVENT#default` | `META` | Monotonic `eventVersion`, `activePlanVersion`, `latestPlanVersion` |
| `EVENT#default` | `SNAPSHOT#v<eventVersion>` | Complete tables, parties, constraints, and fixed metadata |
| `EVENT#default` | `PLAN#<planVersion>` | Immutable assignments and metrics, lifecycle status, event/base versions |
| `EVENT#default` | `JOB#<jobId>` | Lifecycle, timestamps, solve/workflow durations, errors, plan reference |
| `EVENT#default` | `RESULT#<jobId>` | Full solver output consumed by `VerifyAndPersist` |

Rules:

- Paginate every query.
- Every reset, late RSVP, and constraint edit creates a new snapshot and increments `eventVersion`.
- `eventVersion` and `latestPlanVersion` never reset to one.
- Reset updates the snapshot and `META` transactionally; it does not delete individual rows.
- Plan assignments, metrics, identifiers, and base versions never change after creation.
- Initial activation requires the expected event version and no current active plan.
- Candidate acceptance requires the expected event version, matching base active plan, and `CANDIDATE` status.
- Stale or failed jobs never overwrite current state.
- `META.activePlanVersion` is the sole authority for the active plan.

## 5. Solver and Chaos Cap

CP-SAT parameters:

- `max_time_in_seconds = 5.0`
- `random_seed = 42`
- Benchmark `num_search_workers = 1` and `2`
- Accept `OPTIMAL` or `FEASIBLE`
- Treat `UNKNOWN` without a solution as timeout, not infeasibility

Wheelchair users are included in `party.size`. For each table, seat capacity and wheelchair capacity are separate inequalities. A party with wheelchair users may only use an accessible table.

For an existing party `p` in a replan:

```text
partyMoved[p] = 1 when newTable[p] != previousTable[p], otherwise 0
movedExistingGuests = sum(party.size[p] * partyMoved[p])
```

The solver enforces `movedExistingGuests <= K`. Newly arrived parties are excluded. Moving a family contributes its entire guest count.

The seed fixture will be benchmarked across multiple caps. The default demonstration cap targets `20` but is fixed only after measuring an actual feasible result. `K=0` reports either a valid zero-move result or the specific message that no room exists without moving existing guests.

## 6. Contract Clarifications

These clarifications resolve small gaps without editing `AGENT.md`:

- `POST /plans/{planVersion}/accept` accepts `{"eventVersion": <int>}` and uses the candidate's stored `basePlanVersion`.
- A conditional `POST /plans/{planVersion}/discard` accepts `{"eventVersion": <int>}` and changes only a matching `CANDIDATE` to `DISCARDED`. It does not change `META.activePlanVersion`.
- Accepting a candidate changes its status to `ACTIVE`. The previous active plan row is historical and may retain its original status; `META.activePlanVersion` determines which plan is current.
- Candidate status is the only mutable field on a plan. Assignments and metrics are immutable.
- `PUT /event/constraints` accepts the complete validated constraint list and creates a new event snapshot.

## 7. Delivery Sequence and Gates

### Phase 0 — Preflight

Verify AWS identity, CLI, SAM, Docker, Python 3.12, Node, and a budget alert.

Exit only when all required tools and AWS account settings are confirmed.

### Phase 1 — Contracts and Seed

Implement Pydantic models, matching TypeScript types, deterministic seed generator, late-family fixture, and cross-language contract fixtures.

Tests must confirm 390/396 guests, 110 parties in the expected range, 40 tables, 440 seats, unique IDs, valid references, repeatability, snapshot size under 400 KB, and OR-Tools-free domain import.

### Phase 2 — Solver, Verifier, Diff, Chaos Cap

Implement the pure solver module, independent verifier, and diff/metrics functions.

Run unit and property tests for every hard constraint, infeasible versus timeout, late-RSVP invariants, cap boundaries, and exact diff counts. Benchmark real full-size solves with one and two workers.

### Phase 3A — Direct Backend Smoke Test

Deploy DynamoDB, API Lambda, and solver Lambda. Perform one temporary direct invocation path to isolate packaging, IAM, CORS, and persistence issues. Preserve the service functions needed by the final workflow.

### Phase 3B — Standard Step Functions

Add `JOB#` and `RESULT#` records, identifier-only workflow input, asynchronous `202` responses, polling, verification, atomic persistence, stale rejection, and failure states. Remove the synchronous route.

Scripted HTTPS tests must pass before frontend work starts. This gate requires the Kimi concurrency and workflow audit.

### Phase 4 — Initial React/SVG Flow

Build event summary, reset, constraint chips, Generate Plan with polling, static SVG hall, table inspection, metrics, error states, and CSV export.

### Phase 5 — Late RSVP, Diff, Chaos Cap, Accept/Discard

Wire the late-family route, Chaos Cap selector, diff panel, immutable candidate, conditional accept/discard, and stale `409 Conflict` behavior.

### Phase 6 — Amplify and Validation

Deploy to Amplify, restrict CORS to local and deployed origins, run Playwright across all flows, and complete an unguided external usability test.

### Phase 7 — Hardening and Freeze

Run five complete deployed checks, inspect workflow and logs, verify failure handling, freeze features, reset the demo, and record the three-minute video.

## 8. Final Definition of Done

- 390-guest initial plan passes independent verification and all hard constraints.
- Late RSVP creates a valid candidate covering 396 guests without losing or duplicating anyone.
- Guest-based Chaos Cap is enforced inside CP-SAT and independently checked.
- Diff counts exactly match the two assignment maps.
- Failed, timed-out, and stale jobs never replace the active plan.
- Accept, discard, reset, and constraint edits handle concurrency correctly.
- The full flow runs from the Amplify URL against deployed Step Functions, Lambda, and DynamoDB.
- CSV export matches the active plan.
- Five repeated checks and the external usability check pass.
- Metrics and performance shown in the demo come from actual runs.
- No secrets or real personal data are committed.
- Budget alerts are active.
