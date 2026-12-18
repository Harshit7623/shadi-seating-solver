# AGENTS.md — Shaadi Seating Solver (AWS Winter Hacks)

This document is the **single source of truth** for all coding agents (**DeepSeek-V4.1-Flash** and **Kimi K3.1 Pro**) working on this repository. Follow every invariant, contract, and phase gate strictly. Do **not** add deferred features, extra dependencies, or unrequested refactors.

---

## 1. Mission & Committed Scope

Build a working, deployed AWS web application for a winter Indian wedding (~400 guests) where warm tables are scarce, accessibility matters, two uncles must stay apart, and a 6-person family RSVPs late.

### Core User Flow
1. Load a deterministic **390-guest** wedding across **40 tables (440 total seats)**.
2. Generate a verified seating plan via **OR-Tools CP-SAT**.
3. Visualize the plan on a static winter-themed **SVG floorplan** (warm / neutral / chilly).
4. Add a **6-person late family** (total becomes **396 guests**).
5. Replan while enforcing a **guest-based Chaos Cap** ($K \in \{0, 10, 20, 50, \text{Unlimited}\}$).
6. Display exact diffs (added parties, moved families, moved existing guests, affected tables).
7. Allow the organizer to **Accept** or **Discard** the candidate plan.
8. Export the active plan as **CSV**.

### Explicitly Deferred (DO NOT BUILD)
- Strands Agents, Amazon Bedrock, or natural-language parsing *(Bedrock 1-sentence-to-chip is a strictly gated stretch only after Phase 6 + demo rehearsal)*.
- Drag-the-heater interaction or custom venue editor.
- Automatic constraint relaxation or UNSAT negotiation.
- Dynamic party splitting or drag-and-drop manual seating.
- Authentication, multi-event support, guest-facing RSVP portal, PDF export, or arbitrary undo/history UI.
- Trace drawer *(optional polish only after Phase 7 reliability passes)*.

---

## 2. Repository Layout & Packaging Invariant

```text
shaadi-seating-solver/
├── AGENTS.md                    # This specification (immutable source of truth)
├── backend/
│   ├── domain/                  # PURE PYTHON (Pydantic only — ZERO ortools imports)
│   │   ├── models.py            # Party, Table, Constraint, Event, Plan, Job, Diff
│   │   ├── seed.py              # Deterministic 390+6 guest & 40-table (440-seat) generator
│   │   ├── verifier.py          # Independent hard-constraint & Chaos Cap verifier
│   │   └── diff.py              # Pure assignment-map diff & comfort metrics
│   ├── api_lambda/              # Artifact 1: Python 3.12 zip Lambda (API + SFN tasks)
│   │   ├── handler.py           # HTTP API routes + PrepareSolve/VerifyAndPersist/Mark*
│   │   ├── services.py          # Shared orchestration & business logic
│   │   └── repo.py              # DynamoDB single-table access, pagination, transactions
│   ├── solver_lambda/           # Artifact 2: Python 3.12 Container Lambda (OR-Tools)
│   │   ├── Dockerfile           # python:3.12-slim + ortools + boto3 + backend/domain
│   │   ├── solver.py            # Pure CP-SAT model, AddHint warm-start, Chaos Cap
│   │   └── handler.py           # StrictSolve Lambda entrypoint
│   └── tests/                   # Pytest suite (Phase 1 fixtures, Phase 2 solver, domain isolation)
├── infra/
│   ├── template.yaml            # AWS SAM (API GW HTTP API, DynamoDB, 2 Lambdas, Standard SFN)
│   └── state_machine.asl.json   # Standard Step Functions ASL
└── frontend/                    # React + TypeScript + Vite + Tailwind + plain SVG + Playwright
```

### Non-Negotiable Packaging Rules
- **Exactly two Lambda deployment artifacts:** (1) `api_lambda` (zip) and (2) `solver_lambda` (container image).
- Both artifacts MUST bundle the exact same `backend/domain/` package.
- `backend/domain/` MUST NOT import `ortools` anywhere. Maintain an automated Pytest check proving `backend.domain` imports cleanly without `ortools` installed.

---

## 3. Data Model & DynamoDB Contracts

### Seeded Event Requirements (Fixed Random Seed)
- **Initial guests:** Exactly `390` across ~`110` indivisible parties.
- **Late-arrival fixture:** Separate `6`-person family (`396` total after late RSVP).
- **Tables:** `40` tables with mixed capacities totaling **exact `440` places** (~90% occupancy after late RSVP).
- **Thermal comfort:** Fixed heaters + one draughty entrance producing static integer comfort scores `0–100`. Warm tables must be scarce enough to create real contention.
- **Required personas/rules:** Elderly, infant, wheelchair, and draught-sensitive parties; Verma/Sharma keep-apart rule; Dadi's accessibility and comfort rules.
- **Item size check:** Serialized event snapshot MUST remain comfortably under DynamoDB's `400 KB` item limit.

### DynamoDB Single-Table Schema (`PK`, `SK`)
| Key (`PK` \| `SK`) | Purpose |
| :--- | :--- |
| `EVENT#default` \| `META` | Strictly monotonic `eventVersion` (int, NEVER resets to 1), `activePlanVersion`, `latestPlanVersion`. |
| `EVENT#default` \| `SNAPSHOT#v<eventVersion>` | Atomic full event snapshot (tables, parties, constraints). Created on every Reset, Late RSVP, or Constraint Edit. |
| `EVENT#default` \| `PLAN#<planVersion>` | Immutable plan (`assignments`, `eventVersion`, `basePlanVersion`, `solverStatus`, `metrics`, `status`: `ACTIVE` \| `CANDIDATE` \| `DISCARDED`). |
| `EVENT#default` \| `JOB#<jobId>` | Job lifecycle state, timestamps, `solveMs`, `workflowMs`, error details, resulting `planVersion`. |
| `EVENT#default` \| `RESULT#<jobId>` | Raw solver output written by `StrictSolve` and read by `VerifyAndPersist`. |

### Concurrency & Consistency Rules
- **Paginate every DynamoDB `Query`.**
- **Plans are immutable.** Never overwrite an existing `PLAN#<v>`.
- **Reset** creates a fresh deterministic `SNAPSHOT#v<eventVersion+1>`, increments `META.eventVersion`, and clears `META.activePlanVersion` atomically in a transaction. This invalidates any unfinished older jobs automatically.
- **Initial plan activation (`VerifyAndPersist`):** Conditional `TransactWriteItems` requiring `META.eventVersion == expected` AND no existing `activePlanVersion`.
- **Candidate acceptance (`POST /plans/{planVersion}/accept`):** Conditional `TransactWriteItems` requiring `META.eventVersion == expected`, `META.activePlanVersion == candidate.basePlanVersion`, and `candidate.status == "CANDIDATE"`. Otherwise return `409 Conflict`.
- Failed, timed-out, or stale executions MUST NEVER replace the active plan.

---

## 4. Solver & Optimization Specification (`OR-Tools CP-SAT`)

### Runtime Settings
- Container Lambda: `2048 MB` memory (bump to `3008 MB` only if benchmarks justify), Python `3.12`, `30s` Lambda timeout.
- CP-SAT parameters: `max_time_in_seconds = 5.0`, `random_seed = 42`, benchmark `num_search_workers = 1` vs `2`.
- Accept the best `FEASIBLE` solution; NEVER label a solution `OPTIMAL` unless CP-SAT returns `OPTIMAL`.
- Treat `UNKNOWN` without a solution as **timeout**, never as `INFEASIBLE`.

### Hard Constraints (Enforced in Solver AND Independently Checked in `domain/verifier.py`)
1. Every party is assigned to **exactly one** table.
2. **Seat capacity:** $\sum_{p} \text{size}_p \cdot x_{p,t} \le \text{capacity}_t$ for every table $t$. *(Wheelchair users are included in `party.size`.)*
3. **Wheelchair capacity:** $\sum_{p} \text{wheelchairCount}_p \cdot x_{p,t} \le \text{wheelchairCapacity}_t$ for every table $t$.
4. **Accessible placement:** If $\text{wheelchairCount}_p > 0$, then $x_{p,t} = 0$ for every non-accessible table $t$.
5. **Minimum comfort:** Respect all `MIN_COMFORT` constraints.
6. **Keep-apart:** Keep-apart party pairs cannot share a table ($x_{p_1,t} + x_{p_2,t} \le 1$).
7. **Locked table:** Locked parties remain at their locked table.

### Soft Objective, Stability & Chaos Cap
- Integer-weighted objective rewarding: thermal comfort (higher weight for elderly, infant, and draught-sensitive parties), explicit soft preferences, and staying at the previous table during replanning.
- **Replan stability:** Pass previous assignments via `AddHint` and reward staying at `previousTable`. Add the late family without a stability anchor.
- **Guest-based Chaos Cap ($K$):**
  $$\text{partyMoved}_p = \begin{cases} 0 & \text{if } t_p = t^{\text{prev}}_p \\ 1 & \text{otherwise} \end{cases}, \qquad \sum_{p \in P_{\text{existing}}} \text{size}_p \cdot \text{partyMoved}_p \le K$$
  - Late-arrival parties do **not** count toward $K$.
  - A moved existing party contributes its **entire** `size`.
  - If $K = 0$ is infeasible for the 6-person late family, report it cleanly (*"No room without moving existing guests"*), not as a generic crash.

---

## 5. API & Standard Step Functions Workflow

### HTTP API Routes
- `GET  /event` — Return current `META`, active snapshot, and active/candidate plan references.
- `POST /event/reset` — Create fresh deterministic snapshot, increment `eventVersion`, clear active plan.
- `PUT  /event/constraints` — Validate party IDs, save new snapshot, increment `eventVersion`, mark current plan outdated.
- `POST /solves` — Validate request, create `JOB#<jobId>`, start Standard Step Functions execution (name = `jobId`), return `202 Accepted` + `jobId`.
- `GET  /jobs/{jobId}` — Poll job status, metrics, and resulting `planVersion`.
- `GET  /plans/current` — Retrieve active plan (and pending candidate if present).
- `POST /late-rsvp` — Add the 6-person late family, create new snapshot, increment `eventVersion`.
- `POST /plans/{planVersion}/accept` — Conditionally activate candidate plan (`409 Conflict` if stale).

### Step Functions State Machine (Identifiers Only — NEVER pass rosters/plans)
Payload passed between states:
```json
{
  "eventId": "default",
  "eventVersion": 3,
  "jobId": "uuid",
  "basePlanVersion": 2,
  "chaosCap": 20,
  "requestId": "uuid"
}
```
State flow:
```text
PrepareSolve
  -> StrictSolve (writes full output to DynamoDB RESULT#<jobId>, returns small summary with solverStatus & solveMs)
  -> Choice (on $.solverStatus)
       ├─ FEASIBLE / OPTIMAL -> VerifyAndPersist -> MarkSucceeded
       ├─ INFEASIBLE         -> MarkInfeasible
       └─ UNKNOWN            -> MarkTimedOut
  -> Catch unexpected errors -> MarkFailed
```

---

## 6. Strict Phase Gates (Execute in Order)

Do not start the next phase until the current phase's exit gate passes.

- **Phase 0 — Preflight:** Verify `aws sts get-caller-identity`, `sam --version`, `docker info`, `python3.12 --version`, `node --version`, and AWS Budget alert.
- **Phase 1 — Contracts & Seed:** Implement `backend/domain/models.py`, `seed.py`, matching frontend TypeScript types, and Pytest fixture checks (390/396 guests, 440 seats, unique IDs, valid refs, deterministic repeat runs, `<400 KB` snapshot, zero-OR-Tools import test).
- **Phase 2 — Solver, Verifier, Diff & Chaos Cap:** Implement `solver.py`, `verifier.py`, `diff.py`, and full Pytest property suite (capacity, wheelchair, accessibility, comfort, keep-apart, locked, infeasible vs timeout, $K=0/10/20/50$, late party excluded from $K$, diff exactness). Benchmark the real seed across caps to pick the default demo cap (target `20`).
- **Phase 3A — Direct Deployed Backend Smoke Test:** Deploy DynamoDB, API Lambda, and Solver Container Lambda via SAM. Verify `Reset -> Sync Solve -> Verified Plan` over HTTPS to isolate Docker/IAM/CORS/DynamoDB issues.
- **Phase 3B — Standard Step Functions & Atomic Versioning:** Wire Standard Step Functions (`202` + `jobId` + polling + `RESULT#<jobId>` + conditional writes + stale-job rejection), remove the temporary sync route, and verify end-to-end via scripted HTTPS tests. **Do not start React until Phase 3B passes.**
- **Phase 4 — Minimal React/SVG Initial Flow:** Build event summary, reset, constraint chips, Generate Plan + polling, static SVG hall with thermal/occupancy/wheelchair indicators (color + labels/icons), table inspector, actual metrics, and CSV export.
- **Phase 5 — Late RSVP, Candidate Diff, Chaos Cap & Accept/Discard:** Wire `POST /late-rsvp`, `POST /plans/{planVersion}/accept`, Chaos Cap selector, diff panel, and `409 Conflict` stale-candidate handling.
- **Phase 6 — Amplify & Playwright Validation:** Deploy frontend to Amplify Hosting, restrict CORS to local + Amplify origins, run Playwright smoke tests across all flows, and complete an unguided external usability check.
- **Phase 7 — Hardening & Feature Freeze (Sunday 12:30 PM IST):** Run 5x full end-to-end deployed checks, inspect Step Functions & CloudWatch logs, strip sensitive debug output, freeze features, reset state, and record the 3-minute demo video.

---

## 7. Multi-Agent Operating Protocol (DeepSeek & Kimi)

### Model Roles
- **DeepSeek-V4.1-Flash (Primary Builder):** Runs all phases (0–7), writes code, runs `pytest` / `sam build` / Playwright, and inspects UI screenshots. Use **high reasoning effort** for `solver.py`, `verifier.py`, `repo.py`, and `state_machine.asl.json`.
- **Kimi K3.1 Pro (Escalation & Audit Specialist):**
  1. **2-Strike Escalation Rule:** If DeepSeek fails twice to resolve the same Docker, SAM, IAM, Step Functions, or CP-SAT bug, hand the exact error log + relevant files to Kimi for a single-shot root-cause fix.
  2. **Mandatory Phase 3B Audit:** Once Phase 3B passes, have Kimi audit `backend/api_lambda/repo.py` and `infra/state_machine.asl.json` specifically for DynamoDB transaction race conditions, pagination bugs, and stale-job edge cases.

### Agent Hygiene Rules
1. **One phase per fresh session** — always read `AGENTS.md` first.
2. **Test properties, not exact table IDs** — CP-SAT assignments may vary across versions/workers.
3. **Never fabricate metrics or skip deployed checks** — SAM local tests do not replace deployed HTTPS + Step Functions verification.
4. **No third-party LLM calls in deployed runtime code** — the deployed application must run 100% on AWS services.