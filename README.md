<div align="center">

<!-- Lotus Brand Emblem (matches header badge in frontend/src/components/Topbar.tsx) -->
<img src="docs/assets/logo.svg" alt="Shaadi lotus logo" width="64" height="64" />

# shaadi.

### *A place for everyone.*

**Mathematically verified, minimal-disruption seating for winter Indian weddings — orchestrated on AWS and rendered in a live 3D glasshouse pavilion.**

*Built for **Winter Hacks by Amazon***

<p>
  <img alt="Python 3.12" src="https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white" />
  <img alt="OR-Tools CP-SAT" src="https://img.shields.io/badge/OR--Tools-CP--SAT%209.15-4285F4?style=flat-square" />
  <img alt="AWS Serverless" src="https://img.shields.io/badge/AWS-Lambda%20%C2%B7%20Step%20Functions%20%C2%B7%20DynamoDB-FF9900?style=flat-square&logo=amazonaws&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19.2-61DAFB?style=flat-square&logo=react&logoColor=black" />
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-0.187-000000?style=flat-square&logo=threedotjs&logoColor=white" />
  <img alt="Tests" src="https://img.shields.io/badge/Tests-108%20Passing-4d7c5f?style=flat-square" />
  <img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-b85335?style=flat-square" />
</p>

[Live Demo](https://main.d11onq2gjouaw1.amplifyapp.com) · [Gallery](#showcase) · [Architecture](#architecture) · [Chaos Cap Benchmark](#verified-solver-benchmarks) · [API Reference](#api-reference) · [Quick Start](#quick-start)

</div>

<p align="center">
  <img src="docs/assets/01-daylight-3d.jpg" alt="shaadi. 3D glasshouse pavilion in Daylight with verified 390-guest plan" width="100%" />
</p>

---

## The Shaadi Problem

Every North Indian winter wedding reaches *that* evening.

The tent is glowing. **390 guests** across **110 families** are assigned to **40 round tables** (440 seats). Two patio heaters warm the north end near the mandap; a chilly open lawn entrance sends a draught up from the south. **Verma Uncle Ji** and **Sharma Uncle Ji** must never share a table. **Dadi Gupta** uses a wheelchair and needs warmth. The **Iyer infant family** is locked to Table 34.

Then the phone rings.

> ***“Gupta Late Family is coming! Six guests, one wheelchair, can’t sit near the door, needs comfort ≥ 80.”***

Shuffle everyone, and half the guest list wakes up confused. Seat them carelessly, and you violate a family promise. **shaadi.** solves this like a distributed systems problem — and presents it like a wedding invitation.

---

## At a Glance

| Dimension | Default Seed (`Winter Shaadi — Sharma & Verma`, seed `42`) |
| --- | --- |
| **Guests & Families** | 390 initial guests across 110 families (+6 when `Gupta Late Family` arrives) |
| **Hall & Capacity** | `1200 × 840` layout · 40 round tables (`T01`–`T20`: 10 seats, `T21`–`T40`: 12 seats) · **440 seats** |
| **Accessibility** | 8 accessible tables (`T02`, `T07`, `T12`, `T17`, `T22`, `T28`, `T34`, `T39`) · **16 wheelchair spaces** |
| **Micro-Climate** | 2 patio heaters (`H01`, `H02`) + 1 open lawn entrance (`E01`) · comfort scores **29–100** |
| **Starter Rules** | 5 hard rules (`separate`, `min_comfort`, `lock_table`) + 1 soft rule (`prefer_warm`) + dynamic `C007` on late RSVP |
| **Solver Engine** | Google OR-Tools **CP-SAT** in a 2048 MB containerized AWS Lambda (`time_limit=5.0s`, 2 workers) |
| **Safety Net** | Independent post-solve verifier + atomic DynamoDB `TransactWriteItems` + immutable event snapshots |
| **Automated Tests** | **108 passing** (59 backend `pytest` + 49 frontend `vitest`) · `tsc --noEmit` clean |

---

## What Makes It Special

### 1. Mathematical Guarantees + the **Chaos Cap**
Unlike greedy scripts or LLM-guessed layouts, **shaadi.** models the entire seating problem as a constraint program in **Google OR-Tools CP-SAT**. When a late RSVP arrives, you choose a **Chaos Cap** $K \in \{0, 10, 20, 50, \text{Unlimited}\}$ — the maximum number of *existing* guests allowed to change tables (new late arrivals never count against the cap). The solver either returns a mathematically valid layout minimizing disruption, or **proves infeasibility** and suggests raising the cap — without ever touching your live plan.

### 2. Defense-in-Depth Verification Gate
Solver output is **never trusted directly**. Every `OPTIMAL` or `FEASIBLE` assignment passes through an independent pure-Python auditor ([`backend/domain/verifier.py`](backend/domain/verifier.py)) inside `ApiFunction` before persistence. It re-checks roster completeness, table capacity, wheelchair accessibility, every hard constraint, Chaos Cap adherence, version pointers, and every summary metric (within `0.05` floating-point tolerance).

### 3. Domain Isolation & Lean Serverless Compute
`backend/domain/` contains zero `ortools` or `boto3` imports — enforced automatically via AST scanning and import-blocking in [`backend/tests/test_domain_isolation.py`](backend/tests/test_domain_isolation.py). That lets `ApiFunction` ship as a tiny `pydantic`-only zip package while `SolverFunction` runs OR-Tools in its own container image.

### 4. Optimistic Concurrency & Stale-Candidate Protection
Every roster or rule edit creates an immutable `SNAPSHOT#v<n>` record. Step Functions transitions carry **identifiers only** (never guest rosters). If someone edits a rule while the solver is mid-flight, `VerifyAndPersist` detects the version drift, refuses to overwrite the live plan, marks the job `STALE`, and exits cleanly through `FinishStale`. Every candidate plan requires explicit **Accept** or **Discard** via conditional DynamoDB transactions.

### 5. Dual-Engine 3D Pavilion + Accessible 2D Floorplan
Explore the venue in a procedural **Three.js 3D glasshouse pavilion** (`3D View`, `Aisle`, `Top View`, `Mandap`) with **Daylight** and **Golden Dusk** moods, animated thermal halos, brass urlis, stylized mandap figures, and glowing move arcs showing every family that shifts in a candidate plan. If WebGL is unavailable or context is lost, the app seamlessly falls back to a keyboard-accessible **2D SVG floorplan** with identical data, thermal zones, lock indicators, and diff arcs.

### 6. Hinglish Quick-Rule Drafting (Human-in-the-Loop)
Type natural English or Hinglish ideas directly in the sidebar — all parsed **locally** and opened as editable drafts before anything is saved:
- `"Mehta aur Kapoor alag"` → Hard **Keep Apart**
- `"Gupta ji heater ke paas"` → Soft **Prefer Warm**
- `"Lock Table T08"` → Hard **Lock Table**
- `"Comfort at least 70 for Gupta"` → Hard **Min Comfort**

### 7. Complete Guest Roster Lifecycle
Start from a **Blank Wedding** (0 guests) or reload the **390-guest sample** unseated. Add families manually, import CSV rosters with RFC-compliant parsing and row-level preview (**Replace** or **Append**), delete families with automatic rule cleanup, and export active seating plans as formula-safe CSVs.

---

## Showcase

Captured directly from the live deployed application ([main.d11onq2gjouaw1.amplifyapp.com](https://main.d11onq2gjouaw1.amplifyapp.com)):

<table>
  <tr>
    <td width="50%">
      <img src="docs/assets/02-golden-dusk-3d.jpg" alt="Golden Dusk 3D glasshouse pavilion with Plan v99 verified" />
      <p align="center"><sub><b>Golden Dusk — 3D Pavilion</b><br/>Fairy-light curtain, chandelier, warm heater pools, and collapsed inspector rail</sub></p>
    </td>
    <td width="50%">
      <img src="docs/assets/05-chaos-cap-3d-arcs.jpg" alt="3D move arcs showing existing family shifts under Chaos Cap 20" />
      <p align="center"><sub><b>Chaos Cap 20 — 3D Move Arcs</b><br/>Candidate review (19/20 existing guests moved) with live glowing swap arcs and family list</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/assets/03-top-view-daylight.jpg" alt="Top-down architectural view in Daylight" />
      <p align="center"><sub><b>Top View — Daylight</b><br/>Symmetric central aisle, thermal zones, and patio heaters clear of every table &amp; chair</sub></p>
    </td>
    <td width="50%">
      <img src="docs/assets/04-top-view-dusk.jpg" alt="Top-down architectural view in Golden Dusk" />
      <p align="center"><sub><b>Top View — Golden Dusk</b><br/>Overhead micro-climate glow with warm northern heaters flanking the mandap dais</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/assets/06-chaos-cap-2d-diff.jpg" alt="2D SVG floorplan with dashed candidate move arcs under Chaos Cap 20" />
      <p align="center"><sub><b>2D SVG Fallback — Chaos Cap 20 Diff</b><br/>Crisp keyboard-accessible floorplan with dashed movement arcs and accessible rings</sub></p>
    </td>
    <td width="50%">
      <img src="docs/assets/07-add-family-modal.jpg" alt="Full-viewport Add a Family modal in Golden Dusk" />
      <p align="center"><sub><b>Add a Family Modal</b><br/>Full-viewport portal backdrop with wheelchair seats and elderly/infant/draught toggles</sub></p>
    </td>
  </tr>
</table>

---

## Architecture

```mermaid
flowchart LR
    subgraph Client["Frontend (React 19 + Vite 8)"]
        UI["Rules · Guests · Candidate Review"]
        V3D["Three.js 3D Pavilion"]
        V2D["2D SVG Fallback"]
    end

    subgraph AWS["AWS Serverless Backend (SAM)"]
        APIGW["API Gateway HTTP API"]
        API["ApiFunction<br/>(Python 3.12 · 512 MB)"]
        SFN["Step Functions<br/>(Standard Workflow · IDs only)"]
        SOLVER["SolverFunction<br/>(Container · 2048 MB · OR-Tools)"]
        DDB[("DynamoDB Single Table<br/>META · SNAPSHOT · PLAN · JOB · RESULT")]
    end

    UI --> APIGW
    V3D --- UI
    V2D --- UI
    APIGW --> API
    API <--> DDB
    API -- "StartExecution" --> SFN
    SFN -- "prepare / verify_and_persist / mark_*" --> API
    SFN -- "StrictSolve" --> SOLVER
    SOLVER <--> DDB
```

> **Workflow orchestration details:** See [`infra/README.md`](infra/README.md) for the complete Step Functions state machine diagram, retry policies, and least-privilege IAM design.

---

## The Thermal Comfort Model

Each table's winter comfort score (0–100) balances proximity to patio heaters ($H$) against cold draughts from open lawn entrances ($E$) using an inverse-square-law decay with smoothing radius $\sqrt{1600} = 40$:

$$\text{comfort}(x, y) = \operatorname{clamp}_{[0, 100]}\!\left(\operatorname{round}\!\left(50 + \sum_{h \in H} \frac{4000 \cdot P_h}{d((x,y), h)^2 + 1600} - \sum_{e \in E} \frac{4000 \cdot D_e}{d((x,y), e)^2 + 1600}\right)\right)$$

Zone classification in the UI ([`frontend/src/venue/adapter.ts`](frontend/src/venue/adapter.ts)):
- **Warm:** comfort ≥ `76` (amber glow)
- **Neutral:** `43`–`75`
- **Draught:** comfort ≤ `42` (cool frost fan)

And the CP-SAT solver maximizes priority-weighted comfort (boosting elderly, infant, and draught-sensitive households) plus warmth preferences and stability rewards (`+100` per unmoved guest), minus soft-separation penalties (`-1000 × weight`), subject to all hard rules and the Chaos Cap $\sum_{p \in \text{previous}} \text{size}(p) \cdot m_p \le K$. Full formulation in [`backend/README.md`](backend/README.md).

---

## Verified Solver Benchmarks

Measured locally with `.venv/bin/python -m backend.scripts.benchmark_solver` on the full 40-table seed (`seed=42`, `time_limit=5.0s`, **2 search workers** — matching `SolverFunction`):

| Scenario | Chaos Cap ($K$) | Status | Solve Time | Existing Guests Moved | Avg Comfort | Priority Comfort | Late Table (`P111`) | Verified |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Initial seat (390 guests) | — | `FEASIBLE` | 5,085 ms | — | 60.63 | 63.59 | — | Yes |
| + `Gupta Late Family` (+6) | `0` | `INFEASIBLE` | 72 ms | — | — | — | — | — |
| + `Gupta Late Family` (+6) | `10` | `OPTIMAL` | 705 ms | 10 | 60.40 | 63.34 | `T02` (comfort 99) | Yes |
| + `Gupta Late Family` (+6) | `20` | `OPTIMAL` | 1,250 ms | 20 | 60.40 | 63.40 | `T02` (comfort 99) | Yes |
| + `Gupta Late Family` (+6) | `50` | `OPTIMAL` | 924 ms | 20 | 60.40 | 63.40 | `T02` (comfort 99) | Yes |
| + `Gupta Late Family` (+6) | `Unlimited` | `OPTIMAL` | 918 ms | 20 | 60.40 | 63.40 | `T02` (comfort 99) | Yes |

> Notice the beauty of `K = 0` vs `K = 10`: in **72 ms**, the solver proves zero-move insertion is impossible for a 6-guest wheelchair family needing comfort ≥ 80 — and in **705 ms** under `Cap 10`, it finds a provably **optimal** plan seating `Gupta Late Family` together at accessible Table `T02` (comfort **99/100**) while moving only **10** existing guests.

---

## API Reference

All 12 routes are served by `ApiFunction` via API Gateway HTTP API:

| Method | Path | Purpose | Status |
| --- | --- | --- | :---: |
| `GET` | `/event` | Load (or auto-initialize) event snapshot, meta pointers, active & candidate plans | `200` |
| `POST` | `/event/reset` | Reset event to `"sample"` (390 guests, unseated) or `"blank"` (0 guests) | `200` |
| `POST` | `/event/parties` | Add a custom family (increments `event_version`, invalidates stale candidates) | `200` |
| `POST` | `/event/parties/import` | Bulk import families (`"replace"` or `"append"`) with capacity & row checks | `200` |
| `DELETE` | `/event/parties/{partyId}` | Remove a family and any rules referencing it | `200` |
| `PUT` | `/event/constraints` | Replace event constraints as a new immutable event snapshot | `200` |
| `POST` | `/late-rsvp` | Add canonical `Gupta Late Family` (`P111`) + hard rule `C007` (`min_comfort ≥ 80`) | `200` |
| `POST` | `/solves` | Queue async Step Functions solve job (`{ "chaos_cap": 0\|10\|20\|50\|null }`) | `202` |
| `GET` | `/jobs/{jobId}` | Poll solve job lifecycle plus persisted plan & diff when complete | `200` |
| `GET` | `/plans/current` | Fetch active & candidate plans with computed `PlanDiff` payloads | `200` |
| `POST` | `/plans/{planVersion}/accept` | Atomically promote a candidate plan to `ACTIVE` (checks `event_version`) | `200` |
| `POST` | `/plans/{planVersion}/discard` | Atomically mark a candidate plan `DISCARDED` (checks `event_version`) | `200` |

---

## Repository Structure

```text
.
├── backend/              # Domain models, OR-Tools solver, verifier, API & 59 tests
│   └── README.md         # CP-SAT formulation, verifier codes & DynamoDB schema
├── frontend/             # React 19 + Three.js 3D pavilion, 2D SVG & 49 tests
│   └── README.md         # UI architecture, Hinglish rules, CSV contracts & Vite guide
├── infra/                # AWS Step Functions ASL state machine
│   └── README.md         # Workflow diagram, retries, SAM resources & IAM hygiene
├── shared/               # Cross-boundary deterministic seed fixture (demo_seed.json)
│   └── README.md         # Fixture summary & regeneration instructions
├── template.yaml         # AWS SAM stack (HTTP API, Lambdas, SFN, DynamoDB, Logs)
├── Dockerfile            # SolverFunction container image (Python 3.12 + OR-Tools)
├── Makefile              # Lean build target for ApiFunction
└── pyproject.toml        # Python 3.12 project & pytest configuration
```

---

## Quick Start

### Prerequisites
- **Python 3.12** (with `uv` or `pip`)
- **Node.js 22+** & `npm`
- **AWS SAM CLI** + **Docker** *(only needed to deploy the cloud stack)*

### 1. Backend Tests & Benchmark (Local)

```bash
# Create/sync virtual environment (or use existing .venv)
uv sync --extra solver --extra api

# Run all 59 backend tests (domain isolation, solver, verifier, API, IAM audit)
.venv/bin/pytest -v

# Run the live CP-SAT Chaos Cap benchmark
.venv/bin/python -m backend.scripts.benchmark_solver
```

### 2. Frontend Dev Server & Tests

```bash
cd frontend
npm install

# Point to your deployed API Gateway base URL (from SAM output ApiBaseUrl)
cp .env.example .env.local

# Run dev server at http://localhost:5173
npm run dev

# Verify types and run all 49 tests
npm run typecheck
npm test
npm run build
```

### 3. Deploy AWS Stack (Optional)

```bash
# From the repository root
sam build
sam deploy --guided
```

Copy the `ApiBaseUrl` stack output into `frontend/.env.local` as `VITE_API_BASE_URL`, and add your hosted frontend origin to `CorsConfiguration.AllowOrigins` in [`template.yaml`](template.yaml) if deploying elsewhere.

---

## Testing & Verification Summary

| Suite | Command | Result |
| --- | --- | --- |
| Backend unit, solver, verifier, API & IAM audit | `.venv/bin/pytest -v` | **59 / 59 passed** (15.93 s) |
| Frontend TypeScript strict check | `npm --prefix frontend run typecheck` | **0 errors** |
| Frontend component, flow, CSV & venue tests | `npm --prefix frontend test` | **49 / 49 passed** (9 files, 8.77 s) |
| Solver benchmark (seed `42`, 1 & 2 workers) | `.venv/bin/python -m backend.scripts.benchmark_solver` | **All feasible caps verified** |

---

## Honest Scope & Roadmap

This project was engineered as a **Winter Hacks by Amazon** hackathon showcase. Deliberate hackathon boundaries and clear next steps include:

- **Multi-event & Auth:** Currently single-tenant (`EVENT#default`) with CORS-scoped public HTTP API routes — productionizing means adding Amazon Cognito / IAM auth and per-tenant `event_id` partition keys.
- **Physics vs. Visual Alignment:** Both the 3D scene and 2D floorplan place heaters slightly north of their physics coordinates (`y = 54` visually vs. `y = 215/250` in `seed.py`) for stage composition; unifying visual and thermal coordinates (plus allowing users to drag heaters/tables) is a natural next step.
- **Expanded Constraints & AI:** Adding *Must Sit Together* (`keep_together`), editable hall layouts, and optional Amazon Bedrock natural-language rule parsing (feeding the same human-in-the-loop draft modal).

---

## License

Released under the [MIT License](LICENSE).

<div align="center">

*Designed with warmth for winter weddings. Verified with math on AWS.*

**shaadi.** — *A place for everyone.*

</div>
